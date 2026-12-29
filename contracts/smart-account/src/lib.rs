#![no_std]

//! # SmartAccount
//!
//! A passkey-controlled Stellar treasury account. Every fund outflow
//! (`execute_payment`, `withdraw`) and every account-configuration change
//! (`add_passkey`, `remove_passkey`, `set_guardians`) requires a WebAuthn
//! assertion from a registered P-256 passkey bound to a single-use nonce. The
//! `owner` address is a relayer that co-signs and pays fees; it cannot move
//! funds or change the account on its own. Two on-chain guardrails protect
//! payments:
//!
//! 1. [`price_guard::PriceGuard`] — verifies the FX/stablecoin rate against a
//!    two-oracle median and rejects stale feeds or excessive slippage.
//! 2. [`policy_signer::PolicySigner`] — enforces per-transaction caps, a daily
//!    rolling limit and a merchant/anchor allowlist.
//!
//! ## WebAuthn verification
//!
//! Payment intents are bound to a 32-byte digest (`payment_digest`) over the
//! contract address, recipient, token, amount, invoice id, FX pair, quoted
//! rate and the account nonce. The passkey signs a standard WebAuthn assertion
//! whose `clientDataJSON.challenge` is the base64url-encoded digest. The
//! contract checks that binding, reconstructs `authenticatorData ||
//! SHA256(clientDataJSON)`, hashes it and verifies the 64-byte raw ECDSA
//! signature with Soroban's native secp256r1 verifier. This works with real
//! browser passkeys (Touch ID / Face ID / Windows Hello) as well as software
//! passkeys used by the autonomous agent.
//!
//! ## Blocked payments
//!
//! Guardrail rejections are expected outcomes rather than exceptional errors:
//! `execute_payment` catches a PriceGuard or PolicySigner rejection, publishes
//! a `PaymentBlocked` audit event and returns `PaymentOutcome::Blocked`. No
//! funds move and the nonce is not consumed, so the blocked attempt is visible
//! on-chain while the transaction itself succeeds.

#[cfg(test)]
extern crate std;

pub use orbital_auth::PasskeySignature;
use orbital_auth::{verify_webauthn as verify_passkey, AuthError};
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::Hash,
    token,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, IntoVal, InvokeError, Symbol, TryFromVal, Val, Vec,
};

/// Domain separator included in every payment digest.
const DOMAIN: &[u8] = b"ORBITALPAY_PAYMENT_V1";
/// Domain separator for passkey-authorized treasury withdrawals.
const DOMAIN_WITHDRAW: &[u8] = b"ORBITALPAY_WITHDRAW_V1";
/// Domain separator for passkey add/remove admin actions.
const DOMAIN_PASSKEY_ADMIN: &[u8] = b"ORBITALPAY_PASSKEY_ADMIN_V1";
/// Domain separator for guardian (PolicySigner / PriceGuard) updates.
const DOMAIN_GUARDIANS: &[u8] = b"ORBITALPAY_GUARDIANS_V1";
/// Guardrail stage identifiers used in blocked outcomes and events.
pub const STAGE_ORACLE: u32 = 2;
pub const STAGE_POLICY: u32 = 3;
/// Offsets used to keep policy and oracle codes distinct in UI audit cards.
pub const ORACLE_CODE_OFFSET: u32 = 2000;
pub const POLICY_CODE_OFFSET: u32 = 1000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum SmartAccountError {
    NotInitialized = 1,
    Unauthorized = 2,
    InvalidAmount = 3,
    PasskeyNotRegistered = 4,
    PasskeyAlreadyRegistered = 5,
    CannotRemoveLastPasskey = 6,
    InvalidSignature = 7,
    InvalidChallenge = 8,
    InvalidInvoice = 9,
    InvoiceAlreadyPaid = 10,
    InsufficientBalance = 11,
    InvalidGuardian = 12,
    UnsupportedAuthContext = 13,
    OracleRejected = 14,
    PolicyRejected = 15,
}

/// Signature payload for the custom-account `__check_auth` hook: the passkey
/// that signed, plus the standard WebAuthn assertion over the Soroban auth digest.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AccountAuthSignature {
    pub passkey: BytesN<65>,
    pub authenticator_data: Bytes,
    pub client_data_json: Bytes,
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentReceipt {
    pub invoice_id: BytesN<32>,
    pub to: Address,
    pub token: Address,
    pub amount: i128,
    pub verified_rate: i128,
    pub nonce: u64,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BlockedPayment {
    pub invoice_id: BytesN<32>,
    pub stage: u32,
    pub code: u32,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PaymentOutcome {
    Executed(PaymentReceipt),
    Blocked(BlockedPayment),
}

#[contracttype]
enum DataKey {
    Owner,
    PolicySigner,
    PriceGuard,
    Nonce,
    Passkey(BytesN<65>),
    PasskeyCount,
    ProcessedInvoice(BytesN<32>),
    /// Token contract (USDC/EURC SAC) → FX pair verified by PriceGuard for
    /// custom-account `transfer` authorizations (x402 exact payments).
    TokenPair(Address),
}

#[contractevent(topics = ["PaymentExecuted"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentExecuted {
    #[topic]
    pub invoice_id: BytesN<32>,
    #[topic]
    pub to: Address,
    pub token: Address,
    pub amount: i128,
    pub verified_rate: i128,
    pub nonce: u64,
    pub timestamp: u64,
}

#[contractevent(topics = ["PaymentBlocked"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentBlocked {
    #[topic]
    pub invoice_id: BytesN<32>,
    pub stage: u32,
    pub code: u32,
    pub amount: i128,
}

#[contractevent(topics = ["PasskeyAdded"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PasskeyAdded {
    pub passkey: BytesN<65>,
    pub passkey_count: u32,
}

#[contractevent(topics = ["PasskeyRemoved"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PasskeyRemoved {
    pub passkey: BytesN<65>,
    pub passkey_count: u32,
}

#[contractevent(topics = ["Deposited"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deposited {
    #[topic]
    pub from: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
}

#[contractevent(topics = ["Withdrawn"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub to: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
    pub nonce: u64,
}

#[contractevent(topics = ["GuardiansUpdated"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardiansUpdated {
    pub policy_signer: Address,
    pub price_guard: Address,
}

#[contract]
pub struct SmartAccount;

#[contractimpl]
impl SmartAccount {
    /// Deploy a treasury account.
    ///
    /// * `owner` — Stellar account authorizing configuration and the outer
    ///   payment invocation.
    /// * `passkey_pubkey` — 65-byte uncompressed P-256 public key of the first
    ///   WebAuthn passkey.
    /// * `passkey_rp_id_hash` — SHA-256 of the relying-party ID (hostname) that
    ///   enrolled that passkey; every assertion from it must carry this
    ///   `authenticatorData.rpIdHash`.
    /// * `policy_signer`, `price_guard` — linked guardrail contracts.
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        owner: Address,
        passkey_pubkey: BytesN<65>,
        passkey_rp_id_hash: BytesN<32>,
        policy_signer: Address,
        price_guard: Address,
        usdc_token: Address,
        eurc_token: Address,
    ) -> Result<(), SmartAccountError> {
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().persistent().set(
            &DataKey::TokenPair(usdc_token),
            &Symbol::new(&env, "USDC_USD"),
        );
        env.storage().persistent().set(
            &DataKey::TokenPair(eurc_token),
            &Symbol::new(&env, "EURC_USD"),
        );
        env.storage()
            .instance()
            .set(&DataKey::PolicySigner, &policy_signer);
        env.storage()
            .instance()
            .set(&DataKey::PriceGuard, &price_guard);
        env.storage().instance().set(&DataKey::Nonce, &0u64);
        env.storage()
            .persistent()
            .set(&DataKey::Passkey(passkey_pubkey), &passkey_rp_id_hash);
        env.storage().instance().set(&DataKey::PasskeyCount, &1u32);
        Ok(())
    }

    // ---------------------------------------------------------------------
    // Passkey management
    // ---------------------------------------------------------------------

    /// Register an additional passkey (e.g. a browser-created Touch ID
    /// credential) while keeping existing passkeys active for the agent.
    ///
    /// Requires a WebAuthn assertion from an already-registered passkey over
    /// `passkey_admin_digest("add", new_passkey, new_rp_id_hash)`. The relayer
    /// `owner` co-signs the transaction but cannot add a key on its own.
    /// `new_rp_id_hash` is SHA-256 of the hostname that enrolled the new
    /// credential and is stored with it for assertion verification.
    pub fn add_passkey(
        env: Env,
        owner: Address,
        signer: BytesN<65>,
        new_passkey: BytesN<65>,
        new_rp_id_hash: BytesN<32>,
        signature_payload: PasskeySignature,
    ) -> Result<(), SmartAccountError> {
        Self::require_owner(&env, &owner)?;
        if !Self::is_passkey(env.clone(), signer.clone()) {
            return Err(SmartAccountError::PasskeyNotRegistered);
        }
        let digest = Self::compute_passkey_admin_digest(
            &env,
            &Symbol::new(&env, "add"),
            &new_passkey,
            &new_rp_id_hash,
            Self::nonce(env.clone()),
        );
        Self::verify_webauthn(&env, &signer, &digest, &signature_payload)?;
        let key = DataKey::Passkey(new_passkey.clone());
        if env.storage().persistent().has(&key) {
            return Err(SmartAccountError::PasskeyAlreadyRegistered);
        }
        env.storage().persistent().set(&key, &new_rp_id_hash);
        let count = Self::passkey_count(env.clone()) + 1;
        env.storage().instance().set(&DataKey::PasskeyCount, &count);
        Self::bump_nonce(&env);
        PasskeyAdded {
            passkey: new_passkey,
            passkey_count: count,
        }
        .publish(&env);
        Ok(())
    }

    /// Revoke a passkey. Requires a WebAuthn assertion from a registered
    /// passkey over `passkey_admin_digest("remove", passkey)`. At least one
    /// passkey must remain registered.
    pub fn remove_passkey(
        env: Env,
        owner: Address,
        signer: BytesN<65>,
        passkey: BytesN<65>,
        signature_payload: PasskeySignature,
    ) -> Result<(), SmartAccountError> {
        Self::require_owner(&env, &owner)?;
        if !Self::is_passkey(env.clone(), signer.clone()) {
            return Err(SmartAccountError::PasskeyNotRegistered);
        }
        if !Self::is_passkey(env.clone(), passkey.clone()) {
            return Err(SmartAccountError::PasskeyNotRegistered);
        }
        let target_rp_id = Self::stored_rp_id(&env, &passkey)?;
        let digest = Self::compute_passkey_admin_digest(
            &env,
            &Symbol::new(&env, "remove"),
            &passkey,
            &target_rp_id,
            Self::nonce(env.clone()),
        );
        Self::verify_webauthn(&env, &signer, &digest, &signature_payload)?;
        let key = DataKey::Passkey(passkey.clone());
        let count = Self::passkey_count(env.clone());
        if count <= 1 {
            return Err(SmartAccountError::CannotRemoveLastPasskey);
        }
        env.storage().persistent().remove(&key);
        let new_count = count - 1;
        env.storage()
            .instance()
            .set(&DataKey::PasskeyCount, &new_count);
        Self::bump_nonce(&env);
        PasskeyRemoved {
            passkey,
            passkey_count: new_count,
        }
        .publish(&env);
        Ok(())
    }

    /// Update the linked guardrail contracts. Requires a WebAuthn assertion
    /// from a registered passkey over `guardians_digest(policy_signer, price_guard)`.
    pub fn set_guardians(
        env: Env,
        owner: Address,
        policy_signer: Address,
        price_guard: Address,
        passkey: BytesN<65>,
        signature_payload: PasskeySignature,
    ) -> Result<(), SmartAccountError> {
        Self::require_owner(&env, &owner)?;
        if !Self::is_passkey(env.clone(), passkey.clone()) {
            return Err(SmartAccountError::PasskeyNotRegistered);
        }
        let digest = Self::compute_guardians_digest(
            &env,
            &policy_signer,
            &price_guard,
            Self::nonce(env.clone()),
        );
        Self::verify_webauthn(&env, &passkey, &digest, &signature_payload)?;
        env.storage()
            .instance()
            .set(&DataKey::PolicySigner, &policy_signer);
        env.storage()
            .instance()
            .set(&DataKey::PriceGuard, &price_guard);
        Self::bump_nonce(&env);
        GuardiansUpdated {
            policy_signer,
            price_guard,
        }
        .publish(&env);
        Ok(())
    }

    // ---------------------------------------------------------------------
    // Treasury vault
    // ---------------------------------------------------------------------

    /// Pull `amount` of `token` from `from` into the smart account.
    pub fn deposit(
        env: Env,
        from: Address,
        token: Address,
        amount: i128,
    ) -> Result<i128, SmartAccountError> {
        from.require_auth();
        if amount <= 0 {
            return Err(SmartAccountError::InvalidAmount);
        }
        let contract = env.current_contract_address();
        token::Client::new(&env, &token).transfer(&from, &contract, &amount);
        Deposited {
            from,
            token: token.clone(),
            amount,
        }
        .publish(&env);
        Ok(token::Client::new(&env, &token).balance(&contract))
    }

    /// Withdraw `amount` of `token` to `to`. Requires a WebAuthn assertion
    /// from a registered passkey over `withdraw_digest(token, amount, to)`.
    /// The relayer `owner` co-signs and pays fees, but cannot move funds on its
    /// own. Not routed through the spending policy (treasury escape hatch),
    /// but always bound to a passkey and a single-use nonce.
    pub fn withdraw(
        env: Env,
        owner: Address,
        token: Address,
        amount: i128,
        to: Address,
        passkey: BytesN<65>,
        signature_payload: PasskeySignature,
    ) -> Result<i128, SmartAccountError> {
        Self::require_owner(&env, &owner)?;
        if amount <= 0 {
            return Err(SmartAccountError::InvalidAmount);
        }
        if !Self::is_passkey(env.clone(), passkey.clone()) {
            return Err(SmartAccountError::PasskeyNotRegistered);
        }
        let contract = env.current_contract_address();
        let client = token::Client::new(&env, &token);
        if client.balance(&contract) < amount {
            return Err(SmartAccountError::InsufficientBalance);
        }
        let nonce = Self::nonce(env.clone());
        let digest = Self::compute_withdraw_digest(&env, &token, amount, &to, nonce);
        Self::verify_webauthn(&env, &passkey, &digest, &signature_payload)?;
        client.transfer(&contract, &to, &amount);
        Self::bump_nonce(&env);
        Withdrawn {
            to,
            token,
            amount,
            nonce,
        }
        .publish(&env);
        Ok(client.balance(&contract))
    }

    // ---------------------------------------------------------------------
    // Guarded payments
    // ---------------------------------------------------------------------

    /// Execute a guardrailed payment.
    ///
    /// Flow: verify passkey assertion → PriceGuard.verify_rate → if blocked,
    /// emit `PaymentBlocked` and return `Blocked`; else PolicySigner.
    /// validate_and_record → if blocked, emit `PaymentBlocked` and return
    /// `Blocked`; else transfer tokens, consume the nonce and invoice id, emit
    /// `PaymentExecuted` and return `Executed(receipt)`.
    #[allow(clippy::too_many_arguments)]
    pub fn execute_payment(
        env: Env,
        owner: Address,
        to: Address,
        token: Address,
        amount: i128,
        invoice_id: BytesN<32>,
        fx_pair: Symbol,
        expected_rate: i128,
        passkey: BytesN<65>,
        signature_payload: PasskeySignature,
    ) -> Result<PaymentOutcome, SmartAccountError> {
        Self::require_owner(&env, &owner)?;

        if amount <= 0 {
            return Err(SmartAccountError::InvalidAmount);
        }
        if Self::is_zero(&invoice_id) {
            return Err(SmartAccountError::InvalidInvoice);
        }
        if env
            .storage()
            .persistent()
            .has(&DataKey::ProcessedInvoice(invoice_id.clone()))
        {
            return Err(SmartAccountError::InvoiceAlreadyPaid);
        }
        if !Self::is_passkey(env.clone(), passkey.clone()) {
            return Err(SmartAccountError::PasskeyNotRegistered);
        }

        let nonce = Self::nonce(env.clone());
        let digest = Self::compute_digest(
            &env,
            &to,
            &token,
            amount,
            &invoice_id,
            &fx_pair,
            expected_rate,
            nonce,
        );
        Self::verify_webauthn(&env, &passkey, &digest, &signature_payload)?;

        let contract = env.current_contract_address();
        let token_client = token::Client::new(&env, &token);
        if token_client.balance(&contract) < amount {
            return Err(SmartAccountError::InsufficientBalance);
        }

        // --- Stage 1: multi-oracle FX / stablecoin guard ------------------
        let price_guard: Address = env
            .storage()
            .instance()
            .get(&DataKey::PriceGuard)
            .ok_or(SmartAccountError::NotInitialized)?;
        let verified_rate =
            match Self::invoke_verify_rate(&env, &price_guard, &fx_pair, expected_rate) {
                Ok(rate) => rate,
                Err(code) => {
                    return Self::block(
                        &env,
                        STAGE_ORACLE,
                        ORACLE_CODE_OFFSET + code,
                        invoice_id,
                        amount,
                    );
                }
            };

        // --- Stage 2: programmable spend policy --------------------------
        let policy_signer: Address = env
            .storage()
            .instance()
            .get(&DataKey::PolicySigner)
            .ok_or(SmartAccountError::NotInitialized)?;
        if let Err(code) = Self::invoke_validate_and_record(&env, &policy_signer, &to, amount) {
            return Self::block(
                &env,
                STAGE_POLICY,
                POLICY_CODE_OFFSET + code,
                invoice_id,
                amount,
            );
        }

        // --- Stage 3: settle on-ledger -----------------------------------
        token_client.transfer(&contract, &to, &amount);

        let new_nonce = nonce + 1;
        env.storage().instance().set(&DataKey::Nonce, &new_nonce);
        env.storage()
            .persistent()
            .set(&DataKey::ProcessedInvoice(invoice_id.clone()), &true);

        let timestamp = env.ledger().timestamp();
        PaymentExecuted {
            invoice_id: invoice_id.clone(),
            to: to.clone(),
            token: token.clone(),
            amount,
            verified_rate,
            nonce: new_nonce,
            timestamp,
        }
        .publish(&env);

        Ok(PaymentOutcome::Executed(PaymentReceipt {
            invoice_id,
            to,
            token,
            amount,
            verified_rate,
            nonce: new_nonce,
            timestamp,
        }))
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    pub fn owner(env: Env) -> Result<Address, SmartAccountError> {
        env.storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(SmartAccountError::NotInitialized)
    }

    pub fn policy_signer(env: Env) -> Result<Address, SmartAccountError> {
        env.storage()
            .instance()
            .get(&DataKey::PolicySigner)
            .ok_or(SmartAccountError::NotInitialized)
    }

    pub fn price_guard(env: Env) -> Result<Address, SmartAccountError> {
        env.storage()
            .instance()
            .get(&DataKey::PriceGuard)
            .ok_or(SmartAccountError::NotInitialized)
    }

    pub fn nonce(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Nonce).unwrap_or(0)
    }

    pub fn passkey_count(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::PasskeyCount)
            .unwrap_or(0)
    }

    pub fn is_passkey(env: Env, passkey: BytesN<65>) -> bool {
        env.storage().persistent().has(&DataKey::Passkey(passkey))
    }

    /// RP ID hash registered for a passkey (SHA-256 of the enrolling hostname).
    pub fn passkey_rp_id(env: Env, passkey: BytesN<65>) -> Option<BytesN<32>> {
        env.storage().persistent().get(&DataKey::Passkey(passkey))
    }

    pub fn is_invoice_paid(env: Env, invoice_id: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::ProcessedInvoice(invoice_id))
    }

    pub fn balance(env: Env, token: Address) -> i128 {
        token::Client::new(&env, &token).balance(&env.current_contract_address())
    }

    /// Digest the passkey must sign for the next payment with the given
    /// parameters. Uses the account's current nonce.
    pub fn payment_digest(
        env: Env,
        to: Address,
        token: Address,
        amount: i128,
        invoice_id: BytesN<32>,
        fx_pair: Symbol,
        expected_rate: i128,
    ) -> BytesN<32> {
        Self::compute_digest(
            &env,
            &to,
            &token,
            amount,
            &invoice_id,
            &fx_pair,
            expected_rate,
            Self::nonce(env.clone()),
        )
    }

    /// Digest a registered passkey must sign to authorize `withdraw`.
    pub fn withdraw_digest(env: Env, token: Address, amount: i128, to: Address) -> BytesN<32> {
        Self::compute_withdraw_digest(&env, &token, amount, &to, Self::nonce(env.clone()))
    }

    /// Digest a registered passkey must sign to authorize `add_passkey`
    /// (`action = "add"`, pass the new passkey and its RP ID hash) or
    /// `remove_passkey` (`action = "remove"`, pass the passkey being removed and
    /// its stored RP ID hash).
    pub fn passkey_admin_digest(
        env: Env,
        action: Symbol,
        passkey: BytesN<65>,
        rp_id_hash: BytesN<32>,
    ) -> BytesN<32> {
        Self::compute_passkey_admin_digest(
            &env,
            &action,
            &passkey,
            &rp_id_hash,
            Self::nonce(env.clone()),
        )
    }

    /// Digest a registered passkey must sign to authorize `set_guardians`.
    pub fn guardians_digest(env: Env, policy_signer: Address, price_guard: Address) -> BytesN<32> {
        Self::compute_guardians_digest(&env, &policy_signer, &price_guard, Self::nonce(env.clone()))
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    #[allow(clippy::too_many_arguments)]
    fn bump_nonce(env: &Env) -> u64 {
        let next = Self::nonce(env.clone()) + 1;
        env.storage().instance().set(&DataKey::Nonce, &next);
        next
    }

    /// SHA256("ORBITALPAY_WITHDRAW_V1" || XDR(contract) || XDR(token) ||
    ///        amount_be16 || XDR(to) || nonce_be8)
    fn compute_withdraw_digest(
        env: &Env,
        token: &Address,
        amount: i128,
        to: &Address,
        nonce: u64,
    ) -> BytesN<32> {
        let mut payload = Bytes::new(env);
        payload.extend_from_slice(DOMAIN_WITHDRAW);
        payload.append(&env.current_contract_address().to_xdr(env));
        payload.append(&token.clone().to_xdr(env));
        payload.extend_from_slice(&amount.to_be_bytes());
        payload.append(&to.clone().to_xdr(env));
        payload.extend_from_slice(&nonce.to_be_bytes());
        env.crypto().sha256(&payload).to_bytes()
    }

    /// SHA256("ORBITALPAY_PASSKEY_ADMIN_V1" || XDR(contract) || XDR(action) ||
    ///        passkey(65) || rp_id_hash(32) || nonce_be8)
    fn compute_passkey_admin_digest(
        env: &Env,
        action: &Symbol,
        passkey: &BytesN<65>,
        rp_id_hash: &BytesN<32>,
        nonce: u64,
    ) -> BytesN<32> {
        let mut payload = Bytes::new(env);
        payload.extend_from_slice(DOMAIN_PASSKEY_ADMIN);
        payload.append(&env.current_contract_address().to_xdr(env));
        payload.append(&action.clone().to_xdr(env));
        payload.append(&passkey.clone().into());
        payload.extend_from_slice(&rp_id_hash.to_array());
        payload.extend_from_slice(&nonce.to_be_bytes());
        env.crypto().sha256(&payload).to_bytes()
    }

    /// SHA256("ORBITALPAY_GUARDIANS_V1" || XDR(contract) || XDR(policy) ||
    ///        XDR(price_guard) || nonce_be8)
    fn compute_guardians_digest(
        env: &Env,
        policy_signer: &Address,
        price_guard: &Address,
        nonce: u64,
    ) -> BytesN<32> {
        let mut payload = Bytes::new(env);
        payload.extend_from_slice(DOMAIN_GUARDIANS);
        payload.append(&env.current_contract_address().to_xdr(env));
        payload.append(&policy_signer.clone().to_xdr(env));
        payload.append(&price_guard.clone().to_xdr(env));
        payload.extend_from_slice(&nonce.to_be_bytes());
        env.crypto().sha256(&payload).to_bytes()
    }

    #[allow(clippy::too_many_arguments)]
    fn compute_digest(
        env: &Env,
        to: &Address,
        token: &Address,
        amount: i128,
        invoice_id: &BytesN<32>,
        fx_pair: &Symbol,
        expected_rate: i128,
        nonce: u64,
    ) -> BytesN<32> {
        let mut payload = Bytes::new(env);
        payload.extend_from_slice(DOMAIN);
        payload.append(&env.current_contract_address().to_xdr(env));
        payload.append(&to.clone().to_xdr(env));
        payload.append(&token.clone().to_xdr(env));
        payload.extend_from_slice(&amount.to_be_bytes());
        payload.append(&invoice_id.clone().into());
        payload.append(&fx_pair.clone().to_xdr(env));
        payload.extend_from_slice(&expected_rate.to_be_bytes());
        payload.extend_from_slice(&nonce.to_be_bytes());
        env.crypto().sha256(&payload).to_bytes()
    }

    /// Cross-contract call to `PriceGuard.verify_rate(pair, quoted_rate)`.
    /// Returns the verified median or the raw OracleError code.
    fn invoke_verify_rate(
        env: &Env,
        price_guard: &Address,
        fx_pair: &Symbol,
        expected_rate: i128,
    ) -> Result<i128, u32> {
        let mut args: Vec<Val> = Vec::new(env);
        args.push_back(fx_pair.clone().into_val(env));
        args.push_back(expected_rate.into_val(env));
        match env.try_invoke_contract::<i128, soroban_sdk::Error>(
            price_guard,
            &Symbol::new(env, "verify_rate"),
            args,
        ) {
            Ok(Ok(rate)) => Ok(rate),
            Ok(Err(_)) => Err(999),
            Err(Ok(host_error)) => Err(Self::contract_error_code(host_error)),
            Err(Err(_)) => Err(999),
        }
    }

    /// Cross-contract call to `PriceGuard.get_verified_rate(pair)`.
    /// Returns the verified median or the raw OracleError code.
    fn invoke_get_verified_rate(
        env: &Env,
        price_guard: &Address,
        fx_pair: &Symbol,
    ) -> Result<i128, u32> {
        let mut args: Vec<Val> = Vec::new(env);
        args.push_back(fx_pair.clone().into_val(env));
        match env.try_invoke_contract::<i128, soroban_sdk::Error>(
            price_guard,
            &Symbol::new(env, "get_verified_rate"),
            args,
        ) {
            Ok(Ok(rate)) => Ok(rate),
            Ok(Err(_)) => Err(999),
            Err(Ok(host_error)) => Err(Self::contract_error_code(host_error)),
            Err(Err(_)) => Err(999),
        }
    }

    /// Cross-contract call to `PolicySigner.validate_and_record(merchant, amount)`.
    fn invoke_validate_and_record(
        env: &Env,
        policy_signer: &Address,
        merchant: &Address,
        amount: i128,
    ) -> Result<(), u32> {
        let mut args: Vec<Val> = Vec::new(env);
        args.push_back(merchant.clone().into_val(env));
        args.push_back(amount.into_val(env));
        match env.try_invoke_contract::<(), soroban_sdk::Error>(
            policy_signer,
            &Symbol::new(env, "validate_and_record"),
            args,
        ) {
            Ok(Ok(())) => Ok(()),
            Ok(Err(_)) => Err(999),
            Err(Ok(host_error)) => Err(Self::contract_error_code(host_error)),
            Err(Err(_)) => Err(999),
        }
    }

    fn contract_error_code(err: soroban_sdk::Error) -> u32 {
        match InvokeError::from(err) {
            InvokeError::Contract(code) => code,
            InvokeError::Abort => 999,
        }
    }

    fn stored_rp_id(env: &Env, passkey: &BytesN<65>) -> Result<BytesN<32>, SmartAccountError> {
        env.storage()
            .persistent()
            .get(&DataKey::Passkey(passkey.clone()))
            .ok_or(SmartAccountError::PasskeyNotRegistered)
    }

    fn verify_webauthn(
        env: &Env,
        passkey: &BytesN<65>,
        digest: &BytesN<32>,
        assertion: &PasskeySignature,
    ) -> Result<(), SmartAccountError> {
        let rp_id_hash = Self::stored_rp_id(env, passkey)?;
        match verify_passkey(env, passkey, &rp_id_hash, digest, assertion) {
            Ok(()) => Ok(()),
            Err(AuthError::InvalidChallenge) => Err(SmartAccountError::InvalidChallenge),
            Err(_) => Err(SmartAccountError::InvalidSignature),
        }
    }

    fn block(
        env: &Env,
        stage: u32,
        code: u32,
        invoice_id: BytesN<32>,
        amount: i128,
    ) -> Result<PaymentOutcome, SmartAccountError> {
        PaymentBlocked {
            invoice_id: invoice_id.clone(),
            stage,
            code,
            amount,
        }
        .publish(env);
        Ok(PaymentOutcome::Blocked(BlockedPayment {
            invoice_id,
            stage,
            code,
            amount,
        }))
    }

    fn require_owner(env: &Env, owner: &Address) -> Result<(), SmartAccountError> {
        let stored: Address = env
            .storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(SmartAccountError::NotInitialized)?;
        if &stored != owner {
            return Err(SmartAccountError::Unauthorized);
        }
        owner.require_auth();
        Ok(())
    }

    fn is_zero(bytes: &BytesN<32>) -> bool {
        let arr = bytes.to_array();
        let mut i = 0;
        while i < 32 {
            if arr[i] != 0 {
                return false;
            }
            i += 1;
        }
        true
    }
}

/// Custom-account authorization (`__check_auth`).
///
/// The SmartAccount address can itself be used as a payer/authorizer (e.g. an
/// x402 exact-scheme `transfer` from the account to a merchant). The host calls
/// this hook with the Soroban auth digest and every invocation being authorized.
/// It verifies a WebAuthn assertion from a registered passkey over the auth
/// digest and enforces both guardrails on each token `transfer` context:
///
/// * the token contract must be a registered stablecoin (USDC/EURC SAC);
/// * `from` must be this account and `amount` positive;
/// * PriceGuard must verify the stablecoin feed (freshness + source divergence);
/// * PolicySigner must accept the spend (per-tx cap, daily limit, allowlist).
///
/// Any other invocation type is rejected. This is what lets a standard x402
/// client settle a payment directly from the passkey account.
#[contractimpl]
impl CustomAccountInterface for SmartAccount {
    type Signature = AccountAuthSignature;
    type Error = SmartAccountError;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signatures: AccountAuthSignature,
        auth_contexts: Vec<Context>,
    ) -> Result<(), SmartAccountError> {
        if !Self::is_passkey(env.clone(), signatures.passkey.clone()) {
            return Err(SmartAccountError::PasskeyNotRegistered);
        }
        let digest: BytesN<32> = signature_payload.to_bytes();
        let assertion = PasskeySignature {
            authenticator_data: signatures.authenticator_data,
            client_data_json: signatures.client_data_json,
            signature: signatures.signature,
        };
        Self::verify_webauthn(&env, &signatures.passkey, &digest, &assertion)?;

        if auth_contexts.is_empty() {
            return Err(SmartAccountError::UnsupportedAuthContext);
        }
        let price_guard: Address = env
            .storage()
            .instance()
            .get(&DataKey::PriceGuard)
            .ok_or(SmartAccountError::NotInitialized)?;
        let policy_signer: Address = env
            .storage()
            .instance()
            .get(&DataKey::PolicySigner)
            .ok_or(SmartAccountError::NotInitialized)?;
        let me = env.current_contract_address();

        for context in auth_contexts.iter() {
            match context {
                Context::Contract(call) => {
                    if call.fn_name != Symbol::new(&env, "transfer") || call.args.len() != 3 {
                        return Err(SmartAccountError::UnsupportedAuthContext);
                    }
                    let from = Address::try_from_val(&env, &call.args.get_unchecked(0))
                        .map_err(|_| SmartAccountError::UnsupportedAuthContext)?;
                    let to = Address::try_from_val(&env, &call.args.get_unchecked(1))
                        .map_err(|_| SmartAccountError::UnsupportedAuthContext)?;
                    let amount = i128::try_from_val(&env, &call.args.get_unchecked(2))
                        .map_err(|_| SmartAccountError::UnsupportedAuthContext)?;
                    if from != me || amount <= 0 {
                        return Err(SmartAccountError::UnsupportedAuthContext);
                    }
                    let pair: Symbol = env
                        .storage()
                        .persistent()
                        .get(&DataKey::TokenPair(call.contract.clone()))
                        .ok_or(SmartAccountError::UnsupportedAuthContext)?;
                    Self::invoke_get_verified_rate(&env, &price_guard, &pair)
                        .map_err(|_| SmartAccountError::OracleRejected)?;
                    Self::invoke_validate_and_record(&env, &policy_signer, &to, amount)
                        .map_err(|_| SmartAccountError::PolicyRejected)?;
                }
                _ => return Err(SmartAccountError::UnsupportedAuthContext),
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use base64::Engine as _;
    use p256::ecdsa::signature::hazmat::PrehashSigner;
    use p256::ecdsa::{Signature, SigningKey};
    use policy_signer::{PolicyError, PolicySigner, PolicySignerClient};
    use price_guard::{OracleError, PriceGuard, PriceGuardClient};
    use sha2::{Digest as _, Sha256};
    use soroban_sdk::symbol_short;
    use soroban_sdk::testutils::{Address as _, Ledger};

    const START_TS: u64 = 1_700_000_000;
    const USDC: i128 = 10_000_000; // 1.0000000
    const MAX_TX: i128 = 50 * USDC;
    const DAILY: i128 = 200 * USDC;
    const USD_UGX_RATE: i128 = 36_850_000_000; // 3685.0000000

    struct Harness<'a> {
        env: &'a Env,
        owner: Address,
        merchant: Address,
        token: Address,
        account: SmartAccountClient<'a>,
        policy: PolicySignerClient<'a>,
        signing_key: SigningKey,
        passkey: BytesN<65>,
    }

    fn setup(env: &Env) -> Harness<'_> {
        env.mock_all_auths();
        env.ledger().set_timestamp(START_TS);

        let owner = Address::generate(env);
        let merchant = Address::generate(env);
        let oracle_admin = Address::generate(env);

        let signing_key = SigningKey::from_slice(&[7u8; 32]).unwrap();
        let passkey = pubkey_bytes(env, &signing_key);

        // PolicySigner and PriceGuard require the admin passkey to sign config
        // changes; the relayer owner/admin only co-signs the transaction.
        let rp_id = orbital_auth::testutils::test_rp_id_hash(env);
        let policy_id = env.register(PolicySigner, (&owner, &passkey, &rp_id, MAX_TX, DAILY));
        let policy = PolicySignerClient::new(env, &policy_id);
        let merchant_digest = policy.merchant_digest(&merchant, &true);
        let merchant_sig = sign_digest(env, &signing_key, merchant_digest);
        policy.set_merchant(&owner, &merchant, &true, &passkey, &merchant_sig);

        let oracle_id = env.register(
            PriceGuard,
            (&oracle_admin, &passkey, &rp_id, 3_600u64, 150u32),
        );
        let oracle = PriceGuardClient::new(env, &oracle_id);
        let pair = symbol_short!("USD_UGX");
        let feed_digest =
            oracle.feed_digest(&pair, &36_840_000_000i128, &36_860_000_000i128, &START_TS);
        let feed_sig = sign_digest(env, &signing_key, feed_digest);
        oracle.update_feeds(
            &oracle_admin,
            &pair,
            &36_840_000_000i128,
            &36_860_000_000i128,
            &START_TS,
            &passkey,
            &feed_sig,
        );
        // Stablecoin feed used by custom-account (x402) transfer authorization.
        let usdc_pair = symbol_short!("USDC_USD");
        let usdc_digest =
            oracle.feed_digest(&usdc_pair, &10_000_000i128, &10_000_000i128, &START_TS);
        let usdc_sig = sign_digest(env, &signing_key, usdc_digest);
        oracle.update_feeds(
            &oracle_admin,
            &usdc_pair,
            &10_000_000i128,
            &10_000_000i128,
            &START_TS,
            &passkey,
            &usdc_sig,
        );

        // Token contracts must exist before SmartAccount registers their FX pairs.
        let token_admin = Address::generate(env);
        let sac = env.register_stellar_asset_contract_v2(token_admin.clone());
        let token = sac.address();
        let eurc_sac = env.register_stellar_asset_contract_v2(token_admin.clone());
        let eurc_token = eurc_sac.address();

        let account_id = env.register(
            SmartAccount,
            (
                &owner,
                &passkey,
                &rp_id,
                &policy_id,
                &oracle_id,
                &token,
                &eurc_token,
            ),
        );
        let account = SmartAccountClient::new(env, &account_id);

        // Mint a Stellar asset contract and fund the smart account.
        let asset_client = soroban_sdk::token::StellarAssetClient::new(env, &token);
        asset_client.mint(&owner, &(1_000 * USDC));
        account.deposit(&owner, &token, &(1_000 * USDC));

        Harness {
            env,
            owner,
            merchant,
            token,
            account,
            policy,
            signing_key,
            passkey,
        }
    }

    fn pubkey_bytes(env: &Env, sk: &SigningKey) -> BytesN<65> {
        let point = sk.verifying_key().to_encoded_point(false);
        let mut bytes = [0u8; 65];
        bytes.copy_from_slice(point.as_bytes());
        BytesN::from_array(env, &bytes)
    }

    fn invoice_id(env: &Env, seed: u8) -> BytesN<32> {
        let mut bytes = [0u8; 32];
        bytes[0] = seed;
        bytes[31] = seed.wrapping_mul(3);
        BytesN::from_array(env, &bytes)
    }

    /// Signs an arbitrary 32-byte digest with a P-256 key, producing a real
    /// WebAuthn assertion (rpIdHash || flags || signCount, clientDataJSON with
    /// challenge = base64url(digest), ES256 low-S signature).
    fn sign_digest(env: &Env, signing_key: &SigningKey, digest: BytesN<32>) -> PasskeySignature {
        let digest_arr = digest.to_array();
        let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest_arr);
        let client_data = std::format!(
            "{{\"type\":\"webauthn.get\",\"challenge\":\"{}\",\"origin\":\"http://localhost:3000\",\"crossOrigin\":false}}",
            challenge
        );
        let mut auth_data = [0u8; 37]; // rpIdHash(32) || flags || signCount(4)
        auth_data[..32].copy_from_slice(&Sha256::digest(b"localhost"));
        auth_data[32] = 0x05; // UP + UV
        auth_data[36] = 1;

        let mut hasher = Sha256::new();
        hasher.update(client_data.as_bytes());
        let client_hash = hasher.finalize();
        let mut signed = std::vec::Vec::new();
        signed.extend_from_slice(&auth_data);
        signed.extend_from_slice(&client_hash);
        let msg_hash = Sha256::digest(&signed);

        // Sign the 32-byte digest directly (prehash), matching WebAuthn ES256.
        let signature: Signature = signing_key.sign_prehash(&msg_hash).unwrap();
        // Soroban's secp256r1 verifier requires low-S ECDSA signatures.
        let signature = signature.normalize_s().unwrap_or(signature);
        let mut sig_bytes = [0u8; 64];
        sig_bytes.copy_from_slice(&signature.to_bytes());

        PasskeySignature {
            authenticator_data: Bytes::from_slice(env, &auth_data),
            client_data_json: Bytes::from_slice(env, client_data.as_bytes()),
            signature: BytesN::from_array(env, &sig_bytes),
        }
    }

    fn sign_assertion(env: &Env, h: &Harness<'_>, digest: BytesN<32>) -> PasskeySignature {
        sign_digest(env, &h.signing_key, digest)
    }

    #[allow(clippy::too_many_arguments)]
    fn assertion(
        env: &Env,
        h: &Harness<'_>,
        to: &Address,
        token: &Address,
        amount: i128,
        invoice_id: &BytesN<32>,
        pair: &Symbol,
        expected_rate: i128,
    ) -> (BytesN<65>, PasskeySignature) {
        let digest = h
            .account
            .payment_digest(to, token, &amount, invoice_id, pair, &expected_rate);
        (h.passkey.clone(), sign_assertion(env, h, digest))
    }

    fn execute(
        h: &Harness<'_>,
        invoice_id: &BytesN<32>,
        amount: i128,
        pair: &Symbol,
        expected_rate: i128,
    ) -> Result<PaymentOutcome, SmartAccountError> {
        let (pk, sig) = assertion(
            h.env,
            h,
            &h.merchant,
            &h.token,
            amount,
            invoice_id,
            pair,
            expected_rate,
        );
        match h.account.try_execute_payment(
            &h.owner,
            &h.merchant,
            &h.token,
            &amount,
            invoice_id,
            pair,
            &expected_rate,
            &pk,
            &sig,
        ) {
            Ok(Ok(outcome)) => Ok(outcome),
            Ok(Err(_)) => panic!("unexpected conversion error"),
            Err(Ok(err)) => Err(err),
            Err(Err(err)) => panic!("unexpected invoke error: {err:?}"),
        }
    }

    #[test]
    fn passkey_assertion_verifies_directly() {
        let env = Env::default();
        let h = setup(&env);
        let inv = invoice_id(&env, 99);
        let pair = symbol_short!("USD_UGX");
        let amount = 5 * USDC;
        let digest =
            h.account
                .payment_digest(&h.merchant, &h.token, &amount, &inv, &pair, &USD_UGX_RATE);
        let (pk, sig) = assertion(
            &env,
            &h,
            &h.merchant,
            &h.token,
            amount,
            &inv,
            &pair,
            USD_UGX_RATE,
        );
        env.as_contract(&h.account.address, || {
            SmartAccount::verify_webauthn(&env, &pk, &digest, &sig).unwrap();
        });
    }

    #[test]
    fn rejects_assertions_with_wrong_rp_id_flags_or_type() {
        let env = Env::default();
        let h = setup(&env);
        let inv = invoice_id(&env, 98);
        let pair = symbol_short!("USD_UGX");
        let amount = 5 * USDC;
        let digest =
            h.account
                .payment_digest(&h.merchant, &h.token, &amount, &inv, &pair, &USD_UGX_RATE);
        let rp: [u8; 32] = Sha256::digest(b"localhost").into();
        let check = |sig: &PasskeySignature| {
            env.as_contract(&h.account.address, || {
                SmartAccount::verify_webauthn(&env, &h.passkey, &digest, sig)
            })
        };

        // A different relying party (rpIdHash) is rejected even with a valid signature.
        let wrong_rp = [7u8; 32];
        let sig = orbital_auth::testutils::sign_digest_with(
            &env,
            &h.signing_key,
            &wrong_rp,
            0x05,
            "webauthn.get",
            &digest,
        );
        assert_eq!(check(&sig), Err(SmartAccountError::InvalidSignature));

        // User presence without user verification (UP only) is rejected.
        let sig = orbital_auth::testutils::sign_digest_with(
            &env,
            &h.signing_key,
            &rp,
            0x01,
            "webauthn.get",
            &digest,
        );
        assert_eq!(check(&sig), Err(SmartAccountError::InvalidSignature));

        // A registration ceremony ("webauthn.create") is not a login assertion.
        let sig = orbital_auth::testutils::sign_digest_with(
            &env,
            &h.signing_key,
            &rp,
            0x05,
            "webauthn.create",
            &digest,
        );
        assert_eq!(check(&sig), Err(SmartAccountError::InvalidSignature));

        // Control: matching rpIdHash, UP+UV flags and webauthn.get passes.
        let sig = orbital_auth::testutils::sign_digest_with(
            &env,
            &h.signing_key,
            &rp,
            0x05,
            "webauthn.get",
            &digest,
        );
        assert!(check(&sig).is_ok());
    }

    #[test]
    fn happy_path_settles_payment_and_binds_passkey() {
        let env = Env::default();
        let h = setup(&env);
        let inv = invoice_id(&env, 1);
        let amount = 185_000_000i128; // 18.50 USDC (7 decimals)

        let outcome = execute(&h, &inv, amount, &symbol_short!("USD_UGX"), USD_UGX_RATE).unwrap();
        match outcome {
            PaymentOutcome::Executed(receipt) => {
                assert_eq!(receipt.amount, amount);
                assert_eq!(receipt.verified_rate, USD_UGX_RATE);
                assert_eq!(receipt.nonce, 1);
                assert_eq!(receipt.timestamp, START_TS);
            }
            PaymentOutcome::Blocked(_) => panic!("expected executed payment"),
        }

        assert_eq!(h.account.nonce(), 1);
        assert_eq!(h.account.balance(&h.token), 1_000 * USDC - amount);
        assert_eq!(h.account.balance(&h.token), 9_815_000_000); // 981.50 USDC
        assert!(h.account.is_invoice_paid(&inv));
        assert_eq!(h.policy.get_policy().spent_today, amount);
        assert_eq!(h.policy.get_policy().remaining_today, DAILY - amount);
    }

    #[test]
    fn blocks_payment_over_tx_cap_without_moving_funds() {
        let env = Env::default();
        let h = setup(&env);
        let inv = invoice_id(&env, 2);

        let outcome = execute(
            &h,
            &inv,
            120 * USDC,
            &symbol_short!("USD_UGX"),
            USD_UGX_RATE,
        )
        .unwrap();
        match outcome {
            PaymentOutcome::Blocked(blocked) => {
                assert_eq!(blocked.stage, STAGE_POLICY);
                assert_eq!(
                    blocked.code,
                    POLICY_CODE_OFFSET + PolicyError::ExceedsTxCap as u32
                );
                assert_eq!(blocked.amount, 120 * USDC);
            }
            PaymentOutcome::Executed(_) => panic!("expected policy block"),
        }

        assert_eq!(h.account.nonce(), 0);
        assert_eq!(h.account.balance(&h.token), 1_000 * USDC);
        assert!(!h.account.is_invoice_paid(&inv));
        assert_eq!(h.policy.get_policy().spent_today, 0);
    }

    #[test]
    fn blocks_stale_oracle_and_manipulated_rate() {
        let env = Env::default();
        let h = setup(&env);
        let pair = symbol_short!("USD_UGX");
        let inv = invoice_id(&env, 3);

        // Slippage beyond 1.5% is blocked by PriceGuard.verify_rate.
        let outcome = execute(&h, &inv, 10 * USDC, &pair, 37_500_000_000i128).unwrap();
        match outcome {
            PaymentOutcome::Blocked(blocked) => {
                assert_eq!(blocked.stage, STAGE_ORACLE);
                assert_eq!(
                    blocked.code,
                    ORACLE_CODE_OFFSET + OracleError::PriceDeviationExceeded as u32
                );
            }
            PaymentOutcome::Executed(_) => panic!("expected oracle deviation block"),
        }

        // Age the observation past the freshness window → ErrStaleOracle.
        env.ledger().set_timestamp(START_TS + 3_601);
        let outcome = execute(&h, &inv, 10 * USDC, &pair, USD_UGX_RATE).unwrap();
        match outcome {
            PaymentOutcome::Blocked(blocked) => {
                assert_eq!(blocked.stage, STAGE_ORACLE);
                assert_eq!(
                    blocked.code,
                    ORACLE_CODE_OFFSET + OracleError::StaleOracle as u32
                );
            }
            PaymentOutcome::Executed(_) => panic!("expected stale oracle block"),
        }
        assert_eq!(h.account.nonce(), 0);
        assert_eq!(h.policy.get_policy().spent_today, 0);
    }

    #[test]
    fn rejects_invoice_replay_and_bad_passkeys_or_challenges() {
        let env = Env::default();
        let h = setup(&env);
        let inv = invoice_id(&env, 4);
        let pair = symbol_short!("USD_UGX");
        let amount = 5 * USDC;

        execute(&h, &inv, amount, &pair, USD_UGX_RATE).unwrap();

        // Same invoice id cannot be paid twice.
        let replay = execute(&h, &inv, amount, &pair, USD_UGX_RATE);
        assert_eq!(replay, Err(SmartAccountError::InvoiceAlreadyPaid));

        // Unregistered passkey is rejected before any signature work.
        let other_key = SigningKey::from_slice(&[9u8; 32]).unwrap();
        let other_pk = pubkey_bytes(&env, &other_key);
        let (_, mut sig) = assertion(
            &env,
            &h,
            &h.merchant,
            &h.token,
            amount,
            &invoice_id(&env, 5),
            &pair,
            USD_UGX_RATE,
        );
        sig.client_data_json =
            Bytes::from_slice(&env, b"{\"type\":\"webauthn.get\",\"challenge\":\"wrong\"}");
        let result = h.account.try_execute_payment(
            &h.owner,
            &h.merchant,
            &h.token,
            &amount,
            &invoice_id(&env, 5),
            &pair,
            &USD_UGX_RATE,
            &other_pk,
            &sig,
        );
        assert_eq!(result, Err(Ok(SmartAccountError::PasskeyNotRegistered)));

        // Registered passkey with a challenge for another intent is rejected.
        let wrong = h.account.try_execute_payment(
            &h.owner,
            &h.merchant,
            &h.token,
            &amount,
            &invoice_id(&env, 6),
            &pair,
            &USD_UGX_RATE,
            &h.passkey,
            &sig,
        );
        assert_eq!(wrong, Err(Ok(SmartAccountError::InvalidChallenge)));

        // Wrong owner cannot drive the account.
        let intruder = Address::generate(&env);
        let (pk, good_sig) = assertion(
            &env,
            &h,
            &h.merchant,
            &h.token,
            amount,
            &invoice_id(&env, 7),
            &pair,
            USD_UGX_RATE,
        );
        let unauthorized = h.account.try_execute_payment(
            &intruder,
            &h.merchant,
            &h.token,
            &amount,
            &invoice_id(&env, 7),
            &pair,
            &USD_UGX_RATE,
            &pk,
            &good_sig,
        );
        assert_eq!(unauthorized, Err(Ok(SmartAccountError::Unauthorized)));
    }

    #[test]
    fn manages_multiple_passkeys_and_never_removes_the_last() {
        let env = Env::default();
        let h = setup(&env);
        let second_key = SigningKey::from_slice(&[11u8; 32]).unwrap();
        let second = pubkey_bytes(&env, &second_key);
        let rp_id = orbital_auth::testutils::test_rp_id_hash(&env);
        let second_rp_id = orbital_auth::testutils::test_rp_id_hash(&env);

        // Adding a passkey requires a WebAuthn assertion from an existing passkey.
        let add_digest =
            h.account
                .passkey_admin_digest(&symbol_short!("add"), &second, &second_rp_id);
        let add_sig = sign_assertion(&env, &h, add_digest);
        h.account
            .add_passkey(&h.owner, &h.passkey, &second, &second_rp_id, &add_sig);
        assert_eq!(h.account.passkey_count(), 2);
        assert!(h.account.is_passkey(&second.clone()));
        assert_eq!(h.account.passkey_rp_id(&second), Some(second_rp_id.clone()));

        // Duplicate registration is rejected even with a fresh valid assertion.
        let dup_digest =
            h.account
                .passkey_admin_digest(&symbol_short!("add"), &second, &second_rp_id);
        let dup_sig = sign_assertion(&env, &h, dup_digest);
        assert_eq!(
            h.account
                .try_add_passkey(&h.owner, &h.passkey, &second, &second_rp_id, &dup_sig),
            Err(Ok(SmartAccountError::PasskeyAlreadyRegistered))
        );

        // Removing a passkey requires a fresh assertion over the "remove" digest.
        let rem_digest =
            h.account
                .passkey_admin_digest(&symbol_short!("remove"), &second, &second_rp_id);
        let rem_sig = sign_assertion(&env, &h, rem_digest);
        h.account
            .remove_passkey(&h.owner, &h.passkey, &second, &rem_sig);
        assert_eq!(h.account.passkey_count(), 1);

        // The last passkey can never be removed.
        let last_digest =
            h.account
                .passkey_admin_digest(&symbol_short!("remove"), &h.passkey, &rp_id);
        let last_sig = sign_assertion(&env, &h, last_digest);
        assert_eq!(
            h.account
                .try_remove_passkey(&h.owner, &h.passkey, &h.passkey, &last_sig),
            Err(Ok(SmartAccountError::CannotRemoveLastPasskey))
        );

        // Unregistered removal reports the right error.
        assert_eq!(
            h.account
                .try_remove_passkey(&h.owner, &h.passkey, &second, &last_sig),
            Err(Ok(SmartAccountError::PasskeyNotRegistered))
        );
    }

    #[test]
    fn policy_daily_limit_blocks_after_cap_and_withdraw_requires_owner() {
        let env = Env::default();
        let h = setup(&env);
        let pair = symbol_short!("USD_UGX");

        // Three x 50 USDC = 150; a fourth x 50 would hit 200 (allowed); fifth is blocked.
        for seed in 10..14u8 {
            let outcome =
                execute(&h, &invoice_id(&env, seed), 50 * USDC, &pair, USD_UGX_RATE).unwrap();
            assert!(matches!(outcome, PaymentOutcome::Executed(_)));
        }
        assert_eq!(h.policy.get_policy().spent_today, DAILY);

        let outcome = execute(&h, &invoice_id(&env, 14), USDC, &pair, USD_UGX_RATE).unwrap();
        match outcome {
            PaymentOutcome::Blocked(blocked) => {
                assert_eq!(blocked.stage, STAGE_POLICY);
                assert_eq!(
                    blocked.code,
                    POLICY_CODE_OFFSET + PolicyError::ExceedsDailyLimit as u32
                );
            }
            PaymentOutcome::Executed(_) => panic!("expected daily limit block"),
        }

        // Passkey-authorized withdrawal from the vault.
        let dest = Address::generate(&env);
        let wd_digest = h.account.withdraw_digest(&h.token, &(10 * USDC), &dest);
        let wd_sig = sign_assertion(&env, &h, wd_digest);
        let remaining =
            h.account
                .withdraw(&h.owner, &h.token, &(10 * USDC), &dest, &h.passkey, &wd_sig);
        assert_eq!(remaining, 1_000 * USDC - DAILY - 10 * USDC);
        assert_eq!(
            soroban_sdk::token::Client::new(&env, &h.token).balance(&dest),
            10 * USDC
        );

        // Non-owner cannot withdraw even with a valid passkey assertion.
        let intruder = Address::generate(&env);
        let intruder_digest = h.account.withdraw_digest(&h.token, &(USDC), &dest);
        let intruder_sig = sign_assertion(&env, &h, intruder_digest);
        assert_eq!(
            h.account.try_withdraw(
                &intruder,
                &h.token,
                &(USDC),
                &dest,
                &h.passkey,
                &intruder_sig
            ),
            Err(Ok(SmartAccountError::Unauthorized))
        );
    }

    #[test]
    fn relayer_owner_alone_cannot_move_funds_or_change_account() {
        let env = Env::default();
        let h = setup(&env);
        let dest = Address::generate(&env);

        // A withdrawal without a valid passkey assertion is rejected. An
        // assertion signed for a different digest (e.g. a payment) fails the
        // WebAuthn challenge binding.
        let payment_digest = h.account.payment_digest(
            &h.merchant,
            &h.token,
            &(USDC),
            &invoice_id(&env, 42),
            &symbol_short!("USD_UGX"),
            &USD_UGX_RATE,
        );
        let wrong_sig = sign_assertion(&env, &h, payment_digest);
        let res =
            h.account
                .try_withdraw(&h.owner, &h.token, &(USDC), &dest, &h.passkey, &wrong_sig);
        assert!(
            res.is_err(),
            "withdraw must reject a signature for another digest"
        );
        assert_eq!(
            soroban_sdk::token::Client::new(&env, &h.token).balance(&dest),
            0
        );

        // An unregistered passkey is rejected before signature verification.
        let stranger_key = SigningKey::from_slice(&[9u8; 32]).unwrap();
        let stranger = pubkey_bytes(&env, &stranger_key);
        let wd_digest = h.account.withdraw_digest(&h.token, &(USDC), &dest);
        let wd_sig = sign_assertion(&env, &h, wd_digest);
        assert_eq!(
            h.account
                .try_withdraw(&h.owner, &h.token, &(USDC), &dest, &stranger, &wd_sig),
            Err(Ok(SmartAccountError::PasskeyNotRegistered))
        );

        // Guardian updates require a passkey assertion too.
        let rp_id = orbital_auth::testutils::test_rp_id_hash(&env);
        let policy_id = env.register(PolicySigner, (&h.owner, &h.passkey, &rp_id, MAX_TX, DAILY));
        let oracle_id = env.register(PriceGuard, (&h.owner, &h.passkey, &rp_id, 3_600u64, 150u32));
        let forged_digest = h.account.guardians_digest(&policy_id, &oracle_id);
        let forged_sig = sign_assertion(&env, &h, forged_digest);
        // Wrong passkey address (unregistered) cannot update guardians.
        assert_eq!(
            h.account
                .try_set_guardians(&h.owner, &policy_id, &oracle_id, &stranger, &forged_sig),
            Err(Ok(SmartAccountError::PasskeyNotRegistered))
        );

        // With the registered passkey and a matching assertion it succeeds.
        let g_digest = h.account.guardians_digest(&policy_id, &oracle_id);
        let g_sig = sign_assertion(&env, &h, g_digest);
        h.account
            .set_guardians(&h.owner, &policy_id, &oracle_id, &h.passkey, &g_sig);
    }

    #[test]
    fn custom_account_auth_enforces_guards_on_token_transfers() {
        use soroban_sdk::auth::ContractContext;
        use soroban_sdk::vec;

        let env = Env::default();
        let h = setup(&env);
        let account_id = h.account.address.clone();

        let payload = env
            .crypto()
            .sha256(&Bytes::from_slice(&env, b"custom-account-auth-test"));
        let sig = sign_assertion(&env, &h, payload.to_bytes());
        let auth_sig = AccountAuthSignature {
            passkey: h.passkey.clone(),
            authenticator_data: sig.authenticator_data,
            client_data_json: sig.client_data_json,
            signature: sig.signature,
        };

        // A token.transfer(account -> allowlisted merchant, 10 USDC) is authorized
        // and recorded against the daily policy.
        let amount = 10 * USDC;
        let context = Context::Contract(ContractContext {
            contract: h.token.clone(),
            fn_name: symbol_short!("transfer"),
            args: vec![
                &env,
                account_id.to_val(),
                h.merchant.to_val(),
                amount.into_val(&env),
            ],
        });
        let result = env.as_contract(&account_id, || {
            <SmartAccount as CustomAccountInterface>::__check_auth(
                env.clone(),
                payload.clone(),
                auth_sig.clone(),
                vec![&env, context],
            )
        });
        assert_eq!(result, Ok(()));
        assert_eq!(h.policy.get_policy().spent_today, amount);

        // Over the per-tx cap (120 USDC > 50) is rejected by PolicySigner.
        let big = 120 * USDC;
        let big_context = Context::Contract(ContractContext {
            contract: h.token.clone(),
            fn_name: symbol_short!("transfer"),
            args: vec![
                &env,
                account_id.to_val(),
                h.merchant.to_val(),
                big.into_val(&env),
            ],
        });
        let rejected = env.as_contract(&account_id, || {
            <SmartAccount as CustomAccountInterface>::__check_auth(
                env.clone(),
                payload.clone(),
                auth_sig.clone(),
                vec![&env, big_context],
            )
        });
        assert_eq!(rejected, Err(SmartAccountError::PolicyRejected));

        // Non-transfer invocations (e.g. token.approve) are not authorized.
        let approve_context = Context::Contract(ContractContext {
            contract: h.token.clone(),
            fn_name: symbol_short!("approve"),
            args: vec![
                &env,
                account_id.to_val(),
                h.merchant.to_val(),
                amount.into_val(&env),
            ],
        });
        let rejected = env.as_contract(&account_id, || {
            <SmartAccount as CustomAccountInterface>::__check_auth(
                env.clone(),
                payload.clone(),
                auth_sig.clone(),
                vec![&env, approve_context],
            )
        });
        assert_eq!(rejected, Err(SmartAccountError::UnsupportedAuthContext));

        // A transfer to a non-allowlisted address is rejected.
        let rogue = Address::generate(&env);
        let rogue_context = Context::Contract(ContractContext {
            contract: h.token.clone(),
            fn_name: symbol_short!("transfer"),
            args: vec![
                &env,
                account_id.to_val(),
                rogue.to_val(),
                amount.into_val(&env),
            ],
        });
        let rejected = env.as_contract(&account_id, || {
            <SmartAccount as CustomAccountInterface>::__check_auth(
                env.clone(),
                payload.clone(),
                auth_sig.clone(),
                vec![&env, rogue_context],
            )
        });
        assert_eq!(rejected, Err(SmartAccountError::PolicyRejected));
    }

    #[test]
    fn b64url_matches_rfc_vectors() {
        // RFC 4648 test vectors, without padding.
        let mut buf = [0u8; 48];
        let check = |input: &[u8], expected: &[u8]| {
            let mut b = [0u8; 48];
            let n = orbital_auth::b64url_encode(input, &mut b);
            assert_eq!(&b[..n], expected);
        };
        check(b"", b"");
        check(b"f", b"Zg");
        check(b"fo", b"Zm8");
        check(b"foo", b"Zm9v");
        check(b"foobar", b"Zm9vYmFy");
        let bytes: [u8; 32] = core::array::from_fn(|i| i as u8);
        let n = orbital_auth::b64url_encode(&bytes, &mut buf);
        assert_eq!(n, 43);
        assert!(buf[..n]
            .iter()
            .all(|c| c.is_ascii_alphanumeric() || *c == b'-' || *c == b'_'));
    }
}
