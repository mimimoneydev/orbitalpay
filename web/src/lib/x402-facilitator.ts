import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme } from '@x402/stellar/exact/facilitator';
import { decodePaymentSignatureHeader, encodePaymentResponseHeader } from '@x402/core/http';
import type { PaymentPayload, PaymentRequirements, SettleResponse } from '@x402/core/types';
import type { X402Requirement } from './types';
import { X402_NETWORK } from './deployments';

/**
 * OrbitalPay runs its own x402 facilitator using the official
 * `@x402/stellar` exact-scheme implementation. It verifies a client-signed
 * Soroban `transfer(from, payTo, amount)` authorization and submits the
 * settlement transaction on Stellar Testnet (sponsoring fees). The facilitator
 * key only pays fees — it never controls the payer's funds.
 *
 * Wire format is x402 v2:
 *   402 → `PAYMENT-REQUIRED: base64(PaymentRequired)`
 *   retry → `PAYMENT-SIGNATURE: base64(PaymentPayload)` where payload is
 *           `{ transaction: "<base64 signed Stellar tx>" }`
 *   200 → `PAYMENT-RESPONSE: base64(SettleResponse)`
 */
const holder = globalThis as unknown as { __orbitalX402Facilitator?: ExactStellarScheme | null };

function facilitatorSecret(): string | null {
  return (
    process.env.X402_FACILITATOR_SECRET ||
    process.env.STELLAR_DEPLOYER_SECRET ||
    process.env.STELLAR_OWNER_SECRET ||
    null
  );
}

export function isX402FacilitatorEnabled(): boolean {
  return Boolean(facilitatorSecret());
}

function getFacilitator(): ExactStellarScheme {
  if (holder.__orbitalX402Facilitator) return holder.__orbitalX402Facilitator;
  const secret = facilitatorSecret();
  if (!secret) throw new Error('X402_FACILITATOR_SECRET not configured');
  const scheme = new ExactStellarScheme([createEd25519Signer(secret, X402_NETWORK)]);
  holder.__orbitalX402Facilitator = scheme;
  return scheme;
}

export function decodeX402Header(header: string): PaymentPayload {
  return decodePaymentSignatureHeader(header.trim());
}

export interface X402VerifyOutcome {
  ok: boolean;
  payer?: string;
  error?: string;
}

export async function verifyX402Payment(header: string, requirement: X402Requirement): Promise<X402VerifyOutcome> {
  try {
    const payload = decodeX402Header(header);
    const result = await getFacilitator().verify(payload, requirement as unknown as PaymentRequirements);
    if (!result.isValid) {
      return { ok: false, payer: result.payer, error: result.invalidMessage || result.invalidReason || 'payment verification failed' };
    }
    return { ok: true, payer: result.payer };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export interface X402SettleOutcome {
  ok: boolean;
  payer?: string;
  txHash?: string;
  error?: string;
  settleResponse?: SettleResponse;
  /** Base64 `PAYMENT-RESPONSE` header value for the 200 reply. */
  responseHeader?: string;
}

/**
 * Verifies and settles an x402 exact-scheme payment. On success the
 * facilitator has submitted the payer-signed Soroban transfer and the returned
 * `txHash` is the confirmed Testnet transaction.
 */
export async function settleX402Payment(header: string, requirement: X402Requirement): Promise<X402SettleOutcome> {
  try {
    const payload = decodeX402Header(header);
    const scheme = getFacilitator();
    const req = requirement as unknown as PaymentRequirements;
    const verify = await scheme.verify(payload, req);
    if (!verify.isValid) {
      return { ok: false, payer: verify.payer, error: verify.invalidMessage || verify.invalidReason || 'payment verification failed' };
    }
    const settle = await scheme.settle(payload, req);
    const responseHeader = encodePaymentResponseHeader(settle);
    if (!settle.success) {
      return {
        ok: false,
        payer: settle.payer || verify.payer,
        error: settle.errorMessage || settle.errorReason || 'settlement failed',
        settleResponse: settle,
        responseHeader,
      };
    }
    return {
      ok: true,
      payer: settle.payer || verify.payer,
      txHash: settle.transaction,
      settleResponse: settle,
      responseHeader,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
