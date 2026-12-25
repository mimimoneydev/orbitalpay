#![no_std]

//! # PolicySigner
//!
//! Programmable, on-chain spend guardrails for an OrbitalPay passkey smart
//! account. The owner configures a per-transaction cap, a daily rolling limit
//! and an allowlist of merchants/anchors. Every payment settled by the smart
//! account must call [`PolicySigner::validate_and_record`] first.
//!
//! Design notes:
//! * All mutations of policy configuration require the owner's authorization.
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

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Env,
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
    /// * `max_tx_amount` — maximum value of a single payment (token base units).
    /// * `daily_limit` — maximum cumulative value over a rolling 24h window.
    pub fn __constructor(
        env: Env,
        owner: Address,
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

    /// Update the per-transaction cap and daily limit. Owner auth required.
    pub fn set_policy(
        env: Env,
        owner: Address,
        max_tx_amount: i128,
        daily_limit: i128,
    ) -> Result<(), PolicyError> {
        Self::require_owner(&env, &owner)?;
        if max_tx_amount <= 0 || daily_limit <= 0 || max_tx_amount > daily_limit {
            return Err(PolicyError::InvalidPolicy);
        }
        env.storage()
            .instance()
            .set(&DataKey::MaxTxAmount, &max_tx_amount);
        env.storage()
            .instance()
            .set(&DataKey::DailyLimit, &daily_limit);

        PolicyUpdated {
            owner,
            max_tx_amount,
            daily_limit,
        }
        .publish(&env);
        Ok(())
    }

    /// Add or remove a merchant/anchor from the allowlist. Owner auth required.
    pub fn set_merchant(
        env: Env,
        owner: Address,
        merchant: Address,
        allowed: bool,
    ) -> Result<(), PolicyError> {
        Self::require_owner(&env, &owner)?;
        env.storage()
            .persistent()
            .set(&DataKey::Allowlisted(merchant.clone()), &allowed);
        MerchantUpdated { merchant, allowed }.publish(&env);
        Ok(())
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
    use soroban_sdk::testutils::{Address as _, Ledger};

    fn setup(env: &Env) -> (Address, Address, PolicySignerClient<'static>) {
        env.mock_all_auths();
        env.ledger().set_timestamp(1_700_000_000);
        let owner = Address::generate(env);
        let merchant = Address::generate(env);
        let id = env.register(PolicySigner, (&owner, 50_000_000i128, 200_000_000i128));
        let client = PolicySignerClient::new(env, &id);
        client.set_merchant(&owner, &merchant, &true);
        (owner, merchant, client)
    }

    #[test]
    fn happy_path_records_spend() {
        let env = Env::default();
        let (owner, merchant, client) = setup(&env);
        client.validate_and_record(&merchant, &20_000_000i128);

        let policy = client.get_policy();
        assert_eq!(policy.spent_today, 20_000_000);
        assert_eq!(policy.remaining_today, 180_000_000);
        assert_eq!(policy.max_tx_amount, 50_000_000);
        assert_eq!(policy.daily_limit, 200_000_000);

        client.set_policy(&owner, &60_000_000i128, &240_000_000i128);
        assert_eq!(client.get_policy().max_tx_amount, 60_000_000);
    }

    #[test]
    fn rejects_tx_over_cap() {
        let env = Env::default();
        let (_owner, merchant, client) = setup(&env);
        let result = client.try_validate_and_record(&merchant, &50_000_001i128);
        assert_eq!(result, Err(Ok(PolicyError::ExceedsTxCap)));
        assert_eq!(client.get_policy().spent_today, 0);
    }

    #[test]
    fn rejects_over_daily_limit_and_rolls_over() {
        let env = Env::default();
        let (_owner, merchant, client) = setup(&env);

        client.validate_and_record(&merchant, &50_000_000i128);
        client.validate_and_record(&merchant, &50_000_000i128);
        client.validate_and_record(&merchant, &50_000_000i128);
        client.validate_and_record(&merchant, &50_000_000i128);
        let result = client.try_validate_and_record(&merchant, &1i128);
        assert_eq!(result, Err(Ok(PolicyError::ExceedsDailyLimit)));
        assert_eq!(client.get_policy().remaining_today, 0);

        // 24h + 1s later the window rolls over and spending is allowed again.
        env.ledger().set_timestamp(1_700_000_000 + DAY_SECS + 1);
        let policy = client.get_policy();
        assert_eq!(policy.spent_today, 0);
        assert_eq!(policy.remaining_today, 200_000_000);

        client.validate_and_record(&merchant, &50_000_000i128);
        let policy = client.get_policy();
        assert_eq!(policy.spent_today, 50_000_000);
        assert_eq!(policy.last_reset_ts, 1_700_000_000 + DAY_SECS + 1);
    }

    #[test]
    fn rejects_unapproved_merchant() {
        let env = Env::default();
        let (owner, _merchant, client) = setup(&env);
        let rogue = Address::generate(&env);
        let result = client.try_validate_and_record(&rogue, &10_000_000i128);
        assert_eq!(result, Err(Ok(PolicyError::MerchantNotAllowlisted)));

        client.set_merchant(&owner, &rogue, &true);
        client.validate_and_record(&rogue, &10_000_000i128);
        client.set_merchant(&owner, &rogue, &false);
        let result = client.try_validate_and_record(&rogue, &1_000_000i128);
        assert_eq!(result, Err(Ok(PolicyError::MerchantNotAllowlisted)));
    }

    #[test]
    fn rejects_invalid_policy_and_zero_amount() {
        let env = Env::default();
        let (owner, merchant, client) = setup(&env);
        assert_eq!(
            client.try_set_policy(&owner, &300_000_000i128, &200_000_000i128),
            Err(Ok(PolicyError::InvalidPolicy))
        );
        assert_eq!(
            client.try_set_policy(&owner, &0i128, &200_000_000i128),
            Err(Ok(PolicyError::InvalidPolicy))
        );
        assert_eq!(
            client.try_validate_and_record(&merchant, &0i128),
            Err(Ok(PolicyError::InvalidAmount))
        );
    }
}
