import { fetchChainSnapshot, invalidateChainCache, isChainEnabled, markChainUnavailable, mergeSnapshotIntoState, pushFeedOnChain } from './chain';
import { getLiveFeeds } from './oracle-sources';
import { readState, writeState } from './store';
import type { OrbitalState, OrbitalStatus } from './types';

/**
 * Feeds are valid for `maxStalenessSecs` (1 hour by default). To keep the
 * long-running demo healthy without blocking page loads, stale pairs are
 * refreshed on-chain in the background, at most once per minute. EURC/UGX is
 * skipped while the stale-oracle demo switch is armed.
 */
const autoRefreshTracker = globalThis as unknown as {
  __orbitalOracleAuto?: { at: number; running: boolean };
};

function scheduleStaleFeedRefresh(state: OrbitalState): void {
  if (!isChainEnabled()) return;
  const tracker = (autoRefreshTracker.__orbitalOracleAuto ??= { at: 0, running: false });
  if (tracker.running) return;
  const now = Date.now();
  if (now - tracker.at < 60_000) return;
  const stalePairs = Object.entries(state.oracle.feeds)
    .filter(([pair, feed]) => !feed.fresh && !(state.oracle.staleMode && pair === 'EURC_UGX'))
    .map(([pair]) => pair);
  if (stalePairs.length === 0) return;
  tracker.at = now;
  tracker.running = true;
  void (async () => {
    try {
      const live = await getLiveFeeds();
      for (const pair of stalePairs) {
        try {
          await pushFeedOnChain(pair, Math.floor(Date.now() / 1000), live[pair]);
        } catch (error) {
          console.error(`[status] auto-refresh for ${pair} failed:`, error);
          break;
        }
      }
    } finally {
      invalidateChainCache();
      tracker.running = false;
    }
  })();
}

/**
 * Returns the dashboard state, refreshing policy / balances / oracle feeds
 * from Soroban Testnet when the RPC is reachable. Falls back gracefully to the
 * deterministic simulator so the UI never breaks during RPC outages.
 */
export async function getStatus(options: { force?: boolean } = {}): Promise<OrbitalStatus> {
  const state = readState();
  if (isChainEnabled()) {
    const snapshot = await fetchChainSnapshot(Boolean(options.force));
    if (snapshot) {
      mergeSnapshotIntoState(state, snapshot);
      if (state.oracle.staleMode) {
        const feed = state.oracle.feeds['EURC_UGX'];
        if (feed) {
          feed.fresh = false;
          feed.staleMode = true;
          feed.observedAt = Math.floor(Date.now() / 1000) - state.policy.maxStalenessSecs - 180;
        }
      }
      writeState(state);
      scheduleStaleFeedRefresh(state);
    } else {
      markChainUnavailable(state);
      writeState(state);
    }
  } else {
    markChainUnavailable(state, 'CHAIN_MODE=off — simulator active');
    writeState(state);
  }
  return state;
}
