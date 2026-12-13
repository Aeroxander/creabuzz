//! Which block the key server reads `hasAccess` at.
//!
//! Two rules, chosen at start:
//!
//! - [`Confirm::Tag`]: a named tag (`safe`, `finalized`, `latest`). No extra reads; this is the rule the server
//!   always had, and the default.
//! - [`Confirm::Delay`]: the newest block that is at least `secs` seconds older than the chain's head. On a chain
//!   with blocks every 0.11 s whose `safe` tag trails the head by ten minutes, a count of blocks says nothing
//!   about time, and `safe` makes every first purchase wait that long.
//!
//! In delay mode a [`Confirmer`] reads the head, chooses a block and answers it **by hash**
//! ([`BlockSelector::Hash`]): the server then calls `eth_call` on exactly the block it checked, or the node
//! refuses. See `docs/next-version/LOCK-AND-KEEPER.md` part C for the whole rule and its limits. In short:
//!
//! 1. `secs == 0` is the `latest` tag: no head read, no guard.
//! 2. A head that is itself `secs` old in real time is the answer, but only if the node is shown to be alive
//!    (`eth_syncing` is false; a second node, if configured, is not ahead of this one by more than a limit;
//!    the head is not older than an optional hard limit). A quiet chain then releases a key `secs` after the
//!    purchase without waiting for an unrelated transaction, and a stalled node never extends access.
//! 3. Otherwise the reference time is `min(head time, wall clock)`, so a head whose timestamp jumped ahead
//!    cannot shorten the real delay, and the answer is the greatest block at or below `reference - secs`,
//!    found with at most [`MAX_PROBES`] block reads.
//!
//! Reorg risk, said plainly: a block `secs` old is **not** yet in an Ethereum batch (on Robinhood Chain `safe`
//! trails the head by about ten to thirteen minutes), so every key released in delay mode is exposed to a
//! sequencer fault for that long, and a key once released cannot be taken back. The delay only filters out
//! short feed noise.

use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use anyhow::{bail, Result};
use buzz_evm_auth::{BlockHead, EvmAddress, HttpJsonRpc, JsonRpc};
use buzz_sealed::CONTENT_ID_LENGTH;
use tokio::sync::Mutex;
use tracing::warn;

use crate::{has_access_calldata, KeyServerError, CONFIRMING_RETRY_AFTER_SECS};

/// Block reads one refresh may make while looking for the block to answer.
pub const MAX_PROBES: u32 = 24;
/// Milliseconds the last good answer may be served after a refresh fails.
pub const STALE_SERVE_MS: u64 = 60_000;
/// Blocks per second assumed until a refresh has measured the real rate.
pub const DEFAULT_BLOCKS_PER_SEC: f64 = 9.0;
/// Default milliseconds between head reads in delay mode.
pub const DEFAULT_REFRESH_MS: u64 = 500;
/// Default seconds a second node's head may lead this node's before this node counts as stalled.
pub const DEFAULT_MAX_HEAD_LAG_SECS: u64 = 30;
/// Largest delay accepted, in seconds.
pub const MAX_DELAY_SECS: u64 = 3600;
/// Largest wait a delay-mode refusal asks the client for, in seconds.
pub const MAX_RETRY_AFTER_SECS: u64 = 90;
/// A tag block this many seconds behind the head draws a warning at start.
pub const TAG_LAG_WARN_SECS: u64 = 120;
/// What start-up says when the node cannot answer a read on the chosen block's hash.
pub const NO_HISTORY_WORDS: &str =
    "this node does not keep history that far back, or does not accept a block by hash";

/// Milliseconds on a clock; injected so tests can move time without sleeping. The wall clock counts since the unix
/// epoch, the monotonic one since any fixed start.
pub type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

/// The clock of a running server.
pub fn system_clock() -> Clock {
    Arc::new(|| {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
            .unwrap_or(0)
    })
}

/// A clock that never goes back (an NTP step or a resumed virtual machine move the wall clock, not this one): milliseconds
/// since it was made. It ages the cache; the wall clock is only for comparing with block times.
pub fn monotonic_clock() -> Clock {
    let start = Instant::now();
    Arc::new(move || u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX))
}

/// How the server picks the block it reads `hasAccess` at.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Confirm {
    /// A named tag (`safe`, `finalized`, `latest`): no extra reads.
    Tag(String),
    /// The newest block at least `secs` seconds older than the head, or the head itself on a chain that is idle
    /// but alive. `secs == 0` reads `latest` and runs none of the guards.
    Delay {
        /// Seconds a block must be older than the head (and than the wall clock).
        secs: u64,
        /// Milliseconds between head reads; one refresh serves every request in between.
        refresh_ms: u64,
        /// Hard limit on the head's age in seconds, for a chain known to make blocks regularly; 0 is off.
        max_head_age_secs: u64,
        /// A second node's URL, to tell a stalled node from a quiet chain.
        check_rpc: Option<String>,
        /// Seconds the second node's head may lead this node's.
        max_head_lag_secs: u64,
    },
}

impl Confirm {
    /// A delay rule with the defaults for everything but the delay.
    pub fn delay(secs: u64) -> Self {
        Self::Delay {
            secs,
            refresh_ms: DEFAULT_REFRESH_MS,
            max_head_age_secs: 0,
            check_rpc: None,
            max_head_lag_secs: DEFAULT_MAX_HEAD_LAG_SECS,
        }
    }
}

impl Confirm {
    /// One line for the log. Never names the second node's address: a hosted node's key often sits in its URL.
    pub fn describe(&self) -> String {
        match self {
            Self::Tag(tag) => format!("the {tag} block"),
            Self::Delay { secs: 0, .. } => "the newest block".to_string(),
            Self::Delay {
                secs,
                refresh_ms,
                max_head_age_secs,
                check_rpc,
                max_head_lag_secs,
            } => format!(
                "the newest block that is {secs} s old (head read every {refresh_ms} ms, head age limit {max_head_age_secs} s, \
                 second node {}, allowed lead {max_head_lag_secs} s)",
                if check_rpc.is_some() { "set" } else { "not set" }
            ),
        }
    }
}

/// What a [`Confirmer`] answers: how `eth_call_at` names the block.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BlockSelector {
    /// A block tag.
    Tag(String),
    /// A block hash, sent as `{"blockHash": ..}` (EIP-1898).
    Hash(String),
}

impl BlockSelector {
    /// The text `eth_call_at` takes.
    pub fn as_str(&self) -> &str {
        match self {
            Self::Tag(s) | Self::Hash(s) => s,
        }
    }
}

/// The block the server last chose in delay mode.
#[derive(Clone, Debug)]
struct Chosen {
    hash: String,
    number: u64,
    timestamp: u64,
    /// When it was chosen, milliseconds on the monotonic clock.
    at_ms: u64,
}

#[derive(Default)]
struct Cache {
    chosen: Option<Chosen>,
    /// When a refresh was last tried (successful or not), milliseconds on the monotonic clock.
    last_attempt_ms: u64,
    /// Blocks per second as last measured; unset until a refresh has measured one.
    blocks_per_sec: Option<f64>,
}

/// Chooses the block `hasAccess` is read at, once per request, with one cached answer shared by all requests.
pub struct Confirmer {
    confirm: Confirm,
    /// The wall clock: only compared with block times.
    clock: Clock,
    /// The monotonic clock: ages the cache, so a wall clock stepping back cannot freeze a stale answer.
    mono: Clock,
    check: Option<Arc<dyn JsonRpc>>,
    cache: Mutex<Cache>,
}

fn upstream(e: impl std::fmt::Display) -> KeyServerError {
    KeyServerError::Upstream(e.to_string())
}

impl Confirmer {
    /// A confirmer for `confirm`, on the system clock; a second node, if the rule names one, is read over HTTP.
    pub fn new(confirm: Confirm) -> Self {
        let check = match &confirm {
            Confirm::Delay {
                check_rpc: Some(url),
                ..
            } => Some(Arc::new(HttpJsonRpc::new(url)) as Arc<dyn JsonRpc>),
            _ => None,
        };
        Self {
            confirm,
            clock: system_clock(),
            mono: monotonic_clock(),
            check,
            cache: Mutex::new(Cache::default()),
        }
    }

    /// Replaces both clocks with `clock` (tests move time with it, and it then ages the cache too).
    pub fn with_clock(mut self, clock: Clock) -> Self {
        self.mono = clock.clone();
        self.clock = clock;
        self
    }

    /// Replaces the wall clock and the monotonic clock separately (tests step the wall clock back while the other goes on).
    pub fn with_clocks(mut self, wall: Clock, mono: Clock) -> Self {
        self.clock = wall;
        self.mono = mono;
        self
    }

    /// Replaces the second node used by the alive check.
    pub fn with_check_rpc(mut self, check: Arc<dyn JsonRpc>) -> Self {
        self.check = Some(check);
        self
    }

    /// The rule this confirmer follows.
    pub fn rule(&self) -> &Confirm {
        &self.confirm
    }

    /// Seconds a client is told to wait when its purchase is not confirmed yet: the rule's own wait in delay
    /// mode (`secs + 2`, at most [`MAX_RETRY_AFTER_SECS`]), [`CONFIRMING_RETRY_AFTER_SECS`] for a tag.
    pub fn retry_after_secs(&self) -> u64 {
        match &self.confirm {
            Confirm::Tag(_) => CONFIRMING_RETRY_AFTER_SECS,
            Confirm::Delay { secs, .. } => secs.saturating_add(2).min(MAX_RETRY_AFTER_SECS),
        }
    }

    /// The block to read at. Tag mode and a delay of 0 make no reads; delay mode makes at most one refresh per
    /// `refresh_ms`, however many requests ask (they wait for the one in flight). A failed refresh serves the
    /// last good answer for [`STALE_SERVE_MS`], then fails. The cache ages on the monotonic clock; a clock that reads
    /// earlier than the moment it was stamped (it went back) makes the answer expired, never fresh.
    pub async fn selector(&self, rpc: &dyn JsonRpc) -> Result<BlockSelector, KeyServerError> {
        let refresh_ms = match &self.confirm {
            Confirm::Tag(tag) => return Ok(BlockSelector::Tag(tag.clone())),
            Confirm::Delay { secs: 0, .. } => return Ok(BlockSelector::Tag("latest".into())),
            Confirm::Delay { refresh_ms, .. } => *refresh_ms,
        };
        let mut cache = self.cache.lock().await;
        let wall_ms = (self.clock)();
        let mono_ms = (self.mono)();
        if let Some(chosen) = &cache.chosen {
            let fresh = mono_ms
                .checked_sub(cache.last_attempt_ms)
                .is_some_and(|since| since < refresh_ms);
            if fresh && served_in_time(mono_ms, chosen.at_ms) {
                return Ok(BlockSelector::Hash(chosen.hash.clone()));
            }
        }
        cache.last_attempt_ms = mono_ms;
        match self.refresh(rpc, wall_ms, mono_ms, &mut cache).await {
            Ok(chosen) => {
                let hash = chosen.hash.clone();
                cache.chosen = Some(chosen);
                Ok(BlockSelector::Hash(hash))
            }
            Err(e) => match &cache.chosen {
                Some(old) if served_in_time(mono_ms, old.at_ms) => {
                    warn!(error = %e.log_text(), "could not refresh the confirmed block; serving the last one");
                    Ok(BlockSelector::Hash(old.hash.clone()))
                }
                _ => Err(e),
            },
        }
    }

    async fn refresh(
        &self,
        rpc: &dyn JsonRpc,
        wall_ms: u64,
        mono_ms: u64,
        cache: &mut Cache,
    ) -> Result<Chosen, KeyServerError> {
        let Confirm::Delay {
            secs,
            max_head_age_secs,
            max_head_lag_secs,
            ..
        } = &self.confirm
        else {
            return Err(upstream("not a delay rule"));
        };
        let wall = wall_ms / 1000;
        let head = rpc.eth_block("latest").await.map_err(upstream)?;
        let age = wall.saturating_sub(head.timestamp);
        if *max_head_age_secs != 0 && age > *max_head_age_secs {
            return Err(upstream(format!(
                "the newest block is {age} s old, over the limit of {max_head_age_secs} s"
            )));
        }
        if age >= *secs {
            // The head is itself old enough: nothing newer matters. Only if the node is shown to be alive.
            self.require_alive(rpc, &head, *max_head_lag_secs).await?;
            return Ok(chosen(&head, mono_ms));
        }
        let target = head.timestamp.min(wall).saturating_sub(*secs);
        let rate = cache.blocks_per_sec.unwrap_or(DEFAULT_BLOCKS_PER_SEC);
        let seed = seed_guess(&head, target, rate, cache.chosen.as_ref());
        let found = find_block(rpc, &head, target, seed).await?;
        if head.timestamp > found.timestamp && head.number > found.number {
            let measured =
                (head.number - found.number) as f64 / (head.timestamp - found.timestamp) as f64;
            cache.blocks_per_sec = Some(measured.clamp(0.01, 100_000.0));
        }
        Ok(chosen(&found, mono_ms))
    }

    /// Fails closed unless the node looks alive: not syncing, and not behind a second node.
    async fn require_alive(
        &self,
        rpc: &dyn JsonRpc,
        head: &BlockHead,
        max_lag_secs: u64,
    ) -> Result<(), KeyServerError> {
        if rpc.eth_syncing().await.map_err(upstream)? {
            return Err(upstream("the node says it is still syncing"));
        }
        if let Some(check) = &self.check {
            let other = check.eth_block("latest").await.map_err(upstream)?;
            if other.timestamp > head.timestamp.saturating_add(max_lag_secs) {
                return Err(upstream(format!(
                    "the second node's newest block is {} s ahead of this node's",
                    other.timestamp - head.timestamp
                )));
            }
        }
        Ok(())
    }

    /// Start-up checks. Returns warnings to log, or an error that must stop the server.
    ///
    /// Delay mode: one read **by the chosen block's hash** must succeed, which also proves the node accepts the
    /// hash form and keeps that much history. Tag mode: warns when the tag's block trails `latest` by more than
    /// [`TAG_LAG_WARN_SECS`], because every first purchase then waits that long.
    pub async fn startup_check(
        &self,
        rpc: &dyn JsonRpc,
        probe: &EvmAddress,
    ) -> Result<Vec<String>, String> {
        let mut warnings = Vec::new();
        match &self.confirm {
            Confirm::Tag(tag) if tag != "latest" => {
                match (rpc.eth_block(tag).await, rpc.eth_block("latest").await) {
                    (Ok(behind), Ok(newest)) => {
                        let lag = newest.timestamp.saturating_sub(behind.timestamp);
                        if lag > TAG_LAG_WARN_SECS {
                            warnings.push(format!(
                                "the {tag} block is {lag} s behind the newest block: every first purchase waits that long. \
                                 Set CREABUZZ_KS_CONFIRM=delay with CREABUZZ_KS_CONFIRM_DELAY_SECS to confirm by time instead"
                            ));
                        }
                    }
                    (Err(e), _) | (_, Err(e)) => warnings.push(format!(
                        "could not compare the {tag} block with the newest block: {e}"
                    )),
                }
            }
            Confirm::Tag(_) | Confirm::Delay { secs: 0, .. } => {}
            Confirm::Delay { .. } => {
                if let BlockSelector::Hash(hash) =
                    self.selector(rpc).await.map_err(|e| e.log_text())?
                {
                    let data = has_access_calldata(
                        &EvmAddress::from_bytes([0u8; 20]),
                        &[0u8; CONTENT_ID_LENGTH],
                    );
                    rpc.eth_call_at(probe, &data, &hash)
                        .await
                        .map_err(|e| format!("{NO_HISTORY_WORDS} ({e})"))?;
                }
                if self.check.is_none() {
                    warnings.push(
                        "no second node is set (CREABUZZ_KS_CHECK_RPC_URL): a quiet chain and a node that is stuck \
                         cannot be told apart beyond its own sync state"
                            .into(),
                    );
                }
            }
        }
        Ok(warnings)
    }
}

/// True while an answer chosen at `at_ms` may still be served after a failed refresh: at most [`STALE_SERVE_MS`] old on
/// the same clock. A clock reading earlier than `at_ms` (it went back) is not a short age, it is an unknown one: no.
fn served_in_time(now_ms: u64, at_ms: u64) -> bool {
    now_ms
        .checked_sub(at_ms)
        .is_some_and(|age| age <= STALE_SERVE_MS)
}

fn chosen(block: &BlockHead, at_ms: u64) -> Chosen {
    Chosen {
        hash: block.hash.clone(),
        number: block.number,
        timestamp: block.timestamp,
        at_ms,
    }
}

/// Where to look first: the last answer moved on by the time since, or the head moved back by the delay.
fn seed_guess(head: &BlockHead, target: u64, rate: f64, previous: Option<&Chosen>) -> u64 {
    let guess = match previous {
        Some(p) if p.number <= head.number => p
            .number
            .saturating_add((target.saturating_sub(p.timestamp) as f64 * rate).round() as u64),
        _ => head
            .number
            .saturating_sub((head.timestamp.saturating_sub(target) as f64 * rate).ceil() as u64),
    };
    guess.min(head.number.saturating_sub(1))
}

/// The greatest block whose time is at or below `target`, given that `head` is above it.
///
/// Block times never go down, and many blocks share a second, so the answer is the last block of the newest
/// second at or below the target (`<=`, never `<`). Starts at `seed`. Brackets the answer by doubling steps (down
/// from a seed above the target, up from a seed at or below it), then halves the gap between the best block
/// read and the nearest block read above. At most [`MAX_PROBES`] block reads. A search that runs out of reads returns the best block it has verified (an older
/// block is never less confirmed), and fails if it has none. A chain younger than the delay answers block 0.
async fn find_block(
    rpc: &dyn JsonRpc,
    head: &BlockHead,
    target: u64,
    seed: u64,
) -> Result<BlockHead, KeyServerError> {
    if head.number == 0 {
        // The only block is the genesis block, and it is above the target.
        return Ok(head.clone());
    }
    let mut best: Option<BlockHead> = None; // greatest block read at or below the target
    let mut above = head.number; // least block number known to be above the target
    let mut bracketed = false; // a block read (not just the head) was above the target
    let mut next = seed;
    let mut step = 1u64; // doubling step of the walk down
    let mut up = 1u64; // doubling step of the walk up
    let mut probes = 0u32;
    loop {
        if let Some(b) = &best {
            if above.saturating_sub(b.number) <= 1 {
                return Ok(b.clone());
            }
        }
        if probes >= MAX_PROBES {
            return best.ok_or_else(|| {
                upstream(format!(
                    "no block at or below the target found in {MAX_PROBES} reads"
                ))
            });
        }
        let block = rpc
            .eth_block(&format!("{next:#x}"))
            .await
            .map_err(upstream)?;
        probes += 1;
        if block.number != next {
            return Err(upstream(
                "the node answered a different block than asked for",
            ));
        }
        if block.timestamp <= target {
            if best.as_ref().is_none_or(|b| block.number > b.number) {
                best = Some(block);
            }
        } else if block.number == 0 {
            // Even the genesis block is above the target: the chain is younger than the delay. Genesis holds no
            // purchase, so reading there refuses as "not confirmed yet".
            return Ok(block);
        } else {
            above = above.min(block.number);
            bracketed = true;
        }
        next = match &best {
            None => {
                let down = above.saturating_sub(step);
                step = step.saturating_mul(2);
                down
            }
            Some(b) if !bracketed => {
                let climb = b.number.saturating_add(up).min(above.saturating_sub(1));
                up = up.saturating_mul(2);
                climb
            }
            Some(b) => b.number + above.saturating_sub(b.number) / 2,
        };
    }
}

/// The names of the delay rule's environment variables, for [`parse_confirm`] and its docs.
pub mod vars {
    /// `tag` (default) or `delay`.
    pub const CONFIRM: &str = "CREABUZZ_KS_CONFIRM";
    /// Tag mode only: `safe`, `finalized` or `latest`.
    pub const BLOCK_TAG: &str = "CREABUZZ_KS_BLOCK_TAG";
    /// Delay mode: seconds a block must be older than the head, 0 to 3600; 0 reads `latest`.
    pub const DELAY_SECS: &str = "CREABUZZ_KS_CONFIRM_DELAY_SECS";
    /// Delay mode: milliseconds between head reads, 50 to 60000.
    pub const REFRESH_MS: &str = "CREABUZZ_KS_HEAD_REFRESH_MS";
    /// Delay mode: hard limit on the head's age in seconds; 0 is off.
    pub const MAX_HEAD_AGE_SECS: &str = "CREABUZZ_KS_MAX_HEAD_AGE_SECS";
    /// Delay mode: a second node to compare against.
    pub const CHECK_RPC_URL: &str = "CREABUZZ_KS_CHECK_RPC_URL";
    /// Delay mode: seconds the second node's head may lead this node's.
    pub const MAX_HEAD_LAG_SECS: &str = "CREABUZZ_KS_MAX_HEAD_LAG_SECS";
}

/// Reads the confirmation rule from the environment (`get` answers a variable's value, or `None`; an empty value
/// counts as unset). Errors name the variable at fault.
///
/// - tag mode (default): `CREABUZZ_KS_BLOCK_TAG` is `safe` (default), `finalized` or `latest`; any delay variable
///   is an error.
/// - delay mode: `CREABUZZ_KS_CONFIRM_DELAY_SECS` is required (0 to 3600), so a deploy that forgets it does not
///   quietly read `latest`; `CREABUZZ_KS_BLOCK_TAG` is an error.
/// - a delay of 0 reads `latest` with no guard, so `MAX_HEAD_AGE_SECS` (non-zero), `CHECK_RPC_URL` and
///   `MAX_HEAD_LAG_SECS` could never act: setting them is an error.
pub fn parse_confirm(get: &dyn Fn(&str) -> Option<String>) -> Result<Confirm> {
    let get = |name: &str| {
        get(name)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    };
    let number = |name: &str, min: u64, max: u64| -> Result<Option<u64>> {
        match get(name) {
            None => Ok(None),
            Some(v) => {
                let n: u64 = v
                    .parse()
                    .map_err(|_| anyhow::anyhow!("{name} must be a whole number"))?;
                if !(min..=max).contains(&n) {
                    bail!("{name} must be between {min} and {max}");
                }
                Ok(Some(n))
            }
        }
    };
    let delay_vars = [
        vars::DELAY_SECS,
        vars::REFRESH_MS,
        vars::MAX_HEAD_AGE_SECS,
        vars::CHECK_RPC_URL,
        vars::MAX_HEAD_LAG_SECS,
    ];
    match get(vars::CONFIRM).as_deref().unwrap_or("tag") {
        "tag" => {
            if let Some(v) = delay_vars.iter().find(|v| get(v).is_some()) {
                bail!(
                    "{v} is set, but {} is not delay: set {}=delay to confirm by time",
                    vars::CONFIRM,
                    vars::CONFIRM
                );
            }
            let tag = get(vars::BLOCK_TAG).unwrap_or_else(|| "safe".into());
            if !matches!(tag.as_str(), "safe" | "finalized" | "latest") {
                bail!("{} must be safe, finalized or latest", vars::BLOCK_TAG);
            }
            Ok(Confirm::Tag(tag))
        }
        "delay" => {
            if get(vars::BLOCK_TAG).is_some() {
                bail!(
                    "{} is set, but {} is delay: a block tag and a delay cannot both be the rule",
                    vars::BLOCK_TAG,
                    vars::CONFIRM
                );
            }
            let Some(secs) = number(vars::DELAY_SECS, 0, MAX_DELAY_SECS)? else {
                bail!(
                    "{} is required when {} is delay",
                    vars::DELAY_SECS,
                    vars::CONFIRM
                );
            };
            let refresh_ms = number(vars::REFRESH_MS, 50, 60_000)?.unwrap_or(DEFAULT_REFRESH_MS);
            let max_head_age = number(vars::MAX_HEAD_AGE_SECS, 0, 86_400)?;
            let max_head_lag = number(vars::MAX_HEAD_LAG_SECS, 1, 3600)?;
            let check_rpc = get(vars::CHECK_RPC_URL);
            if let Some(url) = &check_rpc {
                if !(url.starts_with("http://") || url.starts_with("https://")) {
                    bail!(
                        "{} must be an http:// or https:// address",
                        vars::CHECK_RPC_URL
                    );
                }
            }
            if secs == 0 {
                for (name, set) in [
                    (
                        vars::MAX_HEAD_AGE_SECS,
                        max_head_age.is_some_and(|n| n != 0),
                    ),
                    (vars::CHECK_RPC_URL, check_rpc.is_some()),
                    (vars::MAX_HEAD_LAG_SECS, max_head_lag.is_some()),
                ] {
                    if set {
                        bail!(
                            "{name} is set, but {} is 0, which reads the newest block and runs no guard, so it could never act",
                            vars::DELAY_SECS
                        );
                    }
                }
            }
            Ok(Confirm::Delay {
                secs,
                refresh_ms,
                max_head_age_secs: max_head_age.unwrap_or(0),
                check_rpc,
                max_head_lag_secs: max_head_lag.unwrap_or(DEFAULT_MAX_HEAD_LAG_SECS),
            })
        }
        other => bail!("{} must be tag or delay, not {other:?}", vars::CONFIRM),
    }
}

#[cfg(test)]
mod tests;
