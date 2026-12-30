//! OpenZeppelin's stock simple_threshold policy (stellar-accounts 0.8.0) as a deployable contract, unchanged: an M-of-N
//! multisig rule. Every enforcement emits a `SimpleEnforced` event.
#![no_std]
use soroban_sdk::{auth::Context, contract, contractimpl, Address, Env, Vec};
use stellar_accounts::{
    policies::{simple_threshold::{self, SimpleThresholdAccountParams}, Policy},
    smart_account::{ContextRule, Signer},
};

#[contract]
pub struct SimpleThreshold;

#[contractimpl]
impl Policy for SimpleThreshold {
    type AccountParams = SimpleThresholdAccountParams;

    fn enforce(e: &Env, context: Context, signers: Vec<Signer>, rule: ContextRule, account: Address) {
        simple_threshold::enforce(e, &context, &signers, &rule, &account)
    }
    fn install(e: &Env, params: SimpleThresholdAccountParams, rule: ContextRule, account: Address) {
        simple_threshold::install(e, &params, &rule, &account)
    }
    fn uninstall(e: &Env, rule: ContextRule, account: Address) {
        simple_threshold::uninstall(e, &rule, &account)
    }
}
