**On-chain spend limits for AI agents — a passkey-controlled Stellar treasury, real x402 payments, and mobile-money settlement in Uganda and Kenya.**

- **Live app (Stellar Testnet, disposable keys):** https://wbapp-xu0ljgke6nwopfyexsj1mf.app.workbuddy.cc/?sharecode=GMQ5BHRG7U
- **Code:** https://github.com/mimimoneydev/orbitalpay
- **Video (2:37, narrated):** https://github.com/mimimoneydev/orbitalpay/blob/main/deployments/demo/OrbitalPay-Demo.mp4
- **Built for:** Stellar Hacks: Full Orbit (Dec 14–29, 2026)

## The problem

Give an autonomous agent a Stellar wallet and you've given it your money. One bad prompt, one loop, one prompt injection, and it signs whatever is in front of it. And you usually can't tell whether the price it paid was fair either: when an agent buys APIs, GPU time or logistics data in USDC while the operator's costs are in UGX or KES, every payment is also an FX trade.

The usual answer is a spend limit in your own backend. That isn't a limit, it's a suggestion — the agent holds the key, so the check is just code it can route around. I wanted the limits to sit where the money is: inside Soroban's own authorization hook, so a transfer either passes the chain's checks or doesn't happen.

I'm starting with agent operators and cloud/API resellers in Kampala and Nairobi: paid in USDC/EURC, paying suppliers globally, cashing out to mobile money locally.

## How it works

Four Soroban contracts plus a Next.js app.

- **SmartAccount** — the treasury. It's a custom account: `__check_auth` verifies a WebAuthn P-256 passkey assertion over the Soroban auth digest and, for every `transfer` context, runs PriceGuard and PolicySigner before the token moves. Any transfer out of the account — guarded payment, withdrawal, or a plain x402 `transfer` — is checked by the chain.
- **PolicySigner** — per-tx cap ($50), rolling 24h limit ($200), merchant allowlist.
- **PriceGuard** — two independent sources per pair (Reflector SEP-40 oracles on-chain + public FX reference APIs), median, 1h staleness window, 2% max deviation. A stale or diverging feed blocks the payment.
- **X402Escrow** — replay-safe settlement receipts.

A guarded payment goes: invoice (402) → `PriceGuard.verify_rate` → `PolicySigner.validate_and_record` → passkey assertion → `SmartAccount.execute_payment` → USDC SAC transfer → escrow receipt → payout → resource released. If the cap or the oracle check fails, the contract returns `PaymentBlocked` (1005 / 2003) and the nonce doesn't advance.

**The server key can't spend.** The relayer (`owner`) only builds transactions and pays fees. `execute_payment`, `withdraw`, `add/remove_passkey`, `set_guardians`, and every admin call (`set_policy`, `set_merchant`, `update_feeds`, `set_config`) require an assertion from a registered passkey, bound to a single-use on-chain nonce so it can't be replayed.

**x402 is the real thing, not a lookalike.** `GET /api/x402/invoice` returns a v2 `402` with `PAYMENT-REQUIRED`; settlement goes through a self-hosted facilitator built on the official `@x402/stellar` exact scheme, and the official `@x402/fetch` client pays an invoice end to end. The part I'm happiest with: the SmartAccount itself can be the x402 payer. A custom `ClientStellarSigner` signs the Soroban auth digest with the passkey, the host calls `__check_auth`, and the stock x402 `transfer` is policy- and oracle-checked on-chain before it settles. An over-cap x402 transfer from the account is rejected during simulation and the invoice stays open.

## Key features

- **Passkey treasury** — Touch ID / Face ID (or the 1-click software passkey the demo agent uses) signs every payment.
- **On-chain guardrails** — caps, daily limit, allowlist and FX checks enforced in contracts, with a readable block code when something fails.
- **Real x402 v2 merchant invoices** — create one in the merchant portal, pay it from any x402 client or from the passkey SmartAccount.
- **Shareable checkout** — every invoice gets a `/pay/<id>` page plus a copyable endpoint URL for external agents.
- **Live oracle panel** — Reflector + FX reference quotes pushed on-chain, with a stale-oracle switch to demo the 2003 block.
- **Receipts and a live ledger** — explorer links for every settlement, block and payout.
- **Mobile-money payout** (SEP-24/31 simulator) and a **CCTP-style bridge** (simulated EVM burn/attestation, real Testnet deposit).

## Tech stack

Rust + Soroban SDK on Stellar Testnet (stellar-cli 30, `wasm32v1-none`), Next.js 15 App Router, TypeScript, Tailwind; `@x402/fetch` + `@x402/stellar`; WebAuthn P-256 (`secp256r1_verify`, DER → low-S raw), Reflector SEP-40 oracles + open.er-api.com / fawazahmed0 FX; Node/tsx scripts for deploy, seeding and the E2E suite; GitHub Actions CI.

## What's real vs simulated

- **Real — Soroban contracts on Stellar Testnet:** SmartAccount, PolicySigner, PriceGuard and X402Escrow, plus demo USDC and EURC SACs. Contract IDs are in the next section.
- **Real — Testnet transactions (28/28 E2E checks):** guarded happy path, policy block, stale-oracle block, and both x402 lanes.
- **Real — oracle feeds:** Reflector SEP-40 reads on-chain plus public FX reference APIs, committed on-chain by PriceGuard.
- **Simulated — mobile-money payout:** SEP-24/31 simulator (MTN MoMo, Airtel, M-Pesa, Tigo Pesa); no fiat moves.
- **Simulated — CCTP bridge:** the EVM burn and Circle attestation are simulated; the deposit into the SmartAccount is a real Stellar transaction.

## Proof on Stellar Testnet

All six transactions below were re-checked against Testnet RPC (`getTransaction` → `SUCCESS`) on 28 Dec 2026. Contract IDs and transaction hashes link to stellar.expert.

**Contracts**

- **SmartAccount** — [CBFQXT35HOLSG2DAZLS6QQCX4YFY5VSPZUGKLB7N4NNFSNXZUYZVB6WE](https://stellar.expert/explorer/testnet/contract/CBFQXT35HOLSG2DAZLS6QQCX4YFY5VSPZUGKLB7N4NNFSNXZUYZVB6WE)
- **PolicySigner** — [CD2XRR2F5RKG6BHNUL42JN3B4SIOZZKEW7HZRYP7IEYJPNCPQIIYNQCX](https://stellar.expert/explorer/testnet/contract/CD2XRR2F5RKG6BHNUL42JN3B4SIOZZKEW7HZRYP7IEYJPNCPQIIYNQCX)
- **PriceGuard** — [CARKGUD6JSQMUB3C7Y43FPY25PKE55ZVFISLKQZMLDDBBK43HUS7SXNL](https://stellar.expert/explorer/testnet/contract/CARKGUD6JSQMUB3C7Y43FPY25PKE55ZVFISLKQZMLDDBBK43HUS7SXNL)
- **X402Escrow** — [CDPJ4Q6HE3IZDHQNQLJRU7NI7P4DO4YMKNY6JE4CIFACRWBY5REFMU7E](https://stellar.expert/explorer/testnet/contract/CDPJ4Q6HE3IZDHQNQLJRU7NI7P4DO4YMKNY6JE4CIFACRWBY5REFMU7E)
- **USDC SAC (demo issuer)** — [CC3S2GAOIS5RXUNDKMUJNRBNLKWMOFWCO7XNSWMSASOP7TWSQL4264HR](https://stellar.expert/explorer/testnet/contract/CC3S2GAOIS5RXUNDKMUJNRBNLKWMOFWCO7XNSWMSASOP7TWSQL4264HR)
- **EURC SAC (demo issuer)** — [CBRS22GLITRORZZ3GBPMBTOIBBKMI4NMPO75HOPW5M6MK2RRGJMUYMBZ](https://stellar.expert/explorer/testnet/contract/CBRS22GLITRORZZ3GBPMBTOIBBKMI4NMPO75HOPW5M6MK2RRGJMUYMBZ)

**Transactions**

- **Guarded happy path** ($18.50 → UGX payout) — `Executed`, passkey-signed — [4c30272f…](https://stellar.expert/explorer/testnet/tx/4c30272fdccbbe75af144b9120bbfbcbed27ec99b7988f946133b6c23317457a)
- **Escrow receipt recorded** — on-chain — [6aa577ad…](https://stellar.expert/explorer/testnet/tx/6aa577ade5540e3892cad23ce312b085c38d7776a142018872b085654a92524d)
- **x402 exact payment** (official `@x402/fetch` client) — `200 OK`, invoice paid — [bf26eb45…](https://stellar.expert/explorer/testnet/tx/bf26eb454baf3be35dbbdf5b2e910594cae22d4c94098ca02c09f6081fef000c)
- **x402 paid from the passkey SmartAccount** (`__check_auth`) — `200 OK`, invoice paid — [4d3a8858…](https://stellar.expert/explorer/testnet/tx/4d3a88584f21fabeff62d826f93dc10208dd97e1cdfc94f26c4f9502352c44bd)
- **Policy block** ($120 vs $50 cap) — `PaymentBlocked` code **1005** — [50b5b945…](https://stellar.expert/explorer/testnet/tx/50b5b945725533924851124e611d0686c1b6cba7672935a07a0a0bb38bd47628)
- **Stale oracle** (EURC/UGX aged) — `PaymentBlocked` code **2003** — [b0d18596…](https://stellar.expert/explorer/testnet/tx/b0d185967daafd33707666db0ffac1e0b4c9bbb8a638ec1a0ed77386812a846f)

Over-cap x402 from the SmartAccount is rejected during simulation: no transaction lands and the invoice stays open.

## Hackathon requirements & how to run

- **Public repo (MIT):** the README covers what it is, who it's for and how to run it; `docs/SECURITY.md` has the threat model; `docs/MARKET-VALIDATION.md` has the market notes.
- **One command for judges:** `npm run judge:setup` (install → deploy → build → start on :3000).
- **Checks:** `npm run verify` = 25 Rust unit tests + 13 passkey/WebAuthn tests + 28-check E2E; `npm run verify:e2e` writes `deployments/verify-report.json`.
- **CI:** fmt, clippy, cargo test, Wasm build, tsc, passkey tests and the production build on every push.
- **Live link and video** are at the top of this page.
- Not audited. All keys are disposable Testnet keys.

## Known limitations

- Testnet only, not audited.
- Mobile money is a SEP-24/31 simulator; the CCTP burn and attestation are simulated (the Stellar deposit is real).
- The demo uses the same software passkey for the agent and for admin; production would use a separate human-held admin passkey.
- `PolicySigner.validate_and_record` is callable by anyone — it can consume daily allowance (griefing) but cannot move funds; production adds a caller allowlist or counters inside SmartAccount.
- UGX/TZS/EUR reference rates come from centralized FX APIs; production swaps them for signed oracle messages.
- The WebAuthn verifier currently checks the challenge binding and the P-256 signature; `rpIdHash`, UP+UV flag and `type: webauthn.get` checks are written and unit-tested but not yet in the deployed contracts.
