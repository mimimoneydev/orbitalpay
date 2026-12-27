# OrbitalPay

**On-chain spend limits for AI agents buying APIs, GPU and logistics — with mobile-money settlement in Uganda and Kenya.**

OrbitalPay gives an autonomous agent a **passkey-controlled Stellar treasury** with on-chain spend caps, an allowlisted merchant set and a dual-oracle FX guard. The agent pays **real x402 v2 invoices** on Soroban; the merchant gets a local-currency payout through a **SEP-24/31 simulator** today, with a licensed anchor as the production integration.

**Live demo (on-chain mode, Stellar Testnet, disposable keys):** <https://wbapp-xu0ljgke6nwopfyexsj1mf.app.workbuddy.cc/?sharecode=GMQ5BHRG7U> · **Code:** <https://github.com/mimimoneydev/orbitalpay> · **Demo video (2:37, narrated):** [`deployments/demo/OrbitalPay-Demo.mp4`](deployments/demo/OrbitalPay-Demo.mp4)

Built for **Stellar Hacks: Full Orbit** (Dec 14–29, 2026).

- **The passkey — not a server key — authorizes money.** `execute_payment`, `withdraw`, `add_passkey`, `remove_passkey` and `set_guardians` all require a WebAuthn P-256 assertion bound to a single-use nonce. The server-held owner key is a relayer that pays fees; it cannot move funds or change the account on its own.
- **Real x402 v2 exact-scheme payments.** `402 → PAYMENT-REQUIRED → PAYMENT-SIGNATURE → PAYMENT-RESPONSE`, settled on Stellar Testnet by a self-hosted facilitator built on the official `@x402/stellar` scheme and proven with the official `@x402/fetch` client.
- **Live oracle feeds.** PriceGuard's two sources per pair are fetched from **Reflector's on-chain SEP-40 oracles** (testnet crypto + mainnet FX for KES) and independent FX reference APIs, then committed on-chain; median, freshness and 2.0% deviation are enforced by the contract.
- **Shareable checkout.** Every invoice gets a public `/pay/<id>` page and a copyable x402 endpoint URL for external agents.

---

## What is real vs simulated

| Layer | Status | Evidence |
|---|---|---|
| Passkey SmartAccount, PolicySigner, PriceGuard, X402Escrow | **Real Soroban contracts on Stellar Testnet** | Contract IDs below; 25 Rust unit tests |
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

## Architecture

```text
                        ┌──────────────────────────────────────────────────────────────┐
  Agent / operator      │                     OrbitalPay web (Next.js)                 │
  (browser passkey or   │                                                              │
   software agent key)  │  /user  Treasury · guardrails · agent console                │
        │               │  /merchant  x402 invoices · payouts · API logs              │
        │               │  /pay/<id>  public shareable checkout                       │
        │               └───────────────┬──────────────────────────────────────────────┘
        │                               │
        │  WebAuthn P-256 assertion     │  /api/agent/execute  (guarded lane)
        │  over domain-separated digest │  /api/x402/invoice   (x402 v2 + facilitator)
        ▼                               ▼
┌─────────────────────┐    verify_rate    ┌─────────────────────┐   validate_and_record   ┌─────────────────────┐
│    SmartAccount     │ ────────────────▶ │     PriceGuard      │                         │    PolicySigner     │
│  (passkey authority)│                   │ dual-source median  │                         │ per-tx cap · daily  │
│  nonce · passkeys   │ ◀──────────────── │ staleness · 2% dev  │                         │ limit · allowlist   │
│  guardrail pointers │                   └─────────▲───────────┘                         └─────────▲───────────┘
└─────────┬───────────┘                             │ update_feeds (admin)                      │
          │ execute_payment / withdraw              │                                           │
          ▼                                         │                                           │
┌─────────────────────┐    transfer      ┌──────────┴───────────┐                     ┌─────────┴───────────┐
│  USDC / EURC SAC    │ ◀─────────────── │  Reflector oracles   │                     │  relayer (owner)    │
│  (demo issuer)      │                  │  + FX reference APIs │                     │  pays fees only     │
└─────────────────────┘                  └──────────────────────┘                     └─────────────────────┘

  Standard x402 lane:  x402 client ──402/PAYMENT-SIGNATURE──▶ /api/x402/invoice ──verify+settle──▶ self-hosted
                       (@x402/fetch)                          (PAYMENT-REQUIRED)      facilitator (@x402/stellar exact)
                                                                                           │
                                                                                           ▼
                                                                          USDC.transfer(payer → merchant) on Testnet
```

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

The relayer (`owner`) key only builds transactions and pays fees. Every privileged mutation above requires a WebAuthn P-256 assertion from a registered passkey (shared verifier crate `contracts/orbital-auth`), bound to a single-use on-chain nonce so signatures cannot be replayed.

Full threat model, replay protection, oracle and x402 security notes: [`docs/SECURITY.md`](docs/SECURITY.md).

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
npm run test:contracts  # 25 Rust unit tests, no network
npm run test:passkey    # 13 WebAuthn / DER / digest tests, no network
npm run typecheck
npm run build
```

CI (`.github/workflows/ci.yml`): `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, Wasm build, `tsc --noEmit`, passkey tests, production build.

---

## Latest verification (Stellar Testnet)

`npm run verify:e2e` passed **28/28 checks** on 2026-12-26 (see [`deployments/verify-report.json`](deployments/verify-report.json)):

| Flow | Result | Transaction |
|---|---|---|
| Guarded happy path ($18.50 USDC → MTN MoMo 79,701 UGX @ live median 4,308.18) | `Executed` on-chain, passkey-signed | `ff422d2e15186623955f0b1d5faf1231c09122d2e026cb34745abe1a9a350bad` |
| X402Escrow receipt | recorded on-chain | `aed48b56ed85b321e250140305cddc501fa159e170b03f678a61c763d0e320f8` |
| **Real x402 exact payment** (official `@x402/fetch` client → facilitator settlement) | `200 OK`, invoice paid | `f576f1e1958f070922292cf72d990dfbb12b506c5d127a2597a38411807b6b51` |
| **x402 paid from the passkey SmartAccount** (custom account `__check_auth`, payer = contract `CBFQXT35…`) | `200 OK`, invoice paid | `6741e516d95ce87baf5cad84d0666565e20879553d3c180318e5f175669addc8` |
| Over-cap x402 transfer from SmartAccount ($120 vs $50 cap) | rejected on-chain during simulation (`__check_auth` → PolicySigner); invoice stays open | — |
| Policy block ($120 vs $50 cap) | `PaymentBlocked` code **1005** (`ExceedsTxCap`) | `ba2d52100907c478dd7ddd8f9ce6d78c7370a500e463447f5ca8e5dc97ff8f6c` |
| Stale oracle (EURC/UGX aged) | `PaymentBlocked` code **2003** (`ErrStaleOracle`) | `26c25affd9e613e9118ca863ed2049ee675fe23942bbb9e3c5e36eca7b93b58a` |

Reconciliation: nonce **7 → 8**, escrow receipts **29 → 32** (guarded + 2 x402 lanes), SmartAccount USDC **4,870.00 → 4,851.25** (−$18.75: $18.50 guarded + $0.25 x402 from the SmartAccount).

---

## Demo video

[`deployments/demo/OrbitalPay-Demo.mp4`](deployments/demo/OrbitalPay-Demo.mp4) — 2 min 37 s, 1920×1080, narrated (en-US-AndrewNeural) with burned-in captions. It walks through the problem, the architecture, the live app on Testnet (happy path, policy block 1005, stale oracle 2003), the real x402 flow (including the SmartAccount paying via `__check_auth`), and the hackathon tech/proof panel. Sources (stage HTML, screenshots, narration script, timeline, mix script) are in [`deployments/demo/`](deployments/demo/).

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
| `npm run test:contracts` | 25 Rust unit tests across the four contracts + `orbital-auth`. |
| `npm run test:passkey` | 13 WebAuthn / DER → low-S raw / digest-binding tests. |
| `npm run verify` | contracts + passkey + E2E. |

---

## Repository layout

```text
OrbitalPay/
├── contracts/                 # Rust + Soroban workspace
│   ├── orbital-auth/          # shared WebAuthn P-256 verifier (passkey assertions, digests)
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
├── deployments/               # testnet.json (gitignored secrets), verify-report.json, qa/ screenshots
├── docs/                      # SECURITY.md, MARKET-VALIDATION.md
├── .github/workflows/ci.yml   # contracts + web CI
├── LICENSE                    # MIT
└── README.md
```

---

## Market fit & roadmap

The wedge, sourced market data, pricing model, competitor table, interview script and LOI template are in [`docs/MARKET-VALIDATION.md`](docs/MARKET-VALIDATION.md). Short version: **AI-agent operators and cloud/API resellers in Uganda and Kenya** need on-chain spend limits before they let an agent pay, and need the payout in local mobile money. OrbitalPay charges **0.8% FX spread + $0.05 per payout** vs. 3–5% typical remittance spreads.

### Honest limitations

- **Testnet only, not audited.** Disposable keys; do not reuse on mainnet.
- **Mobile money is a SEP-24/31 simulator**; no fiat moves. Real anchor integration is the next step.
- **CCTP-style bridge** simulates the EVM burn and Circle attestation; the Stellar deposit is real.
- **PolicySigner / PriceGuard admin requires the admin passkey** (same software passkey as the demo agent). The relayer can neither change caps/allowlist/feeds nor move funds alone; a production deployment would use a separate human-held admin passkey and a multisig/rotation policy.
- **`PolicySigner.validate_and_record` is callable by anyone** (documented griefing: can consume daily allowance, cannot move funds). Production: caller allowlist or counters inside SmartAccount.
- **FX reference APIs are centralized** (UGX, TZS, EUR); production replaces them with signed on-chain oracle messages (Reflector SEP-40 / RedStone / Pyth).
- **x402 from the SmartAccount** is proven in `verify:e2e` with the software demo passkey and the official `@x402/fetch` client; the in-browser Touch ID variant of that exact flow shares the same `authorizeEntry` path but has not been exercised with a physical authenticator.
- **Real-device Touch ID / Face ID prompt** is wired and DER-conversion-tested in Node, but a physical biometric prompt should be verified once manually before judging.

---

## License

[MIT](LICENSE) © 2026 OrbitalPay contributors.
