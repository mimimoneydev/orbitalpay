import { NextResponse } from 'next/server';
import { DEPLOYMENTS } from '@/lib/deployments';
import { CORRIDORS, pairFor } from '@/lib/format';
import {
  getSmartAccountNonce,
  isChainEnabled,
  isPasskeyRegistered,
  refreshFeedIfStale,
  tokenContractFor,
} from '@/lib/chain';
import { computePaymentDigest } from '@/lib/passkey-crypto';
import { runAgent } from '@/lib/agent-engine';
import { appendApiLog, readState, writeState } from '@/lib/store';
import { createInvoiceInState, defaultPhoneFor, normalizePhone } from '@/lib/x402';
import type { CorridorId } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const HEX_RE = /^[0-9a-f]+$/i;

function validateAssertion(input: unknown): { authenticator_data: string; client_data_json: string; signature: string } | null {
  if (!input || typeof input !== 'object') return null;
  const a = input as Record<string, unknown>;
  const auth = String(a.authenticator_data || '');
  const client = String(a.client_data_json || '');
  const sig = String(a.signature || '');
  if (!HEX_RE.test(auth) || auth.length % 2 !== 0 || auth.length < 74 || auth.length > 2048) return null;
  if (!HEX_RE.test(client) || client.length % 2 !== 0 || client.length < 2 || client.length > 4096) return null;
  if (!HEX_RE.test(sig) || sig.length !== 128) return null;
  return { authenticator_data: auth, client_data_json: client, signature: sig };
}

/**
 * Browser-passkey checkout, step 1 — prepare.
 *
 * Creates a real x402 invoice, refreshes the oracle pair, reads the on-chain
 * nonce and returns the exact 32-byte digest the browser authenticator must
 * sign as its WebAuthn challenge.
 */
async function prepare(body: Record<string, unknown>) {
  if (!isChainEnabled()) {
    return NextResponse.json({ error: 'Soroban Testnet is not configured (CHAIN_MODE or keys missing)' }, { status: 503 });
  }
  const publicKeyHex = String(body.passkeyPublicKeyHex || '').trim().toLowerCase();
  if (!/^04[0-9a-f]{128}$/.test(publicKeyHex)) {
    return NextResponse.json({ error: 'Invalid P-256 passkey public key' }, { status: 400 });
  }
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount < 0.01 || amount > 100_000) {
    return NextResponse.json({ error: 'Amount must be between 0.01 and 100,000' }, { status: 400 });
  }

  const state = readState();
  const record = state.passkeys.find((p) => p.publicKeyHex.toLowerCase() === publicKeyHex);
  if (!record) {
    return NextResponse.json({ error: 'This passkey is not registered in the dashboard. Create it in Passkey Wallet first.' }, { status: 400 });
  }
  if (!record.onchain) {
    return NextResponse.json({ error: 'This passkey is stored locally but was not registered on-chain. Try adding it again.' }, { status: 400 });
  }
  const registered = await isPasskeyRegistered(publicKeyHex);
  if (!registered) {
    return NextResponse.json({ error: 'SmartAccount.is_passkey returned false — this passkey is not registered on-chain.' }, { status: 400 });
  }

  const currency: 'USDC' | 'EURC' = body.currency === 'EURC' ? 'EURC' : 'USDC';
  let corridor: CorridorId = (body.corridor as CorridorId) || 'UGX_MTN';
  if (!(corridor in CORRIDORS)) corridor = 'UGX_MTN';
  if (currency === 'EURC' && !corridor.startsWith('UGX')) corridor = 'UGX_MTN';
  const pair = pairFor(currency, corridor);

  // Make sure the FX quote is fresh before hashing it into the signed digest.
  const keepStale = state.oracle.staleMode && pair === 'EURC_UGX';
  const refreshed = await refreshFeedIfStale(pair, keepStale);
  if (refreshed.feed) state.oracle.feeds[pair] = refreshed.feed;

  const { invoice } = createInvoiceInState(state, {
    merchantId: String(body.merchantId || 'kampala-cloud'),
    amount,
    currency,
    corridor,
    recipientPhone: normalizePhone(String(body.recipientPhone || body.phone || defaultPhoneFor(corridor))),
    description: String(body.memo || body.description || 'Browser passkey checkout'),
  });

  const feed = state.oracle.feeds[invoice.fxPair];
  const expectedRate = feed?.median ?? invoice.verifiedRate ?? 1;
  const nonce = await getSmartAccountNonce();
  const tokenContractId = tokenContractFor(currency);
  const amountStroops = BigInt(Math.round(invoice.amount * 1e7));
  const expectedRateStroops = BigInt(Math.round(expectedRate * 1e7));
  const digest = computePaymentDigest({
    contractId: DEPLOYMENTS.contracts.smartAccount,
    to: invoice.merchantAddress,
    token: tokenContractId,
    amountStroops,
    invoiceIdHex: invoice.id,
    fxPair: invoice.fxPair,
    expectedRate: expectedRateStroops,
    nonce: BigInt(nonce),
  });

  invoice.verifiedRate = expectedRate;
  appendApiLog(state, {
    method: 'POST',
    path: '/api/agent/browser-payment',
    status: 200,
    latencyMs: 380,
    invoiceId: invoice.id,
    note: `Prepared browser-passkey digest for ${record.label}`,
  });
  writeState(state);

  return NextResponse.json(
    {
      invoice,
      digestHex: digest.toString('hex'),
      nonce,
      fxPair: invoice.fxPair,
      expectedRate,
      amountStroops: amountStroops.toString(),
      tokenContractId,
      passkeyPublicKeyHex: publicKeyHex,
      passkeyLabel: record.label,
      oracleFresh: Boolean(feed?.fresh) && !keepStale,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * Browser-passkey checkout, step 2 — submit.
 *
 * Accepts the WebAuthn assertion produced by the browser authenticator and
 * runs the standard agent settlement loop with that assertion (no software
 * passkey fallback; a bad signature fails loudly instead of simulating).
 */
async function submit(body: Record<string, unknown>) {
  const invoiceId = String(body.invoiceId || '');
  const publicKeyHex = String(body.passkeyPublicKeyHex || '').trim().toLowerCase();
  const assertion = validateAssertion(body.assertion);
  if (!/^[0-9a-f]{64}$/i.test(invoiceId)) {
    return NextResponse.json({ error: 'invoiceId must be a 32-byte hex invoice id' }, { status: 400 });
  }
  if (!/^04[0-9a-f]{128}$/.test(publicKeyHex)) {
    return NextResponse.json({ error: 'Invalid P-256 passkey public key' }, { status: 400 });
  }
  if (!assertion) {
    return NextResponse.json({ error: 'Malformed WebAuthn assertion (expected hex authenticator_data, client_data_json and 64-byte signature)' }, { status: 400 });
  }

  const state = readState();
  const invoice = state.invoices.find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (invoice.status !== 'open') {
    return NextResponse.json({ error: 'Invoice is not open (it may already be settled)' }, { status: 409 });
  }
  const record = state.passkeys.find((p) => p.publicKeyHex.toLowerCase() === publicKeyHex);
  if (!record || !record.onchain) {
    return NextResponse.json({ error: 'Passkey is not registered on-chain' }, { status: 400 });
  }

  const run = await runAgent({
    scenario: 'custom',
    invoiceId,
    passkeyPublicKeyHex: publicKeyHex,
    browserAssertion: assertion,
    memo: invoice.description,
  });
  return NextResponse.json(run, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  try {
    if (body.action === 'prepare') return await prepare(body);
    if (body.action === 'submit') return await submit(body);
    return NextResponse.json({ error: 'action must be "prepare" or "submit"' }, { status: 400 });
  } catch (error) {
    console.error('[api/agent/browser-payment] failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Browser passkey payment failed' },
      { status: 500 },
    );
  }
}
