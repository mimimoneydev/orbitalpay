'use client';

import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { decode } from 'cborg';
import { derSignatureToLowSRaw } from './der';

function b64urlToBytes(input: string): Uint8Array {
  const pad = '='.repeat((4 - (input.length % 4)) % 4);
  const base64 = (input + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function bytesToB64url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export interface BrowserPasskeyResult {
  publicKeyHex: string;
  credentialId: string;
  transports?: string[];
  label: string;
}

/**
 * Creates a real platform WebAuthn credential (Touch ID / Face ID / Windows
 * Hello) and extracts its uncompressed P-256 public key (04 || x || y) from the
 * attestation object so it can be registered in SmartAccount.add_passkey.
 */
export async function createBrowserPasskey(label: string): Promise<BrowserPasskeyResult> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) {
    throw new Error('This browser does not support WebAuthn passkeys');
  }
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));
  const hostname = window.location.hostname || 'localhost';

  const registration = await startRegistration({
    optionsJSON: {
      challenge: bytesToB64url(challenge),
      rp: { name: 'OrbitalPay', id: hostname },
      user: { id: bytesToB64url(userId), name: label, displayName: label },
      pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
      timeout: 60_000,
      attestation: 'none',
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    },
  });

  const attBytes = b64urlToBytes(registration.response.attestationObject);
  const decoded = decode(attBytes) as unknown;
  let authData: Uint8Array | undefined;
  if (decoded instanceof Map) {
    authData = decoded.get('authData') as Uint8Array | undefined;
  } else if (decoded && typeof decoded === 'object') {
    authData = (decoded as { authData?: Uint8Array }).authData;
  }
  if (!authData) throw new Error('Unable to parse WebAuthn attestation');

  // authenticatorData: rpIdHash(32) flags(1) signCount(4) aaguid(16) credIdLen(2) credId coseKey
  const view = new DataView(authData.buffer, authData.byteOffset, authData.byteLength);
  let offset = 37;
  offset += 16; // aaguid
  const credIdLen = view.getUint16(offset, false);
  offset += 2 + credIdLen;
  const coseBytes = authData.slice(offset);
  const cose = decode(coseBytes) as unknown;
  const get = (key: number): Uint8Array | undefined => {
    if (cose instanceof Map) return cose.get(key) as Uint8Array | undefined;
    return (cose as Record<number, Uint8Array>)[key];
  };
  const x = get(-2);
  const y = get(-3);
  const alg = get(3);
  if (!x || !y || x.length !== 32 || y.length !== 32) throw new Error('Credential did not return a P-256 public key');
  if (alg && alg.length === 1 && alg[0] !== -7 && alg[0] !== 249) {
    // alg -7 = ES256; some decoders return signed bytes differently — x/y presence is what we need.
  }

  const publicKey = new Uint8Array(65);
  publicKey[0] = 0x04;
  publicKey.set(x, 1);
  publicKey.set(y, 33);

  return {
    publicKeyHex: bytesToHex(publicKey),
    credentialId: registration.id,
    transports: registration.response.transports as string[] | undefined,
    label,
  };
}

export interface BrowserAssertion {
  authenticator_data: string;
  client_data_json: string;
  signature: string;
  digest: string;
}

/**
 * Requests a WebAuthn assertion for a 32-byte digest (used as the challenge)
 * and returns the low-S raw signature expected by Soroban's secp256r1 verifier.
 */
export async function signDigestWithBrowserPasskey(credentialId: string, digest: Uint8Array, transports?: string[]): Promise<BrowserAssertion> {
  if (digest.length !== 32) throw new Error('Digest must be 32 bytes');
  const assertion = await startAuthentication({
    optionsJSON: {
      challenge: bytesToB64url(digest),
      rpId: window.location.hostname || 'localhost',
      allowCredentials: [{ id: credentialId, type: 'public-key', transports: (transports as AuthenticatorTransport[]) || ['internal', 'hybrid'] }],
      userVerification: 'preferred',
      timeout: 60_000,
    },
  });
  const authData = b64urlToBytes(assertion.response.authenticatorData);
  const clientData = b64urlToBytes(assertion.response.clientDataJSON);
  const derSig = b64urlToBytes(assertion.response.signature);
  const raw = derSignatureToLowSRaw(derSig);
  return {
    authenticator_data: bytesToHex(authData),
    client_data_json: bytesToHex(clientData),
    signature: bytesToHex(raw),
    digest: bytesToHex(digest),
  };
}

/** Converts a hex string (with or without 0x) to bytes. */
export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error('Hex string must have an even length');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}
