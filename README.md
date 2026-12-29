# OrbitalPay

![OrbitalPay — on-chain spend limits for AI agents](deployments/brand/orbitalpay-cover-1200x630.png)

![OrbitalPay project stats — MIT license, languages, key facts](docs/diagrams/stats.gif)

[![License: MIT](https://img.shields.io/badge/License-MIT-34D399.svg?style=flat-square)](LICENSE)
[![CI](https://github.com/mimimoneydev/orbitalpay/actions/workflows/ci.yml/badge.svg)](https://github.com/mimimoneydev/orbitalpay/actions/workflows/ci.yml)
[![Network: Stellar Testnet](https://img.shields.io/badge/Network-Stellar%20Testnet-7C3AED.svg?style=flat-square)](#deployed-contracts-stellar-testnet)
![Tests: 26 Rust · 13 passkey · 28 E2E](https://img.shields.io/badge/Tests-26%20Rust%20%C2%B7%2013%20passkey%20%C2%B7%2028%20E2E-6366F1.svg?style=flat-square)
![Rust + Soroban SDK](https://img.shields.io/badge/Rust-Soroban%20SDK-B7410E.svg?style=flat-square&logo=rust&logoColor=white)
![Next.js 15](https://img.shields.io/badge/Next.js-15-0B1020.svg?style=flat-square&logo=nextdotjs&logoColor=white)
[![Demo video: 2:37 narrated](https://img.shields.io/badge/Demo%20video-2%3A37%20narrated-E11D48.svg?style=flat-square&logo=youtube&logoColor=white)](https://www.youtube.com/watch?v=7adfaI4CJHU)

**On-chain spend limits for AI agents buying APIs, GPU and logistics — with mobile-money settlement in Uganda and Kenya.**

OrbitalPay gives an autonomous agent a **passkey-controlled Stellar treasury** with on-chain spend caps, an allowlisted merchant set and a dual-oracle FX guard. The agent pays **real x402 v2 invoices** on Soroban; the merchant gets a local-currency payout through a **SEP-24/31 simulator** today, with a licensed anchor as the production integration.

- **Live demo (Stellar Testnet, disposable keys):** <https://wbapp-xu0ljgke6nwopfyexsj1mf.app.workbuddy.cc/?sharecode=GMQ5BHRG7U>
- **Code (MIT):** <https://github.com/mimimoneydev/orbitalpay>
- **Demo video (2:37, narrated):** <https://www.youtube.com/watch?v=7adfaI4CJHU>
- **Hackathon:** Stellar Hacks: Full Orbit (Dec 14–29, 2026)

- **The passkey — not a server key — authorizes money.** `execute_payment`, `withdraw`, `add_passkey`, `remove_passkey` and `set_guardians` all require a WebAuthn P-256 assertion bound to a single-use nonce. The server-held owner key is a relayer that pays fees; it cannot move funds or change the account on its own.
- **Real x402 v2 exact-scheme payments.** `402 → PAYMENT-REQUIRED → PAYMENT-SIGNATURE → PAYMENT-RESPONSE`, settled on Stellar Testnet by a self-hosted facilitator built on the official `@x402/stellar` scheme and proven with the official `@x402/fetch` client.
- **Live oracle feeds.** PriceGuard's two sources per pair are fetched from **Reflector's on-chain SEP-40 oracles** (testnet crypto + mainnet FX for KES) and independent FX reference APIs, then committed on-chain; median, freshness and 2.0% deviation are enforced by the contract.
- **Shareable checkout.** Every invoice gets a public `/pay/<id>` page and a copyable x402 endpoint URL for external agents.

---

## Why OrbitalPay is different

- **Guardrails live inside the account's own auth hook.** `SmartAccount` is a Soroban custom account: `__check_auth` verifies the passkey and runs **PriceGuard + PolicySigner on every `transfer` context** — guarded payments, withdrawals, and even a plain x402 `transfer` paid straight from the account. A spend limit in a backend can be routed around; this one is enforced by the chain before the token moves.
- **Passkey authority, relayer-only fees.** Every privileged mutation (payments, withdrawals, passkey add/remove, guardians, policy, allowlist, oracle feeds) requires a WebAuthn assertion from a registered passkey; the server key only co-signs and pays fees, and admin digests are read + signed + submitted under one relayer lock.
- **FX is checked in the payment path.** A stale (>1h) or diverging (>2%) quote returns `PaymentBlocked` **2003** from PriceGuard before PolicySigner even runs; an over-cap or non-allowlisted merchant returns **1005**. The nonce does not advance and no payout is issued.
- **x402 v2 exact scheme with a custom-account payer.** The official `@x402/fetch` client pays an OrbitalPay invoice end-to-end, and a `ClientStellarSigner` lets the passkey `SmartAccount` itself be the x402 payer — proven on Testnet, including an over-cap transfer rejected during simulation.
- **Built to be checked, not just described.** One command for judges (`npm run judge:setup`), 28/28 automated E2E checks against Testnet, 26 Rust unit tests, 13 passkey/WebAuthn tests, and every flow in this README links to a real transaction.

---

## System architecture

![OrbitalPay system architecture — animated tour of the six layers](docs/diagrams/architecture.gif)

*Animated tour: clients → Next.js web → SmartAccount → PolicySigner + PriceGuard → USDC/EURC SAC + X402Escrow → external rails. [Open the full-size poster](docs/diagrams/architecture.png) · source: [`docs/diagrams/architecture.html`](docs/diagrams/architecture.html).*

| Layer | What it does | Code |
|---|---|---|
| **Clients & surfaces** | Operator (browser passkey, Touch ID / Face ID), autonomous agent (software passkey + scenario runner), external x402 clients (`@x402/fetch`, `ClientStellarSigner`), merchant portal and public `/pay/<id>` checkout | `web/src/app`, `web/src/components` |
| **OrbitalPay web — Next.js 15** | 11 API routes + server libs: `chain.ts` (relayer lock, tx builder), passkey P-256, self-hosted x402 facilitator (`@x402/stellar` exact), `oracle-sources`, `agent-engine` | `web/src/app/api`, `web/src/lib` |
| **SmartAccount** | Custom Soroban account: passkey authority, single-use nonce, guardrail pointers, `__check_auth` enforces PriceGuard + PolicySigner on every transfer | `contracts/smart-account` |
| **PolicySigner** | Per-tx cap ($50), rolling 24h limit ($200), merchant allowlist; passkey-gated admin | `contracts/policy-signer` |
| **PriceGuard** | Two independent sources per FX pair, median, 1h staleness, 2% max deviation; passkey-gated admin | `contracts/price-guard` |
| **X402Escrow** | Replay-safe settlement receipts per invoice | `contracts/x402-escrow` |
| **USDC / EURC SAC** | Demo issuer tokens (Stellar Asset Contracts) that settle every lane | `web/src/lib/testnet-deployments.json` |
| **External rails** | Reflector SEP-40 oracles, FX reference APIs (open.er-api.com, fawazahmed0), SEP-24/31 payout simulator, CCTP-style bridge, stellar.expert + Soroban RPC | `web/src/lib/oracle-sources.ts`, `anchor.ts`, `cctp.ts` |

### Passkey authority model

| Action | Authorized by | Digest domain |
|---|---|---|
| `execute_payment` | passkey + relayer co-sign | `ORBITALPAY_PAYMENT_V1` (binds contract, to, token, amount, invoice id, FX pair, rate, nonce) |
| `withdraw` | passkey + relayer co-sign | `ORBITALPAY_WITHDRAW_V1` |
| `add_passkey` / `remove_passkey` | existing passkey + relayer co-sign | `ORBITALPAY_PASSKEY_ADMIN_V1` |
| `set_guardians` | existing passkey + relayer co-sign | `ORBITALPAY_GUARDIANS_V1` |
| `__check_auth` (custom account, e.g. x402 `transfer`) | registered passkey assertion over the Soroban auth digest | Soroban `HashIdPreimage` + PriceGuard + PolicySigner enforced on every transfer |
| `PolicySigner.set_policy` / `set_merchant` | admin passkey + relayer co-sign | `ORBITALPAY_POLICY_V1` / `ORBITALPAY_MERCHANT_V1` |
| `PriceGuard.update_feeds` / `set_config` | admin passkey + relayer co-sign | `ORBITALPAY_FEED_V1` / `ORBITALPAY_ORACLE_CONFIG_V1` |

The relayer (`owner`) key only builds transactions and pays fees. Every privileged mutation above requires a WebAuthn P-256 assertion from a registered passkey (shared verifier crate `contracts/orbital-auth`), bound to a single-use on-chain nonce so signatures cannot be replayed. Each passkey is also bound to its registered relying-party hash (`SHA256(rpId)`) and assertions must carry the UP+UV flags and a `webauthn.get` ceremony — see [Honest limitations](#honest-limitations) for the deployment status of that hardening.

Full threat model, replay protection, oracle and x402 security notes: [`docs/SECURITY.md`](docs/SECURITY.md).

---

## Payment data flow

![OrbitalPay payment data flow — guarded lane, blocked paths, and the two x402 lanes](docs/diagrams/dataflow.gif)

*Animated walkthrough: the guarded lane step by step (1 → 10), the two on-chain ways a payment stops (2003 / 1005), then the x402 exact lane and the x402-from-SmartAccount lane. [Open the full-size poster](docs/diagrams/dataflow.png) · source: [`docs/diagrams/dataflow.html`](docs/diagrams/dataflow.html).*

### Guarded lane — agent payment through the passkey treasury

| # | Step | Where | What happens |
|---|---|---|---|
| 1 | Agent asks to buy | `/api/agent/execute` | Agent or operator starts a guarded purchase (scenario or custom checkout). |
| 2 | 402 invoice challenge | `GET /api/x402/invoice` | Server answers HTTP 402 with a `PAYMENT-REQUIRED` offer (x402 v2, exact scheme, `stellar:testnet`). |
| 3 | `PriceGuard.verify_rate` | PriceGuard | Dual-source median (Reflector + FX reference) must be fresh (≤ 1h) and within 2% deviation. |
| 4 | `PolicySigner.validate_and_record` | PolicySigner | $50 per-tx cap, $200 rolling 24h limit, merchant allowlist — then records the spend. |
| 5 | Passkey signs the digest | `orbital-auth` | WebAuthn P-256 assertion over `ORBITALPAY_PAYMENT_V1`, bound to the account nonce; the relayer co-signs and pays fees. |
| 6 | `SmartAccount.execute_payment` | SmartAccount | Custom account verifies the assertion on-chain and increments the single-use nonce. |
| 7 | USDC SAC transfer | USDC SAC | The token contract moves 18.50 USDC from the treasury to the allowlisted merchant. |
| 8 | `X402Escrow.record_settlement` | X402Escrow | Replay-safe settlement receipt for the invoice. |
| 9 | SEP-24/31 payout | Anchor simulator | Local-currency payout (UGX / KES via MTN MoMo, Airtel, M-Pesa, Tigo Pesa) — simulated, no fiat moves. |
| 10 | Resource released | `/api/x402/invoice` | Invoice marked paid; the resource is released with the settlement receipt and explorer tx hashes. |

### Blocked paths — how a payment stops on-chain

- **Stale oracle → `PaymentBlocked` 2003 (`ErrStaleOracle`)** — PriceGuard rejects before PolicySigner runs: no transfer, no escrow receipt, no payout, nonce unchanged.
- **Over cap / not allowlisted → `PaymentBlocked` 1005 (`ExceedsTxCap`)** — PolicySigner rejects: no transfer, no receipt, no payout, nonce unchanged.
- **Over-cap x402 from the SmartAccount** — `__check_auth` → PolicySigner rejects during simulation: no transaction lands and the invoice stays open.

### x402 v2 lanes — the same invoices, paid by external agents

- **x402 exact (cyan):** external client (`@x402/fetch` + `@x402/stellar`) → 402 + `PAYMENT-REQUIRED` → `PAYMENT-SIGNATURE` → self-hosted facilitator verify + settle → `USDC.transfer(payer → merchant)` → `200 OK` + `PAYMENT-RESPONSE`.
- **x402 from the passkey SmartAccount (amber):** `ClientStellarSigner` signs the Soroban auth digest with the passkey → facilitator simulates and submits → `SmartAccount.__check_auth` runs PriceGuard + PolicySigner on the transfer → `USDC.transfer` → `200 OK`. Payer is the contract; over-cap transfers are rejected in simulation.

---

## What is real vs simulated

| Layer | Status | Evidence |
|---|---|---|
| Passkey SmartAccount, PolicySigner, PriceGuard, X402Escrow | **Real Soroban contracts on Stellar Testnet** | Contract IDs below; 26 Rust unit tests |
| Guarded payment (happy path), policy block, stale-oracle block | **Real Testnet transactions** | 28/28 `npm run verify:e2e`; hashes below |
| x402 v2 exact-scheme payment (G-account payer) | **Real Testnet settlement** via self-hosted `@x402/stellar` facilitator | `x402Payment` tx in `deployments/verify-report.json` |
| x402 payment **straight from the passkey SmartAccount** | **Real Testnet settlement** via `SmartAccount.__check_auth` (custom account) | `x402SmartAccountPayment` tx; over-cap x402 rejected on-chain |
| Policy / allowlist / oracle admin | **Passkey-signed on-chain** (admin passkey + relayer co-sign) | `PolicySigner.set_policy`, `PriceGuard.update_feeds` |
| USDC / EURC balances, escrow receipts | **Real Testnet SAC balances** | `SmartAccount.balance`, `X402Escrow.total_settlements` |
| Oracle feeds | **Real Reflector on-chain reads** (USDC/USD, EURC/USD, KES/USD) + public FX reference APIs (UGX, TZS, EUR) committed on-chain | `oracle.sources` in `/api/stellar/status` |
| Mobile-money payout (MTN MoMo, Airtel, M-Pesa, Tigo Pesa) | **SEP-24/31 simulator** — sandbox receipts/webhooks, no fiat moves | `web/src/lib/anchor.ts` |
| CCTP bridge | **CCTP-style bridge**: simulated EVM burn + simulated attestation, **real Stellar deposit** into SmartAccount | `web/src/lib/cctp.ts`, `mintAndDepositUsdc` |
| USDT0 / XLM display balances | Demo values | UI only |

Not audited. All keys are disposable Stellar Testnet keys.

---

## Deployed contracts (Stellar Testnet)

| Contract | ID |
|---|---|
| **SmartAccount** (passkey authority + custom account) | `CBFQXT35HOLSG2DAZLS6QQCX4YFY5VSPZUGKLB7N4NNFSNXZUYZVB6WE` |
| **PolicySigner** (passkey-gated admin) | `CD2XRR2F5RKG6BHNUL42JN3B4SIOZZKEW7HZRYP7IEYJPNCPQIIYNQCX` |
| **PriceGuard** (passkey-gated admin) | `CARKGUD6JSQMUB3C7Y43FPY25PKE55ZVFISLKQZMLDDBBK43HUS7SXNL` |
| **X402Escrow** | `CDPJ4Q6HE3IZDHQNQLJRU7NI7P4DO4YMKNY6JE4CIFACRWBY5REFMU7E` |
| Demo USDC SAC | `CC3S2GAOIS5RXUNDKMUJNRBNLKWMOFWCO7XNSWMSASOP7TWSQL4264HR` |
| Demo EURC SAC | `CBRS22GLITRORZZ3GBPMBTOIBBKMI4NMPO75HOPW5M6MK2RRGJMUYMBZ` |

Accounts (public): relayer owner `GCVDL5RF…EWBG2S` · merchant `GDYEDDTC…XAFEHN` · supplier `GDSEWUEN…375YN` · x402 facilitator `GDC6S3UV…AYCIW` · x402 payer `GB5X7ZMT…LXEQ6`.

Policy: $50 per-tx cap, $200 daily limit, 2.0% max oracle deviation, 1h freshness. Disposable testnet secrets live in `web/.env.local` and `deployments/testnet.json` (both gitignored — regenerate with `npm run deploy:testnet`). Only public IDs are in `web/src/lib/testnet-deployments.json`.

---

## Quickstart

**Prerequisites:** Node.js 20+, npm. For contracts / fresh deployment: Rust with `wasm32v1-none` and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) v30+.

**Fastest path for judges — one command:**

```bash
npm run judge:setup     # npm install → deploy:testnet → build → start on http://localhost:3000
```

**Or step by step:**

```bash
npm install
npm run deploy:testnet   # fresh contracts, demo USDC/EURC, live feeds, allowlist, .env.local
npm run dev              # http://localhost:3000
```

`web/.env.local` and `deployments/testnet.json` are already populated in this workspace with a live Testnet deployment. `npm run deploy:testnet` rebuilds all four Wasm contracts, creates/funds keys, deploys everything, seeds live feeds (passkey-signed) and writes the env files. A fresh clone of the public repo was verified end-to-end with `npm run judge:setup`.

### One-command checks

```bash
# Terminal 1 — keep the web app running
npm run dev

# Terminal 2
npm run verify          # contract tests + passkey tests + 28-check E2E (server must be running)
npm run verify:e2e      # E2E only → writes deployments/verify-report.json
npm run test:contracts  # 26 Rust unit tests, no network
npm run test:passkey    # 13 WebAuthn / DER / digest tests, no network
npm run typecheck
npm run build
```

CI (`.github/workflows/ci.yml`): `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` (26), `stellar contract build` with stellar-cli v30 (Wasm), `tsc --noEmit`, passkey tests, production build.

---

## Latest verification (Stellar Testnet)

`npm run verify:e2e` passed **28/28 checks** on 2026-12-26 (see [`deployments/verify-report.json`](deployments/verify-report.json)):

| Flow | Result | Transaction |
|---|---|---|
| Guarded happy path ($18.50 USDC → MTN MoMo 79,701 UGX @ live median 4,308.18) | `Executed` on-chain, passkey-signed | `4c30272fdccbbe75af144b9120bbfbcbed27ec99b7988f946133b6c23317457a` |
| X402Escrow receipt | recorded on-chain | `6aa577ade5540e3892cad23ce312b085c38d7776a142018872b085654a92524d` |
| **Real x402 exact payment** (official `@x402/fetch` client → facilitator settlement) | `200 OK`, invoice paid | `bf26eb454baf3be35dbbdf5b2e910594cae22d4c94098ca02c09f6081fef000c` |
| **x402 paid from the passkey SmartAccount** (custom account `__check_auth`, payer = contract `CBFQXT35…`) | `200 OK`, invoice paid | `4d3a88584f21fabeff62d826f93dc10208dd97e1cdfc94f26c4f9502352c44bd` |
| Over-cap x402 transfer from SmartAccount ($120 vs $50 cap) | rejected on-chain during simulation (`__check_auth` → PolicySigner); invoice stays open | — |
| Policy block ($120 vs $50 cap) | `PaymentBlocked` code **1005** (`ExceedsTxCap`) | `50b5b945725533924851124e611d0686c1b6cba7672935a07a0a0bb38bd47628` |
| Stale oracle (EURC/UGX aged) | `PaymentBlocked` code **2003** (`ErrStaleOracle`) | `b0d185967daafd33707666db0ffac1e0b4c9bbb8a638ec1a0ed77386812a846f` |

Reconciliation: nonce **8 → 9**, escrow receipts **32 → 35** (guarded + 2 x402 lanes), SmartAccount USDC **4,851.25 → 4,832.50** (−$18.75: $18.50 guarded + $0.25 x402 from the SmartAccount).

---

## Demo video

[![Watch the OrbitalPay demo on YouTube](https://img.youtube.com/vi/7adfaI4CJHU/maxresdefault.jpg)](https://www.youtube.com/watch?v=7adfaI4CJHU)

**Watch on YouTube:** <https://www.youtube.com/watch?v=7adfaI4CJHU> — 2 min 37 s, 1920×1080, narrated (en-US-AndrewNeural) with burned-in captions. It walks through the problem, the architecture, the live app on Testnet (happy path, policy block 1005, stale oracle 2003), the real x402 flow (including the SmartAccount paying via `__check_auth`), and the hackathon tech/proof panel.

The same cut is also in the repo: [`deployments/demo/OrbitalPay-Demo.mp4`](deployments/demo/OrbitalPay-Demo.mp4). Sources (stage HTML, screenshots, narration script, timeline, mix script) are in [`deployments/demo/`](deployments/demo/).

## Screenshots

| | |
|---|---|
| ![Landing hero](deployments/qa/landing-final-dark.png) | ![User treasury dashboard](deployments/qa/user-light-full.png) |
| Landing — hero, live oracle ticker, scenario launcher | `/user` — passkey treasury, guardrails, oracle panel, agent console |
| ![Merchant portal](deployments/qa/merchant-dark-full.png) | ![Public checkout](deployments/qa/pay-open-light.png) |
| `/merchant` — x402 invoices, payouts, API logs | `/pay/<id>` — shareable x402 checkout for external agents |
| ![Live ledger drawer](deployments/qa/user-ledger-drawer.png) | ![Receipt modal](deployments/qa/user-receipt-modal.png) |
| Live ledger drawer — payments, blocks, payouts, passkey changes | Settlement receipt with explorer links |

More captures (mobile, dark mode, agent console) are in [`deployments/qa/`](deployments/qa/).

---

## Demo guide (60 seconds)

1. **Landing** (`/`) — live oracle ticker, treasury card, one-click scenario launcher.
2. **Happy path** — agent fetches a 402 invoice, PriceGuard verifies USD/UGX against live Reflector + FX feeds, PolicySigner passes, passkey signs, SmartAccount settles on Soroban, X402Escrow records the receipt, MTN MoMo payout is issued and the resource is released with the settlement receipt.
3. **Policy block** — $120 checkout against the $50 cap → on-chain `PaymentBlocked` **1005**, no payout, nonce unchanged.
4. **Stale oracle** — EURC/UGX aged → `PaymentBlocked` **2003**, PriceGuard blocks before PolicySigner.
5. **Real x402 lane** — merchant creates an invoice (`/merchant`), copies the public `/pay/<id>` link or endpoint URL, and any x402 client pays with `PAYMENT-SIGNATURE`; or run `npm run verify:e2e` to watch the official client do it.
6. **Oracle panel** — toggle the stale-oracle switch or press **Refresh feeds** to push live Reflector + FX quotes on-chain. Stale pairs also auto-refresh in the background (≤ once/min; EURC/UGX is skipped while the stale switch is armed).
7. **Passkey wallet** — create a real Touch ID / Face ID passkey (`SmartAccount.add_passkey`, passkey-signed), then pay with it from the agent console. The 1-click software passkey keeps the autonomous agent working.
8. **Send Mobile Money** — standalone payout: passkey-signed `SmartAccount.withdraw` on-chain, then SEP-24/31 simulator payout.
9. **CCTP-style bridge** — simulated EVM burn/attestation + real Testnet deposit into SmartAccount.
10. **Live ledger drawer** — unified feed of payments, blocks, payouts, policy, oracle and passkey changes.

---

## Real x402 v2 integration

**Challenge** (`GET /api/x402/invoice?amount=0.50` or `?id=<invoice_id>`):

```http
HTTP/1.1 402 Payment Required
PAYMENT-REQUIRED: base64({"x402Version":2,"resource":{...},"accepts":[{
  "scheme":"exact","network":"stellar:testnet","asset":"<USDC SAC>",
  "amount":"5000000","payTo":"<merchant>","maxTimeoutSeconds":300,
  "extra":{"areFeesSponsored":true}}]})
```

**Pay with the official client** (`@x402/fetch` + `@x402/stellar`):

```ts
import { wrapFetchWithPaymentFromConfig } from '@x402/fetch';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme } from '@x402/stellar/exact/client';

const signer = createEd25519Signer(process.env.X402_PAYER_SECRET, 'stellar:testnet');
const pay = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: 'stellar:*', client: new ExactStellarScheme(signer) }],
  spendControls: { maxAmountPerPayment: false, allowedAssets: [{ network: 'stellar:testnet', asset: USDC_SAC, maxAmountPerPayment: '10000000' }] },
});
const res = await pay('http://localhost:3000/api/x402/invoice?id=<invoice_id>'); // → 200 + PAYMENT-RESPONSE
```

- **Settlement:** OrbitalPay runs the exact-scheme facilitator itself (`@x402/stellar/exact/facilitator`). The facilitator key sponsors fees and submits the payer-signed Soroban `transfer(payer → merchant, amount)`; it never controls payer funds.
- **Guarded lane:** the autonomous agent settles through SmartAccount (PriceGuard → PolicySigner → passkey) and releases the resource with `X-ORBITAL-SETTLEMENT: base64({invoiceId, txHash})`, verified against the invoice's on-chain settlement tx. It is not an x402 payment proof.
- **Replay protection:** an already-paid invoice rejects new `PAYMENT-SIGNATURE` headers before the facilitator is called.
- **SmartAccount as the x402 payer (implemented):** `SmartAccount` implements Soroban's `CustomAccountInterface` (`__check_auth`). A client passes a custom `ClientStellarSigner` (`web/src/lib/x402-account-signer.ts`) whose `authorizeEntry` signs the Soroban auth digest with the passkey; the host then calls `__check_auth`, which verifies the passkey and enforces **PriceGuard + PolicySigner on every `transfer` context** before the token moves. `npm run verify:e2e` settles a real invoice this way (payer = `CBFQXT35…`) and proves a $120 transfer is rejected on-chain.
- **Facilitator note:** the stock `@x402/stellar` facilitator rejects any simulation that contains contract events other than the single token `transfer`; a custom-account `__check_auth` legitimately emits guardrail events (`PolicyRecorded`, …). OrbitalPay's self-hosted facilitator keeps the official validation verbatim but feeds it only events from the expected token contract, so the transfer must still be unique and match from / to / amount / asset exactly.

---

## Oracle feeds

| Pair | Source 1 | Source 2 |
|---|---|---|
| `USDC_USD` | Reflector testnet crypto oracle `lastprice(USDC)` | USD peg reference (1.0000) |
| `EURC_USD` | Reflector testnet crypto oracle `lastprice(EURC)` | EUR/USD FX reference (er-api / fawazahmed0) |
| `USD_UGX` | open.er-api.com | fawazahmed0 currency API |
| `USD_KES` | Reflector mainnet FX oracle `lastprice(KES)` (read-only) | open.er-api.com |
| `USD_TZS` | open.er-api.com | fawazahmed0 currency API |
| `EURC_UGX` | EURC/USD × USD/UGX (source 1) | EUR/USD × USD/UGX (source 2) |

`POST /api/oracle { "refreshAll": true }` fetches all pairs, commits them with real observation timestamps via `PriceGuard.update_feeds`, and records per-pair sources in `oracle.sources`. `GET /api/stellar/status` shows `live` flags. If every source for a pair fails, the relayer falls back to the deployment snapshot and marks `live: false`. Reflector oracle IDs live in `web/src/lib/oracle-sources.ts`; override the mainnet RPC with `ORACLE_MAINNET_RPC_URL`.

---

## API reference

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/x402/invoice?amount=18.5&currency=USDC` | Create invoice → HTTP 402 + `PAYMENT-REQUIRED` (x402 v2) |
| `GET` | `/api/x402/invoice?id=<id>` | 402 challenge; with `PAYMENT-SIGNATURE` verifies + settles via facilitator → 200 + `PAYMENT-RESPONSE`; with `X-ORBITAL-SETTLEMENT` releases the guarded lane |
| `POST` | `/api/x402/invoice` | Create an invoice programmatically (returns `challengeUrl`, `payUrl`, requirements) |
| `GET` | `/api/invoice/<id>` | Public invoice view for the `/pay/<id>` checkout page |
| `POST` | `/api/agent/execute` | Run `happy`, `policy_block`, `stale_oracle` or a `custom` checkout through the guarded lane |
| `POST` | `/api/agent/browser-payment` | Prepare a digest for browser-passkey signing (`action:"prepare"`), then submit the assertion (`action:"submit"`) |
| `POST` | `/api/passkey/register` | Register a browser P-256 passkey via passkey-signed `SmartAccount.add_passkey` |
| `POST` | `/api/anchor/disburse` | Passkey-signed `SmartAccount.withdraw` + SEP-24/31 simulator payout |
| `GET` | `/api/anchor/info` | SEP-24/31 simulator capability document |
| `POST` | `/api/cctp/bridge` | CCTP-style bridge: simulated burn/attestation + real Testnet deposit |
| `POST` | `/api/policy` | Update caps/allowlist/config (passkey-signed `PolicySigner` / `PriceGuard`; relayer co-signs) |
| `POST` | `/api/oracle` | `{stale:boolean}` age/restore EURC/UGX; `{refreshAll:true}` push live feeds |
| `GET` | `/api/stellar/status` | Dashboard state merged with live Soroban RPC (policy, balances, feeds, nonce, escrow) |

---

## Scripts

| Command | What it does |
|---|---|
| `npm run judge:setup` | One command for judges: `npm install` → `deploy:testnet` → `build` → `start` (skips deploy if `web/.env.local` exists; `FORCE_DEPLOY=1` to redeploy). |
| `npm run dev` | Start Next.js dashboard + API on port 3000. |
| `npm run deploy:testnet` | Fresh Testnet deploy: builds Wasm, creates/funds keys (owner, deployer, merchant, supplier, x402 payer), deploys contracts + demo USDC/EURC SACs, allowlists merchants, seeds feeds, deposits 5,000 USDC + 1,000 EURC into SmartAccount, funds the x402 payer with 100 USDC, writes manifests + `.env.local`. |
| `npm run seed` | Fund unfunded accounts via Friendbot, ensure trustlines, refresh stale feeds, clear the stale flag, ensure allowlist, run one live happy-path settlement if none exists (`-- --no-live` skips settlement). |
| `npm run verify:e2e` | 28-check automated test (x402 v2 challenge, guarded happy path, settlement receipt, real `@x402/fetch` payment, x402 from the passkey SmartAccount via `__check_auth`, over-cap x402 rejection, policy block, stale-oracle block, oracle restore, nonce/escrow/balance reconciliation). |
| `npm run test:contracts` | 26 Rust unit tests across the four contracts + `orbital-auth`. |
| `npm run test:passkey` | 13 WebAuthn / DER → low-S raw / digest-binding tests. |
| `npm run verify` | contracts + passkey + E2E. |

---

## Repository layout

```text
OrbitalPay/
├── contracts/                 # Rust + Soroban workspace
│   ├── orbital-auth/          # shared WebAuthn P-256 verifier (passkey assertions, digests, rpIdHash / flags / type)
│   ├── smart-account/         # passkey authority + custom account (__check_auth): execute_payment, withdraw, admin
│   ├── policy-signer/         # per-tx cap, daily limit, allowlist (passkey-gated admin)
│   ├── price-guard/           # dual-source median, staleness, 2% deviation (passkey-gated admin)
│   └── x402-escrow/           # replay-safe settlement receipts
├── web/                       # Next.js 15 App Router + TypeScript + Tailwind
│   └── src/
│       ├── app/               # /, /user, /merchant, /pay/[id], 11 API routes
│       ├── components/        # layout, user, merchant, shared, ui
│       └── lib/               # chain, passkey, der, x402, x402-facilitator, x402-account-signer, oracle-sources, agent-engine, anchor, cctp, store
├── scripts/                   # deploy-testnet.sh, judge-setup.sh, admin-seed.ts, fund-and-seed.ts, verify-e2e.ts, test-passkey.ts
├── docs/
│   ├── SECURITY.md            # threat model, replay protection, oracle & x402 notes
│   ├── MARKET-VALIDATION.md   # wedge, market data, pricing, competitor table
│   └── diagrams/              # animated architecture / data-flow / stats GIFs + HTML sources + render.mjs
├── deployments/
│   ├── brand/                 # logo, lockups, cover image, icons (SVG + PNG) + build/render scripts
│   ├── demo/                  # narrated demo video + stage, shots, narration, timeline, audio sources
│   ├── qa/                    # screenshots of the live app
│   ├── verify-report.json     # latest 28/28 E2E run (tx hashes, reconciliation)
│   └── testnet.json           # gitignored: disposable keys + deployment manifest
├── .github/workflows/ci.yml   # contracts (fmt, clippy, test, wasm via stellar-cli) + web CI
├── LICENSE                    # MIT
└── README.md
```

---

## Brand & diagrams

- **Logo & cover:** `deployments/brand/orbitalpay-icon.svg` (app icon), `orbitalpay-mark.svg` (mark only), `orbitalpay-lockup-{dark,light}[-tagline].svg`, `orbitalpay-cover-1200x630.png`, PNG exports at 1024/512/256/128/64. Rebuild: `python3 deployments/brand/build_logo.py && node deployments/brand/render_logo.mjs`.
- **Animated diagrams:** the three GIFs above are rendered deterministically from HTML stages (`docs/diagrams/*.html`, each exposes `window.renderAt(t)`) with Playwright + ffmpeg: `node docs/diagrams/render.mjs` (needs Playwright Chromium and ffmpeg; `GIF_FPS`, `GIF_COLORS`, `GIF_BAYER` tune output). Poster PNGs are exported next to each GIF.

---

## Market fit & roadmap

The wedge, sourced market data, pricing model, competitor table, interview script and LOI template are in [`docs/MARKET-VALIDATION.md`](docs/MARKET-VALIDATION.md). Short version: **AI-agent operators and cloud/API resellers in Uganda and Kenya** need on-chain spend limits before they let an agent pay, and need the payout in local mobile money. OrbitalPay charges **0.8% FX spread + $0.05 per payout** vs. 3–5% typical remittance spreads.

### Honest limitations

- **Testnet only, not audited.** Disposable keys; do not reuse on mainnet.
- **Mobile money is a SEP-24/31 simulator**; no fiat moves. Real anchor integration is the next step.
- **CCTP-style bridge** simulates the EVM burn and Circle attestation; the Stellar deposit is real.
- **WebAuthn hardening is in the repo, not yet redeployed.** The verifier in `contracts/orbital-auth` now binds each assertion to the passkey's registered `rpIdHash`, requires UP+UV flags and a `webauthn.get` ceremony (tested by `rejects_assertions_with_wrong_rp_id_flags_or_type`). The Testnet contracts listed above are the 2026-12-22 deployment and predate that change — run `npm run deploy:testnet` to redeploy with it.
- **PolicySigner / PriceGuard admin requires the admin passkey** (same software passkey as the demo agent). The relayer can neither change caps/allowlist/feeds nor move funds alone; a production deployment would use a separate human-held admin passkey and a multisig/rotation policy.
- **`PolicySigner.validate_and_record` is callable by anyone** (documented griefing: can consume daily allowance, cannot move funds). Production: caller allowlist or counters inside SmartAccount.
- **FX reference APIs are centralized** (UGX, TZS, EUR); production replaces them with signed on-chain oracle messages (Reflector SEP-40 / RedStone / Pyth).
- **x402 from the SmartAccount** is proven in `verify:e2e` with the software demo passkey and the official `@x402/fetch` client; the in-browser Touch ID variant of that exact flow shares the same `authorizeEntry` path but has not been exercised with a physical authenticator.
- **Real-device Touch ID / Face ID prompt** is wired and DER-conversion-tested in Node, but a physical biometric prompt should be verified once manually before judging.

---

## License

**MIT License** — © 2026 OrbitalPay contributors.

OrbitalPay is free and open-source software: you may use, copy, modify, merge, publish, distribute, sublicense and sell copies of it, provided the copyright notice and permission notice are included in all copies. The software is provided "as is", without warranty of any kind. See [`LICENSE`](LICENSE) for the full text.

[![License: MIT](https://img.shields.io/badge/License-MIT-34D399.svg?style=flat-square)](LICENSE)
