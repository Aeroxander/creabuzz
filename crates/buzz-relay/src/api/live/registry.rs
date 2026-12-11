//! The lives this server holds, their rules and their limits. Pure: no network, no database, no clock of its own (every
//! call is given `now_ms`, milliseconds since the Unix epoch), so each rule is a plain test.
//!
//! One live is a delegation (who may speak for whom, until when), the opening parts of its tracks, a ring of the newest
//! pieces, the newest head, and the budgets that bound what its creator may send. Lives are keyed by *(community,
//! session name)*: a name is unique only inside one community, and community B can never reach community A's live.
//!
//! Everything is bounded (docs/next-version/LIVE-VIDEO.md, 3.15, items 3, 6 and 7): lives per pod, bytes per pod and per
//! live, a ring of the newest 180 parts (never one the newest head names), requests and bytes a second per live, uploads
//! and reads in flight, a length cap, and a sweeper's clock for a live that goes quiet or runs past its permission.
//! Memory only; the append log with a 24-hour TTL waits for the step that has a reader for it.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use buzz_core::{tenant::CommunityId, TenantContext};
use bytes::Bytes;
use sha2::{Digest, Sha256};

use super::config::LiveConfig;
use super::delegation::Delegation;
use super::fragment::{self, Handler, Part};
use super::head::{self, Head};
use super::refusal::Refusal;

/// How lives end, for the note viewers get and for the counter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EndedBy {
    /// The creator (the last head, or the end route).
    Creator,
    /// A moderator or admin pressed End.
    Moderator,
    /// The creator's account was banned or timed out.
    Restricted,
    /// The live reached its longest length.
    Length,
    /// The permission ran out and was not renewed.
    KeyWindow,
    /// No head for too long.
    Quiet,
}

impl EndedBy {
    /// The word in the note and on the counter.
    pub fn label(self) -> &'static str {
        match self {
            Self::Creator => "creator",
            Self::Moderator => "moderator",
            Self::Restricted => "restricted",
            Self::Length => "length",
            Self::KeyWindow => "key_window",
            Self::Quiet => "quiet",
        }
    }

    /// Whether pieces stop being served once a live ended this way: what a moderator or a restriction ended is not
    /// handed out any more.
    fn withdraws_reads(self) -> bool {
        matches!(self, Self::Moderator | Self::Restricted)
    }
}

/// Whether viewers have been told a live ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Note {
    /// The last head said so itself.
    NotNeeded,
    /// The relay's "live ended" note is still to be published (retried by the sweeper, a bounded number of times).
    Pending(u32),
    /// Published.
    Sent,
    /// Given up after the bounded retries; viewers learn from the snapshot.
    GaveUp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Running,
    Ended { by: EndedBy, at_ms: u64, note: Note },
}

/// Every limit, from the settings and the design's fixed numbers.
#[derive(Debug, Clone, PartialEq)]
pub struct Limits {
    /// Lives running at once.
    pub max_lives: usize,
    /// Bytes for all lives together.
    pub max_bytes: u64,
    /// Bytes for one live.
    pub max_live_bytes: u64,
    /// Parts in a live's ring.
    pub ring_parts: usize,
    /// The longest permission window, seconds.
    pub key_max_secs: u64,
    /// The most declared bits a second.
    pub max_bps: u64,
    /// The longest a live may run, milliseconds.
    pub max_length_ms: u64,
    /// A live with no head for this long ends, milliseconds.
    pub quiet_ms: u64,
    /// An ended live is forgotten after this long, milliseconds.
    pub forget_ms: u64,
    /// Uploads running at once for one live.
    pub uploads_in_flight: usize,
    /// Reads running at once for one live.
    pub reads_in_flight: usize,
    /// Requests a second from the creator's key.
    pub up_requests_per_sec: f64,
    /// Piece reads a second per account.
    pub read_per_sec: f64,
    /// ... and the burst.
    pub read_burst: f64,
    /// How often an account's restriction is read again for a live, milliseconds.
    pub restriction_ms: u64,
    /// Opening parts per live.
    pub max_inits: usize,
    /// Accounts with a read bucket at once.
    pub max_read_buckets: usize,
    /// Tries to publish the ended note.
    pub note_attempts: u32,
    /// Lives held at once, ended ones included (an ended live is kept for catch-up until it is forgotten).
    pub max_entries: usize,
    /// Ended lives held for one account: starting another forgets that account's oldest.
    pub ended_per_account: usize,
}

impl Limits {
    /// The limits for these settings.
    pub fn from_config(config: &LiveConfig) -> Self {
        Self {
            max_lives: config.max_lives,
            max_bytes: config.max_bytes,
            max_live_bytes: config.max_live_bytes,
            ring_parts: 180,
            key_max_secs: config.key_max_secs,
            max_bps: config.max_bps,
            max_length_ms: config.max_length_secs * 1000,
            quiet_ms: 120_000,
            forget_ms: 600_000,
            uploads_in_flight: 4,
            reads_in_flight: 64,
            up_requests_per_sec: 8.0,
            read_per_sec: 20.0,
            read_burst: 60.0,
            restriction_ms: 5_000,
            max_inits: 4,
            max_read_buckets: 10_000,
            note_attempts: 12,
            max_entries: config.max_lives.saturating_mul(4),
            ended_per_account: 4,
        }
    }
}

/// A token bucket: `rate` a second, at most `burst` held.
#[derive(Debug, Clone)]
struct Bucket {
    tokens: f64,
    at_ms: u64,
    rate: f64,
    burst: f64,
}

impl Bucket {
    fn new(rate: f64, burst: f64, now_ms: u64) -> Self {
        Self {
            tokens: burst,
            at_ms: now_ms,
            rate,
            burst,
        }
    }

    fn take(&mut self, n: f64, now_ms: u64) -> bool {
        let passed = now_ms.saturating_sub(self.at_ms) as f64 / 1000.0;
        self.tokens = (self.tokens + passed * self.rate).min(self.burst);
        self.at_ms = self.at_ms.max(now_ms);
        if self.tokens >= n {
            self.tokens -= n;
            true
        } else {
            false
        }
    }
}

#[derive(Debug)]
struct InitPart {
    bytes: Bytes,
    handler: Handler,
}

#[derive(Debug)]
struct RingPart {
    hash: String,
    bytes: Bytes,
    number: u32,
}

#[derive(Debug)]
struct Live {
    tenant: TenantContext,
    account: [u8; 32],
    /// Whose membership admitted the account: the account itself, or the owner an agent acts for.
    principal: [u8; 32],
    delegation: Delegation,
    bps: u64,
    piece_ms: u32,
    started_ms: u64,
    state: State,
    head: Option<Head>,
    last_head_ms: u64,
    inits: HashMap<String, InitPart>,
    inits_bytes: u64,
    ring: VecDeque<RingPart>,
    ring_bytes: u64,
    bytes_bucket: Bucket,
    request_bucket: Bucket,
    uploads: usize,
    reads: usize,
    last_check_ms: u64,
}

impl Live {
    fn held(&self) -> u64 {
        self.inits_bytes + self.ring_bytes
    }

    fn running(&self) -> bool {
        matches!(self.state, State::Running)
    }

    /// Hashes the newest head names: never evicted from the ring.
    fn named(&self) -> HashSet<&str> {
        self.head
            .iter()
            .flat_map(|h| h.content.pieces.iter())
            .flat_map(|piece| piece.parts.iter())
            .map(|part| part.hash.as_str())
            .collect()
    }
}

#[derive(Default)]
struct Inner {
    lives: HashMap<(CommunityId, String), Live>,
    total_bytes: u64,
    reads: HashMap<(CommunityId, [u8; 32]), Bucket>,
}

/// The lives of one process.
pub struct Registry {
    limits: Limits,
    inner: Mutex<Inner>,
}

/// What `start` did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Started {
    /// True when this renewed a live that was already running.
    pub renewed: bool,
    /// When the permission ends, seconds.
    pub expires_at: u64,
    /// When the live must end at the latest, milliseconds.
    pub ends_at_ms: u64,
}

/// What a head did.
#[derive(Debug, Clone)]
pub struct HeadAccepted {
    /// The signed event to publish.
    pub event: nostr::Event,
    /// True when the very same head was held already (a retry): publish it again, change nothing.
    pub duplicate: bool,
    /// True when it is the last head.
    pub ended: bool,
}

/// What a part upload did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stored {
    /// Whether it is an opening part (otherwise a piece).
    pub init: bool,
    /// True when the server already held it.
    pub duplicate: bool,
}

/// What the end route did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ended {
    /// True when the live had already ended before this call.
    pub already: bool,
    /// How it ended (a moderator's End replaces a creator's).
    pub by: EndedBy,
    /// Whether viewers still have to be told.
    pub note: Note,
}

/// A live ended by the sweeper or by a moderator whose note is still to be published.
#[derive(Debug, Clone)]
pub struct PendingNote {
    /// The community the note goes to.
    pub tenant: TenantContext,
    /// The live's name.
    pub session: String,
    /// How it ended.
    pub by: EndedBy,
    /// True when this very sweep ended it (for the counter).
    pub newly_ended: bool,
}

/// What a viewer is told about a live.
#[derive(Debug, Clone)]
pub struct Snapshot {
    /// `live` or `ended`.
    pub state: &'static str,
    /// How it ended, when it did.
    pub ended_by: Option<EndedBy>,
    /// The account that is live.
    pub account: [u8; 32],
    /// The key the heads are signed with.
    pub key: [u8; 32],
    /// The permission, four strings as JSON.
    pub tag: String,
    /// When the permission ends, seconds.
    pub expires_at: u64,
    /// The newest head.
    pub head: Option<nostr::Event>,
    /// The newest head's id.
    pub head_id: Option<String>,
}

/// A running upload: the slot is given back when this is dropped, however the request ends.
pub struct UploadSlot {
    registry: Arc<Registry>,
    key: (CommunityId, String),
}

impl Drop for UploadSlot {
    fn drop(&mut self) {
        let mut inner = self.registry.lock();
        if let Some(live) = inner.lives.get_mut(&self.key) {
            live.uploads = live.uploads.saturating_sub(1);
        }
    }
}

/// A running read: the slot is given back when this is dropped (when the response is fully sent or the client left).
pub struct ReadSlot {
    registry: Arc<Registry>,
    key: (CommunityId, String),
}

impl Drop for ReadSlot {
    fn drop(&mut self) {
        let mut inner = self.registry.lock();
        if let Some(live) = inner.lives.get_mut(&self.key) {
            live.reads = live.reads.saturating_sub(1);
        }
    }
}

fn no_such_live() -> Refusal {
    Refusal::not_found("There is no live with that name here.")
}

fn ended_words() -> Refusal {
    Refusal::gone("This live has ended.")
}

/// A part's name: the SHA-256 of its bytes. Computed outside any lock.
pub fn hash_of(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

impl Registry {
    /// A registry with these limits.
    pub fn new(limits: Limits) -> Arc<Self> {
        Arc::new(Self {
            limits,
            inner: Mutex::new(Inner::default()),
        })
    }

    /// The limits.
    pub fn limits(&self) -> &Limits {
        &self.limits
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn live<'a>(
        inner: &'a mut Inner,
        community: CommunityId,
        session: &str,
    ) -> Result<&'a mut Live, Refusal> {
        inner
            .lives
            .get_mut(&(community, session.to_owned()))
            .ok_or_else(no_such_live)
    }

    /// Start a live, or renew the permission of one that is running (same name, same account).
    pub fn start(
        &self,
        tenant: &TenantContext,
        session: &str,
        delegation: Delegation,
        bps: u64,
        piece_ms: u32,
        now_ms: u64,
    ) -> Result<Started, Refusal> {
        if !head::is_session_name(session) {
            return Err(Refusal::bad(
                "A live's name is 8 to 64 letters, digits and dashes.",
            ));
        }
        if bps == 0 || bps > self.limits.max_bps {
            return Err(Refusal::bad(format!(
                "A live may use at most {} bits a second.",
                self.limits.max_bps
            )));
        }
        if !(head::MIN_PIECE_MS..=head::MAX_PIECE_MS).contains(&piece_ms) {
            return Err(Refusal::bad("The length of a piece is out of range."));
        }
        let community = tenant.community();
        let name = (community, session.to_owned());
        let mut inner = self.lock();
        let key_taken = inner
            .lives
            .iter()
            .any(|(other, live)| *other != name && live.delegation.key == delegation.key);
        if key_taken {
            return Err(Refusal::conflict(
                "That key is already used by another live.",
            ));
        }
        if let Some(live) = inner.lives.get_mut(&name) {
            if live.account != delegation.account {
                return Err(Refusal::conflict("That live name is already taken."));
            }
            if !live.running() {
                return Err(ended_words());
            }
            if live.bps != bps || live.piece_ms != piece_ms {
                return Err(Refusal::conflict(
                    "A live's rate and piece length cannot change when its permission is renewed.",
                ));
            }
            // A renewal changes who may sign and until when. It never moves the live's end.
            let expires_at = delegation.t1;
            live.delegation = delegation;
            return Ok(Started {
                renewed: true,
                expires_at,
                ends_at_ms: live.started_ms + self.limits.max_length_ms,
            });
        }
        let account_live = inner.lives.iter().any(|((c, _), live)| {
            *c == community && live.running() && live.account == delegation.account
        });
        if account_live {
            return Err(Refusal::conflict(
                "You are already live. End that live before starting another.",
            ));
        }
        let running = inner.lives.values().filter(|live| live.running()).count();
        if running >= self.limits.max_lives {
            return Err(Refusal::busy(
                "This server has as many lives running as it can hold. Try again later.",
            ));
        }
        // Ended lives are held for catch-up, never without bound: an account keeps a few, the server keeps a few times
        // as many as it runs, and the oldest are forgotten to make room for this one.
        let account = delegation.account;
        let kept = self.limits.ended_per_account.saturating_sub(1);
        while inner
            .lives
            .iter()
            .filter(|((c, _), live)| *c == community && !live.running() && live.account == account)
            .count()
            > kept
            && Self::forget_oldest_ended(&mut inner, |live| {
                live.account == account && live.tenant.community() == community
            })
        {}
        while inner.lives.len() >= self.limits.max_entries {
            if !Self::forget_oldest_ended(&mut inner, |_| true) {
                return Err(Refusal::busy(
                    "This server has as many lives as it can hold. Try again later.",
                ));
            }
        }
        let rate = self.limits.max_bps.min(bps) as f64 * 1.5 / 8.0;
        let burst = (rate * f64::from(piece_ms) / 1000.0 * 2.0).max(128.0 * 1024.0);
        let expires_at = delegation.t1;
        let live = Live {
            tenant: tenant.clone(),
            account: delegation.account,
            principal: delegation.account,
            delegation,
            bps,
            piece_ms,
            started_ms: now_ms,
            state: State::Running,
            head: None,
            last_head_ms: now_ms,
            inits: HashMap::new(),
            inits_bytes: 0,
            ring: VecDeque::new(),
            ring_bytes: 0,
            bytes_bucket: Bucket::new(rate, burst, now_ms),
            request_bucket: Bucket::new(
                self.limits.up_requests_per_sec,
                self.limits.up_requests_per_sec * 2.0,
                now_ms,
            ),
            uploads: 0,
            reads: 0,
            last_check_ms: now_ms,
        };
        inner.lives.insert(name, live);
        Ok(Started {
            renewed: false,
            expires_at,
            ends_at_ms: now_ms + self.limits.max_length_ms,
        })
    }

    /// The first checks of a request signed by a live's key, before any body is read: the live exists here, the
    /// signer is its key, it has not ended, the request's own time is inside the permission, and the live's request
    /// budget has room.
    pub fn admit_up(
        &self,
        community: CommunityId,
        session: &str,
        signer: &[u8; 32],
        created_at: u64,
        now_ms: u64,
    ) -> Result<(), Refusal> {
        let mut inner = self.lock();
        let live = Self::live(&mut inner, community, session)?;
        if live.delegation.key != *signer {
            return Err(Refusal::forbidden(
                "That request is not signed by this live's key.",
            ));
        }
        if !live.running() {
            return Err(ended_words());
        }
        if !live.delegation.covers(created_at) {
            return Err(Refusal::unauthorized(
                "The permission for this live does not cover this time. Renew it, and check that this device's clock is right.",
            ));
        }
        if !live.request_bucket.take(1.0, now_ms) {
            return Err(Refusal::busy("Too many requests for this live. Slow down."));
        }
        Ok(())
    }

    /// Take one of the live's upload slots.
    pub fn begin_upload(
        self: &Arc<Self>,
        community: CommunityId,
        session: &str,
    ) -> Result<UploadSlot, Refusal> {
        let mut inner = self.lock();
        let live = Self::live(&mut inner, community, session)?;
        if live.uploads >= self.limits.uploads_in_flight {
            return Err(Refusal::busy(
                "This live already has as many uploads running as it may.",
            ));
        }
        live.uploads += 1;
        Ok(UploadSlot {
            registry: Arc::clone(self),
            key: (community, session.to_owned()),
        })
    }

    /// Keep an uploaded part. `hash` is the name in the path; the bytes must hash to it, be one of the two shapes a
    /// part can have, and fit the live's byte budget and ring.
    pub fn put(
        &self,
        community: CommunityId,
        session: &str,
        hash: &str,
        body: Bytes,
        now_ms: u64,
    ) -> Result<Stored, Refusal> {
        if hash_of(&body) != hash {
            return Err(Refusal::bad(
                "The bytes do not match the name they were sent under.",
            ));
        }
        if body.len() as u64 > u64::from(head::MAX_PART_BYTES) {
            return Err(Refusal::too_big("That part is too big."));
        }
        let part = fragment::classify(&body)
            .map_err(|why| Refusal::bad(format!("That is not a part of a live: {why}.")))?;
        let len = body.len() as u64;
        let mut guard = self.lock();
        let inner = &mut *guard;
        let key = (community, session.to_owned());
        {
            let live = inner.lives.get_mut(&key).ok_or_else(no_such_live)?;
            if !live.running() {
                return Err(ended_words());
            }
            if !live.bytes_bucket.take(len as f64, now_ms) {
                return Err(Refusal::busy(
                    "This live is sending faster than the rate it declared.",
                ));
            }
        }
        // Lives that ended keep their bytes only for catch-up: a live that is running has the first claim on the budget.
        Self::reclaim_ended(inner, len, self.limits.max_bytes);
        let live = inner.lives.get_mut(&key).ok_or_else(no_such_live)?;
        match part {
            Part::Init(handler) => {
                if live.inits.contains_key(hash) {
                    return Ok(Stored {
                        init: true,
                        duplicate: true,
                    });
                }
                if live.inits.len() >= self.limits.max_inits {
                    return Err(Refusal::conflict(
                        "This live has as many opening parts as it may.",
                    ));
                }
                if inner.total_bytes + len > self.limits.max_bytes
                    || live.held() + len > self.limits.max_live_bytes
                {
                    return Err(Refusal::busy("This server cannot hold more of this live."));
                }
                live.inits.insert(
                    hash.to_owned(),
                    InitPart {
                        bytes: body,
                        handler,
                    },
                );
                live.inits_bytes += len;
                inner.total_bytes += len;
                Ok(Stored {
                    init: true,
                    duplicate: false,
                })
            }
            Part::Piece(number) => {
                if live.inits.is_empty() {
                    return Err(Refusal::conflict(
                        "Send the opening part before the first piece.",
                    ));
                }
                if live.ring.iter().any(|held| held.hash == hash) {
                    return Ok(Stored {
                        init: false,
                        duplicate: true,
                    });
                }
                live.ring.push_back(RingPart {
                    hash: hash.to_owned(),
                    bytes: body,
                    number,
                });
                live.ring_bytes += len;
                inner.total_bytes += len;
                let freed = Self::evict(live, self.limits.ring_parts, self.limits.max_live_bytes);
                inner.total_bytes = inner.total_bytes.saturating_sub(freed);
                let over_live = live.ring.len() > self.limits.ring_parts
                    || live.held() > self.limits.max_live_bytes;
                if over_live || inner.total_bytes > self.limits.max_bytes {
                    // Nothing more can be dropped (every older part is one the newest head names, or the server is
                    // full): the new part is the one refused.
                    if let Some(back) = live.ring.pop_back() {
                        let size = back.bytes.len() as u64;
                        live.ring_bytes = live.ring_bytes.saturating_sub(size);
                        inner.total_bytes = inner.total_bytes.saturating_sub(size);
                    }
                    return Err(Refusal::busy("This server cannot hold more of this live."));
                }
                Ok(Stored {
                    init: false,
                    duplicate: false,
                })
            }
        }
    }

    /// Give back the bytes of ended lives, oldest ended first, until `need` more bytes fit in `max`. An ended live keeps
    /// its entry (its state and last head are still told to viewers) but loses its opening parts and ring.
    fn reclaim_ended(inner: &mut Inner, need: u64, max: u64) {
        while inner.total_bytes.saturating_add(need) > max {
            let oldest = inner
                .lives
                .iter()
                .filter_map(|(key, live)| match live.state {
                    State::Ended { at_ms, .. } if live.held() > 0 => Some((at_ms, key.clone())),
                    _ => None,
                })
                .min();
            let Some((_, key)) = oldest else {
                break;
            };
            if let Some(live) = inner.lives.get_mut(&key) {
                let freed = live.held();
                live.inits.clear();
                live.inits_bytes = 0;
                live.ring.clear();
                live.ring_bytes = 0;
                inner.total_bytes = inner.total_bytes.saturating_sub(freed);
            }
        }
    }

    /// Forget one ended live outright: the oldest of those for which `choose` says yes. Returns whether one went.
    fn forget_oldest_ended(inner: &mut Inner, choose: impl Fn(&Live) -> bool) -> bool {
        let oldest = inner
            .lives
            .iter()
            .filter_map(|(key, live)| match live.state {
                State::Ended { at_ms, .. } if choose(live) => Some((at_ms, key.clone())),
                _ => None,
            })
            .min();
        let Some((_, key)) = oldest else {
            return false;
        };
        if let Some(live) = inner.lives.remove(&key) {
            inner.total_bytes = inner.total_bytes.saturating_sub(live.held());
        }
        true
    }

    /// Drop the oldest parts the newest head does not name until the ring fits. Returns the bytes freed.
    fn evict(live: &mut Live, max_parts: usize, max_bytes: u64) -> u64 {
        let mut freed = 0;
        while live.ring.len() > max_parts || live.held() > max_bytes {
            let at = {
                let named = live.named();
                live.ring
                    .iter()
                    .position(|part| !named.contains(part.hash.as_str()))
            };
            // The newest part is the one just added: it goes last.
            let Some(at) = at.filter(|at| *at + 1 < live.ring.len()) else {
                break;
            };
            if let Some(gone) = live.ring.remove(at) {
                let size = gone.bytes.len() as u64;
                live.ring_bytes = live.ring_bytes.saturating_sub(size);
                freed += size;
            }
        }
        freed
    }

    /// Take a head from the creator's page: read it, check it against the delegation, the chain and what the server
    /// holds, and keep it as the newest.
    pub fn head(
        &self,
        community: CommunityId,
        session: &str,
        signer: &[u8; 32],
        text: &str,
        now_ms: u64,
    ) -> Result<HeadAccepted, Refusal> {
        let mut inner = self.lock();
        let live = Self::live(&mut inner, community, session)?;
        if live.delegation.key != *signer {
            return Err(Refusal::forbidden(
                "That request is not signed by this live's key.",
            ));
        }
        let next = head::read(text, session, &live.delegation.key)?;
        // The very same head again (the page's retry after an answer was lost) changes nothing, even after the last one.
        if live.head.as_ref().is_some_and(|held| held.id == next.id) {
            return Ok(HeadAccepted {
                event: next.event,
                duplicate: true,
                ended: next.content.ended,
            });
        }
        if !live.running() {
            return Err(ended_words());
        }
        if !live.delegation.covers(next.event.created_at.as_secs()) {
            return Err(Refusal::unauthorized(
                "That head is dated outside the permission for this live.",
            ));
        }
        head::check_next(live.head.as_ref(), &next)?;
        Self::check_held(live, &next)?;
        let Some(newest) = next.content.pieces.last() else {
            return Err(Refusal::bad("That head names no pieces."));
        };
        if newest.at + u64::from(newest.ms) > self.limits.max_length_ms {
            return Err(Refusal::gone("This live has reached its longest length."));
        }
        let ended = next.content.ended;
        let event = next.event.clone();
        live.head = Some(next);
        live.last_head_ms = now_ms;
        if ended {
            live.state = State::Ended {
                by: EndedBy::Creator,
                at_ms: now_ms,
                note: Note::NotNeeded,
            };
        }
        Ok(HeadAccepted {
            event,
            duplicate: false,
            ended,
        })
    }

    /// A head cannot name bytes the server does not hold: the opening parts (with their sizes and what track they are)
    /// and the newest piece's parts (with their sizes and number).
    fn check_held(live: &Live, next: &Head) -> Result<(), Refusal> {
        for track in &next.content.tracks {
            let held = live.inits.get(&track.init.hash).filter(|held| {
                held.bytes.len() as u64 == u64::from(track.init.bytes)
                    && match held.handler {
                        Handler::Picture => track.kind == "picture",
                        Handler::Sound => track.kind == "sound",
                    }
            });
            if held.is_none() {
                return Err(Refusal::conflict(
                    "The server does not hold the opening part that head names.",
                ));
            }
        }
        let Some(newest) = next.content.pieces.last() else {
            return Err(Refusal::bad("That head names no pieces."));
        };
        for part in &newest.parts {
            let held = live.ring.iter().find(|held| held.hash == part.hash);
            match held {
                Some(held)
                    if held.bytes.len() as u64 == u64::from(part.bytes)
                        && held.number == newest.n => {}
                _ => {
                    return Err(Refusal::conflict(
                        "The server does not hold the piece that head names. Send the piece first.",
                    ))
                }
            }
        }
        Ok(())
    }

    /// A viewer's read of one part: the account's own bucket, then the live's slot count. The slot is held until the
    /// returned guard is dropped.
    pub fn read_part(
        self: &Arc<Self>,
        community: CommunityId,
        session: &str,
        account: &[u8; 32],
        hash: &str,
        now_ms: u64,
    ) -> Result<(Bytes, ReadSlot), Refusal> {
        let mut guard = self.lock();
        let inner = &mut *guard;
        if !inner.reads.contains_key(&(community, *account))
            && inner.reads.len() >= self.limits.max_read_buckets
        {
            return Err(Refusal::busy("This server is busy. Try again in a moment."));
        }
        let bucket = inner.reads.entry((community, *account)).or_insert_with(|| {
            Bucket::new(self.limits.read_per_sec, self.limits.read_burst, now_ms)
        });
        if !bucket.take(1.0, now_ms) {
            return Err(Refusal::busy("You are asking for pieces too fast."));
        }
        let live = inner
            .lives
            .get_mut(&(community, session.to_owned()))
            .ok_or_else(no_such_live)?;
        if let State::Ended { by, .. } = live.state {
            if by.withdraws_reads() {
                return Err(ended_words());
            }
        }
        if live.reads >= self.limits.reads_in_flight {
            return Err(Refusal::busy("This live is full right now."));
        }
        let bytes = live
            .ring
            .iter()
            .find(|part| part.hash == hash)
            .map(|part| part.bytes.clone())
            .or_else(|| live.inits.get(hash).map(|part| part.bytes.clone()))
            .ok_or_else(|| Refusal::not_found("That part is not held here."))?;
        live.reads += 1;
        Ok((
            bytes,
            ReadSlot {
                registry: Arc::clone(self),
                key: (community, session.to_owned()),
            },
        ))
    }

    /// What a viewer is told about a live.
    pub fn snapshot(&self, community: CommunityId, session: &str) -> Result<Snapshot, Refusal> {
        let mut inner = self.lock();
        let live = Self::live(&mut inner, community, session)?;
        let (state, ended_by) = match live.state {
            State::Running => ("live", None),
            State::Ended { by, .. } => ("ended", Some(by)),
        };
        Ok(Snapshot {
            state,
            ended_by,
            account: live.account,
            key: live.delegation.key,
            tag: live.delegation.tag.clone(),
            expires_at: live.delegation.t1,
            head: live.head.as_ref().map(|h| h.event.clone()),
            head_id: live.head.as_ref().map(|h| h.id.clone()),
        })
    }

    /// The account that started a live (for the End route's creator check).
    pub fn account_of(&self, community: CommunityId, session: &str) -> Result<[u8; 32], Refusal> {
        let mut inner = self.lock();
        Ok(Self::live(&mut inner, community, session)?.account)
    }

    /// End a live. Idempotent. A moderator's End also withdraws the pieces from reading, even for a live the creator
    /// ended first.
    pub fn end(
        &self,
        community: CommunityId,
        session: &str,
        by: EndedBy,
        now_ms: u64,
    ) -> Result<Ended, Refusal> {
        let mut inner = self.lock();
        let live = Self::live(&mut inner, community, session)?;
        match live.state {
            State::Running => {
                live.state = State::Ended {
                    by,
                    at_ms: now_ms,
                    note: Note::Pending(0),
                };
                Ok(Ended {
                    already: false,
                    by,
                    note: Note::Pending(0),
                })
            }
            State::Ended {
                by: was,
                at_ms,
                note,
            } => {
                let by = if by.withdraws_reads() && !was.withdraws_reads() {
                    live.state = State::Ended { by, at_ms, note };
                    by
                } else {
                    was
                };
                Ok(Ended {
                    already: true,
                    by,
                    note,
                })
            }
        }
    }

    /// Record whose membership admitted a live's creator (the owner, for an agent), so the periodic check reads the right
    /// member row.
    pub fn set_principal(&self, community: CommunityId, session: &str, principal: [u8; 32]) {
        let mut inner = self.lock();
        if let Ok(live) = Self::live(&mut inner, community, session) {
            live.principal = principal;
        }
    }

    /// Whether the creator's account is due to be checked again (ban, timeout, membership, role). Returns the account and
    /// the member whose membership admitted it, and marks the check as taken, so requests that arrive meanwhile do not
    /// each read it.
    pub fn restriction_due(
        &self,
        community: CommunityId,
        session: &str,
        now_ms: u64,
    ) -> Option<([u8; 32], [u8; 32])> {
        let mut inner = self.lock();
        let live = Self::live(&mut inner, community, session).ok()?;
        if !live.running() || now_ms.saturating_sub(live.last_check_ms) < self.limits.restriction_ms
        {
            return None;
        }
        live.last_check_ms = now_ms;
        Some((live.account, live.principal))
    }

    /// The check could not be made (the database failed): make the next request try again at once.
    pub fn restriction_retry(&self, community: CommunityId, session: &str) {
        let mut inner = self.lock();
        if let Ok(live) = Self::live(&mut inner, community, session) {
            live.last_check_ms = 0;
        }
    }

    /// The note was published.
    pub fn note_sent(&self, community: CommunityId, session: &str) {
        self.set_note(community, session, |_| Note::Sent);
    }

    /// The last head (which says "ended" itself) was accepted but could not be published: viewers on other servers have
    /// not seen it, so the relay's own note is owed after all and the sweeper publishes it.
    pub fn note_owed(&self, community: CommunityId, session: &str) {
        self.set_note(community, session, |note| match note {
            Note::NotNeeded => Note::Pending(0),
            other => other,
        });
    }

    /// The note could not be published: count the try. After the bounded tries it is given up on.
    pub fn note_failed(&self, community: CommunityId, session: &str) {
        let limit = self.limits.note_attempts;
        self.set_note(community, session, |note| match note {
            Note::Pending(tries) if tries + 1 >= limit => Note::GaveUp,
            Note::Pending(tries) => Note::Pending(tries + 1),
            other => other,
        });
    }

    fn set_note(&self, community: CommunityId, session: &str, change: impl FnOnce(Note) -> Note) {
        let mut inner = self.lock();
        if let Ok(live) = Self::live(&mut inner, community, session) {
            if let State::Ended { by, at_ms, note } = live.state {
                live.state = State::Ended {
                    by,
                    at_ms,
                    note: change(note),
                };
            }
        }
    }

    /// One sweep: end lives past their length, their permission or their quiet; forget lives that ended long ago; drop
    /// idle read buckets. Returns the notes still to be published (this sweep's and earlier ones that failed).
    pub fn sweep(&self, now_ms: u64) -> Vec<PendingNote> {
        let mut guard = self.lock();
        let inner = &mut *guard;
        let limits = &self.limits;
        let mut newly: HashSet<(CommunityId, String)> = HashSet::new();
        for (key, live) in inner.lives.iter_mut() {
            if !live.running() {
                continue;
            }
            let why = if now_ms.saturating_sub(live.started_ms) >= limits.max_length_ms {
                Some(EndedBy::Length)
            } else if now_ms / 1000 >= live.delegation.t1 {
                Some(EndedBy::KeyWindow)
            } else if now_ms.saturating_sub(live.last_head_ms) >= limits.quiet_ms {
                Some(EndedBy::Quiet)
            } else {
                None
            };
            if let Some(by) = why {
                live.state = State::Ended {
                    by,
                    at_ms: now_ms,
                    note: Note::Pending(0),
                };
                newly.insert(key.clone());
            }
        }
        let forget: Vec<(CommunityId, String)> = inner
            .lives
            .iter()
            .filter(|(_, live)| {
                matches!(live.state, State::Ended { at_ms, .. }
                    if now_ms.saturating_sub(at_ms) >= limits.forget_ms)
            })
            .map(|(key, _)| key.clone())
            .collect();
        for key in forget {
            if let Some(live) = inner.lives.remove(&key) {
                inner.total_bytes = inner.total_bytes.saturating_sub(live.held());
            }
        }
        inner
            .reads
            .retain(|_, bucket| now_ms.saturating_sub(bucket.at_ms) < 60_000);
        inner
            .lives
            .iter()
            .filter_map(|(key, live)| match live.state {
                State::Ended {
                    by,
                    note: Note::Pending(_),
                    ..
                } => Some(PendingNote {
                    tenant: live.tenant.clone(),
                    session: key.1.clone(),
                    by,
                    newly_ended: newly.contains(key),
                }),
                _ => None,
            })
            .collect()
    }

    /// Lives running, and bytes held (for the gauges).
    pub fn counts(&self) -> (usize, u64) {
        let inner = self.lock();
        (
            inner.lives.values().filter(|live| live.running()).count(),
            inner.total_bytes,
        )
    }
}
