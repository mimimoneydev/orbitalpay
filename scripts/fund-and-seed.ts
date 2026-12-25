/**
 * OrbitalPay — fund accounts + seed realistic demo data.
 *
 * Usage: npm run seed            (live seed: also runs one on-chain happy path if needed)
 *        npm run seed -- --no-live   (fund accounts, refresh feeds, skip live payment)
 *
 * What it does:
 *  1. Loads deployments/testnet.json and web/.env.local.
 *  2. Funds any unfunded owner/merchant/supplier/deployer via Friendbot.
 *  3. Creates USDC + EURC trustlines for merchant & supplier if missing.
 *  4. Refreshes stale PriceGuard feeds (and clears the stale-oracle demo flag).
 *  5. Ensures allowlisted merchants are enabled on PolicySigner.
 *  6. Seeds the dashboard: the store already seeds historical invoices/payouts;
 *     if no live on-chain happy-path run exists, it runs one through /api/agent/execute.
 */
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { API_BASE, api, loadWebEnv, log, readManifest, serverReachable, shortHash, type Manifest } from './lib/runtime';

interface StatusResponse {
  chain: { mode: string; healthy: boolean; nonce?: number; escrowTotal?: number; latestLedger?: number };
  policy: { spentToday: number; maxTxAmount: number; dailyLimit: number };
  balances: { USDC: number; EURC: number };
  allowlist: Record<string, boolean>;
  oracle: { staleMode: boolean; feeds: Record<string, { fresh: boolean; median: number }> };
  agentRuns: { scenario: string; status: string; chainMode: string }[];
}

const FRIENDBOT = 'https://friendbot.stellar.org';

async function main() {
  loadWebEnv();
  const manifest = readManifest();
  const horizon = new Horizon.Server(manifest.horizonUrl);
  const chain = await import('../web/src/lib/chain');
  const skipLive = process.argv.includes('--no-live');

  console.log('\n🛰  OrbitalPay seed — Stellar Testnet\n');

  // 1) Fund accounts via Friendbot when needed ---------------------------------
  for (const role of ['owner', 'merchant', 'supplier', 'deployer'] as const) {
    const account = manifest.accounts[role];
    try {
      const acct = await horizon.loadAccount(account.publicKey);
      const native = acct.balances.find((b) => b.asset_type === 'native')?.balance ?? '0';
      log('•', `${role.padEnd(8)} ${account.publicKey.slice(0, 6)}…${account.publicKey.slice(-4)} already funded (${Number(native).toFixed(2)} XLM)`);
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response?.status;
      if (status !== 404) throw error;
      log('→', `${role} unfunded — requesting Friendbot…`);
      const res = await fetch(`${FRIENDBOT}/?addr=${encodeURIComponent(account.publicKey)}`);
      if (!res.ok) {
        const text = await res.text();
        if (!/already|exist/i.test(text)) throw new Error(`Friendbot failed for ${role}: ${res.status} ${text.slice(0, 120)}`);
      }
      log('✓', `${role} funded via Friendbot`);
    }
  }

  // 2) Trustlines for merchant & supplier -------------------------------------
  for (const role of ['merchant', 'supplier'] as const) {
    const kp = Keypair.fromSecret(manifest.accounts[role].secretKey);
    for (const token of [manifest.tokens.USDC, manifest.tokens.EURC]) {
      const acct = await horizon.loadAccount(kp.publicKey());
      const has = acct.balances.some((b) => b.asset_type !== 'native' && 'asset_code' in b && b.asset_code === token.code);
      if (has) {
        log('•', `${role} ${token.code} trustline already exists`);
        continue;
      }
      const asset = new Asset(token.code, token.issuer);
      const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: manifest.networkPassphrase })
        .addOperation(Operation.changeTrust({ asset }))
        .setTimeout(60)
        .build();
      tx.sign(kp);
      await horizon.submitTransaction(tx);
      log('✓', `${role} ${token.code} trustline created`);
    }
  }

  // 3) Refresh stale feeds / clear stale demo flag -----------------------------
  const online = await serverReachable();
  if (online) {
    const res = await api<StatusResponse>('/api/oracle', { method: 'POST', body: JSON.stringify({ stale: false }) });
    if (res.oracle.staleMode) throw new Error('Oracle stale flag did not clear');
    log('✓', 'Stale-oracle demo flag cleared via /api/oracle');
  } else {
    log('!', `Web API not reachable at ${API_BASE} — refreshing feeds directly on-chain (start "npm run dev" for live seeding)`);
  }

  let snapshot = await chain.fetchChainSnapshot(true);
  if (!snapshot) throw new Error('Could not read Soroban Testnet snapshot. Check RPC connectivity and web/.env.local.');
  let refreshed = 0;
  for (const pair of ['USDC_USD', 'EURC_USD', 'USD_UGX', 'USD_KES', 'USD_TZS', 'EURC_UGX']) {
    if (!snapshot.feeds[pair]?.fresh) {
      const hash = await chain.pushFeedOnChain(pair, Math.floor(Date.now() / 1000));
      log('✓', `Refreshed ${pair} feed (${shortHash(hash)})`);
      refreshed += 1;
    }
  }
  if (refreshed === 0) log('•', 'All six oracle feeds are already fresh');
  snapshot = await chain.fetchChainSnapshot(true);

  // 4) Ensure merchant allowlist is enabled on PolicySigner ---------------------
  if (online) {
    const status = await api<StatusResponse>('/api/stellar/status');
    for (const merchant of manifest.merchants) {
      if (status.allowlist[merchant.id] === false) {
        const hash = await chain.setMerchantOnChain(merchant.address, true);
        log('✓', `Allowlisted ${merchant.name} on-chain (${shortHash(hash)})`);
      }
    }
  }

  // 5) Seed realistic live demo data -------------------------------------------
  if (online && !skipLive) {
    const status = await api<StatusResponse>('/api/stellar/status');
    const hasLiveHappy = status.agentRuns.some((r) => r.scenario === 'happy' && r.status === 'completed' && r.chainMode === 'onchain');
    if (hasLiveHappy) {
      log('•', 'Live on-chain happy-path run already exists — skipping duplicate settlement');
    } else {
      log('→', 'Running one live x402 checkout + MTN MoMo payout to seed real receipts…');
      const run = await api<{
        status: string;
        chainMode: string;
        txHash?: string;
        escrowTxHash?: string;
        payout?: { provider: string; localAmount: number; currency: string };
        errorTitle?: string;
      }>('/api/agent/execute', { method: 'POST', body: JSON.stringify({ scenario: 'happy' }) });
      if (run.status !== 'completed') {
        throw new Error(`Seed settlement did not complete: ${run.status} ${run.errorTitle || ''}`);
      }
      log('✓', `Seeded live settlement ${shortHash(run.txHash)} (${run.chainMode})${run.payout ? ` → ${run.payout.provider} ${run.payout.localAmount} ${run.payout.currency}` : ''}`);
      if (run.escrowTxHash) log('✓', `Escrow receipt ${shortHash(run.escrowTxHash)}`);
    }
  } else if (skipLive) {
    log('•', '--no-live supplied — skipping live settlement');
  } else {
    log('!', 'Skipped live settlement seeding because the web API is offline');
  }

  const finalStatus = online ? await api<StatusResponse>('/api/stellar/status') : null;
  console.log('\n── Seed summary ─────────────────────────────────────────────');
  console.log(`Network          ${manifest.network} (${manifest.rpcUrl})`);
  console.log(`Oracle feeds     ${snapshot.feeds.USD_UGX.fresh ? 'fresh' : 'stale'} · USD/UGX ${snapshot.feeds.USD_UGX.median} · EURC/UGX ${snapshot.feeds.EURC_UGX.median}`);
  console.log(`SmartAccount     nonce ${snapshot.nonce} · ${snapshot.balances.USDC.toFixed(2)} USDC · ${snapshot.balances.EURC.toFixed(2)} EURC`);
  console.log(`Escrow receipts  ${snapshot.escrowTotal}`);
  if (finalStatus) {
    console.log(`Policy           cap $${finalStatus.policy.maxTxAmount} · daily $${finalStatus.policy.dailyLimit} · spent $${finalStatus.policy.spentToday}`);
    console.log(`Demo runs        ${finalStatus.agentRuns.length} (${finalStatus.agentRuns.slice(0, 3).map((r) => `${r.scenario}:${r.status}`).join(', ') || 'none'})`);
  }
  console.log('─────────────────────────────────────────────────────────────\n');
}

main().catch((error) => {
  console.error('\n❌ Seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
