'use client';

import * as React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  CircleDollarSign,
  ExternalLink,
  Landmark,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import type { BridgeResult } from '@/lib/api';
import { formatUsd } from '@/lib/format';

export function CctpModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { bridge } = useOrbital();
  const [amount, setAmount] = React.useState('100');
  const [sourceChain, setSourceChain] = React.useState('base-sepolia');
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<BridgeResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setResult(null);
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const numeric = Number(amount);
  const valid = Number.isFinite(numeric) && numeric >= 1 && numeric <= 25_000;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge({ amount: numeric, sourceChain });
      setResult(res);
      toast.success('USDC bridged to your SmartAccount', {
        description: res.mode === 'onchain' ? 'Minted and deposited on Stellar Testnet' : 'Simulated attestation complete',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bridge failed';
      setError(message);
      toast.error('Bridge failed', { description: message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
            <Landmark className="h-5 w-5" />
          </div>
          <DialogTitle>CCTP-style bridge (simulated burn, real Stellar deposit)</DialogTitle>
          <DialogDescription>
            Burn USDC on an EVM testnet, receive a Circle attestation, and mint directly into your passkey SmartAccount on Stellar — one step.
          </DialogDescription>
        </DialogHeader>

        {!result ? (
          <form onSubmit={submit} className="space-y-4">
            <div className="rounded-2xl border border-border bg-surface-2 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#2775CA]/15 text-sm font-bold text-[#2775CA]">$</span>
                  <div>
                    <p className="text-xs text-muted-foreground">You bridge</p>
                    <p className="text-sm font-semibold">USDC on {sourceChain === 'base-sepolia' ? 'Base Sepolia' : sourceChain === 'arbitrum-sepolia' ? 'Arbitrum Sepolia' : 'Ethereum Sepolia'}</p>
                  </div>
                </div>
                <Badge variant="indigo">CCTP-style · simulated burn</Badge>
              </div>
              <div className="mt-4 flex items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  max={25000}
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="h-12 border-0 bg-transparent px-0 text-2xl font-semibold shadow-none focus-visible:ring-0"
                  aria-label="USDC amount"
                />
                <span className="text-sm font-semibold text-muted-foreground">USDC</span>
              </div>
              <div className="mt-2 flex gap-1.5">
                {[50, 100, 250, 500].map((v) => (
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
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Source chain</Label>
                <Select value={sourceChain} onChange={(e) => setSourceChain(e.target.value)}>
                  <option value="base-sepolia">Base Sepolia · domain 6</option>
                  <option value="ethereum-sepolia">Ethereum Sepolia · domain 0</option>
                  <option value="arbitrum-sepolia">Arbitrum Sepolia · domain 3</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Destination</Label>
                <div className="flex h-10 items-center gap-2 rounded-xl border border-input bg-surface-2 px-3.5 text-sm">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                  <span className="font-medium">Stellar Testnet</span>
                  <span className="ml-auto font-mono text-[10px] text-muted-foreground">domain 27</span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-dashed border-border px-3.5 py-2.5 text-xs">
              <span className="text-muted-foreground">You receive</span>
              <span className="font-semibold">{formatUsd(valid ? numeric : 0)} USDC → passkey SmartAccount</span>
            </div>

            <div className="flex items-start gap-2 rounded-xl bg-indigo-500/5 p-3 text-[11px] leading-relaxed text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500" />
              Circle Iris attestation is simulated in this sandbox. When Testnet RPC is online, the Stellar mint and deposit into your SmartAccount are executed on-chain.
            </div>

            {error && <p className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}

            <Button type="submit" variant="gradient" size="lg" className="w-full" disabled={!valid || busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CircleDollarSign className="h-4 w-4" />}
              {busy ? 'Burning, attesting & minting…' : `Bridge ${valid ? formatUsd(numeric) : ''} USDC`}
            </Button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col items-center rounded-2xl bg-gradient-to-br from-emerald-500/10 to-indigo-500/10 px-4 py-5 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30">
                <CheckCircle2 className="h-6 w-6" />
              </span>
              <p className="mt-3 text-2xl font-semibold tracking-tight">{formatUsd(result.amount)} USDC bridged</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {result.sourceChainLabel} → Stellar Testnet · {result.mode === 'onchain' ? 'settled on-chain' : 'simulator mode'}
              </p>
            </div>

            <div className="space-y-2">
              {result.steps.map((step) => (
                <div key={step.key} className="flex items-start gap-3 rounded-xl border border-border bg-surface-2 p-3">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">{step.label}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">{step.detail}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-border p-3 font-mono text-[10px] leading-relaxed text-muted-foreground">
              <p className="truncate">burn: {result.burnTxHash}</p>
              <p className="mt-1 truncate">attestation: {result.attestation}</p>
              {result.depositTxHash && <p className="mt-1 truncate text-emerald-600 dark:text-emerald-400">mint/deposit: {result.depositTxHash}</p>}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              {result.mintExplorerUrl && (
                <Button asChild variant="outline" className="flex-1">
                  <a href={result.mintExplorerUrl} target="_blank" rel="noreferrer">
                    Stellar tx <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </Button>
              )}
              <Button asChild variant="outline" className="flex-1">
                <a href={result.burnExplorerUrl} target="_blank" rel="noreferrer">
                  Burn tx <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Button>
              <Button variant="gradient" className="flex-1" onClick={() => onOpenChange(false)}>
                Done <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
