import { NextResponse } from 'next/server';
import { isChainEnabled, pushAllLiveFeeds, setStaleModeOnChain } from '@/lib/chain';
import { FEED_ORDER } from '@/lib/format';
import { appendActivity, appendApiLog, readState, writeState } from '@/lib/store';
import { getStatus } from '@/lib/status';
import type { OrbitalState } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

function applyStaleOverlay(state: OrbitalState, stale: boolean) {
  state.oracle.staleMode = stale;
  const feed = state.oracle.feeds['EURC_UGX'];
  if (feed) {
    feed.fresh = !stale;
    feed.staleMode = stale;
    feed.observedAt = stale
      ? Math.floor(Date.now() / 1000) - state.policy.maxStalenessSecs - 180
      : Math.floor(Date.now() / 1000);
  }
}

export async function POST(request: Request) {
  let body: { stale?: boolean; refreshAll?: boolean };
  try {
    body = (await request.json()) as { stale?: boolean; refreshAll?: boolean };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const state = readState();
  const now = Math.floor(Date.now() / 1000);

  // -------------------------------------------------------------------------
  // Refresh every oracle pair (keeps EURC/UGX stale if the attack switch is on)
  // -------------------------------------------------------------------------
  if (body.refreshAll) {
    let txHashes: string[] = [];
    let warning: string | undefined;
    let chainOk = isChainEnabled();
    const keepStale = state.oracle.staleMode;
    let liveFeeds: Awaited<ReturnType<typeof pushAllLiveFeeds>>['feeds'] | undefined;

    if (chainOk) {
      try {
        const pushed = await pushAllLiveFeeds(keepStale);
        txHashes = pushed.txHashes;
        liveFeeds = pushed.feeds;
      } catch (error) {
        chainOk = false;
        warning = `On-chain feed refresh failed (${error instanceof Error ? error.message : String(error)}). Local feeds refreshed only.`;
        console.error('[api/oracle] refreshAll failed:', error);
      }
    }

    for (const pair of FEED_ORDER) {
      const stale = keepStale && pair === 'EURC_UGX';
      const observedAt = stale ? now - state.policy.maxStalenessSecs - 180 : now;
      const feed = state.oracle.feeds[pair];
      const live = liveFeeds?.[pair];
      if (feed) {
        feed.fresh = !stale;
        feed.staleMode = stale;
        feed.observedAt = observedAt;
        if (live) {
          feed.reflector = live.reflector / 1e7;
          feed.redstone = live.redstone / 1e7;
          feed.median = (live.reflector + live.redstone) / 2 / 1e7;
          feed.deviationBps = Math.round((Math.abs(live.reflector - live.redstone) / ((live.reflector + live.redstone) / 2)) * 10_000);
        }
      }
      if (live) {
        state.oracle.sources = state.oracle.sources || {};
        state.oracle.sources[pair] = { ...live.sources, live: live.live };
      }
    }
    state.oracle.lastRefreshAt = new Date().toISOString();

    appendActivity(state, {
      type: 'oracle',
      title: 'Oracle feeds refreshed',
      detail: `${txHashes.length} Reflector + FX reference pairs pushed to PriceGuard${keepStale ? ' • EURC/UGX kept stale by demo switch' : ''}${warning ? ' (simulator)' : ''}`,
      status: chainOk ? 'success' : 'warning',
      txHash: txHashes[txHashes.length - 1],
    });
    appendApiLog(state, {
      method: 'POST',
      path: '/api/oracle',
      status: 200,
      latencyMs: 3200 + txHashes.length * 2500,
      note: `Oracle refresh (${txHashes.length} pairs${keepStale ? ', stale attack kept armed' : ''})`,
    });

    if (!chainOk) {
      state.chain = { ...state.chain, healthy: false, mode: 'simulated', error: warning || 'Simulator mode' };
      writeState(state);
      return NextResponse.json({ ...state, txHashes, warning });
    }
    writeState(state);
    const status = await getStatus({ force: true });
    return NextResponse.json({ ...status, txHashes, warning });
  }

  // -------------------------------------------------------------------------
  // Toggle stale-oracle demo flag (ages / restores EURC/UGX only)
  // -------------------------------------------------------------------------
  const stale = Boolean(body.stale);
  let txHash: string | undefined;
  let warning: string | undefined;
  let chainOk = isChainEnabled();
  if (chainOk) {
    try {
      txHash = await setStaleModeOnChain(stale);
    } catch (error) {
      chainOk = false;
      warning = `On-chain feed update failed (${error instanceof Error ? error.message : String(error)}). Simulator flag toggled only.`;
      console.error('[api/oracle] update failed:', error);
    }
  }

  applyStaleOverlay(state, stale);
  appendActivity(state, {
    type: 'oracle',
    title: stale ? 'Stale oracle attack simulated' : 'EURC/UGX oracle feeds restored',
    detail: stale
      ? 'EURC/UGX observations aged beyond the freshness window • USD/UGX stays healthy for the happy path'
      : 'Fresh Reflector + FX reference observations pushed to PriceGuard',
    status: stale ? 'warning' : 'success',
    txHash,
  });
  appendApiLog(state, {
    method: 'POST',
    path: '/api/oracle',
    status: 200,
    latencyMs: 3200,
    note: stale ? 'EURC/UGX feed aged (demo switch)' : 'EURC/UGX feed refreshed',
  });

  if (!chainOk) {
    state.chain = { ...state.chain, healthy: false, mode: 'simulated', error: warning || 'Simulator mode' };
    writeState(state);
    return NextResponse.json({ ...state, txHash, warning });
  }

  writeState(state);
  const status = await getStatus({ force: true });
  return NextResponse.json({ ...status, txHash, warning });
}
