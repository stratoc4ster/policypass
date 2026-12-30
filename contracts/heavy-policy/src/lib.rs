//! A test fixture, never for real accounts: a policy that allows every call but writes 32 KiB of fresh state on each
//! one, so the payment costs the fee sponsor far more than a payment should. A facilitator must refuse to sponsor it.
#![no_std]
use soroban_sdk::{auth::Context, contract, contractimpl, Address, Bytes, Env, Val, Vec};
use stellar_accounts::{policies::Policy, smart_account::{ContextRule, Signer}};

#[contract]
pub struct HeavyPolicy;

#[contractimpl]
impl Policy for HeavyPolicy {
    type AccountParams = Val;

    fn enforce(e: &Env, _context: Context, _signers: Vec<Signer>, _rule: ContextRule, _account: Address) {
        let key = e.ledger().sequence();
        let mut blob = Bytes::new(e);
        for _ in 0..256 {
            blob.extend_from_array(&[7u8; 128]);
        }
        e.storage().persistent().set(&key, &blob);
    }
    fn install(_e: &Env, _params: Val, _rule: ContextRule, _account: Address) {}
    fn uninstall(_e: &Env, _rule: ContextRule, _account: Address) {}
}
