import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { addPasskeyOnChain, isChainEnabled } from '@/lib/chain';
import { appendActivity, appendApiLog, readState, writeState } from '@/lib/store';
import type { PasskeyRecord } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: {
    publicKeyHex?: string;
    label?: string;
    credentialId?: string;
    transports?: string[];
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const publicKeyHex = String(body.publicKeyHex || '').trim().toLowerCase();
  if (!/^04[0-9a-f]{128}$/.test(publicKeyHex)) {
    return NextResponse.json({ error: 'Expected a 65-byte uncompressed P-256 public key (hex, starting with 04)' }, { status: 400 });
  }

  const state = readState();
  const existing = state.passkeys.find((p) => p.publicKeyHex.toLowerCase() === publicKeyHex);
  if (existing) {
    return NextResponse.json({ ...state, passkey: existing, alreadyRegistered: true });
  }

  let txHash: string | undefined;
  let warning: string | undefined;
  let onchain = false;
  if (isChainEnabled()) {
    try {
      txHash = (await addPasskeyOnChain(publicKeyHex)) || undefined;
      onchain = true;
    } catch (error) {
      warning = `On-chain registration failed (${error instanceof Error ? error.message : String(error)}). Passkey stored locally.`;
      console.error('[api/passkey] on-chain add failed:', error);
    }
  } else {
    warning = 'Chain offline — passkey stored in simulator only.';
  }

  const record: PasskeyRecord = {
    id: body.credentialId || `browser-${crypto.randomBytes(8).toString('hex')}`,
    publicKeyHex,
    label: (body.label || 'Browser Passkey').slice(0, 60),
    kind: 'browser',
    credentialId: body.credentialId,
    transports: body.transports,
    addedAt: new Date().toISOString(),
    onchain,
  };
  state.passkeys.push(record);
  appendActivity(state, {
    type: 'passkey',
    title: 'Browser passkey registered',
    detail: `WebAuthn / Touch ID credential ${publicKeyHex.slice(0, 10)}…${publicKeyHex.slice(-6)} added to SmartAccount`,
    status: onchain ? 'success' : 'warning',
    txHash,
  });
  appendApiLog(state, {
    method: 'POST',
    path: '/api/passkey/register',
    status: 201,
    latencyMs: 2400,
    note: 'SmartAccount.add_passkey (owner-authorized)',
  });
  if (!onchain) {
    state.chain = { ...state.chain, healthy: false, mode: 'simulated', error: warning };
  }
  writeState(state);
  return NextResponse.json({ ...state, passkey: record, txHash, warning }, { status: 201 });
}
