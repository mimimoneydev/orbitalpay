'use client';

import * as React from 'react';
import { Activity, AlertTriangle, Clock, Database, ExternalLink, Loader2, Radar, RefreshCw, Server, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { DEPLOYMENTS, explorerTx } from '@/lib/deployments';
import { FEED_ORDER, bpsToPct, formatRate, formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';

export function OraclePanel() {
  const { status, setStaleMode, refreshFeeds } = useOrbital();
  const [busy, setBusy] = React.useState(false);
  const [refreshingFeeds, setRefreshingFeeds] = React.useState(false);
  const feeds = status?.oracle.feeds ?? {};
  const staleMode = Boolean(status?.oracle.staleMode);
  const chain = status?.chain;
  const maxBps = status?.policy.maxDeviationBps ?? 150;

  const refreshAllFeeds = async () => {
    if (refreshingFeeds) return;
    setRefreshingFeeds(true);
    try {
      const res = await refreshFeeds();
      const count = res.txHashes?.length ?? 0;
      toast.success('Oracle feeds refreshed', {
        description: res.warning ? 'Applied in simulator mode' : `${count} pair${count === 1 ? '' : 's'} pushed to PriceGuard${res.oracle.staleMode ? ' • EURC/UGX kept stale by demo switch' : ''}`,
      });
    } catch (err) {
      toast.error('Could not refresh oracle feeds', { description: err instanceof Error ? err.message : 'Unknown error' });
    } finally {
      setRefreshingFeeds(false);
    }
  };

  const toggleStale = async (next: boolean) => {
    setBusy(true);
    try {
      const res = await setStaleMode(next);
      toast[next ? 'warning' : 'success'](next ? 'Stale oracle attack armed' : 'Oracle feeds restored', {
        description: next
          ? 'EURC/UGX observations aged past the freshness window. Run scenario 3 to see PriceGuard revert.'
          : 'Fresh Reflector on-chain + FX reference observations pushed to PriceGuard.',
      });
      if (res.warning) toast.warning('Simulator flag toggled', { description: res.warning });
    } catch (err) {
      toast.error('Could not update oracle feeds', { description: err instanceof Error ? err.message : 'Unknown error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <Radar className="h-5 w-5" />
            </span>
            <div>
              <CardTitle>Oracle & network health</CardTitle>
              <CardDescription>Reflector on-chain + FX reference medianized by PriceGuard</CardDescription>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void refreshAllFeeds()}
            disabled={refreshingFeeds || busy}
            aria-label="Refresh oracle feeds"
            className="gap-1.5 rounded-full"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshingFeeds && 'animate-spin')} />
            {refreshingFeeds ? 'Refreshing…' : 'Refresh feeds'}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-5">
        {/* Stale attack simulator */}
        <div
          className={cn(
            'rounded-2xl border p-4 transition-colors',
            staleMode ? 'border-amber-500/40 bg-amber-500/[0.07]' : 'border-border bg-surface-2',
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <span
                className={cn(
                  'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl',
                  staleMode ? 'bg-amber-500 text-white' : 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
                )}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <AlertTriangle className="h-4 w-4" />}
              </span>
              <div>
                <p className="text-sm font-semibold">Simulate stale oracle attack</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  Ages the EURC/UGX feeds beyond the freshness window. USD corridors stay healthy so the happy path still settles.
                </p>
              </div>
            </div>
            <Switch checked={staleMode} disabled={busy} onCheckedChange={(checked) => void toggleStale(checked)} aria-label="Simulate stale oracle attack" />
          </div>
          {staleMode && (
            <p className="mt-3 flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" /> EURC/UGX is stale — PriceGuard will revert with ErrStaleOracle.
            </p>
          )}
        </div>

        {/* Feed list */}
        <div className="space-y-1.5">
          {FEED_ORDER.map((pair) => {
            const feed = feeds[pair];
            if (!feed) return null;
            const stale = !feed.fresh;
            const ageSecs = Math.max(0, Math.floor(Date.now() / 1000) - feed.observedAt);
            return (
              <div
                key={pair}
                className={cn(
                  'flex items-center gap-3 rounded-xl border px-3 py-2.5 transition',
                  stale ? 'border-amber-500/30 bg-amber-500/[0.06]' : 'border-border/70 bg-card hover:border-border',
                )}
              >
                <span className={cn('relative flex h-2 w-2 shrink-0', stale ? '' : '')}>
                  {!stale && <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-pulse-ring" />}
                  <span className={cn('relative inline-flex h-2 w-2 rounded-full', stale ? 'bg-amber-500' : 'bg-emerald-500')} />
                </span>
                <div className="w-[92px] shrink-0">
                  <p className="font-mono text-xs font-semibold">{feed.base}/{feed.quote}</p>
                  <p className="text-[10px] text-muted-foreground">{pair}</p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm font-semibold tabular">{formatRate(feed.median)}</p>
                  <p className="truncate text-[10px] text-muted-foreground">
                    Reflector {formatRate(feed.reflector)} · FX ref {formatRate(feed.redstone)} · {bpsToPct(feed.deviationBps)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <Badge variant={stale ? 'warning' : feed.deviationBps > maxBps ? 'destructive' : 'success'} className="text-[10px]">
                    {stale ? 'Stale' : feed.deviationBps > maxBps ? 'Divergent' : 'Fresh'}
                  </Badge>
                  <p className="mt-1 flex items-center justify-end gap-1 text-[10px] text-muted-foreground">
                    <Clock className="h-2.5 w-2.5" /> {stale ? `${Math.round(ageSecs / 60)}m old` : `${ageSecs}s`}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Chain status */}
        <div className="mt-auto rounded-2xl border border-border bg-surface-2 p-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Server className="h-3.5 w-3.5" /> Soroban Testnet
            </p>
            <Badge variant={chain?.healthy ? 'success' : 'warning'} className="gap-1">
              <Activity className="h-3 w-3" /> {chain?.healthy ? 'RPC healthy' : 'Simulator fallback'}
            </Badge>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Latest ledger</dt>
              <dd className="font-mono font-semibold">{chain?.latestLedger ? `#${chain.latestLedger.toLocaleString()}` : '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Account nonce</dt>
              <dd className="font-mono font-semibold">{chain?.nonce ?? 0}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">x402 receipts</dt>
              <dd className="font-mono font-semibold">{chain?.escrowTotal ?? 0}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Last sync</dt>
              <dd className="font-medium">{chain?.lastSyncedAt ? formatTime(chain.lastSyncedAt) : '—'}</dd>
            </div>
          </dl>
          {chain?.error && <p className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[10px] text-amber-700 dark:text-amber-300">{chain.error}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-[11px]">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            <span className="text-muted-foreground">PriceGuard</span>
            <a
              href={explorerTx(undefined)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
            >
              {DEPLOYMENTS.contracts.priceGuard.slice(0, 6)}…{DEPLOYMENTS.contracts.priceGuard.slice(-4)}
              <ExternalLink className="h-3 w-3" />
            </a>
            <span className="ml-auto flex items-center gap-1 text-muted-foreground">
              <Database className="h-3 w-3" /> max {bpsToPct(maxBps)} deviation
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
