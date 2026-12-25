'use client';

import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { useOrbital } from '@/components/providers/orbital-context';
import { cn } from '@/lib/utils';

export function GuardrailStatusPill({ className }: { className?: string }) {
  const { status, loading } = useOrbital();
  if (loading && !status) {
    return (
      <span className={cn('inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground', className)}>
        <ShieldQuestion className="h-3.5 w-3.5" /> Syncing guardrails…
      </span>
    );
  }
  const stale = Boolean(status?.oracle.staleMode);
  const onchain = status?.chain.mode === 'onchain';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold',
        stale
          ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
          : onchain
            ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            : 'border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
        className,
      )}
    >
      {stale ? <ShieldAlert className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
      {stale ? 'Oracle attack simulated' : onchain ? 'On-chain guardrails active' : 'Simulator mode'}
    </span>
  );
}
