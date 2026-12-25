'use client';

import { Activity, TrendingUp } from 'lucide-react';
import { useOrbital } from '@/components/providers/orbital-context';
import { FEED_FALLBACK, formatPrice, formatRate } from '@/lib/format';
import { cn } from '@/lib/utils';

export function OracleFeedTicker({ variant = 'nav' }: { variant?: 'nav' | 'strip' }) {
  const { status } = useOrbital();
  const feeds = status?.oracle.feeds;
  const staleMode = Boolean(status?.oracle.staleMode);
  const anyStale = feeds ? Object.values(feeds).some((feed) => !feed.fresh) : false;
  const stale = staleMode || anyStale;
  const usdc = feeds?.USDC_USD?.median ?? FEED_FALLBACK.USDC_USD;
  const eurc = feeds?.EURC_USD?.median ?? FEED_FALLBACK.EURC_USD;
  const ugx = feeds?.USD_UGX?.median ?? FEED_FALLBACK.USD_UGX;
  const kes = feeds?.USD_KES?.median ?? FEED_FALLBACK.USD_KES;

  if (variant === 'strip') {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <TickerCell label="USDC / USD" value={`$${formatPrice(usdc)}`} healthy={feeds?.USDC_USD?.fresh ?? !stale} />
        <TickerCell label="EURC / USD" value={`$${formatPrice(eurc)}`} healthy={feeds?.EURC_USD?.fresh ?? !stale} />
        <TickerCell label="USD / UGX" value={formatRate(ugx)} healthy={feeds?.USD_UGX?.fresh ?? !stale} />
        <TickerCell label="USD / KES" value={formatRate(kes)} healthy={feeds?.USD_KES?.fresh ?? !stale} />
      </div>
    );
  }

  return (
    <div className="hidden items-center gap-3 rounded-full border border-border bg-card/70 px-3 py-1.5 text-[11px] font-medium shadow-sm xl:flex">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <TrendingUp className="h-3.5 w-3.5 text-indigo-500" />
        <span className="font-semibold text-foreground">USDC</span> ${formatPrice(usdc)}
      </span>
      <span className="h-3 w-px bg-border" />
      <span className="text-muted-foreground">
        <span className="font-semibold text-foreground">EURC</span> ${formatPrice(eurc)}
      </span>
      <span className="h-3 w-px bg-border" />
      <span className="text-muted-foreground">
        <span className="font-semibold text-foreground">USD/UGX</span> {formatRate(ugx)}
      </span>
      <span className="h-3 w-px bg-border" />
      <span className={cn('flex items-center gap-1.5 font-semibold', stale ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400')}>
        <span className="relative flex h-1.5 w-1.5">
          {!stale && <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-pulse-ring" />}
          <span className={cn('relative inline-flex h-1.5 w-1.5 rounded-full', stale ? 'bg-amber-500' : 'bg-emerald-500')} />
        </span>
        Oracle {staleMode ? 'Stale (EURC/UGX)' : anyStale ? 'Feeds stale' : 'Healthy'}
      </span>
    </div>
  );
}

function TickerCell({ label, value, healthy }: { label: string; value: string; healthy: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-card/60 px-3.5 py-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
        <Activity className={cn('h-3 w-3', healthy ? 'text-emerald-500' : 'text-amber-500')} />
      </div>
      <p className="mt-0.5 font-mono text-sm font-semibold tabular">{value}</p>
    </div>
  );
}
