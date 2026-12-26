import { StrKey, authorizeEntry, xdr } from '@stellar/stellar-sdk';
import type { ClientStellarSigner } from '@x402/stellar';
import { createSoftwareAssertion, type SoftwarePasskey } from './passkey-crypto';

export interface PasskeyAccountSignerOptions {
  /** SmartAccount contract address (C…) implementing `__check_auth`. */
  smartAccount: string;
  /** Registered 65-byte uncompressed P-256 passkey public key (hex). */
  passkeyPublicKeyHex: string;
  /** Software passkey private material (testnet demo agent key). */
  passkeyKey: SoftwarePasskey;
  origin?: string;
}

/**
 * Custom x402 `ClientStellarSigner` for the passkey SmartAccount.
 *
 * The x402 exact scheme builds a Soroban `transfer(smartAccount → payTo, amount)`
 * transaction and asks the signer to authorize the payer's auth entry. For a
 * contract account (C…) the default Ed25519 signer cannot sign, so we supply a
 * custom `authorizeEntry`: the SDK computes the Soroban authorization digest,
 * we sign it with a WebAuthn P-256 assertion, and attach the assertion as the
 * auth entry's signature `ScVal`. During simulation and settlement the host
 * calls `SmartAccount.__check_auth`, which verifies the passkey and enforces
 * PriceGuard + PolicySigner on the transfer before approving it.
 */
export function createPasskeyAccountSigner(options: PasskeyAccountSignerOptions): ClientStellarSigner {
  const { smartAccount, passkeyPublicKeyHex, passkeyKey, origin = 'http://localhost:3000' } = options;
  if (!StrKey.isValidContract(smartAccount)) {
    throw new Error('smartAccount must be a valid C… contract address');
  }
  if (!/^04[0-9a-f]{128}$/i.test(passkeyPublicKeyHex)) {
    throw new Error('passkeyPublicKeyHex must be a 65-byte uncompressed P-256 public key (04 || x || y)');
  }

  const signAuthEntry = (async () => {
    throw new Error('PasskeyAccountSigner signs through authorizeEntry, not signAuthEntry');
  }) as unknown as ClientStellarSigner['signAuthEntry'];

  const authorize = (async (
    entry: xdr.SorobanAuthorizationEntry,
    _signer: unknown,
    validUntilLedgerSeq: number,
    networkPassphrase: string,
    forAddress?: string,
  ) => {
    // Round-trip the entry through XDR so it is an instance of *this*
    // module's xdr classes regardless of which SDK build produced it
    // (CJS vs ESM copies have distinct class identities).
    const normalized = xdr.SorobanAuthorizationEntry.fromXdr(entry.toXdr());
    const signed = await authorizeEntry(
      normalized,
      async (_preimage: xdr.HashIdPreimage, payload: Uint8Array) => {
        const digest = Buffer.from(payload);
        const assertion = createSoftwareAssertion(digest, passkeyKey, origin);
        // Soroban ScMap keys must be sorted (contracttype struct decoding
        // relies on it): authenticator_data < client_data_json < passkey < signature.
        const signatureScVal = xdr.ScVal.scvMap([
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol('authenticator_data'),
            val: xdr.ScVal.scvBytes(Buffer.from(assertion.authenticator_data, 'hex')),
          }),
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol('client_data_json'),
            val: xdr.ScVal.scvBytes(Buffer.from(assertion.client_data_json, 'hex')),
          }),
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol('passkey'),
            val: xdr.ScVal.scvBytes(Buffer.from(passkeyPublicKeyHex, 'hex')),
          }),
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol('signature'),
            val: xdr.ScVal.scvBytes(Buffer.from(assertion.signature, 'hex')),
          }),
        ]);
        return { address: smartAccount, signatureScVal };
      },
      validUntilLedgerSeq,
      networkPassphrase,
      forAddress ?? smartAccount,
    );
    // Hand the signed entry back in the caller's own xdr class so it can be
    // serialized into the transaction by whichever SDK build built it.
    const EntryCtor = (entry as unknown as { constructor: { fromXdr: (raw: Uint8Array) => xdr.SorobanAuthorizationEntry } }).constructor;
    return EntryCtor === xdr.SorobanAuthorizationEntry ? signed : EntryCtor.fromXdr(signed.toXdr());
  }) as unknown as NonNullable<ClientStellarSigner['authorizeEntry']>;

  return {
    address: smartAccount,
    signAuthEntry,
    authorizeEntry: authorize,
  };
}
