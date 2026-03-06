/**
 * Currency Converter Lucid Agent — Cloudflare Workers entry point
 * x402 Micropayments | $0.001 USDC per currency conversion
 *
 * Built via TaskMarket bounty: https://taskmarket.xyz
 * Data source: frankfurter.app (free, no API key)
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { x402Middleware } from "./x402.js";

export interface Env {
  RECEIVING_ADDRESS: string;
  PAYMENT_NETWORK: string;
}

const createApp = (env: Env) => {
  const RECEIVING_ADDRESS =
    env.RECEIVING_ADDRESS ?? "0xb52F425949B8C487ae1abbfE5EBC87E613d9AaB1";
  const NETWORK = env.PAYMENT_NETWORK ?? "base";

  const app = new Hono<{ Bindings: Env }>();
  app.use("*", cors());

  // ── Health check (free) ────────────────────────────────────────────────────

  app.get("/health", (c) =>
    c.json({
      status: "ok",
      agent: "currency-converter-agent",
      version: "1.0.0",
      network: NETWORK,
      receivingAddress: RECEIVING_ADDRESS,
      pricing: { convert: "$0.001 USDC per lookup" },
      dataSource: "frankfurter.app (ECB rates, free)",
    }),
  );

  // ── Agent info (free) ──────────────────────────────────────────────────────

  app.get("/", (c) =>
    c.json({
      name: "Currency Converter Agent",
      description:
        "Convert currencies using live ECB exchange rates for $0.001 per request via x402 micropayments.",
      builtVia: "TaskMarket bounty — https://taskmarket.xyz",
      endpoints: {
        "GET /convert?from=USD&to=EUR&amount=100": {
          description: "Convert an amount between currencies",
          payment: "x402 — $0.001 USDC on Base network",
          params: {
            from: "source currency code (e.g. USD)",
            to: "target currency code (e.g. EUR)",
            amount: "numeric amount to convert (default: 1)",
          },
          response: {
            from: "string — source currency code",
            to: "string — target currency code",
            amount: "number — input amount",
            result: "number — converted amount",
            rate: "number — exchange rate (1 unit of from → to)",
          },
        },
      },
      x402: {
        scheme: "exact",
        network: NETWORK,
        asset: "USDC",
        pricePerCall: "$0.001",
        facilitator: "https://x402.org/facilitator",
      },
    }),
  );

  // ── Convert endpoint (x402 gated) ─────────────────────────────────────────

  app.get(
    "/convert",
    x402Middleware({
      receivingAddress: RECEIVING_ADDRESS,
      priceUSDC: "0.001",
      network: NETWORK,
      description: "Currency conversion — $0.001 per request",
    }),
    async (c) => {
      const fromParam = c.req.query("from");
      const toParam = c.req.query("to");
      const amountParam = c.req.query("amount") ?? "1";

      if (!fromParam || !toParam) {
        return c.json(
          { error: "Missing required params: from, to (e.g. ?from=USD&to=EUR&amount=100)" },
          400,
        );
      }

      const from = fromParam.toUpperCase();
      const to = toParam.toUpperCase();
      const amount = parseFloat(amountParam);

      if (isNaN(amount) || amount <= 0) {
        return c.json({ error: "amount must be a positive number" }, 400);
      }

      // Fetch from frankfurter.app (ECB rates, free, no API key)
      const url = `https://api.frankfurter.app/latest?from=${from}&to=${to}&amount=${amount}`;
      const res = await fetch(url);

      if (!res.ok) {
        if (res.status === 422) {
          return c.json(
            { error: `Unsupported currency pair: ${from} → ${to}` },
            400,
          );
        }
        return c.json(
          { error: `FX data unavailable (status ${res.status})` },
          502,
        );
      }

      const data = (await res.json()) as {
        amount: number;
        base: string;
        date: string;
        rates: Record<string, number>;
      };

      if (!data.rates || !(to in data.rates)) {
        return c.json(
          { error: `Currency not found: ${to}` },
          400,
        );
      }

      const result = data.rates[to];
      const rate = result / amount;

      return c.json({
        from,
        to,
        amount,
        result: Math.round(result * 1e6) / 1e6,
        rate: Math.round(rate * 1e8) / 1e8,
        date: data.date,
      });
    },
  );

  // ── 404 fallback ───────────────────────────────────────────────────────────

  app.notFound((c) =>
    c.json(
      {
        error: "Not Found",
        endpoints: [
          "GET /  — agent info (free)",
          "GET /health  — health check (free)",
          "GET /convert?from=USD&to=EUR&amount=100  — currency conversion ($0.001 via x402)",
        ],
      },
      404,
    ),
  );

  return app;
};

export default {
  fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const app = createApp(env);
    return app.fetch(request, env, ctx);
  },
};
