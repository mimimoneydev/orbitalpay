import { NextResponse } from 'next/server';
import { MERCHANTS } from '@/lib/deployments';
import { isChainEnabled, setMerchantOnChain, setPolicyOnChain } from '@/lib/chain';
import { appendActivity, appendApiLog, readState, writeState } from '@/lib/store';
import { getStatus } from '@/lib/status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface PolicyBody {
  maxTxAmount?: number;
  dailyLimit?: number;
  maxDeviationBps?: number;
  maxStalenessSecs?: number;
  allowlist?: Record<string, boolean>;
}

export async function POST(request: Request) {
  let body: PolicyBody;
  try {
    body = (await request.json()) as PolicyBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const state = readState();
  const nextMaxTx = body.maxTxAmount ?? state.policy.maxTxAmount;
  const nextDaily = body.dailyLimit ?? state.policy.dailyLimit;
  const nextDeviation = body.maxDeviationBps ?? state.policy.maxDeviationBps;
  const nextStaleness = body.maxStalenessSecs ?? state.policy.maxStalenessSecs;

  if (!Number.isFinite(nextMaxTx) || nextMaxTx < 1 || nextMaxTx > 100_000) {
    return NextResponse.json({ error: 'Per-transaction cap must be between $1 and $100,000' }, { status: 400 });
  }
  if (!Number.isFinite(nextDaily) || nextDaily < nextMaxTx || nextDaily > 1_000_000) {
    return NextResponse.json({ error: 'Daily limit must be at least the per-transaction cap' }, { status: 400 });
  }
  if (!Number.isInteger(nextDeviation) || nextDeviation < 10 || nextDeviation > 5_000) {
    return NextResponse.json({ error: 'Oracle slippage must be between 0.10% (10 bps) and 50% (5,000 bps)' }, { status: 400 });
  }
  if (!Number.isInteger(nextStaleness) || nextStaleness < 30 || nextStaleness > 604_800) {
    return NextResponse.json({ error: 'Oracle freshness window must be between 30 seconds and 7 days' }, { status: 400 });
  }

  const allowlistChanges: { id: string; address: string; allowed: boolean; name: string }[] = [];
  if (body.allowlist) {
    for (const merchant of MERCHANTS) {
      if (typeof body.allowlist[merchant.id] === 'boolean') {
        const allowed = Boolean(body.allowlist[merchant.id]);
        if (allowed !== (state.allowlist[merchant.id] !== false)) {
          allowlistChanges.push({ id: merchant.id, address: merchant.address, allowed, name: merchant.name });
        }
      }
    }
  }

  const txHashes: string[] = [];
  let warning: string | undefined;
  let chainOk = true;

  if (isChainEnabled()) {
    try {
      const capsChanged =
        Math.abs(nextMaxTx - state.policy.maxTxAmount) > 0.0001 || Math.abs(nextDaily - state.policy.dailyLimit) > 0.0001;
      const configChanged =
        nextDeviation !== state.policy.maxDeviationBps || nextStaleness !== state.policy.maxStalenessSecs;
      if (capsChanged || configChanged) {
        const hashes = await setPolicyOnChain({
          maxTxAmount: capsChanged ? nextMaxTx : undefined,
          dailyLimit: capsChanged ? nextDaily : undefined,
          maxDeviationBps: configChanged ? nextDeviation : undefined,
          maxStalenessSecs: configChanged ? nextStaleness : undefined,
        });
        txHashes.push(...hashes);
      }
      for (const change of allowlistChanges) {
        const hash = await setMerchantOnChain(change.address, change.allowed);
        txHashes.push(hash);
      }
    } catch (error) {
      chainOk = false;
      warning = `On-chain update failed (${error instanceof Error ? error.message : String(error)}). Changes applied in simulator mode only.`;
      console.error('[api/policy] on-chain update failed:', error);
    }
  } else {
    chainOk = false;
  }

  state.policy.maxTxAmount = nextMaxTx;
  state.policy.dailyLimit = nextDaily;
  state.policy.remainingToday = Math.max(0, Math.round((nextDaily - state.policy.spentToday) * 1e7) / 1e7);
  state.policy.maxDeviationBps = nextDeviation;
  state.policy.maxStalenessSecs = nextStaleness;
  for (const change of allowlistChanges) {
    state.allowlist[change.id] = change.allowed;
  }

  const changedParts: string[] = [];
  if (Math.abs(nextMaxTx - (state.chain.mode === 'onchain' ? nextMaxTx : -1)) >= 0) {
    // human-readable audit summary
  }
  changedParts.push(`Per-tx cap $${nextMaxTx.toFixed(2)}`);
  changedParts.push(`Daily limit $${nextDaily.toFixed(2)}`);
  changedParts.push(`Oracle slippage ${(nextDeviation / 100).toFixed(2)}%`);
  changedParts.push(`Freshness ${Math.round(nextStaleness / 60)}m`);
  for (const change of allowlistChanges) {
    changedParts.push(`${change.name} ${change.allowed ? 'allowlisted' : 'removed'}`);
  }

  appendActivity(state, {
    type: 'policy',
    title: chainOk && txHashes.length > 0 ? 'Guardrails updated on-chain' : 'Guardrails updated (simulator)',
    detail: changedParts.join(' • '),
    status: chainOk ? 'success' : 'warning',
    txHash: txHashes[txHashes.length - 1],
  });
  appendApiLog(state, {
    method: 'POST',
    path: '/api/policy',
    status: 200,
    latencyMs: 900 + txHashes.length * 4500,
    note: txHashes.length > 0 ? `PolicySigner / PriceGuard updated (${txHashes.length} tx)` : 'Policy updated in simulator',
  });

  if (!chainOk) {
    state.chain = {
      ...state.chain,
      healthy: false,
      mode: 'simulated',
      error: warning || 'Simulator mode',
    };
    writeState(state);
    return NextResponse.json({ ...state, txHashes, warning });
  }

  writeState(state);
  const status = await getStatus({ force: true });
  return NextResponse.json({ ...status, txHashes, warning });
}
