//! Test vectors that tie the browser code (`packages/creaton-core/src/storage/seal-*.ts`) to the Rust key servers.
//!
//! Two jobs, one file:
//!
//! ```text
//! # Rust makes the vectors the browser tests read (re-run after any change to the sealed format):
//! cargo run -q -p creabuzz-key-server --example js_vectors -- generate \
//!     > packages/creaton-core/test-fixtures/seal-vectors.json
//!
//! # The browser sealed some keys and wrote them to a file; Rust opens them (both ways: with the servers' shares, and
//! # with the pairing and a consistency check of every share). Exits non-zero if any case does not open:
//! cargo run -q -p creabuzz-key-server --example js_vectors -- check path/to/js-sealed.json
//! ```
//!
//! The three servers are fixed (seeds 1, 2, 3) so the browser can stand in for them: the fixture carries their master
//! numbers. They hold no value anywhere: never use these seeds for a real server.

use std::collections::HashMap;

use base64::Engine as _;
use buzz_evm_auth::{personal_sign_digest, EvmAddress};
use buzz_sealed::protocol::{encode_public_key, service_info};
use buzz_sealed::seal::dem::Aes256Gcm;
use buzz_sealed::seal::ibe;
use buzz_sealed::share::{key_from_shares, open_share, ShareRequest};
use buzz_sealed::{
    header_from_base64, header_to_base64, identity, open_content, paywall_namespace,
    plan_content_id, seal_content, ObjectID, Operator, CONTENT_ID_LENGTH,
};
use k256::ecdsa::SigningKey;
use serde_json::{json, Value};

const CHAIN: u64 = 31_337;
const ACCESS: [u8; 20] = [0x5a; 20];
const PLAN: [u8; 32] = [0x42; 32];
const PERIOD: u32 = 3;
const SEEDS: [u8; 3] = [1, 2, 3];
const THRESHOLD: u8 = 2;

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

struct Server {
    id: ObjectID,
    master: ibe::MasterKey,
    seed: [u8; 32],
}

fn servers() -> Vec<Server> {
    SEEDS
        .iter()
        .map(|s| Server {
            id: ObjectID::new([*s; 32]),
            master: ibe::derive_master_key(&[*s; 32], 0),
            seed: [*s; 32],
        })
        .collect()
}

fn operators(servers: &[Server]) -> Vec<Operator> {
    servers
        .iter()
        .map(|s| Operator {
            id: s.id,
            public_key: ibe::public_key_from_master_key(&s.master),
        })
        .collect()
}

/// A group element or number as hex of its bytes (serde writes it as base64 in a human-readable format).
fn element_hex(element: &impl serde::Serialize) -> String {
    let value = serde_json::to_value(element).expect("element json");
    hex::encode(
        b64()
            .decode(value.as_str().expect("element is a string"))
            .expect("element base64"),
    )
}

fn generate() -> Value {
    let servers = servers();
    let ops = operators(&servers);
    let ns = paywall_namespace(CHAIN, &ACCESS);
    let cid = plan_content_id(&PLAN, PERIOD);
    let period_key: [u8; 32] = std::array::from_fn(|i| (i as u8).wrapping_mul(7).wrapping_add(1));
    let sealed = seal_content(ns, cid, &ops, THRESHOLD, &period_key).expect("seal");
    let header = header_to_base64(&sealed.header).expect("header");

    let shares: Vec<Value> = servers
        .iter()
        .map(|s| {
            let (index, share) = open_share(&s.master, s.id, &ns, &cid, &header).expect("share");
            json!({ "service_id": hex::encode(s.id.as_bytes()), "index": index, "share": hex::encode(share) })
        })
        .collect();
    let id = identity(&ns, &cid);
    let user_keys: Vec<Value> = servers
        .iter()
        .map(|s| {
            let usk = ibe::extract(&s.master, &id);
            json!({ "service_id": hex::encode(s.id.as_bytes()), "usk": element_hex(&usk) })
        })
        .collect();

    // A request as the browser builds it, and what a person's key signs.
    let buyer_key = SigningKey::from_slice(&[7u8; 32]).expect("key");
    let buyer = EvmAddress::from_verifying_key(buyer_key.verifying_key()).to_hex();
    let mut request = ShareRequest {
        chain_id: CHAIN,
        paywall: format!("0x{}", hex::encode(ACCESS)),
        buyer: buyer.clone(),
        content_id: hex::encode(cid),
        header: header.clone(),
        reply_key: "ab".repeat(32),
        issued_at: 1_765_000_000,
        signature: String::new(),
    };
    let message = request.signing_message();
    let sign = |m: &str| {
        let digest = personal_sign_digest(m.as_bytes());
        let (sig, recid) = buyer_key.sign_prehash_recoverable(&digest);
        let mut bytes = sig.to_bytes().to_vec();
        bytes.push(if recid.is_y_odd() { 28 } else { 27 });
        format!("0x{}", hex::encode(bytes))
    };
    request.signature = sign(&message);

    // A server's answer, locked to a reply key the browser holds the secret of.
    let reply = nostr::Keys::new(nostr::SecretKey::from_slice(&[0x11; 32]).expect("reply secret"));
    let server_eph =
        nostr::Keys::new(nostr::SecretKey::from_slice(&[0x22; 32]).expect("server secret"));
    let share0 = open_share(&servers[0].master, servers[0].id, &ns, &cid, &header)
        .expect("share")
        .1;
    let locked = nostr::nips::nip44::encrypt(
        server_eph.secret_key(),
        &reply.public_key(),
        hex::encode(share0),
        nostr::nips::nip44::Version::V2,
    )
    .expect("nip44");

    let signatures: Vec<Value> = ["hello", "Creaton share request\nchain: 31337"]
        .iter()
        .map(|m| json!({ "message": m, "signature": sign(m) }))
        .collect();
    let server_list: Vec<Value> = servers
        .iter()
        .map(|s| {
            json!({
                "id": hex::encode(s.id.as_bytes()),
                "seed": hex::encode(s.seed),
                "master": element_hex(&s.master),
                "public_key": encode_public_key(&ibe::public_key_from_master_key(&s.master)),
                "service_info": serde_json::to_value(service_info(&s.master, s.id)).expect("info"),
            })
        })
        .collect();

    json!({
        "about": "Made by crates/creabuzz-key-server/examples/js_vectors.rs. Do not edit by hand; see the file header for the command.",
        "chain_id": CHAIN,
        "access": format!("0x{}", hex::encode(ACCESS)),
        "plan": hex::encode(PLAN),
        "period": PERIOD,
        "threshold": THRESHOLD,
        "namespace": hex::encode(ns.as_bytes()),
        "content_id": hex::encode(cid),
        "servers": server_list,
        "sealed": {
            "header": header,
            "box": b64().encode(&sealed.ciphertext),
            "period_key": hex::encode(period_key),
        },
        "shares": shares,
        "user_secret_keys": user_keys,
        "share_request": { "request": request, "signing_message": message, "signature": sign(&message) },
        "personal_sign": {
            "private_key": hex::encode([7u8; 32]),
            "address": buyer,
            "signatures": signatures,
        },
        "reply": {
            "reply_secret": hex::encode([0x11u8; 32]),
            "server_ephemeral_key": server_eph.public_key().to_hex(),
            "share": locked,
            "share_plain": hex::encode(share0),
        },
    })
}

fn bytes32(text: &str) -> [u8; 32] {
    hex::decode(text)
        .expect("hex")
        .try_into()
        .expect("32 bytes")
}

/// Opens every case the browser sealed, both ways. Panics (non-zero exit) at the first that does not open.
fn check(path: &str) {
    let text = std::fs::read_to_string(path).expect("read the browser's file");
    let file: Value = serde_json::from_str(&text).expect("json");
    let servers = servers();
    let public_keys: Vec<_> = servers
        .iter()
        .map(|s| ibe::public_key_from_master_key(&s.master))
        .collect();
    let cases = file["cases"].as_array().expect("cases");
    assert!(!cases.is_empty(), "no cases to check");
    for case in cases {
        let label = case["label"].as_str().expect("label");
        let chain = case["chain_id"].as_u64().expect("chain");
        let access: [u8; 20] = hex::decode(
            case["access"]
                .as_str()
                .expect("access")
                .trim_start_matches("0x"),
        )
        .expect("hex")
        .try_into()
        .expect("20 bytes");
        let plan = bytes32(case["plan"].as_str().expect("plan"));
        let period = case["period"].as_u64().expect("period") as u32;
        let ns = paywall_namespace(chain, &access);
        let cid: [u8; CONTENT_ID_LENGTH] = plan_content_id(&plan, period);
        let header_b64 = case["header"].as_str().expect("header");
        let header = header_from_base64(header_b64)
            .unwrap_or_else(|e| panic!("{label}: the header does not parse: {e}"));
        assert_eq!(header.package_id, ns, "{label}: namespace");
        assert_eq!(header.id, cid.to_vec(), "{label}: content id");
        assert_eq!(
            header.threshold,
            case["threshold"].as_u64().expect("threshold") as u8,
            "{label}: threshold"
        );
        // The header must re-encode to the very text the browser wrote: one spelling only.
        assert_eq!(
            header_to_base64(&header).expect("again"),
            header_b64,
            "{label}: the header is not in the canonical spelling"
        );
        let ciphertext = b64()
            .decode(case["box"].as_str().expect("box"))
            .expect("box base64");
        let expected = hex::decode(case["period_key"].as_str().expect("period_key")).expect("hex");

        // Way 1: each server opens its own share; no pairing on the reading side.
        let shares: Vec<_> = servers
            .iter()
            .map(|s| open_share(&s.master, s.id, &ns, &cid, header_b64).expect("share"))
            .collect();
        let key = key_from_shares(&header, &shares).expect("key from shares");
        let plain = Aes256Gcm::decrypt(&ciphertext, &cid, &key)
            .unwrap_or_else(|_| panic!("{label}: the shares do not open the box"));
        assert_eq!(plain, expected, "{label}: the key from shares");

        // Way 2: the servers' secret keys and the pairing, with a check that every share agrees.
        let full_id = identity(&ns, &cid);
        let usks: HashMap<_, _> = servers
            .iter()
            .map(|s| (s.id, ibe::extract(&s.master, &full_id)))
            .collect();
        let plain = open_content(&header, &ciphertext, usks, Some(&public_keys))
            .unwrap_or_else(|e| panic!("{label}: the pairing route does not open it: {e}"));
        assert_eq!(plain, expected, "{label}: the key from the pairing route");
        println!("ok  {label}");
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("generate") => println!(
            "{}",
            serde_json::to_string_pretty(&generate()).expect("json")
        ),
        Some("check") => check(args.get(1).expect("usage: js_vectors check <file>")),
        _ => {
            eprintln!("usage: js_vectors generate | js_vectors check <file>");
            std::process::exit(2);
        }
    }
}
