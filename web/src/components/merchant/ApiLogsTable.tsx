'use client';

import { Radio } from 'lucide-react';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatClock, shortAddress } from '@/lib/format';
import { cn } from '@/lib/utils';

export function ApiLogsTable({ limit = 10 }: { limit?: number }) {
  const { status } = useOrbital();
  const logs = (status?.apiLogs ?? []).slice(0, limit);

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-600 dark:text-violet-400">
              <Radio className="h-5 w-5" />
            </span>
            <div>
              <CardTitle>x402 API logs</CardTitle>
              <CardDescription>Live edge log for 402 challenges, payment verification and anchor callbacks</CardDescription>
            </div>
          </div>
          <Badge variant="success" className="gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> live
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-2 sm:px-0">
        <div className="max-h-[380px] overflow-auto scrollbar-thin">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead className="sticky top-0 z-10">
              <tr className="border-y border-border bg-surface-2 text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-2.5 font-semibold sm:px-6">Time</th>
                <th className="px-3 py-2.5 font-semibold">Method</th>
                <th className="px-3 py-2.5 font-semibold">Endpoint</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 text-right font-semibold">Latency</th>
                <th className="px-5 py-2.5 font-semibold sm:px-6">Event</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id} className="border-b border-border/60 font-mono text-[11px] transition hover:bg-surface-2/60 last:border-0">
                  <td className="whitespace-nowrap px-5 py-2.5 text-muted-foreground sm:px-6">{formatClock(log.createdAt)}</td>
                  <td className="px-3 py-2.5">
                    <Badge variant={log.method === 'POST' ? 'indigo' : 'muted'} className="px-1.5 py-0 text-[9px]">
                      {log.method}
                    </Badge>
                  </td>
                  <td className="max-w-[220px] truncate px-3 py-2.5 text-foreground/80">{log.path}</td>
                  <td className="px-3 py-2.5">
                    <span
                      className={cn(
                        'rounded-md px-1.5 py-0.5 text-[10px] font-bold',
                        log.status === 200 && 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                        log.status === 201 && 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
                        log.status === 402 && 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
                        log.status >= 400 && log.status !== 402 && 'bg-red-500/10 text-red-700 dark:text-red-300',
                      )}
                    >
                      {log.status}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right text-muted-foreground">{log.latencyMs}ms</td>
                  <td className="max-w-[260px] px-5 py-2.5 font-sans text-[11px] text-muted-foreground sm:px-6">
                    <span className="line-clamp-1">{log.note}</span>
                    {log.invoiceId && <span className="ml-1 font-mono text-[10px] opacity-70">#{shortAddress(log.invoiceId, 4, 4)}</span>}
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
