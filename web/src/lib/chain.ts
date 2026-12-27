import {
  Address,
  BASE_FEE,
  Contract,
  Horizon,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
  rpc,
} from '@stellar/stellar-sdk';
import { DEPLOYMENTS, HORIZON_URL, MERCHANTS, NETWORK_PASSPHRASE, RPC_URL } from './deployments';
import { FEED_FALLBACK, FEED_META, FEED_ORDER } from './format';
import {
  computePaymentDigest,
  createSoftwareAssertion,
  type SoftwarePasskey,
} from './passkey-crypto';
import { getLiveFeed, getLiveFeeds, type LiveFeed } from './oracle-sources';
import { sleep } from './utils';
import type { FeedView, Invoice, OrbitalState } from './types';

const server = new rpc.Server(RPC_URL, { allowHttp: false });
const horizon = new Horizon.Server(HORIZON_URL);

const CONTRACTS = DEPLOYMENTS.contracts;
const TOKENS = DEPLOYMENTS.tokens;

function ownerKeypair(): Keypair | null {
  const secret = process.env.STELLAR_OWNER_SECRET;
  if (!secret) return null;
  try {
    return Keypair.fromSecret(secret);
  } catch {
    return null;
  }
}

function merchantKeypair(merchantId?: string): Keypair | null {
  const id = merchantId || 'kampala-cloud';
  const secret = id === 'nairobi-logistics' ? process.env.STELLAR_SUPPLIER_SECRET : process.env.STELLAR_MERCHANT_SECRET;
  if (!secret) return ownerKeypair();
  try {
    return Keypair.fromSecret(secret);
  } catch {
    return null;
  }
}

function demoPasskey(): SoftwarePasskey {
  return {
    d: process.env.DEMO_PASSKEY_PRIVATE_D || '',
    x: process.env.DEMO_PASSKEY_X || '',
    y: process.env.DEMO_PASSKEY_Y || '',
  };
}

export function isChainEnabled(): boolean {
  return process.env.CHAIN_MODE !== 'off' && !!ownerKeypair() && !!process.env.DEMO_PASSKEY_PRIVATE_D;
}

// ---------------------------------------------------------------------------
// ScVal helpers
// ---------------------------------------------------------------------------
const addrVal = (a: string) => Address.fromString(a).toScVal();
const i128Val = (v: number | bigint) => nativeToScVal(BigInt(v), { type: 'i128' });
const u64Val = (v: number | bigint) => nativeToScVal(BigInt(v), { type: 'u64' });
const u32Val = (v: number) => nativeToScVal(v, { type: 'u32' });
const symVal = (s: string) => nativeToScVal(s, { type: 'symbol' });
const strVal = (s: string) => nativeToScVal(s, { type: 'string' });
const bytesVal = (b: Buffer | Uint8Array | string) =>
  nativeToScVal(typeof b === 'string' ? Buffer.from(b, 'hex') : Buffer.from(b), { type: 'bytes' });

function passkeySignatureVal(a: { authenticator_data: string; client_data_json: string; signature: string }) {
  return xdr.ScVal.scvMap(
    Object.entries(a).map(
      ([k, v]) =>
        new xdr.ScMapEntry({
          key: symVal(k),
          val: bytesVal(v),
        }),
    ),
  );
}

// ---------------------------------------------------------------------------
// Low-level RPC helpers
// ---------------------------------------------------------------------------
async function simulateView<T>(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<T> {
  const source = ownerKeypair();
  if (!source) throw new Error('owner key not configured');
  const account = await rpcRetry(() => server.getAccount(source.publicKey()));
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await rpcRetry(() => server.simulateTransaction(tx));
  if ('error' in sim && sim.error) throw new Error(`simulation failed: ${sim.error}`);
  const retval = 'result' in sim ? sim.result?.retval : undefined;
  return (retval ? scValToNative(retval) : undefined) as T;
}

/**
 * In-process FIFO lock for relayer transactions. Every mutation is built from
 * the relayer account's current sequence number, so two concurrent flows
 * (e.g. a background oracle refresh and an agent payment) would otherwise
 * collide with `tx_bad_seq` / never-confirmed transactions. Holding this lock
 * across build → sign → send → confirm makes relayer writes sequential.
 */
const relayerLock = globalThis as unknown as { __orbitalRelayerQueue?: Promise<unknown> };

function withRelayerLock<T>(task: () => Promise<T>): Promise<T> {
  const previous = relayerLock.__orbitalRelayerQueue ?? Promise.resolve();
  const run = previous.then(task, task);
  relayerLock.__orbitalRelayerQueue = run.catch(() => undefined);
  return run;
}

/** RPC calls can fail transiently on a flaky network; retry once before giving up. */
async function rpcRetry<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    await sleep(600);
    return call();
  }
}

async function invokeContractOnce<T = unknown>(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  signer: Keypair,
): Promise<{ hash: string; result: T }> {
  const account = await rpcRetry(() => server.getAccount(signer.publicKey()));
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(90)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(signer);

  let sent: Awaited<ReturnType<typeof server.sendTransaction>> | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    sent = await server.sendTransaction(prepared);
    if (sent.status !== 'TRY_AGAIN_LATER') break;
    await sleep(1200);
  }
  if (!sent) throw new Error('sendTransaction returned no response');
  if (sent.status === 'ERROR') {
    throw new Error(`transaction rejected: ${JSON.stringify(sent.errorResult ?? sent.status)}`);
  }
  const hash = sent.hash;
  let got: Awaited<ReturnType<typeof server.getTransaction>> = { status: 'NOT_FOUND' } as Awaited<
    ReturnType<typeof server.getTransaction>
  >;
  for (let i = 0; i < 60; i++) {
    try {
      got = await server.getTransaction(hash);
    } catch {
      // Transient RPC error while polling — keep waiting, the tx may still land.
    }
    if (got.status !== 'NOT_FOUND') break;
    await sleep(1000);
  }
  if (got.status === 'FAILED') throw new Error(`transaction failed on-chain: ${hash}`);
  if (got.status !== 'SUCCESS') throw new Error(`transaction not confirmed in time: ${hash}`);
  const result = got.returnValue ? (scValToNative(got.returnValue) as T) : (undefined as T);
  return { hash, result };
}

function isRetryableInvoke(message: string): boolean {
  return /tx_bad_seq|TRY_AGAIN_LATER|not confirmed in time|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|network/i.test(message);
}

/** Same as `invokeContract` but must be called while holding the relayer lock. */
async function invokeContractUnlocked<T = unknown>(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  signer: Keypair,
): Promise<{ hash: string; result: T }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await invokeContractOnce<T>(contractId, method, args, signer);
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!isRetryableInvoke(message) || attempt === 2) throw error;
      await sleep(1500 * (attempt + 1));
    }
  }
  throw lastError;
}

/**
 * Builds, signs, submits and confirms a contract call from the relayer account.
 * Serialized through `withRelayerLock`. Retries only on definite non-inclusion
 * (`tx_bad_seq`, `TRY_AGAIN_LATER`, a transaction still NOT_FOUND after the
 * confirmation window, or a transport error before acceptance); every OrbitalPay
 * mutation is nonce-bound on-chain, so a retried payload can never double-spend.
 */
async function invokeContract<T = unknown>(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  signer: Keypair,
): Promise<{ hash: string; result: T }> {
  return withRelayerLock(() => invokeContractUnlocked<T>(contractId, method, args, signer));
}

/**
 * Passkey-signed admin call. The digest is read, signed and submitted inside
 * the relayer lock so the admin nonce cannot advance between signing and
 * submission; a stale digest (`InvalidChallenge`) is retried with a fresh one.
 */
async function invokePasskeyAdmin<T = unknown>(
  contractId: string,
  method: string,
  digestMethod: string,
  digestArgs: xdr.ScVal[],
  buildArgs: (passkeyHex: string, sig: xdr.ScVal) => xdr.ScVal[],
  signer: Keypair,
): Promise<{ hash: string; result: T }> {
  return withRelayerLock(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const digest = await digestView(contractId, digestMethod, digestArgs);
        const assertion = createSoftwareAssertion(
          digest,
          demoPasskey(),
          process.env.DEMO_PASSKEY_ORIGIN || 'http://localhost:3000',
        );
        return await invokeContractOnce<T>(
          contractId,
          method,
          buildArgs(DEPLOYMENTS.passkey.demo.publicKeyHex, passkeySignatureVal(assertion)),
          signer,
        );
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        const retryable = isRetryableInvoke(message) || /InvalidChallenge|Error\(Contract, #(9|10)\)/i.test(message);
        if (!retryable || attempt === 3) throw error;
        await sleep(900 * (attempt + 1));
      }
    }
    throw lastError;
  });
}

// ---------------------------------------------------------------------------
// Views / snapshot
// ---------------------------------------------------------------------------
export interface ChainSnapshot {
  latestLedger: number;
  policy: {
    maxTxAmount: number;
    dailyLimit: number;
    spentToday: number;
    remainingToday: number;
    lastResetTs: number;
  };
  config: { maxStalenessSecs: number; maxDeviationBps: number };
  nonce: number;
  passkeyCount: number;
  escrowTotal: number;
  balances: { USDC: number; EURC: number };
  xlm: number;
  feeds: Record<string, FeedView>;
  fetchedAt: number;
}

interface CacheEntry {
  snapshot: ChainSnapshot;
  at: number;
}

const globalCache = globalThis as unknown as { __orbitalChainCache?: CacheEntry };

function toNum(v: unknown): number {
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v);
  return 0;
}

function parseFeed(pair: string, raw: Record<string, unknown>): FeedView {
  const meta = FEED_META[pair] || { base: pair.split('_')[0], quote: pair.split('_')[1] || '' };
  const reflector = toNum(raw.reflector_price) / 1e7;
  const redstone = toNum(raw.redstone_price) / 1e7;
  return {
    pair,
    base: meta.base,
    quote: meta.quote,
    reflector,
    redstone,
    median: toNum(raw.median_rate) / 1e7,
    deviationBps: toNum(raw.deviation_bps),
    observedAt: toNum(raw.observed_at),
    fresh: Boolean(raw.fresh),
  };
}

async function fetchXlmBalance(publicKey: string): Promise<number> {
  try {
    const acct = await horizon.loadAccount(publicKey);
    const native = acct.balances.find((b) => b.asset_type === 'native');
    return native ? Number(native.balance) : 0;
  } catch {
    return 0;
  }
}

export async function fetchChainSnapshot(force = false): Promise<ChainSnapshot | null> {
  if (!isChainEnabled()) return null;
  const cached = globalCache.__orbitalChainCache;
  if (!force && cached && Date.now() - cached.at < 8_000) return cached.snapshot;

  const owner = ownerKeypair();
  if (!owner) return null;

  try {
    const latest = await server.getLatestLedger();
    const policyRaw = await simulateView<Record<string, unknown>>(CONTRACTS.policySigner, 'get_policy');
    const configRaw = await simulateView<Record<string, unknown>>(CONTRACTS.priceGuard, 'get_config');

    const feedPairs = FEED_ORDER;
    const feedResults = await Promise.allSettled(
      feedPairs.map((pair) => simulateView<Record<string, unknown>>(CONTRACTS.priceGuard, 'get_feed', [symVal(pair)])),
    );

    const [nonceRaw, passkeyCountRaw, escrowTotalRaw, usdcRaw, eurcRaw, xlm] = await Promise.all([
      simulateView<bigint>(CONTRACTS.smartAccount, 'nonce').catch(() => 0n),
      simulateView<number>(CONTRACTS.smartAccount, 'passkey_count').catch(() => 0),
      simulateView<bigint>(CONTRACTS.x402Escrow, 'total_settlements').catch(() => 0n),
      simulateView<bigint>(TOKENS.USDC.contractId, 'balance', [addrVal(CONTRACTS.smartAccount)]).catch(() => 0n),
      simulateView<bigint>(TOKENS.EURC.contractId, 'balance', [addrVal(CONTRACTS.smartAccount)]).catch(() => 0n),
      fetchXlmBalance(owner.publicKey()),
    ]);

    const feeds: Record<string, FeedView> = {};
    feedPairs.forEach((pair, idx) => {
      const res = feedResults[idx];
      if (res.status === 'fulfilled' && res.value) {
        feeds[pair] = parseFeed(pair, res.value);
      } else {
        const rate = FEED_FALLBACK[pair] ?? 1;
        feeds[pair] = {
          pair,
          base: FEED_META[pair]?.base || '',
          quote: FEED_META[pair]?.quote || '',
          reflector: rate,
          redstone: rate,
          median: rate,
          deviationBps: 0,
          observedAt: Math.floor(Date.now() / 1000),
          fresh: false,
        };
      }
    });

    const snapshot: ChainSnapshot = {
      latestLedger: Number(latest.sequence),
      policy: {
        maxTxAmount: toNum(policyRaw.max_tx_amount) / 1e7,
        dailyLimit: toNum(policyRaw.daily_limit) / 1e7,
        spentToday: toNum(policyRaw.spent_today) / 1e7,
        remainingToday: toNum(policyRaw.remaining_today) / 1e7,
        lastResetTs: toNum(policyRaw.last_reset_ts),
      },
      config: {
        maxStalenessSecs: toNum(configRaw.max_staleness_secs),
        maxDeviationBps: toNum(configRaw.max_deviation_bps),
      },
      nonce: toNum(nonceRaw),
      passkeyCount: toNum(passkeyCountRaw),
      escrowTotal: toNum(escrowTotalRaw),
      balances: { USDC: toNum(usdcRaw) / 1e7, EURC: toNum(eurcRaw) / 1e7 },
      xlm,
      feeds,
      fetchedAt: Date.now(),
    };

    globalCache.__orbitalChainCache = { snapshot, at: Date.now() };
    return snapshot;
  } catch (error) {
    console.error('[chain] snapshot failed:', error);
    return null;
  }
}

export function invalidateChainCache(): void {
  globalCache.__orbitalChainCache = undefined;
}

export function mergeSnapshotIntoState(state: OrbitalState, snapshot: ChainSnapshot): void {
  state.policy = {
    maxTxAmount: snapshot.policy.maxTxAmount,
    dailyLimit: snapshot.policy.dailyLimit,
    spentToday: snapshot.policy.spentToday,
    remainingToday: snapshot.policy.remainingToday,
    maxDeviationBps: snapshot.config.maxDeviationBps,
    maxStalenessSecs: snapshot.config.maxStalenessSecs,
    lastResetTs: snapshot.policy.lastResetTs,
  };
  state.balances.USDC = snapshot.balances.USDC;
  state.balances.EURC = snapshot.balances.EURC;
  if (snapshot.xlm > 0) state.balances.XLM = Math.round(snapshot.xlm * 100) / 100;
  for (const pair of FEED_ORDER) {
    if (snapshot.feeds[pair]) state.oracle.feeds[pair] = snapshot.feeds[pair];
  }
  state.chain = {
    configured: true,
    healthy: true,
    mode: 'onchain',
    latestLedger: snapshot.latestLedger,
    nonce: snapshot.nonce,
    passkeyCount: snapshot.passkeyCount,
    escrowTotal: snapshot.escrowTotal,
    lastSyncedAt: new Date(snapshot.fetchedAt).toISOString(),
  };
}

export function markChainUnavailable(state: OrbitalState, error?: string): void {
  state.chain = {
    ...state.chain,
    configured: isChainEnabled(),
    healthy: false,
    mode: 'simulated',
    error: error ? error.slice(0, 180) : 'RPC unavailable — using deterministic simulator',
  };
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------
export async function setPolicyOnChain(input: {
  maxTxAmount?: number;
  dailyLimit?: number;
  maxDeviationBps?: number;
  maxStalenessSecs?: number;
}): Promise<string[]> {
  const owner = ownerKeypair();
  if (!owner || !isChainEnabled()) throw new Error('chain not configured');
  const snap = await fetchChainSnapshot(true);
  if (!snap) throw new Error('unable to read on-chain policy');
  const hashes: string[] = [];
  const capsChanged =
    (input.maxTxAmount !== undefined && Math.abs(input.maxTxAmount - snap.policy.maxTxAmount) > 0.0001) ||
    (input.dailyLimit !== undefined && Math.abs(input.dailyLimit - snap.policy.dailyLimit) > 0.0001);
  if (capsChanged) {
    const maxTx = input.maxTxAmount ?? snap.policy.maxTxAmount;
    const daily = input.dailyLimit ?? snap.policy.dailyLimit;
    const digestArgs = [i128Val(Math.round(maxTx * 1e7)), i128Val(Math.round(daily * 1e7))];
    const res = await invokePasskeyAdmin(
      CONTRACTS.policySigner,
      'set_policy',
      'policy_digest',
      digestArgs,
      (pk, sig) => [addrVal(owner.publicKey()), ...digestArgs, bytesVal(pk), sig],
      owner,
    );
    hashes.push(res.hash);
  }
  const configChanged =
    (input.maxDeviationBps !== undefined && input.maxDeviationBps !== snap.config.maxDeviationBps) ||
    (input.maxStalenessSecs !== undefined && input.maxStalenessSecs !== snap.config.maxStalenessSecs);
  if (configChanged) {
    const dev = input.maxDeviationBps ?? snap.config.maxDeviationBps;
    const stale = input.maxStalenessSecs ?? snap.config.maxStalenessSecs;
    const digestArgs = [u64Val(stale), u32Val(dev)];
    const res = await invokePasskeyAdmin(
      CONTRACTS.priceGuard,
      'set_config',
      'config_digest',
      digestArgs,
      (pk, sig) => [addrVal(owner.publicKey()), ...digestArgs, bytesVal(pk), sig],
      owner,
    );
    hashes.push(res.hash);
  }
  invalidateChainCache();
  return hashes;
}

export async function setMerchantOnChain(address: string, allowed: boolean): Promise<string> {
  const owner = ownerKeypair();
  if (!owner || !isChainEnabled()) throw new Error('chain not configured');
  const digestArgs = [addrVal(address), nativeToScVal(allowed, { type: 'bool' })];
  const res = await invokePasskeyAdmin(
    CONTRACTS.policySigner,
    'set_merchant',
    'merchant_digest',
    digestArgs,
    (pk, sig) => [addrVal(owner.publicKey()), ...digestArgs, bytesVal(pk), sig],
    owner,
  );
  invalidateChainCache();
  return res.hash;
}

/**
 * Commits a dual-source feed to PriceGuard. Values default to live quotes from
 * `oracle-sources` (Reflector on-chain oracles + independent FX references),
 * falling back to the deployment snapshot only if every source is unreachable.
 */
export async function pushFeedOnChain(
  pair: string,
  observedAt?: number,
  live?: Pick<LiveFeed, 'reflector' | 'redstone'>,
): Promise<string> {
  const owner = ownerKeypair();
  if (!owner || !isChainEnabled()) throw new Error('chain not configured');
  let reflector: number;
  let redstone: number;
  if (live) {
    reflector = live.reflector;
    redstone = live.redstone;
  } else {
    const fetched = await getLiveFeed(pair);
    if (fetched) {
      reflector = fetched.reflector;
      redstone = fetched.redstone;
    } else {
      const values = DEPLOYMENTS.feeds[pair];
      reflector = values ? Number(values.reflector) : Math.round((FEED_FALLBACK[pair] ?? 1) * 1e7);
      redstone = values ? Number(values.redstone) : Math.round((FEED_FALLBACK[pair] ?? 1) * 1e7);
    }
  }
  const observed = observedAt ?? Math.floor(Date.now() / 1000);
  const digestArgs = [symVal(pair), i128Val(reflector), i128Val(redstone), u64Val(observed)];
  const res = await invokePasskeyAdmin(
    CONTRACTS.priceGuard,
    'update_feeds',
    'feed_digest',
    digestArgs,
    (pk, sig) => [addrVal(owner.publicKey()), ...digestArgs, bytesVal(pk), sig],
    owner,
  );
  invalidateChainCache();
  return res.hash;
}

/** Pushes the latest live quotes for every pair and returns per-pair metadata. */
export async function pushAllLiveFeeds(keepEurcUgxStale = false): Promise<{
  txHashes: string[];
  feeds: Record<string, LiveFeed>;
  failed?: string;
}> {
  const feeds = await getLiveFeeds();
  const txHashes: string[] = [];
  const now = Math.floor(Date.now() / 1000);
  const maxStale = DEPLOYMENTS.policy.maxStalenessSecs || 3600;
  for (const pair of FEED_ORDER) {
    const live = feeds[pair];
    const stale = keepEurcUgxStale && pair === 'EURC_UGX';
    const observedAt = stale ? now - maxStale - 180 : now;
    txHashes.push(await pushFeedOnChain(pair, observedAt, live));
  }
  return { txHashes, feeds };
}

export async function setStaleModeOnChain(stale: boolean): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const maxStale = DEPLOYMENTS.policy.maxStalenessSecs || 3600;
  // Only EURC/UGX is aged so USD corridors keep settling during the demo.
  const observedAt = stale ? now - maxStale - 180 : now;
  const live = await getLiveFeed('EURC_UGX');
  return pushFeedOnChain('EURC_UGX', observedAt, live || undefined);
}

/** Reads a 32-byte digest view from a contract and converts it to a Buffer. */
async function digestView(contractId: string, method: string, args: xdr.ScVal[]): Promise<Buffer> {
  const raw = await simulateView<Uint8Array | Buffer>(contractId, method, args);
  const buf = Buffer.from(raw as Uint8Array);
  if (buf.length !== 32) throw new Error(`${method} returned ${buf.length} bytes, expected 32`);
  return buf;
}

/**
 * Adds a browser passkey. SmartAccount requires a WebAuthn assertion from an
 * existing registered passkey over `passkey_admin_digest("add", new_passkey)`;
 * the server-side demo passkey co-signs, while the owner key only pays fees.
 */
export async function addPasskeyOnChain(publicKeyHex: string): Promise<string | null> {
  const owner = ownerKeypair();
  if (!owner || !isChainEnabled()) throw new Error('chain not configured');
  try {
    const newPasskey = bytesVal(publicKeyHex);
    const digestArgs = [symVal('add'), newPasskey];
    const res = await invokePasskeyAdmin(
      CONTRACTS.smartAccount,
      'add_passkey',
      'passkey_admin_digest',
      digestArgs,
      (pk, sig) => [addrVal(owner.publicKey()), bytesVal(pk), newPasskey, sig],
      owner,
    );
    invalidateChainCache();
    return res.hash;
  } catch (error) {
    const message = String(error);
    if (message.includes('PasskeyAlreadyRegistered') || message.includes('Error(Contract, #5)')) return null;
    throw error;
  }
}

export async function getSmartAccountNonce(): Promise<number> {
  if (!isChainEnabled()) throw new Error('chain not configured');
  const raw = await simulateView<bigint>(CONTRACTS.smartAccount, 'nonce');
  return toNum(raw);
}

export async function isPasskeyRegistered(publicKeyHex: string): Promise<boolean> {
  if (!isChainEnabled()) return false;
  try {
    const raw = await simulateView<boolean>(CONTRACTS.smartAccount, 'is_passkey', [bytesVal(publicKeyHex)]);
    return Boolean(raw);
  } catch (error) {
    console.error('[chain] is_passkey view failed:', error);
    return false;
  }
}

export function tokenContractFor(currency: 'USDC' | 'EURC'): string {
  return currency === 'EURC' ? TOKENS.EURC.contractId : TOKENS.USDC.contractId;
}

export interface OnChainPaymentResult {
  outcome: 'executed' | 'blocked';
  txHash: string;
  nonce?: number;
  verifiedRateStroops?: string;
  blocked?: { stage: number; code: number };
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, (_key, val) => (typeof val === 'bigint' ? val.toString() : val));
  } catch {
    return String(value);
  }
}

/**
 * Soroban SDK `scValToNative` represents a data-carrying enum as a tuple array
 * (`['Executed', { ... }]` / `['Blocked', { ... }]`) whose numeric fields are
 * BigInt. Older/other SDK builds may return `{ Executed: ... }` or
 * `{ tag, values }`. Handle all of them and never let JSON serialization of a
 * BigInt mask a successful on-chain transaction.
 */
function parseOutcome(raw: unknown): { outcome: 'executed' | 'blocked'; receipt?: Record<string, unknown>; blocked?: Record<string, unknown> } {
  if (!raw || typeof raw !== 'object') throw new Error('empty execute_payment result');

  const asRecord = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

  if (Array.isArray(raw)) {
    const [tag, payload] = raw as [unknown, unknown];
    if (tag === 'Executed') return { outcome: 'executed', receipt: asRecord(payload) };
    if (tag === 'Blocked') return { outcome: 'blocked', blocked: asRecord(payload) };
    throw new Error(`unrecognized PaymentOutcome tuple: ${safeJson(raw)}`);
  }

  const obj = raw as Record<string, unknown>;
  const tag = typeof obj.tag === 'string' ? obj.tag : undefined;
  const executed = obj.Executed as Record<string, unknown> | undefined;
  const blocked = obj.Blocked as Record<string, unknown> | undefined;
  if (executed) return { outcome: 'executed', receipt: asRecord(executed) };
  if (blocked) return { outcome: 'blocked', blocked: asRecord(blocked) };
  if (tag === 'Executed') {
    const val = Array.isArray(obj.values) ? asRecord(obj.values[0]) : {};
    return { outcome: 'executed', receipt: val };
  }
  if (tag === 'Blocked') {
    const val = Array.isArray(obj.values) ? asRecord(obj.values[0]) : {};
    return { outcome: 'blocked', blocked: val };
  }
  // Some SDK versions return { Executed: ... } as first own key.
  const key = Object.keys(obj)[0];
  if (key === 'Executed') return { outcome: 'executed', receipt: asRecord(obj[key]) };
  if (key === 'Blocked') return { outcome: 'blocked', blocked: asRecord(obj[key]) };
  throw new Error(`unrecognized PaymentOutcome: ${safeJson(raw)}`);
}

export interface PasskeyAssertionInput {
  authenticator_data: string;
  client_data_json: string;
  signature: string;
}

export async function executePaymentOnChain(input: {
  invoice: Invoice;
  fxPair: string;
  expectedRate: number;
  tokenContractId: string;
  /** Optional browser-passkey assertion. When omitted the software agent passkey signs. */
  passkeyPublicKeyHex?: string;
  assertion?: PasskeyAssertionInput;
}): Promise<OnChainPaymentResult> {
  const owner = ownerKeypair();
  if (!owner || !isChainEnabled()) throw new Error('chain not configured');
  const passkey = demoPasskey();
  const nonceRaw = await simulateView<bigint>(CONTRACTS.smartAccount, 'nonce');
  const nonce = BigInt(toNum(nonceRaw));
  const amountStroops = BigInt(Math.round(input.invoice.amount * 1e7));
  const rateStroops = BigInt(Math.round(input.expectedRate * 1e7));

  const digest = computePaymentDigest({
    contractId: CONTRACTS.smartAccount,
    to: input.invoice.merchantAddress,
    token: input.tokenContractId,
    amountStroops,
    invoiceIdHex: input.invoice.id,
    fxPair: input.fxPair,
    expectedRate: rateStroops,
    nonce,
  });
  const usingBrowserPasskey = Boolean(input.assertion && input.passkeyPublicKeyHex);
  const assertion = usingBrowserPasskey
    ? input.assertion!
    : createSoftwareAssertion(digest, passkey, process.env.DEMO_PASSKEY_ORIGIN || 'http://localhost:3000');
  const publicKeyHex = usingBrowserPasskey ? input.passkeyPublicKeyHex! : DEPLOYMENTS.passkey.demo.publicKeyHex;

  const args = [
    addrVal(owner.publicKey()),
    addrVal(input.invoice.merchantAddress),
    addrVal(input.tokenContractId),
    i128Val(amountStroops),
    bytesVal(input.invoice.id),
    symVal(input.fxPair),
    i128Val(rateStroops),
    bytesVal(publicKeyHex),
    passkeySignatureVal(assertion),
  ];

  const { hash, result } = await invokeContract<unknown>(CONTRACTS.smartAccount, 'execute_payment', args, owner);
  invalidateChainCache();
  const parsed = parseOutcome(result);
  if (parsed.outcome === 'blocked') {
    return {
      outcome: 'blocked',
      txHash: hash,
      blocked: {
        stage: toNum(parsed.blocked?.stage),
        code: toNum(parsed.blocked?.code),
      },
    };
  }
  return {
    outcome: 'executed',
    txHash: hash,
    nonce: toNum(parsed.receipt?.nonce) || Number(nonce) + 1,
    verifiedRateStroops: String(parsed.receipt?.verified_rate ?? rateStroops),
  };
}

export async function recordSettlementOnChain(input: {
  invoice: Invoice;
  verifiedRate: number;
  localAmount: number;
}): Promise<string> {
  const signer = merchantKeypair(input.invoice.merchantId);
  if (!signer || !isChainEnabled()) throw new Error('chain not configured');
  const token = input.invoice.currency === 'EURC' ? TOKENS.EURC.contractId : TOKENS.USDC.contractId;
  const args = [
    addrVal(input.invoice.merchantAddress),
    bytesVal(input.invoice.id),
    addrVal(CONTRACTS.smartAccount),
    addrVal(token),
    i128Val(Math.round(input.invoice.amount * 1e7)),
    symVal(input.invoice.fxPair),
    i128Val(Math.round(input.verifiedRate * 1e7)),
    symVal(input.invoice.corridor),
    strVal(input.invoice.recipientPhone || ''),
    i128Val(Math.round(input.localAmount * 1e7)),
  ];
  const { hash } = await invokeContract(CONTRACTS.x402Escrow, 'record_settlement', args, signer);
  invalidateChainCache();
  return hash;
}

export async function mintAndDepositUsdc(amount: number): Promise<{ mintTxHash?: string; depositTxHash: string }> {
  const owner = ownerKeypair();
  if (!owner || !isChainEnabled()) throw new Error('chain not configured');
  const stroops = Math.round(amount * 1e7);
  // The demo USDC SAC is issued by the owner account. In SAC, the issuer has an
  // unlimited balance and a transfer from the issuer mints into the recipient —
  // so a single SmartAccount.deposit(owner → vault) is the CCTP "receive" leg.
  // (Calling SAC.mint directly to the issuer account is rejected with #2.)
  const deposit = await invokeContract(
    CONTRACTS.smartAccount,
    'deposit',
    [addrVal(owner.publicKey()), addrVal(TOKENS.USDC.contractId), i128Val(stroops)],
    owner,
  );
  invalidateChainCache();
  return { depositTxHash: deposit.hash };
}

/**
 * Withdraws USDC from SmartAccount to `to`. SmartAccount requires a WebAuthn
 * assertion from a registered passkey over `withdraw_digest(token, amount, to)`;
 * the relayer owner key co-signs and pays fees but cannot move funds alone.
 */
export async function withdrawUsdcFromSmartAccount(amount: number, to: string): Promise<string> {
  const owner = ownerKeypair();
  if (!owner || !isChainEnabled()) throw new Error('chain not configured');
  const stroops = Math.round(amount * 1e7);
  const digestArgs = [addrVal(TOKENS.USDC.contractId), i128Val(stroops), addrVal(to)];
  const res = await invokePasskeyAdmin(
    CONTRACTS.smartAccount,
    'withdraw',
    'withdraw_digest',
    digestArgs,
    (pk, sig) => [addrVal(owner.publicKey()), addrVal(TOKENS.USDC.contractId), i128Val(stroops), addrVal(to), bytesVal(pk), sig],
    owner,
  );
  invalidateChainCache();
  return res.hash;
}

export async function refreshFeedIfStale(pair: string, keepStale = false): Promise<{ refreshed: boolean; feed?: FeedView; txHash?: string }> {
  if (!isChainEnabled()) return { refreshed: false };
  try {
    const raw = await simulateView<Record<string, unknown>>(CONTRACTS.priceGuard, 'get_feed', [symVal(pair)]);
    const feed = parseFeed(pair, raw);
    if (feed.fresh || keepStale) return { refreshed: false, feed };
    const txHash = await pushFeedOnChain(pair, Math.floor(Date.now() / 1000));
    const rawAfter = await simulateView<Record<string, unknown>>(CONTRACTS.priceGuard, 'get_feed', [symVal(pair)]);
    return { refreshed: true, feed: parseFeed(pair, rawAfter), txHash };
  } catch (error) {
    console.error('[chain] refreshFeedIfStale failed:', error);
    return { refreshed: false };
  }
}

export function chainContracts() {
  return { contracts: CONTRACTS, tokens: TOKENS, merchants: MERCHANTS, passkeyPublicKey: DEPLOYMENTS.passkey.demo.publicKeyHex };
}
