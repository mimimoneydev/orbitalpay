'use client';

import { ArrowUpRight, Clock3, History } from 'lucide-react';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { explorerTx } from '@/lib/deployments';
import { formatLocal, formatTime, formatUsd, shortAddress } from '@/lib/format';
import { cn } from '@/lib/utils';

export function ActivityTable({ limit = 8, title = 'Recent activity', description = 'Every settlement, payout, policy change and guardrail block in one audit trail.' }: { limit?: number; title?: string; description?: string }) {
  const { status } = useOrbital();
  const items = (status?.activity ?? []).slice(0, limit);

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-900/5 text-slate-700 dark:bg-white/5 dark:text-slate-200">
            <History className="h-5 w-5" />
          </span>
          <div>
            <CardTitle>{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-2 sm:px-0">
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-y border-border bg-surface-2/60 text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-2.5 font-semibold sm:px-6">Time</th>
                <th className="px-3 py-2.5 font-semibold">Event</th>
                <th className="px-3 py-2.5 font-semibold">Detail</th>
                <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-5 py-2.5 text-right font-semibold sm:px-6">Transaction</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-10 text-center text-sm text-muted-foreground">
                    No activity yet. Run an agent scenario to see live settlements.
                  </td>
                </tr>
              )}
              {items.map((item) => (
                <tr key={item.id} className="border-b border-border/60 transition hover:bg-surface-2/60 last:border-0">
                  <td className="whitespace-nowrap px-5 py-3 text-xs text-muted-foreground sm:px-6">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock3 className="h-3 w-3" /> {formatTime(item.createdAt)}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <span className="flex items-center gap-1.5 text-xs font-semibold">
                      {item.title}
                      {item.demo && (
                        <Badge variant="muted" className="px-1.5 py-0 text-[9px]">
                          demo
                        </Badge>
                      )}
                    </span>
                  </td>
                  <td className="max-w-[280px] px-3 py-3">
                    <span className="line-clamp-1 text-xs text-muted-foreground">{item.detail}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs font-semibold tabular">
                    {typeof item.amount === 'number' && item.currency
                      ? item.currency === 'USDC' || item.currency === 'EURC'
                        ? formatUsd(item.amount)
                        : formatLocal(item.amount, item.currency)
                      : '—'}
                  </td>
                  <td className="px-3 py-3">
                    <Badge
                      variant={
                        item.status === 'success' ? 'success' : item.status === 'blocked' ? 'destructive' : item.status === 'warning' ? 'warning' : 'indigo'
                      }
                      className="capitalize"
                    >
                      {item.status === 'blocked' ? 'Blocked' : item.status}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right sm:px-6">
                    {item.txHash ? (
                      <a
                        href={explorerTx(item.txHash)}
                        target="_blank"
                        rel="noreferrer"
                        className={cn(
                          'inline-flex items-center gap-1 font-mono text-[11px] font-semibold hover:underline',
                          item.status === 'blocked' ? 'text-red-600 dark:text-red-400' : 'text-indigo-600 dark:text-indigo-400',
                        )}
                      >
                        {shortAddress(item.txHash, 6, 5)} <ArrowUpRight className="h-3 w-3" />
                      </a>
                    ) : item.demo ? (
                      <Badge variant="muted" className="text-[9px]">
                        demo seed
                      </Badge>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">simulated</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
