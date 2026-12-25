'use client';

import * as React from 'react';
import { CheckCircle2, Copy, Download, Phone, ShieldCheck, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CORRIDORS, formatLocal, formatRate, formatTime, formatUsd } from '@/lib/format';
import type { Payout } from '@/lib/types';

interface ReceiptModalProps {
  payout: Payout | null;
  open: boolean;
  onClose: () => void;
}

export function ReceiptModal({ payout, open, onClose }: ReceiptModalProps) {
  if (!payout) return null;
  const meta = CORRIDORS[payout.corridor];

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied`);
    } catch {
      toast.error('Clipboard unavailable');
    }
  };

  const download = () => {
    const receipt = {
      receiptId: `RCPT-${payout.providerRef}`,
      payoutId: payout.id,
      provider: payout.provider,
      corridor: payout.corridor,
      country: payout.country,
      currency: payout.currency,
      localAmount: payout.localAmount,
      amountUsdc: payout.amountUsdc,
      usdAmount: payout.usdAmount,
      fxRate: payout.fxRate,
      feeLocal: payout.feeLocal,
      phone: payout.phone,
      status: payout.status,
      invoiceId: payout.invoiceId,
      providerRef: payout.providerRef,
      createdAt: payout.createdAt,
      completedAt: payout.completedAt,
      webhookEvents: payout.webhookEvents,
      issuedBy: 'OrbitalPay SEP-24/31 simulator (sandbox payout)',
    };
    const blob = new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `orbitalpay-receipt-${payout.providerRef}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Receipt downloaded');
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md overflow-hidden p-0">
        <div className="relative overflow-hidden bg-gradient-to-br from-indigo-600 via-violet-600 to-emerald-500 px-6 pb-8 pt-7 text-white">
          <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border border-white/20" />
          <div className="pointer-events-none absolute -right-6 -top-10 h-36 w-36 rounded-full border border-white/20" />
          <div className="relative flex items-start justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/70">Mobile money receipt</p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight">{formatLocal(payout.localAmount, payout.currency)}</h2>
              <p className="mt-1 text-sm text-white/80">
                ≈ {formatUsd(payout.usdAmount)} • {payout.amountUsdc.toFixed(2)} USDC
              </p>
            </div>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 backdrop-blur">
              <CheckCircle2 className="h-7 w-7" />
            </div>
          </div>
          <div className="relative mt-5 flex items-center gap-2">
            <Badge className="border-white/20 bg-white/15 text-white hover:bg-white/15">
              <ShieldCheck className="h-3 w-3" /> SEP-24 simulator
            </Badge>
            <Badge className="border-white/20 bg-white/15 text-white hover:bg-white/15">
              <Sparkles className="h-3 w-3" /> {payout.status}
            </Badge>
            {payout.demo && <Badge className="border-white/20 bg-white/15 text-white hover:bg-white/15">Demo seed</Badge>}
          </div>
        </div>

        <div className="space-y-4 px-6 pb-6 pt-5">
          <DialogHeader>
            <DialogTitle className="text-base">Receipt RCPT-{payout.providerRef}</DialogTitle>
            <DialogDescription>
              {payout.provider} • {payout.country} • issued {formatTime(payout.completedAt || payout.createdAt)}
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-2xl border border-border bg-surface-2 p-4">
            <dl className="space-y-2.5 text-sm">
              <Row label="Recipient" value={payout.phone} icon={<Phone className="h-3.5 w-3.5" />} />
              <Row label="Corridor" value={`${meta.country} · ${meta.provider}`} />
              <Row label="FX rate" value={`1 USDC = ${formatRate(payout.fxRate)} ${payout.currency}`} />
              <Row label="Local payout" value={formatLocal(payout.localAmount, payout.currency)} strong />
              <Row label="Network fee" value={formatLocal(payout.feeLocal, payout.currency)} />
              <Row label="Provider ref" value={payout.providerRef} mono />
              {payout.invoiceId && <Row label="x402 invoice" value={`0x${payout.invoiceId.slice(0, 12)}…`} mono />}
              <Row label="Payout id" value={payout.id} mono />
            </dl>
          </div>

          <div className="rounded-2xl border border-border p-4">
            <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Webhook status trail</p>
            <div className="space-y-2.5">
              {payout.webhookEvents.map((event, idx) => (
                <div key={`${event.status}-${idx}`} className="flex items-center gap-2.5 text-xs">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-pulse-ring" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                  </span>
                  <span className="font-medium capitalize">{event.status}</span>
                  <span className="ml-auto text-muted-foreground">{formatTime(event.at)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="gradient" className="flex-1" onClick={download}>
              <Download className="h-4 w-4" /> Download receipt
            </Button>
            <Button variant="outline" onClick={() => copy(payout.providerRef, 'Provider reference')}>
              <Copy className="h-4 w-4" /> Copy ref
            </Button>
          </div>
          <p className="text-center text-[11px] text-muted-foreground">
            SEP-24/31 simulator receipt • the Stellar USDC leg is real on Testnet; the mobile-money payout is simulated
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Row({
  label,
  value,
  strong,
  mono,
  icon,
}: {
  label: string;
  value: string;
  strong?: boolean;
  mono?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={`flex items-center gap-1.5 text-right ${strong ? 'font-semibold' : 'font-medium'} ${mono ? 'font-mono text-[11px]' : ''}`}>
        {icon}
        <span className="break-all">{value}</span>
      </dd>
    </div>
  );
}
