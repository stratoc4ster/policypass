//! `publish` and `deploy` are admin-only, and a contract deployed under a tag runs the code the tag points at
//! (a CAP-85 external reference), as `src/wallets.ts` relies on for the CAP-85 smart account.
extern crate std;

use soroban_sdk::{testutils::Address as _, Address, BytesN, Env, IntoVal, String, Val, Vec};

const FLEET_WASM: &[u8] = include_bytes!("../../../wasm/fleet.wasm");

fn setup() -> (Env, Address, fleet::FleetClient<'static>) {
    let e = Env::default();
    let admin = Address::generate(&e);
    let id = e.register(fleet::Fleet, (admin.clone(),));
    let client = fleet::FleetClient::new(&e, &id);
    (e, admin, client)
}

#[test]
fn publish_and_deploy_need_the_admin() {
    let (e, _, client) = setup();
    let tag = String::from_str(&e, "t");
    assert!(client.try_publish(&tag, &BytesN::from_array(&e, &[1; 32])).is_err());
    assert!(client.try_deploy(&tag, &BytesN::from_array(&e, &[2; 32]), &Vec::new(&e)).is_err());
}

#[test]
fn deployed_contract_runs_the_published_code() {
    let (e, admin, client) = setup();
    let hash = e.deployer().upload_contract_wasm(FLEET_WASM);
    let tag = String::from_str(&e, "t");
    e.mock_all_auths();
    client.publish(&tag, &hash);
    assert_eq!(e.auths()[0].0, admin);

    // Deploy a second fleet through the tag; its constructor runs, so the external ref resolved to real code.
    let inner_admin = Address::generate(&e);
    let args: Vec<Val> = (inner_admin.clone(),).into_val(&e);
    let child = client.deploy(&tag, &BytesN::from_array(&e, &[3; 32]), &args);
    // The child is a working fleet whose admin is the one we passed: it accepts a publish signed by that admin.
    fleet::FleetClient::new(&e, &child).publish(&tag, &hash);
    assert_eq!(e.auths()[0].0, inner_admin);
}
