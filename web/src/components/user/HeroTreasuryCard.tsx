'use client';

import * as React from 'react';
import { ArrowUpRight, Bot, Copy, Landmark, ShieldCheck, Smartphone, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { useOrbital } from '@/components/providers/orbital-context';
import { Button } from '@/components/ui/button';
import { DEPLOYMENTS } from '@/lib/deployments';
import {
  FIAT_META,
  TOKEN_META,
  feedRate,
  formatFiat,
  formatToken,
  formatUsd,
  shortAddress,
  tokenToFiat,
  usdValue,
} from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FiatCode, TokenSymbol } from '@/lib/types';
import { CctpModal } from './CctpModal';
import { SendMoMoModal } from './SendMoMoModal';

const TOKENS: TokenSymbol[] = ['USDC', 'EURC', 'USDT0', 'XLM'];
const FIATS: FiatCode[] = ['USD', 'UGX', 'KES', 'TZS'];

export function HeroTreasuryCard() {
  const { status, openReceipt } = useOrbital();
  const [display, setDisplay] = React.useState<FiatCode>('USD');
  const [cctpOpen, setCctpOpen] = React.useState(false);
  const [momoOpen, setMomoOpen] = React.useState(false);

  const balances = status?.balances ?? { USDC: 0, EURC: 0, USDT0: 0, XLM: 0 };
  const feeds = status?.oracle.feeds;
  const totalUsd = TOKENS.reduce((sum, t) => sum + usdValue(t, balances[t], feeds), 0);
  const localFiat: FiatCode = display === 'USD' ? 'UGX' : display;
  const totalLocal = totalUsd * feedRate(feeds, FIAT_META[localFiat].pair);
  const isLocal = display !== 'USD';
  const latestPayout = status?.payouts[0];

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(DEPLOYMENTS.contracts.smartAccount);
      toast.success('SmartAccount address copied');
    } catch {
      toast.error('Clipboard unavailable');
    }
  };

  return (
    <>
      <div className="relative overflow-hidden rounded-3xl border border-indigo-500/20 bg-[#0a0f1f] p-6 text-white shadow-[0_30px_80px_-40px_rgba(30,27,75,0.9)] sm:p-7">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(99,102,241,0.35),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(16,185,129,0.18),transparent_50%)]" />
        <div className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full border border-white/10" />
        <div className="pointer-events-none absolute -right-10 -top-14 h-52 w-52 rounded-full border border-white/10" />
        <div className="pointer-events-none absolute right-16 top-16 h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_18px_4px_rgba(52,211,153,0.7)]" />
        <div className="pointer-events-none absolute right-40 top-40 h-1.5 w-1.5 rounded-full bg-indigo-300" />

        <div className="relative">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">
                <span className="flex h-5 w-5 items-center justify-center rounded-md bg-white/10">
                  <TrendingUp className="h-3 w-3 text-emerald-300" />
                </span>
                Total treasury value
              </p>
              <div className="mt-2 flex flex-wrap items-baseline gap-2">
                <h2 className="text-4xl font-semibold tracking-tight tabular sm:text-[42px]">
                  {isLocal ? formatFiat(totalLocal, display) : formatUsd(totalUsd)}
                </h2>
                <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">+2.4% this month</span>
              </div>
              <button onClick={copyAddress} className="mt-2 inline-flex items-center gap-1.5 font-mono text-[11px] text-white/55 transition hover:text-white">
                SmartAccount {shortAddress(DEPLOYMENTS.contracts.smartAccount, 8, 6)}
                <Copy className="h-3 w-3" />
              </button>
            </div>

            <div className="flex rounded-xl border border-white/10 bg-white/5 p-1 backdrop-blur">
              {FIATS.map((fiat) => (
                <button
                  key={fiat}
                  onClick={() => setDisplay(fiat)}
                  className={cn(
                    'rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition',
                    display === fiat ? 'bg-white text-slate-900 shadow-sm' : 'text-white/60 hover:text-white',
                  )}
                >
                  {fiat}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {TOKENS.map((symbol) => {
              const meta = TOKEN_META[symbol];
              const amount = balances[symbol];
              const localValue = tokenToFiat(symbol, amount, localFiat, feeds);
              const usd = usdValue(symbol, amount, feeds);
              return (
                <div
                  key={symbol}
                  className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.055] px-3.5 py-3 backdrop-blur transition hover:border-white/20 hover:bg-white/[0.09]"
                >
                  <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white shadow-inner"
                    style={{ backgroundColor: symbol === 'XLM' ? '#334155' : meta.color }}
                  >
                    {meta.glyph}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{symbol}</span>
                      <span className="font-mono text-sm font-semibold tabular">
                        {isLocal ? formatFiat(localValue, display) : formatToken(amount, undefined, 2)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-white/50">
                      <span className="truncate">{meta.name}</span>
                      <span className="tabular">{isLocal ? formatToken(amount, symbol, 2) : formatUsd(usd)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-6 flex flex-wrap gap-2">
            <Button variant="white" size="sm" className="rounded-xl" onClick={() => setCctpOpen(true)}>
              <Landmark className="h-3.5 w-3.5" /> CCTP-style bridge (sim)
            </Button>
            <Button variant="white-outline" size="sm" className="rounded-xl" onClick={() => setMomoOpen(true)}>
              <Smartphone className="h-3.5 w-3.5" /> Send Mobile Money
            </Button>
            <Button asChild variant="white-outline" size="sm" className="rounded-xl">
              <a href="#agent-console">
                <Bot className="h-3.5 w-3.5" /> Run AI Agent
              </a>
            </Button>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4 text-[11px] text-white/50">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
              Non-custodial · Passkey secured · PolicySigner + PriceGuard enforced on Soroban
            </span>
            {latestPayout && (
              <button onClick={() => openReceipt(latestPayout)} className="inline-flex items-center gap-1 font-semibold text-white/75 hover:text-white">
                Latest receipt {latestPayout.currency} {latestPayout.localAmount.toLocaleString('en-US')} <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </div>
      <CctpModal open={cctpOpen} onOpenChange={setCctpOpen} />
      <SendMoMoModal open={momoOpen} onOpenChange={setMomoOpen} />
    </>
  );
}
