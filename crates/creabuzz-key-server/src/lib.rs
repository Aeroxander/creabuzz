//! Creaton key server.
//!
//! A fork of the request path of Mysten Labs' Seal key server: it holds one
//! IBE master key and, for each post a buyer asks about, returns that post's
//! IBE user secret key encrypted to the buyer's ephemeral key. Instead of
//! simulating a Sui transaction, it checks two things:
//!
//! 1. The request is signed (`personal_sign`) by the buyer's EVM account.
//!    EOAs are checked with `ecrecover`; smart accounts with ERC-1271/6492,
//!    using `buzz-evm-auth`.
//! 2. `hasAccess(buyer, contentId)` on the access contract (`PlanAccess` in
//!    `contracts/seal`) is true for every content id, read with `eth_call` at
//!    the block the configured [`Confirm`] rule picks: a block tag (default
//!    `safe`) or the newest block that is a set number of seconds old
//!    ([`confirm`]). A content id is a plan id and a period
//!    ([`buzz_sealed::plan_content_id`]), so access is checked per period.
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
//! Browsers: a page may call this server only from an origin the operator listed
//! ([`AppState::with_allowed_origins`], `CREABUZZ_KS_ALLOWED_ORIGINS`). The list
//! is empty by default, so no page may. Listed origins get the cross-origin
//! headers on every answer, including refusals and rate limits (so the page can
//! read why), and their `OPTIONS` preflight is answered. No wildcard, and no
//! cookies or credentials are ever allowed: a request is authorised by its signature.
//!
//! Abuse limits ([`Limits`]): requests are rate limited per client IP before
//! any work and per buyer after the signature checks out, charging one token for
//! every content id (every chain read) a request names. Chain reads in flight at
//! once are capped for the whole process, and one request has a total deadline.
//! A malformed share header is refused before it costs a read. Positive `hasAccess`
//! answers can be cached ([`Limits::access_cache_entries`]), but only for access
//! that is never taken back; plan access is, so the default is off.

#![deny(unsafe_code)]

use std::future::Future;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::extract::{ConnectInfo, Extension, Request, State};
use axum::http::{
    header::{CONTENT_TYPE, RETRY_AFTER},
    HeaderValue, Method, StatusCode,
};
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
use buzz_sealed::{
    content_id, header_from_base64, paywall_namespace, MasterKey, ObjectID, CONTENT_ID_LENGTH,
    MAX_HEADER_B64_LEN,
};
use serde::Serialize;
use sha3::{Digest, Keccak256};
use tokio::sync::Semaphore;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tracing::{info, warn};

pub mod confirm;
mod limits;
pub use confirm::{parse_confirm, BlockSelector, Clock, Confirm, Confirmer};
pub use limits::{AccessCache, RateLimiter};
#[cfg(test)]
mod test_chain;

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
    /// How the block `hasAccess` is read at is chosen: a named tag (`safe` by default) or a delay in seconds.
    pub confirm: Confirm,
}

/// Abuse limits. Zero disables a limit.
#[derive(Clone, Debug)]
pub struct Limits {
    /// Key requests per minute from one client IP.
    pub ip_per_minute: u32,
    /// Key requests per minute for one buyer address (after the signature checks out).
    pub buyer_per_minute: u32,
    /// Positive `hasAccess` answers to remember. Off by default: backing a plan
    /// can end at any time (Shares are sold or taken out), so a remembered "yes"
    /// would keep releasing keys to someone who no longer backs the plan.
    pub access_cache_entries: usize,
    /// Take the client IP from the last `X-Forwarded-For` entry. Only set this
    /// behind a reverse proxy you run, or clients can pick their own IP.
    pub trust_forwarded_for: bool,
    /// Chain reads (`eth_call`) allowed in flight at once across all requests; a
    /// read past the cap is refused with "busy", not queued. 0 disables the cap.
    pub max_reads_in_flight: usize,
    /// Seconds one whole request may take, signature checks and reads together.
    /// 0 disables the deadline.
    pub request_deadline_secs: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            ip_per_minute: 120,
            buyer_per_minute: 60,
            access_cache_entries: 0,
            trust_forwarded_for: false,
            max_reads_in_flight: 32,
            request_deadline_secs: 30,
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
    confirmer: Arc<Confirmer>,
    verifier: RpcSignatureVerifier,
    info: Arc<ServiceInfo>,
    ip_limiter: Arc<RateLimiter>,
    buyer_limiter: Arc<RateLimiter>,
    access_cache: Arc<AccessCache>,
    trust_forwarded_for: bool,
    read_slots: Option<Arc<Semaphore>>,
    request_deadline: Option<Duration>,
    allowed_origins: Arc<Vec<HeaderValue>>,
}

/// An origin in the allow list that cannot be used.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum OriginError {
    /// `*` would let any page call this server.
    #[error("\"{0}\" is a wildcard. List each web address that may call this server, like https://app.example.com")]
    Wildcard(String),
    /// Not `http://host` or `https://host[:port]`, or it has a path, query or login.
    #[error("\"{0}\" is not a web address of the form https://app.example.com (scheme, host and optional port; no path, no trailing slash)")]
    Malformed(String),
}

/// Checks one allowed origin and returns it in the form browsers send
/// (`Origin: https://app.example.com`, lower case).
fn parse_origin(raw: &str) -> Result<HeaderValue, OriginError> {
    let origin = raw.trim().to_ascii_lowercase();
    if origin.contains('*') {
        return Err(OriginError::Wildcard(raw.trim().into()));
    }
    let host = origin
        .strip_prefix("https://")
        .or_else(|| origin.strip_prefix("http://"))
        .unwrap_or("");
    let plain = !host.is_empty()
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'));
    if !plain {
        return Err(OriginError::Malformed(raw.trim().into()));
    }
    HeaderValue::from_str(&origin).map_err(|_| OriginError::Malformed(raw.trim().into()))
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
        let confirmer = Arc::new(Confirmer::new(config.confirm.clone()));
        Self {
            config: Arc::new(config),
            master_key: Arc::new(master_key),
            rpc,
            confirmer,
            verifier,
            info: Arc::new(info),
            ip_limiter: Arc::new(RateLimiter::new(0, 0)),
            buyer_limiter: Arc::new(RateLimiter::new(0, 0)),
            access_cache: Arc::new(AccessCache::new(0)),
            trust_forwarded_for: false,
            read_slots: None,
            request_deadline: None,
            allowed_origins: Arc::new(Vec::new()),
        }
    }

    /// Lets pages served from these origins call this server from a browser
    /// (cross-origin headers and `OPTIONS` preflight answers). Each entry is an
    /// exact origin such as `https://app.example.com`; a wildcard or anything
    /// with a path is refused. Without this call no origin is allowed.
    pub fn with_allowed_origins<I, S>(mut self, origins: I) -> Result<Self, OriginError>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        self.allowed_origins = Arc::new(
            origins
                .into_iter()
                .map(|o| parse_origin(o.as_ref()))
                .collect::<Result<Vec<_>, _>>()?,
        );
        Ok(self)
    }

    /// Replaces the confirmer built from the config (tests give it a clock and a second node). Its rule should be
    /// the config's.
    pub fn with_confirmer(mut self, confirmer: Confirmer) -> Self {
        self.confirmer = Arc::new(confirmer);
        self
    }

    /// Start-up checks of the confirmation rule against the node, on the first paywall: an error must stop the
    /// server, warnings are for the log. See [`Confirmer::startup_check`].
    pub async fn check_confirmation(&self) -> Result<Vec<String>, String> {
        let probe = self
            .config
            .paywalls
            .first()
            .ok_or_else(|| "no paywall is configured".to_string())?;
        self.confirmer.startup_check(&*self.rpc, probe).await
    }

    /// Applies abuse limits. Without this call nothing is limited or cached.
    pub fn with_limits(mut self, limits: &Limits) -> Self {
        self.ip_limiter = Arc::new(RateLimiter::new(limits.ip_per_minute, MAX_TRACKED_KEYS));
        self.buyer_limiter = Arc::new(RateLimiter::new(limits.buyer_per_minute, MAX_TRACKED_KEYS));
        self.access_cache = Arc::new(AccessCache::new(limits.access_cache_entries));
        self.trust_forwarded_for = limits.trust_forwarded_for;
        self.read_slots = (limits.max_reads_in_flight > 0)
            .then(|| Arc::new(Semaphore::new(limits.max_reads_in_flight)));
        self.request_deadline = (limits.request_deadline_secs > 0)
            .then(|| Duration::from_secs(limits.request_deadline_secs));
        self
    }
}

/// The cross-origin layer: only the listed origins, only the two methods and the one
/// request header this API uses, and never credentials. `Retry-After` is exposed so a
/// page can tell a person when to try again.
fn cors_layer(origins: &[HeaderValue]) -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins.iter().cloned()))
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([CONTENT_TYPE])
        .expose_headers([RETRY_AFTER])
        .max_age(Duration::from_secs(600))
}

/// Builds the HTTP router.
pub fn router(state: AppState) -> Router {
    let cors = cors_layer(&state.allowed_origins);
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
        // Outermost: a preflight is answered before any limit, and the 413, 429 and 503
        // refusals carry the headers too, so a page can read them instead of seeing a network error.
        .layer(cors)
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
    /// The paywall says the buyer does not back these posts (the hex content ids).
    #[error("You do not back this plan for this period.")]
    NoAccess(Vec<String>),
    /// The newest block says the buyer backs these posts, but the block this server
    /// reads (the configured rule's) has not caught up yet: a new backer, a new purchase, or a period that
    /// just began. The number is the seconds the client is told to wait.
    #[error("{}", confirming_words(*.1))]
    Confirming(Vec<String>, u64),
    /// The chain RPC failed; the request may be retried. The text is for the log only:
    /// it can name the operator's node, so the client is given a fixed sentence.
    #[error("The server could not check your backing right now; try again shortly.")]
    Upstream(String),
    /// Too many chain reads in flight, or the request took too long; retry later.
    #[error("This key server is busy; try again shortly.")]
    Busy,
    /// Too many requests from this IP or for this buyer; retry later.
    #[error("rate limited: {0}")]
    RateLimited(&'static str),
}

/// Seconds a client is told to wait when its backing is not confirmed yet, when the rule is a block tag.
pub const CONFIRMING_RETRY_AFTER_SECS: u64 = 120;

/// The sentence for "not confirmed yet": the tag rule's own words for its fixed wait, otherwise the wait itself.
fn confirming_words(retry_after_secs: u64) -> String {
    if retry_after_secs == CONFIRMING_RETRY_AFTER_SECS {
        "Your backing is not confirmed yet; try again in a few minutes.".to_string()
    } else {
        format!("Your backing is not confirmed yet; try again in about {retry_after_secs} seconds.")
    }
}

impl KeyServerError {
    /// The text for the server log: like the message, but with the detail the client is not given.
    fn log_text(&self) -> String {
        match self {
            Self::Upstream(detail) => format!("upstream: {detail}"),
            other => other.to_string(),
        }
    }
}

#[derive(Serialize)]
struct ErrorBody {
    error: String,
    /// `no_access` or `confirming` for a refusal of the buyer; absent for other errors.
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    retry_after_secs: Option<u64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    content_ids: Vec<String>,
}

impl IntoResponse for KeyServerError {
    fn into_response(self) -> Response {
        let (status, state, retry_after_secs, content_ids) = match &self {
            Self::BadRequest(_) => (StatusCode::BAD_REQUEST, None, None, vec![]),
            Self::Unauthorized(_) => (StatusCode::UNAUTHORIZED, None, None, vec![]),
            Self::NoAccess(ids) => (StatusCode::FORBIDDEN, Some("no_access"), None, ids.clone()),
            Self::Confirming(ids, secs) => (
                StatusCode::FORBIDDEN,
                Some("confirming"),
                Some(*secs),
                ids.clone(),
            ),
            Self::Upstream(_) => (StatusCode::BAD_GATEWAY, None, None, vec![]),
            Self::Busy => (StatusCode::SERVICE_UNAVAILABLE, None, None, vec![]),
            Self::RateLimited(_) => (StatusCode::TOO_MANY_REQUESTS, None, None, vec![]),
        };
        let body = ErrorBody {
            error: self.to_string(),
            state,
            retry_after_secs,
            content_ids,
        };
        let mut response = (status, Json(body)).into_response();
        if let Some(secs) = retry_after_secs {
            if let Ok(value) = HeaderValue::from_str(&secs.to_string()) {
                response.headers_mut().insert(RETRY_AFTER, value);
            }
        }
        response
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

/// The client IP the middleware worked out, handed on so a request is charged for each content id it names.
#[derive(Clone, Debug)]
struct ClientIp(Option<String>);

async fn limit_by_ip(State(state): State<AppState>, mut req: Request, next: Next) -> Response {
    let ip = client_ip(&state, &req);
    if let Some(ip) = &ip {
        // One token for the request itself; `authorize` charges the rest once it knows how many reads it makes.
        if !state.ip_limiter.allow(ip) {
            warn!(%ip, "key request rate limited by IP");
            return KeyServerError::RateLimited("too many requests from this address")
                .into_response();
        }
    }
    req.extensions_mut().insert(ClientIp(ip));
    next.run(req).await
}

/// Runs `work` within the request deadline, if there is one.
async fn within_deadline<T>(
    state: &AppState,
    work: impl Future<Output = Result<T, KeyServerError>>,
) -> Result<T, KeyServerError> {
    match state.request_deadline {
        Some(limit) => tokio::time::timeout(limit, work)
            .await
            .unwrap_or(Err(KeyServerError::Busy)),
        None => work.await,
    }
}

async fn handle_service(State(state): State<AppState>) -> Json<ServiceInfo> {
    Json((*state.info).clone())
}

async fn handle_fetch_key(
    State(state): State<AppState>,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    Json(req): Json<FetchKeyRequest>,
) -> Result<Json<FetchKeyResponse>, KeyServerError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let result = within_deadline(&state, fetch_key(&state, &req, now, ip.as_deref())).await;
    match &result {
        Ok(_) => info!(buyer = %req.buyer, ids = req.content_ids.len(), "keys served"),
        Err(e) => warn!(buyer = %req.buyer, error = %e.log_text(), "key request refused"),
    }
    result.map(Json)
}

async fn handle_fetch_share(
    State(state): State<AppState>,
    Extension(ClientIp(ip)): Extension<ClientIp>,
    Json(req): Json<ShareRequest>,
) -> Result<Json<ShareResponse>, KeyServerError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let result = within_deadline(&state, fetch_share(&state, &req, now, ip.as_deref())).await;
    match &result {
        Ok(_) => info!(buyer = %req.buyer, "share served"),
        Err(e) => warn!(buyer = %req.buyer, error = %e.log_text(), "share request refused"),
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
    /// The client IP, charged for every read beyond the first.
    ip: Option<&'a str>,
}

/// Content ids a request names, as a token cost.
fn token_cost(count: usize) -> u32 {
    u32::try_from(count).unwrap_or(u32::MAX)
}

/// One `hasAccess` read at `block`, within the process-wide cap on reads in flight. `None` means the contract
/// answered with no data at all: there was no contract code at that block (the contract is younger than the block
/// read), which is not a refusal and not a failure of the node.
async fn read_access(
    state: &AppState,
    paywall: &EvmAddress,
    buyer: &EvmAddress,
    content_id: &[u8; CONTENT_ID_LENGTH],
    block: &str,
) -> Result<Option<bool>, KeyServerError> {
    let _slot = match &state.read_slots {
        Some(slots) => Some(slots.try_acquire().map_err(|_| KeyServerError::Busy)?),
        None => None,
    };
    let calldata = has_access_calldata(buyer, content_id);
    let ret = state
        .rpc
        .eth_call_at(paywall, &calldata, block)
        .await
        .map_err(|e| KeyServerError::Upstream(e.to_string()))?;
    if ret.is_empty() {
        return Ok(None);
    }
    decode_bool(&ret).map(Some)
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
    // Every content id is a chain read, so every one is a token; the middleware took the first for the IP.
    if let Some(ip) = check.ip {
        let extra = token_cost(check.content_ids.len().saturating_sub(1));
        if !state.ip_limiter.allow_n(ip, extra) {
            warn!(%ip, "key request rate limited by IP");
            return Err(KeyServerError::RateLimited(
                "too many requests from this address",
            ));
        }
    }
    let signed = state
        .verifier
        .verify_personal_sign(&buyer, check.message.as_bytes(), check.signature)
        .await
        .map_err(|e| match e {
            // A failed node call can name the node: log it, tell the client nothing of it.
            buzz_evm_auth::EvmAuthError::Rpc(_) => KeyServerError::Upstream(e.to_string()),
            other => KeyServerError::Unauthorized(format!("signature: {other}")),
        })?;
    if !signed {
        return Err(KeyServerError::Unauthorized(
            "signature does not match buyer".into(),
        ));
    }

    if !state
        .buyer_limiter
        .allow_n(&buyer.to_hex(), token_cost(check.content_ids.len()))
    {
        return Err(KeyServerError::RateLimited(
            "too many requests for this buyer",
        ));
    }

    // One choice of block for the whole request, so every content id is read at the same block.
    let selector = state.confirmer.selector(&*state.rpc).await?;
    let block = selector.as_str();
    let mut denied = Vec::new();
    // At most one extra read at `latest` per request, to tell "not yet confirmed" from "does not back".
    let mut latest_asked = selector == BlockSelector::Tag("latest".into());
    let mut confirming = false;
    // The read block held no contract code (it is older than the contract) for some content id.
    let mut empty_at_block = false;
    for cid in check.content_ids {
        if state
            .access_cache
            .contains(paywall.as_bytes(), buyer.as_bytes(), cid)
        {
            continue;
        }
        let at_block = match read_access(state, &paywall, &buyer, cid, block).await? {
            Some(yes) => yes,
            // The read block can be older than the contract itself (deployed a moment ago, or within the
            // `safe` lag): nobody has access there yet. The newest block says whether that is "confirming" or
            // "no access", and a contract missing there too is a wrong address, which fails loudly below.
            None => {
                empty_at_block = true;
                false
            }
        };
        if at_block {
            state
                .access_cache
                .insert(paywall.as_bytes(), buyer.as_bytes(), cid);
            continue;
        }
        if !latest_asked {
            latest_asked = true;
            match read_access(state, &paywall, &buyer, cid, "latest").await {
                Ok(Some(yes)) => confirming = yes,
                // The contract has no code at the newest block either: the paywall address is wrong.
                Ok(None) if empty_at_block => {
                    return Err(KeyServerError::Upstream(
                        "hasAccess returned no data".into(),
                    ))
                }
                Ok(None) => warn!("could not check the newest block: no data"),
                // Only a hint: the answer at the configured block stands, and it is a refusal.
                Err(e) => warn!(error = %e.log_text(), "could not check the newest block"),
            }
        }
        denied.push(hex::encode(cid));
    }
    if !denied.is_empty() {
        return Err(if confirming {
            KeyServerError::Confirming(denied, state.confirmer.retry_after_secs())
        } else {
            KeyServerError::NoAccess(denied)
        });
    }
    Ok(Authorized { paywall })
}

/// Checks and answers one key request. `now` is unix seconds; `ip` is the client's address, when known.
pub async fn fetch_key(
    state: &AppState,
    req: &FetchKeyRequest,
    now: u64,
    ip: Option<&str>,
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
            ip,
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
/// key, encrypted to the buyer's reply key. `now` is unix seconds; `ip` is the client's address, when known.
pub async fn fetch_share(
    state: &AppState,
    req: &ShareRequest,
    now: u64,
    ip: Option<&str>,
) -> Result<ShareResponse, KeyServerError> {
    let content_id = req
        .parsed_content_id()
        .map_err(|e| KeyServerError::BadRequest(e.to_string()))?;
    check_share_header(state, req, &content_id)?;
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
            ip,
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

/// Refuses a share request whose header is too large, unreadable, for another paywall or content id, or does not
/// name this server, before any chain read is spent on it.
fn check_share_header(
    state: &AppState,
    req: &ShareRequest,
    content: &[u8; CONTENT_ID_LENGTH],
) -> Result<(), KeyServerError> {
    if req.header.len() > MAX_HEADER_B64_LEN {
        return Err(KeyServerError::BadRequest("header too large".into()));
    }
    let paywall = EvmAddress::parse(&req.paywall)
        .map_err(|_| KeyServerError::BadRequest("paywall address".into()))?;
    let header = header_from_base64(&req.header)
        .map_err(|_| KeyServerError::BadRequest("header is not readable".into()))?;
    let namespace = paywall_namespace(state.config.chain_id, paywall.as_bytes());
    let ours = header
        .services
        .iter()
        .any(|(id, _)| *id == state.config.service_id);
    if header.package_id != namespace || content_id(&header).ok().as_ref() != Some(content) || !ours
    {
        return Err(KeyServerError::BadRequest(
            "header is not for this plan, period or server".into(),
        ));
    }
    Ok(())
}

/// ABI-encodes `hasAccess(address,bytes)`: selector, the address, the offset of
/// the bytes (0x40), their length, then the content id padded to a whole word.
pub fn has_access_calldata(user: &EvmAddress, content_id: &[u8; CONTENT_ID_LENGTH]) -> Vec<u8> {
    let selector = &Keccak256::digest(b"hasAccess(address,bytes)")[..4];
    let padded = CONTENT_ID_LENGTH.div_ceil(32) * 32;
    let mut data = Vec::with_capacity(4 + 96 + padded);
    data.extend_from_slice(selector);
    data.extend_from_slice(&[0u8; 12]);
    data.extend_from_slice(user.as_bytes());
    data.extend_from_slice(&word(0x40));
    data.extend_from_slice(&word(CONTENT_ID_LENGTH as u64));
    data.extend_from_slice(content_id);
    data.resize(4 + 96 + padded, 0);
    data
}

fn word(n: u64) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[24..].copy_from_slice(&n.to_be_bytes());
    w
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
