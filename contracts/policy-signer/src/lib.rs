#![no_std]

//! # PolicySigner
//!
//! Programmable, on-chain spend guardrails for an OrbitalPay passkey smart
//! account. The owner configures a per-transaction cap, a daily rolling limit
//! and an allowlist of merchants/anchors. Every payment settled by the smart
//! account must call [`PolicySigner::validate_and_record`] first.
//!
//! Design notes:
//! * Every mutation of policy configuration requires the owner's (relayer)
//!   authorization **and** a WebAuthn assertion from the registered admin
//!   passkey over a domain-separated digest bound to a single-use nonce. The
//!   relayer alone cannot change caps or the allowlist.
//! * `validate_and_record` is a guardrail library entrypoint called by the
//!   linked SmartAccount inside `execute_payment`. It intentionally does not
//!   call `owner.require_auth()`: Soroban does not propagate a root auth entry
//!   into a nested `try_invoke_contract` when the nested call returns a
//!   contract error, which would mask `ExceedsTxCap` as an auth abort. A direct
//!   third-party call can therefore only consume the owner's daily allowance
//!   (griefing), never move funds — all transfers require the owner-authorized
//!   SmartAccount path.
//! * Distinct, stable error codes let the agent UI explain exactly why a
//!   payment was protected.

use orbital_auth::{verify_webauthn, AuthError, PasskeySignature};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr, Address,
    BytesN, Env,
};

/// Rolling window length for the daily limit (24 hours, in seconds).
pub const DAY_SECS: u64 = 86_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PolicyError {
    /// The policy has not been initialized.
    NotInitialized = 1,
    /// The requested policy is internally inconsistent (e.g. cap > daily limit).
    InvalidPolicy = 2,
    /// The amount must be strictly positive.
    InvalidAmount = 3,
    /// The merchant or anchor is not on the owner's allowlist.
    MerchantNotAllowlisted = 4,
    /// The payment exceeds the configured per-transaction cap.
    ExceedsTxCap = 5,
    /// The payment would exceed the remaining daily allowance.
    ExceedsDailyLimit = 6,
    /// The supplied passkey is not the registered admin passkey.
    Unauthorized = 7,
    /// The WebAuthn assertion was malformed.
    InvalidSignature = 8,
    /// The WebAuthn challenge did not match the admin digest.
    InvalidChallenge = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub max_tx_amount: i128,
    pub daily_limit: i128,
    pub spent_today: i128,
    pub remaining_today: i128,
    pub last_reset_ts: u64,
}

#[contracttype]
enum DataKey {
    Owner,
    AdminPasskey,
    AdminRpIdHash,
    AdminNonce,
    MaxTxAmount,
    DailyLimit,
    SpentToday,
    LastResetTs,
    Allowlisted(Address),
}

#[contractevent(topics = ["PolicyUpdated"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyUpdated {
    #[topic]
    pub owner: Address,
    pub max_tx_amount: i128,
    pub daily_limit: i128,
}

#[contractevent(topics = ["MerchantUpdated"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantUpdated {
    #[topic]
    pub merchant: Address,
    pub allowed: bool,
}

#[contractevent(topics = ["PolicyRecorded"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyRecorded {
    #[topic]
    pub merchant: Address,
    pub amount: i128,
    pub spent_today: i128,
    pub remaining_today: i128,
}

#[contract]
pub struct PolicySigner;

#[contractimpl]
impl PolicySigner {
    /// Initialize the guardrail policy.
    ///
    /// * `owner` — relayer account that co-signs admin transactions and pays fees.
    /// * `admin_passkey` — 65-byte uncompressed P-256 passkey that must sign every
    ///   policy / allowlist change.
    /// * `admin_rp_id_hash` — SHA-256 of the hostname that enrolled that passkey;
    ///   every admin assertion must carry this `authenticatorData.rpIdHash`.
    /// * `max_tx_amount` — maximum value of a single payment (token base units).
    /// * `daily_limit` — maximum cumulative value over a rolling 24h window.
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        owner: Address,
        admin_passkey: BytesN<65>,
        admin_rp_id_hash: BytesN<32>,
        max_tx_amount: i128,
        daily_limit: i128,
    ) -> Result<(), PolicyError> {
        if max_tx_amount <= 0 || daily_limit <= 0 || max_tx_amount > daily_limit {
            return Err(PolicyError::InvalidPolicy);
        }
        let now = env.ledger().timestamp();
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage()
            .instance()
            .set(&DataKey::AdminPasskey, &admin_passkey);
        env.storage()
            .instance()
            .set(&DataKey::AdminRpIdHash, &admin_rp_id_hash);
        env.storage().instance().set(&DataKey::AdminNonce, &0u64);
        env.storage()
            .instance()
            .set(&DataKey::MaxTxAmount, &max_tx_amount);
        env.storage()
            .instance()
            .set(&DataKey::DailyLimit, &daily_limit);
        env.storage().instance().set(&DataKey::SpentToday, &0i128);
        env.storage().instance().set(&DataKey::LastResetTs, &now);

        PolicyUpdated {
            owner,
            max_tx_amount,
            daily_limit,
        }
        .publish(&env);
        Ok(())
    }

    /// Update the per-transaction cap and daily limit. Requires the relayer's
    /// authorization and a WebAuthn assertion from the admin passkey over
    /// `policy_digest(max_tx_amount, daily_limit)`.
    pub fn set_policy(
        env: Env,
        owner: Address,
        max_tx_amount: i128,
        daily_limit: i128,
        passkey: BytesN<65>,
        signature_payload: PasskeySignature,
    ) -> Result<(), PolicyError> {
        Self::require_owner(&env, &owner)?;
        let digest =
            Self::compute_policy_digest(&env, max_tx_amount, daily_limit, Self::admin_nonce(&env));
        Self::verify_admin(&env, &passkey, &digest, &signature_payload)?;
        if max_tx_amount <= 0 || daily_limit <= 0 || max_tx_amount > daily_limit {
            return Err(PolicyError::InvalidPolicy);
        }
        env.storage()
            .instance()
            .set(&DataKey::MaxTxAmount, &max_tx_amount);
        env.storage()
            .instance()
            .set(&DataKey::DailyLimit, &daily_limit);
        Self::bump_admin_nonce(&env);

        PolicyUpdated {
            owner,
            max_tx_amount,
            daily_limit,
        }
        .publish(&env);
        Ok(())
    }

    /// Add or remove a merchant/anchor from the allowlist. Requires the relayer's
    /// authorization and a WebAuthn assertion from the admin passkey over
    /// `merchant_digest(merchant, allowed)`.
    pub fn set_merchant(
        env: Env,
        owner: Address,
        merchant: Address,
        allowed: bool,
        passkey: BytesN<65>,
        signature_payload: PasskeySignature,
    ) -> Result<(), PolicyError> {
        Self::require_owner(&env, &owner)?;
        let digest =
            Self::compute_merchant_digest(&env, &merchant, allowed, Self::admin_nonce(&env));
        Self::verify_admin(&env, &passkey, &digest, &signature_payload)?;
        env.storage()
            .persistent()
            .set(&DataKey::Allowlisted(merchant.clone()), &allowed);
        Self::bump_admin_nonce(&env);
        MerchantUpdated { merchant, allowed }.publish(&env);
        Ok(())
    }

    /// Digest the admin passkey must sign to change the spend policy.
    /// SHA256("ORBITALPAY_POLICY_V1" || XDR(contract) || max_tx_be16 ||
    ///        daily_be16 || nonce_be8)
    pub fn policy_digest(
        env: Env,
        max_tx_amount: i128,
        daily_limit: i128,
    ) -> Result<BytesN<32>, PolicyError> {
        Ok(Self::compute_policy_digest(
            &env,
            max_tx_amount,
            daily_limit,
            Self::admin_nonce(&env),
        ))
    }

    /// Digest the admin passkey must sign to change the allowlist.
    /// SHA256("ORBITALPAY_MERCHANT_V1" || XDR(contract) || XDR(merchant) ||
    ///        allowed_byte || nonce_be8)
    pub fn merchant_digest(
        env: Env,
        merchant: Address,
        allowed: bool,
    ) -> Result<BytesN<32>, PolicyError> {
        Ok(Self::compute_merchant_digest(
            &env,
            &merchant,
            allowed,
            Self::admin_nonce(&env),
        ))
    }

    /// Validate a payment against every guardrail and, if accepted, record it
    /// against today's rolling spend. Called by the linked SmartAccount after
    /// the passkey and oracle checks pass.
    ///
    /// Returns distinct [`PolicyError`] codes so callers can surface the exact
    /// reason a payment was protected.
    pub fn validate_and_record(
        env: Env,
        merchant: Address,
        amount: i128,
    ) -> Result<(), PolicyError> {
        if !env.storage().instance().has(&DataKey::Owner) {
            return Err(PolicyError::NotInitialized);
        }

        if amount <= 0 {
            return Err(PolicyError::InvalidAmount);
        }

        let allowed: bool = env
            .storage()
            .persistent()
            .get(&DataKey::Allowlisted(merchant.clone()))
            .unwrap_or(false);
        if !allowed {
            return Err(PolicyError::MerchantNotAllowlisted);
        }

        let max_tx: i128 = env
            .storage()
            .instance()
            .get(&DataKey::MaxTxAmount)
            .ok_or(PolicyError::NotInitialized)?;
        if amount > max_tx {
            return Err(PolicyError::ExceedsTxCap);
        }

        let daily_limit: i128 = env
            .storage()
            .instance()
            .get(&DataKey::DailyLimit)
            .ok_or(PolicyError::NotInitialized)?;

        let now = env.ledger().timestamp();
        let (spent, window_start) = Self::effective_spend(&env, now);
        let new_spent = spent
            .checked_add(amount)
            .ok_or(PolicyError::ExceedsDailyLimit)?;
        if new_spent > daily_limit {
            return Err(PolicyError::ExceedsDailyLimit);
        }

        env.storage()
            .instance()
            .set(&DataKey::SpentToday, &new_spent);
        env.storage()
            .instance()
            .set(&DataKey::LastResetTs, &window_start);

        PolicyRecorded {
            merchant,
            amount,
            spent_today: new_spent,
            remaining_today: daily_limit - new_spent,
        }
        .publish(&env);
        Ok(())
    }

    /// Current policy snapshot, including a lazily-reset daily spend figure.
    pub fn get_policy(env: Env) -> Result<Policy, PolicyError> {
        let max_tx_amount: i128 = env
            .storage()
            .instance()
            .get(&DataKey::MaxTxAmount)
            .ok_or(PolicyError::NotInitialized)?;
        let daily_limit: i128 = env
            .storage()
            .instance()
            .get(&DataKey::DailyLimit)
            .ok_or(PolicyError::NotInitialized)?;
        let now = env.ledger().timestamp();
        let (spent_today, last_reset_ts) = Self::effective_spend(&env, now);
        Ok(Policy {
            max_tx_amount,
            daily_limit,
            spent_today,
            remaining_today: (daily_limit - spent_today).max(0),
            last_reset_ts,
        })
    }

    /// Returns whether `merchant` is currently allowlisted.
    pub fn is_merchant_allowed(env: Env, merchant: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Allowlisted(merchant))
            .unwrap_or(false)
    }

    /// Address of the policy owner (the smart-account owner).
    pub fn owner(env: Env) -> Result<Address, PolicyError> {
        env.storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(PolicyError::NotInitialized)
    }

    /// Compute the effective spend for the current 24h window without writing.
    /// If the window has elapsed, the effective spend is zero and the next
    /// write will roll the window forward to `now`.
    fn effective_spend(env: &Env, now: u64) -> (i128, u64) {
        let last_reset: u64 = env
            .storage()
            .instance()
            .get(&DataKey::LastResetTs)
            .unwrap_or(now);
        if now.saturating_sub(last_reset) >= DAY_SECS {
            (0, now)
        } else {
            let spent: i128 = env
                .storage()
                .instance()
                .get(&DataKey::SpentToday)
                .unwrap_or(0);
            (spent, last_reset)
        }
    }

    fn admin_nonce(env: &Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::AdminNonce)
            .unwrap_or(0)
    }

    fn bump_admin_nonce(env: &Env) {
        let next = Self::admin_nonce(env) + 1;
        env.storage().instance().set(&DataKey::AdminNonce, &next);
    }

    fn verify_admin(
        env: &Env,
        passkey: &BytesN<65>,
        digest: &BytesN<32>,
        signature_payload: &PasskeySignature,
    ) -> Result<(), PolicyError> {
        let stored: BytesN<65> = env
            .storage()
            .instance()
            .get(&DataKey::AdminPasskey)
            .ok_or(PolicyError::NotInitialized)?;
        if &stored != passkey {
            return Err(PolicyError::Unauthorized);
        }
        let rp_id_hash: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::AdminRpIdHash)
            .ok_or(PolicyError::NotInitialized)?;
        match verify_webauthn(env, passkey, &rp_id_hash, digest, signature_payload) {
            Ok(()) => Ok(()),
            Err(AuthError::InvalidChallenge) => Err(PolicyError::InvalidChallenge),
            Err(_) => Err(PolicyError::InvalidSignature),
        }
    }

    fn compute_policy_digest(
        env: &Env,
        max_tx_amount: i128,
        daily_limit: i128,
        nonce: u64,
    ) -> BytesN<32> {
        let mut payload = soroban_sdk::Bytes::new(env);
        payload.extend_from_slice(b"ORBITALPAY_POLICY_V1");
        payload.append(&env.current_contract_address().to_xdr(env));
        payload.extend_from_slice(&max_tx_amount.to_be_bytes());
        payload.extend_from_slice(&daily_limit.to_be_bytes());
        payload.extend_from_slice(&nonce.to_be_bytes());
        env.crypto().sha256(&payload).to_bytes()
    }

    fn compute_merchant_digest(
        env: &Env,
        merchant: &Address,
        allowed: bool,
        nonce: u64,
    ) -> BytesN<32> {
        let mut payload = soroban_sdk::Bytes::new(env);
        payload.extend_from_slice(b"ORBITALPAY_MERCHANT_V1");
        payload.append(&env.current_contract_address().to_xdr(env));
        payload.append(&merchant.clone().to_xdr(env));
        payload.extend_from_slice(&[u8::from(allowed)]);
        payload.extend_from_slice(&nonce.to_be_bytes());
        env.crypto().sha256(&payload).to_bytes()
    }

    fn require_owner(env: &Env, owner: &Address) -> Result<(), PolicyError> {
        let stored: Address = env
            .storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(PolicyError::NotInitialized)?;
        if &stored != owner {
            return Err(PolicyError::NotInitialized);
        }
        owner.require_auth();
        Ok(())
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use orbital_auth::testutils::{pubkey_bytes, sign_digest};
    use p256::ecdsa::SigningKey;
    use soroban_sdk::testutils::{Address as _, Ledger};

    struct Harness {
        owner: Address,
        merchant: Address,
        sk: SigningKey,
        passkey: BytesN<65>,
    }

    fn setup(env: &Env) -> (Harness, PolicySignerClient<'static>) {
        env.mock_all_auths();
        env.ledger().set_timestamp(1_700_000_000);
        let owner = Address::generate(env);
        let merchant = Address::generate(env);
        let sk = SigningKey::from_slice(&[7u8; 32]).unwrap();
        let passkey = pubkey_bytes(env, &sk);
        let rp_id = orbital_auth::testutils::test_rp_id_hash(env);
        let id = env.register(
            PolicySigner,
            (&owner, &passkey, &rp_id, 50_000_000i128, 200_000_000i128),
        );
        let client = PolicySignerClient::new(env, &id);
        let h = Harness {
            owner,
            merchant,
            sk,
            passkey,
        };
        set_merchant(env, &client, &h, &h.merchant, true);
        (h, client)
    }

    fn set_merchant(
        env: &Env,
        client: &PolicySignerClient<'_>,
        h: &Harness,
        merchant: &Address,
        allowed: bool,
    ) {
        let digest = client.merchant_digest(merchant, &allowed);
        let sig = sign_digest(env, &h.sk, &digest);
        client.set_merchant(&h.owner, merchant, &allowed, &h.passkey, &sig);
    }

    fn set_policy(
        env: &Env,
        client: &PolicySignerClient<'_>,
        h: &Harness,
        max_tx: i128,
        daily: i128,
    ) {
        let digest = client.policy_digest(&max_tx, &daily);
        let sig = sign_digest(env, &h.sk, &digest);
        client.set_policy(&h.owner, &max_tx, &daily, &h.passkey, &sig);
    }

    #[test]
    fn happy_path_records_spend() {
        let env = Env::default();
        let (h, client) = setup(&env);
        client.validate_and_record(&h.merchant, &20_000_000i128);

        let policy = client.get_policy();
        assert_eq!(policy.spent_today, 20_000_000);
        assert_eq!(policy.remaining_today, 180_000_000);
        assert_eq!(policy.max_tx_amount, 50_000_000);
        assert_eq!(policy.daily_limit, 200_000_000);

        set_policy(&env, &client, &h, 60_000_000, 240_000_000);
        assert_eq!(client.get_policy().max_tx_amount, 60_000_000);
    }

    #[test]
    fn rejects_tx_over_cap() {
        let env = Env::default();
        let (h, client) = setup(&env);
        let result = client.try_validate_and_record(&h.merchant, &50_000_001i128);
        assert_eq!(result, Err(Ok(PolicyError::ExceedsTxCap)));
        assert_eq!(client.get_policy().spent_today, 0);
    }

    #[test]
    fn rejects_over_daily_limit_and_rolls_over() {
        let env = Env::default();
        let (h, client) = setup(&env);

        client.validate_and_record(&h.merchant, &50_000_000i128);
        client.validate_and_record(&h.merchant, &50_000_000i128);
        client.validate_and_record(&h.merchant, &50_000_000i128);
        client.validate_and_record(&h.merchant, &50_000_000i128);
        let result = client.try_validate_and_record(&h.merchant, &1i128);
        assert_eq!(result, Err(Ok(PolicyError::ExceedsDailyLimit)));
        assert_eq!(client.get_policy().remaining_today, 0);

        // 24h + 1s later the window rolls over and spending is allowed again.
        env.ledger().set_timestamp(1_700_000_000 + DAY_SECS + 1);
        let policy = client.get_policy();
        assert_eq!(policy.spent_today, 0);
        assert_eq!(policy.remaining_today, 200_000_000);

        client.validate_and_record(&h.merchant, &50_000_000i128);
        let policy = client.get_policy();
        assert_eq!(policy.spent_today, 50_000_000);
        assert_eq!(policy.last_reset_ts, 1_700_000_000 + DAY_SECS + 1);
    }

    #[test]
    fn rejects_unapproved_merchant() {
        let env = Env::default();
        let (h, client) = setup(&env);
        let rogue = Address::generate(&env);
        let result = client.try_validate_and_record(&rogue, &10_000_000i128);
        assert_eq!(result, Err(Ok(PolicyError::MerchantNotAllowlisted)));

        set_merchant(&env, &client, &h, &rogue, true);
        client.validate_and_record(&rogue, &10_000_000i128);
        set_merchant(&env, &client, &h, &rogue, false);
        let result = client.try_validate_and_record(&rogue, &1_000_000i128);
        assert_eq!(result, Err(Ok(PolicyError::MerchantNotAllowlisted)));
    }

    #[test]
    fn rejects_invalid_policy_and_zero_amount() {
        let env = Env::default();
        let (h, client) = setup(&env);
        let digest = client.policy_digest(&300_000_000i128, &200_000_000i128);
        let sig = sign_digest(&env, &h.sk, &digest);
        assert_eq!(
            client.try_set_policy(
                &h.owner,
                &300_000_000i128,
                &200_000_000i128,
                &h.passkey,
                &sig
            ),
            Err(Ok(PolicyError::InvalidPolicy))
        );
        let digest0 = client.policy_digest(&0i128, &200_000_000i128);
        let sig0 = sign_digest(&env, &h.sk, &digest0);
        assert_eq!(
            client.try_set_policy(&h.owner, &0i128, &200_000_000i128, &h.passkey, &sig0),
            Err(Ok(PolicyError::InvalidPolicy))
        );
        assert_eq!(
            client.try_validate_and_record(&h.merchant, &0i128),
            Err(Ok(PolicyError::InvalidAmount))
        );
    }

    #[test]
    fn relayer_alone_cannot_change_policy_or_allowlist() {
        let env = Env::default();
        let (h, client) = setup(&env);

        // Wrong passkey is rejected even with a valid signature from it.
        let other_sk = SigningKey::from_slice(&[9u8; 32]).unwrap();
        let other_pk = pubkey_bytes(&env, &other_sk);
        let digest = client.policy_digest(&60_000_000i128, &240_000_000i128);
        let other_sig = sign_digest(&env, &other_sk, &digest);
        assert_eq!(
            client.try_set_policy(
                &h.owner,
                &60_000_000i128,
                &240_000_000i128,
                &other_pk,
                &other_sig
            ),
            Err(Ok(PolicyError::Unauthorized))
        );

        // A signature over a different digest (stale nonce / different values) is rejected.
        let stale_digest = client.policy_digest(&70_000_000i128, &240_000_000i128);
        let stale_sig = sign_digest(&env, &h.sk, &stale_digest);
        assert_eq!(
            client.try_set_policy(
                &h.owner,
                &60_000_000i128,
                &240_000_000i128,
                &h.passkey,
                &stale_sig
            ),
            Err(Ok(PolicyError::InvalidChallenge))
        );

        // Replaying a used admin signature fails because the nonce advanced.
        let digest = client.policy_digest(&60_000_000i128, &240_000_000i128);
        let sig = sign_digest(&env, &h.sk, &digest);
        client.set_policy(
            &h.owner,
            &60_000_000i128,
            &240_000_000i128,
            &h.passkey,
            &sig,
        );
        assert_eq!(
            client.try_set_policy(
                &h.owner,
                &60_000_000i128,
                &240_000_000i128,
                &h.passkey,
                &sig
            ),
            Err(Ok(PolicyError::InvalidChallenge))
        );
    }
}
