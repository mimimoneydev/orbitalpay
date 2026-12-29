#![no_std]

//! # PriceGuard
//!
//! Multi-oracle price and FX guard for OrbitalPay. Two independent feeds
//! (Reflector and RedStone/Pyth) are pushed per pair by the oracle relayer.
//! `get_verified_rate` computes their median and rejects the quote when either
//! feed is stale or when the two sources diverge beyond `max_deviation_bps`.
//! `verify_rate` additionally checks the rate the agent quoted to the user
//! against the verified median, protecting against slippage and manipulation.
//!
//! Prices use 7 decimal places (the Stellar convention), e.g. `USD/UGX 3685`
//! is stored as `36_850_000_000`.

use orbital_auth::{verify_webauthn, AuthError, PasskeySignature};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr, Address,
    BytesN, Env, Symbol,
};

pub const BPS_DENOMINATOR: i128 = 10_000;
pub const MAX_STALENESS_CEILING: u64 = 604_800; // 7 days
pub const MAX_DEVIATION_CEILING_BPS: u32 = 5_000; // 50%
pub const MAX_FUTURE_SKEW_SECS: u64 = 60;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum OracleError {
    /// The guard has not been initialized.
    NotInitialized = 1,
    /// No feeds exist for this pair.
    FeedNotFound = 2,
    /// At least one oracle observation is older than the freshness window.
    StaleOracle = 3,
    /// Feeds diverge, or the quoted rate deviates, beyond the allowed bps.
    PriceDeviationExceeded = 4,
    /// A price or rate was zero or negative.
    InvalidPrice = 5,
    /// Configuration values are outside safe bounds.
    InvalidConfig = 6,
    /// Observation timestamp is too far in the future.
    InvalidObservationTime = 7,
    /// The supplied passkey is not the registered admin passkey.
    Unauthorized = 8,
    /// The WebAuthn assertion was malformed.
    InvalidSignature = 9,
    /// The WebAuthn challenge did not match the admin digest.
    InvalidChallenge = 10,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Feed {
    pub pair: Symbol,
    pub reflector_price: i128,
    pub redstone_price: i128,
    pub observed_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FeedSnapshot {
    pub pair: Symbol,
    pub reflector_price: i128,
    pub redstone_price: i128,
    pub observed_at: u64,
    pub median_rate: i128,
    pub deviation_bps: u32,
    pub fresh: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardConfig {
    pub max_staleness_secs: u64,
    pub max_deviation_bps: u32,
}

#[contracttype]
enum DataKey {
    Admin,
    AdminPasskey,
    AdminRpIdHash,
    AdminNonce,
    MaxStalenessSecs,
    MaxDeviationBps,
    Feed(Symbol),
}

#[contractevent(topics = ["FeedUpdated"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FeedUpdated {
    #[topic]
    pub pair: Symbol,
    pub reflector_price: i128,
    pub redstone_price: i128,
    pub observed_at: u64,
}

#[contractevent(topics = ["ConfigUpdated"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ConfigUpdated {
    pub max_staleness_secs: u64,
    pub max_deviation_bps: u32,
}

#[contract]
pub struct PriceGuard;

#[allow(clippy::too_many_arguments)]
#[contractimpl]
impl PriceGuard {
    /// Initialize the oracle guard.
    ///
    /// * `admin` — relayer account that co-signs admin transactions and pays fees.
    /// * `admin_passkey` — 65-byte P-256 passkey that must sign every feed or
    ///   configuration update. The relayer alone cannot push prices.
    /// * `admin_rp_id_hash` — SHA-256 of the hostname that enrolled that passkey.
    pub fn __constructor(
        env: Env,
        admin: Address,
        admin_passkey: BytesN<65>,
        admin_rp_id_hash: BytesN<32>,
        max_staleness_secs: u64,
        max_deviation_bps: u32,
    ) -> Result<(), OracleError> {
        Self::check_config(max_staleness_secs, max_deviation_bps)?;
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&DataKey::AdminPasskey, &admin_passkey);
        env.storage()
            .instance()
            .set(&DataKey::AdminRpIdHash, &admin_rp_id_hash);
        env.storage().instance().set(&DataKey::AdminNonce, &0u64);
        env.storage()
            .instance()
            .set(&DataKey::MaxStalenessSecs, &max_staleness_secs);
        env.storage()
            .instance()
            .set(&DataKey::MaxDeviationBps, &max_deviation_bps);
        ConfigUpdated {
            max_staleness_secs,
            max_deviation_bps,
        }
        .publish(&env);
        Ok(())
    }

    /// Push fresh observations from both oracle sources. Requires the relayer's
    /// authorization and a WebAuthn assertion from the admin passkey over
    /// `feed_digest(pair, reflector_price, redstone_price, observed_at)`.
    /// `observed_at` is the oracle observation timestamp (Unix seconds).
    #[allow(clippy::too_many_arguments)]
    pub fn update_feeds(
        env: Env,
        admin: Address,
        pair: Symbol,
        reflector_price: i128,
        redstone_price: i128,
        observed_at: u64,
        passkey: BytesN<65>,
        signature_payload: PasskeySignature,
    ) -> Result<(), OracleError> {
        Self::require_admin(&env, &admin)?;
        let digest = Self::compute_feed_digest(
            &env,
            &pair,
            reflector_price,
            redstone_price,
            observed_at,
            Self::admin_nonce(&env),
        );
        Self::verify_admin(&env, &passkey, &digest, &signature_payload)?;

        if reflector_price <= 0 || redstone_price <= 0 {
            return Err(OracleError::InvalidPrice);
        }
        let now = env.ledger().timestamp();
        if observed_at > now.saturating_add(MAX_FUTURE_SKEW_SECS) {
            return Err(OracleError::InvalidObservationTime);
        }
        Self::bump_admin_nonce(&env);

        env.storage().persistent().set(
            &DataKey::Feed(pair.clone()),
            &Feed {
                pair: pair.clone(),
                reflector_price,
                redstone_price,
                observed_at,
            },
        );

        FeedUpdated {
            pair,
            reflector_price,
            redstone_price,
            observed_at,
        }
        .publish(&env);
        Ok(())
    }

    /// Update the freshness window and allowed divergence. Requires the
    /// relayer's authorization and a WebAuthn assertion from the admin passkey
    /// over `config_digest(max_staleness_secs, max_deviation_bps)`.
    pub fn set_config(
        env: Env,
        admin: Address,
        max_staleness_secs: u64,
        max_deviation_bps: u32,
        passkey: BytesN<65>,
        signature_payload: PasskeySignature,
    ) -> Result<(), OracleError> {
        Self::require_admin(&env, &admin)?;
        let digest = Self::compute_config_digest(
            &env,
            max_staleness_secs,
            max_deviation_bps,
            Self::admin_nonce(&env),
        );
        Self::verify_admin(&env, &passkey, &digest, &signature_payload)?;
        Self::check_config(max_staleness_secs, max_deviation_bps)?;
        env.storage()
            .instance()
            .set(&DataKey::MaxStalenessSecs, &max_staleness_secs);
        env.storage()
            .instance()
            .set(&DataKey::MaxDeviationBps, &max_deviation_bps);
        Self::bump_admin_nonce(&env);
        ConfigUpdated {
            max_staleness_secs,
            max_deviation_bps,
        }
        .publish(&env);
        Ok(())
    }

    /// Digest the admin passkey must sign to publish a feed update.
    /// SHA256("ORBITALPAY_FEED_V1" || XDR(contract) || XDR(pair) ||
    ///        reflector_be16 || redstone_be16 || observed_at_be8 || nonce_be8)
    pub fn feed_digest(
        env: Env,
        pair: Symbol,
        reflector_price: i128,
        redstone_price: i128,
        observed_at: u64,
    ) -> Result<BytesN<32>, OracleError> {
        Ok(Self::compute_feed_digest(
            &env,
            &pair,
            reflector_price,
            redstone_price,
            observed_at,
            Self::admin_nonce(&env),
        ))
    }

    /// Digest the admin passkey must sign to change the oracle guard config.
    /// SHA256("ORBITALPAY_ORACLE_CONFIG_V1" || XDR(contract) ||
    ///        max_staleness_be8 || max_deviation_be4 || nonce_be8)
    pub fn config_digest(
        env: Env,
        max_staleness_secs: u64,
        max_deviation_bps: u32,
    ) -> Result<BytesN<32>, OracleError> {
        Ok(Self::compute_config_digest(
            &env,
            max_staleness_secs,
            max_deviation_bps,
            Self::admin_nonce(&env),
        ))
    }

    /// Return the medianized rate for `pair`, reverting if the feeds are stale
    /// or diverge beyond the configured bps threshold.
    pub fn get_verified_rate(env: Env, pair: Symbol) -> Result<i128, OracleError> {
        let (feed, config) = Self::load_feed(&env, &pair)?;
        Self::check_freshness(&env, &feed, &config)?;
        let _deviation = Self::check_divergence(&feed, &config)?;
        Ok(Self::median(&feed))
    }

    /// Verify a rate quoted by the agent/user against the oracle median.
    /// Returns the verified median on success.
    pub fn verify_rate(env: Env, pair: Symbol, quoted_rate: i128) -> Result<i128, OracleError> {
        if quoted_rate <= 0 {
            return Err(OracleError::InvalidPrice);
        }
        let (feed, config) = Self::load_feed(&env, &pair)?;
        Self::check_freshness(&env, &feed, &config)?;
        let _feed_deviation = Self::check_divergence(&feed, &config)?;
        let median = Self::median(&feed);
        let quoted_deviation = Self::deviation_bps(quoted_rate, median)?;
        if quoted_deviation > config.max_deviation_bps {
            return Err(OracleError::PriceDeviationExceeded);
        }
        Ok(median)
    }

    /// Read-only snapshot for dashboards and the relayer.
    pub fn get_feed(env: Env, pair: Symbol) -> Result<FeedSnapshot, OracleError> {
        let (feed, config) = Self::load_feed(&env, &pair)?;
        let now = env.ledger().timestamp();
        let fresh = now.saturating_sub(feed.observed_at) <= config.max_staleness_secs;
        let deviation_bps = Self::deviation_bps(feed.reflector_price, feed.redstone_price)?;
        Ok(FeedSnapshot {
            pair: feed.pair.clone(),
            reflector_price: feed.reflector_price,
            redstone_price: feed.redstone_price,
            observed_at: feed.observed_at,
            median_rate: Self::median(&feed),
            deviation_bps,
            fresh,
        })
    }

    /// Current guard configuration.
    pub fn get_config(env: Env) -> Result<GuardConfig, OracleError> {
        let max_staleness_secs: u64 = env
            .storage()
            .instance()
            .get(&DataKey::MaxStalenessSecs)
            .ok_or(OracleError::NotInitialized)?;
        let max_deviation_bps: u32 = env
            .storage()
            .instance()
            .get(&DataKey::MaxDeviationBps)
            .ok_or(OracleError::NotInitialized)?;
        Ok(GuardConfig {
            max_staleness_secs,
            max_deviation_bps,
        })
    }

    /// Oracle relayer/admin address.
    pub fn admin(env: Env) -> Result<soroban_sdk::Address, OracleError> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(OracleError::NotInitialized)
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

    fn require_admin(env: &Env, admin: &Address) -> Result<(), OracleError> {
        let stored_admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(OracleError::NotInitialized)?;
        if &stored_admin != admin {
            return Err(OracleError::NotInitialized);
        }
        admin.require_auth();
        Ok(())
    }

    fn verify_admin(
        env: &Env,
        passkey: &BytesN<65>,
        digest: &BytesN<32>,
        signature_payload: &PasskeySignature,
    ) -> Result<(), OracleError> {
        let stored: BytesN<65> = env
            .storage()
            .instance()
            .get(&DataKey::AdminPasskey)
            .ok_or(OracleError::NotInitialized)?;
        if &stored != passkey {
            return Err(OracleError::Unauthorized);
        }
        let rp_id_hash: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::AdminRpIdHash)
            .ok_or(OracleError::NotInitialized)?;
        match verify_webauthn(env, passkey, &rp_id_hash, digest, signature_payload) {
            Ok(()) => Ok(()),
            Err(AuthError::InvalidChallenge) => Err(OracleError::InvalidChallenge),
            Err(_) => Err(OracleError::InvalidSignature),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn compute_feed_digest(
        env: &Env,
        pair: &Symbol,
        reflector_price: i128,
        redstone_price: i128,
        observed_at: u64,
        nonce: u64,
    ) -> BytesN<32> {
        let mut payload = soroban_sdk::Bytes::new(env);
        payload.extend_from_slice(b"ORBITALPAY_FEED_V1");
        payload.append(&env.current_contract_address().to_xdr(env));
        payload.append(&pair.clone().to_xdr(env));
        payload.extend_from_slice(&reflector_price.to_be_bytes());
        payload.extend_from_slice(&redstone_price.to_be_bytes());
        payload.extend_from_slice(&observed_at.to_be_bytes());
        payload.extend_from_slice(&nonce.to_be_bytes());
        env.crypto().sha256(&payload).to_bytes()
    }

    fn compute_config_digest(
        env: &Env,
        max_staleness_secs: u64,
        max_deviation_bps: u32,
        nonce: u64,
    ) -> BytesN<32> {
        let mut payload = soroban_sdk::Bytes::new(env);
        payload.extend_from_slice(b"ORBITALPAY_ORACLE_CONFIG_V1");
        payload.append(&env.current_contract_address().to_xdr(env));
        payload.extend_from_slice(&max_staleness_secs.to_be_bytes());
        payload.extend_from_slice(&max_deviation_bps.to_be_bytes());
        payload.extend_from_slice(&nonce.to_be_bytes());
        env.crypto().sha256(&payload).to_bytes()
    }

    fn load_feed(env: &Env, pair: &Symbol) -> Result<(Feed, GuardConfig), OracleError> {
        let config = Self::get_config(env.clone())?;
        let feed: Feed = env
            .storage()
            .persistent()
            .get(&DataKey::Feed(pair.clone()))
            .ok_or(OracleError::FeedNotFound)?;
        Ok((feed, config))
    }

    fn check_config(max_staleness_secs: u64, max_deviation_bps: u32) -> Result<(), OracleError> {
        if max_staleness_secs == 0
            || max_staleness_secs > MAX_STALENESS_CEILING
            || max_deviation_bps == 0
            || max_deviation_bps > MAX_DEVIATION_CEILING_BPS
        {
            return Err(OracleError::InvalidConfig);
        }
        Ok(())
    }

    fn check_freshness(env: &Env, feed: &Feed, config: &GuardConfig) -> Result<(), OracleError> {
        let now = env.ledger().timestamp();
        if now.saturating_sub(feed.observed_at) > config.max_staleness_secs {
            return Err(OracleError::StaleOracle);
        }
        Ok(())
    }

    fn check_divergence(feed: &Feed, config: &GuardConfig) -> Result<u32, OracleError> {
        let deviation = Self::deviation_bps(feed.reflector_price, feed.redstone_price)?;
        if deviation > config.max_deviation_bps {
            return Err(OracleError::PriceDeviationExceeded);
        }
        Ok(deviation)
    }

    /// Median of two feeds is their arithmetic mean (integer division).
    fn median(feed: &Feed) -> i128 {
        (feed.reflector_price + feed.redstone_price) / 2
    }

    /// Deviation in basis points relative to the lower of the two values.
    fn deviation_bps(a: i128, b: i128) -> Result<u32, OracleError> {
        if a <= 0 || b <= 0 {
            return Err(OracleError::InvalidPrice);
        }
        let diff = if a >= b { a - b } else { b - a };
        let base = if a >= b { b } else { a };
        let scaled = diff
            .checked_mul(BPS_DENOMINATOR)
            .ok_or(OracleError::InvalidPrice)?
            / base;
        Ok(scaled.min(u32::MAX as i128) as u32)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use orbital_auth::testutils::{pubkey_bytes, sign_digest};
    use p256::ecdsa::SigningKey;
    use soroban_sdk::testutils::{Address as _, Ledger};
    use soroban_sdk::Symbol;

    const USD_UGX: Symbol = soroban_sdk::symbol_short!("USD_UGX");

    struct Harness {
        admin: Address,
        sk: SigningKey,
        passkey: BytesN<65>,
    }

    fn setup(env: &Env) -> (Harness, PriceGuardClient<'static>) {
        env.mock_all_auths();
        env.ledger().set_timestamp(1_700_000_000);
        let admin = Address::generate(env);
        let sk = SigningKey::from_slice(&[7u8; 32]).unwrap();
        let passkey = pubkey_bytes(env, &sk);
        let rp_id = orbital_auth::testutils::test_rp_id_hash(env);
        let id = env.register(PriceGuard, (&admin, &passkey, &rp_id, 3_600u64, 150u32));
        let client = PriceGuardClient::new(env, &id);
        (Harness { admin, sk, passkey }, client)
    }

    fn push_feed(
        env: &Env,
        client: &PriceGuardClient<'_>,
        h: &Harness,
        pair: &Symbol,
        reflector: i128,
        redstone: i128,
        observed_at: u64,
    ) {
        let digest = client.feed_digest(pair, &reflector, &redstone, &observed_at);
        let sig = sign_digest(env, &h.sk, &digest);
        client.update_feeds(
            &h.admin,
            pair,
            &reflector,
            &redstone,
            &observed_at,
            &h.passkey,
            &sig,
        );
    }

    fn set_config(
        env: &Env,
        client: &PriceGuardClient<'_>,
        h: &Harness,
        staleness: u64,
        deviation: u32,
    ) {
        let digest = client.config_digest(&staleness, &deviation);
        let sig = sign_digest(env, &h.sk, &digest);
        client.set_config(&h.admin, &staleness, &deviation, &h.passkey, &sig);
    }

    #[test]
    fn happy_path_medianizes_two_feeds() {
        let env = Env::default();
        let (h, client) = setup(&env);
        push_feed(
            &env,
            &client,
            &h,
            &USD_UGX,
            36_840_000_000i128,
            36_860_000_000i128,
            1_700_000_000u64,
        );
        let rate = client.get_verified_rate(&USD_UGX);
        assert_eq!(rate, 36_850_000_000);
        let verified = client.verify_rate(&USD_UGX, &36_900_000_000i128);
        assert_eq!(verified, 36_850_000_000);
        let snap = client.get_feed(&USD_UGX);
        assert!(snap.fresh);
        assert_eq!(snap.median_rate, 36_850_000_000);
    }

    #[test]
    fn rejects_stale_oracle() {
        let env = Env::default();
        let (h, client) = setup(&env);
        push_feed(
            &env,
            &client,
            &h,
            &USD_UGX,
            36_850_000_000i128,
            36_850_000_000i128,
            1_700_000_000u64,
        );
        env.ledger().set_timestamp(1_700_000_000 + 3_601);
        assert_eq!(
            client.try_get_verified_rate(&USD_UGX),
            Err(Ok(OracleError::StaleOracle))
        );
        assert!(!client.get_feed(&USD_UGX).fresh);
    }

    #[test]
    fn rejects_divergent_feeds_and_quoted_slippage() {
        let env = Env::default();
        let (h, client) = setup(&env);
        // 2% divergence exceeds the 1.5% guard.
        push_feed(
            &env,
            &client,
            &h,
            &USD_UGX,
            36_500_000_000i128,
            37_230_000_000i128,
            1_700_000_000u64,
        );
        assert_eq!(
            client.try_get_verified_rate(&USD_UGX),
            Err(Ok(OracleError::PriceDeviationExceeded))
        );

        // Healthy feeds, but the agent quotes a rate 3% away from the median.
        push_feed(
            &env,
            &client,
            &h,
            &USD_UGX,
            36_850_000_000i128,
            36_850_000_000i128,
            1_700_000_000u64,
        );
        assert_eq!(
            client.try_verify_rate(&USD_UGX, &37_955_500_000i128),
            Err(Ok(OracleError::PriceDeviationExceeded))
        );
        assert_eq!(
            client.try_verify_rate(&USD_UGX, &0i128),
            Err(Ok(OracleError::InvalidPrice))
        );
    }

    #[test]
    fn set_config_updates_guards() {
        let env = Env::default();
        let (h, client) = setup(&env);
        push_feed(
            &env,
            &client,
            &h,
            &USD_UGX,
            36_850_000_000i128,
            36_850_000_000i128,
            1_700_000_000u64,
        );
        set_config(&env, &client, &h, 7_200, 300);
        let cfg = client.get_config();
        assert_eq!(cfg.max_staleness_secs, 7_200);
        assert_eq!(cfg.max_deviation_bps, 300);
        env.ledger().set_timestamp(1_700_000_000 + 3_700);
        assert_eq!(client.get_verified_rate(&USD_UGX), 36_850_000_000);
    }

    #[test]
    fn rejects_missing_feed_and_bad_inputs() {
        let env = Env::default();
        let (h, client) = setup(&env);
        let eur = Symbol::new(&env, "EURC_USD");
        assert_eq!(
            client.try_get_verified_rate(&eur),
            Err(Ok(OracleError::FeedNotFound))
        );

        let bad_digest = client.feed_digest(&eur, &0i128, &10_000_000i128, &1_700_000_000u64);
        let bad_sig = sign_digest(&env, &h.sk, &bad_digest);
        assert_eq!(
            client.try_update_feeds(
                &h.admin,
                &eur,
                &0i128,
                &10_000_000i128,
                &1_700_000_000u64,
                &h.passkey,
                &bad_sig
            ),
            Err(Ok(OracleError::InvalidPrice))
        );

        let future_digest =
            client.feed_digest(&eur, &10_000_000i128, &10_000_000i128, &1_700_100_000u64);
        let future_sig = sign_digest(&env, &h.sk, &future_digest);
        assert_eq!(
            client.try_update_feeds(
                &h.admin,
                &eur,
                &10_000_000i128,
                &10_000_000i128,
                &1_700_100_000u64,
                &h.passkey,
                &future_sig
            ),
            Err(Ok(OracleError::InvalidObservationTime))
        );

        let cfg_digest0 = client.config_digest(&0u64, &150u32);
        let cfg_sig0 = sign_digest(&env, &h.sk, &cfg_digest0);
        assert_eq!(
            client.try_set_config(&h.admin, &0u64, &150u32, &h.passkey, &cfg_sig0),
            Err(Ok(OracleError::InvalidConfig))
        );
        let cfg_digest1 = client.config_digest(&3_600u64, &9_000u32);
        let cfg_sig1 = sign_digest(&env, &h.sk, &cfg_digest1);
        assert_eq!(
            client.try_set_config(&h.admin, &3_600u64, &9_000u32, &h.passkey, &cfg_sig1),
            Err(Ok(OracleError::InvalidConfig))
        );
    }

    #[test]
    fn relayer_alone_cannot_push_prices_or_change_config() {
        let env = Env::default();
        let (h, client) = setup(&env);

        // Wrong passkey is rejected.
        let other_sk = SigningKey::from_slice(&[9u8; 32]).unwrap();
        let other_pk = pubkey_bytes(&env, &other_sk);
        let digest = client.feed_digest(
            &USD_UGX,
            &36_850_000_000i128,
            &36_850_000_000i128,
            &1_700_000_000u64,
        );
        let other_sig = sign_digest(&env, &other_sk, &digest);
        assert_eq!(
            client.try_update_feeds(
                &h.admin,
                &USD_UGX,
                &36_850_000_000i128,
                &36_850_000_000i128,
                &1_700_000_000u64,
                &other_pk,
                &other_sig
            ),
            Err(Ok(OracleError::Unauthorized))
        );

        // Replay of a used feed signature fails after the nonce advances.
        let digest = client.feed_digest(
            &USD_UGX,
            &36_850_000_000i128,
            &36_850_000_000i128,
            &1_700_000_000u64,
        );
        let sig = sign_digest(&env, &h.sk, &digest);
        client.update_feeds(
            &h.admin,
            &USD_UGX,
            &36_850_000_000i128,
            &36_850_000_000i128,
            &1_700_000_000u64,
            &h.passkey,
            &sig,
        );
        assert_eq!(
            client.try_update_feeds(
                &h.admin,
                &USD_UGX,
                &36_850_000_000i128,
                &36_850_000_000i128,
                &1_700_000_000u64,
                &h.passkey,
                &sig
            ),
            Err(Ok(OracleError::InvalidChallenge))
        );
    }
}
