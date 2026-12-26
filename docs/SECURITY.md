# OrbitalPay — Security model & threat analysis

> **Status:** testnet demo, not audited. All keys in `web/.env.local` and
> `deployments/testnet.json` are disposable Stellar Testnet keys. Never reuse
> them or the demo issuer asset on mainnet.

## 1. Authority model

OrbitalPay separates **authority** (who can move funds or change the account)
from **relaying** (who pays fees and submits transactions).

| Action | Who authorizes | Contract enforcement |
|---|---|---|
| `execute_payment` (guarded payment) | Passkey **and** relayer owner | `SmartAccount.execute_payment` verifies a WebAuthn assertion over `payment_digest(...)` (binds contract, recipient, token, amount, invoice id, FX pair, quoted rate, nonce) with the native `secp256r1_verify`; the owner co-signs the outer invocation. |
| `withdraw` (treasury escape hatch) | Passkey **and** relayer owner | `SmartAccount.withdraw` verifies a WebAuthn assertion over `withdraw_digest(token, amount, to, nonce)`, consumes the nonce, then transfers. The owner alone cannot withdraw. |
| `add_passkey` | Existing passkey **and** relayer owner | Assertion over `passkey_admin_digest("add", new_passkey, nonce)`. |
| `remove_passkey` | Existing passkey **and** relayer owner | Assertion over `passkey_admin_digest("remove", passkey, nonce)`; the last passkey can never be removed. |
| `set_guardians` (PolicySigner / PriceGuard addresses) | Existing passkey **and** relayer owner | Assertion over `guardians_digest(policy_signer, price_guard, nonce)`. |
| `deposit` | Depositor | Standard `from.require_auth()`; anyone can top up the vault. |
| `__check_auth` (custom account; e.g. x402 `transfer` from SmartAccount) | Registered passkey | Soroban calls `SmartAccount.__check_auth` with the auth digest and each invocation context. It verifies a WebAuthn assertion over the auth digest, then for every `transfer(from=SmartAccount, to, amount)` on a registered stablecoin requires `PriceGuard.get_verified_rate` to succeed **and** `PolicySigner.validate_and_record(to, amount)` to accept the spend. Any other invocation (e.g. `approve`) is rejected. |
| `PolicySigner.set_policy` / `set_merchant` | Admin passkey **and** relayer owner | Assertion over `policy_digest(max_tx, daily, nonce)` / `merchant_digest(merchant, allowed, nonce)`; nonce advances on success. |
| `PriceGuard.set_config` / `update_feeds` | Admin passkey **and** relayer owner | Assertion over `config_digest(max_staleness, max_deviation, nonce)` / `feed_digest(pair, reflector, redstone, observed_at, nonce)`; nonce advances on success. |

The server-held `STELLAR_OWNER_SECRET` is therefore only a **relayer / fee
payer**: without a registered passkey assertion it cannot withdraw, pay, add or
remove a key, swap the guardrail contracts, change caps/allowlist, change the
oracle config or push a feed update. Every privileged mutation is a WebAuthn
assertion over a nonce-bound digest verified by the shared `orbital-auth` crate.

### Digests (all domain-separated, SHA-256, 32 bytes)

- `ORBITALPAY_PAYMENT_V1 || XDR(contract) || XDR(to) || XDR(token) || amount_be16 || invoice_id(32) || XDR(symbol) || rate_be16 || nonce_be8`
- `ORBITALPAY_WITHDRAW_V1 || XDR(contract) || XDR(token) || amount_be16 || XDR(to) || nonce_be8`
- `ORBITALPAY_PASSKEY_ADMIN_V1 || XDR(contract) || XDR(action) || passkey(65) || nonce_be8`
- `ORBITALPAY_GUARDIANS_V1 || XDR(contract) || XDR(policy_signer) || XDR(price_guard) || nonce_be8`
- `ORBITALPAY_POLICY_V1 || XDR(contract) || max_tx_be16 || daily_be16 || nonce_be8`
- `ORBITALPAY_MERCHANT_V1 || XDR(contract) || XDR(merchant) || allowed_byte || nonce_be8`
- `ORBITALPAY_FEED_V1 || XDR(contract) || XDR(pair) || reflector_be16 || redstone_be16 || observed_at_be8 || nonce_be8`
- `ORBITALPAY_ORACLE_CONFIG_V1 || XDR(contract) || max_staleness_be8 || max_deviation_be4 || nonce_be8`

The contracts expose `payment_digest`, `withdraw_digest`,
`passkey_admin_digest`, `guardians_digest`, `policy_digest`, `merchant_digest`,
`feed_digest` and `config_digest` views so clients never duplicate the encoding.
Each successful state-changing action increments the relevant nonce (SmartAccount
account nonce, PolicySigner admin nonce, PriceGuard admin nonce). The custom-account
`__check_auth` digest is Soroban's own `HashIdPreimage` signature payload, so no
extra digest view is needed.

### WebAuthn verification

1. `clientDataJSON.challenge` must contain `base64url(digest)`.
2. The signed message is `SHA256(authenticatorData || SHA256(clientDataJSON))`.
3. The 64-byte low-S raw `r || s` signature is verified by Soroban's native
   `secp256r1_verify` against a registered 65-byte uncompressed P-256 public key.
4. Browser authenticators return ASN.1 DER; `web/src/lib/der.ts` converts DER →
   low-S raw `r || s` (tested in `scripts/test-passkey.ts`).

## 2. Replay & double-spend protection

- **Payment nonce:** each executed payment consumes one nonce; a replayed
  `execute_payment` payload fails the digest challenge.
- **Invoice id:** `ProcessedInvoice(invoice_id)` is persisted on success; the
  same invoice cannot be paid twice.
- **Blocked attempts do not consume the nonce or invoice id**, so the block is
  visible on-chain (`PaymentBlocked` event) and the invoice stays open.
- **X402Escrow:** `record_settlement` rejects duplicate invoice ids (replay-safe
  receipt store).
- **x402 lane:** the resource endpoint rejects `PAYMENT-SIGNATURE` for an
  already-paid invoice before contacting the facilitator, and the facilitator's
  exact-scheme verify enforces a single `transfer(from, payTo, amount)` with the
  payer's signed authorization and ledger-bounded expiration.
- **Custom-account x402 payer:** a passkey SmartAccount transfer is authorized by
  `__check_auth`; `PolicySigner.validate_and_record` consumes the daily allowance
  in the same transaction, so a captured payload cannot be replayed (Soroban auth
  entries are nonce + expiration bound) and a second transfer over the cap fails
  during simulation.

## 3. Guardrails

- **PolicySigner:** per-transaction cap, rolling daily limit with 24h reset,
  merchant allowlist. `validate_and_record` is callable by anyone by design
  (SmartAccount calls it via `try_invoke_contract` and needs structured error
  codes rather than an auth abort). A third party can only consume the owner's
  daily allowance (griefing), never move funds. Production mitigation: move the
  counters into SmartAccount or add a caller allowlist.
- **PriceGuard:** stores two source values per pair and computes the median
  on-chain; reverts with `StaleOracle` if `now - observed_at > max_staleness_secs`
  and `PriceDeviationExceeded` if the two sources diverge beyond
  `max_deviation_bps` (200 bps = 2.0% on the demo deployment).
- **Blocked payments are audit events, not reverts:** `execute_payment` returns
  `PaymentOutcome::Blocked(stage, code)` and emits `PaymentBlocked`, so the
  failure is visible on-chain while the transaction still succeeds.

## 4. Oracle sources (honest scope)

| Pair | Source 1 | Source 2 | Notes |
|---|---|---|---|
| `USDC_USD` | Reflector testnet crypto oracle (on-chain `lastprice(USDC)`) | USD peg reference (1.0000) | Real on-chain oracle read |
| `EURC_USD` | Reflector testnet crypto oracle (on-chain `lastprice(EURC)`) | EUR/USD FX reference (er-api / fawazahmed0) | Real on-chain oracle read |
| `USD_UGX` | open.er-api.com | fawazahmed0 currency API | **Public FX reference APIs, not audited oracles** |
| `USD_KES` | Reflector mainnet FX oracle `lastprice(KES)` (read-only) | open.er-api.com | Real on-chain oracle read across networks |
| `USD_TZS` | open.er-api.com | fawazahmed0 currency API | Public FX reference APIs |
| `EURC_UGX` | EURC/USD × USD/UGX (source 1) | EUR/USD × USD/UGX (source 2) | Cross of the two sources |

The relayer fetches both values, commits them with `PriceGuard.update_feeds`
(admin-authorized) using the observation time, and PriceGuard enforces
freshness/median/deviation on-chain. If every source fails the relayer falls
back to the last deployment snapshot and marks the pair `live: false`. The
`Simulate stale oracle attack` switch is the only place the admin path
intentionally writes an aged timestamp (EURC/UGX only). Production should verify
signed oracle messages (Reflector SEP-40 / RedStone / Pyth) on-chain.

## 5. x402 security model

- Wire protocol is **x402 v2** (`PAYMENT-REQUIRED` → `PAYMENT-SIGNATURE` →
  `PAYMENT-RESPONSE`), implemented with the official `@x402/core` and
  `@x402/stellar` packages.
- OrbitalPay self-hosts the exact-scheme **facilitator** (`ExactStellarScheme`
  from `@x402/stellar/exact/facilitator`). The facilitator key sponsors fees and
  submits the settlement transaction; it never controls payer funds and is
  rejected as a payer/recipient by the scheme's own safety checks.
- The facilitator verifies that the payload transaction is a single Soroban
  `transfer(from, payTo, amount)` on the required asset, that the simulation
  emits exactly one matching transfer event, and that the payer's auth entry is
  signed. Settlement is the confirmed Testnet transaction hash.
- **Custom accounts (`__check_auth`):** the stock facilitator rejects any
  simulation event that is not the token `transfer`; a custom account's auth hook
  legitimately calls guardrail contracts that emit their own events. OrbitalPay's
  self-hosted facilitator runs the official `validateSimulationEvents` verbatim
  but first filters events to those emitted by the expected token contract, so
  the transfer must still be unique and match from / to / amount / asset. Guard
  events cannot mask, duplicate or redirect the token transfer.
- **Transient RPC failures:** verify/settle retry up to twice on the facilitator's
  `unexpected_verify_error` (RPC hiccup) only; a settled transaction is never
  retried because `settle` returns the confirmed hash and the invoice is marked
  paid atomically before the next request.
- The **guarded lane** (`/api/agent/execute`) settles through SmartAccount and
  releases the resource with an `X-ORBITAL-SETTLEMENT` receipt that must match
  the invoice's on-chain settlement tx hash. It is not an x402 payment proof.
- Standard x402 clients (tested with the official `@x402/fetch` wrapper) pay
  directly to the merchant address; the server never holds those funds.

## 6. Key management

| Key | Location | Power |
|---|---|---|
| Passkey private scalar (software agent + admin) | `DEMO_PASSKEY_PRIVATE_D` (testnet only) | Authorizes payments, withdrawals, passkey/guardian admin, policy/allowlist admin, oracle feeds/config, and custom-account `__check_auth` |
| Relayer owner secret | `STELLAR_OWNER_SECRET` | Pays fees and relays only; cannot authorize any state change alone |
| Merchant / supplier secrets | `STELLAR_MERCHANT_SECRET`, `STELLAR_SUPPLIER_SECRET` | Record escrow receipts; receive payouts |
| x402 facilitator secret | `X402_FACILITATOR_SECRET` | Sponsors fees and submits x402 settlements |
| x402 payer secret | `X402_PAYER_SECRET` | Testnet payer account used by the x402 client in `verify:e2e` |

All are disposable Testnet keys. `web/.env.local` and
`deployments/testnet.json` are gitignored; only public keys/contract IDs are in
`web/src/lib/testnet-deployments.json`. Production would keep the passkey on
hardware, use a separate human-held admin passkey (the demo uses one software
passkey for both the agent and admin), and run the relayer/facilitator keys in a
KMS with rate limits.

## 7. Known limitations (testnet demo)

- Not audited; no bug bounty. Do not use with real funds.
- Mobile money (SEP-24/31) is a **simulator**: receipts and webhook trails are
  sandbox data; no fiat moves. The Stellar USDC/EURC legs are real Testnet
  transfers.
- The CCTP-style bridge simulates the EVM burn and attestation; the Stellar
  deposit into SmartAccount is a real Testnet transaction.
- The demo uses **one software passkey** as both the agent key and the admin
  passkey (so the autonomous agent can run without a human present). Production
  separates a human-held admin passkey from the agent's scoped passkey.
- `PolicySigner.validate_and_record` is callable by anyone (documented griefing:
  can consume daily allowance; cannot move funds). A third party could also call
  `__check_auth`-authorized transfers only with a valid passkey assertion.
- x402 payments are proven with both a standard G-account payer and the passkey
  SmartAccount (`__check_auth`). The in-browser Touch ID variant of the
  SmartAccount x402 payer shares the same `authorizeEntry` path but has not been
  exercised with a physical authenticator.
- FX reference APIs are centralized; treat them as a demo source until replaced
  by signed on-chain oracles.

## 8. Reporting

This is a hackathon demo. If you find an issue, open a private advisory on the
repository or contact the maintainers directly — please do not exploit it on
mainnet or against other users.
