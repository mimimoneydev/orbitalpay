'use client';

import * as React from 'react';
import {
  Check,
  Copy,
  Link2,
  ExternalLink,
  Loader2,
  Play,
  ReceiptText,
  Terminal,
  Webhook,
} from 'lucide-react';
import { toast } from 'sonner';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { MERCHANTS } from '@/lib/deployments';
import { CORRIDORS, formatLocal, formatUsd } from '@/lib/format';
import type { CreateInvoiceResponse } from '@/lib/api';
import type { CorridorId } from '@/lib/types';

export function CreateX402Invoice() {
  const { status, createInvoice, runScenario, openReceipt } = useOrbital();
  const [merchantId, setMerchantId] = React.useState('kampala-cloud');
  const [amount, setAmount] = React.useState('18.5');
  const [currency, setCurrency] = React.useState<'USDC' | 'EURC'>('USDC');
  const [corridor, setCorridor] = React.useState<CorridorId>('UGX_MTN');
  const [phone, setPhone] = React.useState('+256770000123');
  const [description, setDescription] = React.useState('GPU cluster invoice #4821 — 8× H100 hours');
  const [created, setCreated] = React.useState<CreateInvoiceResponse | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [settling, setSettling] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  const corridorOptions: CorridorId[] = currency === 'EURC' ? ['UGX_MTN', 'UGX_AIRTEL'] : ['UGX_MTN', 'UGX_AIRTEL', 'KES_MPESA', 'TZS_TIGO'];

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const numeric = Number(amount);
    if (!Number.isFinite(numeric) || numeric < 0.01) {
      setError('Enter an amount of at least 0.01.');
      return;
    }
    setCreating(true);
    try {
      const res = await createInvoice({
        merchantId,
        amount: numeric,
        currency,
        corridor,
        recipientPhone: phone,
        description,
      });
      setCreated(res);
      toast.success('x402 invoice created', { description: 'GET the challenge URL to receive HTTP 402 Payment Required.' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to create invoice';
      setError(message);
      toast.error('Invoice creation failed', { description: message });
    } finally {
      setCreating(false);
    }
  };

  const settle = async () => {
    if (!created || settling) return;
    setSettling(true);
    try {
      const run = await runScenario({ scenario: 'custom', invoiceId: created.invoice.id });
      if (run.invoice) {
        setCreated((prev) => (prev ? { ...prev, invoice: run.invoice! } : prev));
      }
      if (run.status === 'completed' && run.payout) {
        toast.success('Invoice settled & paid out', {
          description: `${formatLocal(run.payout.localAmount, run.payout.currency)} → ${run.payout.provider}`,
        });
        openReceipt(run.payout);
      } else if (run.status === 'blocked') {
        toast.warning('Agent payment blocked — funds protected', { description: run.errorTitle });
      } else {
        toast.error('Settlement failed', { description: run.errorDetail });
      }
    } catch (err) {
      toast.error('Settlement request failed', { description: err instanceof Error ? err.message : 'Unknown error' });
    } finally {
      setSettling(false);
    }
  };

  const copyCurl = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.curl);
      setCopied(true);
      toast.success('curl command copied');
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error('Clipboard unavailable');
    }
  };

  const copyPayLink = async () => {
    if (!created) return;
    const shareCode = process.env.NEXT_PUBLIC_SHARE_CODE;
    const url = created.payUrl || `${window.location.origin}/pay/${created.invoice.id}${shareCode ? `?sharecode=${encodeURIComponent(shareCode)}` : ''}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Checkout link copied', { description: url });
    } catch {
      toast.error('Clipboard unavailable', { description: url });
    }
  };

  const reset = () => {
    setCreated(null);
    setError(null);
  };

  const previewCorridor = CORRIDORS[created?.invoice.corridor || corridor];
  const previewRate = created?.invoice.verifiedRate ?? status?.oracle.feeds[created?.invoice.fxPair || 'USD_UGX']?.median ?? 3685;

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
              <Webhook className="h-5 w-5" />
            </span>
            <div>
              <CardTitle>Create x402 invoice</CardTitle>
              <CardDescription>Charge any AI agent or human with an HTTP 402 challenge</CardDescription>
            </div>
          </div>
          <Badge variant="indigo">POST /api/x402/invoice</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="inv-merchant">Merchant profile</Label>
              <Select id="inv-merchant" value={merchantId} onChange={(e) => setMerchantId(e.target.value)} className="h-9">
                {MERCHANTS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-amount">Amount</Label>
              <div className="flex gap-1.5">
                <Input id="inv-amount" type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-9 font-mono" />
                {[10, 18.5, 25, 120].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAmount(String(v))}
                    className="shrink-0 rounded-lg border border-border bg-surface-2 px-2 text-[11px] font-semibold text-muted-foreground transition hover:border-indigo-500/40 hover:text-foreground"
                  >
                    ${v}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-currency">Asset</Label>
              <Select
                id="inv-currency"
                value={currency}
                onChange={(e) => {
                  const next = e.target.value as 'USDC' | 'EURC';
                  setCurrency(next);
                  if (next === 'EURC' && !corridor.startsWith('UGX')) {
                    setCorridor('UGX_MTN');
                    setPhone('+256770000123');
                  }
                }}
                className="h-9"
              >
                <option value="USDC">USDC · Stellar Testnet</option>
                <option value="EURC">EURC · Stellar Testnet</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-corridor">Payout corridor</Label>
              <Select
                id="inv-corridor"
                value={corridor}
                onChange={(e) => {
                  const next = e.target.value as CorridorId;
                  setCorridor(next);
                  const prefix = CORRIDORS[next].phonePrefix;
                  setPhone(prefix + (next === 'UGX_MTN' ? '770000123' : next === 'UGX_AIRTEL' ? '700000456' : next === 'KES_MPESA' ? '712345678' : '700000123'));
                }}
                className="h-9"
              >
                {corridorOptions.map((id) => (
                  <option key={id} value={id}>
                    {CORRIDORS[id].country} · {CORRIDORS[id].label} ({CORRIDORS[id].currency})
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="inv-phone">Customer mobile money phone</Label>
              <Input id="inv-phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="h-9 font-mono" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-desc">Description</Label>
              <Textarea id="inv-desc" value={description} onChange={(e) => setDescription(e.target.value)} className="min-h-[38px] py-2" rows={1} />
            </div>
          </div>
          {error && <p className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="gradient" disabled={creating}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <ReceiptText className="h-4 w-4" />}
              {creating ? 'Creating invoice…' : 'Create 402 invoice'}
            </Button>
            {created && (
              <Button type="button" variant="ghost" onClick={reset}>
                New invoice
              </Button>
            )}
            <span className="ml-auto self-center text-[11px] text-muted-foreground">
              Preview: {formatLocal(Number(amount || 0) * previewRate, previewCorridor.currency)} for {formatUsd(Number(amount || 0))}
            </span>
          </div>
        </form>

        {created && (
          <div className="mt-5 overflow-hidden rounded-2xl border border-indigo-500/25 bg-[#0a0f1f] text-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-400/20 text-amber-300">
                  <Terminal className="h-3.5 w-3.5" />
                </span>
                <span className="font-mono text-xs font-semibold">GET /api/x402/invoice?id={created.invoice.id.slice(0, 10)}…</span>
              </div>
              <Badge className="border-amber-400/25 bg-amber-400/15 text-amber-200 hover:bg-amber-400/15">
                {created.invoice.status === 'paid' ? '200 OK · paid' : '402 Payment Required'}
              </Badge>
            </div>
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-white/45">Invoice amount</p>
                  <p className="mt-0.5 font-mono text-xl font-semibold">
                    {created.invoice.amount.toFixed(2)} {created.invoice.currency}
                    <span className="ml-2 text-xs font-normal text-white/50">≈ {formatUsd(created.invoice.usdAmount)}</span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="white-outline" onClick={() => void copyPayLink()}>
                    <Link2 className="h-3.5 w-3.5" /> Copy checkout link
                  </Button>
                  <Button size="sm" variant="white-outline" onClick={copyCurl}>
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy curl'}
                  </Button>
                  <Button asChild size="sm" variant="white-outline">
                    <a href={created.payUrl || `/pay/${created.invoice.id}`} target="_blank" rel="noreferrer">
                      Open checkout <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </Button>
                </div>
              </div>
              <pre className="max-h-36 overflow-auto rounded-xl bg-black/40 p-3 font-mono text-[10px] leading-relaxed text-indigo-100 scrollbar-thin">
{JSON.stringify({ x402Version: 2, accepts: [created.paymentRequirements] }, null, 2)}
              </pre>
              <div className="flex flex-wrap items-center gap-2">
                {created.invoice.status === 'paid' ? (
                  <>
                    <Badge className="border-emerald-400/25 bg-emerald-400/15 text-emerald-200 hover:bg-emerald-400/15">
                      <Check className="h-3 w-3" /> Settled & paid out
                    </Badge>
                    <Button
                      size="sm"
                      variant="white"
                      onClick={() => {
                        const payout = status?.payouts.find((p) => p.id === created.invoice.payoutId);
                        if (payout) openReceipt(payout);
                      }}
                    >
                      <ReceiptText className="h-3.5 w-3.5" /> View receipt
                    </Button>
                  </>
                ) : (
                  <>
                    <Button size="sm" variant="gradient" onClick={settle} disabled={settling}>
                      {settling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                      {settling ? 'Agent settling…' : 'Settle with agent'}
                    </Button>
                    <span className="text-[11px] text-white/50">
                      Runs x402 challenge → PriceGuard → PolicySigner → Soroban settlement → {previewCorridor.label} payout
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
