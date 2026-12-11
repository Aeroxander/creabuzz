use super::*;
use buzz_evm_auth::{personal_sign_digest, EvmAuthError};
use buzz_sealed::protocol::{verify_service_info, KeyRequestSession};
use buzz_sealed::seal::ibe;
use buzz_sealed::{open_content, seal_content, Operator};
use k256::ecdsa::SigningKey;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

const CHAIN: u64 = 84532;
const PAYWALL: &str = "0x2222222222222222222222222222222222222222";
const NOW: u64 = 1_765_000_000;

/// RPC stub: every account is an EOA, and `hasAccess` is true only for the
/// (buyer, contentId) pairs in `paid`.
struct MockRpc {
    paid: HashSet<([u8; 20], [u8; 32])>,
    blocks_seen: Mutex<Vec<String>>,
}

#[async_trait::async_trait]
impl JsonRpc for MockRpc {
    async fn eth_get_code(&self, _address: &EvmAddress) -> Result<Vec<u8>, EvmAuthError> {
        Ok(vec![])
    }

    async fn eth_call(&self, to: &EvmAddress, data: &[u8]) -> Result<Vec<u8>, EvmAuthError> {
        self.eth_call_at(to, data, "latest").await
    }

    async fn eth_call_at(
        &self,
        _to: &EvmAddress,
        data: &[u8],
        block: &str,
    ) -> Result<Vec<u8>, EvmAuthError> {
        self.blocks_seen
            .lock()
            .map_err(|_| EvmAuthError::Rpc("poisoned".into()))?
            .push(block.to_string());
        let user: [u8; 20] = data[16..36]
            .try_into()
            .map_err(|_| EvmAuthError::Rpc("len".into()))?;
        let cid: [u8; 32] = data[36..68]
            .try_into()
            .map_err(|_| EvmAuthError::Rpc("len".into()))?;
        let mut word = vec![0u8; 32];
        word[31] = u8::from(self.paid.contains(&(user, cid)));
        Ok(word)
    }
}

struct Buyer {
    key: SigningKey,
    address: EvmAddress,
}

impl Buyer {
    fn new(seed: u8) -> Self {
        let key = SigningKey::from_slice(&[seed; 32]).expect("key");
        let address = EvmAddress::from_verifying_key(key.verifying_key());
        Self { key, address }
    }

    fn sign(&self, message: &str) -> String {
        let digest = personal_sign_digest(message.as_bytes());
        let (sig, recid) = self.key.sign_prehash_recoverable(&digest).expect("sign");
        let mut bytes = sig.to_bytes().to_vec();
        bytes.push(if recid.is_y_odd() { 28 } else { 27 });
        format!("0x{}", hex::encode(bytes))
    }
}

fn server(paid: &[(&Buyer, [u8; 32])]) -> (AppState, Arc<MockRpc>) {
    let rpc = Arc::new(MockRpc {
        paid: paid
            .iter()
            .map(|(b, c)| (*b.address.as_bytes(), *c))
            .collect(),
        blocks_seen: Mutex::new(vec![]),
    });
    let (master, _) = ibe::generate_key_pair(&mut rand::thread_rng());
    let config = Config {
        service_id: ObjectID::random(),
        chain_id: CHAIN,
        paywalls: vec![EvmAddress::parse(PAYWALL).expect("addr")],
        block_tag: "safe".into(),
    };
    let verifier = RpcSignatureVerifier::from_transport(rpc.clone());
    (AppState::new(config, master, rpc.clone(), verifier), rpc)
}

fn signed_request(
    session: &KeyRequestSession,
    buyer: &Buyer,
    cids: &[[u8; 32]],
) -> FetchKeyRequest {
    let mut req = session.request(CHAIN, PAYWALL, &buyer.address.to_hex(), cids, NOW);
    req.signature = buyer.sign(&req.signing_message());
    req
}

fn namespace() -> ObjectID {
    paywall_namespace(CHAIN, EvmAddress::parse(PAYWALL).expect("addr").as_bytes())
}

#[tokio::test]
async fn paid_buyer_unlocks_with_two_of_three() {
    let buyer = Buyer::new(7);
    let cid = [3u8; 32];
    let servers: Vec<_> = (0..3).map(|_| server(&[(&buyer, cid)]).0).collect();
    let ops: Vec<Operator> = servers
        .iter()
        .map(|s| Operator {
            id: s.info.service_id,
            public_key: verify_service_info(&s.info).expect("pop"),
        })
        .collect();
    let sealed = seal_content(namespace(), cid, &ops, 2, b"members only").expect("seal");

    let session = KeyRequestSession::new();
    let req = signed_request(&session, &buyer, &[cid]);
    let mut usks = HashMap::new();
    for i in [0, 2] {
        let resp = fetch_key(&servers[i], &req, NOW).await.expect("served");
        let keys = session
            .open_response(&req, &resp, &ops[i].id, &ops[i].public_key, &namespace())
            .expect("valid keys");
        usks.insert(ops[i].id, keys[0].1);
    }
    let pks: Vec<_> = ops.iter().map(|o| o.public_key).collect();
    let plain = open_content(&sealed.header, &sealed.ciphertext, usks, Some(&pks)).expect("open");
    assert_eq!(plain, b"members only");
}

#[tokio::test]
async fn unpaid_post_is_refused() {
    let buyer = Buyer::new(7);
    let (state, _) = server(&[(&buyer, [1u8; 32])]);
    let req = signed_request(&KeyRequestSession::new(), &buyer, &[[1u8; 32], [2u8; 32]]);
    match fetch_key(&state, &req, NOW).await {
        Err(KeyServerError::NoAccess(ids)) => assert_eq!(ids, vec![hex::encode([2u8; 32])]),
        other => panic!("expected NoAccess, got {other:?}"),
    }
}

#[tokio::test]
async fn signature_from_someone_else_is_refused() {
    let buyer = Buyer::new(7);
    let thief = Buyer::new(8);
    let (state, _) = server(&[(&buyer, [1u8; 32])]);
    let session = KeyRequestSession::new();
    let mut req = session.request(CHAIN, PAYWALL, &buyer.address.to_hex(), &[[1u8; 32]], NOW);
    req.signature = thief.sign(&req.signing_message());
    assert!(matches!(
        fetch_key(&state, &req, NOW).await,
        Err(KeyServerError::Unauthorized(_))
    ));
}

#[tokio::test]
async fn swapped_encryption_key_breaks_signature() {
    let buyer = Buyer::new(7);
    let (state, _) = server(&[(&buyer, [1u8; 32])]);
    let mut req = signed_request(&KeyRequestSession::new(), &buyer, &[[1u8; 32]]);
    req.enc_key = KeyRequestSession::new()
        .request(CHAIN, PAYWALL, "0x00", &[[1u8; 32]], NOW)
        .enc_key;
    assert!(matches!(
        fetch_key(&state, &req, NOW).await,
        Err(KeyServerError::Unauthorized(_))
    ));
}

#[tokio::test]
async fn stale_request_is_refused() {
    let buyer = Buyer::new(7);
    let (state, _) = server(&[(&buyer, [1u8; 32])]);
    let req = signed_request(&KeyRequestSession::new(), &buyer, &[[1u8; 32]]);
    let later = NOW + REQUEST_MAX_SKEW_SECS + 1;
    assert!(matches!(
        fetch_key(&state, &req, later).await,
        Err(KeyServerError::Unauthorized(_))
    ));
}

#[tokio::test]
async fn unknown_paywall_and_chain_are_refused() {
    let buyer = Buyer::new(7);
    let (state, _) = server(&[]);
    let session = KeyRequestSession::new();
    let mut req = session.request(
        CHAIN,
        "0x3333333333333333333333333333333333333333",
        &buyer.address.to_hex(),
        &[[1u8; 32]],
        NOW,
    );
    req.signature = buyer.sign(&req.signing_message());
    assert!(matches!(
        fetch_key(&state, &req, NOW).await,
        Err(KeyServerError::BadRequest(_))
    ));
    let mut req = signed_request(&session, &buyer, &[[1u8; 32]]);
    req.chain_id = 1;
    assert!(matches!(
        fetch_key(&state, &req, NOW).await,
        Err(KeyServerError::BadRequest(_))
    ));
}

#[tokio::test]
async fn reads_access_at_configured_block_tag() {
    let buyer = Buyer::new(7);
    let (state, rpc) = server(&[(&buyer, [1u8; 32])]);
    let req = signed_request(&KeyRequestSession::new(), &buyer, &[[1u8; 32]]);
    fetch_key(&state, &req, NOW).await.expect("served");
    let seen = rpc.blocks_seen.lock().expect("lock").clone();
    assert_eq!(seen, vec!["safe".to_string()]);
}

#[test]
fn calldata_layout() {
    let user = EvmAddress::parse("0x00000000000000000000000000000000000000ff").expect("addr");
    let data = has_access_calldata(&user, &[0xaa; 32]);
    assert_eq!(data.len(), 68);
    assert_eq!(
        &data[..4],
        &Keccak256::digest(b"hasAccess(address,bytes32)")[..4]
    );
    assert_eq!(data[35], 0xff);
    assert_eq!(&data[36..], &[0xaa; 32]);
}

#[test]
fn decode_bool_rejects_garbage() {
    assert!(matches!(decode_bool(&[]), Err(KeyServerError::Upstream(_))));
    let mut word = [0u8; 32];
    word[31] = 2;
    assert!(decode_bool(&word).is_err());
    word[31] = 1;
    assert!(decode_bool(&word).expect("bool"));
}

#[tokio::test]
async fn service_endpoint_serves_verifiable_info() {
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    let (state, _) = server(&[]);
    let app = router(state);
    let resp = app
        .oneshot(
            axum::http::Request::get("/v1/service")
                .body(axum::body::Body::empty())
                .expect("request"),
        )
        .await
        .expect("response");
    assert_eq!(resp.status(), StatusCode::OK);
    let body = resp.into_body().collect().await.expect("body").to_bytes();
    let info: ServiceInfo = serde_json::from_slice(&body).expect("json");
    verify_service_info(&info).expect("pop verifies");
}

fn limits(ip: u32, buyer: u32) -> Limits {
    Limits {
        ip_per_minute: ip,
        buyer_per_minute: buyer,
        access_cache_entries: 16,
        trust_forwarded_for: false,
    }
}

#[tokio::test]
async fn positive_access_is_cached() {
    let buyer = Buyer::new(7);
    let (state, rpc) = server(&[(&buyer, [1u8; 32])]);
    let state = state.with_limits(&limits(0, 0));
    let req = signed_request(&KeyRequestSession::new(), &buyer, &[[1u8; 32]]);
    fetch_key(&state, &req, NOW).await.expect("served");
    fetch_key(&state, &req, NOW).await.expect("served again");
    assert_eq!(rpc.blocks_seen.lock().expect("lock").len(), 1);

    // Refusals are not cached: an unpaid post is asked about every time.
    let req = signed_request(&KeyRequestSession::new(), &buyer, &[[2u8; 32]]);
    assert!(fetch_key(&state, &req, NOW).await.is_err());
    assert!(fetch_key(&state, &req, NOW).await.is_err());
    assert_eq!(rpc.blocks_seen.lock().expect("lock").len(), 3);
}

#[tokio::test]
async fn buyer_limit_applies_after_signature() {
    let buyer = Buyer::new(7);
    let thief = Buyer::new(8);
    let (state, _) = server(&[(&buyer, [1u8; 32])]);
    let state = state.with_limits(&limits(0, 2));

    // Forged requests in the buyer's name do not use up the buyer's budget.
    let session = KeyRequestSession::new();
    for _ in 0..5 {
        let mut req = session.request(CHAIN, PAYWALL, &buyer.address.to_hex(), &[[1u8; 32]], NOW);
        req.signature = thief.sign(&req.signing_message());
        assert!(matches!(
            fetch_key(&state, &req, NOW).await,
            Err(KeyServerError::Unauthorized(_))
        ));
    }
    let req = signed_request(&session, &buyer, &[[1u8; 32]]);
    fetch_key(&state, &req, NOW).await.expect("first");
    fetch_key(&state, &req, NOW).await.expect("second");
    assert!(matches!(
        fetch_key(&state, &req, NOW).await,
        Err(KeyServerError::RateLimited(_))
    ));
}

#[tokio::test]
async fn ip_limit_returns_429_before_any_work() {
    use std::net::SocketAddr;
    use tower::ServiceExt;

    let (state, rpc) = server(&[]);
    let app = router(state.with_limits(&limits(1, 0)));
    let peer: SocketAddr = "203.0.113.9:5555".parse().expect("addr");
    let mut statuses = vec![];
    for _ in 0..2 {
        let mut request = axum::http::Request::post("/v1/fetch_key")
            .header("content-type", "application/json")
            .body(axum::body::Body::from("{}"))
            .expect("request");
        request.extensions_mut().insert(ConnectInfo(peer));
        let resp = app.clone().oneshot(request).await.expect("response");
        statuses.push(resp.status());
    }
    // First request reaches the handler (and fails JSON parsing); the second is cut off.
    assert_ne!(statuses[0], StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(statuses[1], StatusCode::TOO_MANY_REQUESTS);
    assert!(rpc.blocks_seen.lock().expect("lock").is_empty());
}

fn share_request(
    buyer: &Buyer,
    cid: [u8; 32],
    header: &str,
    reply: &nostr::Keys,
) -> buzz_sealed::share::ShareRequest {
    let mut req = buzz_sealed::share::ShareRequest {
        chain_id: CHAIN,
        paywall: PAYWALL.into(),
        buyer: buyer.address.to_hex(),
        content_id: hex::encode(cid),
        header: header.into(),
        reply_key: reply.public_key().to_hex(),
        issued_at: NOW,
        signature: String::new(),
    };
    req.signature = buyer.sign(&req.signing_message());
    req
}

#[tokio::test]
async fn share_requests_unlock_without_pairing() {
    use buzz_sealed::seal::dem::Aes256Gcm;
    use buzz_sealed::share::key_from_shares;

    let buyer = Buyer::new(7);
    let cid = [5u8; 32];
    let servers: Vec<_> = (0..3).map(|_| server(&[(&buyer, cid)]).0).collect();
    let ops: Vec<Operator> = servers
        .iter()
        .map(|s| Operator {
            id: s.info.service_id,
            public_key: verify_service_info(&s.info).expect("pop"),
        })
        .collect();
    let sealed = seal_content(namespace(), cid, &ops, 2, b"on a phone").expect("seal");
    let header = buzz_sealed::header_to_base64(&sealed.header).expect("b64");

    let reply = nostr::Keys::generate();
    let req = share_request(&buyer, cid, &header, &reply);
    let mut shares = Vec::new();
    for s in &servers[1..] {
        let resp = fetch_share(s, &req, NOW).await.expect("share");
        let eph = nostr::PublicKey::from_hex(&resp.ephemeral_key).expect("eph");
        let plain =
            nostr::nips::nip44::decrypt(reply.secret_key(), &eph, &resp.share).expect("nip44");
        let bytes: [u8; 32] = hex::decode(plain).expect("hex").try_into().expect("32");
        shares.push((resp.index, bytes));
    }
    let key = key_from_shares(&sealed.header, &shares).expect("key");
    let plain = Aes256Gcm::decrypt(&sealed.ciphertext, &cid, &key).expect("decrypt");
    assert_eq!(plain, b"on a phone");

    // Unpaid post, and a request whose reply key was swapped after signing.
    let other = Buyer::new(8);
    let req = share_request(&other, cid, &header, &reply);
    assert!(matches!(
        fetch_share(&servers[0], &req, NOW).await,
        Err(KeyServerError::NoAccess(_))
    ));
    let mut req = share_request(&buyer, cid, &header, &reply);
    req.reply_key = nostr::Keys::generate().public_key().to_hex();
    assert!(matches!(
        fetch_share(&servers[0], &req, NOW).await,
        Err(KeyServerError::Unauthorized(_))
    ));
}
