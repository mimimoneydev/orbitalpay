import { Account, Contract, Keypair, Networks, TransactionBuilder, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { DEPLOYMENTS } from './deployments';

/**
 * Real oracle feed aggregation for PriceGuard.
 *
 * Primary source: Reflector SEP-40 oracles read on-chain via Soroban RPC
 *   - testnet crypto oracle (USDC/USD, EURC/USD, XLM/USD)
 *   - testnet FX oracle (EUR/USD)
 *   - mainnet FX oracle (KES/USD — read-only cross-network reference)
 * Independent reference: public FX reference APIs (open.er-api.com and the
 * fawazahmed0 currency API) for UGX / KES / TZS / EUR.
 *
 * The relayer commits both values per pair on-chain with `PriceGuard.update_feeds`
 * (admin-authorized) and PriceGuard enforces median, staleness and max-deviation
 * bps on-chain. If every source for a pair is unreachable, the relayer falls
 * back to the last deployment snapshot and labels the pair `live: false`.
 */

const TESTNET_RPC = process.env.NEXT_PUBLIC_STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
const MAINNET_RPC = process.env.ORACLE_MAINNET_RPC_URL || 'https://mainnet.sorobanrpc.com';

export const REFLECTOR_ORACLES = {
  testnetCrypto: 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63',
  testnetFx: 'CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W',
  mainnetFx: 'CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC',
} as const;

const ER_API = 'https://open.er-api.com/v6/latest/USD';
const FAWAZ_API = 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json';
const SCALE = 1e7;

export interface LiveFeed {
  pair: string;
  /** Source 1 value, scaled 1e7 (matches PriceGuard i128 precision). */
  reflector: number;
  /** Source 2 value, scaled 1e7. */
  redstone: number;
  observedAt: number;
  live: boolean;
  sources: { reflector: string; reference: string };
}

interface ReflectorQuote {
  price: number;
  timestamp: number;
}

const testnetServer = new rpc.Server(TESTNET_RPC);
const mainnetServer = new rpc.Server(MAINNET_RPC);

function reflectorAsset(symbol: string): xdr.ScVal {
  // Reflector `Asset::Other(Symbol)` → ScVal vec [Symbol("Other"), Symbol(symbol)].
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(symbol)]);
}

async function reflectorLastPrice(
  server: rpc.Server,
  networkPassphrase: string,
  contractId: string,
  symbol: string,
): Promise<ReflectorQuote | null> {
  try {
    const source = new Account(Keypair.random().publicKey(), '1');
    const tx = new TransactionBuilder(source, { fee: '100', networkPassphrase })
      .addOperation(new Contract(contractId).call('lastprice', reflectorAsset(symbol)))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if ('error' in sim && sim.error) return null;
    const retval = 'result' in sim ? sim.result?.retval : undefined;
    if (!retval) return null;
    const native = scValToNative(retval) as { price?: bigint | number; timestamp?: bigint | number } | null;
    if (!native || native.price === undefined) return null;
    const raw = Number(native.price);
    if (!Number.isFinite(raw) || raw <= 0) return null;
    // Reflector SEP-40 oracles report 14 decimals.
    return { price: raw / 1e14, timestamp: Number(native.timestamp || 0) };
  } catch (error) {
    console.error(`[oracle] Reflector ${contractId.slice(0, 8)} ${symbol} read failed:`, error);
    return null;
  }
}

async function fetchJson<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch (error) {
    console.error(`[oracle] ${url} failed:`, error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface ErApiResponse {
  result?: string;
  rates?: Record<string, number>;
  time_last_update_unix?: number;
}

interface FawazResponse {
  date?: string;
  usd?: Record<string, number>;
}

function positive(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function fallbackPair(pair: string): { reflector: number; redstone: number } {
  const raw = DEPLOYMENTS.feeds[pair as keyof typeof DEPLOYMENTS.feeds];
  return {
    reflector: raw ? Number(raw.reflector) : Math.round(1 * SCALE),
    redstone: raw ? Number(raw.redstone) : Math.round(1 * SCALE),
  };
}

/**
 * Fetches every live quote in parallel and builds the dual-source feed set.
 * Values are scaled to 1e7 for `PriceGuard.update_feeds`.
 */
export async function getLiveFeeds(): Promise<Record<string, LiveFeed>> {
  const [usdcQuote, eurcQuote, eurFxQuote, kesFxQuote, erApi, fawaz] = await Promise.all([
    reflectorLastPrice(testnetServer, Networks.TESTNET, REFLECTOR_ORACLES.testnetCrypto, 'USDC'),
    reflectorLastPrice(testnetServer, Networks.TESTNET, REFLECTOR_ORACLES.testnetCrypto, 'EURC'),
    reflectorLastPrice(testnetServer, Networks.TESTNET, REFLECTOR_ORACLES.testnetFx, 'EUR'),
    reflectorLastPrice(mainnetServer, Networks.PUBLIC, REFLECTOR_ORACLES.mainnetFx, 'KES'),
    fetchJson<ErApiResponse>(ER_API),
    fetchJson<FawazResponse>(FAWAZ_API),
  ]);

  const now = Math.floor(Date.now() / 1000);
  const erRates = erApi?.rates || {};
  const fawazRates = fawaz?.usd || {};

  const erUgx = positive(erRates.UGX);
  const erKes = positive(erRates.KES);
  const erTzs = positive(erRates.TZS);
  const erEur = positive(erRates.EUR);
  const fzUgx = positive(fawazRates.ugx);
  const fzTzs = positive(fawazRates.tzs);
  const fzEur = positive(fawazRates.eur);

  // Reflector EURC/USD and EUR/USD give two independent euro references.
  const eurcUsdReflector = eurcQuote?.price ?? null;
  const eurUsdReference = erEur ? 1 / erEur : fzEur ? 1 / fzEur : eurFxQuote?.price ?? null;

  const usdcUsd = usdcQuote?.price ?? null;
  const kesPerUsdReflector = kesFxQuote ? 1 / kesFxQuote.price : null;

  const pairs: Record<string, LiveFeed> = {};

  // --- USDC_USD: Reflector on-chain USDC/USD vs USD peg reference -----------
  {
    const fb = fallbackPair('USDC_USD');
    if (usdcUsd) {
      pairs.USDC_USD = {
        pair: 'USDC_USD',
        reflector: Math.round(usdcUsd * SCALE),
        redstone: Math.round(1 * SCALE),
        observedAt: now,
        live: true,
        sources: { reflector: 'Reflector testnet crypto oracle (on-chain)', reference: 'USD peg reference (1.0000)' },
      };
    } else {
      pairs.USDC_USD = { pair: 'USDC_USD', ...fb, observedAt: now, live: false, sources: { reflector: 'fallback', reference: 'fallback' } };
    }
  }

  // --- EURC_USD: Reflector on-chain EURC/USD vs FX reference EUR/USD --------
  {
    const fb = fallbackPair('EURC_USD');
    if (eurcUsdReflector && eurUsdReference) {
      pairs.EURC_USD = {
        pair: 'EURC_USD',
        reflector: Math.round(eurcUsdReflector * SCALE),
        redstone: Math.round(eurUsdReference * SCALE),
        observedAt: now,
        live: true,
        sources: { reflector: 'Reflector testnet crypto oracle (on-chain)', reference: 'EUR/USD FX reference (er-api / fawazahmed0)' },
      };
    } else {
      pairs.EURC_USD = { pair: 'EURC_USD', ...fb, observedAt: now, live: false, sources: { reflector: 'fallback', reference: 'fallback' } };
    }
  }

  // --- USD_UGX: er-api vs fawazahmed0 ---------------------------------------
  {
    const fb = fallbackPair('USD_UGX');
    if (erUgx && fzUgx) {
      pairs.USD_UGX = {
        pair: 'USD_UGX',
        reflector: Math.round(erUgx * SCALE),
        redstone: Math.round(fzUgx * SCALE),
        observedAt: now,
        live: true,
        sources: { reflector: 'open.er-api.com USD/UGX', reference: 'fawazahmed0 currency API USD/UGX' },
      };
    } else {
      pairs.USD_UGX = { pair: 'USD_UGX', ...fb, observedAt: now, live: false, sources: { reflector: 'fallback', reference: 'fallback' } };
    }
  }

  // --- USD_KES: Reflector mainnet FX KES/USD (inverted) vs er-api -----------
  {
    const fb = fallbackPair('USD_KES');
    if (kesPerUsdReflector && erKes) {
      pairs.USD_KES = {
        pair: 'USD_KES',
        reflector: Math.round(kesPerUsdReflector * SCALE),
        redstone: Math.round(erKes * SCALE),
        observedAt: now,
        live: true,
        sources: { reflector: 'Reflector mainnet FX oracle KES/USD (on-chain, read-only)', reference: 'open.er-api.com USD/KES' },
      };
    } else {
      pairs.USD_KES = { pair: 'USD_KES', ...fb, observedAt: now, live: false, sources: { reflector: 'fallback', reference: 'fallback' } };
    }
  }

  // --- USD_TZS: er-api vs fawazahmed0 ---------------------------------------
  {
    const fb = fallbackPair('USD_TZS');
    if (erTzs && fzTzs) {
      pairs.USD_TZS = {
        pair: 'USD_TZS',
        reflector: Math.round(erTzs * SCALE),
        redstone: Math.round(fzTzs * SCALE),
        observedAt: now,
        live: true,
        sources: { reflector: 'open.er-api.com USD/TZS', reference: 'fawazahmed0 currency API USD/TZS' },
      };
    } else {
      pairs.USD_TZS = { pair: 'USD_TZS', ...fb, observedAt: now, live: false, sources: { reflector: 'fallback', reference: 'fallback' } };
    }
  }

  // --- EURC_UGX: cross of the two EURC/USD sources and the two USD/UGX sources
  {
    const fb = fallbackPair('EURC_UGX');
    const eurcUsd = pairs.EURC_USD;
    const usdUgx = pairs.USD_UGX;
    if (eurcUsd.live && usdUgx.live) {
      pairs.EURC_UGX = {
        pair: 'EURC_UGX',
        reflector: Math.round((eurcUsd.reflector / SCALE) * (usdUgx.reflector / SCALE) * SCALE),
        redstone: Math.round((eurcUsd.redstone / SCALE) * (usdUgx.redstone / SCALE) * SCALE),
        observedAt: now,
        live: true,
        sources: { reflector: 'Reflector EURC/USD × er-api USD/UGX', reference: 'FX reference EUR/USD × fawazahmed0 USD/UGX' },
      };
    } else {
      pairs.EURC_UGX = { pair: 'EURC_UGX', ...fb, observedAt: now, live: false, sources: { reflector: 'fallback', reference: 'fallback' } };
    }
  }

  return pairs;
}

export async function getLiveFeed(pair: string): Promise<LiveFeed | null> {
  const feeds = await getLiveFeeds();
  return feeds[pair] || null;
}
