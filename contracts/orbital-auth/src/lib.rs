#![no_std]

//! Shared WebAuthn (P-256 / ES256) verification for OrbitalPay contracts.
//!
//! Every privileged action in OrbitalPay (payments, withdrawals, passkey
//! administration, spend-policy changes, oracle updates and custom-account
//! authorization) is bound to a 32-byte, domain-separated digest that a
//! registered passkey signs as a standard WebAuthn assertion:
//!
//! * `clientDataJSON.challenge` must contain `base64url(digest)`;
//! * the signature is over `SHA256(authenticatorData || SHA256(clientDataJSON))`;
//! * the 64-byte low-S raw `r || s` signature is verified with Soroban's native
//!   `secp256r1_verify` against a 65-byte uncompressed P-256 public key.

#[cfg(any(test, feature = "testutils"))]
extern crate std;

use soroban_sdk::{contracttype, Bytes, BytesN, Env};

/// A standard WebAuthn assertion plus the raw 64-byte `r || s` P-256 signature
/// expected by Soroban's native secp256r1 verifier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PasskeySignature {
    pub authenticator_data: Bytes,
    pub client_data_json: Bytes,
    pub signature: BytesN<64>,
}

#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum AuthError {
    InvalidSignature,
    InvalidChallenge,
}

/// Verifies a WebAuthn assertion over `digest` for `passkey`.
pub fn verify_webauthn(
    env: &Env,
    passkey: &BytesN<65>,
    digest: &BytesN<32>,
    assertion: &PasskeySignature,
) -> Result<(), AuthError> {
    let auth_len = assertion.authenticator_data.len();
    if !(37..=1024).contains(&auth_len) || assertion.client_data_json.len() > 2048 {
        return Err(AuthError::InvalidSignature);
    }

    // The WebAuthn challenge must equal base64url(digest). This binds the
    // assertion to this exact intent and nonce. Fixed stack buffers avoid a
    // guest allocator.
    let mut challenge_buf = [0u8; 48];
    let challenge_len = b64url_encode(&digest.to_array(), &mut challenge_buf);
    const PREFIX: &[u8] = b"\"challenge\":\"";
    let mut needle = [0u8; 64];
    let mut n = 0usize;
    while n < PREFIX.len() {
        needle[n] = PREFIX[n];
        n += 1;
    }
    let mut c = 0usize;
    while c < challenge_len {
        needle[n] = challenge_buf[c];
        n += 1;
        c += 1;
    }
    needle[n] = b'"';
    n += 1;

    if !contains(&assertion.client_data_json, &needle[..n]) {
        return Err(AuthError::InvalidChallenge);
    }

    // WebAuthn signs authenticatorData || SHA256(clientDataJSON).
    let client_hash = env.crypto().sha256(&assertion.client_data_json);
    let mut signed = assertion.authenticator_data.clone();
    let client_hash_bytes: Bytes = client_hash.to_bytes().into();
    signed.append(&client_hash_bytes);
    let message_hash = env.crypto().sha256(&signed);

    env.crypto()
        .secp256r1_verify(passkey, &message_hash, &assertion.signature);
    Ok(())
}

/// Base64url (RFC 4648 §5) without padding, written into `out`.
/// Returns the number of bytes written. `out` must be at least
/// `(input.len() * 4 + 2) / 3` bytes long.
pub fn b64url_encode(input: &[u8], out: &mut [u8]) -> usize {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut written = 0usize;
    let mut i = 0usize;
    while i + 3 <= input.len() {
        let n = ((input[i] as u32) << 16) | ((input[i + 1] as u32) << 8) | input[i + 2] as u32;
        out[written] = TABLE[((n >> 18) & 0x3f) as usize];
        out[written + 1] = TABLE[((n >> 12) & 0x3f) as usize];
        out[written + 2] = TABLE[((n >> 6) & 0x3f) as usize];
        out[written + 3] = TABLE[(n & 0x3f) as usize];
        written += 4;
        i += 3;
    }
    let rem = input.len() - i;
    if rem == 1 {
        let n = (input[i] as u32) << 16;
        out[written] = TABLE[((n >> 18) & 0x3f) as usize];
        out[written + 1] = TABLE[((n >> 12) & 0x3f) as usize];
        written += 2;
    } else if rem == 2 {
        let n = ((input[i] as u32) << 16) | ((input[i + 1] as u32) << 8);
        out[written] = TABLE[((n >> 18) & 0x3f) as usize];
        out[written + 1] = TABLE[((n >> 12) & 0x3f) as usize];
        out[written + 2] = TABLE[((n >> 6) & 0x3f) as usize];
        written += 3;
    }
    written
}

fn contains(haystack: &Bytes, needle: &[u8]) -> bool {
    let hlen = haystack.len() as usize;
    if needle.is_empty() || needle.len() > hlen {
        return false;
    }
    let mut i = 0usize;
    while i + needle.len() <= hlen {
        let mut j = 0usize;
        while j < needle.len() && haystack.get_unchecked((i + j) as u32) == needle[j] {
            j += 1;
        }
        if j == needle.len() {
            return true;
        }
        i += 1;
    }
    false
}

#[cfg(feature = "testutils")]
pub mod testutils {
    use super::*;
    use base64::Engine as _;
    use p256::ecdsa::signature::hazmat::PrehashSigner;
    use p256::ecdsa::{Signature, SigningKey};
    use sha2::{Digest as _, Sha256};

    /// Uncompressed 65-byte public key for a P-256 signing key.
    pub fn pubkey_bytes(env: &Env, sk: &SigningKey) -> BytesN<65> {
        let point = sk.verifying_key().to_encoded_point(false);
        let mut bytes = [0u8; 65];
        bytes.copy_from_slice(point.as_bytes());
        BytesN::from_array(env, &bytes)
    }

    /// Builds a real WebAuthn assertion over `digest` (low-S raw r||s).
    pub fn sign_digest(env: &Env, sk: &SigningKey, digest: &BytesN<32>) -> PasskeySignature {
        let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest.to_array());
        let client_data = std::format!(
            "{{\"type\":\"webauthn.get\",\"challenge\":\"{}\",\"origin\":\"http://localhost:3000\",\"crossOrigin\":false}}",
            challenge
        );
        let auth_data = [0x42u8; 37]; // rpIdHash(32) || flags || signCount(4)

        let mut hasher = Sha256::new();
        hasher.update(client_data.as_bytes());
        let client_hash = hasher.finalize();
        let mut signed = std::vec::Vec::new();
        signed.extend_from_slice(&auth_data);
        signed.extend_from_slice(&client_hash);
        let msg_hash = Sha256::digest(&signed);

        let signature: Signature = sk.sign_prehash(&msg_hash).unwrap();
        let signature = signature.normalize_s().unwrap_or(signature);
        let mut sig_bytes = [0u8; 64];
        sig_bytes.copy_from_slice(&signature.to_bytes());

        PasskeySignature {
            authenticator_data: Bytes::from_slice(env, &auth_data),
            client_data_json: Bytes::from_slice(env, client_data.as_bytes()),
            signature: BytesN::from_array(env, &sig_bytes),
        }
    }
}
