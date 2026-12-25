#![no_std]

//! # X402Escrow
//!
//! On-chain settlement registry for OrbitalPay's HTTP 402 checkout flow.
//! Every paid invoice is keyed by its 32-byte invoice id. Once recorded, the
//! same invoice can never be settled again — protecting merchants and payers
//! from x402 proof replay. Receipts optionally carry cross-border mobile money
//! corridor metadata (e.g. `UGX_MTN`, recipient phone, local amount) so the
//! Soroban ledger is the single source of truth for both the stablecoin leg
//! and the local-currency payout leg.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    String, Symbol,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum EscrowError {
    /// This invoice id has already been settled.
    InvoiceAlreadySettled = 1,
    /// Amount or local payout must be strictly positive.
    InvalidAmount = 2,
    /// The verified FX rate must be strictly positive.
    InvalidRate = 3,
    /// Invoice id must not be all zeroes.
    InvalidInvoice = 4,
    /// A mobile money corridor requires a recipient phone and positive local amount.
    InvalidCorridorMetadata = 5,
    /// Escrow is not initialized.
    NotInitialized = 6,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentReceipt {
    pub invoice_id: BytesN<32>,
    pub merchant: Address,
    pub payer: Address,
    pub token: Address,
    pub amount: i128,
    pub fx_pair: Symbol,
    pub verified_rate: i128,
    pub corridor: Symbol,
    pub recipient_phone: String,
    pub local_amount: i128,
    pub settled_at: u64,
    pub settled_ledger: u32,
}

#[contracttype]
enum DataKey {
    Admin,
    Receipt(BytesN<32>),
    TotalSettlements,
}

#[contractevent(topics = ["SettlementRecorded"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SettlementRecorded {
    #[topic]
    pub invoice_id: BytesN<32>,
    #[topic]
    pub merchant: Address,
    pub payer: Address,
    pub token: Address,
    pub amount: i128,
    pub fx_pair: Symbol,
    pub verified_rate: i128,
    pub corridor: Symbol,
    pub local_amount: i128,
    pub settled_at: u64,
}

#[contract]
pub struct X402Escrow;

#[contractimpl]
impl X402Escrow {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&DataKey::TotalSettlements, &0u64);
    }

    /// Record an x402 invoice settlement. Merchant auth is required so only
    /// the payee can attest that an invoice was paid. Reverts with
    /// [`EscrowError::InvoiceAlreadySettled`] on any replay.
    #[allow(clippy::too_many_arguments)]
    pub fn record_settlement(
        env: Env,
        merchant: Address,
        invoice_id: BytesN<32>,
        payer: Address,
        token: Address,
        amount: i128,
        fx_pair: Symbol,
        verified_rate: i128,
        corridor: Symbol,
        recipient_phone: String,
        local_amount: i128,
    ) -> Result<PaymentReceipt, EscrowError> {
        merchant.require_auth();

        if amount <= 0 {
            return Err(EscrowError::InvalidAmount);
        }
        if verified_rate <= 0 {
            return Err(EscrowError::InvalidRate);
        }
        if Self::is_zero(&invoice_id) {
            return Err(EscrowError::InvalidInvoice);
        }

        let no_corridor = corridor == Symbol::new(&env, "NONE");
        if no_corridor {
            if local_amount != 0 {
                return Err(EscrowError::InvalidCorridorMetadata);
            }
        } else if recipient_phone.is_empty() || local_amount <= 0 {
            return Err(EscrowError::InvalidCorridorMetadata);
        }

        let key = DataKey::Receipt(invoice_id.clone());
        if env.storage().persistent().has(&key) {
            return Err(EscrowError::InvoiceAlreadySettled);
        }

        let receipt = PaymentReceipt {
            invoice_id: invoice_id.clone(),
            merchant: merchant.clone(),
            payer,
            token,
            amount,
            fx_pair: fx_pair.clone(),
            verified_rate,
            corridor,
            recipient_phone,
            local_amount,
            settled_at: env.ledger().timestamp(),
            settled_ledger: env.ledger().sequence(),
        };

        env.storage().persistent().set(&key, &receipt);
        let total: u64 = env
            .storage()
            .instance()
            .get(&DataKey::TotalSettlements)
            .unwrap_or(0);
        env.storage()
            .instance()
            .set(&DataKey::TotalSettlements, &(total + 1));

        SettlementRecorded {
            invoice_id,
            merchant,
            payer: receipt.payer.clone(),
            token: receipt.token.clone(),
            amount,
            fx_pair,
            verified_rate,
            corridor: receipt.corridor.clone(),
            local_amount,
            settled_at: receipt.settled_at,
        }
        .publish(&env);

        Ok(receipt)
    }

    /// Fetch a settlement receipt, if the invoice has been settled.
    pub fn get_receipt(env: Env, invoice_id: BytesN<32>) -> Option<PaymentReceipt> {
        env.storage()
            .persistent()
            .get(&DataKey::Receipt(invoice_id))
    }

    /// Whether an invoice id has already been consumed.
    pub fn is_settled(env: Env, invoice_id: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::Receipt(invoice_id))
    }

    /// Number of invoices settled through this registry.
    pub fn total_settlements(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::TotalSettlements)
            .unwrap_or(0)
    }

    pub fn admin(env: Env) -> Result<Address, EscrowError> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(EscrowError::NotInitialized)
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

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};
    use soroban_sdk::{symbol_short, BytesN, String};

    fn invoice_id(env: &Env, seed: u8) -> BytesN<32> {
        let mut bytes = [0u8; 32];
        bytes[0] = seed;
        bytes[31] = seed.wrapping_mul(7);
        BytesN::from_array(env, &bytes)
    }

    fn setup(env: &Env) -> (Address, X402EscrowClient<'static>) {
        env.mock_all_auths();
        env.ledger().set_timestamp(1_700_000_000);
        let admin = Address::generate(env);
        let id = env.register(X402Escrow, (&admin,));
        (admin, X402EscrowClient::new(env, &id))
    }

    #[test]
    fn records_settlement_with_momo_metadata() {
        let env = Env::default();
        let (admin, client) = setup(&env);
        let merchant = Address::generate(&env);
        let payer = Address::generate(&env);
        let token = Address::generate(&env);
        let inv = invoice_id(&env, 1);
        let phone = String::from_str(&env, "+256770000123");

        let receipt = client.record_settlement(
            &merchant,
            &inv,
            &payer,
            &token,
            &18_500_000i128,
            &symbol_short!("USD_UGX"),
            &36_850_000_000i128,
            &symbol_short!("UGX_MTN"),
            &phone,
            &681_725i128,
        );
        assert_eq!(receipt.amount, 18_500_000);
        assert_eq!(receipt.local_amount, 681_725);
        assert_eq!(receipt.corridor, symbol_short!("UGX_MTN"));
        assert_eq!(receipt.settled_at, 1_700_000_000);
        assert!(client.is_settled(&inv));
        assert_eq!(client.total_settlements(), 1);
        assert_eq!(client.get_receipt(&inv).unwrap(), receipt);
        assert_eq!(client.admin(), admin);
    }

    #[test]
    fn rejects_replay_of_same_invoice() {
        let env = Env::default();
        let (_admin, client) = setup(&env);
        let merchant = Address::generate(&env);
        let payer = Address::generate(&env);
        let token = Address::generate(&env);
        let inv = invoice_id(&env, 2);
        let phone = String::from_str(&env, "+254712345678");
        let args = (
            &merchant,
            &inv,
            &payer,
            &token,
            &10_000_000i128,
            &symbol_short!("USD_KES"),
            &1_295_000_000i128,
            &symbol_short!("KES_MPESA"),
            &phone,
            &129_500i128,
        );
        client.record_settlement(
            args.0, args.1, args.2, args.3, args.4, args.5, args.6, args.7, args.8, args.9,
        );
        assert_eq!(
            client.try_record_settlement(
                args.0, args.1, args.2, args.3, args.4, args.5, args.6, args.7, args.8, args.9,
            ),
            Err(Ok(EscrowError::InvoiceAlreadySettled))
        );
        assert_eq!(client.total_settlements(), 1);
    }

    #[test]
    fn rejects_invalid_inputs() {
        let env = Env::default();
        let (_admin, client) = setup(&env);
        let merchant = Address::generate(&env);
        let payer = Address::generate(&env);
        let token = Address::generate(&env);
        let inv = invoice_id(&env, 3);
        let none = symbol_short!("NONE");
        let empty = String::from_str(&env, "");
        let ugx_mtn = symbol_short!("UGX_MTN");

        // Zero invoice id.
        assert_eq!(
            client.try_record_settlement(
                &merchant,
                &BytesN::from_array(&env, &[0u8; 32]),
                &payer,
                &token,
                &10_000_000i128,
                &symbol_short!("USD_UGX"),
                &36_850_000_000i128,
                &none,
                &empty,
                &0i128,
            ),
            Err(Ok(EscrowError::InvalidInvoice))
        );
        // Zero amount.
        assert_eq!(
            client.try_record_settlement(
                &merchant,
                &inv,
                &payer,
                &token,
                &0i128,
                &symbol_short!("USD_UGX"),
                &36_850_000_000i128,
                &none,
                &empty,
                &0i128,
            ),
            Err(Ok(EscrowError::InvalidAmount))
        );
        // Zero rate.
        assert_eq!(
            client.try_record_settlement(
                &merchant,
                &inv,
                &payer,
                &token,
                &10_000_000i128,
                &symbol_short!("USD_UGX"),
                &0i128,
                &none,
                &empty,
                &0i128,
            ),
            Err(Ok(EscrowError::InvalidRate))
        );
        // Corridor without phone/local amount.
        assert_eq!(
            client.try_record_settlement(
                &merchant,
                &inv,
                &payer,
                &token,
                &10_000_000i128,
                &symbol_short!("USD_UGX"),
                &36_850_000_000i128,
                &ugx_mtn,
                &empty,
                &368_500i128,
            ),
            Err(Ok(EscrowError::InvalidCorridorMetadata))
        );
        // No corridor but non-zero local amount.
        assert_eq!(
            client.try_record_settlement(
                &merchant,
                &inv,
                &payer,
                &token,
                &10_000_000i128,
                &symbol_short!("USD_UGX"),
                &36_850_000_000i128,
                &none,
                &empty,
                &5i128,
            ),
            Err(Ok(EscrowError::InvalidCorridorMetadata))
        );
        assert_eq!(client.total_settlements(), 0);
    }
}
