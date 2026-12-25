export type TokenSymbol = 'USDC' | 'EURC' | 'USDT0' | 'XLM';
export type FiatCode = 'USD' | 'UGX' | 'KES' | 'TZS';
export type CorridorId = 'UGX_MTN' | 'UGX_AIRTEL' | 'KES_MPESA' | 'TZS_TIGO';
export type ScenarioId = 'happy' | 'policy_block' | 'stale_oracle' | 'custom';
export type RunStatus = 'completed' | 'blocked' | 'failed';
export type StepStatus = 'pending' | 'active' | 'done' | 'blocked' | 'skipped';

export interface Merchant {
  id: string;
  name: string;
  address: string;
  category: string;
  corridor: CorridorId;
  allowlisted: boolean;
}

export interface FeedView {
  pair: string;
  base: string;
  quote: string;
  reflector: number;
  redstone: number;
  median: number;
  deviationBps: number;
  observedAt: number;
  fresh: boolean;
  staleMode?: boolean;
}

export interface PolicyView {
  maxTxAmount: number;
  dailyLimit: number;
  spentToday: number;
  remainingToday: number;
  maxDeviationBps: number;
  maxStalenessSecs: number;
  lastResetTs: number;
}

export interface Balances {
  USDC: number;
  EURC: number;
  USDT0: number;
  XLM: number;
}

export interface PasskeyRecord {
  id: string;
  publicKeyHex: string;
  label: string;
  kind: 'demo' | 'browser';
  credentialId?: string;
  transports?: string[];
  addedAt: string;
  onchain: boolean;
}

export interface Invoice {
  id: string;
  merchantId: string;
  merchantName: string;
  merchantAddress: string;
  amount: number;
  currency: 'USDC' | 'EURC';
  usdAmount: number;
  description: string;
  resource: string;
  corridor: CorridorId;
  recipientPhone: string;
  status: 'open' | 'paid' | 'blocked' | 'expired';
  createdAt: string;
  paidAt?: string;
  payer?: string;
  txHash?: string;
  escrowTxHash?: string;
  payoutId?: string;
  fxPair: string;
  verifiedRate?: number;
  localAmount?: number;
  paymentProof?: string;
  /** True for seeded demo history rows (not on-chain transactions). */
  demo?: boolean;
}

export interface Payout {
  id: string;
  corridor: CorridorId;
  provider: string;
  country: string;
  currency: string;
  phone: string;
  amountUsdc: number;
  usdAmount: number;
  fxRate: number;
  localAmount: number;
  feeLocal: number;
  status: 'completed' | 'pending' | 'failed';
  invoiceId?: string;
  merchantName?: string;
  createdAt: string;
  completedAt?: string;
  providerRef: string;
  webhookEvents: { status: string; at: string }[];
  demo?: boolean;
}

export interface ActivityItem {
  id: string;
  type: 'payment' | 'blocked' | 'bridge' | 'payout' | 'passkey' | 'policy' | 'oracle' | 'invoice';
  title: string;
  detail: string;
  amount?: number;
  currency?: string;
  status: 'success' | 'blocked' | 'info' | 'warning';
  txHash?: string;
  createdAt: string;
  demo?: boolean;
}

export interface ApiLog {
  id: string;
  method: string;
  path: string;
  status: number;
  latencyMs: number;
  invoiceId?: string;
  note: string;
  createdAt: string;
}

export interface TimelineStep {
  id: number;
  key: string;
  title: string;
  detail: string;
  status: StepStatus;
  code?: number;
  txHash?: string;
  meta?: Record<string, string | number>;
}

export interface AgentRun {
  id: string;
  scenario: ScenarioId;
  title: string;
  status: RunStatus;
  steps: TimelineStep[];
  startedAt: string;
  completedAt: string;
  durationMs: number;
  invoiceId?: string;
  invoice?: Invoice;
  amountUsdc?: number;
  currency?: string;
  localAmount?: number;
  corridor?: CorridorId;
  payoutId?: string;
  payout?: Payout;
  txHash?: string;
  escrowTxHash?: string;
  errorCode?: number;
  errorTitle?: string;
  errorDetail?: string;
  chainMode: 'onchain' | 'simulated';
  merchantId?: string;
}

export interface ChainStatus {
  configured: boolean;
  healthy: boolean;
  mode: 'onchain' | 'simulated';
  latestLedger?: number;
  nonce?: number;
  passkeyCount?: number;
  escrowTotal?: number;
  lastSyncedAt?: string;
  error?: string;
}

export interface OrbitalStats {
  volume24hUsd: number;
  settledCount: number;
  blockedCount: number;
  apiCalls: number;
  avgSettlementMs: number;
}

export interface OrbitalState {
  version: number;
  policy: PolicyView;
  allowlist: Record<string, boolean>;
  oracle: {
    staleMode: boolean;
    feeds: Record<string, FeedView>;
    /** Where each pair's dual-source quote came from (set by refresh). */
    sources?: Record<string, { reflector: string; reference: string; live: boolean }>;
    lastRefreshAt?: string;
  };
  balances: Balances;
  invoices: Invoice[];
  payouts: Payout[];
  activity: ActivityItem[];
  apiLogs: ApiLog[];
  passkeys: PasskeyRecord[];
  agentRuns: AgentRun[];
  chain: ChainStatus;
  stats: OrbitalStats;
}

export interface OrbitalStatus extends OrbitalState {}

export interface AgentRunInput {
  scenario: ScenarioId;
  merchantId?: string;
  amount?: number;
  currency?: 'USDC' | 'EURC';
  corridor?: CorridorId;
  phone?: string;
  memo?: string;
  invoiceId?: string;
  /** Browser-passkey signing flow: public key + WebAuthn assertion supplied by the client. */
  passkeyPublicKeyHex?: string;
  browserAssertion?: { authenticator_data: string; client_data_json: string; signature: string };
}

/** x402 v2 exact-scheme payment requirement on Stellar. */
export interface X402Requirement {
  scheme: 'exact';
  network: string;
  asset: string;
  amount: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: {
    areFeesSponsored?: boolean;
    [key: string]: unknown;
  };
}

export interface X402Challenge {
  x402Version: 2;
  error?: string;
  resource?: { url: string; description?: string; mimeType?: string };
  accepts: X402Requirement[];
  invoice?: Invoice;
}
