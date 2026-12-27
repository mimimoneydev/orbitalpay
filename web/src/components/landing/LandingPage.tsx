'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Bot,
  CheckCircle2,
  CircleDollarSign,
  Fingerprint,
  Globe2,
  Layers,
  Lock,
  Radar,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Store,
  Terminal,
  Wallet,
  Webhook,
  XCircle,
  Zap,
} from 'lucide-react';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { BrandMark } from '@/components/layout/BrandMark';
import { DEPLOYMENTS, explorerContract } from '@/lib/deployments';
import { formatRate, formatUsd, usdValue } from '@/lib/format';
import { LandingScenarioLauncher } from './LandingScenarioLauncher';

const PRIMITIVES = [
  {
    icon: Fingerprint,
    n: '01',
    title: 'Passkey Smart Account',
    desc: 'Seedless WebAuthn wallet. Touch ID, Face ID or Windows Hello signs payments; P-256 assertions are verified natively on Soroban.',
    tag: 'SmartAccount · secp256r1',
    accent: 'from-indigo-500 to-violet-600',
  },
  {
    icon: SlidersHorizontal,
    n: '02',
    title: 'PolicySigner',
    desc: 'Per-transaction cap, rolling 24h spend limit and merchant allowlist — enforced before every single transfer.',
    tag: 'PolicySigner',
    accent: 'from-amber-500 to-orange-500',
  },
  {
    icon: Radar,
    n: '03',
    title: 'PriceGuard',
    desc: 'Reflector on-chain + FX reference feeds are medianized with a freshness window and bps slippage guard. Stale or manipulated FX reverts.',
    tag: 'PriceGuard',
    accent: 'from-emerald-500 to-teal-500',
  },
  {
    icon: Webhook,
    n: '04',
    title: 'x402 Checkout Engine',
    desc: 'HTTP 402 invoices that AI agents can negotiate, settle and replay-protect automatically in USDC or EURC.',
    tag: 'HTTP 402 · X402Escrow',
    accent: 'from-violet-500 to-fuchsia-500',
  },
  {
    icon: Smartphone,
    n: '05',
    title: 'Mobile Money + CCTP-style',
    desc: 'SEP-24/31 simulator payouts in UGX, KES or TZS — plus a CCTP-style bridge (simulated burn, real Stellar deposit).',
    tag: 'UGX · KES · TZS · simulator',
    accent: 'from-sky-500 to-blue-600',
  },
];

const fadeUp = {
  initial: { opacity: 0, y: 18 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-80px' },
};

export function LandingPage() {
  const { status } = useOrbital();
  const balances = status?.balances ?? { USDC: 0, EURC: 0, USDT0: 0, XLM: 0 };
  const feeds = status?.oracle.feeds;
  const totalUsd = Object.entries(balances).reduce((sum, [token, amount]) => sum + usdValue(token as 'USDC' | 'EURC' | 'USDT0' | 'XLM', amount, feeds), 0);
  const usdc = balances.USDC;
  const eurc = balances.EURC;
  const ugx = formatRate(feeds?.USD_UGX?.median ?? 3685);
  const spent = status?.policy.spentToday ?? 0;
  const remaining = status?.policy.remainingToday ?? 200;
  const ledger = status?.chain.latestLedger;
  const usdcPrice = feeds?.USDC_USD?.median ?? 1;
  const settled = status?.stats.settledCount ?? 0;
  const apiCalls = status?.stats.apiCalls ?? 0;

  return (
    <div className="overflow-hidden">
      {/* ============================== HERO ============================== */}
      <section className="relative border-b border-border/60">
        <div className="pointer-events-none absolute inset-0 -z-10 bg-grid mask-fade-b opacity-70" />
        <div className="pointer-events-none absolute -left-40 top-[-160px] -z-10 h-[520px] w-[520px] rounded-full bg-indigo-500/20 blur-[120px]" />
        <div className="pointer-events-none absolute right-[-160px] top-[80px] -z-10 h-[520px] w-[520px] rounded-full bg-emerald-400/15 blur-[130px]" />

        <div className="container grid items-center gap-14 py-16 lg:grid-cols-[1.02fr_0.98fr] lg:py-24">
          <div>
            <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
              <Badge variant="indigo" className="gap-1.5 px-3 py-1 text-[11px]">
                <Sparkles className="h-3.5 w-3.5" /> Stellar Hacks: Full Orbit · Agent payments with on-chain spend limits
              </Badge>
            </motion.div>
            <motion.h1
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.06 }}
              className="mt-5 text-balance text-[44px] font-semibold leading-[1.02] tracking-[-0.035em] sm:text-6xl xl:text-[70px]"
            >
              Let AI agents buy APIs and GPU — <span className="gradient-text">within limits you set on-chain.</span>
            </motion.h1>
            <motion.p
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.14 }}
              className="mt-5 max-w-xl text-[15px] leading-relaxed text-muted-foreground sm:text-base"
            >
              OrbitalPay gives an autonomous agent a passkey-controlled Stellar treasury with on-chain spend caps, an allowlisted merchant set and a dual-oracle FX guard. It pays real x402 invoices on Soroban and settles the merchant payout to MTN MoMo or M-Pesa in Uganda and Kenya. The passkey — not a server key — authorizes every withdrawal.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.2 }}
              className="mt-7 flex flex-wrap items-center gap-3"
            >
              <Button asChild size="lg" variant="gradient" className="group">
                <Link href="/user">
                  Launch Treasury <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link href="/merchant">
                  <Store className="h-4 w-4" /> Open Merchant Portal
                </Link>
              </Button>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.6, delay: 0.3 }}
              className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground"
            >
              {['Passkey is the account authority', 'Real x402 exact-scheme payments', 'Live Reflector + FX oracle median'].map((t) => (
                <span key={t} className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> {t}
                </span>
              ))}
            </motion.div>

            <div className="mt-9 flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              <span className="mr-1 text-[10px] font-medium normal-case tracking-normal">Built on</span>
              {['Stellar', 'Soroban', 'x402 v2', 'Reflector', 'SEP-24/31 simulator'].map((name) => (
                <span key={name} className="rounded-full border border-border bg-card/70 px-2.5 py-1">
                  {name}
                </span>
              ))}
            </div>
          </div>

          {/* Hero visual */}
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
            className="relative mx-auto w-full max-w-[560px]"
          >
            <div className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-indigo-500/15 animate-orbit">
              <span className="absolute left-1/2 top-0 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-500 shadow-[0_0_18px_4px_rgba(99,102,241,0.55)]" />
            </div>
            <div className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[400px] w-[400px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-emerald-500/15 animate-orbit-rev">
              <span className="absolute bottom-0 left-1/2 h-2.5 w-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-emerald-400 shadow-[0_0_16px_4px_rgba(52,211,153,0.5)]" />
            </div>

            <div className="relative rounded-[28px] border border-border bg-card/90 p-5 shadow-lift backdrop-blur-xl sm:p-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white">
                    <ShieldCheck className="h-4.5 w-4.5" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold leading-tight">Orbital Guardrail Console</p>
                    <p className="text-[10px] text-muted-foreground">Passkey smart-account treasury</p>
                  </div>
                </div>
                <Badge variant="success" className="gap-1">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-70 animate-pulse-ring" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  </span>
                  {ledger ? `Ledger #${ledger.toLocaleString()}` : 'Live'}
                </Badge>
              </div>

              <div className="mt-5 rounded-2xl bg-[#0a0f1f] p-4 text-white">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/45">Treasury balance</p>
                    <p className="mt-1 text-3xl font-semibold tracking-tight tabular">{formatUsd(totalUsd)}</p>
                  </div>
                  <div className="text-right text-[11px] text-white/55">
                    <p className="font-mono">{usdc.toFixed(2)} USDC</p>
                    <p className="font-mono">{eurc.toFixed(2)} EURC</p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2">
                  {[
                    { label: 'Per-tx cap', value: '$50.00', icon: SlidersHorizontal },
                    { label: 'Daily left', value: formatUsd(remaining), icon: CircleDollarSign },
                    { label: 'USD/UGX', value: ugx, icon: Radar },
                  ].map((item) => (
                    <div key={item.label} className="rounded-xl border border-white/10 bg-white/[0.06] px-2.5 py-2">
                      <div className="flex items-center gap-1 text-[9px] uppercase tracking-wider text-white/45">
                        <item.icon className="h-3 w-3" /> {item.label}
                      </div>
                      <p className="mt-1 font-mono text-[13px] font-semibold tabular">{item.value}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between text-[10px] text-white/45">
                  <span>Spent today {formatUsd(spent)}</span>
                  <span className="text-emerald-300">PolicySigner + PriceGuard active</span>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-1">
                {['402', 'Oracle', 'Policy', 'Settle', 'MoMo'].map((label, idx) => (
                  <div key={label} className="flex flex-1 items-center gap-1">
                    <div className="flex flex-1 flex-col items-center gap-1 rounded-xl border border-border bg-surface-2 px-1 py-2">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-500/10 text-[10px] font-bold text-indigo-600 dark:text-indigo-300">
                        {idx + 1}
                      </span>
                      <span className="text-[10px] font-semibold">{label}</span>
                    </div>
                    {idx < 4 && <span className="h-px w-2 bg-border" />}
                  </div>
                ))}
              </div>
            </div>

            {/* Floating audit cards */}
            <motion.div
              animate={{ y: [0, -8, 0] }}
              transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute -right-4 -top-7 hidden w-[236px] rounded-2xl border border-emerald-500/25 bg-card/95 p-3.5 shadow-lift backdrop-blur sm:block lg:-right-8"
            >
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[11px] font-semibold leading-tight">PaymentExecuted</p>
                  <p className="font-mono text-[9px] text-muted-foreground">18.50 USDC · nonce 2</p>
                </div>
                <Badge variant="success" className="ml-auto px-1.5 py-0 text-[9px]">
                  on-chain
                </Badge>
              </div>
            </motion.div>

            <motion.div
              animate={{ y: [0, 9, 0] }}
              transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut', delay: 0.6 }}
              className="absolute -bottom-9 -left-3 hidden w-[250px] rounded-2xl border border-red-500/25 bg-card/95 p-3.5 shadow-lift backdrop-blur sm:block lg:-left-8"
            >
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-red-500/10 text-red-600 dark:text-red-400">
                  <XCircle className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[11px] font-semibold leading-tight">PaymentBlocked · 1005</p>
                  <p className="font-mono text-[9px] text-muted-foreground">$120.00 &gt; $50.00 cap</p>
                </div>
                <Badge variant="destructive" className="ml-auto px-1.5 py-0 text-[9px]">
                  protected
                </Badge>
              </div>
            </motion.div>

            <motion.div
              animate={{ y: [0, -7, 0] }}
              transition={{ duration: 6.5, repeat: Infinity, ease: 'easeInOut', delay: 1.2 }}
              className="absolute -bottom-12 right-2 hidden w-[224px] rounded-2xl border border-indigo-500/25 bg-card/95 p-3.5 shadow-lift backdrop-blur md:block lg:-right-6"
            >
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                  <Smartphone className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[11px] font-semibold leading-tight">MTN MoMo receipt</p>
                  <p className="font-mono text-[9px] text-muted-foreground">UGX 68,173 · settled</p>
                </div>
                <BadgeCheck className="ml-auto h-4 w-4 text-emerald-500" />
              </div>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* ============================== LIVE METRICS ============================== */}
      <section className="border-b border-border/60 bg-surface-2/50">
        <div className="container grid grid-cols-2 gap-6 py-7 lg:grid-cols-4">
          {[
            { label: 'Vault value on Testnet', value: formatUsd(totalUsd), sub: `USDC $${usdcPrice.toFixed(3)} · live balance`, icon: Wallet },
            { label: 'x402 invoices settled', value: String(settled), sub: 'replay-safe receipts in X402Escrow', icon: BadgeCheck },
            { label: 'API calls observed', value: String(apiCalls), sub: '402 challenges, proofs & payouts', icon: Zap },
            { label: 'Mobile money corridors', value: '4', sub: 'UGX · KES · TZS, instant payouts', icon: Globe2 },
          ].map((stat) => (
            <div key={stat.label} className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-indigo-500 shadow-sm">
                <stat.icon className="h-4.5 w-4.5" />
              </span>
              <div>
                <p className="text-[11px] font-medium text-muted-foreground">{stat.label}</p>
                <p className="mt-0.5 text-2xl font-semibold tracking-tight tabular">{stat.value}</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">{stat.sub}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ============================== PRIMITIVES ============================== */}
      <section className="container py-20 sm:py-24">
        <motion.div {...fadeUp} className="mx-auto max-w-2xl text-center">
          <Badge variant="outline" className="mb-3">
            <Layers className="h-3 w-3" /> Full-stack architecture
          </Badge>
          <h2 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">One checkout. Five layers of defense.</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
            Every OrbitalPay payment crosses four audited Soroban contracts and a simulated anchor rail. No single failure — stale oracle, rogue merchant or overspent agent — can move funds.
          </p>
        </motion.div>

        <div className="mt-12 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          {PRIMITIVES.map((p, idx) => (
            <motion.div
              key={p.title}
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-60px' }}
              transition={{ duration: 0.45, delay: idx * 0.06 }}
              className="card-hover group relative flex flex-col rounded-2xl border border-border bg-card p-5 shadow-card"
            >
              <div className="flex items-center justify-between">
                <span className={`flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br ${p.accent} text-white shadow-md`}>
                  <p.icon className="h-5 w-5" />
                </span>
                <span className="font-mono text-xs font-semibold text-muted-foreground/50">{p.n}</span>
              </div>
              <h3 className="mt-4 text-[15px] font-semibold tracking-tight">{p.title}</h3>
              <p className="mt-2 flex-1 text-[13px] leading-relaxed text-muted-foreground">{p.desc}</p>
              <div className="mt-4 border-t border-border pt-3">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">{p.tag}</span>
              </div>
            </motion.div>
          ))}
        </div>
      </section>

      {/* ============================== LIVE SCENARIOS ============================== */}
      <section className="border-y border-border/60 bg-surface-2/40">
        <div className="container grid items-center gap-10 py-20 lg:grid-cols-[0.9fr_1.1fr]">
          <motion.div {...fadeUp}>
            <Badge variant="indigo" className="mb-3">
              <Bot className="h-3 w-3" /> Autonomous by design
            </Badge>
            <h2 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">Watch the agent get blocked — on purpose.</h2>
            <p className="mt-4 text-sm leading-relaxed text-muted-foreground sm:text-base">
              Judges don&apos;t need to trust a slide. Run all three scenarios from the landing page: a happy-path x402 checkout with an instant MTN MoMo payout, a $120 attempt blocked by the $50 cap, and a stale-oracle EURC settlement that PriceGuard refuses to price.
            </p>
            <ul className="mt-6 space-y-3">
              {[
                'Real Soroban transactions with PaymentExecuted / PaymentBlocked events',
                'WebAuthn P-256 assertions verified on-chain for every settlement',
                'Live controls: move the cap, toggle merchants, age the EURC/UGX oracle',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm text-foreground/85">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
            <Button asChild variant="gradient" className="mt-7">
              <Link href="/user#agent-console">
                Open the full agent console <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </motion.div>
          <motion.div {...fadeUp} transition={{ duration: 0.5, delay: 0.1 }}>
            <LandingScenarioLauncher />
          </motion.div>
        </div>
      </section>

      {/* ============================== PERSONAS ============================== */}
      <section className="container py-20 sm:py-24">
        <motion.div {...fadeUp} className="mx-auto max-w-2xl text-center">
          <Badge variant="outline" className="mb-3">
            Two personas, one ledger
          </Badge>
          <h2 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">Built for the people holding the money — and the people earning it.</h2>
        </motion.div>

        <div className="mt-12 grid gap-5 lg:grid-cols-2">
          <motion.div
            {...fadeUp}
            className="relative overflow-hidden rounded-3xl bg-[#0a0f1f] p-7 text-white shadow-[0_30px_80px_-45px_rgba(30,27,75,0.9)] sm:p-9"
          >
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(99,102,241,0.4),transparent_55%)]" />
            <div className="pointer-events-none absolute -bottom-24 -left-16 h-64 w-64 rounded-full border border-white/10" />
            <div className="relative">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 backdrop-blur">
                <Wallet className="h-6 w-6" />
              </span>
              <h3 className="mt-5 text-2xl font-semibold tracking-tight">User &amp; Agent Treasury</h3>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-white/65">
                A passkey-controlled stablecoin vault with on-chain guardrails and an autonomous x402 checkout agent. Top up with a CCTP-style bridge (simulated burn, real Stellar deposit).
              </p>
              <ul className="mt-6 grid gap-2.5 sm:grid-cols-2">
                {['Create a real Touch ID / Face ID passkey', 'Tune caps, slippage & allowlist live', 'Run happy-path and blocked scenarios', 'CCTP-style top-up: simulated burn, real deposit'].map((item) => (
                  <li key={item} className="flex items-start gap-2 text-[13px] text-white/80">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" /> {item}
                  </li>
                ))}
              </ul>
              <Button asChild variant="white" size="lg" className="mt-8">
                <Link href="/user">
                  Launch Treasury <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </div>
          </motion.div>

          <motion.div
            {...fadeUp}
            transition={{ duration: 0.5, delay: 0.1 }}
            className="relative overflow-hidden rounded-3xl border border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.08] via-card to-indigo-500/[0.06] p-7 shadow-card sm:p-9"
          >
            <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-emerald-400/10 blur-3xl" />
            <div className="relative">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <Store className="h-6 w-6" />
              </span>
              <h3 className="mt-5 text-2xl font-semibold tracking-tight">Merchant &amp; Anchor Portal</h3>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
                Issue x402 invoices that agents can pay without a human, watch live API traffic, and settle stablecoins into local mobile money with downloadable receipts.
              </p>
              <ul className="mt-6 grid gap-2.5 sm:grid-cols-2">
                {['Create a 402 invoice in one click', 'Share a public checkout link with any agent', 'Track 402 → 200 API logs live', 'SEP-24/31 simulator payouts · 4 corridors'].map((item) => (
                  <li key={item} className="flex items-start gap-2 text-[13px] text-foreground/80">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" /> {item}
                  </li>
                ))}
              </ul>
              <Button asChild variant="gradient" size="lg" className="mt-8">
                <Link href="/merchant">
                  Open Merchant Portal <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </div>
          </motion.div>
        </div>
      </section>

      {/* ============================== DEV / QUICKSTART ============================== */}
      <section className="container pb-20 sm:pb-24">
        <motion.div {...fadeUp} className="grid gap-8 rounded-3xl border border-border bg-card p-6 shadow-card sm:p-9 lg:grid-cols-2">
          <div>
            <Badge variant="outline" className="mb-3">
              <Terminal className="h-3 w-3" /> For judges &amp; engineers
            </Badge>
            <h2 className="text-balance text-3xl font-semibold tracking-tight">Judge it in 60 seconds.</h2>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              One command boots the dashboard and API layer. Contracts are already deployed on Stellar Testnet, and every scenario falls back to a deterministic simulator if the RPC is busy.
            </p>
            <ol className="mt-6 space-y-3.5">
              {[
                ['Install & boot', 'npm install && npm run dev', 'Open http://localhost:3000'],
                ['Run the happy path', 'Treasury → Agent console → Scenario 1', 'Watch x402 → oracle → policy → settle → MTN MoMo'],
                ['Prove the guardrails', 'Scenario 2 (cap) and Scenario 3 (stale oracle)', 'Red audit cards with on-chain PaymentBlocked tx'],
                ['Automated smoke test', 'npm run verify:e2e', 'Asserts allowed, policy-blocked and stale-oracle-blocked runs'],
              ].map(([title, cmd, note], idx) => (
                <li key={title} className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-500/10 text-[11px] font-bold text-indigo-600 dark:text-indigo-300">
                    {idx + 1}
                  </span>
                  <div>
                    <p className="text-sm font-semibold">{title}</p>
                    <code className="mt-0.5 inline-block rounded-md bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-foreground/80">{cmd}</code>
                    <p className="mt-1 text-[11px] text-muted-foreground">{note}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="flex flex-col gap-4">
            <div className="overflow-hidden rounded-2xl bg-[#0a0f1f] text-white">
              <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
                <span className="h-2.5 w-2.5 rounded-full bg-red-400/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
                <span className="ml-2 font-mono text-[10px] text-white/45">orbitalpay — quickstart</span>
              </div>
              <pre className="overflow-x-auto p-4 font-mono text-[11.5px] leading-relaxed text-indigo-100 scrollbar-thin">
{`$ npm install && npm run dev
  ▲ OrbitalPay ready on http://localhost:3000

$ npm run verify:e2e
  ✓ Scenario 1  happy path        PaymentExecuted + MoMo receipt
  ✓ Scenario 2  policy block      ExceedsTxCap (1005), no funds moved
  ✓ Scenario 3  stale oracle      ErrStaleOracle (2003), no funds moved

$ cargo test --manifest-path contracts/Cargo.toml --workspace
  ✓ 20 unit tests across 4 Soroban contracts`}
              </pre>
            </div>

            <div className="rounded-2xl border border-border bg-surface-2/60 p-4">
              <p className="mb-3 flex items-center gap-2 text-xs font-semibold">
                <Lock className="h-3.5 w-3.5 text-emerald-500" /> Live Stellar Testnet contracts
              </p>
              <div className="space-y-2">
                {(
                  [
                    ['SmartAccount', DEPLOYMENTS.contracts.smartAccount],
                    ['PolicySigner', DEPLOYMENTS.contracts.policySigner],
                    ['PriceGuard', DEPLOYMENTS.contracts.priceGuard],
                    ['X402Escrow', DEPLOYMENTS.contracts.x402Escrow],
                  ] as const
                ).map(([label, id]) => (
                  <a
                    key={label}
                    href={explorerContract(id)}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-card px-3 py-2 text-xs transition hover:border-indigo-500/40"
                  >
                    <span className="font-semibold">{label}</span>
                    <span className="flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                      {id.slice(0, 8)}…{id.slice(-6)} <ArrowUpRight className="h-3 w-3" />
                    </span>
                  </a>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      </section>

      {/* ============================== FOOTER ============================== */}
      <footer className="border-t border-border bg-surface-2/50">
        <div className="container flex flex-col gap-6 py-9 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <BrandMark />
            <p className="mt-2 max-w-sm text-xs leading-relaxed text-muted-foreground">
              On-chain spend limits for AI agents buying APIs, GPU and logistics — with mobile-money settlement in Uganda and Kenya. Built for Stellar Hacks: Full Orbit.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-muted-foreground">
            <Link href="/user" className="hover:text-foreground">
              Treasury
            </Link>
            <Link href="/merchant" className="hover:text-foreground">
              Merchant portal
            </Link>
            <a href="/api/anchor/info" target="_blank" rel="noreferrer" className="hover:text-foreground">
              SEP-24/31 info
            </a>
            <span className="rounded-full border border-border bg-card px-2.5 py-1 text-[10px]">Testnet demo · not audited</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
