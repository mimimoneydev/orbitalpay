# OrbitalPay — Market validation pack (working draft)

> **Status: framework + sourced market data. No customer interviews or LOIs have been
> fabricated.** Fill in the tracker at the bottom with real conversations before
> submitting to DoraHacks — judges reward evidence, and inventing it is a rules violation.

## 1. The wedge

**On-chain spend limits for AI agents buying APIs, GPU and logistics — with instant
mobile-money settlement in Uganda and Kenya.**

OrbitalPay is not a general-purpose wallet. It is the spending-control layer for an
operator who lets an autonomous agent pay for real services (cloud GPU, API credits,
customs/logistics data) and needs three guarantees before money leaves the treasury:

1. **The agent can never exceed limits** — per-transaction cap, daily rolling limit and
   merchant allowlist enforced by `PolicySigner` on Soroban.
2. **The price is checked before payment** — `PriceGuard` verifies the FX/stablecoin rate
   against a dual-source median (Reflector on-chain oracle + independent FX reference) and
   blocks stale or diverging quotes.
3. **The passkey — not a server key — authorizes the money** — every `execute_payment`,
   `withdraw`, passkey change and guardian change requires a WebAuthn P-256 assertion
   bound to a single-use nonce.

The merchant side accepts standard **x402 v2** invoices and receives USDC/EURC on Stellar;
the local-currency leg is a **SEP-24/31 simulator** today, with a real anchor as the
production integration.

### Who it is for (first ICP)

| Segment | Pain today | OrbitalPay job |
|---|---|---|
| **Agent operators / AI product teams in East Africa** running procurement or API-buying agents | Giving an agent a hot wallet is unacceptable; corporate cards don't work with x402 APIs; no way to cap spend per merchant | Passkey-controlled treasury with on-chain caps, allowlist and instant revocation |
| **Cloud / API resellers in Kampala & Nairobi** selling to agents and regional SMEs | Paid in USDC/EURC but pay suppliers and staff in UGX/KES via mobile money; 3–5% FX/remittance spread and multi-day settlement | x402 invoicing + automatic mobile-money payout at a verified median rate |
| **Merchants selling paid API/GPU/logistics resources** | Stripe-style rails don't accept agent payments; card fees + chargebacks | Shareable x402 checkout link + standard x402 v2 endpoint |

**Why now (2026):** x402 and MPP payments are live on Stellar mainnet; Circle CCTP,
Axelar and LayerZero connect Stellar to other chains; RedStone, Pyth and Chainlink joined
Reflector as oracles; smart-account delegation and passkey tooling matured. OrbitalPay
combines exactly these rails into a spend-control product for agents.

## 2. Market data (sourced)

| Signal | Figure | Source |
|---|---|---|
| Stellar real-world assets on-network | grew from ~$785M to more than **$5B** during 2026 | Stellar Hacks: Full Orbit brief — https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail |
| Stellar monthly payment volume | **$1.8B (Jan 2026) → $18.5B (Oct 2026)** | same |
| Agent payments | **x402 and MPP live on mainnet**; Stellar CLI commands built for AI agents | same |
| Mobile-money accounts | **2B registered accounts, >500M monthly active** globally (2024); **1.1B accounts in Sub-Saharan Africa** | GSMA *State of the Industry Report on Mobile Money 2025* (summary: Forbes Africa, 9 Apr 2025; PR Newswire, 8 Apr 2025) |
| Cost of sending $200 | **6.2% global average** (Q4 2022) — more than 2× the 3% SDG target; Sub-Saharan Africa corridors are typically higher | World Bank *Remittance Prices Worldwide* (press release, 13 Jun 2023) |

**Bottom-up corridor sizing (illustrative — replace with your own assumptions):**
Let 1,000 cloud/API resellers in Uganda and Kenya each route **$10k/month** of supplier
payments through OrbitalPay. Annual processed volume = **$120M**. At a **0.8% FX spread**
that is **~$960k gross revenue** per 1,000 merchants, before payout fees. Even 100 active
merchants (10% of the beachhead) at the same volume implies ~$9.6M/month processed and
~$77k/month gross revenue. The numbers are a model, not a forecast — the point is that
the wedge is narrow enough to reach first customers and large enough to matter.

## 3. Pricing model

| Fee | Rate | Notes |
|---|---|---|
| FX / settlement spread | **0.8%** of converted volume | vs. 3–5% typical remittance / cash-out spread |
| Mobile-money payout | **$0.05** per disbursement | anchor fee pass-through + margin |
| x402 invoice | **free** | merchant pays the payout fee only |
| Treasury / policy management | **free** | monetize volume, not seats |

Example: a **$18.50** x402 invoice paid to a Kampala merchant → merchant receives
**UGX at the verified median rate**; OrbitalPay earns **$0.148 (0.8%) + $0.05 = $0.198**
per settled invoice. A merchant doing 200 invoices/month at $25 average pays ~$40/month
in fees — less than a single failed remittance at 5%.

## 4. Competitive landscape (public positioning)

| Player | What they do | How OrbitalPay differs |
|---|---|---|
| **Wise** | Low-cost cross-border transfers and multi-currency accounts; payouts to banks/mobile wallets in selected markets | No programmable agent spend limits, no x402 checkout, no on-chain policy/audit trail |
| **Yellow Card** | African crypto on/off-ramp with bank and mobile-money payouts | Custodial exchange UX; not built for autonomous agents or per-merchant caps |
| **Fonbnk** | Crypto-to-mobile-money / airtime payouts in emerging markets | Payout rail; no treasury guardrails, no x402 invoice flow, no passkey authority |
| **MoneyGram Access** | Cash pickup and wallet ramps on Stellar | Fiat ramp for humans; no agent policy engine or machine-payable checkout |
| **Circle Payments Network (CPN)** | USDC-based cross-border payment network for PSPs and banks | Institutional network; no agent-level spend controls or mobile-money UX for SMBs |
| **Stripe Agentic Commerce / x402 facilitators** | Card/agent checkout and payment facilitation | No on-chain spend caps, no passkey-authority treasury, no East African mobile-money payout |

**Defensible angle:** OrbitalPay owns the *authority layer* between an agent and money
(passkey + policy + oracle guard on Soroban), then plugs into whichever payout rail is
cheapest. It is complementary to anchors and facilitators, not a competitor to them.

## 5. Validation tracker (fill with real conversations)

| # | Name / role | Company | Corridor | Date | Format | Top pain | Willing to pilot? | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 | _e.g. Jane K., ops lead_ | _Kampala cloud reseller_ | UGX | | 20-min call | | Yes / No / Maybe | |
| 2 | | | | | | | | |
| 3 | | | | | | | | |
| 4 | | | | | | | | |
| 5 | | | | | | | | |
| 6 | | | | | | | | |
| 7 | | | | | | | | |
| 8 | | | | | | | | |
| 9 | | | | | | | | |
| 10 | | | | | | | | |

**Target:** 10 conversations with (a) agent/AI product teams, (b) cloud/API resellers in
Kampala or Nairobi, (c) at least one licensed mobile-money agent or fintech ops person.
Record: current payout method, effective FX cost, settlement time, biggest fear about
letting an agent spend, and whether they would sign a pilot LOI.

### Interview script (20 minutes)

1. Walk me through the last time you paid a foreign supplier (API, GPU, software). How
   did you pay, how long did it take, what did it cost all-in?
2. How much of that is in USD/USDC vs UGX/KES? Who does the conversion?
3. Have you tried letting software or an AI agent pay for something automatically? What
   stopped you?
4. What would you need to see before an agent could spend from your company account?
5. If a tool capped each payment and each day, allowlisted merchants, and verified the FX
   rate on-chain, what would you set the caps to?
6. Would you trust a passkey (Touch ID / Face ID) to authorize withdrawals instead of a
   seed phrase or a bank token?
7. What does a payout failure cost you today (time, money, customer trust)?
8. Would you pay 0.8% + $0.05 per payout instead of your current 3–5% spread? At what
   volume would you want a custom rate?
9. Would you test this with one merchant and one corridor for 30 days?
10. Who else should I talk to?

### LOI template (one page, non-binding)

> **Letter of Intent — OrbitalPay pilot**
> [Company name], [city, country], intends to pilot OrbitalPay for up to [N] x402/mobile-money
> payouts per month in the [UGX / KES / TZS] corridor, subject to [security review / anchor
> integration / commercial terms]. The pilot is expected to start within [30/60/90] days of
> mutual sign-off. This letter is non-binding and creates no obligation to pay fees.
> Signed: [Name, Title, Date] · Contact: [email]

## 6. Risks & open questions

- **Anchor dependency:** mobile money is a SEP-24/31 simulator in this demo; the first real
  corridor needs a licensed anchor or telco partnership. Who is the launch partner?
- **Regulatory:** who holds the fiat leg, KYC/AML obligations, and licensing in Uganda/Kenya?
- **FX source quality:** FX reference APIs are not audited oracles; the production path is
  Reflector's FX feeds where available plus a signed oracle adapter (RedStone/Pyth).
- **Agent demand timing:** x402 adoption is early; the first 10 customers are likely
  API/GPU resellers with existing USDC flows rather than fully autonomous agents.
- **Competition from wallets/facilitators:** Smart Account Kit and x402 facilitators could
  add policy hooks; OrbitalPay's moat must be the combined authority layer + corridor UX.
