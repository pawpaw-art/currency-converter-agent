/**
 * x402 Payment Middleware for Hono
 *
 * Implements the x402 micropayment protocol:
 *   https://x402.org
 *
 * Flow:
 *   1. Client sends request without X-PAYMENT header
 *   2. Server returns 402 with X-PAYMENT-REQUIRED header (base64 encoded)
 *   3. Client pays on-chain and retries with X-PAYMENT header
 *   4. Server verifies via facilitator, processes, returns X-PAYMENT-RESPONSE
 *
 * We use the Coinbase x402 facilitator for settlement verification.
 */

import type { Context, MiddlewareHandler } from "hono";

// ── Types ──────────────────────────────────────────────────────────────────────

export interface PaymentRequiredConfig {
  /** Receiving wallet address (Base network) */
  receivingAddress: string;
  /** Price in USDC (e.g. "0.001" = $0.001) */
  priceUSDC: string;
  /** Network to accept payment on (default: "base") */
  network?: string;
  /** x402 facilitator URL (default: Coinbase public facilitator) */
  facilitatorUrl?: string;
  /** Human-readable description for the payment requirement */
  description?: string;
}

interface PaymentRequired {
  scheme: "exact";
  network: string;
  maxAmountRequired: string;
  resource: string;
  description: string;
  mimeType: string;
  payTo: string;
  maxTimeoutSeconds: number;
  asset: string;
  extra?: Record<string, string>;
}

interface PaymentPayload {
  x402Version: number;
  scheme: "exact";
  network: string;
  payload: {
    signature: string;
    authorization: {
      from: string;
      to: string;
      value: string;
      validAfter: string;
      validBefore: string;
      nonce: string;
    };
  };
}

// ── Constants ──────────────────────────────────────────────────────────────────

// USDC contract on Base (official Coinbase USDC)
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

// Coinbase public x402 facilitator
const DEFAULT_FACILITATOR = "https://x402.org/facilitator";

// USDC has 6 decimals; $0.001 = 1000 atomic units
function usdcToAtomic(usdcAmount: string): string {
  const parsed = parseFloat(usdcAmount);
  return Math.round(parsed * 1_000_000).toString();
}

// ── Middleware factory ─────────────────────────────────────────────────────────

export function x402Middleware(config: PaymentRequiredConfig): MiddlewareHandler {
  const network = config.network ?? "base";
  const facilitatorUrl = config.facilitatorUrl ?? DEFAULT_FACILITATOR;
  const atomicAmount = usdcToAtomic(config.priceUSDC);

  return async (c: Context, next: () => Promise<void>) => {
    const paymentHeader = c.req.header("X-PAYMENT");

    if (!paymentHeader) {
      return paymentRequiredResponse(c, config, network, atomicAmount);
    }

    // Verify the payment via the x402 facilitator
    const verified = await verifyPayment(
      paymentHeader,
      c.req.url,
      atomicAmount,
      config.receivingAddress,
      network,
      facilitatorUrl,
    );

    if (!verified.ok) {
      return c.json(
        { error: "Payment verification failed", detail: verified.error },
        402,
      );
    }

    // Attach verified payment info to context for downstream use
    c.set("x402PaymentTx", verified.txHash ?? "");

    await next();

    // Add payment response header to successful response
    if (verified.settlementResponse) {
      c.header("X-PAYMENT-RESPONSE", verified.settlementResponse);
    }
  };
}

// ── 402 response ───────────────────────────────────────────────────────────────

function paymentRequiredResponse(
  c: Context,
  config: PaymentRequiredConfig,
  network: string,
  atomicAmount: string,
): Response {
  const requirement: PaymentRequired = {
    scheme: "exact",
    network,
    maxAmountRequired: atomicAmount,
    resource: c.req.url,
    description: config.description ?? "Weather lookup — \$0.001 per request",
    mimeType: "application/json",
    payTo: config.receivingAddress,
    maxTimeoutSeconds: 300,
    asset: USDC_BASE,
  };

  const encoded = btoa(JSON.stringify(requirement));

  return new Response(
    JSON.stringify({
      error: "Payment Required",
      message:
        "This endpoint requires a micropayment via the x402 protocol. " +
        "Please attach a valid X-PAYMENT header with USDC payment proof on Base network.",
      x402Version: 1,
    }),
    {
      status: 402,
      headers: {
        "Content-Type": "application/json",
        "X-PAYMENT-REQUIRED": encoded,
      },
    },
  );
}

// ── Payment verification ───────────────────────────────────────────────────────

interface VerifyResult {
  ok: boolean;
  error?: string;
  txHash?: string;
  settlementResponse?: string;
}

async function verifyPayment(
  paymentHeader: string,
  resourceUrl: string,
  expectedAmount: string,
  receivingAddress: string,
  network: string,
  facilitatorUrl: string,
): Promise<VerifyResult> {
  try {
    const payload: PaymentPayload = JSON.parse(atob(paymentHeader));

    // Validate payment payload structure
    if (!payload.scheme || payload.scheme !== "exact") {
      return { ok: false, error: "Invalid payment scheme" };
    }
    if (payload.network !== network) {
      return { ok: false, error: `Expected network ${network}, got ${payload.network}` };
    }

    // Check that payment is to our address for at least the required amount
    const auth = payload.payload?.authorization;
    if (!auth) {
      return { ok: false, error: "Missing payment authorization" };
    }

    if (auth.to.toLowerCase() !== receivingAddress.toLowerCase()) {
      return { ok: false, error: "Payment recipient mismatch" };
    }

    if (BigInt(auth.value) < BigInt(expectedAmount)) {
      return { ok: false, error: `Insufficient payment: need ${expectedAmount}, got ${auth.value}` };
    }

    // Settle via facilitator
    const settleRes = await fetch(`${facilitatorUrl}/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        x402Version: payload.x402Version,
        scheme: payload.scheme,
        network: payload.network,
        payload: payload.payload,
        resource: resourceUrl,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const settleData = await settleRes.json() as {
      success: boolean;
      errorReason?: string;
      txHash?: string;
      signedSettlementResponse?: string;
    };

    if (!settleData.success) {
      return { ok: false, error: settleData.errorReason ?? "Settlement failed" };
    }

    return {
      ok: true,
      txHash: settleData.txHash,
      settlementResponse: settleData.signedSettlementResponse
        ? btoa(JSON.stringify(settleData.signedSettlementResponse))
        : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: `Verification error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
