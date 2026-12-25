'use client';

import * as React from 'react';
import { ArrowRight, Loader2, Phone, Send, ShieldCheck, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { CORRIDORS, CORRIDOR_LIST, feedRate, formatLocal, formatRate, formatUsd, localAmountFor } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { CorridorId } from '@/lib/types';

export function SendMoMoModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { status, disburse, openReceipt } = useOrbital();
  const [corridor, setCorridor] = React.useState<CorridorId>('UGX_MTN');
  const [phone, setPhone] = React.useState('+256770000123');
  const [amount, setAmount] = React.useState('25');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const meta = CORRIDORS[corridor];
  const feeds = status?.oracle.feeds;
  const rate = feedRate(feeds, meta.pair);
  const numeric = Number(amount);
  const valid = Number.isFinite(numeric) && numeric > 0 && phone.trim().length >= 9;
  const local = localAmountFor(Number.isFinite(numeric) ? numeric : 0, rate, meta.fiatDecimals);
  const available = status?.balances.USDC ?? 0;

  const pickCorridor = (id: CorridorId) => {
    setCorridor(id);
    setPhone(CORRIDORS[id].phonePrefix + (id === 'UGX_MTN' ? '770000123' : id === 'UGX_AIRTEL' ? '700000456' : id === 'KES_MPESA' ? '712345678' : '700000123'));
  };

  React.useEffect(() => {
    if (!open) {
      setBusy(false);
      setError(null);
    }
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    if (numeric > available) {
      setError(`Insufficient USDC balance. Available: ${available.toFixed(2)} USDC`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await disburse({ corridor, phone: phone.trim(), amountUsdc: numeric });
      toast.success(`${meta.label} payout initiated`, {
        description: `${formatLocal(res.payout.localAmount, res.payout.currency)} → ${res.payout.phone}`,
      });
      onOpenChange(false);
      openReceipt(res.payout);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Disbursement failed';
      setError(message);
      toast.error('Payout failed', { description: message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Smartphone className="h-5 w-5" />
          </div>
          <DialogTitle>Send Mobile Money</DialogTitle>
          <DialogDescription>
            Convert USDC from your treasury to UGX, KES or TZS through a simulated SEP-24/31 anchor rail. The USDC leg settles on Stellar Testnet; the mobile-money leg is a sandbox payout.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label>Destination corridor</Label>
            <div className="grid grid-cols-2 gap-2">
              {CORRIDOR_LIST.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => pickCorridor(c.id)}
                  className={cn(
                    'flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition',
                    corridor === c.id
                      ? 'border-indigo-500 bg-indigo-500/5 ring-2 ring-indigo-500/15'
                      : 'border-border bg-card hover:border-indigo-500/30',
                  )}
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold text-white"
                    style={{ backgroundColor: c.color }}
                  >
                    {c.countryCode}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold">{c.label}</span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {c.country} · {c.currency}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="momo-phone">Recipient phone ({meta.phonePrefix})</Label>
            <div className="relative">
              <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="momo-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={meta.phonePlaceholder}
                className="pl-9 font-mono"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-surface-2 p-4">
            <div className="flex items-center justify-between">
              <Label htmlFor="momo-amount">You send</Label>
              <span className="text-[11px] text-muted-foreground">
                Available: <span className="font-semibold text-foreground">{available.toFixed(2)} USDC</span>
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <Input
                id="momo-amount"
                type="number"
                min={1}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="h-12 border-0 bg-transparent px-0 text-2xl font-semibold shadow-none focus-visible:ring-0"
              />
              <span className="text-sm font-semibold text-muted-foreground">USDC</span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex gap-1.5">
                {[10, 25, 50, 100].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAmount(String(v))}
                    className="rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-semibold text-muted-foreground transition hover:border-indigo-500/40 hover:text-foreground"
                  >
                    ${v}
                  </button>
                ))}
              </div>
              <Badge variant="muted" className="font-mono text-[10px]">
                1 USDC = {formatRate(rate)} {meta.currency}
              </Badge>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-2xl bg-gradient-to-r from-emerald-500/10 to-indigo-500/10 px-4 py-3">
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Recipient gets</p>
              <p className="text-xl font-semibold tracking-tight">{formatLocal(local, meta.currency)}</p>
            </div>
            <div className="text-right text-[11px] text-muted-foreground">
              <p>{meta.provider}</p>
              <p className="mt-0.5 font-medium text-emerald-600 dark:text-emerald-400">{meta.settlement}</p>
            </div>
          </div>

          {error && <p className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}

          <Button type="submit" variant="gradient" size="lg" className="w-full" disabled={!valid || busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {busy ? 'Signing & disbursing…' : `Send ${formatUsd(Number.isFinite(numeric) ? numeric : 0)} → ${meta.label}`}
            {!busy && <ArrowRight className="h-4 w-4" />}
          </Button>

          <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
            Payout uses the live oracle median rate and emits a downloadable SEP-24 simulator receipt with a webhook status trail. Mobile money rails are simulated for this hackathon.
          </p>
        </form>
      </DialogContent>
    </Dialog>
  );
}
