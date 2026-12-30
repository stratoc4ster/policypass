//! OpenZeppelin's WebAuthn (passkey, secp256r1) verifier as a deployable contract. The smart account hands a signer's
//! signature to its verifier as raw bytes, so the signature is the XDR of OpenZeppelin's `WebAuthnSigData`, decoded here;
//! the verification itself is OpenZeppelin's, unchanged.
#![no_std]
use soroban_sdk::{contract, contractimpl, xdr::FromXdr, Bytes, BytesN, Env, Vec};
use stellar_accounts::verifiers::{webauthn::{self, WebAuthnSigData}, Verifier};

#[contract]
pub struct WebAuthnVerifier;

#[contractimpl]
impl Verifier for WebAuthnVerifier {
    type KeyData = BytesN<65>;
    type SigData = Bytes;

    fn verify(e: &Env, payload: Bytes, key: BytesN<65>, sig: Bytes) -> bool {
        let sig = WebAuthnSigData::from_xdr(e, &sig).expect("signature is the XDR of WebAuthnSigData");
        webauthn::verify(e, &payload, &key, &sig)
    }
    fn canonicalize_key(e: &Env, key: BytesN<65>) -> Bytes {
        webauthn::canonicalize_key(e, &key.into())
    }
    fn batch_canonicalize_key(e: &Env, keys: Vec<BytesN<65>>) -> Vec<Bytes> {
        Vec::from_iter(e, keys.iter().map(|k| webauthn::canonicalize_key(e, &k.into())))
    }
}
