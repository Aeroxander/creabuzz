//! Live video: the real server for step 2 of docs/next-version/LIVE-VIDEO.md (decisions in section 3.15).
//!
//! A creator's page cuts the picture into pieces of about a second, each a file named by the hash of its bytes, and signs a
//! small *head* a second that names the newest pieces. This route holds the newest pieces in memory, checks what the
//! creator sends, hands pieces to members and carries the heads to viewers. **Off unless `BUZZ_LIVE_ENABLED`**: without it
//! none of these paths exists.
//!
//! Two kinds of caller, two prefixes:
//!
//! | Route | Who | Caps |
//! |---|---|---|
//! | `POST /api/live` | the account (NIP-98, member, may go live) starts or renews | body 4 KiB; one live per account; pod cap; length cap; declared rate cap |
//! | `GET /api/live/{session}` | a member: the newest head, the state, the key and permission | shared admission limit; `ETag` and 304 |
//! | `GET /api/live/{session}/piece/{hash}` | a member | per-account bucket; reads in flight per live |
//! | `POST /api/live/{session}/end` | the creator, or a moderator (`ModerationAction::EndLive`) | body 256 bytes; idempotent |
//! | `PUT /api/live-up/{session}/piece/{hash}` | the live's own key (NIP-98) | body 4 MiB; 4 in flight; bytes a second 1.5 times the declared rate |
//! | `POST /api/live-up/{session}/head` | the live's own key (NIP-98) | body 16 KiB; chain, delegation and held bytes checked |
//!
//! **Why the session key never goes through membership:** it is a throwaway key made in the creator's page; its authority is
//! the delegation the account signed (`delegation`), checked against the registry. A session route checks, in this order and
//! before it reads any body: the community from the Host header, the request's NIP-98 signature for that host, that this
//! community has this live, that the signer is the live's key, that the request's time is inside the permission window, the
//! replay guard, and only then the bounded body.
//!
//! **Heads reach viewers** through the relay's existing publish path (`EventTopic::Global`, then local fan-out): viewers
//! subscribe over their socket (`kinds [24401, 24400]`, `#d` the live). Heads are never stored. A "live ended" note (kind
//! 24400) is signed by the relay's own key when a moderator, a restriction or a limit ends a live; a failed publish leaves a
//! pending note the sweeper retries a bounded number of times.
//!
//! State is in this process's memory only (see `registry`): a restart or a second pod loses the lives it holds.

// `Response` is the natural error type of an axum handler (as in `git/transport.rs`); these helpers only build one.
#![allow(clippy::result_large_err)]

pub mod config;
pub mod delegation;
pub mod fragment;
pub mod head;
pub mod refusal;
pub mod registry;

#[cfg(test)]
mod handler_tests;
#[cfg(test)]
mod registry_tests;

use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::{
    body::{Body, Bytes},
    extract::{Path, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post, put},
    Json, Router,
};
use base64::Engine as _;
use buzz_core::{StoredEvent, TenantContext};
use buzz_pubsub::EventTopic;
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use tower_http::limit::RequestBodyLimitLayer;

use self::config::Creators;
use self::refusal::Refusal;
use self::registry::{EndedBy, Note, Registry};
use super::{bridge, relay_members};
use crate::handlers::ingest::IngestError;
use crate::handlers::moderation_authz::{
    authorize_moderation_action, ModerationAction, ModerationTarget,
};
use crate::state::AppState;

/// The largest body any live route reads (a piece).
pub const MAX_BODY: usize = head::MAX_PART_BYTES as usize;
/// The body of a start request.
const START_BODY_MAX: usize = 4 * 1024;
/// The body of an end request.
const END_BODY_MAX: usize = 256;
/// How long a body may take to arrive, so a slow sender cannot hold a slot for ever.
const BODY_DEADLINE: Duration = Duration::from_secs(20);

fn now_ms() -> u64 {
    u64::try_from(chrono::Utc::now().timestamp_millis()).unwrap_or(0)
}

fn refuse(refusal: Refusal) -> Response {
    (refusal.status, Json(json!({ "error": refusal.message }))).into_response()
}

fn refuse_with((status, body): (StatusCode, Json<serde_json::Value>)) -> Response {
    (status, body).into_response()
}

/// The registry, or a plain 404 when live is off (the paths are not mounted then; this is the second lock on the door).
fn registry(state: &AppState) -> Result<&Arc<Registry>, Response> {
    state
        .live
        .as_ref()
        .ok_or_else(|| StatusCode::NOT_FOUND.into_response())
}

/// The routes. Mounted only when live is on.
pub fn router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/api/live", post(start))
        .route("/api/live/{session}", get(snapshot))
        .route("/api/live/{session}/piece/{hash}", get(read_piece))
        .route("/api/live/{session}/end", post(end_live))
        .route("/api/live-up/{session}/piece/{hash}", put(put_piece))
        .route("/api/live-up/{session}/head", post(post_head))
        // The sub-router's own bound: no live route reads more than a piece, and each handler caps its own body.
        .layer(RequestBodyLimitLayer::new(MAX_BODY))
        .with_state(state)
}

// ── reading a body ─────────────────────────────────────────────────────────────────────────────────────────────────

/// The body, refused past `cap` bytes (by its declared length before any is read, or as it arrives) and past a deadline.
/// axum's own default limit applies only to its `Bytes` and `Json` extractors, so every handler here reads its body with
/// its own cap.
async fn read_body(headers: &HeaderMap, body: Body, cap: usize) -> Result<Bytes, Response> {
    let declared = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok());
    if declared.is_some_and(|len| len > cap) {
        return Err(refuse(Refusal::too_big("That request is too big.")));
    }
    match tokio::time::timeout(BODY_DEADLINE, axum::body::to_bytes(body, cap)).await {
        Ok(Ok(bytes)) => Ok(bytes),
        Ok(Err(_)) => Err(refuse(Refusal::too_big(
            "That request is too big, or did not arrive whole.",
        ))),
        Err(_) => Err(refuse(Refusal::new(
            StatusCode::REQUEST_TIMEOUT,
            "That request took too long to arrive.",
        ))),
    }
}

// ── authentication ─────────────────────────────────────────────────────────────────────────────────────────────────

/// What an account route learns about its caller.
struct Account {
    tenant: TenantContext,
    pubkey: nostr::PublicKey,
    /// The member whose membership admitted this account, when it is not a member itself (an agent of an owner).
    owner: Option<nostr::PublicKey>,
}

/// The usual NIP-98 request of an account: community from the Host, NIP-FI admission, the shared admission limit, the
/// replay guard and relay membership. `body` is what the signature must cover (empty for a `GET`).
async fn authenticate_account(
    state: &Arc<AppState>,
    headers: &HeaderMap,
    method: &'static str,
    path: &str,
    body: &[u8],
) -> Result<Account, Response> {
    let tenant = crate::nip_fi_shadow::bind_tenant(state, headers)
        .await
        .ok_or_else(|| {
            refuse(Refusal::not_found(
                "relay: no community is configured for this host",
            ))
        })?;
    let expected_url = bridge::nip98_expected_url(&state.config.relay_url, &tenant, path);
    let signed_body = (!body.is_empty()).then(|| body.to_vec());
    let admission = crate::nip_fi_http::admit_nip_fi_http_on_state(
        state,
        headers,
        bridge::make_nip98_closure_for_admission(
            headers.clone(),
            method,
            expected_url,
            signed_body,
            true,
            !body.is_empty(),
        ),
    )?;
    let pubkey = *admission.proven_pubkey();
    let (event_id_bytes, signed_created_at) = admission.into_extra();
    bridge::enforce_http_admission(state, &tenant, &pubkey)
        .await
        .map_err(refuse_with)?;
    bridge::check_nip98_replay(state, &tenant, event_id_bytes)
        .await
        .map_err(refuse_with)?;
    let owner = relay_members::enforce_relay_membership(
        state,
        tenant.community(),
        &pubkey.to_bytes(),
        relay_members::extract_auth_tag_header(headers),
        signed_created_at,
    )
    .await
    .map_err(refuse_with)?;
    Ok(Account {
        tenant,
        pubkey,
        owner,
    })
}

/// The `payload` tag of the request's NIP-98 event (already verified), or `None`.
fn payload_tag(headers: &HeaderMap) -> Option<String> {
    let text = headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Nostr ")?;
    let json = base64::engine::general_purpose::STANDARD
        .decode(text)
        .ok()?;
    let event: nostr::Event = serde_json::from_slice(&json).ok()?;
    event
        .tags
        .find(nostr::TagKind::Payload)
        .and_then(|tag| tag.content())
        .map(str::to_owned)
}

/// What a session route learns about its caller.
struct Session {
    tenant: TenantContext,
    /// The key that signed the request (checked against the live's key already).
    signer: [u8; 32],
    payload: Option<String>,
}

/// The checks of a request signed by a live's key, in the order the design fixes (see the module docs), up to and
/// including the replay guard. No body is read here.
async fn authenticate_session(
    state: &Arc<AppState>,
    live: &Arc<Registry>,
    headers: &HeaderMap,
    method: &'static str,
    path: &str,
    session: &str,
) -> Result<Session, Response> {
    let tenant = crate::nip_fi_shadow::bind_tenant(state, headers)
        .await
        .ok_or_else(|| {
            refuse(Refusal::not_found(
                "relay: no community is configured for this host",
            ))
        })?;
    let url = bridge::nip98_expected_url(&state.config.relay_url, &tenant, path);
    let auth =
        bridge::verify_nip98_exempt_live_session(headers, method, &url).map_err(refuse_with)?;
    live.admit_up(
        tenant.community(),
        session,
        &auth.pubkey.to_bytes(),
        auth.signed_created_at.unwrap_or(0),
        now_ms(),
    )
    .map_err(refuse)?;
    bridge::check_nip98_replay(state, &tenant, auth.event_id_bytes)
        .await
        .map_err(refuse_with)?;
    Ok(Session {
        tenant,
        signer: auth.pubkey.to_bytes(),
        payload: payload_tag(headers),
    })
}

/// Whether `role` (the creator's row in the community's member list, if there is one) lets an account be live under
/// this setting.
fn role_may_go_live(creators: Creators, role: Option<&str>) -> bool {
    match creators {
        Creators::Members => true,
        Creators::Admins => matches!(role, Some("owner" | "admin")),
    }
}

/// What is still true of a live's creator.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Standing {
    /// Still a member, and still an owner or admin where that is required.
    Fine,
    /// No longer.
    Gone,
    /// The database could not say.
    Unknown,
}

/// The verdict on a membership read: only a clear "not admitted" is `Gone`; a read that failed is `Unknown`.
fn membership_standing<E>(read: &Result<relay_members::MembershipDecision, E>) -> Standing {
    match read {
        Ok(relay_members::MembershipDecision::Denied) => Standing::Gone,
        Ok(_) => Standing::Fine,
        Err(_) => Standing::Unknown,
    }
}

/// The verdict on a role read (`Ok(None)`: no row in the member list), under this setting.
fn role_standing<E>(creators: Creators, read: &Result<Option<String>, E>) -> Standing {
    match read {
        Ok(role) if role_may_go_live(creators, role.as_deref()) => Standing::Fine,
        Ok(_) => Standing::Gone,
        Err(_) => Standing::Unknown,
    }
}

/// The standing of the creator's account: the member list `principal` (the account, or the owner that admitted it), and
/// under `BUZZ_LIVE_CREATORS=admins` the account's own role. Read again while a live runs, because a demotion or a
/// removal does not have to be a ban.
async fn creator_standing(
    state: &Arc<AppState>,
    tenant: &TenantContext,
    creators: Creators,
    account: &nostr::PublicKey,
    principal: &[u8; 32],
) -> Standing {
    let community = tenant.community();
    let membership =
        relay_members::check_relay_membership(state, community, principal, None, None).await;
    if let Err(e) = &membership {
        tracing::error!("live: reading the creator's membership failed: {e}");
    }
    match membership_standing(&membership) {
        Standing::Fine => {}
        other => return other,
    }
    if creators == Creators::Members {
        return Standing::Fine;
    }
    let role = state
        .db
        .get_relay_member(community, &account.to_hex())
        .await
        .map(|member| member.map(|m| m.role));
    if let Err(e) = &role {
        tracing::error!("live: reading the creator's role failed: {e}");
    }
    role_standing(creators, &role)
}

/// Read the creator's account again when it is due (at most every few seconds per live): a ban or a timeout, a removal
/// from the community, or a demotion below what the live needs ends the live. A check that cannot be made refuses the
/// request (fail closed) and is tried again by the next one.
async fn recheck_account(
    state: &Arc<AppState>,
    live: &Arc<Registry>,
    tenant: &TenantContext,
    session: &str,
) -> Result<(), Response> {
    let community = tenant.community();
    let Some((account, principal)) = live.restriction_due(community, session, now_ms()) else {
        return Ok(());
    };
    let Ok(pubkey) = nostr::PublicKey::from_slice(&account) else {
        return Ok(());
    };
    let creators = state
        .config
        .live
        .as_ref()
        .map_or(Creators::Admins, |config| config.creators);
    match creator_standing(state, tenant, creators, &pubkey, &principal).await {
        Standing::Fine => {}
        Standing::Unknown => {
            live.restriction_retry(community, session);
            return Err(refuse(Refusal::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "The server could not check this account just now. Try again.",
            )));
        }
        Standing::Gone => {
            finish(state, live, tenant, session, EndedBy::Restricted).await;
            return Err(refuse(Refusal::forbidden(
                "This account may not be live any more. The live has ended.",
            )));
        }
    }
    match crate::handlers::ingest::enforce_write_restriction(
        state,
        tenant,
        buzz_core::kind::KIND_LIVE_HEAD,
        &pubkey,
    )
    .await
    {
        Ok(()) => Ok(()),
        Err(IngestError::Internal(_)) => {
            live.restriction_retry(community, session);
            Err(refuse(Refusal::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "The server could not check this account just now. Try again.",
            )))
        }
        Err(_) => {
            finish(state, live, tenant, session, EndedBy::Restricted).await;
            Err(refuse(Refusal::forbidden(
                "This account may not be live right now. The live has ended.",
            )))
        }
    }
}

// ── publishing ─────────────────────────────────────────────────────────────────────────────────────────────────────

/// Hand a signed event to every viewer: Redis for other pods, and this pod's own subscribers directly. A failure to
/// reach Redis is returned (the caller answers 503 and the sender sends the same head again); local viewers are served
/// regardless.
async fn publish(
    state: &Arc<AppState>,
    tenant: &TenantContext,
    event: &nostr::Event,
) -> Result<(), String> {
    state.mark_local_event(tenant.community(), &event.id);
    let sent = state
        .pubsub
        .publish_event(tenant, EventTopic::Global, event)
        .await;
    if sent.is_err() {
        state
            .local_event_ids
            .invalidate(&(tenant.community(), event.id.to_bytes()));
    }
    let stored = StoredEvent::new(event.clone(), None);
    crate::handlers::event::fan_out_event_to_local_subscribers(state, tenant.community(), &stored)
        .await;
    sent.map(|_| ()).map_err(|e| e.to_string())
}

/// The relay-signed "live ended" note.
fn ended_note(state: &AppState, session: &str, by: EndedBy) -> Result<nostr::Event, String> {
    let tag = nostr::Tag::parse(["d", session]).map_err(|e| e.to_string())?;
    nostr::EventBuilder::new(
        nostr::Kind::from(buzz_core::kind::KIND_LIVE_ENDED as u16),
        json!({ "v": 1, "session": session, "by": by.label() }).to_string(),
    )
    .tags([tag])
    .sign_with_keys(&state.relay_keypair)
    .map_err(|e| e.to_string())
}

/// Publish an accepted head. A head that failed to go out is sent again by the creator's page (503), except the last one:
/// the live is over then, so the page is not asked to retry (it could not: nothing more is accepted) and the relay's own
/// "live ended" note is left owed for the sweeper to publish, so viewers on other servers are still told.
async fn deliver_head(
    state: &Arc<AppState>,
    live: &Arc<Registry>,
    tenant: &TenantContext,
    session: &str,
    accepted: &registry::HeadAccepted,
) -> Result<(), Response> {
    let Err(error) = publish(state, tenant, &accepted.event).await else {
        return Ok(());
    };
    tracing::warn!(session, "live: a head could not be published: {error}");
    if accepted.ended {
        live.note_owed(tenant.community(), session);
        metrics::counter!("buzz_live_note_failed_total").increment(1);
        return Ok(());
    }
    Err(refuse(Refusal::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "The head was kept but could not be sent to viewers just now. Send it again.",
    )))
}

/// Publish the "live ended" note and record whether it went out. A failure leaves the note pending for the sweeper.
async fn send_note(
    state: &Arc<AppState>,
    live: &Arc<Registry>,
    tenant: &TenantContext,
    session: &str,
    by: EndedBy,
) -> bool {
    let sent = match ended_note(state, session, by) {
        Ok(event) => publish(state, tenant, &event).await.is_ok(),
        Err(_) => false,
    };
    if sent {
        live.note_sent(tenant.community(), session);
    } else {
        live.note_failed(tenant.community(), session);
        metrics::counter!("buzz_live_note_failed_total").increment(1);
    }
    sent
}

/// End a live from inside the route (a restriction) and tell viewers.
async fn finish(
    state: &Arc<AppState>,
    live: &Arc<Registry>,
    tenant: &TenantContext,
    session: &str,
    by: EndedBy,
) {
    if let Ok(ended) = live.end(tenant.community(), session, by, now_ms()) {
        if !ended.already {
            metrics::counter!("buzz_live_ended_total", "by" => by.label()).increment(1);
            tracing::info!(session, by = by.label(), "live ended");
            send_note(state, live, tenant, session, by).await;
        }
    }
}

/// One sweep, then publish the notes still owed. Run every few seconds from `main`.
pub async fn sweep_once(state: &Arc<AppState>) {
    let Some(live) = state.live.as_ref() else {
        return;
    };
    for note in live.sweep(now_ms()) {
        if note.newly_ended {
            metrics::counter!("buzz_live_ended_total", "by" => note.by.label()).increment(1);
            tracing::info!(session = %note.session, by = note.by.label(), "live ended");
        }
        send_note(state, live, &note.tenant, &note.session, note.by).await;
    }
    let (running, bytes) = live.counts();
    metrics::gauge!("buzz_live_running").set(running as f64);
    metrics::gauge!("buzz_live_bytes").set(bytes as f64);
}

// ── account routes ─────────────────────────────────────────────────────────────────────────────────────────────────

fn ingest_refusal(error: IngestError) -> Response {
    match error {
        IngestError::Internal(_) => refuse(Refusal::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "The server could not check this account just now. Try again.",
        )),
        IngestError::AuthFailed(message) | IngestError::Rejected(message) => {
            refuse(Refusal::forbidden(message))
        }
        IngestError::CanvasConflict(message) => refuse(Refusal::conflict(message)),
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct StartBody {
    session: String,
    key: String,
    auth: Vec<String>,
    bps: u64,
    #[serde(rename = "pieceMs")]
    piece_ms: u32,
}

/// `POST /api/live`: start a live, or renew its permission.
async fn start(State(state): State<Arc<AppState>>, headers: HeaderMap, body: Body) -> Response {
    let live = match registry(&state) {
        Ok(live) => live,
        Err(response) => return response,
    };
    let bytes = match read_body(&headers, body, START_BODY_MAX).await {
        Ok(bytes) => bytes,
        Err(response) => return response,
    };
    let account = match authenticate_account(&state, &headers, "POST", "/api/live", &bytes).await {
        Ok(account) => account,
        Err(response) => return response,
    };
    let Some(config) = state.config.live.as_ref() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    // Who may go live.
    if config.creators == Creators::Admins {
        let hex = account.pubkey.to_hex();
        match state
            .db
            .get_relay_member(account.tenant.community(), &hex)
            .await
        {
            Ok(member)
                if role_may_go_live(config.creators, member.as_ref().map(|m| m.role.as_str())) => {}
            Ok(_) => {
                return refuse(Refusal::forbidden(
                    "Only this community's admins can go live here.",
                ))
            }
            Err(e) => {
                tracing::error!("live: reading the creator's role failed: {e}");
                return refuse(Refusal::new(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "The server could not check this account just now. Try again.",
                ));
            }
        }
    }
    if let Err(e) = crate::handlers::ingest::enforce_write_restriction(
        &state,
        &account.tenant,
        buzz_core::kind::KIND_LIVE_HEAD,
        &account.pubkey,
    )
    .await
    {
        return ingest_refusal(e);
    }
    let parsed: StartBody = match serde_json::from_slice(&bytes) {
        Ok(parsed) => parsed,
        Err(_) => {
            return refuse(Refusal::bad(
                "That is not a request to start a live: it needs the live's name, key, permission, rate and piece length.",
            ))
        }
    };
    let now = now_ms();
    let delegation = match delegation::check(
        &parsed.auth,
        &parsed.key,
        &account.pubkey,
        now / 1000,
        live.limits().key_max_secs,
    ) {
        Ok(delegation) => delegation,
        Err(refusal) => return refuse(refusal),
    };
    match live.start(
        &account.tenant,
        &parsed.session,
        delegation,
        parsed.bps,
        parsed.piece_ms,
        now,
    ) {
        Ok(started) => {
            let principal = account.owner.unwrap_or(account.pubkey).to_bytes();
            live.set_principal(account.tenant.community(), &parsed.session, principal);
            metrics::counter!("buzz_live_started_total", "renewed" => started.renewed.to_string())
                .increment(1);
            tracing::info!(session = %parsed.session, renewed = started.renewed, "live started");
            let status = if started.renewed {
                StatusCode::OK
            } else {
                StatusCode::CREATED
            };
            (
                status,
                Json(json!({
                    "session": parsed.session,
                    "renewed": started.renewed,
                    "expiresAt": started.expires_at,
                    "endsAt": started.ends_at_ms / 1000,
                })),
            )
                .into_response()
        }
        Err(refusal) => refuse(refusal),
    }
}

fn valid_session(session: &str) -> Result<(), Response> {
    if head::is_session_name(session) {
        Ok(())
    } else {
        Err(refuse(Refusal::bad("That is not a live's name.")))
    }
}

fn valid_part(hash: &str) -> Result<(), Response> {
    if head::is_part_name(hash) {
        Ok(())
    } else {
        Err(refuse(Refusal::bad("That is not a part's name.")))
    }
}

/// `GET /api/live/{session}`: the state a viewer needs to join or catch up.
async fn snapshot(
    State(state): State<Arc<AppState>>,
    Path(session): Path<String>,
    headers: HeaderMap,
) -> Response {
    let live = match registry(&state) {
        Ok(live) => live,
        Err(response) => return response,
    };
    if let Err(response) = valid_session(&session) {
        return response;
    }
    let path = format!("/api/live/{session}");
    let account = match authenticate_account(&state, &headers, "GET", &path, &[]).await {
        Ok(account) => account,
        Err(response) => return response,
    };
    let snap = match live.snapshot(account.tenant.community(), &session) {
        Ok(snap) => snap,
        Err(refusal) => return refuse(refusal),
    };
    let etag = format!(
        "\"{}-{}\"",
        snap.head_id.as_deref().unwrap_or("0"),
        snap.ended_by.map_or("live", EndedBy::label)
    );
    let mut response = if headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|sent| sent == etag)
    {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        Json(json!({
            "session": session,
            "state": snap.state,
            "endedBy": snap.ended_by.map(EndedBy::label),
            "account": hex::encode(snap.account),
            "key": hex::encode(snap.key),
            "auth": serde_json::from_str::<serde_json::Value>(&snap.tag).unwrap_or(serde_json::Value::Null),
            "expiresAt": snap.expires_at,
            "head": snap.head,
        }))
        .into_response()
    };
    if let Ok(value) = HeaderValue::from_str(&etag) {
        response.headers_mut().insert(header::ETAG, value);
    }
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// A response body that holds a read slot until the body is dropped (sent in full, or the client left).
struct Held {
    bytes: Option<Bytes>,
    _slot: registry::ReadSlot,
}

impl futures_util::Stream for Held {
    type Item = Result<Bytes, std::convert::Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        Poll::Ready(self.bytes.take().map(Ok))
    }
}

/// `GET /api/live/{session}/piece/{hash}`: one part, to a member.
async fn read_piece(
    State(state): State<Arc<AppState>>,
    Path((session, hash)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response {
    let live = match registry(&state) {
        Ok(live) => live,
        Err(response) => return response,
    };
    if let Err(response) = valid_session(&session).and_then(|()| valid_part(&hash)) {
        return response;
    }
    let path = format!("/api/live/{session}/piece/{hash}");
    let account = match authenticate_account(&state, &headers, "GET", &path, &[]).await {
        Ok(account) => account,
        Err(response) => return response,
    };
    match live.read_part(
        account.tenant.community(),
        &session,
        &account.pubkey.to_bytes(),
        &hash,
        now_ms(),
    ) {
        Ok((bytes, slot)) => {
            let length = bytes.len();
            let mut response = Response::new(Body::from_stream(Held {
                bytes: Some(bytes),
                _slot: slot,
            }));
            let out = response.headers_mut();
            out.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/octet-stream"),
            );
            out.insert(header::CONTENT_LENGTH, HeaderValue::from(length));
            out.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(refusal) => refuse(refusal),
    }
}

/// `POST /api/live/{session}/end`: end a live now. The creator may; so may anyone who holds `EndLive` (owner and admin).
async fn end_live(
    State(state): State<Arc<AppState>>,
    Path(session): Path<String>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let live = match registry(&state) {
        Ok(live) => live,
        Err(response) => return response,
    };
    if let Err(response) = valid_session(&session) {
        return response;
    }
    let bytes = match read_body(&headers, body, END_BODY_MAX).await {
        Ok(bytes) => bytes,
        Err(response) => return response,
    };
    let path = format!("/api/live/{session}/end");
    let account = match authenticate_account(&state, &headers, "POST", &path, &bytes).await {
        Ok(account) => account,
        Err(response) => return response,
    };
    let community = account.tenant.community();
    let creator = match live.account_of(community, &session) {
        Ok(creator) => creator,
        Err(refusal) => return refuse(refusal),
    };
    let by = if creator == account.pubkey.to_bytes() {
        EndedBy::Creator
    } else {
        match authorize_moderation_action(
            &account.tenant,
            &state,
            &account.pubkey.to_bytes(),
            None,
            ModerationTarget::None,
            ModerationAction::EndLive,
        )
        .await
        {
            Ok(_) => EndedBy::Moderator,
            Err(e) if e.to_string() == "moderator access required" => {
                return refuse(Refusal::forbidden(
                    "Only the person who is live, or a moderator, can end a live.",
                ))
            }
            Err(e) => {
                tracing::error!("live: moderation check failed: {e}");
                return refuse(Refusal::new(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "The server could not check this account just now. Try again.",
                ));
            }
        }
    };
    let ended = match live.end(community, &session, by, now_ms()) {
        Ok(ended) => ended,
        Err(refusal) => return refuse(refusal),
    };
    if !ended.already {
        metrics::counter!("buzz_live_ended_total", "by" => ended.by.label()).increment(1);
        tracing::info!(session = %session, by = ended.by.label(), "live ended");
    }
    // Tell viewers when this call is the one that ended it, or when an earlier note is still owed.
    let owed = matches!(ended.note, Note::Pending(_));
    let sent = if owed {
        send_note(&state, live, &account.tenant, &session, ended.by).await
    } else {
        true
    };
    if !sent {
        return refuse(Refusal::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "The live has ended, but viewers could not be told just now. They will be told shortly.",
        ));
    }
    Json(json!({ "ended": true, "by": ended.by.label(), "already": ended.already })).into_response()
}

// ── session-key routes ─────────────────────────────────────────────────────────────────────────────────────────────

/// `PUT /api/live-up/{session}/piece/{hash}`: keep a part (an opening part or a piece) for the live.
async fn put_piece(
    State(state): State<Arc<AppState>>,
    Path((session, hash)): Path<(String, String)>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let live = match registry(&state) {
        Ok(live) => live,
        Err(response) => return response,
    };
    if let Err(response) = valid_session(&session).and_then(|()| valid_part(&hash)) {
        return response;
    }
    let path = format!("/api/live-up/{session}/piece/{hash}");
    let auth = match authenticate_session(&state, live, &headers, "PUT", &path, &session).await {
        Ok(auth) => auth,
        Err(response) => return response,
    };
    // The signed request must name the very bytes it carries; the path names them too.
    if auth.payload.as_deref() != Some(hash.as_str()) {
        return refuse(Refusal::unauthorized(
            "The signature does not cover this piece's name.",
        ));
    }
    if let Err(response) = recheck_account(&state, live, &auth.tenant, &session).await {
        return response;
    }
    let community = auth.tenant.community();
    let slot = match live.begin_upload(community, &session) {
        Ok(slot) => slot,
        Err(refusal) => return refuse(refusal),
    };
    let bytes = match read_body(&headers, body, MAX_BODY).await {
        Ok(bytes) => bytes,
        Err(response) => return response,
    };
    let stored = live.put(community, &session, &hash, bytes, now_ms());
    drop(slot);
    match stored {
        Ok(stored) => {
            metrics::counter!("buzz_live_parts_total", "init" => stored.init.to_string())
                .increment(1);
            (
                if stored.duplicate {
                    StatusCode::OK
                } else {
                    StatusCode::CREATED
                },
                Json(json!({ "stored": true, "duplicate": stored.duplicate })),
            )
                .into_response()
        }
        Err(refusal) => refuse(refusal),
    }
}

/// `POST /api/live-up/{session}/head`: a head from the creator's page, checked, kept as the newest, and sent to viewers.
async fn post_head(
    State(state): State<Arc<AppState>>,
    Path(session): Path<String>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let live = match registry(&state) {
        Ok(live) => live,
        Err(response) => return response,
    };
    if let Err(response) = valid_session(&session) {
        return response;
    }
    let path = format!("/api/live-up/{session}/head");
    let auth = match authenticate_session(&state, live, &headers, "POST", &path, &session).await {
        Ok(auth) => auth,
        Err(response) => return response,
    };
    if let Err(response) = recheck_account(&state, live, &auth.tenant, &session).await {
        return response;
    }
    let bytes = match read_body(&headers, body, head::MAX_HEAD_BYTES).await {
        Ok(bytes) => bytes,
        Err(response) => return response,
    };
    if auth.payload.as_deref() != Some(hex::encode(Sha256::digest(&bytes)).as_str()) {
        return refuse(Refusal::unauthorized(
            "The signature does not cover this head.",
        ));
    }
    let Ok(text) = std::str::from_utf8(&bytes) else {
        return refuse(Refusal::bad("That head is not text."));
    };
    let community = auth.tenant.community();
    // The registry checks the signer against the live's key again, together with the head's own signature.
    let accepted = match live.head(community, &session, &auth.signer, text, now_ms()) {
        Ok(accepted) => accepted,
        Err(refusal) => return refuse(refusal),
    };
    if let Err(response) = deliver_head(&state, live, &auth.tenant, &session, &accepted).await {
        return response;
    }
    if accepted.ended && !accepted.duplicate {
        metrics::counter!("buzz_live_ended_total", "by" => EndedBy::Creator.label()).increment(1);
        tracing::info!(session = %session, by = "creator", "live ended");
    }
    (
        StatusCode::OK,
        Json(json!({ "accepted": true, "duplicate": accepted.duplicate, "ended": accepted.ended })),
    )
        .into_response()
}
