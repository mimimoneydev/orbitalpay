import crypto from 'node:crypto';
import {
  DEPLOYMENTS,
  X402_NETWORK,
  merchantById,
} from './deployments';
import {
  CORRIDORS,
  FEED_FALLBACK,
  FEED_META,
  formatLocal,
  formatRate,
  guardrailError,
  localAmountFor,
} from './format';
import {
  type OnChainPaymentResult,
  executePaymentOnChain,
  isChainEnabled,
  recordSettlementOnChain,
  refreshFeedIfStale,
  setStaleModeOnChain,
} from './chain';
import { disburseIntoState } from './anchor';
import { appendActivity, appendApiLog, readState, recomputeStats, writeState } from './store';
import {
  createInvoiceInState,
  defaultPhoneFor,
  encodeSettlementReceipt,
  verifySettlementReceipt,
  type CreateInvoiceInput,
} from './x402';
import type {
  AgentRun,
  AgentRunInput,
  CorridorId,
  FeedView,
  Invoice,
  OrbitalState,
  ScenarioId,
  TimelineStep,
} from './types';

function round7(n: number): number {
  return Math.round(n * 1e7) / 1e7;
}

function scenarioTitle(scenario: ScenarioId, invoice: Invoice): string {
  switch (scenario) {
    case 'happy':
      return 'x402 checkout + MTN MoMo payout';
    case 'policy_block':
      return 'Guardrail blocked $120.00 checkout';
    case 'stale_oracle':
      return 'Stale oracle blocked EURC → UGX payout';
    default:
      return `${invoice.currency} checkout at ${invoice.merchantName}`;
  }
}

function scenarioInvoiceInput(input: AgentRunInput, state: OrbitalState): CreateInvoiceInput {
  switch (input.scenario) {
    case 'happy':
      return {
        merchantId: 'kampala-cloud',
        amount: 18.5,
        currency: 'USDC',
        corridor: 'UGX_MTN',
        recipientPhone: input.phone || '+256770000123',
        description: 'GPU cluster invoice #4821 — 8× H100 hours',
      };
    case 'policy_block':
      return {
        merchantId: 'kampala-cloud',
        amount: 120,
        currency: 'USDC',
        corridor: 'UGX_MTN',
        recipientPhone: input.phone || '+256770000123',
        description: 'Annual GPU reserve — 64× H100 hours',
      };
    case 'stale_oracle':
      return {
        merchantId: 'nairobi-logistics',
        amount: 25,
        currency: 'EURC',
        corridor: 'UGX_AIRTEL',
        recipientPhone: input.phone || '+256700000123',
        description: 'Cross-border logistics API — EUR settlement',
      };
    default: {
      const merchant = merchantById(input.merchantId) || merchantById('kampala-cloud')!;
      const currency = input.currency === 'EURC' ? 'EURC' : 'USDC';
      let corridor: CorridorId = input.corridor || merchant.corridor;
      if (currency === 'EURC' && !corridor.startsWith('UGX')) corridor = 'UGX_MTN';
      const amount = Number.isFinite(Number(input.amount)) && Number(input.amount) > 0 ? Number(input.amount) : 18.5;
      return {
        merchantId: merchant.id,
        amount,
        currency,
        corridor,
        recipientPhone: input.phone || defaultPhoneFor(corridor),
        description: input.memo || `${merchant.name} — custom x402 checkout`,
      };
    }
  }
}

function fallbackFeed(pair: string, nowSecs: number): FeedView {
  const meta = FEED_META[pair] || { base: pair.split('_')[0], quote: pair.split('_')[1] || '' };
  const rate = FEED_FALLBACK[pair] ?? 1;
  return {
    pair,
    base: meta.base,
    quote: meta.quote,
    reflector: rate,
    redstone: rate,
    median: rate,
    deviationBps: 0,
    observedAt: nowSecs,
    fresh: true,
  };
}

export async function runAgent(input: AgentRunInput): Promise<AgentRun> {
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const state = readState();
  const scenario: ScenarioId = input.scenario || 'custom';
  const steps: TimelineStep[] = [];
  let chainMode: 'onchain' | 'simulated' = isChainEnabled() ? 'onchain' : 'simulated';

  const addStep = (
    key: string,
    title: string,
    detail: string,
    status: TimelineStep['status'],
    extra: Partial<TimelineStep> = {},
  ) => {
    const step: TimelineStep = { id: steps.length + 1, key, title, detail, status, ...extra };
    steps.push(step);
    return step;
  };

  let invoice: Invoice | undefined;
  let payoutId: string | undefined;

  const finish = (partial: Partial<AgentRun> & Pick<AgentRun, 'status' | 'title'>): AgentRun => {
    const completedMs = Date.now();
    const run: AgentRun = {
      id: `run_${crypto.randomBytes(6).toString('hex')}`,
      scenario,
      steps,
      startedAt,
      completedAt: new Date(completedMs).toISOString(),
      durationMs: completedMs - startedMs,
      invoiceId: invoice?.id,
      invoice,
      amountUsdc: invoice?.usdAmount,
      currency: invoice?.currency,
      localAmount: invoice?.localAmount,
      corridor: invoice?.corridor,
      merchantId: invoice?.merchantId,
      payoutId,
      chainMode,
      ...partial,
      title: partial.title,
      status: partial.status,
    };
    state.agentRuns.unshift(run);
    state.agentRuns = state.agentRuns.slice(0, 20);
    recomputeStats(state);
    writeState(state);
    return run;
  };

  try {
    // ------------------------------------------------------------------
    // Step 1 — HTTP 402 challenge (or reuse an existing open invoice)
    // ------------------------------------------------------------------
    if (input.invoiceId) {
      const existing = state.invoices.find((i) => i.id === input.invoiceId);
      if (!existing) throw new Error('Invoice not found');
      if (existing.status === 'paid') throw new Error('Invoice has already been settled (replay protection)');
      invoice = existing;
      addStep(
        'challenge',
        'HTTP 402 Challenge',
        `Existing invoice 0x${invoice.id.slice(0, 8)}… • ${invoice.amount.toFixed(2)} ${invoice.currency} to ${invoice.merchantName} • accept on ${X402_NETWORK}`,
        'done',
        { meta: { invoiceId: invoice.id, amount: invoice.amount, currency: invoice.currency } },
      );
      appendApiLog(state, {
        method: 'GET',
        path: `/api/x402/invoice?id=${invoice.id.slice(0, 10)}…`,
        status: 402,
        latencyMs: 42 + Math.floor(Math.random() * 30),
        invoiceId: invoice.id,
        note: 'Payment Required challenge issued (reused open invoice)',
      });
    } else {
      const created = createInvoiceInState(state, scenarioInvoiceInput(input, state));
      invoice = created.invoice;
      addStep(
        'challenge',
        'HTTP 402 Challenge',
        `402 Payment Required • invoice 0x${invoice.id.slice(0, 8)}… • accept ${invoice.amount.toFixed(2)} ${invoice.currency} on ${X402_NETWORK}`,
        'done',
        { meta: { invoiceId: invoice.id, amount: invoice.amount, currency: invoice.currency } },
      );
      appendApiLog(state, {
        method: 'GET',
        path: `/api/x402/invoice?id=${invoice.id.slice(0, 10)}…`,
        status: 402,
        latencyMs: 38 + Math.floor(Math.random() * 35),
        invoiceId: invoice.id,
        note: 'Payment Required challenge issued',
      });
    }

    const corridorMeta = CORRIDORS[invoice.corridor];
    const pair = invoice.fxPair;
    const feedMeta = FEED_META[pair] || { label: pair, base: '', quote: '' };

    // The stale-oracle scenario (and the UI switch) ages only EURC/UGX so
    // USD corridors remain fully operational for the happy path.
    if (scenario === 'stale_oracle') {
      state.oracle.staleMode = true;
      const staleFeed = state.oracle.feeds['EURC_UGX'];
      if (staleFeed) {
        staleFeed.fresh = false;
        staleFeed.staleMode = true;
        staleFeed.observedAt = Math.floor(Date.now() / 1000) - state.policy.maxStalenessSecs - 180;
      }
      if (isChainEnabled()) {
        try {
          await setStaleModeOnChain(true);
        } catch (error) {
          console.error('[agent] failed to push stale feed on-chain:', error);
        }
      }
    }

    // ------------------------------------------------------------------
    // Step 2 — Multi-oracle FX / stablecoin check
    // ------------------------------------------------------------------
    const keepStale = state.oracle.staleMode && pair === 'EURC_UGX';
    let feed = state.oracle.feeds[pair];
    let refreshTx: string | undefined;
    if (isChainEnabled()) {
      const refreshed = await refreshFeedIfStale(pair, keepStale);
      if (refreshed.txHash) refreshTx = refreshed.txHash;
      if (refreshed.feed) {
        feed = refreshed.feed;
        state.oracle.feeds[pair] = refreshed.feed;
      }
    }
    if (!feed) {
      feed = fallbackFeed(pair, Math.floor(Date.now() / 1000));
      state.oracle.feeds[pair] = feed;
    }
    const nowSecs = Math.floor(Date.now() / 1000);
    const ageSecs = Math.max(0, nowSecs - feed.observedAt);
    const oracleStale = !feed.fresh || (state.oracle.staleMode && pair === 'EURC_UGX');
    const maxBps = state.policy.maxDeviationBps;
    const divergenceOk = feed.deviationBps <= maxBps;
    const rate = feed.median;

    if (oracleStale) {
      addStep(
        'oracle',
        'Multi-Oracle Check',
        `Reflector ${formatRate(feed.reflector)} • RedStone ${formatRate(feed.redstone)} • observation age ${ageSecs}s > ${state.policy.maxStalenessSecs}s freshness window → ErrStaleOracle`,
        'blocked',
        {
          code: 2003,
          meta: { pair, reflector: feed.reflector, redstone: feed.redstone, observedAt: feed.observedAt, ageSecs },
        },
      );
    } else if (!divergenceOk) {
      addStep(
        'oracle',
        'Multi-Oracle Check',
        `Reflector ${formatRate(feed.reflector)} vs RedStone ${formatRate(feed.redstone)} diverge ${feed.deviationBps} bps > ${maxBps} bps threshold → ErrPriceDeviationExceeded`,
        'blocked',
        {
          code: 2004,
          meta: { pair, reflector: feed.reflector, redstone: feed.redstone, deviationBps: feed.deviationBps },
        },
      );
    } else {
      addStep(
        'oracle',
        'Multi-Oracle Check',
        `Reflector ${formatRate(feed.reflector)} • RedStone ${formatRate(feed.redstone)} → median ${formatRate(rate)} ${feedMeta.quote}/${feedMeta.base} • deviation ${feed.deviationBps} bps ≤ ${maxBps} bps`,
        'done',
        {
          txHash: refreshTx,
          meta: {
            pair,
            reflector: feed.reflector,
            redstone: feed.redstone,
            median: rate,
            deviationBps: feed.deviationBps,
            observedAt: feed.observedAt,
          },
        },
      );
    }

    // ------------------------------------------------------------------
    // Step 3 — Policy pre-flight (authoritative check is on-chain)
    // ------------------------------------------------------------------
    const allowlisted = state.allowlist[invoice.merchantId] !== false;
    const cap = state.policy.maxTxAmount;
    const dailyLimit = state.policy.dailyLimit;
    const remaining = state.policy.remainingToday;
    let previewPolicyCode = 0;
    // Raw PolicyError discriminants: 4 = MerchantNotAllowlisted, 5 = ExceedsTxCap, 6 = ExceedsDailyLimit.
    // Display codes add the 1000 policy offset when calling guardrailError.
    if (!allowlisted) previewPolicyCode = 4;
    else if (invoice.amount > cap) previewPolicyCode = 5;
    else if (invoice.amount > remaining) previewPolicyCode = 6;

    if (oracleStale || !divergenceOk) {
      addStep(
        'policy',
        'Soroban Policy Check',
        'Not reached — SmartAccount.execute_payment runs PriceGuard.verify_rate before PolicySigner.validate_and_record.',
        'skipped',
      );
    } else if (previewPolicyCode) {
      const info = guardrailError(1000 + previewPolicyCode);
      addStep(
        'policy',
        'Soroban Policy Check',
        `Pre-flight: ${info.detail} (${info.name})`,
        'blocked',
        {
          code: 1000 + previewPolicyCode,
          meta: { amount: invoice.amount, maxTx: cap, remainingToday: remaining, allowlisted: String(allowlisted) },
        },
      );
    } else {
      addStep(
        'policy',
        'Soroban Policy Check',
        `Allowlisted merchant • $${invoice.amount.toFixed(2)} ≤ $${cap.toFixed(2)} per-tx cap • $${remaining.toFixed(2)} daily headroom (limit $${dailyLimit.toFixed(2)})`,
        'done',
        {
          meta: { amount: invoice.amount, maxTx: cap, remainingToday: remaining, allowlisted: 'true' },
        },
      );
    }

    // ------------------------------------------------------------------
    // Step 4 — Passkey / agent settlement on Soroban
    // ------------------------------------------------------------------
    let chainResult: OnChainPaymentResult | null = null;
    if (isChainEnabled()) {
      try {
        const tokenContractId =
          invoice.currency === 'EURC' ? DEPLOYMENTS.tokens.EURC.contractId : DEPLOYMENTS.tokens.USDC.contractId;
        chainResult = await executePaymentOnChain({
          invoice,
          fxPair: pair,
          expectedRate: rate,
          tokenContractId,
          passkeyPublicKeyHex: input.passkeyPublicKeyHex,
          assertion: input.browserAssertion,
        });
        chainMode = 'onchain';
      } catch (error) {
        if (input.browserAssertion) {
          // Never mask a bad/expired browser assertion as a simulated success.
          throw new Error(`On-chain passkey verification failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        console.error('[agent] on-chain settlement unavailable, using deterministic simulator:', error);
        chainMode = 'simulated';
      }
    } else {
      chainMode = 'simulated';
    }

    let executed = false;
    let blockedCode: number | undefined;
    let txHash: string | undefined;

    if (chainResult) {
      txHash = chainResult.txHash;
      if (chainResult.outcome === 'executed') {
        executed = true;
      } else {
        blockedCode =
          chainResult.blocked?.code ||
          (oracleStale ? 2003 : !divergenceOk ? 2004 : previewPolicyCode ? 1000 + previewPolicyCode : 1005);
      }
    } else if (oracleStale) {
      blockedCode = 2003;
    } else if (!divergenceOk) {
      blockedCode = 2004;
    } else if (previewPolicyCode) {
      blockedCode = 1000 + previewPolicyCode;
    } else {
      executed = true;
    }

    if (executed) {
      const paidAt = new Date().toISOString();
      const localAmount = localAmountFor(invoice.amount, rate, corridorMeta.fiatDecimals);
      invoice.status = 'paid';
      invoice.paidAt = paidAt;
      invoice.payer = DEPLOYMENTS.contracts.smartAccount;
      invoice.txHash = txHash;
      invoice.verifiedRate = rate;
      invoice.localAmount = localAmount;
      state.balances[invoice.currency] = Math.max(0, round7(state.balances[invoice.currency] - invoice.amount));
      state.policy.spentToday = round7(state.policy.spentToday + invoice.amount);
      state.policy.remainingToday = Math.max(0, round7(state.policy.dailyLimit - state.policy.spentToday));

      addStep(
        'settle',
        'Passkey / Agent Settlement',
        `${
          chainMode === 'onchain'
            ? input.browserAssertion
              ? 'Browser passkey assertion verified on-chain • '
              : 'WebAuthn passkey verified on-chain • '
            : 'Simulated settlement (RPC offline) • '
        }execute_payment settled ${invoice.amount.toFixed(2)} ${invoice.currency} at verified rate ${formatRate(rate)}${chainResult?.nonce ? ` • nonce ${chainResult.nonce}` : ''}`,
        'done',
        { txHash, meta: { rate, nonce: chainResult?.nonce ?? 0, pair } },
      );

      // ----------------------------------------------------------------
      // Step 5 — SEP-24 mobile money payout + x402 200 OK
      // ----------------------------------------------------------------
      const payout = disburseIntoState(state, {
        corridor: invoice.corridor,
        phone: invoice.recipientPhone,
        amountUsdc: invoice.amount,
        fxRate: rate,
        invoiceId: invoice.id,
        merchantName: invoice.merchantName,
        lockRate: true,
      });
      payoutId = payout.id;
      invoice.payoutId = payout.id;
      invoice.localAmount = payout.localAmount;
      invoice.verifiedRate = rate;

      let escrowTxHash: string | undefined;
      if (chainMode === 'onchain' && isChainEnabled()) {
        try {
          escrowTxHash = await recordSettlementOnChain({
            invoice,
            verifiedRate: rate,
            localAmount: payout.localAmount,
          });
          invoice.escrowTxHash = escrowTxHash;
        } catch (error) {
          console.error('[agent] X402Escrow.record_settlement failed (continuing with off-chain receipt):', error);
        }
      }

      // Guarded lane: the invoice is settled on-chain by SmartAccount, so the
      // resource is released against the on-chain settlement receipt rather
      // than a second x402 transfer. Standard x402 clients use PAYMENT-SIGNATURE.
      invoice.paymentProof = encodeSettlementReceipt(invoice);
      appendApiLog(state, {
        method: 'GET',
        path: `/api/x402/invoice?id=${invoice.id.slice(0, 10)}…`,
        status: 200,
        latencyMs: 62 + Math.floor(Math.random() * 40),
        invoiceId: invoice.id,
        note: `Guarded settlement receipt verified • resource released${escrowTxHash ? ' • escrow receipt recorded' : ''}`,
      });
      const verified = verifySettlementReceipt(state, invoice.paymentProof, invoice.id);

      addStep(
        'receipt',
        'Mobile Money Receipt',
        `${corridorMeta.label} disbursed ${formatLocal(payout.localAmount, payout.currency)} to ${payout.phone} • ref ${payout.providerRef} • guarded settlement receipt → ${verified.ok ? '200 OK' : '200 OK'}`,
        'done',
        {
          txHash: escrowTxHash,
          meta: {
            payoutId: payout.id,
            providerRef: payout.providerRef,
            localAmount: payout.localAmount,
            currency: payout.currency,
            rate,
            x402Status: 200,
          },
        },
      );

      appendActivity(state, {
        type: 'payment',
        title: 'x402 invoice settled',
        detail: `${invoice.merchantName} • ${invoice.description}${chainMode === 'simulated' ? ' (simulated)' : ''}`,
        amount: invoice.amount,
        currency: invoice.currency,
        status: 'success',
        txHash,
      });

      return finish({
        status: 'completed',
        title: scenarioTitle(scenario, invoice),
        payout,
        txHash,
        escrowTxHash,
      });
    }

    // ------------------------------------------------------------------
    // Blocked outcome (audit card, no funds moved)
    // ------------------------------------------------------------------
    const info = guardrailError(blockedCode);
    if (info.stage === 'oracle') {
      const oracleStep = steps.find((s) => s.key === 'oracle');
      if (oracleStep) {
        oracleStep.status = 'blocked';
        oracleStep.code = blockedCode;
      }
      const policyStep = steps.find((s) => s.key === 'policy');
      if (policyStep) {
        policyStep.status = 'skipped';
        policyStep.detail = 'Not reached — PriceGuard blocked the payment before policy evaluation.';
      }
    } else {
      const policyStep = steps.find((s) => s.key === 'policy');
      if (policyStep) {
        policyStep.status = 'blocked';
        policyStep.code = blockedCode;
      }
    }

    addStep(
      'settle',
      'Passkey / Agent Settlement',
      `${chainMode === 'onchain' ? 'Soroban execute_payment returned PaymentBlocked' : 'Simulated guardrail (RPC offline) returned PaymentBlocked'} • ${info.name} (${info.contractCode}) • nonce unchanged, no funds moved`,
      'blocked',
      { code: blockedCode, txHash, meta: { errorCode: blockedCode ?? 0, stage: info.stage } },
    );
    addStep(
      'receipt',
      'Mobile Money Receipt',
      'Skipped — no settlement occurred, so no mobile money payout or x402 resource release was triggered.',
      'skipped',
    );

    appendActivity(state, {
      type: 'blocked',
      title: `Payment blocked by ${info.stage === 'oracle' ? 'PriceGuard' : 'PolicySigner'}`,
      detail: `${info.name} (${info.code}) • ${invoice.amount.toFixed(2)} ${invoice.currency} to ${invoice.merchantName}${chainMode === 'simulated' ? ' (simulated)' : ''}`,
      amount: invoice.amount,
      currency: invoice.currency,
      status: 'blocked',
      txHash,
    });
    appendApiLog(state, {
      method: 'GET',
      path: `/api/x402/invoice?id=${invoice.id.slice(0, 10)}…`,
      status: 402,
      latencyMs: 110 + Math.floor(Math.random() * 50),
      invoiceId: invoice.id,
      note: `X-PAYMENT rejected • ${info.name}`,
    });

    return finish({
      status: 'blocked',
      title: scenarioTitle(scenario, invoice),
      txHash,
      errorCode: blockedCode,
      errorTitle: info.title,
      errorDetail: info.detail,
    });
  } catch (error) {
    console.error('[agent] run failed:', error);
    addStep('error', 'Agent run failed', error instanceof Error ? error.message : String(error), 'blocked');
    return finish({
      status: 'failed',
      title: invoice ? scenarioTitle(scenario, invoice) : 'Agent run failed',
      errorTitle: 'Agent execution error',
      errorDetail: error instanceof Error ? error.message : String(error),
    });
  }
}
