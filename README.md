# Currency Converter Agent

A Lucid Agent that converts currencies using live ECB exchange rates via x402 micropayments.

Built via [TaskMarket](https://taskmarket.xyz) bounty | Powered by [Daydreams](https://daydreams.ai)

## Usage

```bash
# Without payment → 402
curl "https://currency-converter-agent.pawpaw-art.workers.dev/convert?from=USD&to=EUR&amount=100"

# With x402 payment → 200 + converted amount
# Use @x402/fetch with a funded Base wallet
```

## Response Shape

```json
{
  "from": "USD",
  "to": "EUR",
  "amount": 100,
  "result": 92.45,
  "rate": 0.9245,
  "date": "2026-03-05"
}
```

## Pricing

$0.001 USDC per conversion via x402 protocol on Base mainnet.

## Supported Currencies

All ECB-supported currencies via [frankfurter.app](https://www.frankfurter.app):
USD, EUR, GBP, JPY, AUD, CAD, CHF, CNY, HKD, NZD, SEK, KRW, SGD, NOK, MXN, INR, and more.

## Stack

TypeScript · Bun · Hono · @lucid-agents/http · @lucid-agents/payments · frankfurter.app (ECB rates, free)

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `RECEIVING_ADDRESS` | ✅ | EVM wallet address to receive USDC payments |
| `PAYMENT_NETWORK` | ❌ | EVM network (default: base) |

## Deploy (Cloudflare Workers)

```bash
git clone https://github.com/pawpaw-art/currency-converter-agent
cd currency-converter-agent
bun install
wrangler deploy
```

## Deploy (Railway/Render)

```bash
git clone https://github.com/pawpaw-art/currency-converter-agent
cd currency-converter-agent
bun install
RECEIVING_ADDRESS=0xYourAddress bun start
```

---

Built via [TaskMarket](https://taskmarket.xyz) — on-chain task marketplace powered by Daydreams.
