//! The registry's rules, with a passed-in clock and no network or database. Each test names the guard it stands on; each
//! guard was broken once to see its test fail (docs/next-version/LIVE-VIDEO.md, 3.15 item 9).

use std::sync::Arc;

use axum::http::StatusCode;
use buzz_core::{tenant::CommunityId, TenantContext};
use bytes::Bytes;
use nostr::{EventBuilder, Keys, Kind, Tag, Timestamp};
use serde_json::{json, Value};

use super::config::LiveConfig;
use super::delegation::{self, Delegation};
use super::fragment::build;
use super::registry::{hash_of, EndedBy, Limits, Note, Registry};

const NOW_S: u64 = 1_800_000_000;
const NOW_MS: u64 = NOW_S * 1000;
const SESSION: &str = "live-test-0001";

fn tenant(n: u128) -> TenantContext {
    TenantContext::resolved(
        CommunityId::from_uuid(uuid::Uuid::from_u128(n)),
        format!("c{n}.test"),
    )
}

fn limits() -> Limits {
    Limits::from_config(&LiveConfig::default())
}

pub(super) struct Rig {
    pub(super) reg: Arc<Registry>,
    pub(super) tenant: TenantContext,
    pub(super) account: Keys,
    pub(super) key: Keys,
    pub(super) session: String,
    pub(super) init: Vec<u8>,
}

impl Rig {
    pub(super) fn with(limits: Limits) -> Self {
        Self {
            reg: Registry::new(limits),
            tenant: tenant(1),
            account: Keys::generate(),
            key: Keys::generate(),
            session: SESSION.to_owned(),
            init: build::init(b"vide"),
        }
    }

    pub(super) fn new() -> Self {
        Self::with(limits())
    }

    pub(super) fn community(&self) -> CommunityId {
        self.tenant.community()
    }

    pub(super) fn delegation_for(
        &self,
        account: &Keys,
        key: &Keys,
        t0: u64,
        t1: u64,
    ) -> Delegation {
        let json = buzz_sdk::nip_oa::compute_auth_tag(
            account,
            &key.public_key(),
            &format!("created_at>{t0}&created_at<{t1}"),
        )
        .expect("tag");
        let auth: Vec<String> = serde_json::from_str(&json).expect("strings");
        delegation::check(
            &auth,
            &key.public_key().to_hex(),
            &account.public_key(),
            NOW_S,
            7_200,
        )
        .expect("delegation")
    }

    pub(super) fn delegation(&self) -> Delegation {
        self.delegation_for(&self.account, &self.key, NOW_S - 10, NOW_S + 3_600)
    }

    pub(super) fn start(&self) {
        self.reg
            .start(
                &self.tenant,
                &self.session,
                self.delegation(),
                2_500_000,
                1_000,
                NOW_MS,
            )
            .expect("start");
    }

    pub(super) fn put(
        &self,
        bytes: &[u8],
    ) -> Result<super::registry::Stored, super::refusal::Refusal> {
        self.reg.put(
            self.community(),
            &self.session,
            &hash_of(bytes),
            Bytes::copy_from_slice(bytes),
            NOW_MS,
        )
    }

    pub(super) fn piece(n: u32) -> Vec<u8> {
        build::piece(n, 1, format!("frames of piece {n}").as_bytes())
    }

    pub(super) fn part(bytes: &[u8]) -> Value {
        json!({ "hash": hash_of(bytes), "bytes": bytes.len() })
    }

    /// A signed head with this window (piece numbers), by `signer`, dated `created_at`.
    #[allow(clippy::too_many_arguments)] // a test builder: every field of a head is a knob
    pub(super) fn head_with(
        &self,
        signer: &Keys,
        session: &str,
        seq: u64,
        previous: Option<&str>,
        ended: bool,
        window: &[u32],
        created_at: u64,
    ) -> String {
        let pieces: Vec<Value> = window
            .iter()
            .map(|n| {
                json!({
                    "n": n,
                    "at": (u64::from(*n) - 1) * 1000,
                    "ms": 1000,
                    "parts": [Self::part(&Self::piece(*n))],
                })
            })
            .collect();
        let content = json!({
            "v": 1,
            "session": session,
            "seq": seq,
            "previous": previous,
            "pieceMs": 1000,
            "ended": ended,
            "tracks": [{
                "kind": "picture", "codec": "vp09.00.31.08", "width": 1280, "height": 720,
                "bitsPerSecond": 2_500_000, "init": Self::part(&self.init),
            }],
            "pieces": pieces,
        });
        let event = EventBuilder::new(Kind::from(24_401u16), content.to_string())
            .tags([Tag::parse(["d", session]).expect("tag")])
            .custom_created_at(Timestamp::from(created_at))
            .sign_with_keys(signer)
            .expect("sign");
        serde_json::to_string(&event).expect("json")
    }

    pub(super) fn head(&self, seq: u64, previous: Option<&str>, window: &[u32]) -> String {
        self.head_with(
            &self.key,
            &self.session,
            seq,
            previous,
            false,
            window,
            NOW_S,
        )
    }

    pub(super) fn send_head(
        &self,
        text: &str,
    ) -> Result<super::registry::HeadAccepted, super::refusal::Refusal> {
        self.reg.head(
            self.community(),
            &self.session,
            &self.key.public_key().to_bytes(),
            text,
            NOW_MS,
        )
    }

    pub(super) fn started_with_init(&self) {
        self.start();
        self.put(&self.init).expect("init");
    }
}

fn id_of(text: &str) -> String {
    serde_json::from_str::<Value>(text).expect("json")["id"]
        .as_str()
        .expect("id")
        .to_owned()
}

fn status<T: std::fmt::Debug>(r: Result<T, super::refusal::Refusal>) -> StatusCode {
    r.expect_err("expected a refusal").status
}

// ── starting ──────────────────────────────────────────────────────────────────────────────────────────────────────

#[test]
fn one_live_per_account() {
    let rig = Rig::new();
    rig.start();
    let second = rig.reg.start(
        &rig.tenant,
        "live-test-0002",
        rig.delegation_for(&rig.account, &Keys::generate(), NOW_S - 10, NOW_S + 600),
        2_500_000,
        1_000,
        NOW_MS,
    );
    assert_eq!(status(second), StatusCode::CONFLICT);
}

#[test]
fn another_account_can_be_live_beside_it_and_after_the_first_ends() {
    let rig = Rig::new();
    rig.start();
    let other = Keys::generate();
    rig.reg
        .start(
            &rig.tenant,
            "live-test-0002",
            rig.delegation_for(&other, &Keys::generate(), NOW_S - 10, NOW_S + 600),
            2_500_000,
            1_000,
            NOW_MS,
        )
        .expect("another account");
    rig.reg
        .end(rig.community(), &rig.session, EndedBy::Creator, NOW_MS)
        .expect("end");
    rig.reg
        .start(
            &rig.tenant,
            "live-test-0003",
            rig.delegation_for(&rig.account, &Keys::generate(), NOW_S - 10, NOW_S + 600),
            2_500_000,
            1_000,
            NOW_MS,
        )
        .expect("a new live once the first ended");
}

#[test]
fn the_pod_cap_refuses_a_live_past_it() {
    let rig = Rig::with(Limits {
        max_lives: 2,
        ..limits()
    });
    for i in 0..2 {
        rig.reg
            .start(
                &rig.tenant,
                &format!("live-test-000{i}"),
                rig.delegation_for(
                    &Keys::generate(),
                    &Keys::generate(),
                    NOW_S - 10,
                    NOW_S + 600,
                ),
                2_500_000,
                1_000,
                NOW_MS,
            )
            .expect("under the cap");
    }
    let third = rig.reg.start(
        &rig.tenant,
        "live-test-0009",
        rig.delegation_for(
            &Keys::generate(),
            &Keys::generate(),
            NOW_S - 10,
            NOW_S + 600,
        ),
        2_500_000,
        1_000,
        NOW_MS,
    );
    assert_eq!(status(third), StatusCode::TOO_MANY_REQUESTS);
}

#[test]
fn a_key_in_use_by_another_live_is_refused() {
    let rig = Rig::new();
    rig.start();
    let reuse = rig.reg.start(
        &rig.tenant,
        "live-test-0002",
        rig.delegation_for(&Keys::generate(), &rig.key, NOW_S - 10, NOW_S + 600),
        2_500_000,
        1_000,
        NOW_MS,
    );
    assert_eq!(status(reuse), StatusCode::CONFLICT);
}

#[test]
fn the_declared_rate_and_piece_length_are_bounded() {
    let rig = Rig::new();
    let d = || rig.delegation();
    let too_fast = rig
        .reg
        .start(&rig.tenant, SESSION, d(), 6_000_001, 1_000, NOW_MS);
    assert_eq!(status(too_fast), StatusCode::BAD_REQUEST);
    let none = rig.reg.start(&rig.tenant, SESSION, d(), 0, 1_000, NOW_MS);
    assert_eq!(status(none), StatusCode::BAD_REQUEST);
    let short = rig
        .reg
        .start(&rig.tenant, SESSION, d(), 2_500_000, 199, NOW_MS);
    assert_eq!(status(short), StatusCode::BAD_REQUEST);
    let bad_name = rig
        .reg
        .start(&rig.tenant, "short", d(), 2_500_000, 1_000, NOW_MS);
    assert_eq!(status(bad_name), StatusCode::BAD_REQUEST);
    assert!(rig
        .reg
        .start(&rig.tenant, SESSION, d(), 6_000_000, 1_000, NOW_MS)
        .is_ok());
}

#[test]
fn another_accounts_name_is_taken_and_a_renewal_never_moves_the_end() {
    let rig = Rig::new();
    rig.start();
    let thief = rig.reg.start(
        &rig.tenant,
        &rig.session,
        rig.delegation_for(
            &Keys::generate(),
            &Keys::generate(),
            NOW_S - 10,
            NOW_S + 600,
        ),
        2_500_000,
        1_000,
        NOW_MS + 5_000,
    );
    assert_eq!(status(thief), StatusCode::CONFLICT);
    let new_key = Keys::generate();
    let renewed = rig
        .reg
        .start(
            &rig.tenant,
            &rig.session,
            rig.delegation_for(&rig.account, &new_key, NOW_S - 10, NOW_S + 7_000),
            2_500_000,
            1_000,
            NOW_MS + 1_000_000,
        )
        .expect("renewal");
    assert!(renewed.renewed);
    let first_end = NOW_MS + limits().max_length_ms;
    assert_eq!(
        renewed.ends_at_ms, first_end,
        "renewal does not extend the live"
    );
    // The new key speaks now; the old one does not.
    assert!(rig
        .reg
        .admit_up(
            rig.community(),
            &rig.session,
            &new_key.public_key().to_bytes(),
            NOW_S,
            NOW_MS
        )
        .is_ok());
    let old = rig.reg.admit_up(
        rig.community(),
        &rig.session,
        &rig.key.public_key().to_bytes(),
        NOW_S,
        NOW_MS,
    );
    assert_eq!(status(old), StatusCode::FORBIDDEN);
}

// ── the session key's requests ─────────────────────────────────────────────────────────────────────────────────────

#[test]
fn only_the_lives_key_inside_its_window_is_admitted() {
    let rig = Rig::new();
    rig.start();
    let me = rig.key.public_key().to_bytes();
    assert!(rig
        .reg
        .admit_up(rig.community(), &rig.session, &me, NOW_S, NOW_MS)
        .is_ok());
    let other = Keys::generate().public_key().to_bytes();
    assert_eq!(
        status(
            rig.reg
                .admit_up(rig.community(), &rig.session, &other, NOW_S, NOW_MS)
        ),
        StatusCode::FORBIDDEN
    );
    for outside in [NOW_S - 10, NOW_S + 3_600, NOW_S + 4_000, 5] {
        assert_eq!(
            status(
                rig.reg
                    .admit_up(rig.community(), &rig.session, &me, outside, NOW_MS)
            ),
            StatusCode::UNAUTHORIZED,
            "{outside}"
        );
    }
    assert_eq!(
        status(
            rig.reg
                .admit_up(rig.community(), "live-test-nope", &me, NOW_S, NOW_MS)
        ),
        StatusCode::NOT_FOUND
    );
}

#[test]
fn a_community_cannot_reach_another_communitys_live() {
    let rig = Rig::new();
    rig.start();
    let me = rig.key.public_key().to_bytes();
    let b = tenant(2).community();
    assert_eq!(
        status(rig.reg.admit_up(b, &rig.session, &me, NOW_S, NOW_MS)),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        status(rig.reg.snapshot(b, &rig.session)),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        status(rig.reg.put(
            b,
            &rig.session,
            &hash_of(&rig.init),
            Bytes::from(rig.init.clone()),
            NOW_MS
        )),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        status(
            rig.reg
                .read_part(b, &rig.session, &me, &hash_of(&rig.init), NOW_MS)
                .map(|(b, _)| b)
        ),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        status(rig.reg.end(b, &rig.session, EndedBy::Moderator, NOW_MS)),
        StatusCode::NOT_FOUND
    );
}

#[test]
fn the_same_name_in_two_communities_is_two_lives() {
    let rig = Rig::new();
    rig.start();
    let b = tenant(2);
    rig.reg
        .start(
            &b,
            &rig.session,
            rig.delegation_for(
                &Keys::generate(),
                &Keys::generate(),
                NOW_S - 10,
                NOW_S + 600,
            ),
            2_500_000,
            1_000,
            NOW_MS,
        )
        .expect("the same name in another community");
    // Ending A does not end B.
    rig.reg
        .end(rig.community(), &rig.session, EndedBy::Moderator, NOW_MS)
        .expect("end");
    assert_eq!(
        rig.reg
            .snapshot(b.community(), &rig.session)
            .expect("b")
            .state,
        "live"
    );
    assert_eq!(
        rig.reg
            .snapshot(rig.community(), &rig.session)
            .expect("a")
            .state,
        "ended"
    );
}

#[test]
fn the_request_budget_runs_out_and_comes_back_with_time() {
    let rig = Rig::new();
    rig.start();
    let me = rig.key.public_key().to_bytes();
    let mut allowed = 0;
    for _ in 0..40 {
        if rig
            .reg
            .admit_up(rig.community(), &rig.session, &me, NOW_S, NOW_MS)
            .is_ok()
        {
            allowed += 1;
        }
    }
    assert_eq!(allowed, 16, "a burst of two seconds' worth, then nothing");
    assert!(rig
        .reg
        .admit_up(rig.community(), &rig.session, &me, NOW_S, NOW_MS + 1_000)
        .is_ok());
}

#[test]
fn uploads_in_flight_are_bounded_and_the_slot_comes_back() {
    let rig = Rig::new();
    rig.start();
    let slots: Vec<_> = (0..4)
        .map(|_| {
            rig.reg
                .begin_upload(rig.community(), &rig.session)
                .expect("slot")
        })
        .collect();
    assert_eq!(
        status(
            rig.reg
                .begin_upload(rig.community(), &rig.session)
                .map(|_| ())
        ),
        StatusCode::TOO_MANY_REQUESTS
    );
    drop(slots);
    assert!(rig.reg.begin_upload(rig.community(), &rig.session).is_ok());
}

// ── parts ─────────────────────────────────────────────────────────────────────────────────────────────────────────

#[test]
fn bytes_that_do_not_hash_to_their_name_are_refused() {
    let rig = Rig::new();
    rig.started_with_init();
    let piece = Rig::piece(1);
    let wrong = rig.reg.put(
        rig.community(),
        &rig.session,
        &hash_of(b"something else"),
        Bytes::from(piece),
        NOW_MS,
    );
    assert_eq!(status(wrong), StatusCode::BAD_REQUEST);
}

#[test]
fn what_is_not_a_part_is_refused_and_a_piece_needs_the_opening_part_first() {
    let rig = Rig::new();
    rig.start();
    assert_eq!(status(rig.put(&Rig::piece(1))), StatusCode::CONFLICT);
    rig.put(&rig.init).expect("init");
    assert_eq!(status(rig.put(b"just some bytes")), StatusCode::BAD_REQUEST);
    assert!(rig.put(&Rig::piece(1)).is_ok());
    // The same part again is held, not stored twice.
    assert!(rig.put(&Rig::piece(1)).expect("again").duplicate);
}

#[test]
fn the_byte_budget_follows_the_declared_rate() {
    let rig = Rig::new();
    rig.start();
    rig.put(&rig.init).expect("init");
    // 2.5 Mbit/s x 1.5 = 468,750 bytes a second; the burst is two pieces' worth (937,500), at least 128 KiB.
    let big = |n: u32| build::piece(n, 1, &vec![n as u8; 400_000]);
    assert!(rig.put(&big(1)).is_ok());
    assert!(rig.put(&big(2)).is_ok());
    assert_eq!(status(rig.put(&big(3))), StatusCode::TOO_MANY_REQUESTS);
    // A second later the budget has refilled by a second's worth.
    let later = rig.reg.put(
        rig.community(),
        &rig.session,
        &hash_of(&big(3)),
        Bytes::from(big(3)),
        NOW_MS + 1_000,
    );
    assert!(later.is_ok());
}

#[test]
fn the_ring_drops_the_oldest_parts_at_its_count_and_keeps_what_the_head_names() {
    let rig = Rig::with(Limits {
        ring_parts: 6,
        ..limits()
    });
    rig.started_with_init();
    for n in 1..=3 {
        rig.put(&Rig::piece(n)).expect("piece");
    }
    let first = rig.head(1, None, &[1, 2, 3]);
    rig.send_head(&first).expect("head");
    // Six more pieces: the ring holds six parts, but 1, 2 and 3 are named and stay.
    for n in 4..=9 {
        rig.put(&Rig::piece(n)).ok();
    }
    let me = rig.key.public_key().to_bytes();
    let read = |n: u32| {
        rig.reg
            .read_part(
                rig.community(),
                &rig.session,
                &me,
                &hash_of(&Rig::piece(n)),
                NOW_MS + u64::from(n) * 1_000,
            )
            .map(|(bytes, _)| bytes.len())
    };
    for named in [1, 2, 3] {
        assert!(
            read(named).is_ok(),
            "piece {named} is named by the head and must stay"
        );
    }
    // The oldest unnamed one went when the ring was over its count.
    assert_eq!(status(read(4)), StatusCode::NOT_FOUND);
    assert!(read(9).is_ok(), "the newest is held");
}

#[test]
fn the_ring_holds_at_most_its_byte_cap() {
    let rig = Rig::with(Limits {
        max_live_bytes: 120_000,
        ..limits()
    });
    rig.started_with_init();
    let piece = |n: u32| build::piece(n, 1, &vec![n as u8; 30_000]);
    for n in 1..=6 {
        let bytes = piece(n);
        let r = rig.reg.put(
            rig.community(),
            &rig.session,
            &hash_of(&bytes),
            Bytes::from(bytes),
            NOW_MS + u64::from(n) * 1_000,
        );
        assert!(r.is_ok(), "{n}: {r:?}");
    }
    let me = rig.key.public_key().to_bytes();
    let held = (1..=6)
        .filter(|n| {
            rig.reg
                .read_part(
                    rig.community(),
                    &rig.session,
                    &me,
                    &hash_of(&piece(*n)),
                    NOW_MS + 100_000 + u64::from(*n) * 1_000,
                )
                .is_ok()
        })
        .count();
    assert!(held <= 3, "120,000 bytes cannot hold more than three pieces of 30 KB plus the opening part, held {held}");
    assert!(held >= 1);
}

#[test]
fn a_part_that_cannot_fit_beside_the_named_ones_is_refused_and_the_named_ones_stay() {
    // The ring holds three parts and the head names all three: nothing may be dropped, so the fourth is the one refused.
    let rig = Rig::with(Limits {
        ring_parts: 3,
        ..limits()
    });
    rig.started_with_init();
    for n in 1..=3 {
        rig.put(&Rig::piece(n)).expect("piece");
    }
    rig.send_head(&rig.head(1, None, &[1, 2, 3]))
        .expect("head names three");
    assert_eq!(
        status(rig.put(&Rig::piece(4))),
        StatusCode::TOO_MANY_REQUESTS
    );
    let me = rig.key.public_key().to_bytes();
    for n in 1..=3 {
        assert!(
            rig.reg
                .read_part(
                    rig.community(),
                    &rig.session,
                    &me,
                    &hash_of(&Rig::piece(n)),
                    NOW_MS + 1_000
                )
                .is_ok(),
            "piece {n} is named and stays"
        );
    }
    assert_eq!(
        status(
            rig.reg
                .read_part(
                    rig.community(),
                    &rig.session,
                    &me,
                    &hash_of(&Rig::piece(4)),
                    NOW_MS + 1_000
                )
                .map(|(b, _)| b)
        ),
        StatusCode::NOT_FOUND,
        "the refused part is not kept"
    );
}

// ── heads ─────────────────────────────────────────────────────────────────────────────────────────────────────────

#[test]
fn a_good_chain_is_accepted_and_a_repeat_is_a_duplicate() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    let h1 = rig.head(1, None, &[1]);
    assert!(!rig.send_head(&h1).expect("first").duplicate);
    assert!(rig.send_head(&h1).expect("retry").duplicate);
    rig.put(&Rig::piece(2)).expect("2");
    let h2 = rig.head(2, Some(&id_of(&h1)), &[1, 2]);
    assert!(!rig.send_head(&h2).expect("second").duplicate);
    let snap = rig
        .reg
        .snapshot(rig.community(), &rig.session)
        .expect("snapshot");
    assert_eq!(snap.head_id.as_deref(), Some(id_of(&h2).as_str()));
}

#[test]
fn a_skipped_sequence_number_is_refused() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    let h1 = rig.head(1, None, &[1]);
    rig.send_head(&h1).expect("first");
    rig.put(&Rig::piece(2)).expect("2");
    let skipped = rig.head(3, Some(&id_of(&h1)), &[1, 2]);
    assert_eq!(status(rig.send_head(&skipped)), StatusCode::CONFLICT);
    // And the first head of a live must be number 1.
    let rig2 = Rig::new();
    rig2.started_with_init();
    rig2.put(&Rig::piece(1)).expect("1");
    let late = rig2.head(2, Some(&"a".repeat(64)), &[1]);
    assert_eq!(status(rig2.send_head(&late)), StatusCode::CONFLICT);
}

#[test]
fn a_head_that_names_another_previous_head_is_refused() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    let h1 = rig.head(1, None, &[1]);
    rig.send_head(&h1).expect("first");
    rig.put(&Rig::piece(2)).expect("2");
    let forked = rig.head(2, Some(&"b".repeat(64)), &[1, 2]);
    assert_eq!(status(rig.send_head(&forked)), StatusCode::CONFLICT);
}

#[test]
fn a_head_for_another_live_or_signed_by_another_key_is_refused() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    let other_live = rig.head_with(&rig.key, "live-test-9999", 1, None, false, &[1], NOW_S);
    assert_eq!(status(rig.send_head(&other_live)), StatusCode::BAD_REQUEST);
    let thief = Keys::generate();
    let other_key = rig.head_with(&thief, &rig.session, 1, None, false, &[1], NOW_S);
    assert_eq!(status(rig.send_head(&other_key)), StatusCode::FORBIDDEN);
    // The same through the signer check: a request signed by another key is not the live's.
    let good = rig.head(1, None, &[1]);
    let by_thief = rig.reg.head(
        rig.community(),
        &rig.session,
        &thief.public_key().to_bytes(),
        &good,
        NOW_MS,
    );
    assert_eq!(status(by_thief), StatusCode::FORBIDDEN);
}

#[test]
fn a_head_dated_outside_the_permission_is_refused() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    for at in [NOW_S - 10, NOW_S + 3_600, NOW_S - 5_000] {
        let text = rig.head_with(&rig.key, &rig.session, 1, None, false, &[1], at);
        assert_eq!(
            status(rig.send_head(&text)),
            StatusCode::UNAUTHORIZED,
            "{at}"
        );
    }
}

#[test]
fn a_head_cannot_name_a_piece_the_server_does_not_hold() {
    let rig = Rig::new();
    rig.started_with_init();
    // Piece 1 was never sent.
    let h1 = rig.head(1, None, &[1]);
    assert_eq!(status(rig.send_head(&h1)), StatusCode::CONFLICT);
    // Held under the wrong size is not held either.
    rig.put(&Rig::piece(1)).expect("1");
    let mut value = serde_json::from_str::<Value>(&rig.head(1, None, &[1])).expect("json");
    let mut content =
        serde_json::from_str::<Value>(value["content"].as_str().expect("content")).expect("c");
    content["pieces"][0]["parts"][0]["bytes"] = json!(Rig::piece(1).len() + 1);
    value["content"] = Value::String(content.to_string());
    // (Re-signed with the wrong size, so the signature is good and only the held bytes disagree.)
    let event = EventBuilder::new(Kind::from(24_401u16), content.to_string())
        .tags([Tag::parse(["d", SESSION]).expect("tag")])
        .custom_created_at(Timestamp::from(NOW_S))
        .sign_with_keys(&rig.key)
        .expect("sign");
    assert_eq!(
        status(rig.send_head(&serde_json::to_string(&event).expect("json"))),
        StatusCode::CONFLICT
    );
}

#[test]
fn a_head_cannot_name_an_opening_part_the_server_does_not_hold() {
    let rig = Rig::new();
    rig.start();
    // The piece cannot even be sent before the opening part; send another init so a piece is accepted, then name the
    // first one in the head.
    let sound = build::init(b"soun");
    rig.put(&sound).expect("another opening part");
    rig.put(&Rig::piece(1)).expect("piece");
    let h1 = rig.head(1, None, &[1]);
    assert_eq!(status(rig.send_head(&h1)), StatusCode::CONFLICT);
}

#[test]
fn a_sound_opening_part_does_not_stand_for_the_picture_track() {
    let rig = Rig::new();
    rig.start();
    // The head's first track is a picture whose opening part is, in fact, a sound track's.
    let rig = Rig {
        init: build::init(b"soun"),
        ..rig
    };
    rig.put(&rig.init).expect("init");
    rig.put(&Rig::piece(1)).expect("piece");
    let h1 = rig.head(1, None, &[1]);
    assert_eq!(status(rig.send_head(&h1)), StatusCode::CONFLICT);
}

#[test]
fn a_piece_numbered_otherwise_than_the_head_says_is_refused() {
    let rig = Rig::new();
    rig.started_with_init();
    // The bytes of piece 5 sent as piece 1 of the head.
    let five = Rig::piece(5);
    rig.put(&five).expect("five");
    let pieces = json!([{ "n": 1, "at": 0, "ms": 1000, "parts": [Rig::part(&five)] }]);
    let content = json!({
        "v": 1, "session": SESSION, "seq": 1, "previous": null, "pieceMs": 1000, "ended": false,
        "tracks": [{ "kind": "picture", "codec": "vp09.00.31.08", "width": 1280, "height": 720,
            "bitsPerSecond": 2_500_000, "init": Rig::part(&rig.init) }],
        "pieces": pieces,
    });
    let event = EventBuilder::new(Kind::from(24_401u16), content.to_string())
        .tags([Tag::parse(["d", SESSION]).expect("tag")])
        .custom_created_at(Timestamp::from(NOW_S))
        .sign_with_keys(&rig.key)
        .expect("sign");
    assert_eq!(
        status(rig.send_head(&serde_json::to_string(&event).expect("json"))),
        StatusCode::CONFLICT
    );
}

#[test]
fn a_head_may_add_one_piece_and_never_rewrite_or_go_back() {
    let rig = Rig::new();
    rig.started_with_init();
    for n in 1..=4 {
        rig.put(&Rig::piece(n)).expect("piece");
    }
    let h1 = rig.head(1, None, &[1, 2]);
    rig.send_head(&h1).expect("first");
    let jumped = rig.head(2, Some(&id_of(&h1)), &[1, 2, 3, 4]);
    assert_eq!(status(rig.send_head(&jumped)), StatusCode::CONFLICT);
    let back = rig.head(2, Some(&id_of(&h1)), &[1]);
    assert_eq!(status(rig.send_head(&back)), StatusCode::CONFLICT);
    let ok = rig.head(2, Some(&id_of(&h1)), &[1, 2, 3]);
    assert!(rig.send_head(&ok).is_ok());
}

#[test]
fn an_unknown_field_or_a_second_tag_makes_a_head_unreadable() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    let content = json!({
        "v": 1, "session": SESSION, "seq": 1, "previous": null, "pieceMs": 1000, "ended": false, "extra": 1,
        "tracks": [{ "kind": "picture", "codec": "vp09.00.31.08", "width": 1280, "height": 720,
            "bitsPerSecond": 2_500_000, "init": Rig::part(&rig.init) }],
        "pieces": [{ "n": 1, "at": 0, "ms": 1000, "parts": [Rig::part(&Rig::piece(1))] }],
    });
    let sign = |content: &Value, tags: Vec<Tag>| {
        let event = EventBuilder::new(Kind::from(24_401u16), content.to_string())
            .tags(tags)
            .custom_created_at(Timestamp::from(NOW_S))
            .sign_with_keys(&rig.key)
            .expect("sign");
        serde_json::to_string(&event).expect("json")
    };
    let d = || Tag::parse(["d", SESSION]).expect("tag");
    assert_eq!(
        status(rig.send_head(&sign(&content, vec![d()]))),
        StatusCode::BAD_REQUEST
    );
    let mut clean = content.clone();
    clean.as_object_mut().expect("object").remove("extra");
    let extra_tag = Tag::parse(["x", "y"]).expect("tag");
    assert_eq!(
        status(rig.send_head(&sign(&clean, vec![d(), extra_tag]))),
        StatusCode::BAD_REQUEST
    );
    assert!(rig.send_head(&sign(&clean, vec![d()])).is_ok());
}

#[test]
fn nothing_is_accepted_after_the_end_and_the_last_head_ends_the_live() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    let h1 = rig.head(1, None, &[1]);
    rig.send_head(&h1).expect("first");
    rig.put(&Rig::piece(2)).expect("2");
    let last = rig.head_with(
        &rig.key,
        &rig.session,
        2,
        Some(&id_of(&h1)),
        true,
        &[1, 2],
        NOW_S,
    );
    let accepted = rig.send_head(&last).expect("the last head");
    assert!(accepted.ended);
    // The live is over: heads, parts and requests are 410.
    rig.put(&Rig::piece(3)).expect_err("no more parts");
    assert_eq!(status(rig.put(&Rig::piece(3))), StatusCode::GONE);
    let next = rig.head(3, Some(&id_of(&last)), &[1, 2]);
    assert_eq!(status(rig.send_head(&next)), StatusCode::GONE);
    let me = rig.key.public_key().to_bytes();
    assert_eq!(
        status(
            rig.reg
                .admit_up(rig.community(), &rig.session, &me, NOW_S, NOW_MS)
        ),
        StatusCode::GONE
    );
    // The creator's retry of the very last head (the answer was lost) is still answered, not refused.
    assert!(rig.send_head(&last).expect("retry").duplicate);
    assert_eq!(
        rig.reg
            .snapshot(rig.community(), &rig.session)
            .expect("s")
            .state,
        "ended"
    );
}

// ── ending, reading, sweeping ─────────────────────────────────────────────────────────────────────────────────────

#[test]
fn end_is_idempotent_and_a_moderators_end_withdraws_the_pieces() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    let me = rig.key.public_key().to_bytes();
    let viewer = Keys::generate().public_key().to_bytes();
    let read = |at: u64| {
        rig.reg
            .read_part(
                rig.community(),
                &rig.session,
                &viewer,
                &hash_of(&Rig::piece(1)),
                NOW_MS + at,
            )
            .map(|(b, _)| b.len())
    };
    assert!(read(0).is_ok());
    let first = rig
        .reg
        .end(rig.community(), &rig.session, EndedBy::Moderator, NOW_MS)
        .expect("end");
    assert!(!first.already);
    assert_eq!(first.note, Note::Pending(0));
    let second = rig
        .reg
        .end(rig.community(), &rig.session, EndedBy::Creator, NOW_MS)
        .expect("again");
    assert!(second.already);
    assert_eq!(second.by, EndedBy::Moderator);
    assert_eq!(
        status(read(1_000)),
        StatusCode::GONE,
        "a moderator's End withdraws the pieces"
    );
    assert_eq!(status(rig.put(&Rig::piece(2))), StatusCode::GONE);
    assert_eq!(
        status(
            rig.reg
                .admit_up(rig.community(), &rig.session, &me, NOW_S, NOW_MS)
        ),
        StatusCode::GONE
    );
}

#[test]
fn a_creators_end_keeps_pieces_readable_until_the_live_is_forgotten_a_moderators_end_replaces_it() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    let viewer = Keys::generate().public_key().to_bytes();
    rig.reg
        .end(rig.community(), &rig.session, EndedBy::Creator, NOW_MS)
        .expect("end");
    assert!(rig
        .reg
        .read_part(
            rig.community(),
            &rig.session,
            &viewer,
            &hash_of(&Rig::piece(1)),
            NOW_MS
        )
        .is_ok());
    let upgraded = rig
        .reg
        .end(rig.community(), &rig.session, EndedBy::Moderator, NOW_MS)
        .expect("mod");
    assert!(upgraded.already);
    assert_eq!(upgraded.by, EndedBy::Moderator);
    assert_eq!(
        status(
            rig.reg
                .read_part(
                    rig.community(),
                    &rig.session,
                    &viewer,
                    &hash_of(&Rig::piece(1)),
                    NOW_MS + 1_000
                )
                .map(|(b, _)| b)
        ),
        StatusCode::GONE
    );
}

#[test]
fn reads_are_bounded_per_account_and_per_live_and_the_slot_comes_back() {
    let rig = Rig::with(Limits {
        reads_in_flight: 3,
        ..limits()
    });
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    let hash = hash_of(&Rig::piece(1));
    // Per account: 60 burst, then 20 a second.
    let one = Keys::generate().public_key().to_bytes();
    let mut ok = 0;
    for _ in 0..80 {
        if rig
            .reg
            .read_part(rig.community(), &rig.session, &one, &hash, NOW_MS)
            .is_ok()
        {
            ok += 1;
        }
    }
    assert_eq!(ok, 60);
    assert!(rig
        .reg
        .read_part(rig.community(), &rig.session, &one, &hash, NOW_MS + 1_000)
        .is_ok());
    // Per live: three at once, whoever asks.
    let held: Vec<_> = (0..3)
        .map(|_| {
            let who = Keys::generate().public_key().to_bytes();
            rig.reg
                .read_part(rig.community(), &rig.session, &who, &hash, NOW_MS)
                .expect("slot")
        })
        .collect();
    let late = Keys::generate().public_key().to_bytes();
    assert_eq!(
        status(
            rig.reg
                .read_part(rig.community(), &rig.session, &late, &hash, NOW_MS)
                .map(|(b, _)| b)
        ),
        StatusCode::TOO_MANY_REQUESTS
    );
    drop(held);
    assert!(rig
        .reg
        .read_part(rig.community(), &rig.session, &late, &hash, NOW_MS)
        .is_ok());
}

#[test]
fn the_restriction_check_is_due_every_five_seconds_and_retried_when_it_could_not_be_made() {
    let rig = Rig::new();
    rig.start();
    let due = |at: u64| {
        rig.reg
            .restriction_due(rig.community(), &rig.session, NOW_MS + at)
    };
    assert!(
        due(1_000).is_none(),
        "just started: it was checked at the start"
    );
    let account = rig.account.public_key().to_bytes();
    assert_eq!(due(5_000), Some((account, account)));
    assert!(
        due(6_000).is_none(),
        "taken: requests meanwhile do not each read it"
    );
    assert!(due(9_999).is_none());
    assert!(due(10_000).is_some());
    rig.reg.restriction_retry(rig.community(), &rig.session);
    assert!(
        due(10_001).is_some(),
        "a check that failed is tried again by the next request"
    );
}

#[test]
fn the_check_reads_the_member_that_admitted_an_agent() {
    let rig = Rig::new();
    rig.start();
    let owner = Keys::generate().public_key().to_bytes();
    rig.reg.set_principal(rig.community(), &rig.session, owner);
    let (account, principal) = rig
        .reg
        .restriction_due(rig.community(), &rig.session, NOW_MS + 5_000)
        .expect("due");
    assert_eq!(account, rig.account.public_key().to_bytes());
    assert_eq!(principal, owner);
}

#[test]
fn the_sweeper_ends_by_length_permission_and_quiet_and_forgets_later() {
    let l = limits();
    // Length.
    let rig = Rig::new();
    rig.start();
    assert!(rig.reg.sweep(NOW_MS + 60_000).is_empty());
    let swept = rig.reg.sweep(NOW_MS + l.max_length_ms);
    assert_eq!(swept.len(), 1);
    assert_eq!(swept[0].by, EndedBy::Length);
    assert!(swept[0].newly_ended);
    // The note stays owed until it is sent, and is not "new" the second time.
    let again = rig.reg.sweep(NOW_MS + l.max_length_ms + 5_000);
    assert_eq!(again.len(), 1);
    assert!(!again[0].newly_ended);
    rig.reg.note_sent(rig.community(), &rig.session);
    assert!(rig.reg.sweep(NOW_MS + l.max_length_ms + 10_000).is_empty());
    // ... and the live is forgotten ten minutes after it ended.
    assert!(rig.reg.snapshot(rig.community(), &rig.session).is_ok());
    rig.reg.sweep(NOW_MS + l.max_length_ms + l.forget_ms);
    assert_eq!(
        status(rig.reg.snapshot(rig.community(), &rig.session)),
        StatusCode::NOT_FOUND
    );

    // Permission: the window ends at NOW_S + 3600, with heads arriving all the time.
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    let h1 = rig.head(1, None, &[1]);
    rig.send_head(&h1).expect("head");
    let swept = rig.reg.sweep((NOW_S + 3_600) * 1000);
    assert_eq!(swept.first().map(|n| n.by), Some(EndedBy::KeyWindow));

    // Quiet: no head for 120 s (counted from the start when there is none, from the last head otherwise).
    let rig = Rig::new();
    rig.start();
    assert!(rig.reg.sweep(NOW_MS + 119_999).is_empty());
    assert_eq!(
        rig.reg.sweep(NOW_MS + 120_000).first().map(|n| n.by),
        Some(EndedBy::Quiet)
    );
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    rig.send_head(&rig.head(1, None, &[1]))
        .expect("head at NOW");
    assert!(rig.reg.sweep(NOW_MS + 119_000).is_empty());
    assert_eq!(
        rig.reg.sweep(NOW_MS + 120_000).first().map(|n| n.by),
        Some(EndedBy::Quiet)
    );
}

#[test]
fn a_note_that_cannot_be_sent_is_tried_a_bounded_number_of_times() {
    let rig = Rig::with(Limits {
        note_attempts: 3,
        ..limits()
    });
    rig.start();
    rig.reg
        .end(rig.community(), &rig.session, EndedBy::Moderator, NOW_MS)
        .expect("end");
    for _ in 0..2 {
        rig.reg.note_failed(rig.community(), &rig.session);
        assert_eq!(rig.reg.sweep(NOW_MS + 1_000).len(), 1, "still owed");
    }
    rig.reg.note_failed(rig.community(), &rig.session);
    assert!(
        rig.reg.sweep(NOW_MS + 1_000).is_empty(),
        "given up: viewers learn from the snapshot"
    );
}

#[test]
fn forgetting_a_live_gives_its_bytes_back() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("1");
    assert!(rig.reg.counts().1 > 0);
    rig.reg
        .end(rig.community(), &rig.session, EndedBy::Creator, NOW_MS)
        .expect("end");
    rig.reg.sweep(NOW_MS + 600_000);
    assert_eq!(rig.reg.counts(), (0, 0));
}

#[test]
fn the_pods_byte_budget_refuses_what_does_not_fit() {
    let rig = Rig::with(Limits {
        max_bytes: 2_000,
        max_live_bytes: 2_000,
        ..limits()
    });
    rig.started_with_init();
    let big = build::piece(1, 1, &vec![7u8; 2_000]);
    let refused = rig.reg.put(
        rig.community(),
        &rig.session,
        &hash_of(&big),
        Bytes::from(big),
        NOW_MS,
    );
    assert_eq!(status(refused), StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(
        rig.reg.counts().1,
        rig.init.len() as u64,
        "nothing of the refused piece is kept"
    );
}

/// Start a live for `account` under `name` with its own key, give it an opening part and one piece of `size` bytes.
fn live_with_bytes(rig: &Rig, account: &Keys, name: &str, size: usize) {
    rig.reg
        .start(
            &rig.tenant,
            name,
            rig.delegation_for(account, &Keys::generate(), NOW_S - 10, NOW_S + 3_600),
            2_500_000,
            1_000,
            NOW_MS,
        )
        .expect("start");
    for bytes in [rig.init.clone(), build::piece(1, 1, &vec![7u8; size])] {
        rig.reg
            .put(
                rig.community(),
                name,
                &hash_of(&bytes),
                Bytes::from(bytes),
                NOW_MS,
            )
            .expect("part");
    }
}

fn end(rig: &Rig, name: &str, at_ms: u64) {
    rig.reg
        .end(rig.community(), name, EndedBy::Creator, at_ms)
        .expect("end");
}

#[test]
fn an_ended_lives_bytes_give_way_to_a_live_that_is_running() {
    let rig = Rig::with(Limits {
        max_bytes: 2_000,
        max_live_bytes: 2_000,
        ..limits()
    });
    live_with_bytes(&rig, &Keys::generate(), "live-ended-0001", 1_500);
    end(&rig, "live-ended-0001", NOW_MS);
    // The first live's bytes fill the pod; the second could not start holding anything without giving them back.
    live_with_bytes(&rig, &Keys::generate(), "live-running-01", 1_500);
    assert_eq!(
        rig.reg.counts().1,
        (rig.init.len() + build::piece(1, 1, &vec![7u8; 1_500]).len()) as u64,
        "only the running live's bytes are held"
    );
    let snap = rig
        .reg
        .snapshot(rig.community(), "live-ended-0001")
        .expect("the ended live is still told to viewers");
    assert_eq!(snap.state, "ended");
}

#[test]
fn a_running_lives_bytes_are_never_given_up_for_another() {
    let init = build::init(b"vide").len() as u64;
    let piece_len = build::piece(1, 1, &vec![7u8; 1_500]).len() as u64;
    // Room for the first live and the second's opening part, not for the second's piece too.
    let rig = Rig::with(Limits {
        max_bytes: init + piece_len + init + 100,
        max_live_bytes: 10_000,
        ..limits()
    });
    live_with_bytes(&rig, &Keys::generate(), "live-running-01", 1_500);
    rig.reg
        .start(
            &rig.tenant,
            "live-running-02",
            rig.delegation_for(
                &Keys::generate(),
                &Keys::generate(),
                NOW_S - 10,
                NOW_S + 600,
            ),
            2_500_000,
            1_000,
            NOW_MS,
        )
        .expect("start");
    let piece = build::piece(1, 1, &vec![9u8; 1_500]);
    rig.reg
        .put(
            rig.community(),
            "live-running-02",
            &hash_of(&rig.init),
            Bytes::from(rig.init.clone()),
            NOW_MS,
        )
        .expect("opening part");
    // The opening part is small and fits; the piece after it does not, and the first live keeps everything it had.
    let big = rig.reg.put(
        rig.community(),
        "live-running-02",
        &hash_of(&piece),
        Bytes::from(piece),
        NOW_MS,
    );
    assert_eq!(status(big), StatusCode::TOO_MANY_REQUESTS);
    let me = Keys::generate().public_key().to_bytes();
    let first_piece = build::piece(1, 1, &vec![7u8; 1_500]);
    assert!(rig
        .reg
        .read_part(
            rig.community(),
            "live-running-01",
            &me,
            &hash_of(&first_piece),
            NOW_MS,
        )
        .is_ok());
}

#[test]
fn an_account_keeps_a_few_ended_lives_and_the_oldest_is_forgotten() {
    let rig = Rig::with(Limits {
        ended_per_account: 2,
        ..limits()
    });
    let account = Keys::generate();
    for (i, name) in ["live-loop-0001", "live-loop-0002"].iter().enumerate() {
        live_with_bytes(&rig, &account, name, 500);
        end(&rig, name, NOW_MS + i as u64);
    }
    // Both are ended and held. Starting a third makes room: the account keeps one ended live beside the new one.
    live_with_bytes(&rig, &account, "live-loop-0003", 500);
    assert_eq!(
        status(rig.reg.snapshot(rig.community(), "live-loop-0001")),
        StatusCode::NOT_FOUND
    );
    for kept in ["live-loop-0002", "live-loop-0003"] {
        assert!(rig.reg.snapshot(rig.community(), kept).is_ok(), "{kept}");
    }
    // Another account's ended live is not touched by this account's churn.
    let other = Keys::generate();
    live_with_bytes(&rig, &other, "live-other-0001", 500);
    end(&rig, "live-other-0001", NOW_MS);
    end(&rig, "live-loop-0003", NOW_MS + 5);
    live_with_bytes(&rig, &account, "live-loop-0004", 500);
    assert!(rig.reg.snapshot(rig.community(), "live-other-0001").is_ok());
}

#[test]
fn ended_lives_are_held_only_up_to_the_pods_entry_cap() {
    let rig = Rig::with(Limits {
        max_lives: 2,
        max_entries: 3,
        ended_per_account: 100,
        ..limits()
    });
    for (i, name) in ["live-pod-000001", "live-pod-000002", "live-pod-000003"]
        .iter()
        .enumerate()
    {
        live_with_bytes(&rig, &Keys::generate(), name, 500);
        end(&rig, name, NOW_MS + i as u64);
    }
    live_with_bytes(&rig, &Keys::generate(), "live-pod-000004", 500);
    assert_eq!(
        status(rig.reg.snapshot(rig.community(), "live-pod-000001")),
        StatusCode::NOT_FOUND,
        "the oldest ended live made room"
    );
    assert!(rig.reg.snapshot(rig.community(), "live-pod-000002").is_ok());
}

#[test]
fn a_final_head_whose_publish_failed_leaves_the_relays_note_owed() {
    let rig = Rig::new();
    rig.started_with_init();
    rig.put(&Rig::piece(1)).expect("piece");
    let last = rig.head_with(&rig.key, &rig.session, 1, None, true, &[1], NOW_S);
    let accepted = rig.send_head(&last).expect("final head");
    assert!(accepted.ended);
    assert!(
        rig.reg.sweep(NOW_MS).is_empty(),
        "the head says it itself: nothing is owed while it went out"
    );
    rig.reg.note_owed(rig.community(), &rig.session);
    let owed = rig.reg.sweep(NOW_MS);
    assert_eq!(owed.len(), 1);
    assert_eq!(owed[0].by, EndedBy::Creator);
    rig.reg.note_sent(rig.community(), &rig.session);
    assert!(rig.reg.sweep(NOW_MS).is_empty(), "once sent, no more");
    // A note that was sent, or given up on, is not made owed again.
    rig.reg.note_owed(rig.community(), &rig.session);
    assert!(rig.reg.sweep(NOW_MS).is_empty());
}

// ── what the page's own code makes ────────────────────────────────────────────────────────────────────────────────

/// A short live made by the page's code (muxer, head signer, permission signer), shared with the page's own tests
/// (`packages/creaton-core/src/storage/live-fixture.test.mjs`): the two sides are checked against each other's bytes.
const FIXTURE: &str =
    include_str!("../../../../../packages/creaton-core/src/storage/live-fixture.json");

#[test]
fn a_live_made_by_the_pages_own_code_is_accepted_end_to_end() {
    let fixture: Value = serde_json::from_str(FIXTURE).expect("fixture");
    let text = |name: &str| fixture[name].as_str().expect(name).to_owned();
    let now_s = fixture["now"].as_u64().expect("now");
    let now_ms = now_s * 1000;
    let session = text("session");
    let key = nostr::PublicKey::from_hex(&text("sessionKey")).expect("key");
    let account = nostr::PublicKey::from_hex(&text("accountKey")).expect("account");
    let auth: Vec<String> = serde_json::from_value(fixture["delegation"].clone()).expect("auth");
    let delegation = delegation::check(&auth, &text("sessionKey"), &account, now_s, 7_200)
        .expect("the page's permission is accepted by the relay's check");

    let reg = Registry::new(limits());
    let tenant = tenant(1);
    reg.start(&tenant, &session, delegation, 2_500_000, 1_000, now_ms)
        .expect("start");
    let community = tenant.community();
    let files = fixture["files"].as_object().expect("files");
    // Opening parts first, then the pieces, in the order the page sends them.
    let mut names: Vec<&String> = files.keys().collect();
    let sound = text("soundInit");
    names.sort_by_key(|hash| {
        let bytes = hex::decode(files[*hash].as_str().expect("hex")).expect("bytes");
        match super::fragment::classify(&bytes).expect("classify") {
            super::fragment::Part::Init(_) => 0,
            super::fragment::Part::Piece(n) => n,
        }
    });
    for hash in names {
        let bytes = hex::decode(files[hash].as_str().expect("hex")).expect("bytes");
        let at = now_ms + 1;
        // The sound opening part is a second track's: the relay holds it too (it is checked by shape, not named yet).
        let stored = reg
            .put(community, &session, hash, Bytes::from(bytes), at)
            .unwrap_or_else(|e| panic!("{hash} ({}): {e:?}", hash == &sound));
        assert!(!stored.duplicate);
    }
    let signer = key.to_bytes();
    for head in fixture["heads"].as_array().expect("heads") {
        let head = head.as_str().expect("head");
        reg.head(community, &session, &signer, head, now_ms)
            .unwrap_or_else(|e| panic!("head refused: {e:?}"));
    }
    let last = text("lastHead");
    assert!(
        reg.head(community, &session, &signer, &last, now_ms)
            .expect("last")
            .ended
    );
    assert_eq!(
        reg.snapshot(community, &session).expect("snapshot").state,
        "ended"
    );
}

#[test]
fn a_live_holds_only_so_many_opening_parts_and_a_repeat_costs_nothing() {
    let rig = Rig::new();
    rig.start();
    let max = limits().max_inits;
    let inits: Vec<Vec<u8>> = (0..=max as u8)
        .map(|n| build::init_tagged(b"vide", n))
        .collect();
    for init in &inits[..max] {
        rig.put(init).expect("an opening part under the limit");
    }
    assert_eq!(status(rig.put(&inits[max])), StatusCode::CONFLICT);
    // The same part again is a repeat, not another part.
    assert!(rig.put(&inits[0]).expect("a repeat").duplicate);
}

#[test]
fn a_picture_opening_part_does_not_stand_for_the_sound_track() {
    let rig = Rig::new();
    rig.started_with_init();
    let sound_init = build::init(b"soun");
    rig.put(&sound_init).expect("sound init");
    let picture_piece = Rig::piece(1);
    let sound_piece = build::piece(1, 1, b"frames of sound 1");
    rig.put(&picture_piece).expect("picture piece");
    rig.put(&sound_piece).expect("sound piece");
    let head = |sound_track_init: &[u8], seq: u64| {
        let content = json!({
            "v": 1, "session": SESSION, "seq": seq, "previous": null, "pieceMs": 1000, "ended": false,
            "tracks": [
                { "kind": "picture", "codec": "vp09.00.31.08", "width": 1280, "height": 720,
                  "bitsPerSecond": 2_500_000, "init": Rig::part(&rig.init) },
                { "kind": "sound", "codec": "opus", "width": 0, "height": 0,
                  "bitsPerSecond": 64_000, "init": Rig::part(sound_track_init) },
            ],
            "pieces": [{ "n": 1, "at": 0, "ms": 1000,
                "parts": [Rig::part(&picture_piece), Rig::part(&sound_piece)] }],
        });
        let event = EventBuilder::new(Kind::from(24_401u16), content.to_string())
            .tags([Tag::parse(["d", SESSION]).expect("tag")])
            .custom_created_at(Timestamp::from(NOW_S))
            .sign_with_keys(&rig.key)
            .expect("sign");
        serde_json::to_string(&event).expect("json")
    };
    // The sound track names the picture's opening part: refused. Naming its own: accepted (so only the lie was at fault).
    assert_eq!(
        status(rig.send_head(&head(&rig.init, 1))),
        StatusCode::CONFLICT
    );
    assert!(rig.send_head(&head(&sound_init, 1)).is_ok());
}
