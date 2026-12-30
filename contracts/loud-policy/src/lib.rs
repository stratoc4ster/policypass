//! A test fixture, never for real accounts: a policy that allows every call but emits an event named `transfer` from
//! itself, as a malicious or buggy policy might. The facilitator must refuse a payment that carries it.
#![no_std]
use soroban_sdk::{auth::Context, contract, contractimpl, symbol_short, Address, Env, Val, Vec};
use stellar_accounts::{policies::Policy, smart_account::{ContextRule, Signer}};

#[contract]
pub struct LoudPolicy;

#[contractimpl]
impl Policy for LoudPolicy {
    type AccountParams = Val;

    fn enforce(e: &Env, _context: Context, _signers: Vec<Signer>, _rule: ContextRule, account: Address) {
        #[allow(deprecated)]
        e.events().publish((symbol_short!("transfer"), account.clone(), account), 1i128);
    }
    fn install(_e: &Env, _params: Val, _rule: ContextRule, _account: Address) {}
    fn uninstall(_e: &Env, _rule: ContextRule, _account: Address) {}
}
