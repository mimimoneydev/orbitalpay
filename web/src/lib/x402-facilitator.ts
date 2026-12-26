import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme } from '@x402/stellar/exact/facilitator';
import { Address, xdr } from '@stellar/stellar-sdk';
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

interface DiagnosticEventLike {
  event: {
    type: { name: string };
    contractId?: { toXDR?: (encoding: string) => string } | null;
    body?: { v0?: { topics: xdr.ScVal[]; data: xdr.ScVal } };
  };
}

/**
 * Custom-account aware facilitator.
 *
 * The stock `@x402/stellar` facilitator requires every contract event in the
 * simulation to be the single token `transfer` event. That holds for classic
 * G-account payers, but a passkey SmartAccount authorizes the transfer through
 * `__check_auth`, which calls PriceGuard + PolicySigner and emits their guard
 * events (`PolicyRecorded`, …). Those events are not token movements.
 *
 * We therefore keep the official validation verbatim, but only feed it events
 * emitted by the expected token contract: the transfer itself must still be
 * unique and match from / to / amount / asset exactly. Guardrail events from
 * the account's own contracts are ignored.
 */
function withCustomAccountSupport(scheme: ExactStellarScheme): ExactStellarScheme {
  const internals = scheme as unknown as {
    validateSimulationEvents: (
      events: DiagnosticEventLike[],
      fromAddress: string,
      toAddress: string,
      expectedAmount: bigint | string,
      expectedAsset: string,
    ) => unknown;
  };
  const strictValidate = internals.validateSimulationEvents.bind(scheme);
  internals.validateSimulationEvents = (events, fromAddress, toAddress, expectedAmount, expectedAsset) => {
    const tokenEvents = (events ?? []).filter((diagnostic) => {
      const event = diagnostic?.event;
      if (!event || event.type?.name !== 'contract' || !event.contractId) return false;
      try {
        const contractAddress = Address.fromScAddress(
          xdr.ScAddress.scAddressTypeContract(event.contractId as unknown as xdr.ContractId),
        ).toString();
        return contractAddress === expectedAsset;
      } catch {
        return false;
      }
    });
    return strictValidate(tokenEvents, fromAddress, toAddress, expectedAmount, expectedAsset);
  };
  return scheme;
}

function getFacilitator(): ExactStellarScheme {
  if (holder.__orbitalX402Facilitator) return holder.__orbitalX402Facilitator;
  const secret = facilitatorSecret();
  if (!secret) throw new Error('X402_FACILITATOR_SECRET not configured');
  const scheme = withCustomAccountSupport(new ExactStellarScheme([createEd25519Signer(secret, X402_NETWORK)]));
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

/** Reasons that mean "the RPC hiccuped", not "the payment is bad". */
const TRANSIENT_VERIFY_REASONS = new Set(['unexpected_verify_error']);

function isTransientReason(reason?: string): boolean {
  return Boolean(reason && TRANSIENT_VERIFY_REASONS.has(reason));
}

export async function verifyX402Payment(header: string, requirement: X402Requirement): Promise<X402VerifyOutcome> {
  try {
    const payload = decodeX402Header(header);
    const req = requirement as unknown as PaymentRequirements;
    let result = await getFacilitator().verify(payload, req);
    for (let attempt = 0; !result.isValid && isTransientReason(result.invalidReason) && attempt < 2; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
      result = await getFacilitator().verify(payload, req);
    }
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
    let verify = await scheme.verify(payload, req);
    for (let attempt = 0; !verify.isValid && isTransientReason(verify.invalidReason) && attempt < 2; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
      verify = await scheme.verify(payload, req);
    }
    if (!verify.isValid) {
      return { ok: false, payer: verify.payer, error: verify.invalidMessage || verify.invalidReason || 'payment verification failed' };
    }
    // settle() re-verifies internally; a transient RPC failure surfaces as
    // `success: false` with reason `unexpected_verify_error` (no tx submitted),
    // so it is safe to retry.
    let settle = await scheme.settle(payload, req);
    for (let attempt = 0; !settle.success && isTransientReason(settle.errorReason) && attempt < 2; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      settle = await scheme.settle(payload, req);
    }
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
