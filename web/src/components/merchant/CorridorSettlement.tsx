'use client';

import { ArrowUpRight, Globe2, ReceiptText, Smartphone } from 'lucide-react';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CORRIDORS, CORRIDOR_LIST, feedRate, formatLocal, formatRate, formatTime, formatUsd, maskPhone } from '@/lib/format';

export function CorridorSettlement() {
  const { status, openReceipt } = useOrbital();
  const payouts = status?.payouts ?? [];
  const feeds = status?.oracle.feeds;

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <Globe2 className="h-5 w-5" />
              </span>
              <div>
                <CardTitle>Mobile money corridors</CardTitle>
                <CardDescription>SEP-24 / SEP-31 simulator · live oracle FX · sandbox local payouts</CardDescription>
              </div>
            </div>
            <Button asChild variant="outline" size="sm">
              <a href="/api/anchor/info" target="_blank" rel="noreferrer">
                SEP-24/31 info <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {CORRIDOR_LIST.map((corridor) => {
              const items = payouts.filter((p) => p.corridor === corridor.id && p.status === 'completed');
              const usd = items.reduce((sum, p) => sum + p.amountUsdc, 0);
              const rate = feedRate(feeds, corridor.pair);
              return (
                <div key={corridor.id} className="rounded-2xl border border-border bg-surface-2/60 p-4 transition hover:border-indigo-500/30 hover:bg-card">
                  <div className="flex items-center justify-between">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl text-[11px] font-bold text-white" style={{ backgroundColor: corridor.color }}>
                      {corridor.countryCode}
                    </span>
                    <Badge variant="muted" className="font-mono text-[10px]">
                      {corridor.currency}
                    </Badge>
                  </div>
                  <p className="mt-3 text-sm font-semibold">{corridor.label}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {corridor.country} · {corridor.provider}
                  </p>
                  <div className="mt-3 flex items-end justify-between gap-2">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Volume</p>
                      <p className="text-lg font-semibold tabular">{formatUsd(usd)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Payouts</p>
                      <p className="text-lg font-semibold tabular">{items.length}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-border pt-2.5 text-[10px] text-muted-foreground">
                    <span className="font-mono">1 USD = {formatRate(rate)}</span>
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">{corridor.settlement}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader className="pb-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <Smartphone className="h-5 w-5" />
              </span>
              <div>
                <CardTitle>Recent payouts</CardTitle>
                <CardDescription>SEP-24/31 simulator disbursements with downloadable receipts</CardDescription>
              </div>
            </div>
            <Badge variant="success">{payouts.length} receipts</Badge>
          </div>
        </CardHeader>
        <CardContent className="px-0 pb-2 sm:px-0">
          <div className="max-h-[360px] overflow-auto scrollbar-thin">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="border-y border-border bg-surface-2 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-5 py-2.5 font-semibold sm:px-6">Recipient</th>
                  <th className="px-3 py-2.5 font-semibold">Corridor</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Stablecoin</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Local payout</th>
                  <th className="px-3 py-2.5 font-semibold">Provider ref</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  <th className="px-5 py-2.5 text-right font-semibold sm:px-6">Receipt</th>
                </tr>
              </thead>
              <tbody>
                {payouts.slice(0, 12).map((payout) => {
                  const meta = CORRIDORS[payout.corridor];
                  return (
                    <tr key={payout.id} className="border-b border-border/60 transition hover:bg-surface-2/60 last:border-0">
                      <td className="whitespace-nowrap px-5 py-3 sm:px-6">
                        <p className="font-mono text-xs font-semibold">{maskPhone(payout.phone)}</p>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">{formatTime(payout.completedAt || payout.createdAt)}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.color }} />
                          {meta.label}
                        </span>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">{meta.country}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs font-semibold tabular">{payout.amountUsdc.toFixed(2)} USDC</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">
                        <p className="font-mono text-xs font-semibold tabular text-emerald-700 dark:text-emerald-300">{formatLocal(payout.localAmount, payout.currency)}</p>
                        <p className="text-[10px] text-muted-foreground">@ {formatRate(payout.fxRate)}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-muted-foreground">{payout.providerRef}</td>
                      <td className="px-3 py-3">
                        <Badge variant={payout.status === 'completed' ? 'success' : payout.status === 'pending' ? 'warning' : 'destructive'} className="capitalize">
                          {payout.status}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right sm:px-6">
                        <Button size="sm" variant="ghost" onClick={() => openReceipt(payout)}>
                          <ReceiptText className="h-3.5 w-3.5" /> View
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
