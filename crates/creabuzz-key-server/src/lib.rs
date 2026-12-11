//! Creabuzz key server.
//!
//! A fork of the request path of Mysten Labs' Seal key server: it holds one
//! IBE master key and, for each post a buyer asks about, returns that post's
//! IBE user secret key encrypted to the buyer's ephemeral key. Instead of
//! simulating a Sui transaction, it checks two things:
//!
//! 1. The request is signed (`personal_sign`) by the buyer's EVM account.
//!    EOAs are checked with `ecrecover`; smart accounts with ERC-1271/6492,
//!    using `buzz-evm-auth`.
//! 2. `CreabuzzPaywall.hasAccess(buyer, contentId)` is true for every post,
//!    read with `eth_call` at a configured block tag (default `safe`).
//!
//! Endpoints:
//!
//! - `GET /v1/service` — [`ServiceInfo`]: id, master public key, proof of possession.
//! - `POST /v1/fetch_key` — [`FetchKeyRequest`] → [`FetchKeyResponse`].
//! - `POST /v1/fetch_share` — [`ShareRequest`] → [`ShareResponse`]: the server
//!   opens its own share of one post's key, for clients without a pairing
//!   library (see `buzz_sealed::share`).
//! - `GET /health` — liveness.
//!
//! Abuse limits ([`Limits`]): requests are rate limited per client IP before
//! any work and per buyer after the signature checks out, and positive
//! `hasAccess` answers are cached (purchases are never revoked).

#![deny(unsafe_code)]

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::{ConnectInfo, Request, State};
use axum::http::StatusCode;
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use buzz_evm_auth::{EvmAddress, JsonRpc, RpcSignatureVerifier};
use buzz_sealed::protocol::{
    answer_request, service_info, FetchKeyRequest, FetchKeyResponse, ServiceInfo,
    REQUEST_MAX_SKEW_SECS,
};
use buzz_sealed::share::{open_share, ShareRequest, ShareResponse};
use buzz_sealed::{paywall_namespace, MasterKey, ObjectID, CONTENT_ID_LENGTH};
use serde::Serialize;
use sha3::{Digest, Keccak256};
use tracing::{info, warn};

mod limits;
pub use limits::{AccessCache, RateLimiter};

/// Largest request body accepted, in bytes.
pub const MAX_BODY_BYTES: usize = 64 * 1024;

/// Static configuration of one key server.
#[derive(Clone)]
pub struct Config {
    /// This operator's registry id.
    pub service_id: ObjectID,
    /// EIP-155 chain id the paywalls live on.
    pub chain_id: u64,
    /// Paywall contracts this server serves keys for.
    pub paywalls: Vec<EvmAddress>,
    /// Block tag for `hasAccess` reads: `safe`, `finalized` or `latest`.
    pub block_tag: String,
}

/// Abuse limits. Zero disables a limit.
#[derive(Clone, Debug)]
pub struct Limits {
    /// Key requests per minute from one client IP.
    pub ip_per_minute: u32,
    /// Key requests per minute for one buyer address (after the signature checks out).
    pub buyer_per_minute: u32,
    /// Positive `hasAccess` answers to remember.
    pub access_cache_entries: usize,
    /// Take the client IP from the last `X-Forwarded-For` entry. Only set this
    /// behind a reverse proxy you run, or clients can pick their own IP.
    pub trust_forwarded_for: bool,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            ip_per_minute: 120,
            buyer_per_minute: 60,
            access_cache_entries: 100_000,
            trust_forwarded_for: false,
        }
    }
}

/// Distinct IPs or buyers tracked at once by each rate limiter.
const MAX_TRACKED_KEYS: usize = 100_000;

/// Shared state behind the router.
#[derive(Clone)]
pub struct AppState {
    config: Arc<Config>,
    master_key: Arc<MasterKey>,
    rpc: Arc<dyn JsonRpc>,
    verifier: RpcSignatureVerifier,
    info: Arc<ServiceInfo>,
    ip_limiter: Arc<RateLimiter>,
    buyer_limiter: Arc<RateLimiter>,
    access_cache: Arc<AccessCache>,
    trust_forwarded_for: bool,
}

impl AppState {
    /// Builds state from config, the operator's master key, and an RPC
    /// transport used for both `hasAccess` and smart-account signatures.
    pub fn new(
        config: Config,
        master_key: MasterKey,
        rpc: Arc<dyn JsonRpc>,
        verifier: RpcSignatureVerifier,
    ) -> Self {
        let info = service_info(&master_key, config.service_id);
        Self {
            config: Arc::new(config),
            master_key: Arc::new(master_key),
            rpc,
            verifier,
            info: Arc::new(info),
            ip_limiter: Arc::new(RateLimiter::new(0, 0)),
            buyer_limiter: Arc::new(RateLimiter::new(0, 0)),
            access_cache: Arc::new(AccessCache::new(0)),
            trust_forwarded_for: false,
        }
    }

    /// Applies abuse limits. Without this call nothing is limited or cached.
    pub fn with_limits(mut self, limits: &Limits) -> Self {
        self.ip_limiter = Arc::new(RateLimiter::new(limits.ip_per_minute, MAX_TRACKED_KEYS));
        self.buyer_limiter = Arc::new(RateLimiter::new(limits.buyer_per_minute, MAX_TRACKED_KEYS));
        self.access_cache = Arc::new(AccessCache::new(limits.access_cache_entries));
        self.trust_forwarded_for = limits.trust_forwarded_for;
        self
    }
}

/// Builds the HTTP router.
pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/v1/service", get(handle_service))
        .route(
            "/v1/fetch_key",
            post(handle_fetch_key)
                .layer(middleware::from_fn_with_state(state.clone(), limit_by_ip)),
        )
        .route(
            "/v1/fetch_share",
            post(handle_fetch_share)
                .layer(middleware::from_fn_with_state(state.clone(), limit_by_ip)),
        )
        .layer(axum::extract::DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(state)
}

/// Why a key request was refused.
#[derive(Debug, thiserror::Error)]
pub enum KeyServerError {
    /// Malformed field or unsupported chain/paywall.
    #[error("bad request: {0}")]
    BadRequest(String),
    /// Signature missing, invalid, or `issued_at` outside the allowed window.
    #[error("unauthorized: {0}")]
    Unauthorized(String),
    /// The paywall says the buyer has not paid for these posts.
    #[error("no access to {0:?}")]
    NoAccess(Vec<String>),
    /// The chain RPC failed; the request may be retried.
    #[error("upstream: {0}")]
    Upstream(String),
    /// Too many requests from this IP or for this buyer; retry later.
    #[error("rate limited: {0}")]
    RateLimited(&'static str),
}

#[derive(Serialize)]
struct ErrorBody {
    error: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    content_ids: Vec<String>,
}

impl IntoResponse for KeyServerError {
    fn into_response(self) -> Response {
        let (status, content_ids) = match &self {
            Self::BadRequest(_) => (StatusCode::BAD_REQUEST, vec![]),
            Self::Unauthorized(_) => (StatusCode::UNAUTHORIZED, vec![]),
            Self::NoAccess(ids) => (StatusCode::FORBIDDEN, ids.clone()),
            Self::Upstream(_) => (StatusCode::BAD_GATEWAY, vec![]),
            Self::RateLimited(_) => (StatusCode::TOO_MANY_REQUESTS, vec![]),
        };
        let body = ErrorBody {
            error: self.to_string(),
            content_ids,
        };
        (status, Json(body)).into_response()
    }
}

/// The client IP: the socket peer, or the last `X-Forwarded-For` entry when
/// the operator trusts its proxy. `None` when neither is known (tests).
fn client_ip(state: &AppState, req: &Request) -> Option<String> {
    if state.trust_forwarded_for {
        let forwarded = req
            .headers()
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.rsplit(',').next())
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        if forwarded.is_some() {
            return forwarded;
        }
    }
    req.extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ConnectInfo(addr)| addr.ip().to_string())
}

async fn limit_by_ip(State(state): State<AppState>, req: Request, next: Next) -> Response {
    if let Some(ip) = client_ip(&state, &req) {
        if !state.ip_limiter.allow(&ip) {
            warn!(%ip, "key request rate limited by IP");
            return KeyServerError::RateLimited("too many requests from this address")
                .into_response();
        }
    }
    next.run(req).await
}

async fn handle_service(State(state): State<AppState>) -> Json<ServiceInfo> {
    Json((*state.info).clone())
}

async fn handle_fetch_key(
    State(state): State<AppState>,
    Json(req): Json<FetchKeyRequest>,
) -> Result<Json<FetchKeyResponse>, KeyServerError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let result = fetch_key(&state, &req, now).await;
    match &result {
        Ok(_) => info!(buyer = %req.buyer, ids = req.content_ids.len(), "keys served"),
        Err(e) => warn!(buyer = %req.buyer, error = %e, "key request refused"),
    }
    result.map(Json)
}

async fn handle_fetch_share(
    State(state): State<AppState>,
    Json(req): Json<ShareRequest>,
) -> Result<Json<ShareResponse>, KeyServerError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let result = fetch_share(&state, &req, now).await;
    match &result {
        Ok(_) => info!(buyer = %req.buyer, "share served"),
        Err(e) => warn!(buyer = %req.buyer, error = %e, "share request refused"),
    }
    result.map(Json)
}

/// A request that passed every check: right chain and paywall, fresh, signed
/// by the buyer, within the buyer's rate limit, and paid for.
struct Authorized {
    paywall: EvmAddress,
}

struct AccessCheck<'a> {
    chain_id: u64,
    paywall: &'a str,
    buyer: &'a str,
    content_ids: &'a [[u8; CONTENT_ID_LENGTH]],
    issued_at: u64,
    message: String,
    signature: &'a str,
}

async fn authorize(
    state: &AppState,
    check: AccessCheck<'_>,
    now: u64,
) -> Result<Authorized, KeyServerError> {
    let config = &state.config;
    if check.chain_id != config.chain_id {
        return Err(KeyServerError::BadRequest(format!(
            "chain {} not served",
            check.chain_id
        )));
    }
    let paywall = EvmAddress::parse(check.paywall)
        .map_err(|_| KeyServerError::BadRequest("paywall address".into()))?;
    if !config.paywalls.contains(&paywall) {
        return Err(KeyServerError::BadRequest("paywall not served".into()));
    }
    let buyer = EvmAddress::parse(check.buyer)
        .map_err(|_| KeyServerError::BadRequest("buyer address".into()))?;

    if now.abs_diff(check.issued_at) > REQUEST_MAX_SKEW_SECS {
        return Err(KeyServerError::Unauthorized(
            "issued_at outside allowed window".into(),
        ));
    }
    let signed = state
        .verifier
        .verify_personal_sign(&buyer, check.message.as_bytes(), check.signature)
        .await
        .map_err(|e| KeyServerError::Unauthorized(format!("signature: {e}")))?;
    if !signed {
        return Err(KeyServerError::Unauthorized(
            "signature does not match buyer".into(),
        ));
    }

    if !state.buyer_limiter.allow(&buyer.to_hex()) {
        return Err(KeyServerError::RateLimited(
            "too many requests for this buyer",
        ));
    }

    let mut denied = Vec::new();
    for cid in check.content_ids {
        if state
            .access_cache
            .contains(paywall.as_bytes(), buyer.as_bytes(), cid)
        {
            continue;
        }
        let calldata = has_access_calldata(&buyer, cid);
        let ret = state
            .rpc
            .eth_call_at(&paywall, &calldata, &config.block_tag)
            .await
            .map_err(|e| KeyServerError::Upstream(e.to_string()))?;
        if decode_bool(&ret)? {
            state
                .access_cache
                .insert(paywall.as_bytes(), buyer.as_bytes(), cid);
        } else {
            denied.push(hex::encode(cid));
        }
    }
    if !denied.is_empty() {
        return Err(KeyServerError::NoAccess(denied));
    }
    Ok(Authorized { paywall })
}

/// Checks and answers one key request. `now` is unix seconds.
pub async fn fetch_key(
    state: &AppState,
    req: &FetchKeyRequest,
    now: u64,
) -> Result<FetchKeyResponse, KeyServerError> {
    let content_ids = req
        .parsed_content_ids()
        .map_err(|e| KeyServerError::BadRequest(e.to_string()))?;
    let ok = authorize(
        state,
        AccessCheck {
            chain_id: req.chain_id,
            paywall: &req.paywall,
            buyer: &req.buyer,
            content_ids: &content_ids,
            issued_at: req.issued_at,
            message: req.signing_message(),
            signature: &req.signature,
        },
        now,
    )
    .await?;
    let namespace = paywall_namespace(state.config.chain_id, ok.paywall.as_bytes());
    answer_request(
        &state.master_key,
        state.config.service_id,
        &namespace,
        &content_ids,
        &req.enc_key,
    )
    .map_err(|e| KeyServerError::BadRequest(e.to_string()))
}

/// Checks one share request and returns this server's share of the post's
/// key, encrypted to the buyer's reply key. `now` is unix seconds.
pub async fn fetch_share(
    state: &AppState,
    req: &ShareRequest,
    now: u64,
) -> Result<ShareResponse, KeyServerError> {
    let content_id = req
        .parsed_content_id()
        .map_err(|e| KeyServerError::BadRequest(e.to_string()))?;
    if req.header.len() > buzz_sealed::MAX_HEADER_B64_LEN {
        return Err(KeyServerError::BadRequest("header too large".into()));
    }
    let reply_key = nostr::PublicKey::from_hex(&req.reply_key)
        .map_err(|_| KeyServerError::BadRequest("reply_key".into()))?;
    let ok = authorize(
        state,
        AccessCheck {
            chain_id: req.chain_id,
            paywall: &req.paywall,
            buyer: &req.buyer,
            content_ids: std::slice::from_ref(&content_id),
            issued_at: req.issued_at,
            message: req.signing_message(),
            signature: &req.signature,
        },
        now,
    )
    .await?;
    let namespace = paywall_namespace(state.config.chain_id, ok.paywall.as_bytes());
    let (index, share) = open_share(
        &state.master_key,
        state.config.service_id,
        &namespace,
        &content_id,
        &req.header,
    )
    .map_err(|e| KeyServerError::BadRequest(e.to_string()))?;
    let ephemeral = nostr::Keys::generate();
    let encrypted = nostr::nips::nip44::encrypt(
        ephemeral.secret_key(),
        &reply_key,
        hex::encode(share),
        nostr::nips::nip44::Version::V2,
    )
    .map_err(|e| KeyServerError::BadRequest(format!("encrypt share: {e}")))?;
    Ok(ShareResponse {
        service_id: state.config.service_id,
        index,
        ephemeral_key: ephemeral.public_key().to_hex(),
        share: encrypted,
    })
}

/// ABI-encodes `hasAccess(address,bytes32)`.
pub fn has_access_calldata(user: &EvmAddress, content_id: &[u8; CONTENT_ID_LENGTH]) -> Vec<u8> {
    let selector = &Keccak256::digest(b"hasAccess(address,bytes32)")[..4];
    let mut data = Vec::with_capacity(4 + 64);
    data.extend_from_slice(selector);
    data.extend_from_slice(&[0u8; 12]);
    data.extend_from_slice(user.as_bytes());
    data.extend_from_slice(content_id);
    data
}

fn decode_bool(ret: &[u8]) -> Result<bool, KeyServerError> {
    let word: &[u8; 32] = ret
        .get(..32)
        .and_then(|w| w.try_into().ok())
        .ok_or_else(|| KeyServerError::Upstream("hasAccess returned no data".into()))?;
    match (word[..31].iter().all(|b| *b == 0), word[31]) {
        (true, 0) => Ok(false),
        (true, 1) => Ok(true),
        _ => Err(KeyServerError::Upstream(
            "hasAccess returned a non-bool".into(),
        )),
    }
}

#[cfg(test)]
mod tests;
