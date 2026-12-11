//! A live's head as the relay reads it: the signed note the creator's page sends a second, naming the newest pieces.
//!
//! The shape is the one `packages/creaton-core/src/storage/live-head.ts` writes and reads; the bounds are the same
//! numbers, and one shared fixture (a signed delegation and signed heads, `live-fixture.json`) is read by both sides'
//! tests so neither can drift alone. This module reads strictly (an unknown field is a refusal, not something ignored),
//! checks the signature and the one tag, and checks a head against the one before it. It holds no state of its own.

use std::collections::HashMap;

use serde::Deserialize;

use super::refusal::Refusal;

/// The head's kind (`buzz_core::kind::KIND_LIVE_HEAD`).
pub const HEAD_KIND: u16 = 24_401;
/// The most pieces a head names.
pub const MAX_WINDOW: usize = 8;
/// The most tracks a live has.
pub const MAX_TRACKS: usize = 2;
/// The shortest and longest a piece may play, in milliseconds.
pub const MIN_PIECE_MS: u32 = 200;
/// See [`MIN_PIECE_MS`].
pub const MAX_PIECE_MS: u32 = 10_000;
/// The most bytes one piece's part may have.
pub const MAX_PART_BYTES: u32 = 4 * 1024 * 1024;
/// The most bytes an opening part may have.
pub const MAX_INIT_PART_BYTES: u32 = 1024 + 64 * 1024;
/// The most a head's text may be, in bytes.
pub const MAX_HEAD_BYTES: usize = 16 * 1024;
/// The most pieces a live may have (one stored index's worth).
pub const MAX_PIECES: u32 = 21_600;
/// The most a live may play, in milliseconds.
pub const MAX_LIVE_MS: u64 = MAX_PIECES as u64 * 1000;
/// The most key epochs one head carries (one for every piece of the window, at the very most).
pub const MAX_HEAD_EPOCHS: usize = MAX_WINDOW;
/// The most counter slots of one video key.
const MAX_SLOTS: u32 = 9;
/// The length of a sealed video's id, in hex digits.
const VIDEO_ID_HEX: usize = 32;
/// The length of a locked video key (nonce, key and tag), in hex digits.
const WRAPPED_HEX: usize = 120;

/// One part: its hash and its length.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartRef {
    /// SHA-256 of the bytes, lower-case hex.
    pub hash: String,
    /// How many bytes.
    pub bytes: u32,
}

/// One track of the live.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TrackRef {
    /// `picture` or `sound`.
    pub kind: String,
    /// The codec as a browser names it.
    pub codec: String,
    /// Picture width (0 for sound).
    pub width: u32,
    /// Picture height (0 for sound).
    pub height: u32,
    /// Declared bits a second.
    #[serde(rename = "bitsPerSecond")]
    pub bits_per_second: u64,
    /// The opening part.
    pub init: PartRef,
}

/// One piece in the window.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PieceRef {
    /// Counted from 1.
    pub n: u32,
    /// Where it starts, milliseconds from the live's start.
    pub at: u64,
    /// How long it plays.
    pub ms: u32,
    /// One part per track.
    pub parts: Vec<PartRef>,
}

/// One key epoch of a backers-only live: from piece `from` on, the pieces are sealed under this video key (locked under
/// the plan's key for `period`). The relay holds no key and opens nothing; it only checks the shape and that heads agree.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EpochRef {
    /// The first piece this epoch governs.
    pub from: u32,
    /// What the key opens: `period`.
    pub scope: String,
    /// The plan whose key it is.
    pub plan: String,
    /// The billing period of the key.
    pub period: u32,
    /// The sealed video's id, 32 hex digits.
    #[serde(rename = "videoId")]
    pub video_id: String,
    /// The video key locked under the period key, 120 hex digits.
    #[serde(rename = "wrappedKey")]
    pub wrapped_key: String,
    /// How many opening pieces are not sealed (0 after the first epoch).
    #[serde(rename = "clearSegments")]
    pub clear_segments: u32,
    /// The counter slot of each track, by track kind.
    pub slots: HashMap<String, u32>,
}

/// The access block of a backers-only live's head.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AccessRef {
    /// The epochs that govern the window, oldest first.
    pub epochs: Vec<EpochRef>,
}

/// The note's content.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Content {
    /// Format version: 1.
    pub v: u32,
    /// The live's name.
    pub session: String,
    /// Counted from 1, one more for every head.
    pub seq: u64,
    /// The id of the head before; null for the first.
    pub previous: Option<String>,
    /// About how long a piece plays.
    #[serde(rename = "pieceMs")]
    pub piece_ms: u32,
    /// True on the last head.
    pub ended: bool,
    /// The tracks, picture first.
    pub tracks: Vec<TrackRef>,
    /// The window, oldest first.
    pub pieces: Vec<PieceRef>,
    /// Present on a backers-only live's heads (and only then): how its pieces are sealed.
    #[serde(default)]
    pub access: Option<AccessRef>,
}

/// A head that passed the reading: the signed event, and what it says.
#[derive(Debug, Clone)]
pub struct Head {
    /// The signed event.
    pub event: nostr::Event,
    /// Its id, lower-case hex.
    pub id: String,
    /// What it says.
    pub content: Content,
}

fn is_hash(text: &str) -> bool {
    text.len() == 64
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A live's name: 8 to 64 of `a-z`, `0-9`, `-`.
pub fn is_session_name(text: &str) -> bool {
    (8..=64).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// A part's name: 64 lower-case hex digits.
pub fn is_part_name(text: &str) -> bool {
    is_hash(text)
}

fn bad(message: &str) -> Refusal {
    Refusal::bad(format!("That note is not a valid live head: {message}."))
}

fn read_part(part: &PartRef, max: u32) -> Result<(), Refusal> {
    if !is_hash(&part.hash) || part.bytes == 0 || part.bytes > max {
        return Err(bad("a part has a bad name or size"));
    }
    Ok(())
}

fn is_lower_hex(text: &str, len: usize) -> bool {
    text.len() == len
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_plan_name(text: &str) -> bool {
    (1..=64).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// A backers-only live's access block: the shape `live-access.ts` `parseLiveAccess` reads, with the same bounds.
fn read_access(access: &AccessRef, content: &Content) -> Result<(), Refusal> {
    let (Some(first), Some(last)) = (content.pieces.first(), content.pieces.last()) else {
        return Err(bad("the window is empty"));
    };
    if access.epochs.is_empty() || access.epochs.len() > MAX_HEAD_EPOCHS {
        return Err(bad("the number of keys is out of range"));
    }
    let mut before: Option<&EpochRef> = None;
    for (i, epoch) in access.epochs.iter().enumerate() {
        if epoch.from == 0
            || epoch.from > MAX_PIECES
            || epoch.clear_segments > MAX_PIECES
            || epoch.scope != "period"
            || !is_plan_name(&epoch.plan)
            || !is_lower_hex(&epoch.video_id, VIDEO_ID_HEX)
            || !is_lower_hex(&epoch.wrapped_key, WRAPPED_HEX)
        {
            return Err(bad("a key is out of range"));
        }
        // Exactly the head's own tracks, each with a slot of its own.
        let mut used: Vec<u32> = Vec::new();
        for track in &content.tracks {
            match epoch.slots.get(&track.kind) {
                Some(slot) if *slot < MAX_SLOTS && !used.contains(slot) => used.push(*slot),
                _ => return Err(bad("a key's slots do not match the tracks")),
            }
        }
        if epoch.slots.len() != content.tracks.len() {
            return Err(bad("a key's slots do not match the tracks"));
        }
        if let Some(before) = before {
            if epoch.from <= before.from
                || epoch.period <= before.period
                || epoch.plan != before.plan
            {
                return Err(bad("the keys are not one after another"));
            }
        }
        if access.epochs[..i]
            .iter()
            .any(|other| other.video_id == epoch.video_id)
        {
            return Err(bad("a key is named twice"));
        }
        if epoch.from > 1 && epoch.clear_segments != 0 {
            return Err(bad("only the start of a live may have a free opening"));
        }
        before = Some(epoch);
    }
    // The block is what the window needs and no more: one key from before the window, the rest inside it.
    if access.epochs[0].from > first.n {
        return Err(bad("the first key does not reach the window"));
    }
    if access.epochs[1..]
        .iter()
        .any(|epoch| epoch.from <= first.n || epoch.from > last.n)
    {
        return Err(bad("a key governs nothing in the window"));
    }
    Ok(())
}

fn read_content(content: &Content, session: &str) -> Result<(), Refusal> {
    if content.v != 1 {
        return Err(bad("unknown version"));
    }
    if content.session != session {
        return Err(Refusal::bad("That head is for another live."));
    }
    let first = content.seq == 1;
    if content.seq == 0 || content.seq > MAX_LIVE_MS {
        return Err(bad("the number is out of range"));
    }
    match (&content.previous, first) {
        (None, true) => {}
        (Some(previous), false) if is_hash(previous) => {}
        _ => return Err(bad("it does not name the head before it")),
    }
    if !(MIN_PIECE_MS..=MAX_PIECE_MS).contains(&content.piece_ms) {
        return Err(bad("the piece length is out of range"));
    }
    if content.tracks.is_empty() || content.tracks.len() > MAX_TRACKS {
        return Err(bad("the number of tracks is out of range"));
    }
    for (i, track) in content.tracks.iter().enumerate() {
        let picture = track.kind == "picture";
        if !picture && track.kind != "sound" {
            return Err(bad("a track is neither picture nor sound"));
        }
        if (i == 0) != picture {
            return Err(bad("the picture comes first and sound second"));
        }
        let codec_ok = !track.codec.is_empty()
            && track.codec.len() <= 40
            && track
                .codec
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'.');
        if !codec_ok {
            return Err(bad("a codec is not readable"));
        }
        let size_ok = if picture {
            (16..=16_384).contains(&track.width) && (16..=16_384).contains(&track.height)
        } else {
            track.width == 0 && track.height == 0
        };
        if !size_ok || track.bits_per_second == 0 || track.bits_per_second > 100_000_000 {
            return Err(bad("a track's size or rate is out of range"));
        }
        read_part(&track.init, MAX_INIT_PART_BYTES)?;
    }
    let pieces = &content.pieces;
    if pieces.is_empty() || pieces.len() > MAX_WINDOW {
        return Err(bad("the window is empty or too long"));
    }
    for (i, piece) in pieces.iter().enumerate() {
        if piece.n == 0
            || piece.n > MAX_PIECES
            || !(MIN_PIECE_MS..=MAX_PIECE_MS).contains(&piece.ms)
            || piece.parts.len() != content.tracks.len()
        {
            return Err(bad("a piece is out of range"));
        }
        let index = u64::from(piece.n - 1);
        if piece.at < index * u64::from(MIN_PIECE_MS)
            || piece.at > index * u64::from(MAX_PIECE_MS)
            || piece.at + u64::from(piece.ms) > MAX_LIVE_MS
        {
            return Err(bad("a piece is placed where no piece can be"));
        }
        for part in &piece.parts {
            read_part(part, MAX_PART_BYTES)?;
        }
        if i > 0 {
            let before = &pieces[i - 1];
            if piece.n != before.n + 1 || piece.at != before.at + u64::from(before.ms) {
                return Err(bad("the pieces are not one after another"));
            }
        }
    }
    if let Some(access) = &content.access {
        read_access(access, content)?;
    }
    Ok(())
}

/// Read a head: the text is an event of the head kind, signed by `key`, with exactly one tag naming `session`, and a
/// content that follows the shape. The signature and id are checked here; the delegation window is the caller's.
pub fn read(text: &str, session: &str, key: &[u8; 32]) -> Result<Head, Refusal> {
    if text.len() > MAX_HEAD_BYTES {
        return Err(Refusal::too_big("That head is too long."));
    }
    let event: nostr::Event =
        serde_json::from_str(text).map_err(|_| bad("it is not a signed note"))?;
    if event.kind.as_u16() != HEAD_KIND {
        return Err(bad("it is not a head"));
    }
    if event.pubkey.to_bytes() != *key {
        return Err(Refusal::forbidden(
            "That head is not signed by this live's key.",
        ));
    }
    buzz_core::verify_event(&event)
        .map_err(|_| Refusal::unauthorized("That head's signature does not check out."))?;
    let tags: Vec<&[String]> = event.tags.iter().map(|tag| tag.as_slice()).collect();
    if tags.len() != 1 || tags[0].len() != 2 || tags[0][0] != "d" || tags[0][1] != session {
        return Err(bad("its one tag must name the live"));
    }
    let content: Content =
        serde_json::from_str(&event.content).map_err(|_| bad("its content is not readable"))?;
    read_content(&content, session)?;
    Ok(Head {
        id: event.id.to_hex(),
        event,
        content,
    })
}

fn newest(content: &Content) -> Option<&PieceRef> {
    content.pieces.last()
}

/// Whether `next` may follow `prev` (or be the first head when there is none). A head that is `prev` itself is the
/// caller's to treat as already held; it is not checked here.
pub fn check_next(prev: Option<&Head>, next: &Head) -> Result<(), Refusal> {
    let Some(prev) = prev else {
        return if next.content.seq == 1 {
            Ok(())
        } else {
            Err(Refusal::conflict(
                "The first head of a live must be number 1.",
            ))
        };
    };
    if prev.content.ended {
        return Err(Refusal::gone("This live has already ended."));
    }
    if next.content.seq != prev.content.seq + 1
        || next.content.previous.as_deref() != Some(prev.id.as_str())
    {
        return Err(Refusal::conflict(
            "That head does not follow the last one. Heads must come one after another.",
        ));
    }
    if next.content.piece_ms != prev.content.piece_ms || next.content.tracks != prev.content.tracks
    {
        return Err(Refusal::conflict(
            "The tracks or the piece length of a live cannot change.",
        ));
    }
    let (Some(before), Some(after)) = (newest(&prev.content), newest(&next.content)) else {
        return Err(bad("the window is empty"));
    };
    if after.n < before.n {
        return Err(Refusal::conflict("A live cannot go back in time."));
    }
    if after.n > before.n + 1 {
        return Err(Refusal::conflict(
            "A head may add at most one piece to the last.",
        ));
    }
    let Some(first) = next.content.pieces.first() else {
        return Err(bad("the window is empty"));
    };
    check_access_next(prev, next, before.n, first.n)?;
    let earlier: HashMap<u32, &PieceRef> = prev.content.pieces.iter().map(|p| (p.n, p)).collect();
    for piece in &next.content.pieces {
        if earlier.get(&piece.n).is_some_and(|old| *old != piece) {
            return Err(Refusal::conflict(
                "A piece an earlier head named cannot be changed.",
            ));
        }
    }
    Ok(())
}

/// A key a head named is never changed or taken back, and a new key only governs pieces the earlier head had not named.
/// A live does not turn from open to sealed, or back. (The same rules as `accessFollows` in `live-access.ts`.)
fn check_access_next(
    prev: &Head,
    next: &Head,
    before: u32,
    next_first: u32,
) -> Result<(), Refusal> {
    let changed = || Refusal::conflict("The keys of a live cannot change once they are named.");
    let (old, new) = match (&prev.content.access, &next.content.access) {
        (None, None) => return Ok(()),
        (Some(old), Some(new)) => (old, new),
        _ => return Err(changed()),
    };
    for epoch in &new.epochs {
        match old.epochs.iter().find(|other| other.from == epoch.from) {
            Some(known) if known != epoch => return Err(changed()),
            None if epoch.from <= before => return Err(changed()),
            _ => {}
        }
    }
    for epoch in &old.epochs {
        let kept = new.epochs.iter().any(|other| other.from == epoch.from);
        if !kept && epoch.from > next_first {
            return Err(changed());
        }
    }
    Ok(())
}
