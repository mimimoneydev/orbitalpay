'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, Circle, Clock, Loader2, MinusCircle, Play, ShieldAlert, XCircle } from 'lucide-react';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SCENARIOS, formatLocal, guardrailError } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AgentRun, ScenarioId, TimelineStep } from '@/lib/types';

function MiniIcon({ status }: { status: TimelineStep['status'] }) {
  if (status === 'done') return <CheckCircle2 className="h-4 w-4 text-emerald-500" />;
  if (status === 'blocked') return <XCircle className="h-4 w-4 text-red-500" />;
  if (status === 'skipped') return <MinusCircle className="h-4 w-4 text-muted-foreground" />;
  if (status === 'active') return <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />;
  return <Circle className="h-4 w-4 text-muted-foreground/40" />;
}

export function LandingScenarioLauncher() {
  const { runScenario, openReceipt } = useOrbital();
  const [running, setRunning] = React.useState<ScenarioId | null>(null);
  const [run, setRun] = React.useState<AgentRun | null>(null);

  const launch = async (scenario: ScenarioId) => {
    if (running) return;
    setRunning(scenario);
    setRun(null);
    try {
      const res = await runScenario({ scenario });
      setRun(res);
    } finally {
      setRunning(null);
    }
  };

  return (
    <div className="rounded-3xl border border-border bg-card p-4 shadow-lift sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-70 animate-pulse-ring" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          <p className="text-xs font-semibold">Live agent sandbox</p>
          <span className="text-[11px] text-muted-foreground">· real Stellar Testnet transactions</span>
        </div>
        <Badge variant="muted" className="font-mono text-[10px]">
          {run?.chainMode === 'simulated' ? 'simulator' : 'Soroban Testnet'}
        </Badge>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        {SCENARIOS.map((s) => (
          <button
            key={s.id}
            disabled={running !== null}
            onClick={() => void launch(s.id)}
            className={cn(
              'group rounded-2xl border p-3 text-left transition-all disabled:opacity-70',
              run?.scenario === s.id ? 'border-indigo-500/50 bg-indigo-500/[0.04]' : 'border-border bg-surface-2/60 hover:border-indigo-500/35 hover:bg-card',
            )}
          >
            <div className="flex items-center justify-between">
              <Badge variant={s.accent === 'indigo' ? 'indigo' : s.accent === 'red' ? 'destructive' : 'warning'} className="text-[9px]">
                {s.id === 'happy' ? 'Happy path' : s.id === 'policy_block' ? 'Policy block' : 'Stale oracle'}
              </Badge>
              {running === s.id ? <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" /> : <Play className="h-3.5 w-3.5 text-muted-foreground transition group-hover:text-indigo-500" />}
            </div>
            <p className="mt-2 text-xs font-semibold leading-snug">{s.amountLabel}</p>
            <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">{s.expected}</p>
          </button>
        ))}
      </div>

      <div className="mt-4 min-h-[168px] rounded-2xl border border-border bg-surface-2/50 p-4">
        {!run && !running && (
          <div className="flex h-[140px] flex-col items-center justify-center text-center">
            <p className="text-xs font-semibold">Pick a scenario to run the real agent</p>
            <p className="mt-1 max-w-sm text-[11px] leading-relaxed text-muted-foreground">
              It negotiates an HTTP 402 invoice, checks Reflector on-chain + FX reference feeds, signs with a WebAuthn passkey, and settles on Soroban — or gets blocked on-chain.
            </p>
          </div>
        )}
        {running && (
          <div className="flex h-[140px] flex-col items-center justify-center text-center">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-500" />
            <p className="mt-2 text-xs font-semibold">Agent is negotiating, verifying and settling…</p>
            <p className="mt-1 text-[11px] text-muted-foreground">On-chain confirmation usually takes 4–10 seconds.</p>
          </div>
        )}
        {run && !running && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {run.status === 'completed' ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                ) : run.status === 'blocked' ? (
                  <ShieldAlert className="h-5 w-5 text-red-500" />
                ) : (
                  <XCircle className="h-5 w-5 text-red-500" />
                )}
                <div>
                  <p className="text-sm font-semibold">
                    {run.status === 'completed'
                      ? `Settled ${run.invoice?.amount.toFixed(2)} ${run.invoice?.currency} → ${run.payout ? formatLocal(run.payout.localAmount, run.payout.currency) : ''}`
                      : run.status === 'blocked'
                        ? guardrailError(run.errorCode).title
                        : 'Agent run failed'}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {run.status === 'completed'
                      ? `${run.payout?.provider} payout completed · ${run.chainMode === 'onchain' ? 'on-chain' : 'simulated'}`
                      : run.status === 'blocked'
                        ? `${guardrailError(run.errorCode).name} (${guardrailError(run.errorCode).code}) · funds stayed in the vault`
                        : run.errorDetail}
                  </p>
                </div>
              </div>
              {run.status === 'completed' && run.payout && (
                <Button size="sm" variant="gradient" onClick={() => openReceipt(run.payout!)}>
                  View receipt
                </Button>
              )}
            </div>
            <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
              {run.steps.map((step) => (
                <div key={step.key} className="flex items-center gap-2 rounded-lg bg-card px-2.5 py-1.5">
                  <MiniIcon status={step.status} />
                  <span className={cn('truncate text-[11px] font-medium', (step.status === 'pending' || step.status === 'skipped') && 'text-muted-foreground')}>
                    {step.title}
                  </span>
                  {step.code !== undefined && <span className="ml-auto font-mono text-[10px] font-semibold text-red-500">{step.code}</span>}
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <Clock className="h-3 w-3" /> {run.durationMs}ms
              </span>
              <Link href="/user#agent-console" className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400">
                Open full console <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
