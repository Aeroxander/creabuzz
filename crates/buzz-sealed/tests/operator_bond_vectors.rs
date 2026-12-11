//! Test vectors for `contracts/test/OperatorBond.t.sol`.
//!
//! The Solidity test slashes an operator with a user secret key produced here
//! by the real Seal code, so the on-chain hash-to-curve and pairing check are
//! tested against the same keys a key server would release. This test fails if
//! the constants in the Solidity file drift from what Rust computes.
//! `cargo test -p buzz-sealed --test operator_bond_vectors -- --nocapture`
//! prints them.

use buzz_sealed::evm::{g1_to_eip2537, g2_to_eip2537};
use buzz_sealed::seal::ibe;
use buzz_sealed::{identity, paywall_namespace};
use fastcrypto::groups::bls12381::G2Element;
use fastcrypto::groups::GroupElement;

const CHAIN_ID: u64 = 84532;
const PAYWALL: [u8; 20] = [0x22; 20];
const CONTENT_ID: [u8; 32] = [0x42; 32];
const OTHER_CONTENT_ID: [u8; 32] = [0x43; 32];

fn vectors() -> Vec<(&'static str, String)> {
    let namespace = paywall_namespace(CHAIN_ID, &PAYWALL);
    let master = ibe::derive_master_key(&[9u8; 32], 0);
    let pk = ibe::public_key_from_master_key(&master);
    let other_master = ibe::derive_master_key(&[10u8; 32], 0);
    let other_pk = ibe::public_key_from_master_key(&other_master);
    let usk = ibe::extract(&master, &identity(&namespace, &CONTENT_ID));
    let usk_other_post = ibe::extract(&master, &identity(&namespace, &OTHER_CONTENT_ID));
    let neg_g2 = -G2Element::generator();
    vec![
        ("MPK", hex::encode(g2_to_eip2537(&pk).expect("pk"))),
        (
            "OTHER_MPK",
            hex::encode(g2_to_eip2537(&other_pk).expect("pk")),
        ),
        ("USK", hex::encode(g1_to_eip2537(&usk).expect("usk"))),
        (
            "USK_OTHER_POST",
            hex::encode(g1_to_eip2537(&usk_other_post).expect("usk")),
        ),
        ("NEG_G2", hex::encode(g2_to_eip2537(&neg_g2).expect("g2"))),
        ("NAMESPACE", hex::encode(namespace.inner())),
    ]
}

#[test]
fn solidity_constants_match_seal() {
    let all = vectors();
    for (name, value) in &all {
        println!("{name} = {value}");
    }
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let read = |p: &str| std::fs::read_to_string(root.join(p)).expect("read Solidity source");
    let test_sol = read("contracts/test/OperatorBond.t.sol");
    let contract_sol = read("contracts/src/BLS12381.sol");
    for (name, value) in all {
        let haystack = if name == "NEG_G2" {
            &contract_sol
        } else {
            &test_sol
        };
        assert!(
            haystack.contains(&value),
            "{name} in the Solidity sources does not match Seal: {value}"
        );
    }
}
