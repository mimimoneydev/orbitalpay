import crypto from 'node:crypto';
import { Address, nativeToScVal } from '@stellar/stellar-sdk';
import { p256 } from '@noble/curves/nist.js';

export const PAYMENT_DOMAIN = 'ORBITALPAY_PAYMENT_V1';

/** P-256 curve order (secp256r1). */
const P256_N = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551');
const P256_HALF_N = P256_N / 2n;

export interface SoftwarePasskey {
  d: string;
  x: string;
  y: string;
}

export interface PasskeyAssertionHex {
  authenticator_data: string;
  client_data_json: string;
  signature: string;
}

export function sha256(data: Buffer | Uint8Array | string): Buffer {
  return crypto.createHash('sha256').update(data).digest();
}

export function sha256Hex(data: Buffer | Uint8Array | string): string {
  return sha256(data).toString('hex');
}

export function randomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString('hex');
}

/** ScVal XDR bytes for a Soroban Address (matches `Address::to_xdr` on-chain). */
export function addressXdr(address: string): Buffer {
  return Buffer.from(nativeToScVal(Address.fromString(address), { type: 'address' }).toXDR().slice());
}

/** ScVal XDR bytes for a Soroban Symbol (matches `Symbol::to_xdr` on-chain). */
export function symbolXdr(symbol: string): Buffer {
  return Buffer.from(nativeToScVal(symbol, { type: 'symbol' }).toXDR().slice());
}

export function int128Be(value: bigint): Buffer {
  if (value < 0n) throw new Error('negative int128 not supported in digest helper');
  return Buffer.from(value.toString(16).padStart(32, '0'), 'hex');
}

export function uint64Be(value: bigint): Buffer {
  return Buffer.from(value.toString(16).padStart(16, '0'), 'hex');
}

export interface PaymentDigestInput {
  contractId: string;
  to: string;
  token: string;
  amountStroops: bigint;
  invoiceIdHex: string;
  fxPair: string;
  expectedRate: bigint;
  nonce: bigint;
}

/**
 * Builds the exact 32-byte digest verified by SmartAccount.execute_payment:
 * SHA256("ORBITALPAY_PAYMENT_V1" || XDR(contract) || XDR(to) || XDR(token) ||
 *        amount_be16 || invoice_id(32) || XDR(symbol) || rate_be16 || nonce_be8)
 */
export function computePaymentDigest(input: PaymentDigestInput): Buffer {
  const invoiceId = Buffer.from(input.invoiceIdHex, 'hex');
  if (invoiceId.length !== 32) throw new Error('invoiceId must be 32 bytes of hex');
  const payload = Buffer.concat([
    Buffer.from(PAYMENT_DOMAIN, 'utf8'),
    addressXdr(input.contractId),
    addressXdr(input.to),
    addressXdr(input.token),
    int128Be(input.amountStroops),
    invoiceId,
    symbolXdr(input.fxPair),
    int128Be(input.expectedRate),
    uint64Be(input.nonce),
  ]);
  return sha256(payload);
}

/** Normalizes a 64-byte r||s P-256 signature to low-S form (required by Soroban). */
export function normalizeLowS(signature: Buffer): Buffer {
  if (signature.length !== 64) throw new Error('expected 64-byte raw P-256 signature');
  let r = BigInt('0x' + signature.subarray(0, 32).toString('hex'));
  let s = BigInt('0x' + signature.subarray(32, 64).toString('hex'));
  if (r <= 0n || r >= P256_N || s <= 0n || s >= P256_N) {
    throw new Error('invalid ECDSA signature scalars');
  }
  if (s > P256_HALF_N) s = P256_N - s;
  return Buffer.from(r.toString(16).padStart(64, '0') + s.toString(16).padStart(64, '0'), 'hex');
}

/** Signs a raw 32-byte digest with a software P-256 passkey (low-S, raw r||s). */
export function signDigestWithSoftwarePasskey(digest: Buffer, key: SoftwarePasskey): Buffer {
  if (digest.length !== 32) throw new Error('digest must be 32 bytes');
  const privateScalar = Buffer.from(key.d, 'base64url');
  if (privateScalar.length !== 32) throw new Error('invalid P-256 private scalar');
  // noble/curves signs the supplied 32-byte hash directly when prehash=false,
  // and emits a compact low-S r||s signature by default.
  const signature = p256.sign(new Uint8Array(digest), new Uint8Array(privateScalar), {
    prehash: false,
    lowS: true,
    format: 'compact',
  });
  return normalizeLowS(Buffer.from(signature));
}

/**
 * Produces a WebAuthn-compatible assertion for a payment digest using the
 * software agent passkey. Mirrors what a browser authenticator does, except
 * the signature is normalized to low-S and encoded as raw r||s.
 */
export function createSoftwareAssertion(digest: Buffer, key: SoftwarePasskey, origin = 'http://localhost:3000'): PasskeyAssertionHex {
  const challenge = digest.toString('base64url');
  const clientData = JSON.stringify({
    type: 'webauthn.get',
    challenge,
    origin,
    crossOrigin: false,
  });
  // rpIdHash || flags (UP + UV) || signCount
  const authData = Buffer.concat([sha256('localhost'), Buffer.from([0x05]), Buffer.from([0x00, 0x00, 0x00, 0x01])]);
  const clientHash = sha256(clientData);
  const signed = Buffer.concat([authData, clientHash]);
  const messageHash = sha256(signed);
  const signature = signDigestWithSoftwarePasskey(messageHash, key);
  return {
    authenticator_data: authData.toString('hex'),
    client_data_json: Buffer.from(clientData, 'utf8').toString('hex'),
    signature: signature.toString('hex'),
  };
}
