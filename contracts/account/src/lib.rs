//! An OpenZeppelin smart account (stellar-accounts 0.8.0) with no changes: the constructor gives one owner signer a
//! Default rule, and everything else is OpenZeppelin's SmartAccount trait.
#![no_std]
// The trait's default methods expand here, so they need these names in scope.
use soroban_sdk::{auth::{Context, CustomAccountInterface}, contract, contractimpl, crypto::Hash, Address, BytesN, Env, Map, String, Val, Vec};
use stellar_accounts::smart_account::{add_context_rule, do_check_auth, AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType, Signer, SmartAccount, SmartAccountError};

#[contract]
pub struct Account;

#[contractimpl]
impl Account {
    pub fn __constructor(e: &Env, owner: Signer) {
        add_context_rule(e, &ContextRuleType::Default, &String::from_str(e, "owner"), None, &Vec::from_array(e, [owner]), &Map::new(e));
    }
}

#[contractimpl]
impl CustomAccountInterface for Account {
    type Error = SmartAccountError;
    type Signature = AuthPayload;

    fn __check_auth(e: Env, signature_payload: Hash<32>, signatures: AuthPayload, auth_contexts: Vec<Context>) -> Result<(), Self::Error> {
        do_check_auth(&e, &signature_payload, &signatures, &auth_contexts)
    }
}

#[contractimpl(contracttrait)]
impl SmartAccount for Account {}
