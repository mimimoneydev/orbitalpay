'use client';

import * as React from 'react';
import { AlertTriangle, Check, Loader2, RotateCcw, Save, ShieldCheck, SlidersHorizontal, Store } from 'lucide-react';
import { toast } from 'sonner';
import { useOrbital } from '@/components/providers/orbital-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { MERCHANTS } from '@/lib/deployments';
import { formatUsd, shortAddress } from '@/lib/format';
import { cn } from '@/lib/utils';

const FRESHNESS_OPTIONS = [
  { label: '10m', value: 10 },
  { label: '30m', value: 30 },
  { label: '1h', value: 60 },
  { label: '6h', value: 360 },
];

export function GuardrailsPanel() {
  const { status, updatePolicy, setAllowlist } = useOrbital();
  const [draft, setDraft] = React.useState({ maxTx: 50, daily: 200, deviation: 1.5, stalenessMin: 60 });
  const [dirty, setDirty] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [pendingMerchant, setPendingMerchant] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (status && !dirty) {
      setDraft({
        maxTx: status.policy.maxTxAmount,
        daily: status.policy.dailyLimit,
        deviation: Math.round(status.policy.maxDeviationBps) / 100,
        stalenessMin: Math.max(1, Math.round(status.policy.maxStalenessSecs / 60)),
      });
    }
  }, [status, dirty]);

  const policy = status?.policy;
  const spent = policy?.spentToday ?? 0;
  const daily = policy?.dailyLimit ?? 200;
  const remaining = policy?.remainingToday ?? Math.max(0, daily - spent);
  const spentPct = daily > 0 ? Math.min(100, (spent / daily) * 100) : 0;
  const invalid = draft.daily < draft.maxTx;

  const update = (patch: Partial<typeof draft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const reset = () => {
    if (!status) return;
    setDraft({
      maxTx: status.policy.maxTxAmount,
      daily: status.policy.dailyLimit,
      deviation: Math.round(status.policy.maxDeviationBps) / 100,
      stalenessMin: Math.max(1, Math.round(status.policy.maxStalenessSecs / 60)),
    });
    setDirty(false);
  };

  const save = async () => {
    if (!status || invalid) return;
    const patch: { maxTxAmount?: number; dailyLimit?: number; maxDeviationBps?: number; maxStalenessSecs?: number } = {};
    if (Math.abs(draft.maxTx - status.policy.maxTxAmount) > 0.001) patch.maxTxAmount = draft.maxTx;
    if (Math.abs(draft.daily - status.policy.dailyLimit) > 0.001) patch.dailyLimit = draft.daily;
    const nextBps = Math.round(draft.deviation * 100);
    if (nextBps !== status.policy.maxDeviationBps) patch.maxDeviationBps = nextBps;
    const nextStale = draft.stalenessMin * 60;
    if (nextStale !== status.policy.maxStalenessSecs) patch.maxStalenessSecs = nextStale;
    if (Object.keys(patch).length === 0) {
      setDirty(false);
      return;
    }
    setSaving(true);
    try {
      const res = await updatePolicy(patch);
      setDirty(false);
      const count = res.txHashes?.length ?? 0;
      toast.success('Guardrails updated', {
        description: res.warning ? 'Applied in simulator mode' : count > 0 ? `${count} Soroban transaction${count > 1 ? 's' : ''} confirmed on Testnet` : 'Policy saved',
      });
    } catch (err) {
      toast.error('Could not save guardrails', { description: err instanceof Error ? err.message : 'Unknown error' });
    } finally {
      setSaving(false);
    }
  };

  const toggleMerchant = async (id: string, allowed: boolean) => {
    setPendingMerchant(id);
    try {
      const res = await setAllowlist(id, allowed);
      const merchant = MERCHANTS.find((m) => m.id === id);
      toast.success(`${merchant?.name || 'Merchant'} ${allowed ? 'allowlisted' : 'removed'}`, {
        description: res.warning ? 'Applied in simulator mode' : 'PolicySigner allowlist updated on-chain',
      });
    } catch (err) {
      toast.error('Could not update allowlist', { description: err instanceof Error ? err.message : 'Unknown error' });
    } finally {
      setPendingMerchant(null);
    }
  };

  return (
    <Card id="guardrails" className="overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <SlidersHorizontal className="h-5 w-5" />
            </span>
            <div>
              <CardTitle>On-chain guardrails</CardTitle>
              <CardDescription>PolicySigner spend caps + PriceGuard oracle safety</CardDescription>
            </div>
          </div>
          <Badge variant={dirty ? 'warning' : 'success'} className="gap-1">
            {dirty ? <AlertTriangle className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />}
            {dirty ? 'Unsaved changes' : 'Synced on-chain'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {/* Daily spend progress */}
        <div className="rounded-2xl border border-border bg-surface-2 p-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Daily rolling spend</p>
              <p className="mt-1 text-2xl font-semibold tracking-tight tabular">
                {formatUsd(spent)} <span className="text-sm font-medium text-muted-foreground">of {formatUsd(daily)}</span>
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] text-muted-foreground">Remaining today</p>
              <p className="text-lg font-semibold tabular text-emerald-600 dark:text-emerald-400">{formatUsd(remaining)}</p>
            </div>
          </div>
          <Progress
            value={spentPct}
            className="mt-3 h-2.5"
            indicatorClassName={cn(spentPct > 85 ? 'from-amber-500 to-red-500' : spentPct > 50 ? 'from-indigo-500 to-amber-500' : 'from-indigo-500 to-emerald-500')}
          />
          <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
            <span>{spentPct.toFixed(1)}% used in the current 24h window</span>
            <span>Rolls over automatically</span>
          </div>
        </div>

        {/* Sliders */}
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-foreground/80">Max per-transaction cap</label>
              <span className="rounded-lg bg-indigo-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                {formatUsd(draft.maxTx)}
              </span>
            </div>
            <Slider
              className="mt-3"
              value={[draft.maxTx]}
              min={5}
              max={500}
              step={5}
              onValueChange={([v]) => update({ maxTx: v, daily: Math.max(draft.daily, v) })}
            />
            <div className="mt-1.5 flex justify-between text-[10px] text-muted-foreground">
              <span>$5</span>
              <span>PolicySigner.max_tx_amount</span>
              <span>$500</span>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-foreground/80">Daily rolling limit</label>
              <span className="rounded-lg bg-indigo-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                {formatUsd(draft.daily)}
              </span>
            </div>
            <Slider
              className="mt-3"
              value={[draft.daily]}
              min={20}
              max={2000}
              step={10}
              onValueChange={([v]) => update({ daily: v })}
            />
            <div className="mt-1.5 flex justify-between text-[10px] text-muted-foreground">
              <span>$20</span>
              <span>PolicySigner.daily_limit</span>
              <span>$2,000</span>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-foreground/80">Max oracle slippage / deviation</label>
              <span className="rounded-lg bg-amber-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                {draft.deviation.toFixed(1)}%
              </span>
            </div>
            <Slider
              className="mt-3"
              value={[draft.deviation]}
              min={0.5}
              max={5}
              step={0.1}
              onValueChange={([v]) => update({ deviation: Math.round(v * 10) / 10 })}
            />
            <div className="mt-1.5 flex justify-between text-[10px] text-muted-foreground">
              <span>0.5%</span>
              <span>PriceGuard.max_deviation_bps</span>
              <span>5.0%</span>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-foreground/80">Oracle freshness window</label>
              <span className="rounded-lg bg-amber-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
                {draft.stalenessMin >= 60 ? `${draft.stalenessMin / 60}h` : `${draft.stalenessMin}m`}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-1.5 rounded-xl bg-muted p-1">
              {FRESHNESS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => update({ stalenessMin: opt.value })}
                  className={cn(
                    'rounded-lg py-1.5 text-[11px] font-semibold transition',
                    draft.stalenessMin === opt.value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[10px] text-muted-foreground">PriceGuard rejects observations older than this window.</p>
          </div>
        </div>

        {invalid && (
          <p className="flex items-center gap-2 rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">
            <AlertTriangle className="h-3.5 w-3.5" /> Daily limit must be greater than or equal to the per-transaction cap.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="gradient" onClick={save} disabled={!dirty || saving || invalid}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : dirty ? <Save className="h-4 w-4" /> : <Check className="h-4 w-4" />}
            {saving ? 'Signing Soroban tx…' : dirty ? 'Save on-chain' : 'Saved'}
          </Button>
          <Button variant="ghost" onClick={reset} disabled={!dirty || saving}>
            <RotateCcw className="h-4 w-4" /> Reset
          </Button>
          <span className="ml-auto text-[11px] text-muted-foreground">Admin passkey + relayer co-sign · updates PolicySigner & PriceGuard</span>
        </div>

        {/* Allowlist */}
        <div className="border-t border-border pt-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Store className="h-4 w-4 text-indigo-500" />
              <h4 className="text-sm font-semibold">Approved merchant & anchor allowlist</h4>
            </div>
            <span className="text-[11px] text-muted-foreground">PolicySigner.allowlisted</span>
          </div>
          <div className="space-y-2">
            {MERCHANTS.map((merchant) => {
              const allowed = status?.allowlist[merchant.id] !== false;
              return (
                <div
                  key={merchant.id}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border px-3.5 py-3 transition',
                    allowed ? 'border-border bg-card' : 'border-dashed border-border bg-surface-2/50',
                  )}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/15 to-emerald-500/15 text-xs font-bold text-indigo-600 dark:text-indigo-300">
                    {merchant.name
                      .split(' ')
                      .map((w) => w[0])
                      .slice(0, 2)
                      .join('')}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{merchant.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {merchant.category} · <span className="font-mono">{shortAddress(merchant.address, 6, 5)}</span>
                    </p>
                  </div>
                  {pendingMerchant === merchant.id && <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />}
                  <Switch
                    checked={allowed}
                    disabled={pendingMerchant !== null}
                    onCheckedChange={(checked) => void toggleMerchant(merchant.id, checked)}
                    aria-label={`Allowlist ${merchant.name}`}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
