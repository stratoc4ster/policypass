//! OpenZeppelin's webauthn verifier against assertions made by a real WebAuthn authenticator: headless Chromium's
//! virtual authenticator, through `navigator.credentials.get` (recorded by `src/browser-passkey.ts`). One clientDataJSON
//! is the plain four keys; Chrome adds an extra `other_keys_can_be_added_here` key to some, and that one must pass too.
extern crate std;
use std::{string::String, vec::Vec as StdVec};

use soroban_sdk::{xdr::ToXdr, Bytes, BytesN, Env};
use stellar_accounts::verifiers::webauthn::WebAuthnSigData;
use webauthn_verifier::{WebAuthnVerifier, WebAuthnVerifierClient};

const FIXTURE: &str = include_str!("chromium-assertion.json");

fn hex(s: &str) -> StdVec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

/// Every value of `"key": "…"` in the fixture, in order (the fixture is flat hex strings, so no JSON parser needed).
fn values(key: &str) -> StdVec<String> {
    let pat = std::format!("\"{key}\": \"");
    FIXTURE.match_indices(&pat).map(|(i, _)| {
        let rest = &FIXTURE[i + pat.len()..];
        String::from(&rest[..rest.find('"').unwrap()])
    }).collect()
}

fn verify(e: &Env, i: usize, tamper: bool) -> bool {
    let id = e.register(WebAuthnVerifier, ());
    let key: [u8; 65] = hex(&values("publicKey")[0]).try_into().unwrap();
    let mut challenge = hex(&values("challenge")[i]);
    if tamper { challenge[0] ^= 1; }
    let sig: [u8; 64] = hex(&values("signature")[i]).try_into().unwrap();
    let data = WebAuthnSigData {
        signature: BytesN::from_array(e, &sig),
        authenticator_data: Bytes::from_slice(e, &hex(&values("authenticatorData")[i])),
        client_data: Bytes::from_slice(e, &hex(&values("clientDataJSON")[i])),
    };
    WebAuthnVerifierClient::new(e, &id).verify(&Bytes::from_slice(e, &challenge), &BytesN::from_array(e, &key), &data.to_xdr(e))
}

#[test]
fn chromium_assertions_verify() {
    let e = Env::default();
    assert_eq!(values("signature").len(), 2);
    assert!(verify(&e, 0, false), "plain clientDataJSON");
    assert!(verify(&e, 1, false), "clientDataJSON with Chrome's extra key");
}

#[test]
#[should_panic(expected = "Error(Contract, #3114)")]
fn chromium_assertion_for_another_payload_is_refused() {
    // The challenge is the digest the account asks the passkey to sign: for any other payload, ChallengeInvalid (#3114).
    verify(&Env::default(), 0, true);
}
