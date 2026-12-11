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
//! - `GET /health` — liveness.

#![deny(unsafe_code)]

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use buzz_evm_auth::{EvmAddress, JsonRpc, RpcSignatureVerifier};
use buzz_sealed::protocol::{
    answer_request, service_info, FetchKeyRequest, FetchKeyResponse, ServiceInfo,
    REQUEST_MAX_SKEW_SECS,
};
use buzz_sealed::{paywall_namespace, MasterKey, ObjectID, CONTENT_ID_LENGTH};
use serde::Serialize;
use sha3::{Digest, Keccak256};
use tracing::{info, warn};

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

/// Shared state behind the router.
#[derive(Clone)]
pub struct AppState {
    config: Arc<Config>,
    master_key: Arc<MasterKey>,
    rpc: Arc<dyn JsonRpc>,
    verifier: RpcSignatureVerifier,
    info: Arc<ServiceInfo>,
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
        }
    }
}

/// Builds the HTTP router.
pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/v1/service", get(handle_service))
        .route("/v1/fetch_key", post(handle_fetch_key))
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
        };
        let body = ErrorBody {
            error: self.to_string(),
            content_ids,
        };
        (status, Json(body)).into_response()
    }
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

/// Checks and answers one request. `now` is unix seconds.
pub async fn fetch_key(
    state: &AppState,
    req: &FetchKeyRequest,
    now: u64,
) -> Result<FetchKeyResponse, KeyServerError> {
    let config = &state.config;

    if req.chain_id != config.chain_id {
        return Err(KeyServerError::BadRequest(format!(
            "chain {} not served",
            req.chain_id
        )));
    }
    let paywall = EvmAddress::parse(&req.paywall)
        .map_err(|_| KeyServerError::BadRequest("paywall address".into()))?;
    if !config.paywalls.contains(&paywall) {
        return Err(KeyServerError::BadRequest("paywall not served".into()));
    }
    let buyer = EvmAddress::parse(&req.buyer)
        .map_err(|_| KeyServerError::BadRequest("buyer address".into()))?;
    let content_ids = req
        .parsed_content_ids()
        .map_err(|e| KeyServerError::BadRequest(e.to_string()))?;

    if now.abs_diff(req.issued_at) > REQUEST_MAX_SKEW_SECS {
        return Err(KeyServerError::Unauthorized(
            "issued_at outside allowed window".into(),
        ));
    }
    let message = req.signing_message();
    let signed = state
        .verifier
        .verify_personal_sign(&buyer, message.as_bytes(), &req.signature)
        .await
        .map_err(|e| KeyServerError::Unauthorized(format!("signature: {e}")))?;
    if !signed {
        return Err(KeyServerError::Unauthorized(
            "signature does not match buyer".into(),
        ));
    }

    let mut denied = Vec::new();
    for cid in &content_ids {
        let calldata = has_access_calldata(&buyer, cid);
        let ret = state
            .rpc
            .eth_call_at(&paywall, &calldata, &config.block_tag)
            .await
            .map_err(|e| KeyServerError::Upstream(e.to_string()))?;
        if !decode_bool(&ret)? {
            denied.push(hex::encode(cid));
        }
    }
    if !denied.is_empty() {
        return Err(KeyServerError::NoAccess(denied));
    }

    let namespace = paywall_namespace(config.chain_id, paywall.as_bytes());
    answer_request(
        &state.master_key,
        config.service_id,
        &namespace,
        &content_ids,
        &req.enc_key,
    )
    .map_err(|e| KeyServerError::BadRequest(e.to_string()))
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
