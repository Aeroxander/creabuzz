//! End to end: a creator seals and lists a post, a buyer pays for it on a
//! simulated chain, and unlocks it through 2 of 3 real key servers while one
//! is down. Someone who did not pay gets no keys.
//!
//! The chain is an in-process JSON-RPC server that decodes and verifies the
//! signed EIP-1559 transactions this crate sends, and runs the paywall and
//! ERC-20 rules from `contracts/src/CreabuzzPaywall.sol`. The key servers are
//! the real `creabuzz-key-server` router, reading the chain over HTTP.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::State;
use axum::routing::post;
use axum::{Json, Router};
use buzz_core::kind::KIND_SEALED_CONTENT;
use buzz_core::sealed_content::parse_sealed_content;
use buzz_evm_auth::{EvmAddress, HttpJsonRpc, RpcSignatureVerifier};
use buzz_sealed::seal::ibe;
use buzz_sealed::ObjectID;
use k256::ecdsa::{RecoveryId, Signature, SigningKey, VerifyingKey};
use serde_json::{json, Value};

use crate::evm::{EvmRpc, Rlp};
use crate::keys::{fetch_keys, http_client, load_key_servers, load_reachable_key_servers};
use crate::paywall::{selector, Paywall};
use crate::post::{check_post, open_post, prepare_post, PostInput};
use crate::{content_id_for, keccak256, sign_personal, ClientError};

const CHAIN: u64 = 84532;
const NOW: u64 = 1_765_000_000;

fn addr(byte: u8) -> EvmAddress {
    EvmAddress::from_bytes([byte; 20])
}

// ── RLP decoding (test only) ────────────────────────────────────────────────

fn rlp_decode(input: &[u8]) -> (Rlp, &[u8]) {
    let b = input[0];
    let read_len = |n: usize, rest: &[u8]| -> usize {
        rest[..n]
            .iter()
            .fold(0usize, |acc, x| (acc << 8) | *x as usize)
    };
    match b {
        0x00..=0x7f => (Rlp::Bytes(vec![b]), &input[1..]),
        0x80..=0xb7 => {
            let len = (b - 0x80) as usize;
            (Rlp::Bytes(input[1..1 + len].to_vec()), &input[1 + len..])
        }
        0xb8..=0xbf => {
            let n = (b - 0xb7) as usize;
            let len = read_len(n, &input[1..]);
            let start = 1 + n;
            (
                Rlp::Bytes(input[start..start + len].to_vec()),
                &input[start + len..],
            )
        }
        0xc0..=0xf7 => {
            let len = (b - 0xc0) as usize;
            (Rlp::List(rlp_items(&input[1..1 + len])), &input[1 + len..])
        }
        _ => {
            let n = (b - 0xf7) as usize;
            let len = read_len(n, &input[1..]);
            let start = 1 + n;
            (
                Rlp::List(rlp_items(&input[start..start + len])),
                &input[start + len..],
            )
        }
    }
}

fn rlp_items(mut body: &[u8]) -> Vec<Rlp> {
    let mut items = Vec::new();
    while !body.is_empty() {
        let (item, rest) = rlp_decode(body);
        items.push(item);
        body = rest;
    }
    items
}

fn bytes(item: &Rlp) -> &[u8] {
    match item {
        Rlp::Bytes(b) => b,
        Rlp::List(_) => panic!("expected bytes"),
    }
}

fn uint(item: &Rlp) -> u128 {
    bytes(item)
        .iter()
        .fold(0u128, |acc, x| (acc << 8) | *x as u128)
}

fn pad32(b: &[u8]) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[32 - b.len()..].copy_from_slice(b);
    w
}

// ── Simulated chain ─────────────────────────────────────────────────────────

#[derive(Clone, Default)]
struct ListingState {
    creator: [u8; 20],
    payout: [u8; 20],
    price: u128,
    active: bool,
    access_count: u64,
}

#[derive(Default)]
struct Chain {
    paywall: [u8; 20],
    token: [u8; 20],
    fee_recipient: [u8; 20],
    fee_bps: u128,
    nonces: HashMap<[u8; 20], u64>,
    balances: HashMap<[u8; 20], u128>,
    allowances: HashMap<([u8; 20], [u8; 20]), u128>,
    listings: HashMap<[u8; 32], ListingState>,
    access: HashMap<([u8; 32], [u8; 20]), bool>,
    receipts: HashMap<String, bool>,
    sent: usize,
    bond: [u8; 20],
    registry: Vec<RegEntry>,
}

/// One `OperatorBond` entry; every entry is active.
#[derive(Clone)]
struct RegEntry {
    address: [u8; 20],
    service_id: [u8; 32],
    url: String,
    mpk: Vec<u8>,
}

fn abi_padded(b: &[u8]) -> Vec<u8> {
    let mut v = b.to_vec();
    v.resize(b.len().div_ceil(32) * 32, 0);
    v
}

/// `getOperator` return encoding, as solc produces it.
fn encode_operator(e: &RegEntry) -> Vec<u8> {
    let url_off = 6 * 32;
    let mpk_off = url_off + 32 + abi_padded(e.url.as_bytes()).len();
    let mut out = w_uint(0x20).to_vec();
    out.extend_from_slice(&e.service_id);
    out.extend_from_slice(&w_uint(url_off as u128));
    out.extend_from_slice(&w_uint(mpk_off as u128));
    out.extend_from_slice(&w_uint(1_000_000_000));
    out.extend_from_slice(&w_uint(0));
    out.extend_from_slice(&w_uint(0));
    out.extend_from_slice(&w_uint(e.url.len() as u128));
    out.extend_from_slice(&abi_padded(e.url.as_bytes()));
    out.extend_from_slice(&w_uint(e.mpk.len() as u128));
    out.extend_from_slice(&abi_padded(&e.mpk));
    out
}

fn word_addr(w: &[u8]) -> [u8; 20] {
    w[12..32].try_into().expect("word")
}

fn word_u128(w: &[u8]) -> u128 {
    u128::from_be_bytes(w[16..32].try_into().expect("word"))
}

fn ret_words(words: &[[u8; 32]]) -> String {
    format!("0x{}", hex::encode(words.concat()))
}

fn w_addr(a: &[u8; 20]) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[12..].copy_from_slice(a);
    w
}

fn w_uint(v: u128) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[16..].copy_from_slice(&v.to_be_bytes());
    w
}

impl Chain {
    fn view(&self, to: [u8; 20], data: &[u8]) -> Result<String, String> {
        let sel: [u8; 4] = data[..4].try_into().map_err(|_| "short")?;
        let args = &data[4..];
        if to == self.paywall {
            if sel == selector("hasAccess(address,bytes32)") {
                let user = word_addr(&args[..32]);
                let cid: [u8; 32] = args[32..64].try_into().map_err(|_| "cid")?;
                let ok = self.access.get(&(cid, user)).copied().unwrap_or(false);
                return Ok(ret_words(&[w_uint(u128::from(ok))]));
            }
            if sel == selector("getListing(bytes32)") {
                let cid: [u8; 32] = args[..32].try_into().map_err(|_| "cid")?;
                let l = self.listings.get(&cid).cloned().unwrap_or_default();
                return Ok(ret_words(&[
                    w_addr(&l.creator),
                    w_addr(&l.payout),
                    w_uint(l.price),
                    w_uint(u128::from(l.active)),
                    w_uint(l.access_count as u128),
                ]));
            }
            if sel == selector("token()") {
                return Ok(ret_words(&[w_addr(&self.token)]));
            }
        }
        if to == self.bond && to != [0u8; 20] {
            if sel == selector("activeOperators()") {
                let mut words = vec![w_uint(0x20), w_uint(self.registry.len() as u128)];
                words.extend(self.registry.iter().map(|e| w_addr(&e.address)));
                return Ok(ret_words(&words));
            }
            if sel == selector("getOperator(address)") {
                let who = word_addr(&args[..32]);
                let entry = self.registry.iter().find(|e| e.address == who);
                return Ok(match entry {
                    Some(e) => format!("0x{}", hex::encode(encode_operator(e))),
                    None => format!(
                        "0x{}",
                        hex::encode(encode_operator(&RegEntry {
                            address: who,
                            service_id: [0; 32],
                            url: String::new(),
                            mpk: vec![],
                        }))
                    ),
                });
            }
            if sel == selector("operatorOf(bytes32)") {
                let id: [u8; 32] = args[..32].try_into().map_err(|_| "id")?;
                let who = self
                    .registry
                    .iter()
                    .find(|e| e.service_id == id)
                    .map(|e| e.address)
                    .unwrap_or([0; 20]);
                return Ok(ret_words(&[w_addr(&who)]));
            }
        }
        if to == self.token {
            if sel == selector("balanceOf(address)") {
                let who = word_addr(&args[..32]);
                return Ok(ret_words(&[w_uint(
                    self.balances.get(&who).copied().unwrap_or(0),
                )]));
            }
            if sel == selector("allowance(address,address)") {
                let key = (word_addr(&args[..32]), word_addr(&args[32..64]));
                return Ok(ret_words(&[w_uint(
                    self.allowances.get(&key).copied().unwrap_or(0),
                )]));
            }
        }
        Err("execution reverted".into())
    }

    fn transfer_from(
        &mut self,
        spender: [u8; 20],
        from: [u8; 20],
        to: [u8; 20],
        amount: u128,
    ) -> bool {
        let allowance = self.allowances.get(&(from, spender)).copied().unwrap_or(0);
        let balance = self.balances.get(&from).copied().unwrap_or(0);
        if allowance < amount || balance < amount {
            return false;
        }
        self.allowances.insert((from, spender), allowance - amount);
        self.balances.insert(from, balance - amount);
        *self.balances.entry(to).or_default() += amount;
        true
    }

    /// Runs a call; `false` means it reverted.
    fn execute(&mut self, from: [u8; 20], to: [u8; 20], data: &[u8]) -> bool {
        let Some(sel) = data.get(..4) else {
            return false;
        };
        let args = &data[4..];
        if to == self.token && sel == selector("approve(address,uint256)") {
            self.allowances
                .insert((from, word_addr(&args[..32])), word_u128(&args[32..64]));
            return true;
        }
        if to != self.paywall {
            return false;
        }
        if sel == selector("list(bytes32,uint256,address)") {
            let salt: [u8; 32] = args[..32].try_into().expect("salt");
            let cid = content_id_for(&EvmAddress::from_bytes(from), &salt);
            if self.listings.contains_key(&cid) {
                return false;
            }
            self.listings.insert(
                cid,
                ListingState {
                    creator: from,
                    payout: word_addr(&args[64..96]),
                    price: word_u128(&args[32..64]),
                    active: true,
                    access_count: 0,
                },
            );
            return true;
        }
        if sel == selector("buy(bytes32,address,uint256)") {
            let cid: [u8; 32] = args[..32].try_into().expect("cid");
            let beneficiary = word_addr(&args[32..64]);
            let max_price = word_u128(&args[64..96]);
            let Some(l) = self.listings.get(&cid).cloned() else {
                return false;
            };
            if !l.active || l.price > max_price || self.access.contains_key(&(cid, beneficiary)) {
                return false;
            }
            let fee = l.price * self.fee_bps / 10_000;
            let paywall = self.paywall;
            let fee_recipient = self.fee_recipient;
            if !self.transfer_from(paywall, from, l.payout, l.price - fee) {
                return false;
            }
            if fee > 0 && !self.transfer_from(paywall, from, fee_recipient, fee) {
                return false;
            }
            self.access.insert((cid, beneficiary), true);
            if let Some(l) = self.listings.get_mut(&cid) {
                l.access_count += 1;
            }
            return true;
        }
        false
    }

    fn send_raw(&mut self, raw: &[u8]) -> Result<String, String> {
        if raw.first() != Some(&0x02) {
            return Err("only type-2 transactions".into());
        }
        let (Rlp::List(fields), rest) = rlp_decode(&raw[1..]) else {
            return Err("not a list".into());
        };
        if !rest.is_empty() || fields.len() != 12 {
            return Err("bad transaction".into());
        }
        if uint(&fields[0]) != CHAIN as u128 {
            return Err("wrong chain id".into());
        }
        let mut unsigned = vec![0x02];
        unsigned.extend(Rlp::List(fields[..9].to_vec()).encode());
        let hash = keccak256(&unsigned);
        let mut rs = [0u8; 64];
        rs[..32].copy_from_slice(&pad32(bytes(&fields[10])));
        rs[32..].copy_from_slice(&pad32(bytes(&fields[11])));
        let sig = Signature::from_slice(&rs).map_err(|e| e.to_string())?;
        let recid = RecoveryId::new(uint(&fields[9]) == 1, false);
        let vk =
            VerifyingKey::recover_from_prehash(&hash, &sig, recid).map_err(|e| e.to_string())?;
        let from = *EvmAddress::from_verifying_key(&vk).as_bytes();

        let nonce = self.nonces.entry(from).or_default();
        if uint(&fields[1]) != *nonce as u128 {
            return Err("nonce too low".into());
        }
        *nonce += 1;
        let to: [u8; 20] = bytes(&fields[5]).try_into().map_err(|_| "to")?;
        let data = bytes(&fields[7]).to_vec();
        let ok = self.execute(from, to, &data);
        let tx_hash = format!("0x{}", hex::encode(keccak256(raw)));
        self.receipts.insert(tx_hash.clone(), ok);
        self.sent += 1;
        Ok(tx_hash)
    }
}

type SharedChain = Arc<Mutex<Chain>>;

async fn rpc_handler(State(chain): State<SharedChain>, Json(req): Json<Value>) -> Json<Value> {
    let id = req.get("id").cloned().unwrap_or(json!(1));
    let method = req["method"].as_str().unwrap_or_default().to_string();
    let params = req["params"].clone();
    let hexarg = |v: &Value| {
        hex::decode(v.as_str().unwrap_or("0x").trim_start_matches("0x")).unwrap_or_default()
    };
    let result: Result<Value, String> = {
        let mut c = chain.lock().expect("chain lock");
        match method.as_str() {
            "eth_chainId" => Ok(json!(format!("0x{CHAIN:x}"))),
            "eth_getCode" => Ok(json!("0x")),
            "eth_call" => {
                let to: [u8; 20] = hexarg(&params[0]["to"]).try_into().unwrap_or([0; 20]);
                c.view(to, &hexarg(&params[0]["data"])).map(Value::from)
            }
            "eth_getTransactionCount" => {
                let who: [u8; 20] = hexarg(&params[0]).try_into().unwrap_or([0; 20]);
                Ok(json!(format!(
                    "0x{:x}",
                    c.nonces.get(&who).copied().unwrap_or(0)
                )))
            }
            "eth_maxPriorityFeePerGas" => Ok(json!("0x1")),
            "eth_getBlockByNumber" => Ok(json!({ "baseFeePerGas": "0x10" })),
            "eth_estimateGas" => Ok(json!("0x186a0")),
            "eth_sendRawTransaction" => c.send_raw(&hexarg(&params[0])).map(Value::from),
            "eth_getTransactionReceipt" => {
                let h = params[0].as_str().unwrap_or_default();
                Ok(match c.receipts.get(h) {
                    Some(ok) => {
                        json!({ "status": if *ok { "0x1" } else { "0x0" }, "blockNumber": "0x1" })
                    }
                    None => Value::Null,
                })
            }
            other => Err(format!("method {other} not supported")),
        }
    };
    Json(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err(e) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": e } }),
    })
}

async fn serve(router: Router) -> (SocketAddr, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let addr = listener.local_addr().expect("addr");
    let handle = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    (addr, handle)
}

async fn start_key_server(
    rpc_url: &str,
    seed_byte: u8,
    paywall: EvmAddress,
) -> (String, tokio::task::JoinHandle<()>) {
    let master = ibe::derive_master_key(&[seed_byte; ibe::SEED_LENGTH], 0);
    let rpc = Arc::new(HttpJsonRpc::new(rpc_url));
    let verifier = RpcSignatureVerifier::from_transport(rpc.clone());
    let config = creabuzz_key_server::Config {
        service_id: ObjectID::new([seed_byte; 32]),
        chain_id: CHAIN,
        paywalls: vec![paywall],
        block_tag: "safe".into(),
    };
    let state = creabuzz_key_server::AppState::new(config, master, rpc, verifier);
    let (addr, handle) = serve(creabuzz_key_server::router(state)).await;
    (format!("http://{addr}"), handle)
}

fn key(seed: u8) -> SigningKey {
    SigningKey::from_slice(&[seed; 32]).expect("key")
}

fn now() -> u64 {
    // Key servers check issued_at against their wall clock.
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(NOW)
}

#[tokio::test]
async fn publish_buy_and_unlock_through_two_of_three_key_servers() {
    let creator_key = key(0x31);
    let buyer_key = key(0x32);
    let stranger_key = key(0x33);
    let creator = EvmAddress::from_verifying_key(creator_key.verifying_key());
    let buyer = EvmAddress::from_verifying_key(buyer_key.verifying_key());
    let stranger = EvmAddress::from_verifying_key(stranger_key.verifying_key());

    let paywall_addr = addr(0xaa);
    let chain: SharedChain = Arc::new(Mutex::new(Chain {
        paywall: *paywall_addr.as_bytes(),
        token: *addr(0xcc).as_bytes(),
        fee_recipient: *addr(0xfe).as_bytes(),
        fee_bps: 500,
        ..Chain::default()
    }));
    chain
        .lock()
        .expect("lock")
        .balances
        .insert(*buyer.as_bytes(), 10_000_000);
    let (rpc_addr, _rpc) = serve(
        Router::new()
            .route("/", post(rpc_handler))
            .with_state(chain.clone()),
    )
    .await;
    let rpc_url = format!("http://{rpc_addr}");

    let mut servers = Vec::new();
    for seed in [1u8, 2, 3] {
        servers.push(start_key_server(&rpc_url, seed, paywall_addr).await);
    }
    let urls: Vec<String> = servers.iter().map(|(u, _)| u.clone()).collect();

    // ── Creator: seal, list, publish ────────────────────────────────────
    let http = http_client().expect("http");
    let known = load_key_servers(&http, &urls).await.expect("key servers");
    let plaintext = b"the paid part of the post".repeat(100);
    let salt = [0x5au8; 32];
    let prepared = prepare_post(
        PostInput {
            creator,
            salt,
            chain_id: CHAIN,
            paywall: paywall_addr,
            servers: known.clone(),
            threshold: 2,
            price: 5_000_000,
            token_symbol: "USDC".into(),
            mime: Some("text/plain".into()),
            thumb: None,
        },
        &plaintext,
    )
    .expect("seal");

    let mut rpc = EvmRpc::new(&rpc_url);
    rpc.poll_interval = Duration::from_millis(10);
    let paywall = Paywall::new(rpc, CHAIN, paywall_addr);
    paywall
        .list(&creator_key, &salt, 5_000_000, &creator)
        .await
        .expect("list");
    let listing = paywall
        .listing(&prepared.content_id)
        .await
        .expect("listing");
    assert_eq!(listing.creator, creator);
    assert_eq!(listing.price, 5_000_000);

    let tags = prepared.tags("https://blossom.example/blob");
    let event = nostr::EventBuilder::new(nostr::Kind::Custom(KIND_SEALED_CONTENT as u16), "teaser")
        .tags(tags.into_iter().map(|t| nostr::Tag::parse(t).expect("tag")))
        .sign_with_keys(&nostr::Keys::generate())
        .expect("sign");
    let post = parse_sealed_content(&event).expect("valid event");
    let checked = check_post(&post).expect("header matches tags");
    assert_eq!(checked.service_ids.len(), 3);

    // ── Stranger: no payment, no keys ───────────────────────────────────
    let err = fetch_keys(&http, &checked, &known, &stranger, now(), |m| {
        sign_personal(&stranger_key, m)
    })
    .await
    .expect_err("unpaid");
    match err {
        ClientError::NotEnoughKeys(report) => {
            assert_eq!(report.received, 0);
            assert_eq!(report.failures.len(), 3);
        }
        other => panic!("unexpected {other}"),
    }

    // A buyer cannot sign for someone else's account.
    let err = fetch_keys(&http, &checked, &known, &buyer, now(), |m| {
        sign_personal(&stranger_key, m)
    })
    .await
    .expect_err("forged");
    assert!(matches!(err, ClientError::NotEnoughKeys(_)));

    // ── Buyer: price guard, then pay ────────────────────────────────────
    let sent_before = chain.lock().expect("lock").sent;
    let err = paywall
        .buy(&buyer_key, &prepared.content_id, 4_999_999)
        .await
        .expect_err("price guard");
    assert!(matches!(err, ClientError::Paywall(_)));
    assert_eq!(
        chain.lock().expect("lock").sent,
        sent_before,
        "nothing sent"
    );

    let purchase = paywall
        .buy(&buyer_key, &prepared.content_id, 5_000_000)
        .await
        .expect("buy");
    assert!(purchase.approve_tx.is_some());
    paywall
        .wait_for_access(&buyer, &prepared.content_id, "safe", Duration::from_secs(5))
        .await
        .expect("access");
    {
        let c = chain.lock().expect("lock");
        assert_eq!(c.balances.get(creator.as_bytes()), Some(&4_750_000));
        assert_eq!(c.balances.get(addr(0xfe).as_bytes()), Some(&250_000));
        assert_eq!(c.balances.get(buyer.as_bytes()), Some(&5_000_000));
    }
    let err = paywall
        .buy(&buyer_key, &prepared.content_id, 5_000_000)
        .await
        .expect_err("already bought");
    assert!(matches!(err, ClientError::Paywall(_)));

    // ── Buyer: unlock with one key server down ──────────────────────────
    let (_, down_handle) = servers.pop().expect("third server");
    down_handle.abort();
    let _ = down_handle.await;
    let (reachable, down) = load_reachable_key_servers(&http, &urls).await;
    assert_eq!(reachable.len(), 2);
    assert_eq!(down.len(), 1);
    let (keys, report) = fetch_keys(&http, &checked, &reachable, &buyer, now(), |m| {
        sign_personal(&buyer_key, m)
    })
    .await
    .expect("2 of 3 keys");
    assert_eq!(report.received, 2);
    let opened = open_post(&post, &checked, &prepared.ciphertext, keys, &known).expect("decrypts");
    assert_eq!(opened, plaintext);

    // A swapped blob is refused before decryption.
    let (keys, _) = fetch_keys(&http, &checked, &reachable, &buyer, now(), |m| {
        sign_personal(&buyer_key, m)
    })
    .await
    .expect("keys again");
    let mut tampered = prepared.ciphertext.clone();
    tampered[0] ^= 1;
    assert!(matches!(
        open_post(&post, &checked, &tampered, keys, &known),
        Err(ClientError::InvalidPost(_))
    ));
}

#[tokio::test]
async fn header_bound_to_a_different_paywall_is_refused() {
    let servers = vec![crate::KeyServer {
        url: "http://unused".into(),
        id: ObjectID::new([1; 32]),
        public_key: ibe::public_key_from_master_key(&ibe::derive_master_key(
            &[1; ibe::SEED_LENGTH],
            0,
        )),
    }];
    let creator = addr(0x01);
    let prepared = prepare_post(
        PostInput {
            creator,
            salt: [9; 32],
            chain_id: CHAIN,
            paywall: addr(0xaa),
            servers,
            threshold: 1,
            price: 1,
            token_symbol: "USDC".into(),
            mime: None,
            thumb: None,
        },
        b"x",
    )
    .expect("seal");
    // Same header, but the tags point buyers at another paywall.
    let mut tags = prepared.tags("https://blossom.example/blob");
    for t in &mut tags {
        if t[0] == "paywall" {
            t[2] = addr(0xbb).to_hex();
        }
    }
    let event = nostr::EventBuilder::new(nostr::Kind::Custom(KIND_SEALED_CONTENT as u16), "")
        .tags(tags.into_iter().map(|t| nostr::Tag::parse(t).expect("tag")))
        .sign_with_keys(&nostr::Keys::generate())
        .expect("sign");
    let post = parse_sealed_content(&event).expect("shape is fine");
    assert!(matches!(
        check_post(&post),
        Err(ClientError::InvalidPost(_))
    ));
}

/// Operators come from an `OperatorBond` registry: the creator seals to the
/// active operators that serve the key they registered, and the buyer finds
/// the post's servers by service id.
#[tokio::test]
async fn registry_picks_servers_for_publish_and_unlock() {
    let creator_key = key(0x41);
    let buyer_key = key(0x42);
    let creator = EvmAddress::from_verifying_key(creator_key.verifying_key());
    let buyer = EvmAddress::from_verifying_key(buyer_key.verifying_key());
    let paywall_addr = addr(0xaa);
    let bond_addr = addr(0xbd);
    let chain: SharedChain = Arc::new(Mutex::new(Chain {
        paywall: *paywall_addr.as_bytes(),
        token: *addr(0xcc).as_bytes(),
        fee_recipient: *addr(0xfe).as_bytes(),
        fee_bps: 0,
        bond: *bond_addr.as_bytes(),
        ..Chain::default()
    }));
    chain
        .lock()
        .expect("lock")
        .balances
        .insert(*buyer.as_bytes(), 1_000);
    let (rpc_addr, _rpc) = serve(
        Router::new()
            .route("/", post(rpc_handler))
            .with_state(chain.clone()),
    )
    .await;
    let rpc_url = format!("http://{rpc_addr}");

    // Four servers; the fourth registered someone else's key.
    let mut handles = Vec::new();
    for seed in [1u8, 2, 3, 4] {
        let (url, handle) = start_key_server(&rpc_url, seed, paywall_addr).await;
        handles.push(handle);
        let registered_seed = if seed == 4 { 9 } else { seed };
        let pk = ibe::public_key_from_master_key(&ibe::derive_master_key(
            &[registered_seed; ibe::SEED_LENGTH],
            0,
        ));
        chain.lock().expect("lock").registry.push(RegEntry {
            address: *addr(0x10 + seed).as_bytes(),
            service_id: [seed; 32],
            url,
            mpk: buzz_sealed::evm::g2_to_eip2537(&pk).expect("mpk").to_vec(),
        });
    }

    let mut rpc = EvmRpc::new(&rpc_url);
    rpc.poll_interval = Duration::from_millis(10);
    let registry = crate::Registry::new(rpc.clone(), bond_addr);
    let http = http_client().expect("http");
    let (servers, skipped) = registry.active_key_servers(&http).await.expect("registry");
    assert_eq!(servers.len(), 3);
    assert_eq!(skipped.len(), 1);
    assert!(skipped[0].contains("different key"), "{skipped:?}");

    let salt = [0x77u8; 32];
    let prepared = prepare_post(
        PostInput {
            creator,
            salt,
            chain_id: CHAIN,
            paywall: paywall_addr,
            servers: servers.clone(),
            threshold: 2,
            price: 100,
            token_symbol: "USDC".into(),
            mime: None,
            thumb: None,
        },
        b"sealed to the registry",
    )
    .expect("seal");
    let paywall = Paywall::new(rpc, CHAIN, paywall_addr);
    paywall
        .list(&creator_key, &salt, 100, &creator)
        .await
        .expect("list");
    paywall
        .buy(&buyer_key, &prepared.content_id, 100)
        .await
        .expect("buy");

    let tags = prepared.tags("https://blossom.example/blob");
    let event = nostr::EventBuilder::new(nostr::Kind::Custom(KIND_SEALED_CONTENT as u16), "")
        .tags(tags.into_iter().map(|t| nostr::Tag::parse(t).expect("tag")))
        .sign_with_keys(&nostr::Keys::generate())
        .expect("sign");
    let post = parse_sealed_content(&event).expect("valid event");
    let checked = check_post(&post).expect("checked");

    // An unknown id in the header is reported, the rest still unlock.
    let mut ids = checked.service_ids.clone();
    ids.push(ObjectID::new([0xee; 32]));
    let (found, missing) = registry.key_servers_for(&http, &ids).await.expect("lookup");
    assert_eq!(found.len(), 3);
    assert_eq!(missing.len(), 1);
    let (keys, _) = fetch_keys(&http, &checked, &found, &buyer, now(), |m| {
        sign_personal(&buyer_key, m)
    })
    .await
    .expect("keys");
    let opened = open_post(&post, &checked, &prepared.ciphertext, keys, &found).expect("open");
    assert_eq!(opened, b"sealed to the registry");
}
