/**
 * Dependency-free ASN.1 DER → low-S raw `r || s` conversion for P-256 (ES256)
 * WebAuthn signatures. Shared by the browser passkey helper and Node tests.
 *
 * Soroban's native `secp256r1_verify` expects a 64-byte big-endian `r || s`
 * signature with low-S normalization; WebAuthn authenticators return ASN.1 DER.
 */
const P256_N = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551');
const P256_HALF_N = P256_N / 2n;

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

/** Converts an ASN.1 DER ECDSA signature to low-S raw r||s (64 bytes). */
export function derSignatureToLowSRaw(der: Uint8Array): Uint8Array {
  let offset = 0;
  if (der[offset++] !== 0x30) throw new Error('Invalid DER signature (sequence)');
  let seqLen = der[offset++];
  if (seqLen & 0x80) {
    const lenBytes = seqLen & 0x7f;
    seqLen = 0;
    for (let i = 0; i < lenBytes; i++) seqLen = (seqLen << 8) | der[offset++];
  }
  if (der[offset++] !== 0x02) throw new Error('Invalid DER signature (r)');
  let rLen = der[offset++];
  if (rLen & 0x80) {
    const n = rLen & 0x7f;
    rLen = 0;
    for (let i = 0; i < n; i++) rLen = (rLen << 8) | der[offset++];
  }
  let rBytes = der.slice(offset, offset + rLen);
  offset += rLen;
  if (der[offset++] !== 0x02) throw new Error('Invalid DER signature (s)');
  let sLen = der[offset++];
  if (sLen & 0x80) {
    const n = sLen & 0x7f;
    sLen = 0;
    for (let i = 0; i < n; i++) sLen = (sLen << 8) | der[offset++];
  }
  let sBytes = der.slice(offset, offset + sLen);

  while (rBytes.length > 1 && rBytes[0] === 0) rBytes = rBytes.slice(1);
  while (sBytes.length > 1 && sBytes[0] === 0) sBytes = sBytes.slice(1);
  if (rBytes.length > 32 || sBytes.length > 32) throw new Error('Unexpected P-256 signature length');

  const r = BigInt('0x' + (bytesToHex(rBytes) || '0'));
  let s = BigInt('0x' + (bytesToHex(sBytes) || '0'));
  if (r <= 0n || r >= P256_N || s <= 0n || s >= P256_N) throw new Error('Invalid P-256 signature scalars');
  if (s > P256_HALF_N) s = P256_N - s;

  const out = new Uint8Array(64);
  const rHex = r.toString(16).padStart(64, '0');
  const sHex = s.toString(16).padStart(64, '0');
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(rHex.slice(i * 2, i * 2 + 2), 16);
    out[32 + i] = parseInt(sHex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
