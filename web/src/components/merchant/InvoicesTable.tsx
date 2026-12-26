'use client';

import * as React from 'react';
import { ArrowUpRight, Link2, Loader2, Play, ReceiptText } from 'lucide-react';
import { toast } from 'sonner';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { explorerTx } from '@/lib/deployments';
import { CORRIDORS, formatLocal, formatTime, formatUsd } from '@/lib/format';
import type { Invoice } from '@/lib/types';

const STATUS_VARIANT: Record<Invoice['status'], 'success' | 'warning' | 'muted' | 'destructive'> = {
  paid: 'success',
  open: 'warning',
  blocked: 'destructive',
  expired: 'muted',
};

export function InvoicesTable({ limit = 12 }: { limit?: number }) {
  const { status, runScenario, openReceipt } = useOrbital();
  const [pendingId, setPendingId] = React.useState<string | null>(null);
  const invoices = (status?.invoices ?? []).slice(0, limit);

  const settle = async (invoice: Invoice) => {
    if (pendingId) return;
    setPendingId(invoice.id);
    try {
      const run = await runScenario({ scenario: 'custom', invoiceId: invoice.id });
      if (run.status === 'completed' && run.payout) {
        toast.success('Invoice settled', { description: `${formatLocal(run.payout.localAmount, run.payout.currency)} → ${run.payout.provider}` });
        openReceipt(run.payout);
      } else if (run.status === 'blocked') {
        toast.warning('Payment blocked by guardrail', { description: run.errorTitle });
      } else {
        toast.error('Settlement failed', { description: run.errorDetail });
      }
    } catch (err) {
      toast.error('Settlement request failed', { description: err instanceof Error ? err.message : 'Unknown error' });
    } finally {
      setPendingId(null);
    }
  };

  const copyPayLink = async (invoice: Invoice) => {
    const shareCode = process.env.NEXT_PUBLIC_SHARE_CODE;
    const url = `${window.location.origin}/pay/${invoice.id}${shareCode ? `?sharecode=${encodeURIComponent(shareCode)}` : ''}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Checkout link copied', { description: url });
    } catch {
      toast.error('Clipboard unavailable', { description: url });
    }
  };

  const showReceipt = (invoice: Invoice) => {
    const payout = status?.payouts.find((p) => p.id === invoice.payoutId || p.invoiceId === invoice.id);
    if (payout) openReceipt(payout);
    else toast.info('Receipt is still syncing', { description: 'No mobile money payout is attached to this invoice yet.' });
  };

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <ReceiptText className="h-5 w-5" />
            </span>
            <div>
              <CardTitle>Invoices</CardTitle>
              <CardDescription>Open x402 invoices can be settled by the agent in one click</CardDescription>
            </div>
          </div>
          <Badge variant="muted">{status?.invoices.length ?? 0} total</Badge>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-2 sm:px-0">
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-y border-border bg-surface-2/60 text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-2.5 font-semibold sm:px-6">Invoice</th>
                <th className="px-3 py-2.5 font-semibold">Merchant / memo</th>
                <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
                <th className="px-3 py-2.5 font-semibold">Corridor</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 font-semibold">Created</th>
                <th className="px-5 py-2.5 text-right font-semibold sm:px-6">Action</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => {
                const meta = CORRIDORS[invoice.corridor];
                const isPending = pendingId === invoice.id;
                return (
                  <tr key={invoice.id} className="border-b border-border/60 transition hover:bg-surface-2/60 last:border-0">
                    <td className="whitespace-nowrap px-5 py-3 sm:px-6">
                      {invoice.txHash ? (
                        <a
                          href={explorerTx(invoice.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          0x{invoice.id.slice(0, 8)}… <ArrowUpRight className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-muted-foreground">
                          0x{invoice.id.slice(0, 8)}…
                          {invoice.demo && (
                            <Badge variant="muted" className="px-1.5 py-0 text-[9px]">
                              demo
                            </Badge>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="max-w-[230px] px-3 py-3">
                      <p className="truncate text-xs font-semibold">{invoice.merchantName}</p>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{invoice.description}</p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">
                      <p className="font-mono text-xs font-semibold tabular">
                        {invoice.amount.toFixed(2)} {invoice.currency}
                      </p>
                      <p className="text-[10px] text-muted-foreground">{formatUsd(invoice.usdAmount)}</p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.color }} />
                        {meta.label}
                      </span>
                      {typeof invoice.localAmount === 'number' && (
                        <p className="mt-0.5 text-[10px] text-muted-foreground">{formatLocal(invoice.localAmount, meta.currency)}</p>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <Badge variant={STATUS_VARIANT[invoice.status]} className="capitalize">
                        {invoice.status}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-[11px] text-muted-foreground">{formatTime(invoice.createdAt)}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-right sm:px-6">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void copyPayLink(invoice)}
                          title="Copy public checkout link"
                          aria-label={`Copy checkout link for invoice ${invoice.id.slice(0, 8)}`}
                        >
                          <Link2 className="h-3.5 w-3.5" />
                        </Button>
                        {invoice.status === 'open' ? (
                          <Button size="sm" variant="outline" onClick={() => void settle(invoice)} disabled={pendingId !== null}>
                            {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                            {isPending ? 'Settling…' : 'Settle via agent'}
                          </Button>
                        ) : invoice.status === 'paid' ? (
                          <Button size="sm" variant="ghost" onClick={() => showReceipt(invoice)}>
                            <ReceiptText className="h-3.5 w-3.5" /> Receipt
                          </Button>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
