import crypto from 'node:crypto';
import { CORRIDORS, CORRIDOR_LIST, feedRate, localAmountFor } from './format';
import { appendActivity, appendApiLog, updateState } from './store';
import { isValidPhone, normalizePhone } from './x402';
import type { CorridorId, OrbitalState, Payout } from './types';

export interface DisburseInput {
  corridor: CorridorId;
  phone: string;
  amountUsdc: number;
  fxRate?: number;
  invoiceId?: string;
  merchantName?: string;
  /** When true, use fxRate as supplied without re-reading oracle feeds. */
  lockRate?: boolean;
  /** Standalone treasury sends debit the simulated USDC balance. */
  debitTreasury?: boolean;
}

/**
 * Pure payout mutation used by both the standalone anchor endpoint and the
 * autonomous agent (so both share a single state transaction).
 */
export function disburseIntoState(state: OrbitalState, input: DisburseInput): Payout {
  const meta = CORRIDORS[input.corridor];
  if (!meta) throw new Error(`Unsupported corridor: ${input.corridor}`);
  const amount = Number(input.amountUsdc);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Payout amount must be positive');
  if (amount > 100_000) throw new Error('Payout amount exceeds the demo limit');
  const phone = normalizePhone(input.phone);
  if (!isValidPhone(phone)) throw new Error('Enter a valid mobile money number in E.164 format (e.g. +256770000123)');

  const pair = meta.pairByCurrency.USDC;
  const fxRate = input.fxRate && input.fxRate > 0 ? input.fxRate : feedRate(state.oracle.feeds, pair);
  const localAmount = localAmountFor(amount, fxRate, meta.fiatDecimals);
  const now = new Date();
  const completed = new Date(now.getTime() + 800 + Math.floor(Math.random() * 1800));
  const refPrefix = meta.badge.toUpperCase().replace(/[^A-Z]/g, '');
  const providerRef = `${refPrefix}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const payout: Payout = {
    id: `sep24_${crypto.randomBytes(8).toString('hex')}`,
    corridor: input.corridor,
    provider: meta.provider,
    country: meta.country,
    currency: meta.currency,
    phone,
    amountUsdc: amount,
    usdAmount: Number(amount.toFixed(2)),
    fxRate,
    localAmount,
    feeLocal: 0,
    status: 'completed',
    invoiceId: input.invoiceId,
    merchantName: input.merchantName,
    createdAt: now.toISOString(),
    completedAt: completed.toISOString(),
    providerRef,
    webhookEvents: [
      { status: 'pending', at: now.toISOString() },
      { status: 'completed', at: completed.toISOString() },
    ],
  };

  if (input.debitTreasury) {
    state.balances.USDC = Math.max(0, Math.round((state.balances.USDC - amount) * 1e7) / 1e7);
  }

  state.payouts.unshift(payout);
  state.payouts = state.payouts.slice(0, 60);

  appendActivity(state, {
    type: 'payout',
    title: `${meta.label} disbursement completed`,
    detail: `${meta.country} • ${meta.currency} ${localAmount.toLocaleString('en-US')} → ${phone.slice(0, 6)}•••${phone.slice(-3)} • ref ${providerRef}`,
    amount: localAmount,
    currency: meta.currency,
    status: 'success',
  });
  appendApiLog(state, {
    method: 'POST',
    path: '/api/anchor/disburse',
    status: 201,
    latencyMs: 420 + Math.floor(Math.random() * 260),
    invoiceId: input.invoiceId,
    note: `SEP-24 withdrawal completed via ${meta.provider}`,
  });

  return payout;
}

export function disburseAnchor(input: DisburseInput): Payout {
  return updateState((state) => disburseIntoState(state, input));
}

export function sepAnchorInfo() {
  const base = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  return {
    protocol: 'SEP-24 / SEP-31 (simulated sandbox)',
    transferServer: `${base}/api/anchor`,
    transferServerSep24: `${base}/api/anchor`,
    webAuthEndpoint: `${base}/api/passkey/register`,
    receiveServer: `${base}/api/anchor/disburse`,
    signingKey: 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H',
    networkPassphrase: 'Test SDF Network ; September 2015',
    authenticationRequired: false,
    withdraw: Object.fromEntries(
      CORRIDOR_LIST.map((c) => [
        c.currency,
        {
          enabled: true,
          min_amount: 1,
          max_amount: 5000,
          fee_fixed: 0,
          fee_percent: 0,
          types: { bank_account: false, cash: false, mobile: true },
          provider: c.provider,
          country: c.country,
          corridor: c.id,
        },
      ]),
    ),
    receive: Object.fromEntries(
      CORRIDOR_LIST.map((c) => [
        c.id,
        {
          enabled: true,
          min_amount: 1,
          max_amount: 5000,
          fee_fixed: 0,
          fee_percent: 0,
          provider: c.provider,
          currency: c.currency,
          fields: {
            transaction: { description: 'Stellar transaction hash of the USDC/EURC payment', optional: false },
            destination: { description: 'Mobile money phone number (E.164)', optional: false },
          },
        },
      ]),
    ),
    corridors: CORRIDOR_LIST.map((c) => ({
      id: c.id,
      country: c.country,
      currency: c.currency,
      provider: c.provider,
      phonePrefix: c.phonePrefix,
      settlement: c.settlement,
    })),
  };
}
