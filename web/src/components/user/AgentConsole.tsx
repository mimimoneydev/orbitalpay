'use client';

import * as React from 'react';
import {
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  Fingerprint,
  Hourglass,
  Loader2,
  MinusCircle,
  Play,
  ReceiptText,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  XCircle,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { useOrbital } from '@/components/providers/orbital-context';
import { GuardrailStatusPill } from '@/components/shared/GuardrailStatusPill';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Select } from '@/components/ui/input';
import { explorerTx, MERCHANTS } from '@/lib/deployments';
import { browserPaymentPrepareRequest, browserPaymentSubmitRequest } from '@/lib/api';
import { hexToBytes, signDigestWithBrowserPasskey } from '@/lib/passkey';
import {
  CORRIDORS,
  SCENARIOS,
  formatLocal,
  formatRate,
  formatUsd,
  guardrailError,
  scenarioMeta,
  shortAddress,
} from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AgentRun, AgentRunInput, CorridorId, ScenarioId, TimelineStep } from '@/lib/types';

const SCENARIO_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  happy: Zap,
  policy_block: ShieldAlert,
  stale_oracle: Hourglass,
};

const ACCENTS: Record<string, { border: string; icon: string; badge: 'indigo' | 'destructive' | 'warning' }> = {
  indigo: { border: 'hover:border-indigo-500/40', icon: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400', badge: 'indigo' },
  red: { border: 'hover:border-red-500/40', icon: 'bg-red-500/10 text-red-600 dark:text-red-400', badge: 'destructive' },
  amber: { border: 'hover:border-amber-500/40', icon: 'bg-amber-500/10 text-amber-600 dark:text-amber-400', badge: 'warning' },
};

const DEFAULT_STEPS: TimelineStep[] = [
  { id: 1, key: 'challenge', title: 'HTTP 402 Challenge', detail: 'Negotiate invoice and x402 payment requirements from the merchant endpoint.', status: 'pending' },
  { id: 2, key: 'oracle', title: 'Multi-Oracle Check', detail: 'Medianize Reflector on-chain + FX reference feeds; reject stale or manipulated rates.', status: 'pending' },
  { id: 3, key: 'policy', title: 'Soroban Policy Check', detail: 'Verify allowlist, per-transaction cap and remaining daily allowance.', status: 'pending' },
  { id: 4, key: 'settle', title: 'Passkey / Agent Settlement', detail: 'Sign a WebAuthn assertion and settle USDC or EURC via SmartAccount.execute_payment.', status: 'pending' },
  { id: 5, key: 'receipt', title: 'Mobile Money Receipt', detail: 'Disburse local currency through the SEP-24/31 simulator and release the x402 resource.', status: 'pending' },
];

function defaultPhone(corridor: CorridorId): string {
  switch (corridor) {
    case 'UGX_MTN':
      return '+256770000123';
    case 'UGX_AIRTEL':
      return '+256700000456';
    case 'KES_MPESA':
      return '+254712345678';
    case 'TZS_TIGO':
      return '+255700000123';
  }
}

function StepIcon({ status }: { status: TimelineStep['status'] }) {
  switch (status) {
    case 'done':
      return <CheckCircle2 className="h-4 w-4 text-emerald-500" />;
    case 'blocked':
      return <XCircle className="h-4 w-4 text-red-500" />;
    case 'skipped':
      return <MinusCircle className="h-4 w-4 text-muted-foreground" />;
    case 'active':
      return <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />;
    default:
      return <Circle className="h-4 w-4 text-muted-foreground/50" />;
  }
}

export function AgentConsole() {
  const { status, runScenario, openReceipt, refresh } = useOrbital();
  const [running, setRunning] = React.useState<ScenarioId | null>(null);
  const [run, setRun] = React.useState<AgentRun | null>(null);
  const [revealed, setRevealed] = React.useState(0);

  const [merchantId, setMerchantId] = React.useState('kampala-cloud');
  const [amount, setAmount] = React.useState('18.5');
  const [currency, setCurrency] = React.useState<'USDC' | 'EURC'>('USDC');
  const [corridor, setCorridor] = React.useState<CorridorId>('UGX_MTN');
  const [phone, setPhone] = React.useState('+256770000123');
  const [customError, setCustomError] = React.useState<string | null>(null);
  const [browserPasskeyId, setBrowserPasskeyId] = React.useState('');
  const [browserStage, setBrowserStage] = React.useState<'idle' | 'preparing' | 'signing' | 'submitting'>('idle');
  const [browserError, setBrowserError] = React.useState<string | null>(null);

  const browserPasskeys = React.useMemo(
    () => (status?.passkeys ?? []).filter((p) => p.kind === 'browser' && p.onchain),
    [status?.passkeys],
  );
  React.useEffect(() => {
    if (browserPasskeys.length === 0) {
      if (browserPasskeyId) setBrowserPasskeyId('');
      return;
    }
    if (!browserPasskeys.some((p) => p.id === browserPasskeyId)) setBrowserPasskeyId(browserPasskeys[0].id);
  }, [browserPasskeys, browserPasskeyId]);

  React.useEffect(() => {
    if (!run) return;
    if (revealed >= run.steps.length) return;
    const timer = window.setTimeout(() => setRevealed((n) => n + 1), 480);
    return () => window.clearTimeout(timer);
  }, [run, revealed]);

  const allRevealed = Boolean(run && revealed >= run.steps.length);
  const timelineSteps: TimelineStep[] = run
    ? run.steps.map((step, idx) =>
        idx < revealed
          ? step
          : {
              ...step,
              status: idx === revealed ? 'active' : 'pending',
              detail: idx === revealed ? 'Executing step…' : 'Queued — waiting for previous step',
              code: undefined,
              txHash: undefined,
            },
      )
    : running
      ? DEFAULT_STEPS.map((step, idx) =>
          idx === 0
            ? {
                ...step,
                status: 'active',
                detail:
                  browserStage === 'signing'
                    ? 'Waiting for your browser passkey (Touch ID / Face ID) to sign the payment digest…'
                    : browserStage === 'submitting'
                      ? 'Submitting your WebAuthn assertion to Soroban Testnet…'
                      : browserStage === 'preparing'
                        ? 'Preparing the x402 invoice, fresh FX quote and payment digest…'
                        : 'Agent is negotiating the HTTP 402 invoice and payment requirements…',
              }
            : { ...step, detail: 'Queued' },
        )
      : DEFAULT_STEPS;

  const launch = async (input: AgentRunInput) => {
    if (running) return;
    setRunning(input.scenario);
    setRun(null);
    setRevealed(0);
    setCustomError(null);
    try {
      const result = await runScenario(input);
      setRun(result);
      setRevealed(0);
      if (result.status === 'completed') {
        toast.success('Settlement complete', {
          description: result.payout
            ? `${result.payout.provider} disbursed ${formatLocal(result.payout.localAmount, result.payout.currency)}`
            : 'Payment settled on Soroban',
        });
      } else if (result.status === 'blocked') {
        toast.warning('Payment blocked — funds protected', { description: result.errorTitle });
      } else {
        toast.error('Agent run failed', { description: result.errorDetail });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Agent request failed';
      setCustomError(message);
      toast.error('Agent request failed', { description: message });
    } finally {
      setRunning(null);
    }
  };

  const submitCustom = (event: React.FormEvent) => {
    event.preventDefault();
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setCustomError('Enter a positive USDC/EURC amount.');
      return;
    }
    const merchant = MERCHANTS.find((m) => m.id === merchantId);
    void launch({
      scenario: 'custom',
      merchantId,
      amount: value,
      currency,
      corridor,
      phone,
      memo: `${merchant?.name || 'Merchant'} — custom x402 checkout`,
    });
  };

  const payWithBrowserPasskey = async () => {
    if (running) return;
    const passkey = browserPasskeys.find((p) => p.id === browserPasskeyId) || browserPasskeys[0];
    if (!passkey) {
      setBrowserError('Create a browser passkey in Passkey Wallet first, then come back to sign with Touch ID / Face ID.');
      return;
    }
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setBrowserError('Enter a positive USDC/EURC amount in the custom checkout fields above.');
      return;
    }
    setRunning('custom');
    setBrowserStage('preparing');
    setBrowserError(null);
    setCustomError(null);
    setRun(null);
    setRevealed(0);
    try {
      const merchant = MERCHANTS.find((m) => m.id === merchantId);
      const prepared = await browserPaymentPrepareRequest({
        passkeyPublicKeyHex: passkey.publicKeyHex,
        merchantId,
        amount: value,
        currency,
        corridor,
        recipientPhone: phone,
        memo: `${merchant?.name || 'Merchant'} — browser passkey checkout`,
      });
      setBrowserStage('signing');
      const assertion = await signDigestWithBrowserPasskey(
        passkey.credentialId || passkey.id,
        hexToBytes(prepared.digestHex),
        passkey.transports,
      );
      setBrowserStage('submitting');
      const result = await browserPaymentSubmitRequest({
        invoiceId: prepared.invoice.id,
        passkeyPublicKeyHex: passkey.publicKeyHex,
        assertion: {
          authenticator_data: assertion.authenticator_data,
          client_data_json: assertion.client_data_json,
          signature: assertion.signature,
        },
      });
      setRun(result);
      setRevealed(0);
      await refresh();
      if (result.status === 'completed') {
        toast.success('Browser passkey payment settled', {
          description: result.payout
            ? `${passkey.label} signed on-chain → ${formatLocal(result.payout.localAmount, result.payout.currency)} via ${result.payout.provider}`
            : `${passkey.label} signed the payment on Soroban`,
        });
      } else if (result.status === 'blocked') {
        toast.warning('Payment blocked — funds protected', { description: result.errorTitle });
      } else {
        toast.error('Passkey payment failed', { description: result.errorDetail });
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Browser passkey payment failed';
      const message = /NotAllowed|abort|timed out|cancel/i.test(raw)
        ? 'Passkey prompt was cancelled or timed out. Nothing was submitted on-chain.'
        : raw;
      setBrowserError(message);
      toast.error('Browser passkey payment failed', { description: message });
    } finally {
      setBrowserStage('idle');
      setRunning(null);
    }
  };

  const onCurrencyChange = (next: 'USDC' | 'EURC') => {
    setCurrency(next);
    if (next === 'EURC') {
      const c: CorridorId = corridor.startsWith('UGX') ? corridor : 'UGX_MTN';
      setCorridor(c);
      setPhone(defaultPhone(c));
    }
  };

  const onCorridorChange = (next: CorridorId) => {
    setCorridor(next);
    setPhone(defaultPhone(next));
    if (currency === 'EURC' && !next.startsWith('UGX')) setCurrency('USDC');
  };

  const corridorOptions: CorridorId[] = currency === 'EURC' ? ['UGX_MTN', 'UGX_AIRTEL'] : ['UGX_MTN', 'UGX_AIRTEL', 'KES_MPESA', 'TZS_TIGO'];
  const cap = status?.policy.maxTxAmount ?? 50;
  const daily = status?.policy.dailyLimit ?? 200;

  return (
    <Card id="agent-console" className="overflow-hidden">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-slate-900 to-indigo-700 text-white shadow-[0_10px_24px_-12px_rgba(30,27,75,0.8)]">
              <Bot className="h-5 w-5" />
              <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-card bg-emerald-400" />
            </span>
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2">
                Autonomous agent console
                <Badge variant="indigo" className="gap-1">
                  <Sparkles className="h-3 w-3" /> x402 ready
                </Badge>
              </CardTitle>
              <CardDescription>
                One click runs the full agent loop: negotiate 402 → verify oracles → pass policy → settle on Soroban → pay mobile money.
              </CardDescription>
            </div>
          </div>
          <GuardrailStatusPill />
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
          <span className="rounded-full border border-border bg-surface-2 px-2.5 py-1">
            Per-tx cap <strong className="font-semibold text-foreground">{formatUsd(cap)}</strong>
          </span>
          <span className="rounded-full border border-border bg-surface-2 px-2.5 py-1">
            Daily limit <strong className="font-semibold text-foreground">{formatUsd(daily)}</strong>
          </span>
          <span className="rounded-full border border-border bg-surface-2 px-2.5 py-1">
            Slippage <strong className="font-semibold text-foreground">{((status?.policy.maxDeviationBps ?? 150) / 100).toFixed(1)}%</strong>
          </span>
          <span className="rounded-full border border-border bg-surface-2 px-2.5 py-1">
            Stale switch{' '}
            <strong className={cn('font-semibold', status?.oracle.staleMode ? 'text-amber-600 dark:text-amber-400' : 'text-foreground')}>
              {status?.oracle.staleMode ? 'Armed' : 'Off'}
            </strong>
          </span>
        </div>
      </CardHeader>

      <CardContent>
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left: scenarios + custom form */}
          <div className="space-y-3 lg:col-span-7">
            {SCENARIOS.map((scenario) => {
              const Icon = SCENARIO_ICONS[scenario.id] || Zap;
              const accent = ACCENTS[scenario.accent];
              const isRunning = running === scenario.id;
              return (
                <div
                  key={scenario.id}
                  className={cn(
                    'rounded-2xl border bg-card p-4 transition-all',
                    isRunning ? 'border-indigo-500/60 shadow-[0_0_0_3px_rgba(99,102,241,0.1)]' : cn('border-border', accent.border),
                  )}
                >
                  <div className="flex items-start gap-3">
                    <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', accent.icon)}>
                      {isRunning ? <Loader2 className="h-5 w-5 animate-spin" /> : <Icon className="h-5 w-5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-semibold leading-tight">{scenario.title}</h4>
                        <Badge variant={accent.badge} className="text-[10px]">
                          {scenario.tag}
                        </Badge>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{scenario.description}</p>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded-lg bg-surface-2 px-2.5 py-1 font-mono text-[11px] font-semibold text-foreground/80">{scenario.amountLabel}</span>
                        <Button
                          size="sm"
                          variant={scenario.id === 'happy' ? 'gradient' : 'outline'}
                          disabled={running !== null}
                          onClick={() => void launch({ scenario: scenario.id })}
                          className="min-w-[112px]"
                        >
                          {isRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                          {isRunning ? 'Running…' : 'Run scenario'}
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Custom checkout */}
            <form onSubmit={submitCustom} className="rounded-2xl border border-border bg-surface-2/70 p-4">
              <div className="mb-3 flex items-center gap-2">
                <Terminal className="h-4 w-4 text-indigo-500" />
                <h4 className="text-sm font-semibold">Custom x402 checkout</h4>
                <span className="ml-auto text-[10px] text-muted-foreground">Try $120 to trigger the cap, or $18.50 to settle</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="agent-merchant">Merchant</Label>
                  <Select id="agent-merchant" value={merchantId} onChange={(e) => setMerchantId(e.target.value)} className="h-9">
                    {MERCHANTS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="agent-amount">Amount</Label>
                  <div className="flex gap-1.5">
                    <Input
                      id="agent-amount"
                      type="number"
                      min={0.01}
                      step="0.01"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      className="h-9 font-mono"
                    />
                    {[18.5, 25, 120].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setAmount(String(v))}
                        className="shrink-0 rounded-lg border border-border bg-card px-2 text-[11px] font-semibold text-muted-foreground transition hover:border-indigo-500/40 hover:text-foreground"
                      >
                        ${v}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="agent-currency">Asset</Label>
                  <Select id="agent-currency" value={currency} onChange={(e) => onCurrencyChange(e.target.value as 'USDC' | 'EURC')} className="h-9">
                    <option value="USDC">USDC (USD corridors)</option>
                    <option value="EURC">EURC (EUR → UGX)</option>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="agent-corridor">Payout corridor</Label>
                  <Select id="agent-corridor" value={corridor} onChange={(e) => onCorridorChange(e.target.value as CorridorId)} className="h-9">
                    {corridorOptions.map((id) => (
                      <option key={id} value={id}>
                        {CORRIDORS[id].country} · {CORRIDORS[id].label} ({CORRIDORS[id].currency})
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="agent-phone">Mobile money phone</Label>
                  <Input id="agent-phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="h-9 font-mono" />
                </div>
              </div>
              {customError && <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">{customError}</p>}
              <Button type="submit" variant="outline" className="mt-3 w-full" disabled={running !== null}>
                {running === 'custom' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                {running === 'custom' ? 'Running custom checkout…' : 'Run custom checkout'}
              </Button>
            </form>

            {/* Browser passkey checkout */}
            <div className="rounded-2xl border border-indigo-500/25 bg-gradient-to-br from-indigo-500/[0.07] via-card to-emerald-500/[0.05] p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                  <Fingerprint className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <h4 className="text-sm font-semibold">Pay with a browser passkey</h4>
                  <p className="text-[11px] text-muted-foreground">Touch ID / Face ID signs the exact Soroban payment digest — no software agent key involved.</p>
                </div>
                <Badge variant="indigo" className="gap-1">
                  <ShieldCheck className="h-3 w-3" /> WebAuthn P-256
                </Badge>
              </div>

              {browserPasskeys.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-border bg-card/60 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
                  No browser passkey registered yet. Open{' '}
                  <a href="#passkey-wallet" className="font-semibold text-indigo-600 underline underline-offset-2 dark:text-indigo-400">
                    Passkey Wallet
                  </a>{' '}
                  and click <strong className="font-semibold text-foreground">Create Passkey Wallet</strong>, then come back here to sign a real payment with Touch ID / Face ID.
                </p>
              ) : (
                <>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <Select
                      aria-label="Browser passkey"
                      value={browserPasskeyId}
                      onChange={(e) => setBrowserPasskeyId(e.target.value)}
                      disabled={running !== null}
                      className="h-10 flex-1"
                    >
                      {browserPasskeys.map((pk) => (
                        <option key={pk.id} value={pk.id}>
                          {pk.label} · {pk.publicKeyHex.slice(0, 8)}…{pk.publicKeyHex.slice(-6)}
                        </option>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      variant="gradient"
                      onClick={() => void payWithBrowserPasskey()}
                      disabled={running !== null}
                      className="sm:min-w-[210px]"
                    >
                      {browserStage !== 'idle' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint className="h-4 w-4" />}
                      {browserStage === 'preparing'
                        ? 'Preparing invoice…'
                        : browserStage === 'signing'
                          ? 'Waiting for passkey…'
                          : browserStage === 'submitting'
                            ? 'Submitting to Soroban…'
                            : 'Sign & pay with browser passkey'}
                    </Button>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                    Uses the merchant, amount, asset, corridor and phone from the custom checkout fields above. The server prepares a fresh 402 invoice + digest, your browser authenticator signs it, and the on-chain P-256 assertion settles through SmartAccount.execute_payment.
                  </p>
                </>
              )}
              {browserError && <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">{browserError}</p>}
            </div>
          </div>

          {/* Right: timeline + result */}
          <div className="lg:col-span-5">
            <div className="flex h-full flex-col rounded-2xl border border-border bg-surface-2/50 p-4 sm:p-5">
              <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Live execution timeline</p>
                  <h4 className="mt-0.5 text-sm font-semibold">
                    {running ? 'Agent is working…' : run ? (allRevealed ? 'Run complete' : 'Replaying steps…') : 'Ready for a scenario'}
                  </h4>
                </div>
                {running ? (
                  <Badge variant="indigo" className="gap-1">
                    <Loader2 className="h-3 w-3 animate-spin" /> Running
                  </Badge>
                ) : run && allRevealed ? (
                  <Badge variant={run.status === 'completed' ? 'success' : run.status === 'blocked' ? 'destructive' : 'warning'}>
                    {run.status === 'completed' ? 'Completed' : run.status === 'blocked' ? 'Blocked' : 'Failed'}
                  </Badge>
                ) : (
                  <Badge variant="muted">Idle</Badge>
                )}
              </div>

              <div className="relative space-y-0">
                <div className="absolute bottom-5 left-[15px] top-3 w-px bg-border" />
                {timelineSteps.map((step) => (
                  <div key={`${step.key}-${step.id}`} className="relative flex gap-3 pb-4 last:pb-0">
                    <span
                      className={cn(
                        'relative z-10 mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-card shadow-sm',
                        step.status === 'done' && 'border-emerald-500/30',
                        step.status === 'blocked' && 'border-red-500/40',
                        step.status === 'active' && 'border-indigo-500/50',
                        (step.status === 'pending' || step.status === 'skipped') && 'border-border',
                      )}
                    >
                      <StepIcon status={step.status} />
                    </span>
                    <div className={cn('min-w-0 flex-1 pt-0.5', (step.status === 'pending' || step.status === 'skipped') && 'opacity-65')}>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-[13px] font-semibold leading-tight">{step.title}</p>
                        {step.code !== undefined && (
                          <Badge variant={step.status === 'blocked' ? 'destructive' : 'muted'} className="px-1.5 py-0 font-mono text-[9px]">
                            code {step.code}
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{step.detail}</p>
                      {step.txHash && step.status === 'done' && (
                        <a
                          href={explorerTx(step.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1.5 inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          tx {shortAddress(step.txHash, 8, 6)} <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {step.txHash && step.status === 'blocked' && (
                        <a
                          href={explorerTx(step.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1.5 inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-red-600 hover:underline dark:text-red-400"
                        >
                          PaymentBlocked tx {shortAddress(step.txHash, 8, 6)} <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Result card */}
              <div className="mt-5">
                {!run && !running && (
                  <div className="rounded-2xl border border-dashed border-border bg-card/60 p-4 text-center">
                    <Sparkles className="mx-auto h-5 w-5 text-indigo-400" />
                    <p className="mt-2 text-xs font-semibold">Nothing to audit yet</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      Pick a scenario on the left. Every run ends with an on-chain audit card — green for settled payments, red for guardrail blocks.
                    </p>
                  </div>
                )}

                {running && !run && (
                  <div className="overflow-hidden rounded-2xl border border-indigo-500/25 bg-indigo-500/[0.05] p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                      <Loader2 className="h-4 w-4 animate-spin" /> Signing & submitting to Soroban Testnet…
                    </div>
                    <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-indigo-500/10">
                      <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 shimmer" />
                    </div>
                    <p className="mt-2 text-[11px] text-muted-foreground">This usually takes 4–10 seconds for on-chain confirmation.</p>
                  </div>
                )}

                {run && allRevealed && run.status === 'completed' && run.payout && (
                  <div className="overflow-hidden rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                        <div>
                          <p className="text-sm font-semibold">Settlement complete</p>
                          <p className="text-[11px] text-muted-foreground">
                            {run.chainMode === 'onchain' ? 'Executed on Soroban Testnet' : 'Simulated (RPC offline)'} · {run.durationMs}ms agent time
                          </p>
                        </div>
                      </div>
                      <Badge variant={run.chainMode === 'onchain' ? 'success' : 'warning'}>{run.chainMode === 'onchain' ? 'On-chain' : 'Simulator'}</Badge>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-xl bg-card/70 px-3 py-2">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Paid</p>
                        <p className="mt-0.5 font-mono font-semibold">
                          {run.invoice?.amount.toFixed(2)} {run.invoice?.currency}
                        </p>
                      </div>
                      <div className="rounded-xl bg-card/70 px-3 py-2">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Payout</p>
                        <p className="mt-0.5 font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                          {formatLocal(run.payout.localAmount, run.payout.currency)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-card/70 px-3 py-2">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Verified FX</p>
                        <p className="mt-0.5 font-mono font-semibold">{formatRate(run.payout.fxRate)}</p>
                      </div>
                      <div className="rounded-xl bg-card/70 px-3 py-2">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Provider</p>
                        <p className="mt-0.5 truncate font-semibold">{run.payout.provider}</p>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                      <Button size="sm" variant="gradient" className="flex-1" onClick={() => openReceipt(run.payout!)}>
                        <ReceiptText className="h-3.5 w-3.5" /> View receipt
                      </Button>
                      {run.txHash && (
                        <Button asChild size="sm" variant="outline" className="flex-1">
                          <a href={explorerTx(run.txHash)} target="_blank" rel="noreferrer">
                            Stellar tx <ArrowUpRight className="h-3.5 w-3.5" />
                          </a>
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                {run && allRevealed && run.status === 'blocked' && (() => {
                  const info = guardrailError(run.errorCode);
                  return (
                    <div className="overflow-hidden rounded-2xl border border-red-500/30 bg-red-500/[0.05] p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-red-500/10 text-red-600 dark:text-red-400">
                            <ShieldAlert className="h-4 w-4" />
                          </span>
                          <div>
                            <p className="text-sm font-semibold">Funds protected on-chain</p>
                            <p className="text-[11px] text-muted-foreground">
                              {run.chainMode === 'onchain' ? 'PaymentBlocked event emitted by SmartAccount' : 'Simulated guardrail block (RPC offline)'}
                            </p>
                          </div>
                        </div>
                        <Badge variant="destructive" className="font-mono">
                          {info.code}
                        </Badge>
                      </div>
                      <p className="mt-3 text-sm font-semibold text-red-700 dark:text-red-300">{info.title}</p>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{info.detail}</p>
                      <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-card/70 px-3 py-2.5">
                        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                        <div>
                          <p className="text-[11px] font-semibold">{info.protection}</p>
                          <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                            {info.name} · contract error {info.contractCode} · {info.stage === 'oracle' ? 'PriceGuard' : 'PolicySigner'}
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                        {run.txHash && (
                          <Button asChild size="sm" variant="outline" className="flex-1">
                            <a href={explorerTx(run.txHash)} target="_blank" rel="noreferrer">
                              Inspect blocked tx <ArrowUpRight className="h-3.5 w-3.5" />
                            </a>
                          </Button>
                        )}
                        <Button size="sm" variant="outline" className="flex-1" disabled={running !== null} onClick={() => void launch({ scenario: 'happy' })}>
                          <Play className="h-3.5 w-3.5" /> Run happy path
                        </Button>
                      </div>
                    </div>
                  );
                })()}

                {run && allRevealed && run.status === 'failed' && (
                  <div className="rounded-2xl border border-red-500/30 bg-red-500/[0.05] p-4">
                    <div className="flex items-center gap-2 text-sm font-semibold text-red-700 dark:text-red-300">
                      <XCircle className="h-4 w-4" /> {run.errorTitle || 'Agent run failed'}
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">{run.errorDetail}</p>
                  </div>
                )}

                {run && allRevealed && (
                  <p className="mt-3 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                    <Clock className="h-3 w-3" /> Run {run.id} · {scenarioMeta(run.scenario)?.title || run.title} · {run.chainMode === 'onchain' ? 'Soroban Testnet' : 'simulator'}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
