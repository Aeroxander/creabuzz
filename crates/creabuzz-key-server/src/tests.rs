use super::*;
use buzz_evm_auth::{personal_sign_digest, EvmAuthError};
use buzz_sealed::protocol::{verify_service_info, KeyRequestSession};
use buzz_sealed::seal::ibe;
use buzz_sealed::{open_content, seal_content, Operator};
use k256::ecdsa::SigningKey;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::Duration;

const CHAIN: u64 = 84532;
const PAYWALL: &str = "0x2222222222222222222222222222222222222222";
const NOW: u64 = 1_765_000_000;

/// RPC stub: every account is an EOA, and `hasAccess` is true only for the
/// (buyer, contentId) pairs in `paid`.
struct MockRpc {
    paid: HashSet<([u8; 20], [u8; CONTENT_ID_LENGTH])>,
    /// Pairs the newest block knows about but the configured (`safe`) block does not yet.
    new_only: Mutex<HashSet<([u8; 20], [u8; CONTENT_ID_LENGTH])>>,
    /// When set, every `hasAccess` read fails with this transport text.
    fail_reads: Mutex<Option<String>>,
    /// Milliseconds every read takes, to hold reads in flight.
    read_delay_ms: std::sync::atomic::AtomicU64,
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
        let delay = self
            .read_delay_ms
            .load(std::sync::atomic::Ordering::Relaxed);
        if delay > 0 {
            tokio::time::sleep(Duration::from_millis(delay)).await;
        }
        if let Some(text) = self
            .fail_reads
            .lock()
            .map_err(|_| EvmAuthError::Rpc("poisoned".into()))?
            .clone()
        {
            return Err(EvmAuthError::Rpc(text));
        }
        let user: [u8; 20] = data[16..36]
            .try_into()
            .map_err(|_| EvmAuthError::Rpc("len".into()))?;
        // selector, address word, offset word, length word, then the content id
        let cid: [u8; CONTENT_ID_LENGTH] = data[100..100 + CONTENT_ID_LENGTH]
            .try_into()
            .map_err(|_| EvmAuthError::Rpc("len".into()))?;
        let mut word = vec![0u8; CONTENT_ID_LENGTH];
        let newest = block == "latest"
            && self
                .new_only
                .lock()
                .map_err(|_| EvmAuthError::Rpc("poisoned".into()))?
                .contains(&(user, cid));
        word[31] = u8::from(self.paid.contains(&(user, cid)) || newest);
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
        let (sig, recid) = self.key.sign_prehash_recoverable(&digest);
        let mut bytes = sig.to_bytes().to_vec();
        bytes.push(if recid.is_y_odd() { 28 } else { 27 });
        format!("0x{}", hex::encode(bytes))
    }
}

fn server(paid: &[(&Buyer, [u8; CONTENT_ID_LENGTH])]) -> (AppState, Arc<MockRpc>) {
    let rpc = Arc::new(MockRpc {
        paid: paid
            .iter()
            .map(|(b, c)| (*b.address.as_bytes(), *c))
            .collect(),
        new_only: Mutex::new(HashSet::new()),
        fail_reads: Mutex::new(None),
        read_delay_ms: std::sync::atomic::AtomicU64::new(0),
        blocks_seen: Mutex::new(vec![]),
    });
    let (master, _) = ibe::generate_key_pair(&mut rand::thread_rng());
    let config = Config {
        service_id: ObjectID::random(),
        chain_id: CHAIN,
        paywalls: vec![EvmAddress::parse(PAYWALL).expect("addr")],
        confirm: Confirm::Tag("safe".into()),
    };
    let verifier = RpcSignatureVerifier::from_transport(rpc.clone());
    (AppState::new(config, master, rpc.clone(), verifier), rpc)
}

fn signed_request(
    session: &KeyRequestSession,
    buyer: &Buyer,
    cids: &[[u8; CONTENT_ID_LENGTH]],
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
    let cid = [3u8; CONTENT_ID_LENGTH];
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
        let resp = fetch_key(&servers[i], &req, NOW, None)
            .await
            .expect("served");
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
    let (state, _) = server(&[(&buyer, [1u8; CONTENT_ID_LENGTH])]);
    let req = signed_request(
        &KeyRequestSession::new(),
        &buyer,
        &[[1u8; CONTENT_ID_LENGTH], [2u8; CONTENT_ID_LENGTH]],
    );
    match fetch_key(&state, &req, NOW, None).await {
        Err(KeyServerError::NoAccess(ids)) => {
            assert_eq!(ids, vec![hex::encode([2u8; CONTENT_ID_LENGTH])])
        }
        other => panic!("expected NoAccess, got {other:?}"),
    }
}

#[tokio::test]
async fn signature_from_someone_else_is_refused() {
    let buyer = Buyer::new(7);
    let thief = Buyer::new(8);
    let (state, _) = server(&[(&buyer, [1u8; CONTENT_ID_LENGTH])]);
    let session = KeyRequestSession::new();
    let mut req = session.request(
        CHAIN,
        PAYWALL,
        &buyer.address.to_hex(),
        &[[1u8; CONTENT_ID_LENGTH]],
        NOW,
    );
    req.signature = thief.sign(&req.signing_message());
    assert!(matches!(
        fetch_key(&state, &req, NOW, None).await,
        Err(KeyServerError::Unauthorized(_))
    ));
}

#[tokio::test]
async fn swapped_encryption_key_breaks_signature() {
    let buyer = Buyer::new(7);
    let (state, _) = server(&[(&buyer, [1u8; CONTENT_ID_LENGTH])]);
    let mut req = signed_request(
        &KeyRequestSession::new(),
        &buyer,
        &[[1u8; CONTENT_ID_LENGTH]],
    );
    req.enc_key = KeyRequestSession::new()
        .request(CHAIN, PAYWALL, "0x00", &[[1u8; CONTENT_ID_LENGTH]], NOW)
        .enc_key;
    assert!(matches!(
        fetch_key(&state, &req, NOW, None).await,
        Err(KeyServerError::Unauthorized(_))
    ));
}

#[tokio::test]
async fn stale_request_is_refused() {
    let buyer = Buyer::new(7);
    let (state, _) = server(&[(&buyer, [1u8; CONTENT_ID_LENGTH])]);
    let req = signed_request(
        &KeyRequestSession::new(),
        &buyer,
        &[[1u8; CONTENT_ID_LENGTH]],
    );
    let later = NOW + REQUEST_MAX_SKEW_SECS + 1;
    assert!(matches!(
        fetch_key(&state, &req, later, None).await,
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
        &[[1u8; CONTENT_ID_LENGTH]],
        NOW,
    );
    req.signature = buyer.sign(&req.signing_message());
    assert!(matches!(
        fetch_key(&state, &req, NOW, None).await,
        Err(KeyServerError::BadRequest(_))
    ));
    let mut req = signed_request(&session, &buyer, &[[1u8; CONTENT_ID_LENGTH]]);
    req.chain_id = 1;
    assert!(matches!(
        fetch_key(&state, &req, NOW, None).await,
        Err(KeyServerError::BadRequest(_))
    ));
}

#[tokio::test]
async fn reads_access_at_configured_block_tag() {
    let buyer = Buyer::new(7);
    let (state, rpc) = server(&[(&buyer, [1u8; CONTENT_ID_LENGTH])]);
    let req = signed_request(
        &KeyRequestSession::new(),
        &buyer,
        &[[1u8; CONTENT_ID_LENGTH]],
    );
    fetch_key(&state, &req, NOW, None).await.expect("served");
    let seen = rpc.blocks_seen.lock().expect("lock").clone();
    assert_eq!(seen, vec!["safe".to_string()]);
}

#[test]
fn calldata_layout() {
    let user = EvmAddress::parse("0x00000000000000000000000000000000000000ff").expect("addr");
    let data = has_access_calldata(&user, &[0xaa; CONTENT_ID_LENGTH]);
    // selector, address, offset, length, and the 36 bytes padded to 64
    assert_eq!(data.len(), 4 + 32 * 3 + 64);
    assert_eq!(
        &data[..4],
        &Keccak256::digest(b"hasAccess(address,bytes)")[..4]
    );
    assert_eq!(data[35], 0xff);
    assert_eq!(data[67], 0x40, "offset of the bytes");
    assert_eq!(data[99], CONTENT_ID_LENGTH as u8, "length of the bytes");
    assert_eq!(&data[100..136], &[0xaa; CONTENT_ID_LENGTH]);
    assert!(data[136..].iter().all(|b| *b == 0), "padding is zero");
}

#[test]
fn decode_bool_rejects_garbage() {
    assert!(matches!(decode_bool(&[]), Err(KeyServerError::Upstream(_))));
    let mut word = [0u8; CONTENT_ID_LENGTH];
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
        ..Limits::default()
    }
}

#[tokio::test]
async fn positive_access_is_cached() {
    let buyer = Buyer::new(7);
    let (state, rpc) = server(&[(&buyer, [1u8; CONTENT_ID_LENGTH])]);
    let state = state.with_limits(&limits(0, 0));
    let req = signed_request(
        &KeyRequestSession::new(),
        &buyer,
        &[[1u8; CONTENT_ID_LENGTH]],
    );
    fetch_key(&state, &req, NOW, None).await.expect("served");
    fetch_key(&state, &req, NOW, None)
        .await
        .expect("served again");
    assert_eq!(rpc.blocks_seen.lock().expect("lock").len(), 1);

    // Refusals are not cached: an unpaid post is asked about every time.
    let req = signed_request(
        &KeyRequestSession::new(),
        &buyer,
        &[[2u8; CONTENT_ID_LENGTH]],
    );
    // Each refusal reads at `safe` and once more at `latest`.
    assert!(fetch_key(&state, &req, NOW, None).await.is_err());
    assert!(fetch_key(&state, &req, NOW, None).await.is_err());
    assert_eq!(rpc.blocks_seen.lock().expect("lock").len(), 1 + 2 * 2);
}

#[tokio::test]
async fn buyer_limit_applies_after_signature() {
    let buyer = Buyer::new(7);
    let thief = Buyer::new(8);
    let (state, _) = server(&[(&buyer, [1u8; CONTENT_ID_LENGTH])]);
    let state = state.with_limits(&limits(0, 2));

    // Forged requests in the buyer's name do not use up the buyer's budget.
    let session = KeyRequestSession::new();
    for _ in 0..5 {
        let mut req = session.request(
            CHAIN,
            PAYWALL,
            &buyer.address.to_hex(),
            &[[1u8; CONTENT_ID_LENGTH]],
            NOW,
        );
        req.signature = thief.sign(&req.signing_message());
        assert!(matches!(
            fetch_key(&state, &req, NOW, None).await,
            Err(KeyServerError::Unauthorized(_))
        ));
    }
    let req = signed_request(&session, &buyer, &[[1u8; CONTENT_ID_LENGTH]]);
    fetch_key(&state, &req, NOW, None).await.expect("first");
    fetch_key(&state, &req, NOW, None).await.expect("second");
    assert!(matches!(
        fetch_key(&state, &req, NOW, None).await,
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
    cid: [u8; CONTENT_ID_LENGTH],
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
    let cid = [5u8; CONTENT_ID_LENGTH];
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
        let resp = fetch_share(s, &req, NOW, None).await.expect("share");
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
        fetch_share(&servers[0], &req, NOW, None).await,
        Err(KeyServerError::NoAccess(_))
    ));
    let mut req = share_request(&buyer, cid, &header, &reply);
    req.reply_key = nostr::Keys::generate().public_key().to_hex();
    assert!(matches!(
        fetch_share(&servers[0], &req, NOW, None).await,
        Err(KeyServerError::Unauthorized(_))
    ));
}

/// Posts `body` to `uri` as a client at `peer`, optionally behind a proxy that says `xff`.
async fn post(
    app: &Router,
    uri: &str,
    body: String,
    peer: &str,
    xff: Option<&str>,
) -> (StatusCode, axum::http::HeaderMap, String) {
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    let mut builder = axum::http::Request::post(uri).header("content-type", "application/json");
    if let Some(xff) = xff {
        builder = builder.header("x-forwarded-for", xff);
    }
    let mut request = builder.body(axum::body::Body::from(body)).expect("request");
    let peer: SocketAddr = format!("{peer}:5555").parse().expect("addr");
    request.extensions_mut().insert(ConnectInfo(peer));
    let resp = app.clone().oneshot(request).await.expect("response");
    let (status, headers) = (resp.status(), resp.headers().clone());
    let bytes = resp.into_body().collect().await.expect("body").to_bytes();
    (
        status,
        headers,
        String::from_utf8_lossy(&bytes).into_owned(),
    )
}

fn json(text: &str) -> serde_json::Value {
    serde_json::from_str(text).unwrap_or_else(|e| panic!("not json ({e}): {text}"))
}

/// A signed key request as the router sees it: stamped with the real time, which is what the handler checks.
fn key_body(buyer: &Buyer, cids: &[[u8; CONTENT_ID_LENGTH]]) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .expect("clock");
    let session = KeyRequestSession::new();
    let mut req = session.request(CHAIN, PAYWALL, &buyer.address.to_hex(), cids, now);
    req.signature = buyer.sign(&req.signing_message());
    serde_json::to_string(&req).expect("json")
}

#[tokio::test]
async fn someone_whose_backing_is_not_at_the_safe_block_yet_is_told_to_wait() {
    let buyer = Buyer::new(7);
    let stranger = Buyer::new(8);
    let cid = [1u8; CONTENT_ID_LENGTH];
    let (state, rpc) = server(&[]);
    rpc.new_only
        .lock()
        .expect("lock")
        .insert((*buyer.address.as_bytes(), cid));
    let app = router(state);

    let (status, headers, text) = post(
        &app,
        "/v1/fetch_key",
        key_body(&buyer, &[cid]),
        "10.0.0.1",
        None,
    )
    .await;
    let body = json(&text);
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["state"], "confirming");
    assert_eq!(body["retry_after_secs"], CONFIRMING_RETRY_AFTER_SECS);
    assert_eq!(
        headers["retry-after"],
        CONFIRMING_RETRY_AFTER_SECS.to_string()
    );
    assert_eq!(
        body["error"],
        "Your backing is not confirmed yet; try again in a few minutes."
    );

    // A stranger gets the plain refusal, with no list of ids in the sentence.
    let (status, headers, text) = post(
        &app,
        "/v1/fetch_key",
        key_body(&stranger, &[cid]),
        "10.0.0.2",
        None,
    )
    .await;
    let body = json(&text);
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["state"], "no_access");
    assert!(headers.get("retry-after").is_none());
    assert_eq!(body["error"], "You do not back this plan for this period.");
    assert_eq!(body["content_ids"][0], hex::encode(cid));
}

#[tokio::test]
async fn the_newest_block_is_read_once_per_request_however_many_ids_are_refused() {
    let buyer = Buyer::new(7);
    let (state, rpc) = server(&[]);
    let cids: Vec<_> = (1..=3u8).map(|n| [n; CONTENT_ID_LENGTH]).collect();
    let req = signed_request(&KeyRequestSession::new(), &buyer, &cids);
    assert!(matches!(
        fetch_key(&state, &req, NOW, None).await,
        Err(KeyServerError::NoAccess(ids)) if ids.len() == 3
    ));
    let seen = rpc.blocks_seen.lock().expect("lock").clone();
    assert_eq!(seen, ["safe", "latest", "safe", "safe"]);
}

#[tokio::test]
async fn a_node_failure_never_shows_the_node_address() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    let (state, rpc) = server(&[(&buyer, cid)]);
    *rpc.fail_reads.lock().expect("lock") = Some(
        "transport: error sending request for url (https://rpc.example/v2/SECRETKEY): connection refused"
            .into(),
    );
    let app = router(state);
    let (status, _, text) = post(
        &app,
        "/v1/fetch_key",
        key_body(&buyer, &[cid]),
        "10.0.0.1",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert!(
        !text.contains("SECRETKEY") && !text.contains("rpc.example"),
        "{text}"
    );
    assert_eq!(
        json(&text)["error"],
        "The server could not check your backing right now; try again shortly."
    );
}

#[tokio::test]
async fn every_content_id_costs_a_token_from_the_buyer() {
    let buyer = Buyer::new(7);
    let (state, rpc) = server(&[(&buyer, [1u8; CONTENT_ID_LENGTH])]);
    let state = state.with_limits(&limits(0, 64));
    let many: Vec<_> = (0..64u8).map(|n| [n; CONTENT_ID_LENGTH]).collect();
    let req = signed_request(&KeyRequestSession::new(), &buyer, &many);
    // Refused for payment, not for rate: the 64 ids were read.
    assert!(matches!(
        fetch_key(&state, &req, NOW, None).await,
        Err(KeyServerError::NoAccess(_))
    ));
    assert_eq!(rpc.blocks_seen.lock().expect("lock").len(), 64 + 1);
    // All 64 tokens are gone: one more id is over the limit, before any read.
    let one = signed_request(
        &KeyRequestSession::new(),
        &buyer,
        &[[1u8; CONTENT_ID_LENGTH]],
    );
    assert!(matches!(
        fetch_key(&state, &one, NOW, None).await,
        Err(KeyServerError::RateLimited(_))
    ));
    assert_eq!(rpc.blocks_seen.lock().expect("lock").len(), 64 + 1);
}

#[tokio::test]
async fn every_content_id_costs_a_token_from_the_address() {
    let buyer = Buyer::new(7);
    let (state, rpc) = server(&[]);
    let app = router(state.with_limits(&limits(64, 0)));
    let many: Vec<_> = (0..64u8).map(|n| [n; CONTENT_ID_LENGTH]).collect();
    let (status, _, _) = post(
        &app,
        "/v1/fetch_key",
        key_body(&buyer, &many),
        "10.0.0.1",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "the 64 ids were read");
    // 64 tokens spent by one request: the next, from the same address, is cut off before any work.
    let reads = rpc.blocks_seen.lock().expect("lock").len();
    let (status, _, _) = post(
        &app,
        "/v1/fetch_key",
        key_body(&buyer, &many[..1]),
        "10.0.0.1",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(rpc.blocks_seen.lock().expect("lock").len(), reads);
    // Another address is not affected.
    let (status, _, _) = post(
        &app,
        "/v1/fetch_key",
        key_body(&buyer, &many[..1]),
        "10.0.0.2",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn reads_in_flight_are_capped_for_the_whole_process() {
    let (a, b) = (Buyer::new(7), Buyer::new(8));
    let cid = [1u8; CONTENT_ID_LENGTH];
    let (state, rpc) = server(&[(&a, cid), (&b, cid)]);
    rpc.read_delay_ms
        .store(150, std::sync::atomic::Ordering::Relaxed);
    let state = state.with_limits(&Limits {
        max_reads_in_flight: 1,
        ..limits(0, 0)
    });
    let (ra, rb) = (
        signed_request(&KeyRequestSession::new(), &a, &[cid]),
        signed_request(&KeyRequestSession::new(), &b, &[cid]),
    );
    let (first, second) = tokio::join!(
        fetch_key(&state, &ra, NOW, None),
        fetch_key(&state, &rb, NOW, None)
    );
    assert_eq!(
        [first.is_ok(), second.is_ok()]
            .iter()
            .filter(|ok| **ok)
            .count(),
        1,
        "one read at a time: {first:?} / {second:?}"
    );
    assert!(
        matches!(
            first.as_ref().err().or(second.as_ref().err()),
            Some(KeyServerError::Busy)
        ),
        "the other is told the server is busy"
    );
    // Once the slot is free again, a request is served.
    fetch_key(&state, &ra, NOW, None).await.expect("served");
}

#[tokio::test]
async fn a_request_that_takes_too_long_is_ended_with_503() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    let (mut state, rpc) = server(&[(&buyer, cid)]);
    rpc.read_delay_ms
        .store(500, std::sync::atomic::Ordering::Relaxed);
    state.request_deadline = Some(Duration::from_millis(50));
    let app = router(state);
    let (status, _, text) = post(
        &app,
        "/v1/fetch_key",
        key_body(&buyer, &[cid]),
        "10.0.0.1",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(
        json(&text)["error"],
        "This key server is busy; try again shortly."
    );
}

#[tokio::test]
async fn a_body_over_the_limit_is_refused_before_any_work() {
    let (state, rpc) = server(&[]);
    let app = router(state);
    let filler = "a".repeat(MAX_BODY_BYTES + 1);
    for uri in ["/v1/fetch_key", "/v1/fetch_share"] {
        let body = format!(r#"{{"x":"{filler}"}}"#);
        let (status, _, _) = post(&app, uri, body, "10.0.0.1", None).await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{uri}");
    }
    assert!(rpc.blocks_seen.lock().expect("lock").is_empty());
    // A small body is not stopped by the limit (it fails on its content instead).
    let (status, _, _) = post(&app, "/v1/fetch_key", "{}".into(), "10.0.0.1", None).await;
    assert_ne!(status, StatusCode::PAYLOAD_TOO_LARGE);
}

fn sealed_header_for(
    servers: &[&AppState],
    cid: [u8; CONTENT_ID_LENGTH],
) -> (String, buzz_sealed::SealedContent) {
    let ops: Vec<Operator> = servers
        .iter()
        .map(|s| Operator {
            id: s.info.service_id,
            public_key: verify_service_info(&s.info).expect("pop"),
        })
        .collect();
    let sealed = seal_content(namespace(), cid, &ops, 1, b"x").expect("seal");
    (
        buzz_sealed::header_to_base64(&sealed.header).expect("b64"),
        sealed,
    )
}

#[tokio::test]
async fn a_share_header_that_cannot_work_is_refused_before_any_read() {
    let buyer = Buyer::new(7);
    let cid = [5u8; CONTENT_ID_LENGTH];
    let (state, rpc) = server(&[(&buyer, cid)]);
    let (other, _) = server(&[]);
    let reply = nostr::Keys::generate();
    let (good, _) = sealed_header_for(&[&state], cid);
    let (for_another_server, _) = sealed_header_for(&[&other], cid);
    let (for_another_post, _) = sealed_header_for(&[&state], [6u8; CONTENT_ID_LENGTH]);

    // Too large: through the router, so the limit on the header is the one tested.
    let app = router(state.clone());
    let big = "A".repeat(MAX_HEADER_B64_LEN + 1);
    let body = serde_json::to_string(&share_request(&buyer, cid, &big, &reply)).expect("json");
    let (status, _, text) = post(&app, "/v1/fetch_share", body, "10.0.0.1", None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(text.contains("header too large"), "{text}");

    for (what, header) in [
        ("not base64", "!!!".to_string()),
        ("not a header", "AAAA".to_string()),
        ("another post", for_another_post),
        ("another server", for_another_server),
    ] {
        let req = share_request(&buyer, cid, &header, &reply);
        assert!(
            matches!(
                fetch_share(&state, &req, NOW, None).await,
                Err(KeyServerError::BadRequest(_))
            ),
            "{what}"
        );
    }
    assert!(
        rpc.blocks_seen.lock().expect("lock").is_empty(),
        "no read was spent"
    );
    // The good header still gets through to the read.
    let req = share_request(&buyer, cid, &good, &reply);
    fetch_share(&state, &req, NOW, None).await.expect("share");
    assert!(!rpc.blocks_seen.lock().expect("lock").is_empty());
}

#[tokio::test]
async fn forwarded_for_is_read_from_its_last_entry_and_only_when_trusted() {
    let (state, _) = server(&[]);
    let trusting = router(state.clone().with_limits(&Limits {
        trust_forwarded_for: true,
        ..limits(1, 0)
    }));
    let go = |app: &Router, xff: &'static str| {
        let app = app.clone();
        async move {
            post(&app, "/v1/fetch_key", "{}".into(), "10.0.0.1", Some(xff))
                .await
                .0
        }
    };
    assert_ne!(
        go(&trusting, "1.1.1.1, 2.2.2.2").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    // A different first entry, the same last entry (the one the proxy added): the same client.
    assert_eq!(
        go(&trusting, "9.9.9.9, 2.2.2.2").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    // The same first entry, another last entry: another client.
    assert_ne!(
        go(&trusting, "1.1.1.1, 3.3.3.3").await,
        StatusCode::TOO_MANY_REQUESTS
    );

    // Not trusted: the header is ignored and the socket's address is the client, whatever the header says.
    let plain = router(state.with_limits(&limits(1, 0)));
    assert_ne!(go(&plain, "1.1.1.1").await, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(go(&plain, "8.8.8.8").await, StatusCode::TOO_MANY_REQUESTS);
}

// ---- Browser access (CORS) ----

const APP_ORIGIN: &str = "https://app.example.com";

/// A router that lets `APP_ORIGIN` call it from a browser.
fn browser_app(state: AppState) -> Router {
    router(
        state
            .with_allowed_origins([APP_ORIGIN])
            .expect("origin list"),
    )
}

/// Sends `request` (as a client at 203.0.113.9) and returns status, headers and body text.
async fn send(
    app: &Router,
    mut request: axum::http::Request<axum::body::Body>,
) -> (StatusCode, axum::http::HeaderMap, String) {
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    let peer: SocketAddr = "203.0.113.9:5555".parse().expect("addr");
    request.extensions_mut().insert(ConnectInfo(peer));
    let resp = app.clone().oneshot(request).await.expect("response");
    let (status, headers) = (resp.status(), resp.headers().clone());
    let bytes = resp.into_body().collect().await.expect("body").to_bytes();
    (
        status,
        headers,
        String::from_utf8_lossy(&bytes).into_owned(),
    )
}

/// The preflight a browser sends before a JSON `POST` from `origin`.
fn preflight(uri: &str, origin: &str) -> axum::http::Request<axum::body::Body> {
    axum::http::Request::options(uri)
        .header("origin", origin)
        .header("access-control-request-method", "POST")
        .header("access-control-request-headers", "content-type")
        .body(axum::body::Body::empty())
        .expect("request")
}

fn allow_origin(headers: &axum::http::HeaderMap) -> Option<&str> {
    headers
        .get("access-control-allow-origin")
        .and_then(|v| v.to_str().ok())
}

#[tokio::test]
async fn a_preflight_from_an_allowed_origin_is_answered_for_both_post_paths() {
    let (state, rpc) = server(&[]);
    let app = browser_app(state);
    for uri in ["/v1/fetch_share", "/v1/fetch_key"] {
        let (status, headers, _) = send(&app, preflight(uri, APP_ORIGIN)).await;
        assert!(status.is_success(), "{uri}: {status}");
        assert_eq!(allow_origin(&headers), Some(APP_ORIGIN), "{uri}");
        let methods = headers["access-control-allow-methods"]
            .to_str()
            .expect("methods");
        assert!(
            methods.contains("POST") && methods.contains("GET"),
            "{methods}"
        );
        let allowed = headers["access-control-allow-headers"]
            .to_str()
            .expect("headers")
            .to_ascii_lowercase();
        assert!(allowed.contains("content-type"), "{allowed}");
        assert!(headers.get("access-control-max-age").is_some());
    }
    // Answering a preflight does no work: no chain read, nothing is charged.
    assert!(rpc.blocks_seen.lock().expect("lock").is_empty());
}

#[tokio::test]
async fn the_post_itself_carries_the_allowed_origin_even_when_refused() {
    let buyer = Buyer::new(7);
    let (state, _) = server(&[]);
    let app = browser_app(state);
    for (uri, body) in [
        (
            "/v1/fetch_key",
            key_body(&buyer, &[[1u8; CONTENT_ID_LENGTH]]),
        ),
        ("/v1/fetch_share", "{}".to_string()),
    ] {
        let request = axum::http::Request::post(uri)
            .header("content-type", "application/json")
            .header("origin", APP_ORIGIN)
            .body(axum::body::Body::from(body))
            .expect("request");
        let (status, headers, _) = send(&app, request).await;
        // Unpaid and malformed requests are refused, and the page must still be able to read why.
        assert!(status.is_client_error(), "{uri}: {status}");
        assert_eq!(allow_origin(&headers), Some(APP_ORIGIN), "{uri}: {status}");
    }
}

#[tokio::test]
async fn a_served_share_carries_the_allowed_origin() {
    let buyer = Buyer::new(7);
    let cid = [9u8; CONTENT_ID_LENGTH];
    let (state, _) = server(&[(&buyer, cid)]);
    let app = browser_app(state.clone());
    let (header, _) = sealed_header_for(&[&state], cid);
    let reply = nostr::Keys::generate();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .expect("clock");
    let mut req = share_request(&buyer, cid, &header, &reply);
    req.issued_at = now;
    req.signature = buyer.sign(&req.signing_message());
    let request = axum::http::Request::post("/v1/fetch_share")
        .header("content-type", "application/json")
        .header("origin", APP_ORIGIN)
        .body(axum::body::Body::from(
            serde_json::to_string(&req).expect("json"),
        ))
        .expect("request");
    let (status, headers, _) = send(&app, request).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(allow_origin(&headers), Some(APP_ORIGIN));
}

#[tokio::test]
async fn the_service_info_carries_the_allowed_origin() {
    let (state, _) = server(&[]);
    let app = browser_app(state);
    let request = axum::http::Request::get("/v1/service")
        .header("origin", APP_ORIGIN)
        .body(axum::body::Body::empty())
        .expect("request");
    let (status, headers, _) = send(&app, request).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(allow_origin(&headers), Some(APP_ORIGIN));
}

#[tokio::test]
async fn another_origin_gets_no_cross_origin_headers_and_the_default_allows_none() {
    let (state, rpc) = server(&[]);
    let listed = browser_app(state.clone());
    let unlisted = router(state); // default: no origin allowed
    let cases: [(&Router, &str); 4] = [
        (&listed, "https://evil.example"),
        (&listed, "http://app.example.com"), // same host, other scheme
        (&listed, "https://app.example.com:8443"), // same host, other port
        (&unlisted, APP_ORIGIN),
    ];
    for (app, origin) in cases {
        let (_, headers, _) = send(app, preflight("/v1/fetch_share", origin)).await;
        // Without `Access-Control-Allow-Origin` a browser refuses to send the real request.
        assert!(
            headers.get("access-control-allow-origin").is_none(),
            "{origin}: preflight was allowed"
        );
        let request = axum::http::Request::get("/v1/service")
            .header("origin", origin)
            .body(axum::body::Body::empty())
            .expect("request");
        let (status, headers, _) = send(app, request).await;
        assert_eq!(status, StatusCode::OK);
        assert!(
            headers.get("access-control-allow-origin").is_none(),
            "{origin}"
        );
    }
    // A request with no Origin (a script, `curl`, the probe command) is unaffected.
    let request = axum::http::Request::get("/v1/service")
        .body(axum::body::Body::empty())
        .expect("request");
    let (status, headers, _) = send(&listed, request).await;
    assert_eq!(status, StatusCode::OK);
    assert!(headers.get("access-control-allow-origin").is_none());
    assert!(rpc.blocks_seen.lock().expect("lock").is_empty());
}

#[tokio::test]
async fn credentials_are_never_allowed_and_the_allow_list_is_never_a_wildcard() {
    let (state, _) = server(&[]);
    let app = browser_app(state.clone());
    let (_, headers, _) = send(&app, preflight("/v1/fetch_share", APP_ORIGIN)).await;
    assert!(headers.get("access-control-allow-credentials").is_none());
    assert_ne!(allow_origin(&headers), Some("*"));

    for bad in ["*", "https://*.example.com", "  *  "] {
        assert!(
            matches!(
                state.clone().with_allowed_origins([bad]),
                Err(OriginError::Wildcard(_))
            ),
            "{bad}"
        );
    }
    for bad in [
        "app.example.com",
        "https://app.example.com/",
        "https://app.example.com/app",
        "https://user@app.example.com",
        "ftp://app.example.com",
        "https://",
        "",
    ] {
        assert!(
            matches!(
                state.clone().with_allowed_origins([bad]),
                Err(OriginError::Malformed(_))
            ),
            "{bad:?}"
        );
    }
    // Case does not matter in the list (browsers send lower case), a port is allowed, and several can be listed.
    let app = router(
        state
            .with_allowed_origins(["HTTPS://App.Example.com", "http://localhost:5173"])
            .expect("list"),
    );
    for origin in [APP_ORIGIN, "http://localhost:5173"] {
        let (_, headers, _) = send(&app, preflight("/v1/fetch_share", origin)).await;
        assert_eq!(allow_origin(&headers), Some(origin));
    }
}

#[tokio::test]
async fn the_limits_still_hold_behind_the_cross_origin_layer_and_refusals_stay_readable() {
    // Rate limit: the second request from one IP is cut off, and the page can read the 429 and its Retry-After.
    let (state, rpc) = server(&[]);
    let app = browser_app(state.with_limits(&limits(1, 0)));
    let mut seen = vec![];
    for _ in 0..2 {
        let request = axum::http::Request::post("/v1/fetch_key")
            .header("content-type", "application/json")
            .header("origin", APP_ORIGIN)
            .body(axum::body::Body::from("{}"))
            .expect("request");
        seen.push(send(&app, request).await);
    }
    assert_ne!(seen[0].0, StatusCode::TOO_MANY_REQUESTS);
    let (status, headers, _) = &seen[1];
    assert_eq!(*status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(allow_origin(headers), Some(APP_ORIGIN));
    assert!(rpc.blocks_seen.lock().expect("lock").is_empty());

    // Body cap: refused before any work, and still readable by the page.
    let (state, rpc) = server(&[]);
    let app = browser_app(state);
    let filler = "a".repeat(MAX_BODY_BYTES + 1);
    let request = axum::http::Request::post("/v1/fetch_share")
        .header("content-type", "application/json")
        .header("origin", APP_ORIGIN)
        .body(axum::body::Body::from(format!(r#"{{"x":"{filler}"}}"#)))
        .expect("request");
    let (status, headers, _) = send(&app, request).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(allow_origin(&headers), Some(APP_ORIGIN));
    assert!(rpc.blocks_seen.lock().expect("lock").is_empty());

    // Read cap: with one read in flight and a slow chain, a second request is "busy", and says so to the page.
    let buyer = Buyer::new(7);
    let cid = [3u8; CONTENT_ID_LENGTH];
    let (state, rpc) = server(&[(&buyer, cid)]);
    rpc.read_delay_ms
        .store(300, std::sync::atomic::Ordering::Relaxed);
    let app = browser_app(state.with_limits(&Limits {
        max_reads_in_flight: 1,
        ..limits(0, 0)
    }));
    let call = |app: Router| {
        let body = key_body(&buyer, &[cid]);
        async move {
            let request = axum::http::Request::post("/v1/fetch_key")
                .header("content-type", "application/json")
                .header("origin", APP_ORIGIN)
                .body(axum::body::Body::from(body))
                .expect("request");
            send(&app, request).await
        }
    };
    let (a, b) = tokio::join!(call(app.clone()), async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        call(app.clone()).await
    });
    let statuses = [a.0, b.0];
    assert!(
        statuses.contains(&StatusCode::SERVICE_UNAVAILABLE),
        "{statuses:?}"
    );
    for (_, headers, _) in [a, b] {
        assert_eq!(allow_origin(&headers), Some(APP_ORIGIN));
    }
}

#[tokio::test]
async fn a_page_can_read_the_wait_time_of_a_not_yet_confirmed_backer() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    let (state, rpc) = server(&[]);
    rpc.new_only
        .lock()
        .expect("lock")
        .insert((*buyer.address.as_bytes(), cid));
    let app = browser_app(state);
    let request = axum::http::Request::post("/v1/fetch_key")
        .header("content-type", "application/json")
        .header("origin", APP_ORIGIN)
        .body(axum::body::Body::from(key_body(&buyer, &[cid])))
        .expect("request");
    let (status, headers, text) = send(&app, request).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(json(&text)["state"], "confirming");
    assert_eq!(allow_origin(&headers), Some(APP_ORIGIN));
    assert_eq!(
        headers["retry-after"],
        CONFIRMING_RETRY_AFTER_SECS.to_string()
    );
    // A browser hides every header not listed here from the page's script.
    let exposed = headers["access-control-expose-headers"]
        .to_str()
        .expect("expose")
        .to_ascii_lowercase();
    assert!(exposed.contains("retry-after"), "{exposed}");
}

mod delay;
