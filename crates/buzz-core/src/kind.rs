//! Buzz V2 kind number registry.
//!
//! This module is the authoritative source for Buzz kind numbers.
//! All constants are `u32` — NIP-01 specifies kind as an unsigned integer,
//! and u32 covers the full range without truncation.

// Standard NIP kinds
/// NIP-01: User profile metadata.
pub const KIND_PROFILE: u32 = 0;
/// NIP-01: Short text note.
pub const KIND_TEXT_NOTE: u32 = 1;
/// NIP-02: Contact list / follow list.
pub const KIND_CONTACT_LIST: u32 = 3;
/// NIP-51: Mute list (replaceable, 10000–19999 range) — pubkeys/events/threads/words a user has muted.
///
/// User-owned global state, keyed by `(pubkey, kind)`. Same ownership/scope shape as kind:3.
pub const KIND_MUTE_LIST: u32 = 10000;
/// NIP-51: Pin list (replaceable) — events the user has pinned to their profile.
///
/// User-owned global state, keyed by `(pubkey, kind)`. The events referenced may live in
/// channels, but the pin list itself is profile-level state.
pub const KIND_PIN_LIST: u32 = 10001;
/// NIP-65: Relay list metadata (replaceable) — read/write relay preferences for the outbox model.
///
/// User-owned global state, keyed by `(pubkey, kind)`. Tags are `["r", url]` or
/// `["r", url, "read"]` / `["r", url, "write"]`.
pub const KIND_NIP65_RELAY_LIST_METADATA: u32 = 10002;
/// NIP-51: Bookmark list (replaceable) — events/articles/hashtags/URLs the user has bookmarked.
///
/// User-owned global state, keyed by `(pubkey, kind)`. References content but is not itself
/// channel-scoped content.
pub const KIND_BOOKMARK_LIST: u32 = 10003;
/// NIP-51: Emoji list (replaceable) — user preferred emojis and pointers to emoji sets.
pub const KIND_EMOJI_LIST: u32 = 10030;
/// NIP-51: Follow set (parameterized replaceable, 30000–39999 range) — named curated lists of pubkeys.
///
/// User-owned, keyed by `(pubkey, kind, d_tag)`. Allows multiple named follow lists on top of
/// the single kind:3 contact list (e.g. "close-friends", "news", "devs").
pub const KIND_FOLLOW_SET: u32 = 30000;
/// NIP-51: Bookmark set (parameterized replaceable) — named curated bookmark collections.
///
/// User-owned, keyed by `(pubkey, kind, d_tag)`.
pub const KIND_BOOKMARK_SET: u32 = 30003;
/// NIP-51 / NIP-30: Emoji set (parameterized replaceable).
///
/// User-owned, keyed by `(pubkey, kind, d_tag)`. Each member publishes their own
/// kind:30030 set (signed as themselves); the workspace emoji "palette" is the
/// client-side union of everyone's sets — a view computed on read, not stored
/// state. Ingest allowlists member-authored kind:30030/10030 (see
/// `required_scope_for_kind`), and the generic NIP-33 replace path keeps only the
/// latest per `(pubkey, d_tag)`.
pub const KIND_EMOJI_SET: u32 = 30030;
/// NIP-01: Channel metadata (replaceable). Not used by Buzz today.
pub const KIND_CHANNEL_METADATA: u32 = 41;
/// NIP-09: Event deletion request.
pub const KIND_DELETION: u32 = 5;
/// NIP-25: Content is emoji char or `+`/`-`.
pub const KIND_REACTION: u32 = 7;
/// NIP-18: Repost of a kind:1 note. `e` tag (+ `p` author tag) names the reposted
/// event; `content` is empty or the stringified reposted event.
///
/// Stored globally (`channel_id = NULL`), like kind:1.
pub const KIND_REPOST: u32 = 6;
/// NIP-18: Generic repost of any non-kind:1 event. Like [`KIND_REPOST`] plus a `k` tag
/// naming the reposted event's kind.
pub const KIND_GENERIC_REPOST: u32 = 16;
/// NIP-17: Outer envelope for private DMs — hides sender, content, timestamp.
pub const KIND_GIFT_WRAP: u32 = 1059;
/// NIP-94: File metadata attachment.
pub const KIND_FILE_METADATA: u32 = 1063;
/// NIP-88: Poll response. `e` tag names the poll; each `response` tag carries an option id.
pub const KIND_POLL_RESPONSE: u32 = 1018;
/// NIP-88: Poll. `content` is the question; `option` tags carry `[id, label]`.
pub const KIND_POLL: u32 = 1068;
/// NIP-22: Comment on a non-kind:1 root (article, file, URL, …). Uppercase `E`/`A`/`I`
/// tags name the root, lowercase tags name the parent. Plain note replies stay kind:1
/// with NIP-10 markers.
pub const KIND_COMMENT: u32 = 1111;
/// NIP-84: Highlight — a passage quoted from an event, article, or URL.
pub const KIND_HIGHLIGHT: u32 = 9802;
/// NIP-17: DM relay list (replaceable) — relays where a user wants to receive gift-wrapped DMs.
///
/// User-owned global state, keyed by `(pubkey, kind)`.
pub const KIND_DM_RELAY_LIST: u32 = 10050;
/// BUD-03: Blossom server list (replaceable) — media servers a user publishes to.
///
/// User-owned global state, keyed by `(pubkey, kind)`.
pub const KIND_BLOSSOM_SERVER_LIST: u32 = 10063;
/// NIP-23: Long-form content (articles, blog posts, RFCs).
/// Parameterized replaceable (NIP-33, 30000–39999 range) — keyed by `(pubkey, kind, d_tag)`.
/// Stored globally (channel_id = NULL); author-owned, not channel-scoped.
pub const KIND_LONG_FORM: u32 = 30023;
/// NIP-38: User status (general, music, or custom d-tag).
/// Parameterized replaceable (NIP-33, 30000–39999 range) — keyed by `(pubkey, kind, d_tag)`.
/// Stored globally (channel_id = NULL); user-owned personal data, not channel-scoped.
pub const KIND_USER_STATUS: u32 = 30315;
/// NIP-78 / NIP-RS: Per-client read state blob for cross-device read position sync.
/// Parameterized replaceable (NIP-33, 30000–39999 range) — keyed by `(pubkey, kind, d_tag)`.
/// Stored globally (channel_id = NULL); user-owned personal data, not channel-scoped.
/// Content is NIP-44 encrypted to the user's own keypair.
pub const KIND_READ_STATE: u32 = 30078;
/// NIP-42 auth event — never stored (carries bearer tokens).
pub const KIND_AUTH: u32 = 22242;
/// BUD-01: Blossom upload auth (used in upload.rs, not stored).
pub const KIND_BLOSSOM_AUTH: u32 = 24242;
/// Buzz custom one-time identity binding proof (ephemeral, not stored).
pub const KIND_NOSTR_IDENTITY_BINDING: u32 = 24243;
/// NIP-98: HTTP auth event (used in nip98.rs, not stored).
pub const KIND_HTTP_AUTH: u32 = 27235;

// NEW: Buzz command kinds (Pure Nostr plan)
/// Agent metadata + owner reference (replaceable, agent-authored).
pub const KIND_AGENT_PROFILE: u32 = 10100;

/// NIP-AE: Agent Engram (parameterized replaceable, agent-authored).
///
/// Encrypted memory record for AI agents. Addressed by `(pubkey_a, kind, d_tag)`,
/// where `d_tag` is an HMAC over the agent↔owner conversation key. See
/// `docs/nips/NIP-AE.md`.
pub const KIND_AGENT_ENGRAM: u32 = 30174;

/// NIP-ER: Event Reminder (parameterized replaceable, author-only).
///
/// Encrypted, author-only reminder addressed by `(pubkey, kind, d_tag)`. The
/// public `not_before` tag tells supporting relays when the reminder is due;
/// the target, note, and state are NIP-44 encrypted to the author. Reads are
/// author-only (see [`AUTHOR_ONLY_KINDS`]). See `docs/nips/NIP-ER.md`.
pub const KIND_EVENT_REMINDER: u32 = 30300;

/// NIP-PL: encrypted push lease (parameterized replaceable, author-only).
///
/// The source event contains endpoint-bearing NIP-44 ciphertext and is readable
/// only by its authenticated author. Effective delivery state lives in the
/// dedicated push lease tables.
pub const KIND_PUSH_LEASE: u32 = 30350;

/// NIP-PMA: owner-encrypted private managed-agent aggregate.
///
/// Addressed by `(owner pubkey, kind, agent pubkey)`. The signed outer tags
/// expose only the agent coordinate, CAS generation/predecessor, and active/deleted
/// state required for relay enforcement. Content is NIP-44 v2 encrypted from
/// the owner's key to itself and contains the runnable identity/configuration
/// plus exact public projection bindings. See `docs/nips/NIP-PMA.md`.
pub const KIND_PRIVATE_MANAGED_AGENT: u32 = 30179;

/// Agent skill definition — a shareable instruction set following the Agent
/// Skills format (`skills/<name>/SKILL.md` with YAML frontmatter, see
/// `crates/buzz-persona/PERSONA_PACK_SPEC.md` §6).
///
/// This NIP claims `kind:30180`. It is in the NIP-33 parameterized
/// replaceable range (30000–39999) per NIP-01: addressed by
/// `(pubkey, kind, d_tag)` where `d` is the skill's stable id, with only the
/// latest event per address retained. Community-level and global-only — a
/// stray `h` never channel-scopes it, matching the persona family.
///
/// Content is a JSON body: `{"name", "description", "sha256", "content",
/// "attachments"}`. `name`/`description` are the canonical identity fields
/// taken from the SKILL.md frontmatter (the harness load key), `content` is
/// the full SKILL.md text, and `sha256` pins those exact bytes. `attachments`
/// is the folder-growth extension point: reserved for hash-pinned companion
/// files (`scripts/`, `references/`, `assets/`) as records shaped
/// `{"role", "path", "content_type", "sha256", "source"}` — v1 writers emit
/// an empty array and v1 readers accept its absence.
///
/// Template applies bind skills to agents with `["skill", "<skill-id>",
/// "developers"|"all"]` tags on the agent's persona events (kind:30175);
/// the third element records the inheritance scope verbatim.
///
/// Distinct from the channel-scoped company-brain skill catalog (kind 45011,
/// planned on the dao-launchpad line): that kind stores loose markdown
/// catalog entries per channel, while this kind is the globally-keyed,
/// frontmatter-validated Agent Skills definition.
pub const KIND_SKILL: u32 = 30180;

/// Kinds whose stored events are readable only by their author.
///
/// The relay must never reveal the existence, count, tags, content, schedule,
/// or search matches of these events to anyone but the authenticated author.
/// Shared across the ingest write path (NIP-ER `not_before` validation) and the
/// read path (REQ/COUNT/subscription author-only filtering).
///
/// Currently a tiny linear set. If this grows past ~4 kinds, convert to a
/// compile-time bitset or sorted array with binary search for hot-path use.
pub const AUTHOR_ONLY_KINDS: &[u32] = &[
    KIND_EVENT_REMINDER,
    KIND_PUSH_LEASE,
    KIND_PRIVATE_MANAGED_AGENT,
];

/// Kinds that require a result-level read gate beyond the filter-layer
/// `#p` check: even a reader who knows an event id MUST match the event's
/// `#p` tag to receive the event. This closes the kindless `{ids:[…]}` read
/// path for events whose existence must not be leaked.
///
/// Used by `filter_can_match_result_gated_kinds` to force the per-event
/// fallback path in COUNT rather than the fast SQL `count_events()`.
pub const RESULT_GATED_KINDS: &[u32] = &[KIND_DM_VISIBILITY, KIND_AGENT_TURN_METRIC];

/// Kinds whose stored events have `#p`-bound read access — readable only by
/// subscribers whose pubkey appears in the event's `#p` tag.
///
/// The relay enforces this at the filter layer (`p_gated_filters_authorized`):
/// a REQ that can match any kind in this set is closed unless the filter's
/// `#p` values exactly equal the authenticated reader's pubkey. For stored
/// (non-ephemeral) kinds in this set, the storage layer additionally writes a
/// NULL `search_tsv` so the event is unsearchable through NIP-50 FTS
/// (`schema/schema.sql` and `migrations/0001_initial_schema.sql` — drift
/// caught by `p_gated_persistent_kinds_have_storage_null_tsvector` in
/// `crates/buzz-search/tests/fts_integration.rs`).
///
/// Ephemeral kinds (20000–29999, e.g. [`KIND_AGENT_OBSERVER_FRAME`]) are
/// included for filter-layer enforcement but are never stored, so the
/// storage-layer search defense does not apply to them.
pub const P_GATED_KINDS: &[u32] = &[
    KIND_AGENT_OBSERVER_FRAME,
    KIND_MEMBER_ADDED_NOTIFICATION,
    KIND_MEMBER_REMOVED_NOTIFICATION,
    KIND_GIFT_WRAP,
    KIND_DM_VISIBILITY,
    // NIP-AM: agent turn metrics are encrypted to the owner and must not be
    // readable by any unauthenticated or non-owner party, including via `ids`
    // filters — see NIP-AM §Relay Behavior.
    KIND_AGENT_TURN_METRIC,
];

/// Kinds whose stored events are readable only by the community owner or an
/// admin (`relay_members.role IN ('owner', 'admin')`).
///
/// The relay's own hash-chain audit entries ([`KIND_AUDIT_ENTRY`], 48001) are
/// recorded for every persistent event — including gift wraps and private
/// channels — and carry actor pubkeys and channel ids, so letting any member
/// `REQ {"kinds":[48001]}` would reveal who did what in channels they cannot
/// see. Every client read path must exclude these kinds for a non-admin reader
/// and never reveal their existence: WebSocket REQ (historical + NIP-50
/// search), live fan-out, COUNT, HTTP `POST /query` and `POST /count`, and
/// id-based hydration. Unlike [`AUTHOR_ONLY_KINDS`] and [`P_GATED_KINDS`] the
/// gate is a community *role*, so a plain member simply receives nothing (no
/// error), which keeps kindless `ids` lookups indistinguishable from "no such
/// event".
pub const ADMIN_ONLY_KINDS: &[u32] = &[KIND_AUDIT_ENTRY];

/// Returns `true` if `kind` is in [`ADMIN_ONLY_KINDS`].
pub fn is_admin_only_kind(kind: u32) -> bool {
    ADMIN_ONLY_KINDS.contains(&kind)
}

/// NIP-AP: Agent Persona (parameterized replaceable, owner-authored).
///
/// Persona definition event published by the workspace owner. Addressed by
/// `(pubkey, kind, d_tag)` where `d_tag` is the plaintext persona slug.
/// Content is a JSON body containing persona fields (system_prompt,
/// display_name, avatar_url, runtime, model, provider, name_pool).
///
/// # Access control: author-only-unless-shared
///
/// Kind 30175 uses **shared-tag-gated** read semantics to protect system
/// prompts and `respond_to_allowlist` pubkeys from being visible to all
/// community members as a side-effect of device sync:
///
/// - Events WITHOUT a `["shared", "true"]` tag are readable only by their
///   author. Foreign REQ/COUNT/fan-out/ids-lookup requests silently omit them.
/// - Events WITH exactly `["shared", "true"]` are readable community-wide,
///   enabling the opt-in agent catalog (`{kinds:[30175]}` all-authors).
///
/// Device sync already queries `authors:[self]`, so this gate never affects
/// self-reads. The `shared` tag is a tag (not a content field) so toggling
/// sharing does not change content bytes or the drift/`source_version` hash
/// (`persona_content_hash`) used by persona sync.
///
/// Ingest rejects malformed `shared` tags (any value other than `"true"`,
/// or more than one `shared` tag) so no ambiguous heads can exist.
pub const KIND_PERSONA: u32 = 30175;

/// Kinds that use the author-only-unless-shared read model.
///
/// Events of these kinds may only be delivered to foreign readers when the
/// event carries exactly `["shared", "true"]`. Every relay read chokepoint
/// consults this set: REQ historical delivery, live fan-out, COUNT fallback,
/// the `ids`-lookup result gate, both HTTP surfaces, and the pre-`LIMIT` SQL
/// visibility pushdown in `buzz-db`.
///
/// Membership is a privacy decision, not a convenience: adding a kind here
/// makes its events invisible to foreign readers until their author opts in,
/// and the opt-in must be a `shared` TAG (not a content field) so that
/// toggling it leaves content bytes — and any content hash derived from them —
/// unchanged.
///
/// `KIND_TEAM` (30176) is deliberately NOT a member. Its writers never emit
/// `shared`, so catalog opt-in semantics do not describe it; it needs
/// owner-private read semantics instead, which is a separate change.
pub const SHARED_GATED_KINDS: &[u32] = &[KIND_PERSONA, KIND_TEAM_CATALOG];

/// Returns `true` if `kind` uses the author-only-unless-shared read model
/// (see [`SHARED_GATED_KINDS`]).
pub fn is_shared_gated_kind(kind: u32) -> bool {
    SHARED_GATED_KINDS.contains(&kind)
}

/// Returns `true` if the event is a shared-gated kind AND the requester is NOT
/// the author AND the event does NOT carry `["shared", "true"]`. All three
/// conditions must hold to withhold the event.
///
/// This is the per-event gate used by REQ historical delivery, live fan-out,
/// and COUNT fallback paths. It is intentionally independent of
/// `is_author_only_event` — shared-gated events with `["shared", "true"]` MUST
/// reach foreign readers; stripping them at the author-only layer would break
/// the catalog query.
pub fn is_unshared_gated_event(event: &nostr::Event, requester_pubkey_bytes: &[u8]) -> bool {
    let kind = event.kind.as_u16() as u32;
    if !is_shared_gated_kind(kind) {
        return false;
    }
    // Author reads are always allowed.
    if event.pubkey.to_bytes() == requester_pubkey_bytes {
        return false;
    }
    // Foreign reader: allowed only if the event is explicitly shared.
    !event_is_shared(event)
}

/// Returns `true` if the event carries exactly one `["shared", "true"]` tag.
///
/// Kind-agnostic: this is purely the tag-shape predicate. The kind check lives
/// in [`is_shared_gated_kind`], so callers that need "is this event shared"
/// for a kind they already know (e.g. a client deciding whether its own
/// retained head is published) can use this directly.
///
/// Requires the tag to have exactly two elements so that a three-element shape
/// like `["shared","true","extra"]` is NOT treated as shared. Ingest enforces
/// the same exact shape, so a well-stored event either has no `shared` tag
/// (author-only) or exactly one with precisely two elements and value `"true"`
/// (community-readable). This helper fails closed on any non-exact shape
/// independently of ingest guarantees.
pub fn event_is_shared(event: &nostr::Event) -> bool {
    let mut count = 0usize;
    for tag in event.tags.iter() {
        let parts = tag.as_slice();
        if parts.len() == 2 && parts[0].as_str() == "shared" {
            if parts[1].as_str() != "true" {
                return false;
            }
            count += 1;
        } else if !parts.is_empty() && parts[0].as_str() == "shared" {
            // Non-exact shape (wrong length) — fail closed: not shared.
            return false;
        }
    }
    count == 1
}

/// NIP-AP: Agent Team (parameterized replaceable, owner-authored).
///
/// Team definition event published by the workspace owner. Addressed by
/// `(pubkey, kind, d_tag)` where `d_tag` is the team's stable id. Content is a
/// JSON body projecting public team fields (name, description, persona_ids).
/// A team is a user-facing grouping of personas; publishing keeps it
/// authoritative across clients and reboots, mirroring `KIND_PERSONA`.
pub const KIND_TEAM: u32 = 30176;

/// NIP-AP: Managed Agent (parameterized replaceable, owner-authored).
///
/// Managed-agent definition event published by the workspace owner. Addressed
/// by `(pubkey, kind, d_tag)` where `d_tag` is the agent's pubkey. Content is
/// an explicit opt-IN allowlist projection of the agent record — it MUST never
/// carry the agent's secret key, NIP-OA auth tag, env vars, or runtime fields,
/// since these events are world-readable on the relay.
pub const KIND_MANAGED_AGENT: u32 = 30177;

/// NIP-AP: Team Catalog projection (parameterized replaceable, owner-authored).
///
/// The shareable projection of a team, addressed by `(pubkey, kind, d_tag)`
/// where `d_tag` is the team's stable id. Content is a versioned JSON body
/// carrying sanitized team fields plus ordered, EMBEDDED member definition
/// projections.
///
/// # Why this is not a `shared` tag on [`KIND_TEAM`]
///
/// A team's members live in kind 30175 events that are author-only unless
/// individually shared, so a foreign reader of a shared team could never
/// hydrate its members. This kind therefore embeds the member projections
/// rather than referencing them: the share is atomic, it covers built-in
/// members that have no 30175 head at all, it is immune to local-id/d-tag
/// divergence, and an unshared 30175 stays private. Kind 30176's wire body is
/// untouched, so device sync keeps its contract.
///
/// # Access control
///
/// Member of [`SHARED_GATED_KINDS`]: author-only unless the event carries
/// exactly `["shared", "true"]`. Ingest additionally requires exactly one
/// non-empty, bounded `d` tag — generic NIP-33 storage maps a missing `d` to
/// the empty coordinate, which would collapse every team into one slot.
///
/// Content carries only sanitized fields: no env vars, no `respond_to`
/// allowlist pubkeys, no source or local ids, no filesystem paths, no secrets.
pub const KIND_TEAM_CATALOG: u32 = 30178;

// NIP-56 reporting
/// NIP-56: Report an event, pubkey, or blob to relay moderators (kind:1984).
///
/// Accepted at ingest, persisted to the tenant-scoped `moderation_reports`
/// queue, and never fanned out publicly. Reports are signals, not triggers:
/// the relay never auto-actions on them (NIP-56).
pub const KIND_REPORT: u32 = 1984;

/// Buzz product feedback submission. Accepted at ingest, sidecarred to the
/// deployment feedback table, and never stored or fanned out as an event.
pub const KIND_PRODUCT_FEEDBACK: u32 = 42000;

// NIP-29 group admin events
/// NIP-29: Add a user to a group.
pub const KIND_NIP29_PUT_USER: u32 = 9000;
/// NIP-29: Remove a user from a group.
pub const KIND_NIP29_REMOVE_USER: u32 = 9001;
/// NIP-29: Edit group metadata.
pub const KIND_NIP29_EDIT_METADATA: u32 = 9002;
/// NIP-29: Delete an event from a group.
pub const KIND_NIP29_DELETE_EVENT: u32 = 9005;
/// NIP-29: Create a new group.
pub const KIND_NIP29_CREATE_GROUP: u32 = 9007;
/// NIP-29: Delete a group.
pub const KIND_NIP29_DELETE_GROUP: u32 = 9008;
/// NIP-29: Create an invite to a group.
pub const KIND_NIP29_CREATE_INVITE: u32 = 9009;
/// NIP-29: Request to join a group.
pub const KIND_NIP29_JOIN_REQUEST: u32 = 9021;
/// NIP-29: Request to leave a group.
pub const KIND_NIP29_LEAVE_REQUEST: u32 = 9022;

// Buzz community moderation commands (mod-signed, processed like 9030-series:
// validated + executed directly, never stored as regular events; every
// accepted command writes a `moderation_actions` audit row).
/// Moderation: ban a pubkey from the community (`p` tag target, optional
/// `expiration` + `reason` tags).
pub const KIND_MODERATION_BAN: u32 = 9040;
/// Moderation: lift a community ban (`p` tag target).
pub const KIND_MODERATION_UNBAN: u32 = 9041;
/// Moderation: timeout (write-block) a pubkey until an `expiration` tag
/// timestamp (`p` tag target, optional `reason`).
pub const KIND_MODERATION_TIMEOUT: u32 = 9042;
/// Moderation: clear a timeout early (`p` tag target).
pub const KIND_MODERATION_UNTIMEOUT: u32 = 9043;
/// Moderation: resolve a report (`report` tag = report event id hex,
/// `status` tag = resolved|dismissed, `action` tag =
/// delete|kick|ban|timeout|dismiss|escalate — see
/// `handlers/moderation_commands.rs` for the pinned vocabulary).
pub const KIND_MODERATION_RESOLVE_REPORT: u32 = 9044;

/// Returns `true` for community moderation command kinds (9040–9044).
///
/// The canonical route check — use this instead of scattering
/// `9040..=9044` matches across ingest/dispatch.
pub const fn is_moderation_command_kind(kind: u32) -> bool {
    matches!(
        kind,
        KIND_MODERATION_BAN
            | KIND_MODERATION_UNBAN
            | KIND_MODERATION_TIMEOUT
            | KIND_MODERATION_UNTIMEOUT
            | KIND_MODERATION_RESOLVE_REPORT
    )
}

// Board moderation commands (signed by someone with standing on the board: its
// moderators, owners and admins, or the community's owners and admins). Like
// 9040–9044 they are validated and run directly, never stored as events; each
// accepted command writes a `moderation_actions` audit row and a relay-signed
// public log entry (kind 45004) in the same transaction. All carry the board's
// `h` tag and an optional public `reason` tag.
/// Board moderation: lock a thread (`e` = the post), so no new replies.
pub const KIND_BOARD_LOCK_THREAD: u32 = 9045;
/// Board moderation: unlock a thread (`e` = the post).
pub const KIND_BOARD_UNLOCK_THREAD: u32 = 9046;
/// Board moderation: pin a thread to the top of the board (`e` = the post).
pub const KIND_BOARD_PIN_THREAD: u32 = 9047;
/// Board moderation: unpin a thread (`e` = the post).
pub const KIND_BOARD_UNPIN_THREAD: u32 = 9048;
/// Board moderation: mute a pubkey on this board only, until an `expiration`
/// tag timestamp (`p` tag target).
pub const KIND_BOARD_MUTE: u32 = 9049;
/// Board moderation: lift a board mute early (`p` tag target).
pub const KIND_BOARD_UNMUTE: u32 = 9050;
/// Board moderation: set the board's rules (content; empty clears them).
pub const KIND_BOARD_SET_RULES: u32 = 9051;
/// Board moderation: appoint a board moderator (`p` tag) until an optional
/// `expiration` tag (the end of their term).
pub const KIND_BOARD_APPOINT_MODERATOR: u32 = 9052;
/// Board moderation: end a board moderator's appointment (`p` tag).
pub const KIND_BOARD_REMOVE_MODERATOR: u32 = 9053;

/// Returns `true` for board moderation command kinds (9045–9053).
pub const fn is_board_moderation_command_kind(kind: u32) -> bool {
    matches!(
        kind,
        KIND_BOARD_LOCK_THREAD
            | KIND_BOARD_UNLOCK_THREAD
            | KIND_BOARD_PIN_THREAD
            | KIND_BOARD_UNPIN_THREAD
            | KIND_BOARD_MUTE
            | KIND_BOARD_UNMUTE
            | KIND_BOARD_SET_RULES
            | KIND_BOARD_APPOINT_MODERATOR
            | KIND_BOARD_REMOVE_MODERATOR
    )
}

// NIP-43 relay membership admin commands
/// NIP-43: Add a pubkey to the relay member list.
pub const RELAY_ADMIN_ADD_MEMBER: u32 = 9030;
/// NIP-43: Remove a pubkey from the relay member list.
pub const RELAY_ADMIN_REMOVE_MEMBER: u32 = 9031;
/// NIP-43: Change the role of an existing relay member.
pub const RELAY_ADMIN_CHANGE_ROLE: u32 = 9032;
/// Buzz: Set the workspace profile (icon). Admin/owner-signed command.
pub const RELAY_ADMIN_SET_WORKSPACE_PROFILE: u32 = 9033;
/// Buzz: Set who may join this community (`["access", "open" | "invite_only"]`). Owner-signed command.
pub const RELAY_ADMIN_SET_ACCESS: u32 = 9034;
// NIP-43 relay membership announcement events (relay-signed)
/// NIP-43: Relay membership list snapshot (relay-signed, replaceable by convention).
pub const KIND_NIP43_MEMBERSHIP_LIST: u32 = 13534;
/// NIP-43: Member added announcement (relay-signed).
pub const KIND_NIP43_MEMBER_ADDED: u32 = 8000;
/// NIP-43: Member removed announcement (relay-signed).
pub const KIND_NIP43_MEMBER_REMOVED: u32 = 8001;
/// NIP-43: User leave request (user-signed, ephemeral).
pub const KIND_NIP43_LEAVE_REQUEST: u32 = 28936;

// NIP-IA identity archival requests (user/agent/owner-signed)
/// NIP-IA: Request that the relay archive a target identity.
pub const KIND_IA_ARCHIVE_REQUEST: u32 = 9035;
/// NIP-IA: Request that the relay unarchive a target identity.
pub const KIND_IA_UNARCHIVE_REQUEST: u32 = 9036;

// NIP-IA identity archival announcement events (relay-signed)
/// NIP-IA: Archived-identity delta (relay-signed).
pub const KIND_IA_ARCHIVED: u32 = 8002;
/// NIP-IA: Unarchived-identity delta (relay-signed).
pub const KIND_IA_UNARCHIVED: u32 = 8003;
/// NIP-IA: Archived identities list snapshot (relay-signed, replaceable).
pub const KIND_IA_ARCHIVED_LIST: u32 = 13535;

// NIP-29 group state (addressable range 39000–39003)
/// NIP-29: Addressable group metadata state.
pub const KIND_NIP29_GROUP_METADATA: u32 = 39000;
/// NIP-29: Addressable group admins list.
pub const KIND_NIP29_GROUP_ADMINS: u32 = 39001;
/// NIP-29: Addressable group members list.
pub const KIND_NIP29_GROUP_MEMBERS: u32 = 39002;
/// NIP-29: Addressable group roles definition.
pub const KIND_NIP29_GROUP_ROLES: u32 = 39003;

// Channel-window overlays (relay-signed, synthesized at query time, never
// stored). Appended to bridge `/query` responses for `top_level` window
// requests — see docs/bridge-channel-window.md.
/// Thread summary overlay: `e`/`d` tag = root event id, content =
/// `{reply_count, descendant_count, last_reply_at, participants}`.
pub const KIND_THREAD_SUMMARY: u32 = 39005;
/// Window bounds overlay: `d` tag = `<channel_id>:<request-cursor-or-head>`,
/// content = `{has_more, next_cursor}`. The only authority on exhaustion —
/// clients must not infer `has_more` from row counts.
pub const KIND_WINDOW_BOUNDS: u32 = 39006;
/// NIP-CW thread-mode query-time bounds, bound to a normalized newest-first thread request.
pub const KIND_THREAD_WINDOW_BOUNDS: u32 = 39007;

/// Board moderation state (relay-signed, addressable, `d` and `h` = board channel id):
/// the board's rules (content), pinned and locked threads with who placed each
/// (`["locked", post, at, by]`), and its appointed moderators with their term
/// ends. Rebuilt from the database in the same
/// transaction as every board moderation command.
pub const KIND_BOARD_STATE: u32 = 39008;
/// Project numbers (relay-signed, addressable, `d` = the project's key on the
/// chain, `0x` + 64 hex): what the server's chain reader works out for one
/// project from the contracts' events and the chain cannot give directly:
/// total raised against the cap, each round's price and the money-weighted
/// average, the stage and since when, "quiet since", the refund per 100 for
/// each backing, and held and free Shares per account. Content is JSON with a
/// `version` field (see `docs/next-version/PLANV2-M5-REPORT.md`). Only the
/// server writes it; a posted copy is refused. Republished when the numbers
/// change.
pub const KIND_PROJECT_NUMBERS: u32 = 39009;

/// Workflow definition (parameterized replaceable, d=workflow_uuid).
pub const KIND_WORKFLOW_DEF: u32 = 30620;

/// NIP-DV: per-viewer DM visibility snapshot (relay-signed, parameterized
/// replaceable, d=viewer_pubkey). Carries one `h` tag per DM the viewer has
/// hidden from their sidebar. Re-published by the relay on every hide/unhide so
/// the latest event is always the authoritative hidden set. The relay knows
/// `hidden_at` per viewer; this is the only Nostr-visible projection of it.
pub const KIND_DM_VISIBILITY: u32 = 30622;

/// Lower bound of the NIP-33 parameterized replaceable range (30000–39999).
pub const PARAM_REPLACEABLE_KIND_MIN: u32 = 30000;
/// Upper bound of the NIP-33 parameterized replaceable range (30000–39999).
pub const PARAM_REPLACEABLE_KIND_MAX: u32 = 39999;

/// Lower bound of the ephemeral event range (20000–29999). Never stored.
pub const EPHEMERAL_KIND_MIN: u32 = 20000;
/// Upper bound of the ephemeral event range (20000–29999). Never stored.
pub const EPHEMERAL_KIND_MAX: u32 = 29999;

// Ephemeral events (20000–29999) — Redis pub/sub only, never stored.
/// Ephemeral: user presence update (online/away/offline).
pub const KIND_PRESENCE_UPDATE: u32 = 20001;
/// NIP-AB: Device pairing event. Ephemeral — relay may discard after delivery.
pub const KIND_PAIRING: u32 = 24134;
/// Ephemeral: typing indicator for a channel.
pub const KIND_TYPING_INDICATOR: u32 = 20002;
/// Ephemeral: live wiki co-editing sync (human wiki pages, kind:44001).
///
/// Content is base64 of a Yjs sync/update message. A `d` tag names the page
/// slug; an `h` tag may scope the event to a channel. The relay fans the
/// event out to live subscribers and never stores it — offline peers converge
/// from the newest saved revision (kind:44001) on next open instead.
pub const KIND_WIKI_SYNC: u32 = 20003;
/// Ephemeral: owner-scoped encrypted agent observer telemetry and control frame.
pub const KIND_AGENT_OBSERVER_FRAME: u32 = 24200;
/// Ephemeral: a live video's "live ended" note, signed by the relay's own key. Published only by the live route
/// (`api/live.rs`) when a live ends by a moderator, by its creator or by a limit; never accepted from a socket and never
/// stored. A `d` tag names the live. Viewers accept it only from the relay key shown as `self` in the server's information
/// document (docs/next-version/LIVE-VIDEO.md, 3.15).
pub const KIND_LIVE_ENDED: u32 = 24400;
/// Ephemeral: a live video's head, signed by the live's own throwaway session key (not the account key). Published only
/// by the live route after it checked the head against the delegation; never accepted from a socket and never stored. A
/// `d` tag names the live (docs/next-version/LIVE-VIDEO.md, 3.3 and 3.15).
pub const KIND_LIVE_HEAD: u32 = 24401;
/// Ephemeral: huddle emoji reaction burst. Channel-scoped to the ephemeral
/// huddle channel with an `h` tag; never stored in the timeline.
pub const KIND_HUDDLE_REACTION: u32 = 24810;
// Stream messaging
/// NIP-29 group chat message kind. V1 used kind:10001 (replaceable range — wrong), then 40001.
///
/// Agent shutdown convention: the agent's owner sends a kind:9 message with content
/// `"!shutdown"` and a `#p` tag mentioning the agent. The harness exits gracefully.
/// This is a convention, not a new event kind — uses regular stream messages.
pub const KIND_STREAM_MESSAGE: u32 = 9;
/// V1 used kind:10002 (replaceable range — wrong).
pub const KIND_STREAM_MESSAGE_V2: u32 = 40002;
/// V1 used kind:10004 (replaceable range + NIP-51 collision — wrong).
pub const KIND_STREAM_MESSAGE_EDIT: u32 = 40003;
/// A reminder attached to a stream message or time.
pub const KIND_STREAM_REMINDER: u32 = 40007;
/// A diff/patch message showing file changes (unified diff format).
pub const KIND_STREAM_MESSAGE_DIFF: u32 = 40008;
/// Canvas (shared document) for a channel.
pub const KIND_CANVAS: u32 = 40100;
/// System message for channel state changes (join, leave, rename, etc.).
/// Signed by the relay keypair; client submission is rejected (relay-only).
pub const KIND_SYSTEM_MESSAGE: u32 = 40099;

// Relay-only sidecar kinds (never client-submitted)
/// Channel metadata with computed fields (relay-signed sidecar).
pub const KIND_CHANNEL_SUMMARY: u32 = 40901;
/// Bulk presence state (relay-signed sidecar).
pub const KIND_PRESENCE_SNAPSHOT: u32 = 40902;

// Direct messages (41000–41999)
/// Open/create DM (p-tags = participants).
pub const KIND_DM_OPEN: u32 = 41010;
/// Add member to group DM.
pub const KIND_DM_ADD_MEMBER: u32 = 41011;
/// Hide DM from sidebar.
pub const KIND_DM_HIDE: u32 = 41012;
/// A new direct-message conversation was created.
pub const KIND_DM_CREATED: u32 = 41001;

// Agent job protocol (43000–43999)
// Not using NIP-90 kinds (5000–6999) — Buzz requires auth chains (depth ≤ 3, breadth ≤ 10).
/// An agent job was requested.
pub const KIND_JOB_REQUEST: u32 = 43001;
/// An agent accepted a job request.
pub const KIND_JOB_ACCEPTED: u32 = 43002;
/// Progress update for an in-flight agent job.
pub const KIND_JOB_PROGRESS: u32 = 43003;
/// Final result of a completed agent job.
pub const KIND_JOB_RESULT: u32 = 43004;
/// A job cancellation was requested.
pub const KIND_JOB_CANCEL: u32 = 43005;
/// An agent job failed with an error.
pub const KIND_JOB_ERROR: u32 = 43006;

/// Relay-signed notification: the target pubkey was added to a channel.
/// Stored globally (channel_id = None) with p-tag = target, h-tag = channel UUID.
pub const KIND_MEMBER_ADDED_NOTIFICATION: u32 = 44100;

/// Relay-signed notification: the target pubkey was removed from a channel.
/// Stored globally (channel_id = None) with p-tag = target, h-tag = channel UUID.
pub const KIND_MEMBER_REMOVED_NOTIFICATION: u32 = 44101;

/// NIP-AM: Agent Turn Metric — durable per-turn token-usage record (agent-authored).
///
/// Regular stored event (append-only, never replaced). The agent publishes one
/// event per completed turn, NIP-44 encrypted to its owner. Tags: exactly one `p`
/// (owner pubkey) and one `agent` (agent pubkey == event pubkey); no `h` tag.
/// Stored globally (channel_id = NULL); owner-scoped reads only (p-gated, NIP-42).
/// See `docs/nips/NIP-AM.md`.
pub const KIND_AGENT_TURN_METRIC: u32 = 44200;

// Agent fleet (44010–44019) — cooperation plane for multi-agent fleets.
/// Fleet: an agent's capabilities advertisement (addressable, agent-authored).
///
/// Addressed by `d` = stable agent id (pubkey by default). Content is JSON:
/// `{ "name": string, "runtype": "browser"|"desktop"|"sandbox", "status":
/// "available"|"busy"|"offline", "tools": string[], "heartbeat": unix_sec }`.
/// The live fleet roster is a subscription over this kind; liveness is
/// heartbeat recency, so agents refresh this event periodically.
pub const KIND_AGENT_CAPABILITIES: u32 = 44010;

/// Statuses a kind:44011 coordination task may carry.
///
/// Shared by the Buzz clients, the fleet worker and the bridges so a task row
/// written by one surface is readable by every other. `44011` is not a NIP-33
/// addressable kind, so a reader takes the newest row per `d` tag (read-side
/// last-write-wins) and the status vocabulary is what makes that meaningful.
pub const TASK_STATUSES: [&str; 6] = [
    "open",
    "assigned",
    "in_progress",
    "needs_approval",
    "done",
    "cancelled",
];

/// Status used when a source status is missing or unrecognised.
pub const DEFAULT_TASK_STATUS: &str = "open";

/// Priorities a kind:44011 coordination task may carry.
pub const TASK_PRIORITIES: [&str; 4] = ["low", "normal", "high", "urgent"];

/// Priority used when a source priority is missing or unrecognised.
pub const DEFAULT_TASK_PRIORITY: &str = "normal";

/// Fleet: a coordination task (addressable).
///
/// Addressed by `d` = task id. Content is JSON:
/// `{ "title": string, "description": string, "status":
/// "open"|"assigned"|"in_progress"|"needs_approval"|"done"|"cancelled" }`.
/// `p` tag = assignee pubkey, `e` tag = parent task/thread. Approvals reuse
/// the workflow approval kinds; any fleet member may pick up an open task.
pub const KIND_AGENT_TASK: u32 = 44011;

// Self-organizing agent teams (44020–44029) — SAT slice 1.
//
// Fixed agent teams learn reusable `teamwork strategies` P = (S, τ, α):
// ordered conversational PHASES (participants, rounds, local-vs-summary info
// flow, step prompts), a shared teamwork prompt, and persistent role prompts
// (arXiv 2609.22682, "Self-Organizing Agent Teams Learn to Reason Together").
// See `docs/agent-teams.md`. All three kinds are community-level and
// global-only: keyed by `(pubkey, kind, d_tag)`, never channel-scoped by a
// stray `h` tag. They sit outside the NIP-33 parameterized-replaceable range
// (30000–39999), so the relay stores every revision as a regular event and
// replacement is read-side LWW — readers take the newest event per
// `(pubkey, kind, d_tag)`, exactly like kinds 44001/44002.

/// Team: a teamwork strategy definition (addressable, `d` = strategy id).
///
/// Content is JSON:
/// `{ "v": 1, "name": string, "description": string, "teamworkPrompt":
/// string, "roles": { "<slot>": "<role prompt>" }, "steps": [{ "participants":
/// ["<slot>", ...], "rounds": int, "flow": "local"|"summary", "prompt":
/// string, "perAgentPrompts"?: { "<slot>": string } }], "finalWriter":
/// "<slot>" }`. Slots are persistent roster positions shared by the whole
/// strategy; `steps` are the ordered conversational phases. Bounded at
/// ingest (sizes, participant/phase/round caps); semantics validated by the
/// CLI before a run.
pub const KIND_TEAM_STRATEGY: u32 = 44020;

/// Team: one executed run of a strategy (addressable, `d` = run id).
///
/// Content is JSON:
/// `{ "v": 1, "strategyId": string, "problem": string, "transcript":
/// [{ "phase": int, "agentSlot": string, "content": string, "tokens": int }],
/// "finalAnswer": string, "totalTokens": int, "model": string, "status":
/// "complete" }`. The transcript rows mirror the kind:44022 turn events so a
/// reader can reconstruct the run from a single event; the turn events carry
/// the same content as durable per-turn records.
pub const KIND_TEAM_RUN: u32 = 44021;

/// Team: one conversational turn of a run (addressable, `d` =
/// `<run-id>/<phase>/<agentSlot>`). Content is markdown: the agent's turn,
/// the summary digest of a summary-flow phase, or the final writer's
/// certificate.
pub const KIND_TEAM_TURN: u32 = 44022;

// Wiki (44001) — community knowledge base pages.
/// A wiki page (addressable, NIP-33): `d` tag = page slug, content = markdown.
/// The community brain in the web client: humans and agents read/write the
/// same pages through the relay data plane.
pub const KIND_WIKI_PAGE: u32 = 44001;

// Agent Wiki (44002) — agent-maintained knowledge base pages.
/// An agent-maintained wiki page (addressable, `d` = `<space>/<slug>`, content
/// = markdown) — the Agent Wiki: a distinct feature from the human wiki
/// (kind:44001, Yjs/Trystero live editing). One page per space is the
/// executive standup (`<space>/standup`), rewritten to current truth by the
/// distillation loop; further `<space>/<slug>` pages are durable knowledge.
///
/// Community-level, global-only (same addressing model as the NIP-ORG kinds):
/// keyed by `(pubkey, kind, d_tag)`, never channel-scoped by a stray `h` tag.
///
/// Provenance tags (all bounded at ingest): `model` (the model that produced
/// the page), `cost_tokens` (token usage of the distillation), and `sources`
/// (comma-separated source event ids the page was distilled from).
///
/// 44002 is outside the NIP-33 parameterized-replaceable range (30000–39999),
/// so the relay stores every revision as a regular event (same as kind:44001):
/// replacement is read-side LWW — readers take the newest event per
/// `(pubkey, kind, d_tag)`.
pub const KIND_AGENT_WIKI_PAGE: u32 = 44002;

// Wiki corrections (44003) — member "Suggest a correction" notes.
/// A member's correction suggestion for a wiki page (addressable, content =
/// markdown). Any member may publish one; the distillation loop folds
/// unconsumed corrections into the next page revision as untrusted data.
///
/// Pinned shape: exactly one `d` tag shaped `correction-for-<slug>` plus one
/// `t` tag shaped `correction-for:<slug>` naming the same slug. Corrections
/// are per-AUTHOR coordinates (`44003:<author>:correction-for-<slug>`) —
/// deletion is scoped to the signer's own correction and must never touch
/// another author's. A correction never participates in the slug-wide page
/// deletion of kinds 44001/44002.
///
/// Outside the NIP-33 parameterized-replaceable range (30000–39999): every
/// revision is stored and replacement is read-side LWW per
/// `(pubkey, kind, d_tag)`, exactly like kinds 44001/44002.
pub const KIND_WIKI_CORRECTION: u32 = 44003;

// Forum / social (45000–45999)
// V1 used addressable range (30001–30003) — wrong.
/// A forum post (thread root).
pub const KIND_FORUM_POST: u32 = 45001;
/// NIP-AR complete artifact revision.
pub const KIND_ARTIFACT: u32 = 45010;
/// Relay-authenticated artifact removal.
pub const KIND_ARTIFACT_REMOVAL: u32 = 45011;
/// A vote on a forum post.
pub const KIND_FORUM_VOTE: u32 = 45002;
/// A comment reply on a forum post.
pub const KIND_FORUM_COMMENT: u32 = 45003;
/// A board's public moderation log entry (relay-signed, `h` = the board): what
/// was done (`action`), by whom (`actor`, with their standing in `role`), to
/// which post (`e`, and `thread` for a removed reply) or person (`p`), until
/// when (`until`, never `expiration`, so the entry outlives the mute; and
/// `asked_until` for a longer mute waiting for a second moderator), and the
/// public reason (content).
pub const KIND_BOARD_MODERATION_LOG: u32 = 45004;

// Workflow engine (46000–46999)
/// Trigger workflow execution.
pub const KIND_WORKFLOW_TRIGGER: u32 = 46020;
/// Grant pending approval.
pub const KIND_APPROVAL_GRANT: u32 = 46030;
/// Deny pending approval.
pub const KIND_APPROVAL_DENY: u32 = 46031;
/// A workflow was triggered by a matching event.
pub const KIND_WORKFLOW_TRIGGERED: u32 = 46001;
/// A workflow step began execution.
pub const KIND_WORKFLOW_STEP_STARTED: u32 = 46002;
/// A workflow step completed successfully.
pub const KIND_WORKFLOW_STEP_COMPLETED: u32 = 46003;
/// A workflow step failed.
pub const KIND_WORKFLOW_STEP_FAILED: u32 = 46004;
/// The entire workflow completed successfully.
pub const KIND_WORKFLOW_COMPLETED: u32 = 46005;
/// The entire workflow failed.
pub const KIND_WORKFLOW_FAILED: u32 = 46006;
/// The workflow was cancelled before completion.
pub const KIND_WORKFLOW_CANCELLED: u32 = 46007;
/// A workflow step is waiting for human approval.
pub const KIND_WORKFLOW_APPROVAL_REQUESTED: u32 = 46010;
/// A pending workflow approval was granted.
pub const KIND_WORKFLOW_APPROVAL_GRANTED: u32 = 46011;
/// A pending workflow approval was denied.
pub const KIND_WORKFLOW_APPROVAL_DENIED: u32 = 46012;

// User groups (47000–47999)

// System / admin custom range (48000–48999)
/// An audit log entry was recorded.
pub const KIND_AUDIT_ENTRY: u32 = 48001;
/// A huddle (audio/video session) was started.
pub const KIND_HUDDLE_STARTED: u32 = 48100;
/// A participant joined a huddle.
pub const KIND_HUDDLE_PARTICIPANT_JOINED: u32 = 48101;
/// A participant left a huddle.
pub const KIND_HUDDLE_PARTICIPANT_LEFT: u32 = 48102;
/// A huddle ended.
pub const KIND_HUDDLE_ENDED: u32 = 48103;
/// Relay-synthesized authoritative liveness for an active huddle session.
pub const KIND_HUDDLE_LIVENESS: u32 = 48104;
/// Huddle channel guidelines/rules document.
pub const KIND_HUDDLE_GUIDELINES: u32 = 48106;

// Media (49000–49999)
/// Internal kind for media upload audit entries. Not a relay event kind.
pub const KIND_MEDIA_UPLOAD: u32 = 49001;

/// NIP-34: Repository announcement (parameterized replaceable, d-tag = repo-id).
pub const KIND_GIT_REPO_ANNOUNCEMENT: u32 = 30617;
/// NIP-34: Repository state — current branch/tag refs (parameterized replaceable, d-tag = repo-id).
pub const KIND_GIT_REPO_STATE: u32 = 30618;
/// NIP-34: Patch (git format-patch output).
pub const KIND_GIT_PATCH: u32 = 1617;
/// NIP-34: Pull request.
pub const KIND_GIT_PULL_REQUEST: u32 = 1618;
/// NIP-34: Pull request update (tip commit change).
pub const KIND_GIT_PR_UPDATE: u32 = 1619;
/// NIP-34: Issue.
pub const KIND_GIT_ISSUE: u32 = 1621;
/// NIP-34: Status — Open.
pub const KIND_GIT_STATUS_OPEN: u32 = 1630;
/// NIP-34: Status — Applied / Merged.
pub const KIND_GIT_STATUS_MERGED: u32 = 1631;
/// NIP-34: Status — Closed.
pub const KIND_GIT_STATUS_CLOSED: u32 = 1632;
/// NIP-34: Status — Draft.
pub const KIND_GIT_STATUS_DRAFT: u32 = 1633;

/// NIP-MP: Multi-repo project — a named grouping of `kind:30617` repository
/// announcements (parameterized replaceable, d=project slug).
///
/// Members are `a` tags holding `30617:<owner-hex>:<repo-d>` coordinates, so one
/// project may span repositories owned by different pubkeys. The signer gains no
/// authority over any member: push policy reads the repository's own
/// announcement, never a project. See `docs/nips/NIP-MP.md`.
pub const KIND_PROJECT: u32 = 30621;

/// NIP-LP: DAO launch record — a named fundraise with a community link, chain
/// addresses, and an auction parameter commitment (parameterized replaceable,
/// d = launch id). One signer; grouping assertions only, no authority over
/// linked projects, repositories, or channels. See `docs/nips/NIP-LP.md`.
pub const KIND_LAUNCH_RECORD: u32 = 37001;
/// NIP-LP: auction bid mirror (regular). Advisory — the chain is authoritative.
pub const KIND_LAUNCH_BID: u32 = 47002;
/// NIP-LP: founder-signed launch update (regular).
pub const KIND_LAUNCH_UPDATE: u32 = 47003;
/// NIP-LP: proposal record — plain, futarchy-budget, or signal (regular).
pub const KIND_LAUNCH_PROPOSAL: u32 = 47004;
/// NIP-LP: chain-state receipt mirror (regular). Advisory.
pub const KIND_LAUNCH_RECEIPT: u32 = 47005;
/// NIP-LP: royalty schedule mirror (regular). Advisory — the chain is
/// authoritative. Published when `ClaimStake` mints a schedule in the
/// launch's RoyaltyDistributor. See `docs/token-lifecycle-design.md`.
pub const KIND_ROYALTY_SCHEDULE: u32 = 47006;
/// NIP-LP: royalty settlement-close mirror (regular). Advisory. One event
/// per closed settlement window (revenue, shares, pool, carry).
pub const KIND_ROYALTY_CLOSE: u32 = 47007;
/// NIP-LP: a forecast that a bounty will be paid (regular). A whole percent and a
/// short reason; every revision is a new event, and the latest before the
/// question's cutoff counts. Carries no money and no vote. Exactly one `t` tag
/// naming the question (`forecast:<workbounty|postbounty>:<chain>:<contract>:<id>`)
/// and one `forecast` tag holding 0–100. See `docs/nips/NIP-LP.md`.
pub const KIND_FORECAST: u32 = 47008;
// 47009 carried exit offers for matched exits, retired in D152. Do not reuse it.

/// NIP-LP: trustgraph score root (parameterized replaceable, d = program:epoch).
/// Published by a scoring operator with its Merkle root and proof pointer;
/// clients verify individual score claims against the root without a prover.
pub const KIND_SCORE_ROOT: u32 = 37006;

/// NIP-ORG: org node — a role or team in a community's org chart
/// (parameterized replaceable, d = node id). Community-level and
/// global-only: addressed by `(pubkey, kind, d)` with no routing tag — a
/// stray `h` never channel-scopes it. Roles are seats humans and agents
/// hold; `parent` links form the hierarchy. See `docs/nips/NIP-ORG.md`.
pub const KIND_ORG_NODE: u32 = 37010;
/// NIP-ORG: org grant — a signed, scoped, revocable delegation of authority
/// (parameterized replaceable, d = grant id). Community-level and
/// global-only, no routing tag. Chains attenuate: each link conveys a
/// subset of its parent. See `docs/nips/NIP-ORG.md`.
pub const KIND_ORG_GRANT: u32 = 37011;
/// NIP-ORG: budget — a bound on an agent's or delegated scope's autonomous
/// action (parameterized replaceable, d = subject id). Community-level and
/// global-only, no routing tag. Bounds autonomy, never a human's own
/// actions. See `docs/nips/NIP-ORG.md`.
pub const KIND_ORG_BUDGET: u32 = 37012;

/// NIP-ORG: contribution record — a verified action with a multi-dimensional
/// profile, evidence, human-vs-AI attribution, and `informed-by` chain for
/// credit settlement (parameterized replaceable, d = action id).
/// Community-level and global-only, no routing tag. See
/// `docs/nips/NIP-ORG.md`.
pub const KIND_CONTRIBUTION_RECORD: u32 = 37013;
/// NIP-ORG: budget spend receipt — the Nostr mirror of a spend settled against
/// an onchain allowance bound to a kind:37012 budget (parameterized
/// replaceable, d = spend id). Community-level and global-only, no routing
/// tag. Advisory: the contract is the ledger, Nostr the record (NIP-LP rule).
/// See `docs/nips/NIP-ORG.md`.
pub const KIND_BUDGET_SPEND_RECEIPT: u32 = 37014;

/// NIP-ORG (Project Board): project pitch / team manifest — the board-facing
/// pitch of a project (one-line summary, description, and the declared roles
/// with their equity targets as `["role", <slug>, <label>, <pct>]` tags).
/// Parameterized replaceable, `d` = the project's org-node id (same id as its
/// kind:37010 node), so node and pitch replace together under one address.
/// Community-level and global-only, no routing tag — a stray `h` never
/// channel-scopes it. The org node carries the seat structure; this record
/// carries the prose and the ownership declaration the board renders.
pub const KIND_ORG_PITCH: u32 = 37015;
/// NIP-ORG (Project Board): project join request — a signed request from a
/// member to fill one declared role for a stated equity percentage.
/// Parameterized replaceable, `d` = `<node>/<role>/<requester-16>` so each
/// requester's thread has its own coordinate. The founder records a decline
/// by republishing the same `d` under their own key with
/// `content.decision = "declined"` — the NIP-ORG kind:37013 parallel-record
/// pattern; approval is *not* an event here, it is the kind:37011 ownership
/// grant (`["org", <pct>]` + `["role", <slug>]`), which is the canonical
/// equity record. Community-level and global-only, no routing tag.
pub const KIND_ORG_JOIN_REQUEST: u32 = 37016;

/// NIP-ORG (Discovery plane): EVM binding record — "which address holds this
/// seat", answerable from signed events alone (parameterized replaceable,
/// `d` = the bound address). Community-level and global-only, no routing tag.
///
/// # Wire contract (CONSUMED BY CLIENTS — do not change without updating
/// producers)
///
/// ```json
/// {
///   "v": 1,
///   "address": "0x…",
///   "siweMessageHash": "0x…",
///   "attestation": <EIP-712 envelope> | null,
///   "revoked": true
/// }
/// ```
///
/// - `d` — exactly one tag, lowercase `0x` + 40 hex of the bound EVM address.
/// - Tags — exactly one `["address", "0x…"]` (checksummed or lowercase;
///   must equal `d` case-insensitively), and optionally exactly one
///   `["chain", "<EIP-155 chain id>"]` (decimal; when an attestation is
///   present it MUST equal `attestation.domain.chain_id`).
/// - `content.v` — `1`.
/// - `content.address` — same address as `d` (any case; compared as bytes).
/// - `content.siweMessageHash` — `0x` + 64 hex: the EIP-191
///   `personal_sign` digest of the SIWE message the relay verified at bind
///   time (`buzz_evm_auth::personal_sign_digest`). A commitment/pointer a
///   client that holds the message can re-derive; ingest checks its shape
///   only (see below).
/// - `content.attestation` — the EIP-712 `NostrSigner` envelope exactly as
///   `POST /auth/siwe/register` stores it (`buzz_evm_auth::AttestationEnvelope`:
///   `{"attestation":{"account","npub","expires","nonce"},"domain":{…},"signature"}`),
///   or `null` on a revocation.
/// - `content.revoked` — optional boolean. `true` revokes the binding.
///
/// **Authorship**: the event MUST be signed by the bound npub itself — the
/// record claims *the author* holds `d`, never a third party.
///
/// **Ingest enforcement (anti-spoof; offline for an ordinary wallet, one RPC call
/// for a smart account)**: for a live
/// (non-revoked) record the `attestation` is REQUIRED and verified with
/// `AttestationEnvelope::verify_for_npub(author, now)` — EIP-712 signature
/// over the domain-separated digest, `attestation.npub` == event signer,
/// not expired — and `attestation.account` MUST equal `content.address`
/// (== `d`). A claim without that proof never lands. The SIWE leg
/// (`siweMessageHash`) CANNOT be re-verified at ingest: the record carries
/// only a hash, not the EIP-4361 message + `personal_sign` signature, so
/// ingest does not pretend to check it — the attestation is the proof.
///
/// **Smart accounts** (a passkey account, say) have no key to `ecrecover`: their
/// `attestation.signature` is not a 65-byte `r‖s‖v` but whatever the account
/// contract accepts. For such a live record ingest does the cheap checks above
/// (npub, account, expiry), then asks the account itself, over the configured
/// chain RPC (`BUZZ_EVM_AUTH`, `BUZZ_EVM_RPC_URL`, `BUZZ_EVM_CHAIN_ID`),
/// `isValidSignature(digest, signature)` (EIP-1271, or EIP-6492 while the account
/// is not deployed and a validator is configured). A server with no such
/// connection refuses the record rather than store an unverifiable claim. A
/// record whose chain id is not the server's is refused. A passkey account has no
/// SIWE message, so its `siweMessageHash` is `0x` + 64 zeros. A revocation
/// needs no chain check, smart account or not: withdrawing needs only the npub.
///
/// **Revocation**: same `(author, d)` republished with `content.revoked:
/// true` (NIP-ORG kind:37011 §Revocation — "republication of the same
/// `(issuer, d)` with `revoked: true`"). NIP-33 LWW makes it the head. A
/// revoked record needs no attestation — withdrawal requires only control
/// of the npub, mirroring `POST /auth/siwe/revoke` (a kind:27235 npub
/// proof, no EVM signature). When an attestation IS present on a revoked
/// record it must still verify signature/npub/account; expiry is not
/// enforced on withdrawal.
///
/// **Reader rule**: resolve per `(author, d)` — the newest event of that
/// coordinate wins (ties → lowest id); a foreign author's record for the
/// same `d` never suppresses or replaces an author's own head.
pub const KIND_EVM_BINDING: u32 = 37017;

/// NIP-ORG (Discovery plane): deployment record — "where is the Summoner"
/// (parameterized replaceable, `d` = `<chainId>:<role>`). Community-level
/// and global-only, no routing tag — a stray `h` never channel-scopes it.
///
/// # Wire contract (CONSUMED BY CLIENTS — do not change without updating
/// producers)
///
/// ```json
/// { "v": 1, "block": 123, "project": "<slug>", "note": "…" }
/// ```
///
/// - `d` — exactly one tag, `<chainId>:<role>`: decimal `chainId` (no
///   leading zeros, ≤20 digits) `:` one of `summoner` | `factory` |
///   `implementation`.
/// - Tags — exactly one of each: `["chain", "<chainId>"]` (equal to the
///   `d` chain segment), `["role", …]` (equal to the `d` role segment),
///   `["address", "0x…"]` (40-hex), `["tx", "0x…"]` (32-byte deploying tx
///   hash — required, exactly as kind:47005 receipts require theirs, so a
///   client can verify the deployment on-chain).
/// - `content.v` — `1`; `content.block` — non-zero decimal block number the
///   contract was deployed in; `content.project` (optional) — launch/org slug
///   `[a-z0-9][a-z0-9_-]{0,63}`; `content.note` (optional) — ≤256 chars.
///
/// **Authored by the deployer** (whoever signs with `BUZZ_PRIVATE_KEY`) —
/// the relay never holds keys. `DeployOrgDao.s.sol` writes the
/// `deployments/org-dao-<chainid>.json` input (roles + addresses + a
/// `broadcast` pointer at forge's `run-latest.json`, from which the CLI fills
/// `tx`/`block` — forge cannot expose the current run's tx hashes inside
/// `run()`) and prints the exact
/// `buzz launchpad deployment record --file …` command; the chain is the
/// ledger, Nostr the record (NIP-LP rule).
///
/// Roles, for a `DeployOrgDao` run: `summoner` = the majeur `Summoner`
/// CREATE2 factory (`OrgBinding.summoner()`), `factory` = the `OrgBinding`
/// summon-and-bind entry point, `implementation` = the `Moloch`
/// implementation the Summoner clones (emitted as `NewDAO` in the
/// Summoner's constructor).
pub const KIND_DEPLOYMENT_RECORD: u32 = 37018;

/// NIP-LP: work taken on — one person's statement that they are doing a piece
/// of work in a launch's work area: what they will deliver, who will use it,
/// and by when (parameterized replaceable, d = `<budget>:<work-area-id>`, so
/// one per person per work area). A later one replaces it; `released` ends it.
/// It carries no Shares, no rights and no exclusivity: awards still come only
/// from review and the DAO's vote. Global-only; exactly one `a` tag names the
/// launch. See `docs/nips/NIP-LP.md`.
pub const KIND_WORK_TAKEN_ON: u32 = 37019;
/// NIP-LP: project focus — what a launch's team works on now (at most three
/// items, each optionally naming a work area) and what it has decided not to
/// do (parameterized replaceable, d = launch id). Only the launch's author may
/// publish it: the relay requires the `a` tag's author to be the signer.
/// Global-only. See `docs/nips/NIP-LP.md`.
pub const KIND_PROJECT_FOCUS: u32 = 37020;

/// A season: a six-week group of projects with open entry, started by the platform's operator
/// (parameterized replaceable, `d` = `season-<n>`). Content is a small JSON object with the
/// season's number and its three dates (start, demo day, end). A later record with the same `d`
/// replaces an earlier one, which is how the operator moves a date. Only a key in the relay's
/// operator list may publish it; the relay checks the dates and the number at write. It carries no
/// money and no rights: entering a project is a record the project's own team signs (kind 47003,
/// `season-entry`). Global-only. See `docs/next-version/ROOM-AND-SEASON-RECORDS.md`.
pub const KIND_SEASON: u32 = 37021;

/// NIP-PLAY: a Play match host's public offer (parameterized replaceable, `d` = host id). Signed by the host's Nostr
/// key; content is a small JSON object with the host id, name, region, public URL, capacity, kind, package digests and
/// any hosting terms. It is a discovery record, not a credential: matchmaking still trusts only the allowlist and the
/// live registration/heartbeat, and this event carries no money or rights. Global-only. See `docs/play-games.md`.
pub const KIND_GAME_HOST_OFFER: u32 = 37022;

/// NIP-PLAY: a host-published copy of a match receipt (parameterized replaceable, `d` = match key). Signed by the
/// host's Nostr key; content carries the platform-signed match receipt and its claims (matchKey, packageId, hostId,
/// hostKind, hostShareBps, roomId, issuedAt). The platform receipt is the authority; the host event makes it public.
/// Global-only. See `docs/play-games.md`.
pub const KIND_GAME_MATCH_RECEIPT: u32 = 37023;

/// NIP-LP: work check run — one signed record of having run a claim's declared
/// checks against a local artifact (regular, append-only; 47009 is retired).
///
/// Signed by whoever ran the checks (typically the contributor or their
/// agent). It references the claim identity via tags — exactly one `a`
/// (`37001:<launch-author>:<launch-id>`), one `claim` (`0x` + 64 hex claim
/// id), one `evidence` (`0x` + 64 hex: the evidence hash the checks ran
/// against, equal to the claim's committed evidence hash for the run to be
/// relevant) and one `mandate` (`0x` + 40 hex) — and carries the executed
/// results in `content`:
///
/// ```json
/// {
///   "v": 1,
///   "run": "<0x + 64 hex sha256 over the run's identity inputs>",
///   "claim": { "id": "<0x64hex>", "mandate": "<0x40hex>" },
///   "evidenceHash": "<0x64hex>",
///   "criteria": {
///     "claimCheck": { "hash": "<0x64hex>", "words": "…" | null },
///     "workArea":   { "hash": "<0x64hex>", "words": "…" | null }
///   },
///   "checks": [{
///     "name": "<≤64 chars>", "argv": ["…"], "auxiliary": false,
///     "status": "passed" | "failed" | "timed-out" | "not-run",
///     "exitStatus": null | 0..255, "stdout": "…", "stderr": "…",
///     "truncated": false, "startedAt": 0, "endedAt": 0, "durationMs": 0
///   }],
///   "envNames": [], "artifacts": [],
///   "limitations": ["…"],
///   "model": { "service": "…", "summary": "…", "disclosure": "…" }
/// }
/// ```
///
/// `checks[].argv` is the exact argv that was executed — the runner passes it
/// to the program entry point directly, with no shell, so a single string is
/// never interpreted as a command line. `auxiliary = true` means the check
/// mapped to no accepted criterion and is labelled as such. `not-run` marks a
/// check the overall time budget skipped; `timed-out` marks one the per-check
/// budget stopped (whole process tree, SIGKILL) — its result is unknown and
/// is reported as such, never as a pass. Output excerpts are bounded per
/// stream with `truncated` marking a cut, and obvious secrets were scrubbed
/// before signing. `criteria.words` carries the words of an accepted criterion
/// the run itself hash-bound (`criteria.*.hash`), so a reader can re-check the
/// binding; `model` is optional and clearly separate: model interpretation,
/// checked output only, no confidence or verdict authority.
///
/// These are the contributor's own execution records, not independent
/// verification: the runner never fetches network resources, its environment
/// starts empty beyond what the operator explicitly passed, and a creator
/// agent's self-assessment is never labelled a verification. A reviewer's
/// verdict stays theirs; this record is evidence to read, not a proof.
///
/// Stored globally (channel_id = NULL) like the other NIP-LP mirrors — a
/// stray `h` never channel-scopes it. Every run is a new event; the newest
/// record for a `(claim id, evidence hash)` pair is what reviewers read,
/// older ones kept as history.
pub const KIND_WORK_CHECK_RUN: u32 = 47010;

/// A play of a playable project: one person (or one tab) has opened the game and is playing it.
///
/// Regular, append-only member event, stored globally. `a` names the project
/// (`37001:<founder>:<id>`); `session` is a random value chosen by the player
/// for one sitting. The player sends the same session again while the game is
/// open, so readers can tell one play (distinct sessions) from whether somebody
/// is playing now (a play in the last few minutes). It carries no money, no
/// rights and no score; a client could lie about it, so nothing but a displayed
/// count may depend on it.
pub const KIND_GAME_PLAY: u32 = 47011;

/// A clip shared about a playable project: a short note naming the game coordinate, with optional media.
///
/// Regular, append-only member event, stored globally. `a` names the project; `p` names its author so a reader can show
/// the founder; an optional `e` names the play record it came from. It is a social post, not a right or a payment.
pub const KIND_GAME_CLIP: u32 = 47012;

/// Creaton Game Framework: a world server's public offer (parameterized replaceable, `d` =
/// `worldId:shardId:serverId`). Signed by the host's Nostr key; content is the JCS signed world manifest, with tags for
/// world, shard, server, ruleset, manifest hash and expiry. It is a directory record, never a join credential.
///
/// Relay ingest accepts and publishes it as a public directory record (like `KIND_GAME_HOST_OFFER`); the relay does
/// not validate the game manifest, which is client-side. See `docs/game-framework/PROTOCOL.md`.
pub const KIND_WORLD_OFFER: u32 = 37025;

/// Creaton Game Framework: an ephemeral player-session proof (kind 27000) used locally between a player client and a
/// world host to prove control of a Nostr key for a single join, portal consent, portal acceptance, export or import.
/// It is never published to a relay and must not be stored. See `packages/game-framework/src/auth.ts`,
/// `packages/game-framework/src/portal.ts` and `docs/game-framework/PROTOCOL.md`.
pub const KIND_PLAYER_SESSION_PROOF: u32 = 27000;

/// All registered kind constants — used for duplicate detection and iteration.
pub const ALL_KINDS: &[u32] = &[
    KIND_PROFILE,
    KIND_TEXT_NOTE,
    KIND_CONTACT_LIST,
    KIND_MUTE_LIST,
    KIND_PIN_LIST,
    KIND_NIP65_RELAY_LIST_METADATA,
    KIND_BOOKMARK_LIST,
    KIND_EMOJI_LIST,
    KIND_FOLLOW_SET,
    KIND_BOOKMARK_SET,
    KIND_EMOJI_SET,
    KIND_CHANNEL_METADATA,
    KIND_DELETION,
    KIND_REPOST,
    KIND_GENERIC_REPOST,
    KIND_REACTION,
    KIND_GIFT_WRAP,
    KIND_FILE_METADATA,
    KIND_POLL_RESPONSE,
    KIND_POLL,
    KIND_COMMENT,
    KIND_HIGHLIGHT,
    KIND_DM_RELAY_LIST,
    KIND_BLOSSOM_SERVER_LIST,
    KIND_AGENT_PROFILE,
    KIND_AGENT_ENGRAM,
    KIND_EVENT_REMINDER,
    KIND_PERSONA,
    KIND_TEAM,
    KIND_MANAGED_AGENT,
    KIND_TEAM_CATALOG,
    KIND_PRIVATE_MANAGED_AGENT,
    KIND_SKILL,
    KIND_REPORT,
    KIND_PRODUCT_FEEDBACK,
    KIND_NIP29_PUT_USER,
    KIND_NIP29_REMOVE_USER,
    KIND_NIP29_EDIT_METADATA,
    KIND_NIP29_DELETE_EVENT,
    KIND_NIP29_CREATE_GROUP,
    KIND_NIP29_DELETE_GROUP,
    KIND_NIP29_CREATE_INVITE,
    KIND_NIP29_JOIN_REQUEST,
    KIND_NIP29_LEAVE_REQUEST,
    KIND_MODERATION_BAN,
    KIND_MODERATION_UNBAN,
    KIND_MODERATION_TIMEOUT,
    KIND_MODERATION_UNTIMEOUT,
    KIND_MODERATION_RESOLVE_REPORT,
    KIND_BOARD_LOCK_THREAD,
    KIND_BOARD_UNLOCK_THREAD,
    KIND_BOARD_PIN_THREAD,
    KIND_BOARD_UNPIN_THREAD,
    KIND_BOARD_MUTE,
    KIND_BOARD_UNMUTE,
    KIND_BOARD_SET_RULES,
    KIND_BOARD_APPOINT_MODERATOR,
    KIND_BOARD_REMOVE_MODERATOR,
    RELAY_ADMIN_ADD_MEMBER,
    RELAY_ADMIN_REMOVE_MEMBER,
    RELAY_ADMIN_CHANGE_ROLE,
    RELAY_ADMIN_SET_WORKSPACE_PROFILE,
    RELAY_ADMIN_SET_ACCESS,
    KIND_NIP43_MEMBERSHIP_LIST,
    KIND_NIP43_MEMBER_ADDED,
    KIND_NIP43_MEMBER_REMOVED,
    KIND_NIP43_LEAVE_REQUEST,
    KIND_IA_ARCHIVE_REQUEST,
    KIND_IA_UNARCHIVE_REQUEST,
    KIND_IA_ARCHIVED,
    KIND_IA_UNARCHIVED,
    KIND_IA_ARCHIVED_LIST,
    KIND_NIP29_GROUP_METADATA,
    KIND_NIP29_GROUP_ADMINS,
    KIND_NIP29_GROUP_MEMBERS,
    KIND_NIP29_GROUP_ROLES,
    KIND_THREAD_SUMMARY,
    KIND_WINDOW_BOUNDS,
    KIND_THREAD_WINDOW_BOUNDS,
    KIND_BOARD_STATE,
    KIND_PROJECT_NUMBERS,
    KIND_PRESENCE_UPDATE,
    KIND_TYPING_INDICATOR,
    KIND_WIKI_SYNC,
    KIND_HUDDLE_REACTION,
    KIND_BLOSSOM_AUTH,
    KIND_PAIRING,
    KIND_AGENT_OBSERVER_FRAME,
    KIND_LIVE_ENDED,
    KIND_LIVE_HEAD,
    KIND_HTTP_AUTH,
    KIND_STREAM_MESSAGE,
    KIND_STREAM_MESSAGE_V2,
    KIND_STREAM_MESSAGE_EDIT,
    KIND_STREAM_REMINDER,
    KIND_STREAM_MESSAGE_DIFF,
    KIND_CANVAS,
    KIND_SYSTEM_MESSAGE,
    KIND_CHANNEL_SUMMARY,
    KIND_PRESENCE_SNAPSHOT,
    KIND_DM_VISIBILITY,
    KIND_DM_OPEN,
    KIND_DM_ADD_MEMBER,
    KIND_DM_HIDE,
    KIND_DM_CREATED,
    KIND_JOB_REQUEST,
    KIND_JOB_ACCEPTED,
    KIND_JOB_PROGRESS,
    KIND_JOB_RESULT,
    KIND_JOB_CANCEL,
    KIND_JOB_ERROR,
    KIND_MEMBER_ADDED_NOTIFICATION,
    KIND_MEMBER_REMOVED_NOTIFICATION,
    KIND_AGENT_TURN_METRIC,
    KIND_AGENT_WIKI_PAGE,
    KIND_WORKFLOW_DEF,
    KIND_LONG_FORM,
    KIND_USER_STATUS,
    KIND_READ_STATE,
    KIND_FORUM_POST,
    KIND_ARTIFACT,
    KIND_ARTIFACT_REMOVAL,
    KIND_FORUM_VOTE,
    KIND_FORUM_COMMENT,
    KIND_BOARD_MODERATION_LOG,
    KIND_WORKFLOW_TRIGGER,
    KIND_APPROVAL_GRANT,
    KIND_APPROVAL_DENY,
    KIND_WORKFLOW_TRIGGERED,
    KIND_WORKFLOW_STEP_STARTED,
    KIND_WORKFLOW_STEP_COMPLETED,
    KIND_WORKFLOW_STEP_FAILED,
    KIND_WORKFLOW_COMPLETED,
    KIND_WORKFLOW_FAILED,
    KIND_WORKFLOW_CANCELLED,
    KIND_WORKFLOW_APPROVAL_REQUESTED,
    KIND_WORKFLOW_APPROVAL_GRANTED,
    KIND_WORKFLOW_APPROVAL_DENIED,
    KIND_AUDIT_ENTRY,
    KIND_HUDDLE_STARTED,
    KIND_HUDDLE_PARTICIPANT_JOINED,
    KIND_HUDDLE_PARTICIPANT_LEFT,
    KIND_HUDDLE_ENDED,
    KIND_HUDDLE_LIVENESS,
    KIND_HUDDLE_GUIDELINES,
    KIND_MEDIA_UPLOAD,
    KIND_GIT_REPO_ANNOUNCEMENT,
    KIND_GIT_REPO_STATE,
    KIND_GIT_PATCH,
    KIND_GIT_PULL_REQUEST,
    KIND_GIT_PR_UPDATE,
    KIND_GIT_ISSUE,
    KIND_GIT_STATUS_OPEN,
    KIND_GIT_STATUS_MERGED,
    KIND_GIT_STATUS_CLOSED,
    KIND_GIT_STATUS_DRAFT,
    KIND_PROJECT,
    KIND_LAUNCH_RECORD,
    KIND_LAUNCH_BID,
    KIND_LAUNCH_UPDATE,
    KIND_LAUNCH_PROPOSAL,
    KIND_LAUNCH_RECEIPT,
    KIND_SCORE_ROOT,
    KIND_ORG_NODE,
    KIND_ORG_GRANT,
    KIND_ORG_BUDGET,
    KIND_CONTRIBUTION_RECORD,
    KIND_BUDGET_SPEND_RECEIPT,
    KIND_ORG_PITCH,
    KIND_ORG_JOIN_REQUEST,
    KIND_EVM_BINDING,
    KIND_DEPLOYMENT_RECORD,
    // Registered late: the constants existed but were missing from this list,
    // so a colliding new kind would not have been caught by
    // `no_duplicate_kind_values`. `all_kind_constants_are_registered` now fails
    // when a `pub const ...: u32` kind is defined but not listed here.
    KIND_AUTH,
    KIND_NOSTR_IDENTITY_BINDING,
    KIND_PUSH_LEASE,
    KIND_AGENT_CAPABILITIES,
    KIND_AGENT_TASK,
    KIND_TEAM_STRATEGY,
    KIND_TEAM_RUN,
    KIND_TEAM_TURN,
    KIND_WIKI_PAGE,
    KIND_WIKI_CORRECTION,
    KIND_ROYALTY_SCHEDULE,
    KIND_ROYALTY_CLOSE,
    KIND_FORECAST,
    KIND_WORK_TAKEN_ON,
    KIND_PROJECT_FOCUS,
    KIND_SEASON,
    KIND_GAME_HOST_OFFER,
    KIND_GAME_MATCH_RECEIPT,
    KIND_WORK_CHECK_RUN,
    KIND_GAME_PLAY,
    KIND_GAME_CLIP,
    KIND_WORLD_OFFER,
    KIND_PLAYER_SESSION_PROOF,
];

/// Returns `true` if `kind` is in the ephemeral range (20000–29999).
pub const fn is_ephemeral(kind: u32) -> bool {
    kind >= EPHEMERAL_KIND_MIN && kind <= EPHEMERAL_KIND_MAX
}

/// Returns `true` if `kind` is replaceable (NIP-01: kinds 0, 3, 41, 10000–19999).
/// NIP-33 parameterized-replaceable kinds (30000–39999) use a different replacement
/// key (includes `d`-tag) and are handled separately via `replace_parameterized_event`.
pub const fn is_replaceable(kind: u32) -> bool {
    matches!(kind, 0 | 3 | KIND_CHANNEL_METADATA | 10000..=19999)
}

/// Returns `true` if `kind` is in the NIP-33 parameterized replaceable range (30000–39999).
///
/// These events are keyed by `(pubkey, kind, d_tag)` — the latest `created_at` wins.
pub const fn is_parameterized_replaceable(kind: u32) -> bool {
    kind >= PARAM_REPLACEABLE_KIND_MIN && kind <= PARAM_REPLACEABLE_KIND_MAX
}

/// Slug-addressed fork kinds that sit OUTSIDE the NIP-33 window but are read
/// by their `d` tag: the human wiki (44001), the agent wiki (44002), fleet
/// capabilities/tasks (44010/44011) and the team strategy/run/turn kinds
/// (44020–44022).
///
/// The relay materializes the first `d` tag of these events into the indexed
/// `events.d_tag` column so server-side readers (`/governance.md`, the
/// `d_tag`/`d_tags` query pushdown) can find them. They stay REGULAR events:
/// every revision is stored and replacement is read-side last-write-wins, so
/// this list must never be consulted by replacement logic (use
/// [`is_parameterized_replaceable`] for that).
pub const D_TAG_ADDRESSED_KINDS: [u32; 8] = [
    KIND_WIKI_PAGE,
    KIND_AGENT_WIKI_PAGE,
    KIND_WIKI_CORRECTION,
    KIND_AGENT_CAPABILITIES,
    KIND_AGENT_TASK,
    KIND_TEAM_STRATEGY,
    KIND_TEAM_RUN,
    KIND_TEAM_TURN,
];

/// Returns `true` if `kind` is one of [`D_TAG_ADDRESSED_KINDS`]: a regular
/// (non-replaceable) kind whose `d` tag is materialized for lookup.
pub const fn is_d_tag_addressed(kind: u32) -> bool {
    let mut i = 0;
    while i < D_TAG_ADDRESSED_KINDS.len() {
        if D_TAG_ADDRESSED_KINDS[i] == kind {
            return true;
        }
        i += 1;
    }
    false
}

/// Returns `true` if `kind` is a workflow execution event (46001–46012).
/// These must not trigger workflows (prevents infinite loops).
pub const fn is_workflow_execution_kind(kind: u32) -> bool {
    kind >= KIND_WORKFLOW_TRIGGERED && kind <= KIND_WORKFLOW_APPROVAL_DENIED
}

/// Returns `true` if `kind` is a NIP-43 relay membership admin command (9030–9032)
/// or a Buzz community admin command (9033 workspace profile, 9034 who may join).
pub const fn is_relay_admin_kind(kind: u32) -> bool {
    matches!(
        kind,
        RELAY_ADMIN_ADD_MEMBER
            | RELAY_ADMIN_REMOVE_MEMBER
            | RELAY_ADMIN_CHANGE_ROLE
            | RELAY_ADMIN_SET_WORKSPACE_PROFILE
            | RELAY_ADMIN_SET_ACCESS
    )
}

/// Returns `true` if `kind` is a NIP-IA identity archival request (9035–9036).
///
/// Only the user-signed *request* kinds are matched. The relay-signed delta and
/// snapshot kinds (8002/8003/13535) are emitted by the relay, never ingested as
/// commands, so they are intentionally excluded.
pub const fn is_identity_archive_request_kind(kind: u32) -> bool {
    matches!(kind, KIND_IA_ARCHIVE_REQUEST | KIND_IA_UNARCHIVE_REQUEST)
}

/// Returns `true` if `kind` is a Buzz command kind that requires transactional execution.
pub const fn is_command_kind(kind: u32) -> bool {
    matches!(
        kind,
        KIND_WORKFLOW_DEF
            | KIND_DM_OPEN
            | KIND_DM_ADD_MEMBER
            | KIND_DM_HIDE
            | KIND_WORKFLOW_TRIGGER
            | KIND_APPROVAL_GRANT
            | KIND_APPROVAL_DENY
    )
}

/// Returns `true` if `kind` may only be authored by the relay.
/// Client submission of these kinds must be rejected.
pub const fn is_relay_only_kind(kind: u32) -> bool {
    matches!(
        kind,
        KIND_ARTIFACT_REMOVAL
            | KIND_NIP43_MEMBERSHIP_LIST
            | KIND_CHANNEL_SUMMARY
            | KIND_PRESENCE_SNAPSHOT
            | KIND_DM_VISIBILITY
            | KIND_THREAD_SUMMARY
            | KIND_WINDOW_BOUNDS
            | KIND_THREAD_WINDOW_BOUNDS
            | KIND_BOARD_STATE
            | KIND_BOARD_MODERATION_LOG
            | KIND_SYSTEM_MESSAGE
            | KIND_PROJECT_NUMBERS
    )
}

/// Extract the kind from a nostr Event as u32.
/// NIP-01 specifies kind as an unsigned integer; u32 covers the full range.
pub fn event_kind_u32(event: &nostr::Event) -> u32 {
    event.kind.as_u16() as u32
}

/// Extract the kind from a nostr Event as i32 (for Postgres INT columns).
/// Safe: all Buzz kinds fit in i32 (max 65535 < i32::MAX).
pub fn event_kind_i32(event: &nostr::Event) -> i32 {
    event.kind.as_u16() as i32
}

// Compile-time: new kinds are in the expected ranges.
const _: () = assert!(is_replaceable(KIND_AGENT_PROFILE)); // 10100 ∈ 10000–19999
const _: () = assert!(is_parameterized_replaceable(KIND_PERSONA)); // 30175 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_TEAM)); // 30176 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_MANAGED_AGENT)); // 30177 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_TEAM_CATALOG)); // 30178 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_PRIVATE_MANAGED_AGENT)); // 30179 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_SKILL)); // 30180 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_WORKFLOW_DEF)); // 30620 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_EVENT_REMINDER)); // 30300 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_DM_VISIBILITY)); // 30622 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_PROJECT)); // 30621 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_LAUNCH_RECORD)); // 37001 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_SCORE_ROOT)); // 37006 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_ORG_NODE)); // 37010 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_ORG_GRANT)); // 37011 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_ORG_BUDGET)); // 37012 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_CONTRIBUTION_RECORD)); // 37013 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_BUDGET_SPEND_RECEIPT)); // 37014 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_ORG_PITCH)); // 37015 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_ORG_JOIN_REQUEST)); // 37016 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_EVM_BINDING)); // 37017 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_DEPLOYMENT_RECORD)); // 37018 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_WORK_TAKEN_ON)); // 37019 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_PROJECT_FOCUS)); // 37020 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_SEASON)); // 37021 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_GAME_HOST_OFFER)); // 37022 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_GAME_MATCH_RECEIPT)); // 37023 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_WORLD_OFFER)); // 37025 ∈ 30000–39999
const _: () = assert!(!is_ephemeral(KIND_WORLD_OFFER));
const _: () = assert!(KIND_WORLD_OFFER <= u16::MAX as u32);
// Player-session proofs are ephemeral host-auth events (27000 ∈ 20000–29999): never stored or replaced.
const _: () = assert!(is_ephemeral(KIND_PLAYER_SESSION_PROOF));
const _: () = assert!(!is_replaceable(KIND_PLAYER_SESSION_PROOF));
const _: () = assert!(!is_parameterized_replaceable(KIND_PLAYER_SESSION_PROOF));
const _: () = assert!(KIND_PLAYER_SESSION_PROOF <= u16::MAX as u32);
// Work check runs are append-only regular events: every run is kept, the
// newest per (claim id, evidence hash) wins on the read side. There is
// deliberately NO `assert!(is_parameterized_replaceable(...))` — the record
// must not replace under a d-tag coordinate.
const _: () = assert!(!is_ephemeral(KIND_WORK_CHECK_RUN));
const _: () = assert!(!is_replaceable(KIND_WORK_CHECK_RUN));
const _: () = assert!(!is_parameterized_replaceable(KIND_WORK_CHECK_RUN));
const _: () = assert!(KIND_WORK_CHECK_RUN <= u16::MAX as u32);
// A play is also append-only: every play and heartbeat is kept, and readers
// count distinct sessions and recent players. Never replaceable by a d-tag.
const _: () = assert!(!is_ephemeral(KIND_GAME_PLAY));
const _: () = assert!(!is_replaceable(KIND_GAME_PLAY));
const _: () = assert!(!is_parameterized_replaceable(KIND_GAME_PLAY));
const _: () = assert!(KIND_GAME_PLAY <= u16::MAX as u32);
const _: () = assert!(is_parameterized_replaceable(KIND_THREAD_SUMMARY)); // 39005 ∈ 30000–39999
const _: () = assert!(is_parameterized_replaceable(KIND_WINDOW_BOUNDS)); // 39006 ∈ 30000–39999

// Compile-time: NIP-34 parameterized replaceable kinds are in the correct range.
const _: () = assert!(
    KIND_GIT_REPO_ANNOUNCEMENT >= PARAM_REPLACEABLE_KIND_MIN
        && KIND_GIT_REPO_ANNOUNCEMENT <= PARAM_REPLACEABLE_KIND_MAX
);
const _: () = assert!(
    KIND_GIT_REPO_STATE >= PARAM_REPLACEABLE_KIND_MIN
        && KIND_GIT_REPO_STATE <= PARAM_REPLACEABLE_KIND_MAX
);

// Compile-time: all Buzz kind constants fit in nostr's u16-backed Kind.
const _: () = assert!(KIND_AUTH <= u16::MAX as u32);
const _: () = assert!(KIND_CANVAS <= u16::MAX as u32);
const _: () = assert!(KIND_HUDDLE_GUIDELINES <= u16::MAX as u32);
const _: () = assert!(EPHEMERAL_KIND_MIN < EPHEMERAL_KIND_MAX);
// Compile-time: KIND_AGENT_TURN_METRIC is a regular stored kind (not ephemeral, not replaceable).
const _: () = assert!(!is_ephemeral(KIND_AGENT_TURN_METRIC));
const _: () = assert!(!is_replaceable(KIND_AGENT_TURN_METRIC));
const _: () = assert!(!is_parameterized_replaceable(KIND_AGENT_TURN_METRIC));
const _: () = assert!(KIND_AGENT_TURN_METRIC <= u16::MAX as u32);
// Agent wiki pages (44002) are addressable via their `d` tag but live OUTSIDE
// the NIP-33 parameterized-replaceable range (30000–39999), exactly like the
// human wiki page kind 44001: every revision is stored, and the newest event
// per (pubkey, kind, d) wins on the read side. There is deliberately NO
// `assert!(is_parameterized_replaceable(...))` here — that predicate is
// range-bound and 44002 must not pretend to be NIP-33 replaceable.
const _: () = assert!(!is_ephemeral(KIND_AGENT_WIKI_PAGE));
const _: () = assert!(!is_replaceable(KIND_AGENT_WIKI_PAGE));
const _: () = assert!(!is_parameterized_replaceable(KIND_AGENT_WIKI_PAGE));
const _: () = assert!(KIND_AGENT_WIKI_PAGE <= u16::MAX as u32);
// Moderation kinds fit u16 and are neither replaceable nor ephemeral:
// 1984 is a regular event (persisted to the queue, never fanned out);
// 9040–9044 are direct commands (executed, never stored).
const _: () = assert!(KIND_REPORT <= u16::MAX as u32);
const _: () = assert!(KIND_MODERATION_RESOLVE_REPORT <= u16::MAX as u32);
const _: () = assert!(!is_ephemeral(KIND_REPORT));
const _: () = assert!(is_moderation_command_kind(KIND_MODERATION_BAN));
const _: () = assert!(is_moderation_command_kind(KIND_MODERATION_RESOLVE_REPORT));
const _: () = assert!(!is_moderation_command_kind(KIND_REPORT));
const _: () = assert!(is_board_moderation_command_kind(KIND_BOARD_LOCK_THREAD));
const _: () = assert!(is_board_moderation_command_kind(
    KIND_BOARD_REMOVE_MODERATOR
));
const _: () = assert!(!is_moderation_command_kind(KIND_BOARD_MUTE));
const _: () = assert!(!is_board_moderation_command_kind(KIND_MODERATION_TIMEOUT));
const _: () = assert!(is_parameterized_replaceable(KIND_BOARD_STATE));
const _: () = assert!(is_parameterized_replaceable(KIND_PROJECT_NUMBERS));
const _: () = assert!(!is_replaceable(KIND_BOARD_MODERATION_LOG));

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_duplicate_kind_values() {
        let mut seen = std::collections::HashSet::new();
        for &k in ALL_KINDS {
            assert!(seen.insert(k), "duplicate kind value: {k}");
        }
    }

    #[test]
    fn all_kind_constants_are_registered() {
        // Source-level completeness check: every `pub const NAME: u32` kind
        // defined in this file must be named in `ALL_KINDS`, otherwise
        // duplicate detection silently skips it (as happened for the wiki,
        // fleet, team and royalty kinds).
        const SOURCE: &str = include_str!("kind.rs");
        // Range bounds, not kinds.
        const NOT_KINDS: [&str; 4] = [
            "EPHEMERAL_KIND_MIN",
            "EPHEMERAL_KIND_MAX",
            "PARAM_REPLACEABLE_KIND_MIN",
            "PARAM_REPLACEABLE_KIND_MAX",
        ];
        let list_start = SOURCE
            .find("pub const ALL_KINDS: &[u32] = &[")
            .expect("ALL_KINDS definition");
        let list_end = list_start + SOURCE[list_start..].find("\n];").expect("end of ALL_KINDS");
        let listed = &SOURCE[list_start..list_end];
        let definitions_end = SOURCE.find("#[cfg(test)]").expect("test module marker");
        let mut missing = Vec::new();
        for line in SOURCE[..definitions_end].lines() {
            let Some(rest) = line.strip_prefix("pub const ") else {
                continue;
            };
            let Some((name, ty)) = rest.split_once(':') else {
                continue;
            };
            if !ty.trim_start().starts_with("u32 =") || NOT_KINDS.contains(&name) {
                continue;
            }
            let registered = listed
                .lines()
                .any(|entry| entry.trim().trim_end_matches(',') == name);
            if !registered {
                missing.push(name.to_owned());
            }
        }
        assert!(
            missing.is_empty(),
            "kind constants missing from ALL_KINDS: {missing:?}"
        );
    }

    #[test]
    fn audit_entries_are_admin_only_and_registered() {
        assert!(ADMIN_ONLY_KINDS.contains(&KIND_AUDIT_ENTRY));
        assert!(is_admin_only_kind(KIND_AUDIT_ENTRY));
        assert!(!is_admin_only_kind(KIND_STREAM_MESSAGE));
        for kind in ADMIN_ONLY_KINDS {
            assert!(
                ALL_KINDS.contains(kind),
                "admin-only kind {kind} unregistered"
            );
        }
        // The admin gate is a role gate: it must not be confused with the
        // author/#p gates, which would 403 an admin reading someone else's rows.
        assert!(!AUTHOR_ONLY_KINDS.contains(&KIND_AUDIT_ENTRY));
        assert!(!P_GATED_KINDS.contains(&KIND_AUDIT_ENTRY));
        assert!(!RESULT_GATED_KINDS.contains(&KIND_AUDIT_ENTRY));
    }

    #[test]
    fn nip43_membership_snapshot_is_relay_only() {
        assert!(is_relay_only_kind(KIND_NIP43_MEMBERSHIP_LIST));
        assert!(!is_relay_only_kind(KIND_NIP43_LEAVE_REQUEST));
    }

    #[test]
    fn board_state_and_log_are_relay_only() {
        assert!(is_relay_only_kind(KIND_BOARD_STATE));
        assert!(is_relay_only_kind(KIND_BOARD_MODERATION_LOG));
        assert!(!is_relay_only_kind(KIND_BOARD_LOCK_THREAD));
    }

    #[test]
    fn project_numbers_are_relay_only_and_addressable() {
        assert_eq!(KIND_PROJECT_NUMBERS, 39009);
        assert!(is_relay_only_kind(KIND_PROJECT_NUMBERS));
        assert!(is_parameterized_replaceable(KIND_PROJECT_NUMBERS));
    }

    #[test]
    fn system_message_is_relay_only() {
        // Room notes ("X was added by Y") are written only by the relay;
        // a member-signed 40099 would render as a server notice.
        assert!(is_relay_only_kind(KIND_SYSTEM_MESSAGE));
        assert!(!is_relay_only_kind(KIND_STREAM_MESSAGE_V2));
    }

    #[test]
    fn thread_window_bounds_is_relay_only() {
        assert_eq!(KIND_THREAD_WINDOW_BOUNDS, 39007);
        assert!(is_relay_only_kind(KIND_THREAD_WINDOW_BOUNDS));
    }

    #[test]
    fn parameterized_replaceable_range() {
        assert!(!is_parameterized_replaceable(29999));
        assert!(is_parameterized_replaceable(30000));
        assert!(is_parameterized_replaceable(30023)); // NIP-23 long-form
        assert!(is_parameterized_replaceable(39000)); // NIP-29 group metadata
        assert!(is_parameterized_replaceable(39999));
        assert!(!is_parameterized_replaceable(40000));
    }

    #[test]
    fn work_check_run_is_a_regular_registered_kind() {
        // The check-run record (47010) is a regular append-only member event:
        // never ephemeral, never NIP-33 replaceable, and registered in
        // ALL_KINDS so the duplicate detector covers it.
        assert_eq!(KIND_WORK_CHECK_RUN, 47010);
        assert!(ALL_KINDS.contains(&KIND_WORK_CHECK_RUN));
        assert!(!is_ephemeral(KIND_WORK_CHECK_RUN));
        assert!(!is_replaceable(KIND_WORK_CHECK_RUN));
        assert!(!is_parameterized_replaceable(KIND_WORK_CHECK_RUN));
        assert!(!is_relay_only_kind(KIND_WORK_CHECK_RUN));
        // Not a command / admin / gate-carrying kind: an ordinary member write.
        assert!(!gate_carrying_kind(KIND_WORK_CHECK_RUN));
    }

    #[test]
    fn game_host_offer_is_a_parameterized_replaceable_registered_kind() {
        assert_eq!(KIND_GAME_HOST_OFFER, 37022);
        assert!(ALL_KINDS.contains(&KIND_GAME_HOST_OFFER));
        assert!(is_parameterized_replaceable(KIND_GAME_HOST_OFFER));
        assert!(!gate_carrying_kind(KIND_GAME_HOST_OFFER));
    }

    #[test]
    fn game_match_receipt_is_a_parameterized_replaceable_registered_kind() {
        assert_eq!(KIND_GAME_MATCH_RECEIPT, 37023);
        assert!(ALL_KINDS.contains(&KIND_GAME_MATCH_RECEIPT));
        assert!(is_parameterized_replaceable(KIND_GAME_MATCH_RECEIPT));
        assert!(!gate_carrying_kind(KIND_GAME_MATCH_RECEIPT));
    }

    #[test]
    fn world_offer_is_a_parameterized_replaceable_registered_kind() {
        assert_eq!(KIND_WORLD_OFFER, 37025);
        assert!(ALL_KINDS.contains(&KIND_WORLD_OFFER));
        assert!(is_parameterized_replaceable(KIND_WORLD_OFFER));
        assert!(!is_ephemeral(KIND_WORLD_OFFER));
        assert!(!is_relay_only_kind(KIND_WORLD_OFFER));
        assert!(!gate_carrying_kind(KIND_WORLD_OFFER));
    }

    #[test]
    fn player_session_proof_is_an_ephemeral_registered_kind() {
        // Session proofs (27000) are local host-auth events, never published:
        // registered so the kind number is owned and duplicate-checked, but
        // they must not be replaceable or stored.
        assert_eq!(KIND_PLAYER_SESSION_PROOF, 27000);
        assert!(ALL_KINDS.contains(&KIND_PLAYER_SESSION_PROOF));
        assert!(is_ephemeral(KIND_PLAYER_SESSION_PROOF));
        assert!(!is_replaceable(KIND_PLAYER_SESSION_PROOF));
        assert!(!is_parameterized_replaceable(KIND_PLAYER_SESSION_PROOF));
        assert!(!is_relay_only_kind(KIND_PLAYER_SESSION_PROOF));
        assert!(!gate_carrying_kind(KIND_PLAYER_SESSION_PROOF));
    }

    #[test]
    fn game_play_is_a_regular_registered_kind() {
        // A play is an append-only member statement, kept globally: never
        // ephemeral or NIP-33 replaceable, and registered for the duplicate
        // detector.
        assert_eq!(KIND_GAME_PLAY, 47011);
        assert!(ALL_KINDS.contains(&KIND_GAME_PLAY));
        assert!(!is_ephemeral(KIND_GAME_PLAY));
        assert!(!is_replaceable(KIND_GAME_PLAY));
        assert!(!is_parameterized_replaceable(KIND_GAME_PLAY));
        assert!(!is_relay_only_kind(KIND_GAME_PLAY));
        assert!(!gate_carrying_kind(KIND_GAME_PLAY));
    }

    #[test]
    fn game_clip_is_a_regular_registered_kind() {
        assert_eq!(KIND_GAME_CLIP, 47012);
        assert!(ALL_KINDS.contains(&KIND_GAME_CLIP));
        assert!(!is_ephemeral(KIND_GAME_CLIP));
        assert!(!is_replaceable(KIND_GAME_CLIP));
        assert!(!is_parameterized_replaceable(KIND_GAME_CLIP));
        assert!(!is_relay_only_kind(KIND_GAME_CLIP));
        assert!(!gate_carrying_kind(KIND_GAME_CLIP));
    }

    fn gate_carrying_kind(kind: u32) -> bool {
        is_admin_only_kind(kind)
            || AUTHOR_ONLY_KINDS.contains(&kind)
            || P_GATED_KINDS.contains(&kind)
            || RESULT_GATED_KINDS.contains(&kind)
            || SHARED_GATED_KINDS.contains(&kind)
            || is_relay_admin_kind(kind)
            || is_moderation_command_kind(kind)
            || is_board_moderation_command_kind(kind)
    }

    #[test]
    fn discovery_plane_kinds_join_all_kinds() {
        // The discovery plane (37017 EVM binding / 37018 deployment record)
        // must be registered, not merely defined: `ALL_KINDS` is what
        // duplicate-detection and kind iteration walk, and the compile-time
        // range asserts below only guard the NIP-33 window. Removing either
        // kind from the list fails here.
        for kind in [KIND_EVM_BINDING, KIND_DEPLOYMENT_RECORD] {
            assert!(ALL_KINDS.contains(&kind), "kind {kind} must join ALL_KINDS");
            assert!(
                is_parameterized_replaceable(kind),
                "kind {kind} must be parameterized-replaceable"
            );
        }
    }

    #[test]
    fn replaceable_and_parameterized_are_disjoint() {
        for kind in 0..=65535u32 {
            assert!(
                !(is_replaceable(kind) && is_parameterized_replaceable(kind)),
                "kind {kind} is both replaceable and parameterized replaceable"
            );
        }
    }

    // ── event_is_shared / is_unshared_gated_event ────────────────────────

    fn make_event_of_kind(kind: u32, tags: &[&[&str]]) -> nostr::Event {
        use nostr::{EventBuilder, Keys, Kind, Tag};
        let keys = Keys::generate();
        let tag_vec: Vec<Tag> = tags
            .iter()
            .map(|parts| Tag::parse(parts.iter().copied()).unwrap())
            .collect();
        EventBuilder::new(Kind::Custom(kind as u16), "")
            .tags(tag_vec)
            .sign_with_keys(&keys)
            .unwrap()
    }

    fn make_persona_event(tags: &[&[&str]]) -> nostr::Event {
        make_event_of_kind(KIND_PERSONA, tags)
    }

    #[test]
    fn event_is_shared_true_tag() {
        let ev = make_persona_event(&[&["d", "my-agent"], &["shared", "true"]]);
        assert!(event_is_shared(&ev));
    }

    #[test]
    fn event_is_shared_no_tag() {
        let ev = make_persona_event(&[&["d", "my-agent"]]);
        assert!(!event_is_shared(&ev));
    }

    #[test]
    fn event_is_shared_wrong_value() {
        let ev = make_persona_event(&[&["d", "my-agent"], &["shared", "false"]]);
        assert!(!event_is_shared(&ev));
    }

    #[test]
    fn event_is_shared_duplicate_shared_tags() {
        // Two ["shared","true"] tags → ambiguous; not considered shared.
        let ev =
            make_persona_event(&[&["d", "my-agent"], &["shared", "true"], &["shared", "true"]]);
        assert!(!event_is_shared(&ev));
    }

    #[test]
    fn event_is_shared_three_element_tag_not_shared() {
        // ["shared","true","extra"] — three elements — must NOT be treated as shared.
        // The helper fails closed on any non-exact shape independently of ingest guarantees.
        let ev = make_persona_event(&[&["d", "my-agent"], &["shared", "true", "extra"]]);
        assert!(!event_is_shared(&ev));
    }

    #[test]
    fn event_is_shared_one_element_tag_not_shared() {
        // ["shared"] — only one element — not shared (fails the == 2 check).
        let ev = make_persona_event(&[&["d", "my-agent"], &["shared"]]);
        assert!(!event_is_shared(&ev));
    }

    #[test]
    fn is_unshared_gated_event_author_always_allowed() {
        // Even without a shared tag the event author should not be blocked.
        use nostr::{EventBuilder, Keys, Kind, Tag};
        let keys = Keys::generate();
        let ev = EventBuilder::new(Kind::Custom(KIND_PERSONA as u16), "")
            .tags(vec![Tag::parse(["d", "my-agent"]).unwrap()])
            .sign_with_keys(&keys)
            .unwrap();
        let author_bytes = keys.public_key().to_bytes();
        assert!(!is_unshared_gated_event(&ev, &author_bytes));
    }

    #[test]
    fn is_unshared_gated_event_foreign_no_tag() {
        let ev = make_persona_event(&[&["d", "my-agent"]]);
        let foreign = [0u8; 32];
        assert!(is_unshared_gated_event(&ev, &foreign));
    }

    #[test]
    fn is_unshared_gated_event_foreign_shared_tag() {
        let ev = make_persona_event(&[&["d", "my-agent"], &["shared", "true"]]);
        let foreign = [0u8; 32];
        assert!(!is_unshared_gated_event(&ev, &foreign));
    }

    #[test]
    fn is_unshared_gated_event_ungated_kind_passthrough() {
        use nostr::{EventBuilder, Keys, Kind};
        let keys = Keys::generate();
        let ev = EventBuilder::new(Kind::Custom(KIND_TEAM as u16), "")
            .sign_with_keys(&keys)
            .unwrap();
        let foreign = [0u8; 32];
        // Kinds outside SHARED_GATED_KINDS are never blocked by this gate.
        assert!(!is_unshared_gated_event(&ev, &foreign));
    }

    #[test]
    fn is_unshared_gated_event_team_catalog_foreign_no_tag() {
        // The gate must cover 30178 identically to 30175 — an unshared team
        // catalog projection is author-only.
        let ev = make_event_of_kind(KIND_TEAM_CATALOG, &[&["d", "team-1"]]);
        let foreign = [0u8; 32];
        assert!(is_unshared_gated_event(&ev, &foreign));
    }

    #[test]
    fn is_unshared_gated_event_team_catalog_foreign_shared_tag() {
        let ev = make_event_of_kind(KIND_TEAM_CATALOG, &[&["d", "team-1"], &["shared", "true"]]);
        let foreign = [0u8; 32];
        assert!(!is_unshared_gated_event(&ev, &foreign));
    }

    #[test]
    fn is_unshared_gated_event_team_catalog_author_always_allowed() {
        use nostr::{EventBuilder, Keys, Kind, Tag};
        let keys = Keys::generate();
        let ev = EventBuilder::new(Kind::Custom(KIND_TEAM_CATALOG as u16), "")
            .tags(vec![Tag::parse(["d", "team-1"]).unwrap()])
            .sign_with_keys(&keys)
            .unwrap();
        let author_bytes = keys.public_key().to_bytes();
        assert!(!is_unshared_gated_event(&ev, &author_bytes));
    }

    #[test]
    fn is_unshared_gated_event_team_catalog_malformed_shared_tag_fails_closed() {
        // A three-element `shared` tag can never be stored (ingest rejects it),
        // but the read gate must independently treat it as NOT shared.
        let ev = make_event_of_kind(
            KIND_TEAM_CATALOG,
            &[&["d", "team-1"], &["shared", "true", "extra"]],
        );
        let foreign = [0u8; 32];
        assert!(is_unshared_gated_event(&ev, &foreign));
    }

    #[test]
    fn shared_gated_kinds_membership() {
        assert!(is_shared_gated_kind(KIND_PERSONA));
        assert!(is_shared_gated_kind(KIND_TEAM_CATALOG));
        // 30176 has owner-private semantics, not catalog opt-in semantics: its
        // writers never emit `shared`, so gating it here would hide every team
        // from its own delegated readers.
        assert!(!is_shared_gated_kind(KIND_TEAM));
        assert!(!is_shared_gated_kind(KIND_MANAGED_AGENT));
    }
}
