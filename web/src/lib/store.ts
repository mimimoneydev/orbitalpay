import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DEPLOYMENTS, MERCHANTS } from './deployments';
import { CORRIDORS, FEED_META, FEED_ORDER, FEED_FALLBACK, feedRate } from './format';
import type {
  ActivityItem,
  ApiLog,
  FeedView,
  Invoice,
  OrbitalState,
  PasskeyRecord,
  Payout,
} from './types';

export const STATE_VERSION = 1;

const STATE_DIR = process.env.ORBITALPAY_STATE_DIR || path.join(process.cwd(), '.data');
const STATE_FILE = process.env.ORBITALPAY_STATE_PATH || path.join(STATE_DIR, 'orbitalpay-state.json');

function seedId(label: string): string {
  return crypto.createHash('sha256').update(label).digest('hex');
}

function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

function buildFeeds(nowSecs: number, staleMode = false): Record<string, FeedView> {
  const feeds: Record<string, FeedView> = {};
  for (const pair of FEED_ORDER) {
    const meta = FEED_META[pair];
    const raw = DEPLOYMENTS.feeds[pair];
    const reflector = raw ? Number(raw.reflector) / 1e7 : FEED_FALLBACK[pair];
    const redstone = raw ? Number(raw.redstone) / 1e7 : FEED_FALLBACK[pair];
    const median = (reflector + redstone) / 2;
    const low = Math.min(reflector, redstone);
    const deviationBps = low > 0 ? Math.round((Math.abs(reflector - redstone) / low) * 10_000) : 0;
    const stale = staleMode && pair === 'EURC_UGX';
    feeds[pair] = {
      pair,
      base: meta.base,
      quote: meta.quote,
      reflector,
      redstone,
      median,
      deviationBps,
      observedAt: stale ? nowSecs - DEPLOYMENTS.policy.maxStalenessSecs - 180 : nowSecs,
      fresh: !stale,
      staleMode: stale,
    };
  }
  return feeds;
}

function seedHistory(): { invoices: Invoice[]; payouts: Payout[]; activity: ActivityItem[]; apiLogs: ApiLog[] } {
  const feeds = buildFeeds(Math.floor(Date.now() / 1000));
  const seeds: {
    key: string;
    merchantId: string;
    amount: number;
    currency: 'USDC' | 'EURC';
    corridor: keyof typeof CORRIDORS;
    phone: string;
    description: string;
    minutesAgo: number;
  }[] = [
    { key: 'seed-inv-1001', merchantId: 'kampala-cloud', amount: 24, currency: 'USDC', corridor: 'UGX_MTN', phone: '+256770000123', description: 'Dedicated GPU node — weekly invoice #4798', minutesAgo: 612 },
    { key: 'seed-inv-1002', merchantId: 'nairobi-logistics', amount: 42.5, currency: 'USDC', corridor: 'KES_MPESA', phone: '+254712345678', description: 'Customs clearance API — 850 shipments', minutesAgo: 448 },
    { key: 'seed-inv-1003', merchantId: 'kampala-cloud', amount: 12, currency: 'USDC', corridor: 'TZS_TIGO', phone: '+255700000123', description: 'Object storage & egress — May', minutesAgo: 291 },
    { key: 'seed-inv-1004', merchantId: 'kampala-cloud', amount: 18.5, currency: 'USDC', corridor: 'UGX_AIRTEL', phone: '+256700000456', description: 'Inference API burst — 2.4M tokens', minutesAgo: 174 },
  ];

  const invoices: Invoice[] = [];
  const payouts: Payout[] = [];
  const activity: ActivityItem[] = [];
  const apiLogs: ApiLog[] = [];

  seeds.forEach((s, idx) => {
    const merchant = MERCHANTS.find((m) => m.id === s.merchantId)!;
    const corridor = CORRIDORS[s.corridor];
    const pair = corridor.pairByCurrency[s.currency];
    const rate = feedRate(feeds, pair);
    const usd = s.currency === 'EURC' ? s.amount * feedRate(feeds, 'EURC_USD') : s.amount;
    const localAmount = Math.round(s.amount * rate * (corridor.fiatDecimals ? 100 : 1)) / (corridor.fiatDecimals ? 100 : 1);
    const id = seedId(s.key);
    const created = ago(s.minutesAgo + 1);
    const paid = ago(s.minutesAgo);
    const payoutId = `sep24_${seedId(s.key + ':payout').slice(0, 12)}`;

    const invoice: Invoice = {
      id,
      merchantId: merchant.id,
      merchantName: merchant.name,
      merchantAddress: merchant.address,
      amount: s.amount,
      currency: s.currency,
      usdAmount: Number(usd.toFixed(2)),
      description: s.description,
      resource: `/api/x402/invoice?id=${id}`,
      corridor: s.corridor,
      recipientPhone: s.phone,
      status: 'paid',
      createdAt: created,
      paidAt: paid,
      payer: DEPLOYMENTS.contracts.smartAccount,
      payoutId,
      fxPair: pair,
      verifiedRate: rate,
      localAmount,
      demo: true,
    };
    invoices.push(invoice);

    const payout: Payout = {
      id: payoutId,
      corridor: s.corridor,
      provider: corridor.provider,
      country: corridor.country,
      currency: corridor.currency,
      phone: s.phone,
      amountUsdc: s.amount,
      usdAmount: Number(usd.toFixed(2)),
      fxRate: rate,
      localAmount,
      feeLocal: 0,
      status: 'completed',
      invoiceId: id,
      merchantName: merchant.name,
      createdAt: paid,
      completedAt: new Date(new Date(paid).getTime() + 8_000).toISOString(),
      providerRef: `${corridor.badge.toUpperCase().replace(/[^A-Z]/g, '')}-${seedId(s.key + ':ref').slice(0, 10).toUpperCase()}`,
      webhookEvents: [
        { status: 'pending', at: paid },
        { status: 'completed', at: new Date(new Date(paid).getTime() + 8_000).toISOString() },
      ],
      demo: true,
    };
    payouts.push(payout);

    activity.push({
      id: seedId(s.key + ':act1'),
      type: 'payment',
      title: 'x402 invoice settled',
      detail: `${merchant.name} • ${s.description}`,
      amount: s.amount,
      currency: s.currency,
      status: 'success',
      createdAt: paid,
      demo: true,
    });
    activity.push({
      id: seedId(s.key + ':act2'),
      type: 'payout',
      title: `${corridor.label} disbursement completed`,
      detail: `${corridor.country} • ${corridor.currency} ${localAmount.toLocaleString('en-US')} → ${s.phone.slice(0, 6)}•••${s.phone.slice(-3)}`,
      amount: localAmount,
      currency: corridor.currency,
      status: 'success',
      createdAt: payout.completedAt || paid,
      demo: true,
    });

    apiLogs.push({
      id: seedId(s.key + ':log1'),
      method: 'GET',
      path: `/api/x402/invoice?id=${id.slice(0, 10)}…`,
      status: 402,
      latencyMs: 38 + idx * 7,
      invoiceId: id,
      note: 'Payment Required challenge issued',
      createdAt: created,
    });
    apiLogs.push({
      id: seedId(s.key + ':log2'),
      method: 'GET',
      path: `/api/x402/invoice?id=${id.slice(0, 10)}…`,
      status: 200,
      latencyMs: 64 + idx * 11,
      invoiceId: id,
      note: 'X-PAYMENT proof verified • resource released',
      createdAt: paid,
    });
  });

  // A historical blocked attempt so the audit trail looks lived-in.
  activity.push({
    id: seedId('seed-blocked'),
    type: 'blocked',
    title: 'Payment blocked by PolicySigner',
    detail: 'ExceedsTxCap (1005) • agent attempted $85.00 against a $50.00 cap',
    amount: 85,
    currency: 'USDC',
    status: 'blocked',
    createdAt: ago(96),
  });

  activity.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  apiLogs.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));

  return { invoices, payouts, activity, apiLogs };
}

export function createInitialState(): OrbitalState {
  const nowSecs = Math.floor(Date.now() / 1000);
  const history = seedHistory();
  const passkey: PasskeyRecord = {
    id: DEPLOYMENTS.passkey.demo.credentialId,
    publicKeyHex: DEPLOYMENTS.passkey.demo.publicKeyHex,
    label: DEPLOYMENTS.passkey.demo.label,
    kind: 'demo',
    addedAt: DEPLOYMENTS.deployedAt,
    onchain: true,
  };

  return {
    version: STATE_VERSION,
    policy: {
      maxTxAmount: Number(DEPLOYMENTS.policy.maxTxAmount),
      dailyLimit: Number(DEPLOYMENTS.policy.dailyLimit),
      spentToday: 0,
      remainingToday: Number(DEPLOYMENTS.policy.dailyLimit),
      maxDeviationBps: DEPLOYMENTS.policy.maxDeviationBps,
      maxStalenessSecs: DEPLOYMENTS.policy.maxStalenessSecs,
      lastResetTs: nowSecs,
    },
    allowlist: Object.fromEntries(MERCHANTS.map((m) => [m.id, m.allowlisted])),
    oracle: {
      staleMode: false,
      feeds: buildFeeds(nowSecs),
    },
    balances: {
      USDC: 5000,
      EURC: 1000,
      USDT0: 250,
      XLM: 1250,
    },
    invoices: history.invoices,
    payouts: history.payouts,
    activity: history.activity,
    apiLogs: history.apiLogs,
    passkeys: [passkey],
    agentRuns: [],
    chain: {
      configured: true,
      healthy: false,
      mode: 'onchain',
      lastSyncedAt: undefined,
    },
    stats: {
      volume24hUsd: 0,
      settledCount: history.invoices.length,
      blockedCount: 1,
      apiCalls: history.apiLogs.length,
      avgSettlementMs: 4200,
    },
  };
}

function normalize(state: Partial<OrbitalState>): OrbitalState {
  const initial = createInitialState();
  const merged: OrbitalState = {
    ...initial,
    ...state,
    policy: { ...initial.policy, ...(state.policy || {}) },
    allowlist: { ...initial.allowlist, ...(state.allowlist || {}) },
    oracle: { ...initial.oracle, ...(state.oracle || {}) },
    balances: { ...initial.balances, ...(state.balances || {}) },
    chain: { ...initial.chain, ...(state.chain || {}) },
    stats: { ...initial.stats, ...(state.stats || {}) },
    invoices: state.invoices || initial.invoices,
    payouts: state.payouts || initial.payouts,
    activity: state.activity || initial.activity,
    apiLogs: state.apiLogs || initial.apiLogs,
    passkeys: state.passkeys?.length ? state.passkeys : initial.passkeys,
    agentRuns: state.agentRuns || [],
  };
  if (!merged.oracle.feeds || Object.keys(merged.oracle.feeds).length === 0) {
    merged.oracle.feeds = initial.oracle.feeds;
  }
  return merged;
}

export function readState(): OrbitalState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as Partial<OrbitalState>;
      if (raw.version === STATE_VERSION) {
        return normalize(raw);
      }
    }
  } catch (error) {
    console.error('[store] failed to read state, recreating:', error);
  }
  const initial = createInitialState();
  writeState(initial);
  return initial;
}

export function writeState(state: OrbitalState): void {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, STATE_FILE);
  } catch (error) {
    console.error('[store] failed to persist state:', error);
  }
}

export function updateState<T>(mutator: (state: OrbitalState) => T): T {
  const state = readState();
  const result = mutator(state);
  writeState(state);
  return result;
}

export function appendActivity(state: OrbitalState, item: Omit<ActivityItem, 'id' | 'createdAt'> & { id?: string; createdAt?: string }): ActivityItem {
  const entry: ActivityItem = {
    id: item.id || crypto.randomUUID(),
    createdAt: item.createdAt || new Date().toISOString(),
    type: item.type,
    title: item.title,
    detail: item.detail,
    amount: item.amount,
    currency: item.currency,
    status: item.status,
    txHash: item.txHash,
  };
  state.activity.unshift(entry);
  state.activity = state.activity.slice(0, 80);
  return entry;
}

export function appendApiLog(state: OrbitalState, log: Omit<ApiLog, 'id' | 'createdAt'> & { id?: string; createdAt?: string }): ApiLog {
  const entry: ApiLog = {
    id: log.id || crypto.randomUUID(),
    createdAt: log.createdAt || new Date().toISOString(),
    method: log.method,
    path: log.path,
    status: log.status,
    latencyMs: log.latencyMs,
    invoiceId: log.invoiceId,
    note: log.note,
  };
  state.apiLogs.unshift(entry);
  state.apiLogs = state.apiLogs.slice(0, 80);
  state.stats.apiCalls += 1;
  return entry;
}

export function recomputeStats(state: OrbitalState): void {
  const dayAgo = Date.now() - 24 * 3600_000;
  const recentPaid = state.invoices.filter((i) => i.status === 'paid' && i.paidAt && +new Date(i.paidAt) >= dayAgo);
  state.stats.volume24hUsd = Number(recentPaid.reduce((sum, i) => sum + i.usdAmount, 0).toFixed(2));
  state.stats.settledCount = state.invoices.filter((i) => i.status === 'paid').length;
  state.stats.blockedCount = state.activity.filter((a) => a.type === 'blocked').length;
  state.stats.apiCalls = Math.max(state.stats.apiCalls, state.apiLogs.length);
}
