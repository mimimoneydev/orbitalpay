import type { CorridorId, FeedView, FiatCode, ScenarioId, TokenSymbol } from './types';

export const TOKEN_DECIMALS = 7;
export const TOKEN_SCALE = 10 ** TOKEN_DECIMALS;

export interface CorridorMeta {
  id: CorridorId;
  label: string;
  provider: string;
  country: string;
  countryCode: string;
  currency: 'UGX' | 'KES' | 'TZS';
  fiatDecimals: number;
  pair: string;
  pairByCurrency: Record<'USDC' | 'EURC', string>;
  phonePrefix: string;
  phonePlaceholder: string;
  settlement: string;
  color: string;
  badge: string;
}

export const CORRIDORS: Record<CorridorId, CorridorMeta> = {
  UGX_MTN: {
    id: 'UGX_MTN',
    label: 'MTN MoMo',
    provider: 'MTN Mobile Money',
    country: 'Uganda',
    countryCode: 'UG',
    currency: 'UGX',
    fiatDecimals: 0,
    pair: 'USD_UGX',
    pairByCurrency: { USDC: 'USD_UGX', EURC: 'EURC_UGX' },
    phonePrefix: '+256',
    phonePlaceholder: '+256 77 000 0123',
    settlement: 'Instant • < 10s',
    color: '#F59E0B',
    badge: 'MoMo',
  },
  UGX_AIRTEL: {
    id: 'UGX_AIRTEL',
    label: 'Airtel Money',
    provider: 'Airtel Money',
    country: 'Uganda',
    countryCode: 'UG',
    currency: 'UGX',
    fiatDecimals: 0,
    pair: 'USD_UGX',
    pairByCurrency: { USDC: 'USD_UGX', EURC: 'EURC_UGX' },
    phonePrefix: '+256',
    phonePlaceholder: '+256 70 000 0123',
    settlement: 'Instant • < 15s',
    color: '#EF4444',
    badge: 'Airtel',
  },
  KES_MPESA: {
    id: 'KES_MPESA',
    label: 'M-Pesa',
    provider: 'Safaricom M-Pesa',
    country: 'Kenya',
    countryCode: 'KE',
    currency: 'KES',
    fiatDecimals: 2,
    pair: 'USD_KES',
    pairByCurrency: { USDC: 'USD_KES', EURC: 'EURC_USD' },
    phonePrefix: '+254',
    phonePlaceholder: '+254 712 345 678',
    settlement: 'Instant • < 10s',
    color: '#10B981',
    badge: 'M-Pesa',
  },
  TZS_TIGO: {
    id: 'TZS_TIGO',
    label: 'Tigo Pesa',
    provider: 'Mixx by Yas (Tigo Pesa)',
    country: 'Tanzania',
    countryCode: 'TZ',
    currency: 'TZS',
    fiatDecimals: 2,
    pair: 'USD_TZS',
    pairByCurrency: { USDC: 'USD_TZS', EURC: 'EURC_USD' },
    phonePrefix: '+255',
    phonePlaceholder: '+255 700 000 123',
    settlement: 'Instant • < 20s',
    color: '#3B82F6',
    badge: 'Tigo',
  },
};

export const CORRIDOR_LIST = Object.values(CORRIDORS);

export const FIAT_META: Record<FiatCode, { label: string; symbol: string; decimals: number; pair: string }> = {
  USD: { label: 'US Dollar', symbol: '$', decimals: 2, pair: 'USDC_USD' },
  UGX: { label: 'Ugandan Shilling', symbol: 'USh', decimals: 0, pair: 'USD_UGX' },
  KES: { label: 'Kenyan Shilling', symbol: 'KSh', decimals: 2, pair: 'USD_KES' },
  TZS: { label: 'Tanzanian Shilling', symbol: 'TSh', decimals: 2, pair: 'USD_TZS' },
};

export const FEED_META: Record<string, { label: string; base: string; quote: string }> = {
  USDC_USD: { label: 'USDC / USD', base: 'USDC', quote: 'USD' },
  EURC_USD: { label: 'EURC / USD', base: 'EURC', quote: 'USD' },
  USD_UGX: { label: 'USD / UGX', base: 'USD', quote: 'UGX' },
  USD_KES: { label: 'USD / KES', base: 'USD', quote: 'KES' },
  USD_TZS: { label: 'USD / TZS', base: 'USD', quote: 'TZS' },
  EURC_UGX: { label: 'EURC / UGX', base: 'EURC', quote: 'UGX' },
};

export const FEED_ORDER = ['USDC_USD', 'EURC_USD', 'USD_UGX', 'USD_KES', 'USD_TZS', 'EURC_UGX'];

export const FEED_FALLBACK: Record<string, number> = {
  USDC_USD: 1,
  EURC_USD: 1.0845,
  USD_UGX: 3685,
  USD_KES: 1295,
  USD_TZS: 2650,
  EURC_UGX: 39945,
};

export const TOKEN_META: Record<TokenSymbol, { name: string; color: string; soft: string; glyph: string }> = {
  USDC: { name: 'USD Coin', color: '#4F46E5', soft: 'rgba(79,70,229,0.12)', glyph: '$' },
  EURC: { name: 'Euro Coin', color: '#2563EB', soft: 'rgba(37,99,235,0.12)', glyph: '€' },
  USDT0: { name: 'USDT0', color: '#10B981', soft: 'rgba(16,185,129,0.12)', glyph: '₮' },
  XLM: { name: 'Stellar Lumens', color: '#0F172A', soft: 'rgba(100,116,139,0.14)', glyph: '✦' },
};

export const XLM_USD_FALLBACK = 0.42;

export function feedRate(feeds: Record<string, FeedView> | undefined, pair: string): number {
  return feeds?.[pair]?.median ?? FEED_FALLBACK[pair] ?? 1;
}

export function usdValue(currency: TokenSymbol, amount: number, feeds?: Record<string, FeedView>): number {
  switch (currency) {
    case 'USDC':
      return amount * feedRate(feeds, 'USDC_USD');
    case 'EURC':
      return amount * feedRate(feeds, 'EURC_USD');
    case 'USDT0':
      return amount;
    case 'XLM':
      return amount * XLM_USD_FALLBACK;
  }
}

export function tokenToFiat(currency: TokenSymbol, amount: number, fiat: FiatCode, feeds?: Record<string, FeedView>): number {
  if (fiat === 'USD') return usdValue(currency, amount, feeds);
  const usd = usdValue(currency, amount, feeds);
  return usd * feedRate(feeds, FIAT_META[fiat].pair);
}

export function pairFor(currency: 'USDC' | 'EURC', corridor: CorridorId): string {
  return CORRIDORS[corridor].pairByCurrency[currency];
}

export function roundLocal(value: number, fiatDecimals: number): number {
  const f = 10 ** fiatDecimals;
  return Math.round(value * f) / f;
}

export function localAmountFor(amountUsdc: number, rate: number, fiatDecimals: number): number {
  return roundLocal(amountUsdc * rate, fiatDecimals);
}

const usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatUsd(value: number, opts: { compact?: boolean } = {}): string {
  if (opts.compact && Math.abs(value) >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (opts.compact && Math.abs(value) >= 10_000) return `$${(value / 1000).toFixed(1)}k`;
  return usdFmt.format(Number.isFinite(value) ? value : 0);
}

export function formatToken(value: number, symbol?: string, maxDecimals = 4): string {
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: maxDecimals,
  }).format(Number.isFinite(value) ? value : 0);
  return symbol ? `${formatted} ${symbol}` : formatted;
}

export function formatFiat(value: number, fiat: FiatCode): string {
  const meta = FIAT_META[fiat];
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: meta.decimals === 0 ? 0 : 2,
    maximumFractionDigits: meta.decimals === 0 ? 0 : 2,
  }).format(Number.isFinite(value) ? value : 0);
  if (fiat === 'USD') return `$${formatted}`;
  return `${meta.symbol} ${formatted}`;
}

export function formatLocal(value: number, currency: string): string {
  const decimals = currency === 'UGX' ? 0 : 2;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number.isFinite(value) ? value : 0);
  return `${currency} ${formatted}`;
}

export function formatRate(value: number): string {
  if (value >= 1000) return new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 4 }).format(value);
}

export function formatPrice(value: number): string {
  if (value >= 1000) return new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(value);
}

export function shortAddress(address?: string, head = 5, tail = 4): string {
  if (!address) return '—';
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

export function maskPhone(phone: string): string {
  if (phone.length < 7) return phone;
  return `${phone.slice(0, 5)}•••${phone.slice(-3)}`;
}

export function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff) || diff < 0) return 'just now';
  const secs = Math.floor(diff / 1000);
  if (secs < 45) return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

export function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

export function bpsToPct(bps: number): string {
  return `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`;
}

export interface GuardrailErrorInfo {
  stage: 'oracle' | 'policy';
  code: number;
  contractCode: number;
  name: string;
  title: string;
  detail: string;
  protection: string;
}

export function guardrailError(code?: number): GuardrailErrorInfo {
  const c = code ?? 0;
  const stage = c >= 2000 ? 'oracle' : 'policy';
  const contractCode = c >= 2000 ? c - 2000 : c - 1000;
  const table: Record<number, Omit<GuardrailErrorInfo, 'stage' | 'code' | 'contractCode'>> = {
    1004: {
      name: 'MerchantNotAllowlisted',
      title: 'Merchant not on allowlist',
      detail: 'PolicySigner rejected the recipient because it is not in your approved merchant/anchor allowlist.',
      protection: 'Funds stayed in your smart account. Enable the merchant in Guardrails to pay it.',
    },
    1005: {
      name: 'ExceedsTxCap',
      title: 'Per-transaction cap exceeded',
      detail: 'PolicySigner blocked this payment because the amount is above your maximum per-transaction cap.',
      protection: 'Funds stayed in your smart account. Nothing left the vault and your daily allowance was not consumed.',
    },
    1006: {
      name: 'ExceedsDailyLimit',
      title: 'Daily rolling limit reached',
      detail: 'PolicySigner blocked this payment because it would exceed your remaining 24-hour spend allowance.',
      protection: 'Funds stayed in your smart account. Your daily limit rolls over automatically after 24 hours.',
    },
    2002: {
      name: 'FeedNotFound',
      title: 'No oracle feed for pair',
      detail: 'PriceGuard has no feed registered for this currency pair.',
      protection: 'No settlement occurred. The agent refused to quote an unverifiable FX rate.',
    },
    2003: {
      name: 'ErrStaleOracle',
      title: 'Stale oracle — settlement halted',
      detail: 'PriceGuard reverted with ErrStaleOracle because the Reflector on-chain and FX reference observations are older than the freshness window.',
      protection: 'No funds moved. A cross-border payout was not quoted against a stale exchange rate.',
    },
    2004: {
      name: 'PriceDeviationExceeded',
      title: 'Oracle price deviation exceeded',
      detail: 'PriceGuard reverted with ErrPriceDeviationExceeded: either the two oracles disagree or the quoted rate slipped beyond your bps threshold.',
      protection: 'No funds moved. The agent refused to settle at a rate that diverges from the verified median.',
    },
    2005: {
      name: 'InvalidPrice',
      title: 'Invalid oracle price',
      detail: 'A non-positive price or rate was supplied to PriceGuard.',
      protection: 'No funds moved.',
    },
  };
  const entry = table[c] ?? {
    name: c === 0 ? 'Blocked' : `Error ${c}`,
    title: 'Payment blocked by on-chain guardrail',
    detail: `The smart account blocked this payment with guardrail code ${c}.`,
    protection: 'Funds stayed in your smart account.',
  };
  return { stage, code: c, contractCode, ...entry };
}

export interface ScenarioMeta {
  id: ScenarioId;
  title: string;
  tag: string;
  description: string;
  amountLabel: string;
  expected: string;
  accent: 'indigo' | 'red' | 'amber';
}

export const SCENARIOS: ScenarioMeta[] = [
  {
    id: 'happy',
    title: 'Happy path — x402 API + MoMo payout',
    tag: 'Settles on-chain',
    description:
      'Agent pays a $18.50 x402 invoice from an allowlisted supplier, verifies USD/UGX via PriceGuard, passes PolicySigner, then disburses MTN MoMo.',
    amountLabel: '$18.50 → 68,173 UGX',
    expected: 'PaymentExecuted • MoMo receipt',
    accent: 'indigo',
  },
  {
    id: 'policy_block',
    title: 'Policy guardrail block',
    tag: 'PolicySigner protects',
    description:
      'Agent attempts a $120.00 checkout against a $50.00 per-transaction cap. Soroban records PaymentBlocked with ExceedsTxCap; no funds move.',
    amountLabel: '$120.00 vs $50 cap',
    expected: 'Blocked • ExceedsTxCap (1005)',
    accent: 'red',
  },
  {
    id: 'stale_oracle',
    title: 'Stale oracle manipulation',
    tag: 'PriceGuard protects',
    description:
      'EURC/UGX feeds are aged beyond the freshness window. Agent attempts a €25.00 cross-currency payout; PriceGuard reverts with ErrStaleOracle.',
    amountLabel: '€25.00 → UGX (stale)',
    expected: 'Blocked • ErrStaleOracle (2003)',
    accent: 'amber',
  },
];

export function scenarioMeta(id: ScenarioId): ScenarioMeta | undefined {
  return SCENARIOS.find((s) => s.id === id);
}
