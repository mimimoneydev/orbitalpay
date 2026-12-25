import type { Metadata } from 'next';
import { CheckCircle2, Code2, ShieldCheck, Store, Webhook } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiLogsTable } from '@/components/merchant/ApiLogsTable';
import { CorridorSettlement } from '@/components/merchant/CorridorSettlement';
import { CreateX402Invoice } from '@/components/merchant/CreateX402Invoice';
import { InvoicesTable } from '@/components/merchant/InvoicesTable';
import { RevenueChart } from '@/components/merchant/RevenueChart';
import { RevenueKpis } from '@/components/merchant/RevenueKpis';

export const metadata: Metadata = {
  title: 'Merchant & Anchor Portal — OrbitalPay',
  description: 'Accept x402 payments from AI agents, monitor API traffic, and settle stablecoins into East African mobile money.',
};

const ENDPOINTS = [
  { method: 'GET', path: '/api/x402/invoice?amount=18.5', note: 'Returns HTTP 402 + payment requirements' },
  { method: 'GET', path: '/api/x402/invoice?id=…', note: 'Retry with X-PAYMENT header → 200 + resource' },
  { method: 'POST', path: '/api/x402/invoice', note: 'Create an invoice programmatically' },
  { method: 'POST', path: '/api/agent/execute', note: 'Run autonomous checkout & payout' },
  { method: 'POST', path: '/api/anchor/disburse', note: 'SEP-24/31 simulator payout (USDC leg on-chain)' },
  { method: 'GET', path: '/api/anchor/info', note: 'SEP-24/31 simulator capability document' },
];

export default function MerchantPage() {
  return (
    <div className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.12),transparent_65%)]" />
      <div className="container py-8 sm:py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <Badge variant="success" className="mb-3">
              Merchant &amp; Anchor Portal
            </Badge>
            <h1 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
              Get paid by agents. Settle to mobile money in <span className="gradient-text">seconds.</span>
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
              Issue standards-compliant x402 invoices, watch AI agents pay autonomously on Stellar, and disburse USDC or EURC into MTN MoMo, Airtel Money, M-Pesa and Tigo Pesa.
            </p>
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <div className="flex flex-wrap gap-2">
              <Badge variant="success" className="gap-1">
                <Webhook className="h-3 w-3" /> x402 endpoint live
              </Badge>
              <Badge variant="indigo" className="gap-1">
                <ShieldCheck className="h-3 w-3" /> SEP-24/31 simulator
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">Kampala Cloud Compute · Nairobi Logistics API</p>
          </div>
        </div>

        <div className="mt-6 space-y-5">
          <RevenueKpis />

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <RevenueChart />
            </div>
            <div className="lg:col-span-5">
              <CreateX402Invoice />
            </div>
          </div>

          <InvoicesTable limit={12} />

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <ApiLogsTable limit={14} />
            </div>
            <div className="space-y-5 lg:col-span-5">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-900/5 text-slate-700 dark:bg-white/5 dark:text-slate-200">
                      <Code2 className="h-5 w-5" />
                    </span>
                    <div>
                      <CardTitle>Accept x402 in one request</CardTitle>
                      <CardDescription>No API key needed for the sandbox — the 402 challenge is the contract.</CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <pre className="overflow-x-auto rounded-xl bg-[#0a0f1f] p-3.5 font-mono text-[11px] leading-relaxed text-indigo-100 scrollbar-thin">
{`# 1. Agent asks for the resource
curl -i "http://localhost:3000/api/x402/invoice?amount=18.5"

# → HTTP/1.1 402 Payment Required
# → WWW-Authenticate: x402 realm="OrbitalPay"
# → { accepts: [{ scheme:"exact", network:"stellar:testnet", ... }] }

# 2. Agent settles on Soroban and retries with proof
curl -H "X-PAYMENT: <base64 proof>" \\
  "http://localhost:3000/api/x402/invoice?id=<invoice_id>"
# → HTTP/1.1 200 OK  { paid: true, resource: { ... } }`}
                  </pre>
                  <div className="space-y-2">
                    {ENDPOINTS.map((ep) => (
                      <div key={`${ep.method}-${ep.path}`} className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-surface-2/50 px-3 py-2">
                        <Badge variant={ep.method === 'POST' ? 'indigo' : ep.method === 'GET' ? 'muted' : 'success'} className="mt-0.5 w-11 justify-center px-1.5 py-0 font-mono text-[9px]">
                          {ep.method}
                        </Badge>
                        <div className="min-w-0">
                          <p className="truncate font-mono text-[11px] font-semibold">{ep.path}</p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{ep.note}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              <Card className="border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.06] to-indigo-500/[0.04]">
                <CardContent className="flex items-start gap-3 p-5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                    <Store className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="flex items-center gap-1.5 text-sm font-semibold">
                      <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Merchant settlement is atomic
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      The agent pays your Stellar address only after PolicySigner and PriceGuard pass. Once settled, the X402Escrow contract stores a replay-safe receipt with corridor metadata, and the anchor payout fires automatically.
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>

          <CorridorSettlement />
        </div>
      </div>
    </div>
  );
}
