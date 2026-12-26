import { NextResponse } from 'next/server';
import { publicOrigin, shareQuery } from '@/lib/public-url';
import { DEPLOYMENTS, X402_NETWORK } from '@/lib/deployments';
import { readState } from '@/lib/store';
import { buildRequirement } from '@/lib/x402';
import type { OrbitalState } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function publicInvoice(state: OrbitalState, id: string) {
  const invoice = state.invoices.find((i) => i.id === id);
  if (!invoice) return null;
  const payout = state.payouts.find((p) => p.id === invoice.payoutId || p.invoiceId === invoice.id);
  return {
    id: invoice.id,
    merchantId: invoice.merchantId,
    merchantName: invoice.merchantName,
    merchantAddress: invoice.merchantAddress,
    amount: invoice.amount,
    currency: invoice.currency,
    usdAmount: invoice.usdAmount,
    description: invoice.description,
    corridor: invoice.corridor,
    fxPair: invoice.fxPair,
    verifiedRate: invoice.verifiedRate,
    localAmount: invoice.localAmount,
    status: invoice.status,
    createdAt: invoice.createdAt,
    txHash: invoice.txHash,
    escrowTxHash: invoice.escrowTxHash,
    payer: invoice.payer,
    demo: invoice.demo ?? false,
    payout: payout
      ? {
          provider: payout.provider,
          status: payout.status,
          localAmount: payout.localAmount,
          currency: payout.currency,
          providerRef: payout.providerRef,
        }
      : null,
  };
}

/**
 * Public invoice view used by the shareable `/pay/<id>` checkout page.
 * Returns no recipient phone numbers or secrets — only what a payer needs.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const state = readState();
  const invoice = state.invoices.find((i) => i.id === id);
  if (!invoice) {
    return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  }
  const origin = publicOrigin(request);
  const requirement = buildRequirement(invoice);
  return NextResponse.json(
    {
      invoice: publicInvoice(state, id),
      x402: {
        version: 2,
        network: X402_NETWORK,
        scheme: 'exact',
        challengeUrl: `${origin}/api/x402/invoice?id=${invoice.id}${shareQuery('&')}`,
        payUrl: `${origin}/pay/${invoice.id}${shareQuery()}`,
        requirement,
        asset: DEPLOYMENTS.tokens[invoice.currency],
        facilitator: 'self-hosted @x402/stellar exact scheme (Stellar Testnet)',
      },
      settlement: {
        guardedLane: 'OrbitalPay agent pays through SmartAccount (PriceGuard + PolicySigner + passkey) and releases the resource with X-ORBITAL-SETTLEMENT.',
        standardLane: 'Any x402 client can pay with PAYMENT-SIGNATURE; the facilitator verifies and settles the signed Soroban transfer.',
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
