'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowUpRight, Check, CheckCircle2, Clock, Copy, Fingerprint, ShieldCheck, Terminal } from 'lucide-react';
import { BrandMark } from '@/components/layout/BrandMark';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { explorerTx } from '@/lib/deployments';
import { formatLocal, formatUsd } from '@/lib/format';

interface PublicInvoice {
  id: string;
  merchantName: string;
  merchantAddress: string;
  amount: number;
  currency: 'USDC' | 'EURC';
  usdAmount: number;
  description: string;
  corridor: string;
  fxPair: string;
  verifiedRate: number;
  localAmount?: number;
  status: 'open' | 'paid' | 'blocked' | 'expired';
  createdAt: string;
  txHash?: string;
  escrowTxHash?: string;
  payer?: string;
  payout: { provider: string; status: string; localAmount: number; currency: string; providerRef: string } | null;
}

interface PublicInvoiceResponse {
  invoice: PublicInvoice;
  x402: {
    version: number;
    network: string;
    scheme: string;
    challengeUrl: string;
    payUrl: string;
    requirement: { asset: string; amount: string; payTo: string; maxTimeoutSeconds: number; extra: Record<string, unknown> };
    asset: { code: string; contractId: string; decimals: number };
    facilitator: string;
  };
}

export default function PublicCheckoutPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = React.use(params);
  const [data, setData] = React.useState<PublicInvoiceResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState<'url' | 'curl' | 'link' | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/invoice/${id}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(res.status === 404 ? 'Invoice not found' : `Unable to load invoice (HTTP ${res.status})`);
        const json = (await res.json()) as PublicInvoiceResponse;
        if (!cancelled) {
          setData(json);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load invoice');
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [id]);

  const copy = async (kind: 'url' | 'curl' | 'link', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setCopied(null);
    }
  };

  if (error) {
    return (
      <main className="container flex min-h-[70vh] flex-col items-center justify-center py-16 text-center">
        <BrandMark />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">Checkout unavailable</h1>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">{error}</p>
        <Button asChild variant="outline" className="mt-6">
          <Link href="/">
            <ArrowLeft className="h-4 w-4" /> Back to OrbitalPay
          </Link>
        </Button>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="container flex min-h-[70vh] items-center justify-center py-16">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Clock className="h-4 w-4 animate-pulse" /> Loading checkout…
        </div>
      </main>
    );
  }

  const { invoice, x402 } = data;
  const paid = invoice.status === 'paid';
  const curl = `curl -i "${x402.challengeUrl}"`;
  const requirementJson = JSON.stringify(
    { x402Version: 2, accepts: [x402.requirement] },
    null,
    2,
  );

  return (
    <main className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[360px] bg-[radial-gradient(ellipse_at_top,rgba(79,70,229,0.14),transparent_65%)]" />
      <div className="container max-w-5xl py-8 sm:py-12">
        <div className="flex items-center justify-between">
          <BrandMark />
          <Badge variant={paid ? 'success' : 'warning'} className="gap-1.5">
            {paid ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
            {paid ? 'Paid' : 'Open · awaiting payment'}
          </Badge>
        </div>

        <div className="mt-8 grid gap-5 lg:grid-cols-[1.05fr_0.95fr]">
          <Card className="min-w-0 overflow-hidden">
            <CardHeader className="border-b border-border/70 bg-surface-2/40 pb-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Invoice</p>
                  <CardTitle className="mt-1 text-lg">{invoice.merchantName}</CardTitle>
                </div>
                <Badge variant="muted" className="font-mono text-[10px]">
                  0x{invoice.id.slice(0, 10)}…
                </Badge>
              </div>
              <CardDescription className="mt-1">{invoice.description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5 p-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Amount due</p>
                  <p className="mt-1 font-mono text-4xl font-semibold tracking-tight">
                    {invoice.amount.toFixed(2)} <span className="text-lg font-medium text-muted-foreground">{invoice.currency}</span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    ≈ {formatUsd(invoice.usdAmount)}
                    {invoice.localAmount ? ` · ${formatLocal(invoice.localAmount, invoice.corridor.startsWith('KES') ? 'KES' : invoice.corridor.startsWith('TZS') ? 'TZS' : 'UGX')} at ${invoice.verifiedRate.toFixed(2)}` : ''}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-surface-2/50 px-3 py-2 text-[11px] text-muted-foreground">
                  <p>
                    <span className="font-semibold text-foreground">Network</span> Stellar Testnet
                  </p>
                  <p className="mt-0.5">
                    <span className="font-semibold text-foreground">Scheme</span> x402 v2 · exact
                  </p>
                  <p className="mt-0.5">
                    <span className="font-semibold text-foreground">Asset</span> {x402.asset.code} SAC · {x402.asset.contractId.slice(0, 8)}…
                  </p>
                </div>
              </div>

              {paid ? (
                <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.07] p-4">
                  <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" /> Settled on Stellar Testnet
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    The merchant received {invoice.amount.toFixed(2)} {invoice.currency} on-chain.
                    {invoice.payout
                      ? ` SEP-24/31 simulator payout: ${formatLocal(invoice.payout.localAmount, invoice.payout.currency as 'UGX' | 'KES' | 'TZS')} via ${invoice.payout.provider} (ref ${invoice.payout.providerRef}).`
                      : ''}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {invoice.txHash && (
                      <a
                        href={explorerTx(invoice.txHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 font-mono text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        Settlement tx {invoice.txHash.slice(0, 10)}… <ArrowUpRight className="h-3 w-3" />
                      </a>
                    )}
                    {invoice.escrowTxHash && (
                      <a
                        href={explorerTx(invoice.escrowTxHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 font-mono text-[11px] font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
                      >
                        Escrow receipt {invoice.escrowTxHash.slice(0, 10)}… <ArrowUpRight className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-border bg-surface-2/40 p-4">
                  <p className="text-sm font-semibold">How this invoice gets paid</p>
                  <ol className="mt-2 space-y-2 text-xs leading-relaxed text-muted-foreground">
                    <li className="flex gap-2">
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">1</span>
                      <span>An x402 agent requests the endpoint below and receives HTTP 402 with this invoice&apos;s exact-scheme requirements.</span>
                    </li>
                    <li className="flex gap-2">
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">2</span>
                      <span>
                        The agent signs a Soroban <span className="font-mono">{invoice.currency}</span> transfer authorization for {invoice.amount.toFixed(2)} {invoice.currency} to the merchant and retries with <span className="font-mono">PAYMENT-SIGNATURE</span>.
                      </span>
                    </li>
                    <li className="flex gap-2">
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">3</span>
                      <span>The OrbitalPay facilitator verifies and settles the transfer on Stellar Testnet, the resource unlocks, and the merchant payout runs.</span>
                    </li>
                  </ol>
                  <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
                    Guarded lane: the OrbitalPay agent can instead pay through its passkey SmartAccount (PriceGuard → PolicySigner → passkey) and release the resource with the on-chain settlement receipt.
                  </p>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Button asChild variant="gradient" size="sm">
                  <Link href="/merchant">
                    Open merchant portal <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <Link href="/user#agent-console">
                    <Fingerprint className="h-3.5 w-3.5" /> Settle from the agent console
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="min-w-0 space-y-5">
            <Card className="min-w-0 overflow-hidden">
              <CardHeader className="pb-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                    <Terminal className="h-4 w-4" />
                  </span>
                  <div>
                    <CardTitle className="text-base">x402 endpoint</CardTitle>
                    <CardDescription>Copy this URL into any x402 client</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-2/50 p-2">
                  <code className="min-w-0 flex-1 truncate font-mono text-[11px]">{x402.challengeUrl}</code>
                  <Button size="sm" variant="outline" onClick={() => void copy('url', x402.challengeUrl)}>
                    {copied === 'url' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy
                  </Button>
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-2/50 p-2">
                  <code className="min-w-0 flex-1 truncate font-mono text-[11px]">{curl}</code>
                  <Button size="sm" variant="outline" onClick={() => void copy('curl', curl)}>
                    {copied === 'curl' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy
                  </Button>
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-2/50 p-2">
                  <code className="min-w-0 flex-1 truncate font-mono text-[11px]">{x402.payUrl}</code>
                  <Button size="sm" variant="outline" onClick={() => void copy('link', x402.payUrl)}>
                    {copied === 'link' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Share
                  </Button>
                </div>
                <pre className="max-h-48 overflow-auto rounded-xl bg-[#0a0f1f] p-3 font-mono text-[10px] leading-relaxed text-indigo-100 scrollbar-thin">
{requirementJson}
                </pre>
              </CardContent>
            </Card>

            <Card className="border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.05] to-indigo-500/[0.04]">
              <CardContent className="flex items-start gap-3 p-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold">What is real on this page</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    x402 v2 challenge + exact-scheme settlement, the USDC/EURC transfer on Stellar Testnet, the escrow receipt and the on-chain spend guardrails are real Testnet transactions. The mobile-money payout is a SEP-24/31 simulator. Not audited — testnet demo.
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>

        <p className="mt-8 text-center text-[11px] text-muted-foreground">
          OrbitalPay · shareable x402 checkout · <Link href="/" className="underline underline-offset-2">back to home</Link>
        </p>
      </div>
    </main>
  );
}
