//! The route's own guards that need no database: how a body is read, which kinds the socket refuses, the names a path
//! may carry. What needs the relay, Postgres and Redis (authentication order, scoping by host, the End lever, the
//! socket carrying a head) is proved against a running relay by `scripts/storage-live-relay-proof.mjs` and
//! `scripts/storage-live-relay-probe.mjs`.

use axum::body::Body;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use base64::Engine;
use bytes::Bytes;
use futures_util::stream;
use nostr::{EventBuilder, Keys, Kind, Tag};

use super::config::Creators;
use super::registry::EndedBy;
use super::registry_tests::Rig;
use super::{
    deliver_head, membership_standing, payload_tag, read_body, role_may_go_live, role_standing,
    valid_part, valid_session, Standing, BODY_DEADLINE,
};
use crate::api::relay_members::MembershipDecision;

fn status_of(r: Result<Bytes, axum::response::Response>) -> StatusCode {
    r.expect_err("expected a refusal").status()
}

#[tokio::test]
async fn a_body_declared_past_the_cap_is_refused_before_any_of_it_is_read() {
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from_static("101"));
    // The body itself is tiny: only the declaration is over.
    assert_eq!(
        status_of(read_body(&headers, Body::from("x"), 100).await),
        StatusCode::PAYLOAD_TOO_LARGE
    );
}

#[tokio::test]
async fn a_body_that_grows_past_the_cap_as_it_arrives_is_refused() {
    let headers = HeaderMap::new();
    let chunks = stream::iter((0..5).map(|_| Ok::<_, std::io::Error>(Bytes::from(vec![0u8; 30]))));
    assert_eq!(
        status_of(read_body(&headers, Body::from_stream(chunks), 100).await),
        StatusCode::PAYLOAD_TOO_LARGE
    );
}

#[tokio::test]
async fn a_body_at_the_cap_is_read_whole() {
    let headers = HeaderMap::new();
    let got = read_body(&headers, Body::from(vec![7u8; 100]), 100)
        .await
        .expect("at the cap");
    assert_eq!(got.len(), 100);
}

#[tokio::test(start_paused = true)]
async fn a_body_that_stalls_is_given_up_on() {
    let headers = HeaderMap::new();
    let stalled = stream::pending::<Result<Bytes, std::io::Error>>();
    let started = tokio::time::Instant::now();
    assert_eq!(
        status_of(read_body(&headers, Body::from_stream(stalled), 100).await),
        StatusCode::REQUEST_TIMEOUT
    );
    // Time is paused, so it moved exactly as far as the wait that ended it: the deadline, not a longer one.
    assert_eq!(started.elapsed(), BODY_DEADLINE);
}

#[test]
fn the_socket_refuses_exactly_the_two_live_kinds() {
    use crate::handlers::event::is_live_note_kind;
    assert!(is_live_note_kind(24_400));
    assert!(is_live_note_kind(24_401));
    for other in [24_399, 24_402, 20_000, 1, 27_235] {
        assert!(!is_live_note_kind(other), "{other}");
    }
}

#[test]
fn only_a_lives_name_and_a_hash_are_taken_from_a_path() {
    assert!(valid_session("live-test-0001").is_ok());
    for bad in [
        "",
        "short",
        "UPPER-CASE-NAME",
        "has space in it",
        "../../etc/passwd",
        &"a".repeat(65),
    ] {
        assert!(valid_session(bad).is_err(), "{bad}");
    }
    assert!(valid_part(&"ab".repeat(32)).is_ok());
    for bad in [&"AB".repeat(32), &"a".repeat(63), &"a".repeat(65), "../x"] {
        assert!(valid_part(bad).is_err(), "{bad}");
    }
}

#[test]
fn the_payload_tag_is_read_from_the_authorization_header_and_nothing_else() {
    let keys = Keys::generate();
    let signed = EventBuilder::new(Kind::from(27_235u16), "")
        .tags([Tag::parse(["payload", &"c".repeat(64)]).expect("tag")])
        .sign_with_keys(&keys)
        .expect("sign");
    let value = format!(
        "Nostr {}",
        base64::engine::general_purpose::STANDARD
            .encode(serde_json::to_vec(&signed).expect("json"))
    );
    let mut headers = HeaderMap::new();
    assert_eq!(payload_tag(&headers), None);
    headers.insert(
        header::AUTHORIZATION,
        HeaderValue::from_str(&value).expect("value"),
    );
    assert_eq!(payload_tag(&headers), Some("c".repeat(64)));
    headers.insert(
        header::AUTHORIZATION,
        HeaderValue::from_static("Nostr not-base64!"),
    );
    assert_eq!(payload_tag(&headers), None);
}

// ── who may be live, and who still may ────────────────────────────────────────────────────────────────────────────

#[test]
fn only_owners_and_admins_go_live_under_the_admins_setting() {
    for role in [Some("owner"), Some("admin")] {
        assert!(role_may_go_live(Creators::Admins, role), "{role:?}");
    }
    for role in [Some("member"), Some("guest"), Some(""), None] {
        assert!(!role_may_go_live(Creators::Admins, role), "{role:?}");
    }
    for role in [Some("member"), None] {
        assert!(role_may_go_live(Creators::Members, role), "{role:?}");
    }
}

#[test]
fn a_creator_who_lost_membership_or_a_role_is_gone_and_a_failed_read_is_unknown() {
    let denied: Result<MembershipDecision, String> = Ok(MembershipDecision::Denied);
    assert_eq!(membership_standing(&denied), Standing::Gone);
    for fine in [MembershipDecision::Member, MembershipDecision::OpenRelay] {
        assert_eq!(membership_standing::<String>(&Ok(fine)), Standing::Fine);
    }
    assert_eq!(
        membership_standing::<String>(&Err("db down".into())),
        Standing::Unknown,
        "a read that failed neither ends the live nor lets it pass: the request is refused and asked again"
    );
    let role = |r: Option<&str>| -> Result<Option<String>, String> { Ok(r.map(str::to_owned)) };
    assert_eq!(
        role_standing(Creators::Admins, &role(Some("admin"))),
        Standing::Fine
    );
    assert_eq!(
        role_standing(Creators::Admins, &role(Some("member"))),
        Standing::Gone
    );
    assert_eq!(role_standing(Creators::Admins, &role(None)), Standing::Gone);
    assert_eq!(
        role_standing(Creators::Members, &role(None)),
        Standing::Fine
    );
    assert_eq!(
        role_standing(Creators::Admins, &Err::<Option<String>, _>("db down")),
        Standing::Unknown
    );
}

// ── a head that could not be published ───────────────────────────────────────────────────────────────────────────

/// A relay state whose Redis cannot be reached: every publish fails, as it does when Redis is down.
async fn state_without_redis() -> std::sync::Arc<crate::state::AppState> {
    crate::state::tests::test_state().await
}

#[tokio::test]
async fn a_final_head_that_could_not_be_published_is_not_asked_for_again_and_leaves_the_note_owed()
{
    let state = state_without_redis().await;
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("piece");
    let last = rig.head_with(&rig.key, &rig.session, 1, None, true, &[1], 1_800_000_000);
    let accepted = rig.send_head(&last).expect("the final head");
    assert!(accepted.ended);
    deliver_head(&state, &rig.reg, &rig.tenant, &rig.session, &accepted)
        .await
        .map_err(|r| r.status())
        .expect("the creator is told it was accepted: a retry would only be refused as ended");
    let owed = rig.reg.sweep(1_800_000_000_000);
    assert_eq!(owed.len(), 1, "the relay's own ended note is still owed");
    assert_eq!(owed[0].by, EndedBy::Creator);
}

#[tokio::test]
async fn an_ordinary_head_that_could_not_be_published_is_sent_again_by_the_creator() {
    let state = state_without_redis().await;
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("piece");
    let first = rig.head_with(&rig.key, &rig.session, 1, None, false, &[1], 1_800_000_000);
    let accepted = rig.send_head(&first).expect("head");
    let refused = deliver_head(&state, &rig.reg, &rig.tenant, &rig.session, &accepted)
        .await
        .expect_err("not published");
    assert_eq!(refused.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(
        rig.reg.sweep(1_800_000_000_000).is_empty(),
        "a live that goes on owes no note"
    );
}
