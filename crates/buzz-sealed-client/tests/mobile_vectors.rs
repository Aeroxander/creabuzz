//! Fixtures for the mobile app's Dart implementation of the share path
//! (`mobile/lib/shared/sealed/`). Dart tests read
//! `mobile/test/fixtures/sealed_vectors.json`; this test checks the fixture
//! against the Rust code, so the two cannot drift.
//!
//! Regenerate with `REGENERATE_SEALED_VECTORS=1 cargo test -p buzz-sealed-client --test mobile_vectors`.

use base64::Engine as _;
use buzz_sealed::seal::dem::Aes256Gcm;
use buzz_sealed::seal::ibe;
use buzz_sealed::share::{key_from_shares, open_share, ShareRequest};
use buzz_sealed::{header_from_base64, header_to_base64, paywall_namespace, seal_content};
use buzz_sealed::{ObjectID, Operator};
use buzz_sealed_client::{sign_personal, EvmAddress};
use k256::ecdsa::SigningKey;
use serde_json::{json, Value};

const CHAIN: u64 = 84532;
const PAYWALL: [u8; 20] = [0x22; 20];
const CID: [u8; 32] = [0x42; 32];
const SEEDS: [u8; 3] = [1, 2, 3];
const PLAINTEXT: &str = "Paid post body, opened on a phone.";

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

fn fixture_path() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../mobile/test/fixtures/sealed_vectors.json")
}

fn masters() -> Vec<(ibe::MasterKey, ObjectID)> {
    SEEDS
        .iter()
        .map(|s| {
            (
                ibe::derive_master_key(&[*s; 32], 0),
                ObjectID::new([*s; 32]),
            )
        })
        .collect()
}

fn signing_vectors() -> Value {
    let key = SigningKey::from_slice(&[7u8; 32]).expect("key");
    let address = EvmAddress::from_verifying_key(key.verifying_key()).to_hex();
    let messages = ["hello", "Creabuzz share request\nchain: 84532"];
    let sigs: Vec<Value> = messages
        .iter()
        .map(|m| json!({ "message": m, "signature": sign_personal(&key, m).expect("sign") }))
        .collect();
    json!({ "private_key": hex::encode([7u8; 32]), "address": address, "signatures": sigs })
}

fn share_request_vector(header: &str) -> Value {
    let req = ShareRequest {
        chain_id: CHAIN,
        paywall: format!("0x{}", hex::encode(PAYWALL)),
        buyer: "0xAbCdEf0000000000000000000000000000000001".into(),
        content_id: hex::encode(CID),
        header: header.into(),
        reply_key: "ab".repeat(32),
        issued_at: 1_765_000_000,
        signature: String::new(),
    };
    json!({ "request": req, "signing_message": req.signing_message() })
}

fn generate() -> Value {
    let ns = paywall_namespace(CHAIN, &PAYWALL);
    let ops: Vec<Operator> = masters()
        .iter()
        .map(|(m, id)| Operator {
            id: *id,
            public_key: ibe::public_key_from_master_key(m),
        })
        .collect();
    let sealed = seal_content(ns, CID, &ops, 2, PLAINTEXT.as_bytes()).expect("seal");
    let header = header_to_base64(&sealed.header).expect("b64");
    let shares: Vec<Value> = masters()
        .iter()
        .map(|(m, id)| {
            let (index, share) = open_share(m, *id, &ns, &CID, &header).expect("share");
            json!({ "service_id": id.to_string(), "index": index, "share": hex::encode(share) })
        })
        .collect();
    json!({
        "post": {
            "content_id": hex::encode(CID),
            "header": header,
            "ciphertext": b64().encode(&sealed.ciphertext),
            "plaintext": PLAINTEXT,
            "shares": shares,
        },
        "share_request": share_request_vector(&header),
        "personal_sign": signing_vectors(),
    })
}

/// Checks a fixture against the Rust code. The sealed post itself is random
/// per generation, so it is checked by opening it, not by equality.
fn check(fixture: &Value) {
    let post = &fixture["post"];
    let header_b64 = post["header"].as_str().expect("header");
    let header = header_from_base64(header_b64).expect("header parses");
    let ns = paywall_namespace(CHAIN, &PAYWALL);
    let mut shares = Vec::new();
    for ((m, id), s) in masters()
        .iter()
        .zip(post["shares"].as_array().expect("shares"))
    {
        let (index, share) = open_share(m, *id, &ns, &CID, header_b64).expect("share");
        assert_eq!(s["index"], json!(index));
        assert_eq!(s["share"], json!(hex::encode(share)));
        assert_eq!(s["service_id"], json!(id.to_string()));
        shares.push((index, share));
    }
    let ciphertext = b64()
        .decode(post["ciphertext"].as_str().expect("ct"))
        .expect("b64");
    for pair in [[0, 1], [1, 2], [0, 2]] {
        let picked: Vec<_> = pair.iter().map(|&i| shares[i]).collect();
        let key = key_from_shares(&header, &picked).expect("key");
        let plain = Aes256Gcm::decrypt(&ciphertext, &CID, &key).expect("decrypt");
        assert_eq!(plain, PLAINTEXT.as_bytes());
    }
    assert_eq!(fixture["share_request"], share_request_vector(header_b64));
    assert_eq!(fixture["personal_sign"], signing_vectors());
}

#[test]
fn mobile_fixture_matches_rust() {
    let path = fixture_path();
    if std::env::var("REGENERATE_SEALED_VECTORS").as_deref() == Ok("1") {
        let v = generate();
        check(&v);
        std::fs::write(
            &path,
            serde_json::to_string_pretty(&v).expect("json") + "\n",
        )
        .expect("write fixture");
    }
    let text = std::fs::read_to_string(&path).expect("fixture exists; regenerate it");
    let fixture: Value = serde_json::from_str(&text).expect("json");
    check(&fixture);
}
