/**
 * Passkey / WebAuthn crypto unit tests (Node, no network).
 *
 * Covers:
 *  1. Real WebAuthn-style DER signature → low-S raw r||s conversion (the exact
 *     path a browser Touch ID / Face ID authenticator takes) verifies with P-256.
 *  2. Software agent passkey assertions match the WebAuthn binding the contract
 *     checks (challenge = base64url(digest), signature over SHA256(authData || SHA256(clientData))).
 *  3. Tampered digest / challenge fails verification.
 *  4. Payment digest is domain-separated and bound to invoice + nonce.
 */
import crypto from 'node:crypto';
import { p256 } from '@noble/curves/nist.js';
import { computePaymentDigest, createSoftwareAssertion, sha256 } from '../web/src/lib/passkey-crypto';
import { derSignatureToLowSRaw } from '../web/src/lib/der';

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name} — ${detail}`);
  } else {
    failed++;
    console.error(`  ✗ ${name} — ${detail}`);
  }
}

const P256_N = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551');
const isLowS = (sig: Uint8Array) => BigInt('0x' + Buffer.from(sig.subarray(32)).toString('hex')) <= P256_N / 2n;

const contractId = 'CA54BNVV37LM2WNNRUSSEJ2KC5H43CAMBZM6V357ZU4RIXOO7MSIBNMB';
const to = 'GDYEDDTCKF3KQ27JD6Y6JTMC436OGIVDIYXVARXTUY43DBOPREXAFEHN';
const token = 'CC3S2GAOIS5RXUNDKMUJNRBNLKWMOFWCO7XNSWMSASOP7TWSQL4264HR';

function digestFor(nonce: bigint, invoiceSeed = 'a1') {
  return computePaymentDigest({
    contractId,
    to,
    token,
    amountStroops: 185_000_000n,
    invoiceIdHex: invoiceSeed.repeat(31) + '01',
    fxPair: 'USD_UGX',
    expectedRate: 42_890_000_000n,
    nonce,
  });
}

console.log('\n🔐 OrbitalPay passkey / WebAuthn tests\n');

// ---------------------------------------------------------------------------
// 1) Browser-style DER signature → low-S raw r||s
// ---------------------------------------------------------------------------
{
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const pubRaw = new Uint8Array(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));

  const digest = digestFor(7n);
  const clientData = JSON.stringify({
    type: 'webauthn.get',
    challenge: digest.toString('base64url'),
    origin: 'http://localhost:3000',
    crossOrigin: false,
  });
  const authData = Buffer.concat([sha256('localhost'), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
  const signed = Buffer.concat([authData, sha256(clientData)]);
  const messageHash = sha256(signed);

  // Node's crypto.sign returns ASN.1 DER for ECDSA — exactly what WebAuthn returns.
  const der = crypto.sign('sha256', signed, privateKey);
  check('DER signature produced by authenticator', der[0] === 0x30, `${der.length} bytes, starts 0x30`);

  const raw = derSignatureToLowSRaw(new Uint8Array(der));
  check('DER → 64-byte raw r||s', raw.length === 64, `${raw.length} bytes`);
  check('Signature is low-S normalized', isLowS(raw), 's <= n/2');
  check(
    'Browser-style signature verifies over SHA256(authData || SHA256(clientData))',
    p256.verify(raw, new Uint8Array(messageHash), pubRaw, { prehash: false, lowS: true }),
    'p256.verify = true',
  );

  // Tampered challenge (different nonce → different digest) must not verify.
  const otherDigest = digestFor(8n);
  const otherClientData = JSON.stringify({
    type: 'webauthn.get',
    challenge: otherDigest.toString('base64url'),
    origin: 'http://localhost:3000',
    crossOrigin: false,
  });
  const otherMessageHash = sha256(Buffer.concat([authData, sha256(otherClientData)]));
  check(
    'Signature is bound to the exact challenge digest',
    !p256.verify(raw, new Uint8Array(otherMessageHash), pubRaw, { prehash: false, lowS: true }),
    'replay against another nonce rejected',
  );
}

// ---------------------------------------------------------------------------
// 2) Software agent passkey assertion (used by the autonomous agent)
// ---------------------------------------------------------------------------
{
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' }) as { d: string; x: string; y: string };
  const pubRaw = new Uint8Array(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));

  const digest = digestFor(1n);
  const assertion = createSoftwareAssertion(digest, { d: jwk.d, x: jwk.x, y: jwk.y });
  const authData = Buffer.from(assertion.authenticator_data, 'hex');
  const clientData = Buffer.from(assertion.client_data_json, 'hex').toString('utf8');
  const sig = Buffer.from(assertion.signature, 'hex');
  const messageHash = sha256(Buffer.concat([authData, sha256(Buffer.from(clientData, 'utf8'))]));

  check('Assertion clientDataJSON carries base64url(digest) challenge', clientData.includes(`"challenge":"${digest.toString('base64url')}"`), 'challenge bound');
  check('Assertion authenticatorData has flags + rpIdHash', authData.length === 37 && authData[32] === 0x05, `${authData.length} bytes · flags 0x05`);
  check('Software signature is 64-byte low-S raw r||s', sig.length === 64 && isLowS(sig), 'low-S');
  check('Software assertion verifies with P-256', p256.verify(new Uint8Array(sig), new Uint8Array(messageHash), pubRaw, { prehash: false, lowS: true }), 'p256.verify = true');
}

// ---------------------------------------------------------------------------
// 3) Digest binding & domain separation
// ---------------------------------------------------------------------------
{
  const a = digestFor(1n);
  const b = digestFor(2n);
  const c = digestFor(1n, 'b2');
  check('Payment digest is 32 bytes', a.length === 32, `${a.length} bytes`);
  check('Digest changes with nonce', !a.equals(b), 'nonce 1 ≠ nonce 2');
  check('Digest changes with invoice id', !a.equals(c), 'invoice a1… ≠ b2…');
  check(
    'Digest is deterministic',
    a.equals(digestFor(1n)),
    a.toString('hex').slice(0, 16) + '…',
  );
}

console.log(`\n${failed === 0 ? '✅' : '❌'} Passkey tests: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
