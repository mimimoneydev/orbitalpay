/**
 * Passkey-signed on-chain admin seeding used by `scripts/deploy-testnet.sh`
 * (and safe to re-run after a deployment).
 *
 * PolicySigner and PriceGuard require a WebAuthn assertion from the demo admin
 * passkey for every allowlist / feed update. The relayer owner key only pays
 * fees. This script reads `web/.env.local`, allowlists the demo merchants and
 * pushes live oracle quotes (Reflector on-chain oracles + FX references).
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadWebEnv, ROOT, log } from './lib/runtime';

async function main() {
  loadWebEnv();
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'deployments', 'testnet.json'), 'utf8')) as {
    merchants: { name: string; address: string }[];
  };
  const { setMerchantOnChain, pushAllLiveFeeds } = await import('../web/src/lib/chain');

  for (const merchant of manifest.merchants) {
    const hash = await setMerchantOnChain(merchant.address, true);
    log('✓', `allowlisted ${merchant.name} — tx ${hash.slice(0, 12)}…`);
  }

  const { txHashes, feeds } = await pushAllLiveFeeds(false);
  log('✓', `pushed ${txHashes.length} live oracle feeds on-chain (last tx ${txHashes[txHashes.length - 1]?.slice(0, 12)}…)`);
  for (const [pair, feed] of Object.entries(feeds)) {
    log(' ', `${pair}: ${feed.live ? 'live' : 'fallback'} · ${(feed.reflector / 1e7).toFixed(4)} / ${(feed.redstone / 1e7).toFixed(4)} · ${feed.sources.reflector}`);
  }
}

main().catch((error) => {
  console.error('admin-seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
