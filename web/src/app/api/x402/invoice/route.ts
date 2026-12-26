import { NextResponse } from 'next/server';
import { disburseAnchor } from '@/lib/anchor';
import { isChainEnabled, recordSettlementOnChain } from '@/lib/chain';
import { DEPLOYMENTS, X402_NETWORK } from '@/lib/deployments';
import { appendActivity, appendApiLog, readState, updateState, writeState } from '@/lib/store';
import {
  build402Body,
  buildRequirement,
  createInvoiceInState,
  verifySettlementReceipt,
  x402ResponseHeaders,
} from '@/lib/x402';
import { isX402FacilitatorEnabled, settleX402Payment } from '@/lib/x402-facilitator';
import type { CorridorId, Invoice } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

function paidResource(invoiceId: string) {
  return {
    service: 'orbitalpay-x402-resource',
    invoiceId,
    delivered: true,
    data: {
      computeJob: `gpu-${invoiceId.slice(0, 8)}`,
      region: 'af-east-1',
      status: 'provisioned',
      accessToken: `op_live_${invoiceId.slice(0, 24)}`,
    },
  };
}

function originOf(request: Request): string {
  // Behind a reverse proxy (published demo) the public host arrives in
  // x-forwarded-host; locally it is the Host header. Prefer those over
  // request.url so challengeUrl / payUrl always point at the public origin.
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host')?.trim();
  if (host) {
    const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const proto = forwardedProto || (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? 'http' : 'https');
    return `${proto}://${host}`;
  }
  return new URL(request.url).origin;
}

function challengeUrlFor(request: Request, invoiceId: string): string {
  return `${originOf(request)}/api/x402/invoice?id=${invoiceId}`;
}

function paidResponse(invoice: Invoice, proof: unknown, extraHeaders: Record<string, string> = {}) {
  return NextResponse.json(
    {
      paid: true,
      x402Version: 2,
      network: X402_NETWORK,
      invoice,
      proof,
      resource: paidResource(invoice.id),
    },
    { status: 200, headers: { 'Cache-Control': 'no-store', 'X-Payment-Response': 'settled', ...extraHeaders } },
  );
}

/**
 * Releases the resource after a real x402 exact-scheme payment has been
 * verified and settled by the facilitator. Records the escrow receipt on-chain
 * (best effort) and fires the SEP-24/31 simulator payout for the merchant.
 */
async function finalizeX402Settlement(input: {
  invoiceId: string;
  txHash: string;
  payer?: string;
  proofHeader: string;
}) {
  const state = readState();
  const invoice = state.invoices.find((i) => i.id === input.invoiceId);
  if (!invoice) return undefined;
  invoice.status = 'paid';
  invoice.txHash = input.txHash;
  invoice.payer = input.payer || DEPLOYMENTS.contracts.smartAccount;
  invoice.paymentProof = input.proofHeader;

  try {
    const payout = disburseAnchor({
      corridor: invoice.corridor,
      phone: invoice.recipientPhone,
      amountUsdc: invoice.amount,
      fxRate: invoice.verifiedRate,
      invoiceId: invoice.id,
      merchantName: invoice.merchantName,
      lockRate: true,
    });
    invoice.payoutId = payout.id;
    invoice.localAmount = payout.localAmount;
  } catch (error) {
    console.error('[x402] payout after settlement failed:', error);
  }

  if (isChainEnabled()) {
    try {
      const escrowTxHash = await recordSettlementOnChain({
        invoice,
        verifiedRate: invoice.verifiedRate ?? 0,
        localAmount: invoice.localAmount ?? 0,
      });
      invoice.escrowTxHash = escrowTxHash;
    } catch (error) {
      console.error('[x402] X402Escrow.record_settlement failed (continuing with off-chain receipt):', error);
    }
  }

  updateState((s) => {
    const target = s.invoices.find((i) => i.id === input.invoiceId);
    if (target) {
      target.status = 'paid';
      target.txHash = invoice.txHash;
      target.payer = invoice.payer;
      target.paymentProof = invoice.paymentProof;
      target.payoutId = invoice.payoutId;
      target.localAmount = invoice.localAmount;
      target.escrowTxHash = invoice.escrowTxHash;
    }
    appendApiLog(s, {
      method: 'GET',
      path: `/api/x402/invoice?id=${input.invoiceId.slice(0, 10)}…`,
      status: 200,
      latencyMs: 900,
      invoiceId: input.invoiceId,
      note: `x402 exact payment settled on Stellar • resource released${invoice.escrowTxHash ? ' • escrow receipt recorded' : ''}`,
    });
    appendActivity(s, {
      type: 'payment',
      title: 'x402 invoice settled',
      detail: `${invoice.merchantName} • ${invoice.description} • x402 exact scheme (facilitator-settled)`,
      amount: invoice.amount,
      currency: invoice.currency,
      status: 'success',
      txHash: input.txHash,
    });
  });

  return readState().invoices.find((i) => i.id === input.invoiceId) || invoice;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get('id') || undefined;
  const paymentHeader = request.headers.get('payment-signature') || request.headers.get('x-payment');
  const settlementHeader = request.headers.get('x-orbital-settlement');

  // -------------------------------------------------------------------------
  // 1) Standard x402 exact-scheme payment (PAYMENT-SIGNATURE / X-PAYMENT)
  // -------------------------------------------------------------------------
  if (paymentHeader) {
    if (!id) {
      return NextResponse.json(
        { x402Version: 2, error: 'Missing invoice id — x402 payments must target /api/x402/invoice?id=<invoice_id>', accepts: [] },
        { status: 400 },
      );
    }
    const state = readState();
    const invoice = state.invoices.find((i) => i.id === id);
    if (!invoice) {
      return NextResponse.json({ x402Version: 2, error: 'Invoice not found', accepts: [] }, { status: 404 });
    }
    const requirement = buildRequirement(invoice);
    const resourceUrl = challengeUrlFor(request, invoice.id);

    if (invoice.status === 'paid') {
      appendApiLog(state, {
        method: 'GET',
        path: `/api/x402/invoice?id=${invoice.id.slice(0, 10)}…`,
        status: 402,
        latencyMs: 40,
        invoiceId: invoice.id,
        note: 'x402 payment rejected • invoice already settled (replay protection)',
      });
      writeState(state);
      return NextResponse.json(build402Body(invoice, requirement, 'Invoice already settled — do not pay again', resourceUrl), {
        status: 402,
        headers: x402ResponseHeaders(invoice, requirement, resourceUrl),
      });
    }

    if (!isX402FacilitatorEnabled()) {
      return NextResponse.json(build402Body(invoice, requirement, 'x402 facilitator is not configured on this server', resourceUrl), {
        status: 503,
        headers: x402ResponseHeaders(invoice, requirement, resourceUrl),
      });
    }

    const settlement = await settleX402Payment(paymentHeader, requirement);
    if (!settlement.ok || !settlement.txHash) {
      appendApiLog(state, {
        method: 'GET',
        path: `/api/x402/invoice?id=${invoice.id.slice(0, 10)}…`,
        status: 402,
        latencyMs: 420,
        invoiceId: invoice.id,
        note: `x402 payment rejected • ${settlement.error || 'verification failed'}`,
      });
      writeState(state);
      return NextResponse.json(
        build402Body(invoice, requirement, settlement.error || 'Payment verification failed', resourceUrl),
        {
          status: 402,
          headers: x402ResponseHeaders(invoice, requirement, resourceUrl, settlement.responseHeader ? { 'PAYMENT-RESPONSE': settlement.responseHeader } : {}),
        },
      );
    }

    const updated = await finalizeX402Settlement({
      invoiceId: invoice.id,
      txHash: settlement.txHash,
      payer: settlement.payer,
      proofHeader: paymentHeader,
    });
    return paidResponse(updated || invoice, { scheme: 'exact', network: X402_NETWORK, transaction: settlement.txHash, payer: settlement.payer }, {
      'PAYMENT-RESPONSE': settlement.responseHeader || '',
    });
  }

  // -------------------------------------------------------------------------
  // 2) Guarded-lane settlement receipt (SmartAccount payment already settled)
  // -------------------------------------------------------------------------
  if (settlementHeader) {
    const state = readState();
    const result = verifySettlementReceipt(state, settlementHeader, id);
    if (!result.ok) {
      appendApiLog(state, {
        method: 'GET',
        path: `/api/x402/invoice${id ? `?id=${id.slice(0, 10)}…` : ''}`,
        status: result.status,
        latencyMs: 46,
        invoiceId: id || result.invoice?.id,
        note: `Settlement receipt rejected • ${result.error}`,
      });
      writeState(state);
      const invoice = result.invoice || state.invoices.find((i) => i.id === id);
      if (invoice) {
        const req = buildRequirement(invoice);
        const resourceUrl = challengeUrlFor(request, invoice.id);
        return NextResponse.json(build402Body(invoice, req, result.error, resourceUrl), {
          status: result.status,
          headers: x402ResponseHeaders(invoice, req, resourceUrl),
        });
      }
      return NextResponse.json({ x402Version: 2, error: result.error, accepts: [] }, { status: result.status });
    }
    appendApiLog(state, {
      method: 'GET',
      path: `/api/x402/invoice?id=${result.invoice.id.slice(0, 10)}…`,
      status: 200,
      latencyMs: 58,
      invoiceId: result.invoice.id,
      note: 'Guarded SmartAccount settlement receipt verified • resource released',
    });
    writeState(state);
    return paidResponse(result.invoice, { scheme: 'orbital-guarded', transaction: result.invoice.txHash, receipt: result.receipt });
  }

  // -------------------------------------------------------------------------
  // 3) Existing invoice → 402 challenge
  // -------------------------------------------------------------------------
  if (id) {
    const state = readState();
    const invoice = state.invoices.find((i) => i.id === id);
    if (!invoice) {
      return NextResponse.json({ x402Version: 2, error: 'Invoice not found', accepts: [] }, { status: 404 });
    }
    const requirement = buildRequirement(invoice);
    const resourceUrl = challengeUrlFor(request, invoice.id);
    const error =
      invoice.status === 'paid'
        ? 'Invoice already settled — present the settlement receipt or do not pay again'
        : 'Payment required — sign an x402 exact-scheme transfer and retry with PAYMENT-SIGNATURE';
    appendApiLog(state, {
      method: 'GET',
      path: `/api/x402/invoice?id=${invoice.id.slice(0, 10)}…`,
      status: 402,
      latencyMs: 38 + Math.floor(Math.random() * 20),
      invoiceId: invoice.id,
      note: invoice.status === 'paid' ? 'Replay blocked without settlement proof' : 'Payment Required challenge issued',
    });
    writeState(state);
    return NextResponse.json(build402Body(invoice, requirement, error, resourceUrl), {
      status: 402,
      headers: x402ResponseHeaders(invoice, requirement, resourceUrl),
    });
  }

  // -------------------------------------------------------------------------
  // 4) No id → create a fresh invoice and challenge the caller
  // -------------------------------------------------------------------------
  const amount = Number(url.searchParams.get('amount') || '18.5');
  const currency = url.searchParams.get('currency') === 'EURC' ? 'EURC' : 'USDC';
  const corridor = (url.searchParams.get('corridor') as CorridorId) || undefined;
  const merchantId = url.searchParams.get('merchant') || undefined;
  const memo = url.searchParams.get('memo') || undefined;
  const phone = url.searchParams.get('phone') || undefined;

  if (!Number.isFinite(amount) || amount < 0.01 || amount > 100_000) {
    return NextResponse.json({ x402Version: 2, error: 'Invalid amount', accepts: [] }, { status: 400 });
  }

  let created: ReturnType<typeof createInvoiceInState> | undefined;
  let stateError: string | undefined;
  updateState((state) => {
    try {
      created = createInvoiceInState(state, { amount, currency, corridor, merchantId, memo, recipientPhone: phone });
      appendApiLog(state, {
        method: 'GET',
        path: `/api/x402/invoice?amount=${amount}&currency=${currency}`,
        status: 402,
        latencyMs: 44 + Math.floor(Math.random() * 20),
        invoiceId: created.invoice.id,
        note: 'Payment Required challenge issued',
      });
    } catch (error) {
      stateError = error instanceof Error ? error.message : String(error);
    }
  });
  if (stateError || !created) {
    return NextResponse.json({ x402Version: 2, error: stateError || 'Unable to create invoice', accepts: [] }, { status: 400 });
  }
  const resourceUrl = challengeUrlFor(request, created.invoice.id);
  return NextResponse.json(build402Body(created.invoice, created.requirement, undefined, resourceUrl), {
    status: 402,
    headers: x402ResponseHeaders(created.invoice, created.requirement, resourceUrl),
  });
}

export async function POST(request: Request) {
  let body: {
    merchantId?: string;
    amount?: number;
    currency?: 'USDC' | 'EURC';
    description?: string;
    corridor?: CorridorId;
    recipientPhone?: string;
    memo?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  let created: ReturnType<typeof createInvoiceInState> | undefined;
  let stateError: string | undefined;
  updateState((state) => {
    try {
      created = createInvoiceInState(state, {
        merchantId: body.merchantId,
        amount: Number(body.amount),
        currency: body.currency,
        description: body.description || body.memo,
        corridor: body.corridor,
        recipientPhone: body.recipientPhone,
      });
      appendApiLog(state, {
        method: 'POST',
        path: '/api/x402/invoice',
        status: 201,
        latencyMs: 52,
        invoiceId: created.invoice.id,
        note: 'Invoice created (merchant API)',
      });
    } catch (error) {
      stateError = error instanceof Error ? error.message : String(error);
    }
  });
  if (stateError || !created) {
    return NextResponse.json({ error: stateError || 'Unable to create invoice' }, { status: 400 });
  }

  const origin = originOf(request);
  const challengeUrl = `${origin}/api/x402/invoice?id=${created.invoice.id}`;
  return NextResponse.json(
    {
      invoice: created.invoice,
      paymentRequirements: created.requirement,
      challengeUrl,
      payUrl: `${origin}/pay/${created.invoice.id}`,
      curl: `curl -i "${challengeUrl}"`,
      x402: {
        x402Version: 2,
        network: X402_NETWORK,
        accepts: [created.requirement],
        contracts: DEPLOYMENTS.contracts,
        facilitator: 'self-hosted @x402/stellar exact scheme (Stellar Testnet)',
      },
    },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
}
