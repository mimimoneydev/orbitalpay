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

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Env, Symbol,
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

#[contractimpl]
impl PriceGuard {
    /// Initialize the oracle guard.
    pub fn __constructor(
        env: Env,
        admin: soroban_sdk::Address,
        max_staleness_secs: u64,
        max_deviation_bps: u32,
    ) -> Result<(), OracleError> {
        Self::check_config(max_staleness_secs, max_deviation_bps)?;
        env.storage().instance().set(&DataKey::Admin, &admin);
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

    /// Push fresh observations from both oracle sources. Admin auth required.
    /// `observed_at` is the oracle observation timestamp (Unix seconds).
    pub fn update_feeds(
        env: Env,
        admin: soroban_sdk::Address,
        pair: Symbol,
        reflector_price: i128,
        redstone_price: i128,
        observed_at: u64,
    ) -> Result<(), OracleError> {
        let stored_admin: soroban_sdk::Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(OracleError::NotInitialized)?;
        if stored_admin != admin {
            return Err(OracleError::NotInitialized);
        }
        admin.require_auth();

        if reflector_price <= 0 || redstone_price <= 0 {
            return Err(OracleError::InvalidPrice);
        }
        let now = env.ledger().timestamp();
        if observed_at > now.saturating_add(MAX_FUTURE_SKEW_SECS) {
            return Err(OracleError::InvalidObservationTime);
        }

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

    /// Update the freshness window and allowed divergence. Admin auth required.
    pub fn set_config(
        env: Env,
        admin: soroban_sdk::Address,
        max_staleness_secs: u64,
        max_deviation_bps: u32,
    ) -> Result<(), OracleError> {
        let stored_admin: soroban_sdk::Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(OracleError::NotInitialized)?;
        if stored_admin != admin {
            return Err(OracleError::NotInitialized);
        }
        admin.require_auth();
        Self::check_config(max_staleness_secs, max_deviation_bps)?;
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
    use soroban_sdk::testutils::{Address as _, Ledger};
    use soroban_sdk::Symbol;

    const USD_UGX: Symbol = soroban_sdk::symbol_short!("USD_UGX");

    fn setup(env: &Env) -> (soroban_sdk::Address, PriceGuardClient<'static>) {
        env.mock_all_auths();
        env.ledger().set_timestamp(1_700_000_000);
        let admin = soroban_sdk::Address::generate(env);
        let id = env.register(PriceGuard, (&admin, 3_600u64, 150u32));
        let client = PriceGuardClient::new(env, &id);
        (admin, client)
    }

    #[test]
    fn happy_path_medianizes_two_feeds() {
        let env = Env::default();
        let (admin, client) = setup(&env);
        client.update_feeds(
            &admin,
            &USD_UGX,
            &36_840_000_000i128,
            &36_860_000_000i128,
            &1_700_000_000u64,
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
        let (admin, client) = setup(&env);
        client.update_feeds(
            &admin,
            &USD_UGX,
            &36_850_000_000i128,
            &36_850_000_000i128,
            &1_700_000_000u64,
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
        let (admin, client) = setup(&env);
        // 2% divergence exceeds the 1.5% guard.
        client.update_feeds(
            &admin,
            &USD_UGX,
            &36_500_000_000i128,
            &37_230_000_000i128,
            &1_700_000_000u64,
        );
        assert_eq!(
            client.try_get_verified_rate(&USD_UGX),
            Err(Ok(OracleError::PriceDeviationExceeded))
        );

        // Healthy feeds, but the agent quotes a rate 3% away from the median.
        client.update_feeds(
            &admin,
            &USD_UGX,
            &36_850_000_000i128,
            &36_850_000_000i128,
            &1_700_000_000u64,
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
    fn rejects_missing_feed_and_bad_inputs() {
        let env = Env::default();
        let (admin, client) = setup(&env);
        let eur = Symbol::new(&env, "EURC_USD");
        assert_eq!(
            client.try_get_verified_rate(&eur),
            Err(Ok(OracleError::FeedNotFound))
        );
        assert_eq!(
            client.try_update_feeds(&admin, &eur, &0i128, &10_000_000i128, &1_700_000_000u64),
            Err(Ok(OracleError::InvalidPrice))
        );
        assert_eq!(
            client.try_update_feeds(
                &admin,
                &eur,
                &10_000_000i128,
                &10_000_000i128,
                &1_700_100_000u64
            ),
            Err(Ok(OracleError::InvalidObservationTime))
        );
        assert_eq!(
            client.try_set_config(&admin, &0u64, &150u32),
            Err(Ok(OracleError::InvalidConfig))
        );
        assert_eq!(
            client.try_set_config(&admin, &3_600u64, &9_000u32),
            Err(Ok(OracleError::InvalidConfig))
        );
    }
}
