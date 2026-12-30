//! A CAP-85 executable owner, written for this repo: it publishes a Wasm hash under a tag and deploys contracts whose
//! executable is an external reference to that tag (`ContractExecutable::ExternalRef`), so one `publish` upgrades all of
//! them. PolicyPass uses it to deploy OpenZeppelin smart accounts whose code is managed this way.
#![no_std]
use soroban_sdk::{contract, contractimpl, Address, BytesN, ContractExecutable, ContractExecutableRef, Env, String, Val, Vec};

#[contract]
pub struct Fleet;

#[contractimpl]
impl Fleet {
    pub fn __constructor(e: &Env, admin: Address) {
        e.storage().instance().set(&0u32, &admin);
    }

    /// Point `tag` at `wasm_hash`; every contract deployed under `tag` now runs that code. Admin only.
    pub fn publish(e: &Env, tag: String, wasm_hash: BytesN<32>) {
        e.storage().instance().get::<u32, Address>(&0u32).unwrap().require_auth();
        e.executable_refs().set(&tag, &wasm_hash);
    }

    /// Deploy a contract that runs whatever `tag` points at, with these constructor arguments. Admin only.
    pub fn deploy(e: &Env, tag: String, salt: BytesN<32>, args: Vec<Val>) -> Address {
        e.storage().instance().get::<u32, Address>(&0u32).unwrap().require_auth();
        let executable = ContractExecutable::ExternalRef(ContractExecutableRef { owner: e.current_contract_address(), tag });
        e.deployer().with_current_contract(salt).deploy_contract(executable, args)
    }
}
