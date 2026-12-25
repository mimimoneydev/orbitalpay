'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowUpRight,
  Ban,
  Fingerprint,
  Landmark,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useOrbital } from '@/components/providers/orbital-context';
import { GuardrailStatusPill } from '@/components/shared/GuardrailStatusPill';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogOverlay, DialogPortal, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { explorerTx } from '@/lib/deployments';
import { formatToken, formatUsd, shortAddress, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ActivityItem } from '@/lib/types';

const ICONS: Record<ActivityItem['type'], React.ComponentType<{ className?: string }>> = {
  payment: ShieldCheck,
  blocked: Ban,
  bridge: Landmark,
  payout: Wallet,
  passkey: Fingerprint,
  policy: Sparkles,
  oracle: RefreshCw,
  invoice: ReceiptText,
};

export function LiveTxDrawer() {
  const { status, refreshing, refresh } = useOrbital();
  const activities = status?.activity ?? [];
  const chain = status?.chain;

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="relative gap-1.5 rounded-full pl-2.5 pr-3">
          <Activity className="h-3.5 w-3.5 text-indigo-500" />
          <span className="hidden sm:inline">Live ledger</span>
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-70 animate-pulse-ring" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
        </Button>
      </DialogTrigger>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content className="fixed right-0 top-0 z-50 flex h-full w-full max-w-md flex-col border-l border-border bg-card shadow-2xl duration-300 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right">
          <div className="flex items-start justify-between border-b border-border p-5">
            <div>
              <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                <Activity className="h-4 w-4 text-indigo-500" /> Live transaction ledger
              </DialogTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                Soroban events, x402 settlements, payouts and guardrail blocks.
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <GuardrailStatusPill />
                {chain?.latestLedger && (
                  <Badge variant="muted" className="font-mono">
                    ledger #{chain.latestLedger.toLocaleString()}
                  </Badge>
                )}
                {typeof chain?.nonce === 'number' && <Badge variant="muted">nonce {chain.nonce}</Badge>}
              </div>
            </div>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon-sm" onClick={() => void refresh()} aria-label="Refresh ledger" disabled={refreshing}>
                <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
              </Button>
              <DialogClose asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Close ledger">
                  <X className="h-4 w-4" />
                </Button>
              </DialogClose>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 scrollbar-thin">
            {activities.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                <ReceiptText className="h-8 w-8 opacity-40" />
                No activity yet. Run an agent scenario to populate the ledger.
              </div>
            ) : (
              <div className="space-y-2">
                {activities.slice(0, 40).map((item) => {
                  const Icon = ICONS[item.type] ?? Activity;
                  return (
                    <div key={item.id} className="group rounded-xl border border-border/70 bg-surface-2/60 p-3 transition hover:border-indigo-500/30 hover:bg-card">
                      <div className="flex items-start gap-3">
                        <span
                          className={cn(
                            'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                            item.status === 'success' && 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
                            item.status === 'blocked' && 'bg-red-500/10 text-red-600 dark:text-red-400',
                            item.status === 'warning' && 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
                            item.status === 'info' && 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400',
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-[13px] font-semibold leading-tight">{item.title}</p>
                            <span className="shrink-0 text-[10px] text-muted-foreground">{timeAgo(item.createdAt)}</span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{item.detail}</p>
                          <div className="mt-1.5 flex items-center gap-2">
                            {typeof item.amount === 'number' && item.currency && (
                              <Badge variant="muted" className="font-mono text-[10px]">
                                {item.currency === 'USDC' || item.currency === 'EURC'
                                  ? formatToken(item.amount, item.currency, 2)
                                  : `${item.currency} ${item.amount.toLocaleString('en-US')}`}
                              </Badge>
                            )}
                            {item.demo && !item.txHash && (
                              <Badge variant="muted" className="text-[9px]">
                                demo seed
                              </Badge>
                            )}
                            {item.txHash && (
                              <a
                                href={explorerTx(item.txHash)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                              >
                                {shortAddress(item.txHash, 6, 5)} <ArrowUpRight className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t border-border p-4">
            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="rounded-xl bg-surface-2 px-3 py-2">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">24h volume</p>
                <p className="text-sm font-semibold tabular">{formatUsd(status?.stats.volume24hUsd ?? 0)}</p>
              </div>
              <div className="rounded-xl bg-surface-2 px-3 py-2">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Blocked attempts</p>
                <p className="text-sm font-semibold tabular text-red-600 dark:text-red-400">{status?.stats.blockedCount ?? 0}</p>
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <Button asChild variant="outline" size="sm" className="flex-1">
                <Link href="/user">Open treasury</Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="flex-1">
                <Link href="/merchant">Merchant portal</Link>
              </Button>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
