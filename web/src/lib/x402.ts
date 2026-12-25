import crypto from 'node:crypto';
import { DEPLOYMENTS, MERCHANTS, X402_NETWORK, merchantById } from './deployments';
import { CORRIDORS, feedRate, localAmountFor, pairFor, roundLocal } from './format';
import type { CorridorId, Invoice, OrbitalState, X402Requirement } from './types';

export interface CreateInvoiceInput {
  merchantId?: string;
  amount: number;
  currency?: 'USDC' | 'EURC';
  description?: string;
  corridor?: CorridorId;
  recipientPhone?: string;
  memo?: string;
}

export interface CreatedInvoice {
  invoice: Invoice;
  requirement: X402Requirement;
}

export function defaultPhoneFor(corridor: CorridorId): string {
  switch (corridor) {
    case 'UGX_MTN':
      return '+256770000123';
    case 'UGX_AIRTEL':
      return '+256700000456';
    case 'KES_MPESA':
      return '+254712345678';
    case 'TZS_TIGO':
      return '+255700000123';
  }
}

/**
 * Builds an x402 v2 exact-scheme payment requirement on Stellar Testnet.
 * `amount` is in stroops (7 decimals); `asset` is the SEP-41 contract ID of
 * the invoice currency (demo USDC / EURC SAC). Any x402 client can pay this
 * by signing a Soroban `transfer(payer → payTo, amount)` authorization.
 */
export function buildRequirement(invoice: Invoice): X402Requirement {
  const asset = invoice.currency === 'EURC' ? DEPLOYMENTS.tokens.EURC.contractId : DEPLOYMENTS.tokens.USDC.contractId;
  return {
    scheme: 'exact',
    network: X402_NETWORK,
    asset,
    amount: String(Math.round(invoice.amount * 1e7)),
    payTo: invoice.merchantAddress,
    maxTimeoutSeconds: 300,
    extra: { areFeesSponsored: true },
  };
}

/**
 * Creates a new HTTP 402 invoice inside an already-loaded state object.
 * The caller is responsible for persisting the state.
 */
export function createInvoiceInState(state: OrbitalState, input: CreateInvoiceInput): CreatedInvoice {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount < 0.01) throw new Error('Invoice amount must be at least 0.01');
  if (amount > 100_000) throw new Error('Invoice amount exceeds the demo limit');

  const currency = input.currency === 'EURC' ? 'EURC' : 'USDC';
  const merchant = merchantById(input.merchantId) || MERCHANTS[0];
  let corridor: CorridorId = input.corridor || merchant.corridor;
  // EURC local payout feeds are modelled for Uganda (EURC/UGX).
  if (currency === 'EURC' && !corridor.startsWith('UGX')) corridor = 'UGX_MTN';
  const meta = CORRIDORS[corridor];
  const fxPair = pairFor(currency, corridor);
  const fxRate = feedRate(state.oracle.feeds, fxPair);
  const usdRate = currency === 'EURC' ? feedRate(state.oracle.feeds, 'EURC_USD') : feedRate(state.oracle.feeds, 'USDC_USD');
  const usdAmount = Number((amount * usdRate).toFixed(2));
  const localAmount = localAmountFor(amount, fxRate, meta.fiatDecimals);
  const id = crypto
    .createHash('sha256')
    .update(`orbitalpay:x402:${Date.now()}:${crypto.randomBytes(16).toString('hex')}`)
    .digest('hex');

  const invoice: Invoice = {
    id,
    merchantId: merchant.id,
    merchantName: merchant.name,
    merchantAddress: merchant.address,
    amount: Number(amount.toFixed(2)),
    currency,
    usdAmount,
    description: (input.description || input.memo || `${merchant.name} — x402 API settlement`).slice(0, 140),
    resource: `/api/x402/invoice?id=${id}`,
    corridor,
    recipientPhone: normalizePhone(input.recipientPhone || defaultPhoneFor(corridor)),
    status: 'open',
    createdAt: new Date().toISOString(),
    fxPair,
    verifiedRate: fxRate,
    localAmount,
  };

  state.invoices.unshift(invoice);
  state.invoices = state.invoices.slice(0, 60);
  return { invoice, requirement: buildRequirement(invoice) };
}

export function normalizePhone(raw: string): string {
  const trimmed = raw.trim().replace(/[\s()-]/g, '');
  if (trimmed.startsWith('+')) return '+' + trimmed.slice(1).replace(/\D/g, '');
  return '+' + trimmed.replace(/\D/g, '');
}

export function isValidPhone(phone: string): boolean {
  return /^\+[1-9]\d{8,14}$/.test(phone);
}

/**
 * Guarded-lane settlement receipt. The autonomous agent settles the invoice
 * through SmartAccount (PriceGuard → PolicySigner → passkey) instead of a
 * second x402 transfer, then presents this receipt to release the resource.
 * It is NOT an x402 payment proof — standard x402 clients use PAYMENT-SIGNATURE.
 */
export interface SettlementReceiptPayload {
  v: 1;
  invoiceId: string;
  txHash?: string;
  escrowTxHash?: string;
  payer?: string;
}

export function encodeSettlementReceipt(invoice: Invoice): string {
  const receipt: SettlementReceiptPayload = {
    v: 1,
    invoiceId: invoice.id,
    txHash: invoice.txHash,
    escrowTxHash: invoice.escrowTxHash,
    payer: invoice.payer || DEPLOYMENTS.contracts.smartAccount,
  };
  return Buffer.from(JSON.stringify(receipt), 'utf8').toString('base64');
}

export function decodeSettlementReceipt(header: string): SettlementReceiptPayload | null {
  try {
    const json = Buffer.from(header.trim(), 'base64').toString('utf8');
    const parsed = JSON.parse(json) as SettlementReceiptPayload;
    if (!parsed || parsed.v !== 1 || !parsed.invoiceId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export type SettlementVerifyResult =
  | { ok: true; invoice: Invoice; receipt: SettlementReceiptPayload }
  | { ok: false; status: number; error: string; invoice?: Invoice };

export function verifySettlementReceipt(
  state: OrbitalState,
  header: string,
  expectedInvoiceId?: string,
): SettlementVerifyResult {
  const receipt = decodeSettlementReceipt(header);
  if (!receipt) return { ok: false, status: 400, error: 'Malformed X-ORBITAL-SETTLEMENT header' };
  if (expectedInvoiceId && expectedInvoiceId !== receipt.invoiceId) {
    return { ok: false, status: 402, error: 'Settlement receipt is for a different invoice' };
  }
  const invoice = state.invoices.find((i) => i.id === receipt.invoiceId);
  if (!invoice) return { ok: false, status: 404, error: 'Unknown invoice' };
  if (invoice.status !== 'paid') {
    return { ok: false, status: 402, error: 'Invoice has not been settled on-ledger', invoice };
  }
  if (receipt.txHash && invoice.txHash && receipt.txHash !== invoice.txHash) {
    return { ok: false, status: 402, error: 'Settlement receipt does not match the settled transaction', invoice };
  }
  return { ok: true, invoice, receipt };
}

export function buildPaymentRequired(invoice: Invoice, requirement: X402Requirement, error?: string, resourceUrl?: string) {
  return {
    x402Version: 2 as const,
    error: error || 'Payment required — sign an x402 exact-scheme transfer and retry with PAYMENT-SIGNATURE',
    resource: {
      url: resourceUrl || invoice.resource,
      description: invoice.description,
      mimeType: 'application/json',
    },
    accepts: [requirement],
  };
}

export function build402Body(invoice: Invoice, requirement: X402Requirement, error?: string, resourceUrl?: string) {
  return {
    ...buildPaymentRequired(invoice, requirement, error, resourceUrl),
    invoice: {
      id: invoice.id,
      merchantId: invoice.merchantId,
      merchantName: invoice.merchantName,
      amount: invoice.amount,
      currency: invoice.currency,
      usdAmount: invoice.usdAmount,
      description: invoice.description,
      corridor: invoice.corridor,
      fxPair: invoice.fxPair,
      localAmount: invoice.localAmount,
      expiresAt: new Date(new Date(invoice.createdAt).getTime() + 300_000).toISOString(),
    },
  };
}

export function x402ResponseHeaders(
  invoice: Invoice,
  requirement: X402Requirement,
  resourceUrl?: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  const paymentRequired = buildPaymentRequired(invoice, requirement, undefined, resourceUrl);
  return {
    'Cache-Control': 'no-store',
    'WWW-Authenticate': `x402 realm="OrbitalPay", invoice="${invoice.id}"`,
    'PAYMENT-REQUIRED': Buffer.from(JSON.stringify(paymentRequired), 'utf8').toString('base64'),
    ...extra,
  };
}

export function localPreviewFor(amount: number, currency: 'USDC' | 'EURC', corridor: CorridorId, state: OrbitalState) {
  const meta = CORRIDORS[corridor];
  const pair = pairFor(currency, corridor);
  const rate = feedRate(state.oracle.feeds, pair);
  return { pair, rate, localAmount: roundLocal(amount * rate, meta.fiatDecimals) };
}
