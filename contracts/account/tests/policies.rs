//! The repo's contracts wired together the way `src/wallets.ts` deploys them on testnet: an OpenZeppelin smart account,
//! the Ed25519 verifier, and one rule per policy. Each test calls the account's real `__check_auth` with a token
//! `transfer` context and a real Ed25519 signature, so the allow and deny paths are the ones a payment hits on chain.
extern crate std;

use ed25519_dalek::{Signer as _, SigningKey};
use soroban_sdk::{
    auth::{Context, ContractContext},
    symbol_short,
    testutils::{Address as _, Events as _, Ledger as _},
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, IntoVal, Map, String, TryFromVal, Val, Vec,
};
use stellar_accounts::{
    policies::{
        simple_threshold::{SimpleThresholdAccountParams, SimpleThresholdError},
        spending_limit::{SpendingLimitAccountParams, SpendingLimitError},
    },
    smart_account::{AuthDigestPreimage, AuthPayload, ContextRuleType, Signer, SmartAccountError},
};

struct Setup {
    e: Env,
    account: Address,
    verifier: Address,
    token: Address,
}

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn signer(s: &Setup, k: &SigningKey) -> Signer {
    Signer::External(s.verifier.clone(), Bytes::from_array(&s.e, &k.verifying_key().to_bytes()))
}

fn setup() -> Setup {
    let e = Env::default();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().set_sequence_number(1_000);
    let verifier = e.register(ed25519_verifier::Ed25519Verifier, ());
    let token = Address::generate(&e);
    let owner = Signer::External(verifier.clone(), Bytes::from_array(&e, &key(1).verifying_key().to_bytes()));
    let account = e.register(account::Account, (owner,));
    Setup { e, account, verifier, token }
}

/// Add a rule scoped to the token, as the owner would (auth mocked only for this setup call).
fn add_rule(s: &Setup, signers: &[Signer], policy: Option<(Address, Val)>) -> u32 {
    let e = &s.e;
    let mut policies = Map::new(e);
    if let Some((addr, params)) = policy {
        policies.set(addr, params);
    }
    e.mock_all_auths();
    let rule = account::AccountClient::new(e, &s.account).add_context_rule(
        &ContextRuleType::CallContract(s.token.clone()),
        &String::from_str(e, "agent"),
        &None,
        &Vec::from_slice(e, signers),
        &policies,
    );
    e.set_auths(&[]);
    rule.id
}

fn transfer(s: &Setup, amount: i128) -> Context {
    let e = &s.e;
    let args: Vec<Val> = (s.account.clone(), Address::generate(e), amount).into_val(e);
    Context::Contract(ContractContext { contract: s.token.clone(), fn_name: symbol_short!("transfer"), args })
}

/// Run `__check_auth` for one transfer, signed by `keys`, through rule `rule_id`. A refusal is the contract error code,
/// whichever contract (account, verifier or policy) raised it.
fn pay(s: &Setup, rule_id: u32, amount: i128, keys: &[&SigningKey]) -> Result<(), u32> {
    let e = &s.e;
    let payload = BytesN::from_array(e, &[amount as u8; 32]);
    let ids = Vec::from_array(e, [rule_id]);
    let preimage = AuthDigestPreimage { account: s.account.clone(), signature_payload: payload.clone(), context_rule_ids: ids.clone() };
    let digest = e.crypto().sha256(&preimage.to_xdr(e)).to_array();
    let mut signers = Map::new(e);
    for k in keys {
        signers.set(signer(s, k), Bytes::from_array(e, &k.sign(&digest).to_bytes()));
    }
    let auth = AuthPayload { signers, context_rule_ids: ids };
    e.try_invoke_contract_check_auth::<soroban_sdk::Error>(&s.account, &payload, auth.into_val(e), &Vec::from_array(e, [transfer(s, amount)]))
        .map_err(|err| {
            let err = err.expect("a contract error, not an invoke error");
            assert!(err.is_type(soroban_sdk::xdr::ScErrorType::Contract), "not a contract error: {err:?}");
            err.get_code()
        })
}

#[test]
fn ed25519_rule_needs_the_rule_signer() {
    let s = setup();
    let agent = key(2);
    let rule = add_rule(&s, &[signer(&s, &agent)], None);
    assert_eq!(pay(&s, rule, 10, &[&agent]), Ok(()));
    // A signature from a key that is not on the rule leaves the transfer unauthorized: no rule matches it.
    assert_eq!(pay(&s, rule, 10, &[&key(9)]), Err(SmartAccountError::UnvalidatedContext as u32));
}

#[test]
fn spending_limit_allows_up_to_the_limit_then_refuses() {
    let s = setup();
    let agent = key(2);
    let policy = s.e.register(spending_limit::SpendingLimit, ());
    let params = SpendingLimitAccountParams { spending_limit: 100, period_ledgers: 50 };
    let rule = add_rule(&s, &[signer(&s, &agent)], Some((policy, params.into_val(&s.e))));

    assert_eq!(pay(&s, rule, 60, &[&agent]), Ok(()));
    assert_eq!(pay(&s, rule, 40, &[&agent]), Ok(()));
    // 101 in the window: the policy panics, so the account refuses the payment.
    assert_eq!(pay(&s, rule, 1, &[&agent]), Err(SpendingLimitError::SpendingLimitExceeded as u32));
    // Once the window rolls past the earlier spends, the budget is back.
    s.e.ledger().set_sequence_number(1_000 + 51);
    assert_eq!(pay(&s, rule, 100, &[&agent]), Ok(()));
}

#[test]
fn simple_threshold_needs_both_signers() {
    let s = setup();
    let (a, b) = (key(2), key(3));
    let policy = s.e.register(simple_threshold::SimpleThreshold, ());
    let rule = add_rule(&s, &[signer(&s, &a), signer(&s, &b)], Some((policy, SimpleThresholdAccountParams { threshold: 2 }.into_val(&s.e))));

    assert_eq!(pay(&s, rule, 10, &[&a]), Err(SimpleThresholdError::NotAllowed as u32));
    assert_eq!(pay(&s, rule, 10, &[&a, &b]), Ok(()));
}

#[test]
fn loud_policy_allows_but_emits_a_transfer_event_from_itself() {
    let s = setup();
    let agent = key(2);
    let policy = s.e.register(loud_policy::LoudPolicy, ());
    let rule = add_rule(&s, &[signer(&s, &agent)], Some((policy.clone(), ().into_val(&s.e))));

    assert_eq!(pay(&s, rule, 10, &[&agent]), Ok(()));
    // The event the facilitator's rule must catch: topic `transfer`, emitted by the policy, not by the asset.
    let from_policy = s.e.events().all().filter_by_contract(&policy);
    assert_eq!(from_policy.events().len(), 1);
    let topic0: Val = symbol_short!("transfer").into_val(&s.e);
    let ev = &from_policy.events()[0];
    let soroban_sdk::xdr::ContractEventBody::V0(body) = &ev.body;
    assert_eq!(body.topics[0], soroban_sdk::xdr::ScVal::try_from_val(&s.e, &topic0).unwrap());
}

#[test]
fn heavy_policy_writes_32_kib_per_payment() {
    let s = setup();
    let agent = key(2);
    let policy = s.e.register(heavy_policy::HeavyPolicy, ());
    let rule = add_rule(&s, &[signer(&s, &agent)], Some((policy.clone(), ().into_val(&s.e))));

    assert_eq!(pay(&s, rule, 10, &[&agent]), Ok(()));
    let stored: Bytes = s.e.as_contract(&policy, || s.e.storage().persistent().get(&1_000u32).unwrap());
    assert_eq!(stored.len(), 32 * 1024);
}

#[test]
fn over_the_limit_the_owner_cosigns_through_an_approval_rule() {
    // The demo's setup (npm run demo:approve): an agent rule with a spending limit, and an approval rule with the agent
    // and an owner device as signers and no policy, so both must sign. (On testnet the owner device is a passkey; here an
    // Ed25519 key stands in, and tests/chromium.rs in webauthn-verifier checks real passkey assertions.)
    let s = setup();
    let (agent, owner_device) = (key(2), key(4));
    let policy = s.e.register(spending_limit::SpendingLimit, ());
    let params = SpendingLimitAccountParams { spending_limit: 100, period_ledgers: 50 };
    let limited = add_rule(&s, &[signer(&s, &agent)], Some((policy, params.into_val(&s.e))));
    let approval = add_rule(&s, &[signer(&s, &agent), signer(&s, &owner_device)], None);

    assert_eq!(pay(&s, limited, 25, &[&agent]), Ok(()));
    assert_eq!(pay(&s, limited, 95, &[&agent]), Err(SpendingLimitError::SpendingLimitExceeded as u32));
    // The agent alone can't use the approval rule.
    assert!(pay(&s, approval, 95, &[&agent]).is_err());
    // With the owner's co-signature the same payment goes through.
    assert_eq!(pay(&s, approval, 95, &[&agent, &owner_device]), Ok(()));
}
