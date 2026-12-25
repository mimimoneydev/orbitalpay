import { NextResponse } from 'next/server';
import { disburseAnchor } from '@/lib/anchor';
import { isChainEnabled, withdrawUsdcFromSmartAccount } from '@/lib/chain';
import { DEPLOYMENTS, merchantById } from '@/lib/deployments';
import { CORRIDORS, feedRate } from '@/lib/format';
import { readState } from '@/lib/store';
import type { CorridorId } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: {
    corridor?: CorridorId;
    phone?: string;
    amountUsdc?: number;
    invoiceId?: string;
    merchantName?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const corridor = body.corridor;
  if (!corridor || !(corridor in CORRIDORS)) {
    return NextResponse.json({ error: 'Unsupported corridor. Use UGX_MTN, UGX_AIRTEL, KES_MPESA or TZS_TIGO.' }, { status: 400 });
  }
  const amount = Number(body.amountUsdc);
  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: 'amountUsdc must be a positive number' }, { status: 400 });
  }
  if (!body.phone) {
    return NextResponse.json({ error: 'phone is required' }, { status: 400 });
  }

  try {
    const state = readState();
    const meta = CORRIDORS[corridor];
    const fxRate = feedRate(state.oracle.feeds, meta.pair);

    // Standalone treasury send: move USDC from SmartAccount to the anchor
    // treasury on-chain (owner-authorized SmartAccount.withdraw), then
    // disburse local currency through the simulated SEP-24 rail. If RPC is
    // offline we debit the simulated balance instead and flag the warning.
    let withdrawTxHash: string | undefined;
    let warning: string | undefined;
    let onchain = false;
    if (isChainEnabled()) {
      try {
        const destination = merchantById(body.merchantName)?.address || DEPLOYMENTS.accounts.merchant.publicKey;
        withdrawTxHash = await withdrawUsdcFromSmartAccount(amount, destination);
        onchain = true;
      } catch (error) {
        warning = `On-chain USDC transfer unavailable (${error instanceof Error ? error.message : String(error)}). Simulated treasury debit used.`;
        console.error('[api/anchor] on-chain withdraw failed, falling back to simulator:', error);
      }
    }

    const payout = disburseAnchor({
      corridor,
      phone: body.phone,
      amountUsdc: amount,
      fxRate,
      invoiceId: body.invoiceId,
      merchantName: body.merchantName,
      debitTreasury: !onchain,
    });
    return NextResponse.json(
      {
        payout,
        withdrawTxHash,
        warning,
        mode: onchain ? 'onchain' : 'simulated',
        sep24: {
          id: payout.id,
          kind: 'withdrawal',
          status: 'completed',
          status_history: payout.webhookEvents,
          amount_in: String(payout.amountUsdc),
          amount_out: String(payout.localAmount),
          amount_fee: String(payout.feeLocal),
          rate: String(payout.fxRate),
          destination: payout.phone,
          external_transaction_id: payout.providerRef,
          message: `SEP-24 withdrawal completed via ${payout.provider}`,
        },
        receipt: {
          receiptId: `RCPT-${payout.providerRef}`,
          corridor,
          provider: payout.provider,
          country: payout.country,
          localAmount: payout.localAmount,
          currency: payout.currency,
          amountUsdc: payout.amountUsdc,
          fxRate: payout.fxRate,
          phone: payout.phone,
          status: payout.status,
          createdAt: payout.createdAt,
          completedAt: payout.completedAt,
          providerRef: payout.providerRef,
        },
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Disbursement failed' }, { status: 400 });
  }
}
