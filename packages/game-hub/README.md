# @creaton/game-hub

The Creaton **creation-hub** genre for Framework v1: a small persistent, host-authoritative
world with prompt edits, invisible revisions (rollback/undo) and Play portals. It is the
third genre on the generic host transport and proves that bounded world editing with
history and portals fits the `WorldHostAdapter` seam without touching the kernel. The
package depends only on `@creaton/game-framework` and `@creaton/game-world-sdk`.

Contract: `specs/hub-slice-v0.md` (Captain's Capy Drive).

## Run

From the repository root (the repo uses Hermit):

```sh
. ./bin/activate-hermit
pnpm install
just metaverse-local                           # whole stack, then open http://localhost:3200
# or individually:
pnpm --filter @creaton/world-rooms dev:hub     # host on http://127.0.0.1:4200
```

`just metaverse-local` (or `node scripts/metaverse-local.mjs`) starts the whole stack in
order — hub host (`http://127.0.0.1:4200`), game forge (`http://127.0.0.1:3140`), both Play
dev hosts (`http://127.0.0.1:4175/play`, `http://127.0.0.1:4185/play`) and the hubweb Vite
dev server (`http://127.0.0.1:3200`) — waits for each health probe, prints the URLs (open
`http://localhost:3200`) and stops every child on Ctrl-C/SIGTERM. It fails loudly if a port
is already in use or a service exits. Logs go to `$TMPDIR/metaverse-local/` (override with
`METAVERSE_LOCAL_LOG_DIR`); ports can be overridden with `METAVERSE_HUB_PORT`,
`METAVERSE_FORGE_PORT`, `METAVERSE_ARENA_PORT`/`METAVERSE_ARENA_GAME_PORT`,
`METAVERSE_ORBS_PORT`/`METAVERSE_ORBS_GAME_PORT` and `METAVERSE_HUBWEB_PORT`.

`dev:hub` runs `services/world-rooms`'s CLI with `--adapter @creaton/game-hub/host-adapter
--config ../../packages/game-hub/examples/hub.json --port 4200`. The config path is relative
to `services/world-rooms`; the CLI resolves `dataDir` (`.data/hub-host`) against its working
directory and creates `server.key` there on first start.

The two Play portals in `examples/hub.json` point at the local dev hosts for the reference
games. Start both from the repository root (builds each game's `dist` when missing, binds
`127.0.0.1` only, stops both on Ctrl+C/SIGTERM):

```sh
just play-games-local
# or: node scripts/play-games-local.mjs
```

| Portal | Stable URL | Dev host |
| --- | --- | --- |
| Arena | `http://127.0.0.1:4175/play` | `games/arena-fps/scripts/dev-host.mjs` (room 3110) |
| Orb Collect | `http://127.0.0.1:4185/play` | `starters/babylon-multiplayer/scripts/dev-host.mjs` (room 3130) |

Each `/play` route 302-redirects to the live dev link (current room id) and accepts
`?name=<player>` to seat another player in the same room (default tickets `dev-Arena` /
`dev-Orb`). These are local dev hosts, not the Play match-ticket flow.

Quick checks against a running host:

```sh
curl -s http://127.0.0.1:4200/worlds
curl -s http://127.0.0.1:4200/health
curl -s http://127.0.0.1:4200/.well-known/creaton-worlds/commons.json
```

`GET /worlds` carries the genre fields below; `world:interest` / `world:event` /
`world:command-result` flow over the generic Colyseus room. The matching Three.js client
(`hubweb/`, `@creaton/hubweb`) joins `world:commons` at `http://127.0.0.1:4200` and is served
from `http://localhost:3200` — both origins are allowed by `examples/hub.json`.

## Exports

```ts
import { worldHostAdapter } from "@creaton/game-hub/host-adapter";
// or from the package root
import {
  worldHostAdapter,
  HubRuntime,
  resolveHostConfig,
  parseHubPrompt,
  applyEditOps,
  hubStateHash,
  validateHubSave,
} from "@creaton/game-hub";
```

- `worldHostAdapter` — the `WorldHostAdapter` the generic CLI/host loads (`id: "game-hub"`).
- `HubRuntime` — `HostedWorldRuntime` implementation for one shard.
- `parseHubPrompt` — deterministic prompt grammar v0.
- `planHeuristic`, `planWithLlm`, `createOpenAiHubPlanner`, `assemblePlan`, `buildPlanDiff`,
  `validatePlanOps`, `pickPlanFields`, `plannerSystemPrompt`, `PROMPT_PLAN_HELP` — the prompt
  planner compiler, LLM client and preview validator.
- `createHubInviteToken`, `verifyHubInviteToken`, `findInvitePlacement`, `buildInviteLink`,
  `facingYawDegrees`, `invitePropClearance`, `HUB_INVITE_DOMAIN` — host-signed invite tokens,
  beside-the-inviter placement and the shareable deep link.
- `HUB_EMOTE_EVENT`, `HUB_REACT_EVENT`, `HUB_PRESENCE_EVENT`, `HUB_EMOTES`, `HUB_REACTIONS`,
  `isHubEmote`, `isHubReaction` and the event data types — presence rituals.
- `REPORT_TARGET_TYPES`, `REPORT_REASONS`, `AUDIT_KINDS`, `CHAT_FILTER_MODES`,
  `DEFAULT_CHAT_BLOCKED_WORDS`, `SAFETY_VERSION`, `SAFETY_FILE_SUFFIX`, `filterChatText`,
  `validateHubSafetyState`, `HUB_MUTED_ERROR`, `HUB_NOT_OWNER_ERROR`, `HUB_WORLD_FROZEN_ERROR`
  and the safety types (`HubSafetyState`, `HubAuditEntry`, `HubReportPayload`, …) — safety baseline.
- `applyEditOps`, `hubStateHash`, `validateHubSave`, `resolveHostConfig`, `runtimeSettings`,
  `manifestForWorld`, `hubWorldInfo` and the types in `src/` are exported for tests and tooling.

## World model

`HubWorldDefinition` is the per-world config; `resolveHostConfig` validates it before the host
opens storage or sockets. `examples/hub.json` defines the slice world:

- `worldId` (`commons`), `name` (`The Commons`), `kind: "hub"`, optional `description`.
- `playerCapacity` — default `rules.maxPlayers` (32), 1..1024.
- `tickRateHz` — default `rules.tickRateHz` (10), 1..60. The world's tick rate is what its
  clock and the room's simulation interval use; a stored snapshot with another tick rate is
  refused.
- `spawn: { x, z, yaw }` — default `{ x: 0, z: 0, yaw: 0 }`; must sit inside the bounds.
- `bounds: { minX, maxX, minZ, maxZ }` — default ±`rules.movement.boundsHalfExtent` (±24);
  may shrink inside the ruleset half-extent, must be at least 2 wide on each axis (so the
  inset-by-1 prop area is non-empty).
- `props: HubProp[]` — seed props; they become **revision 0**. Omitted → `[]`.
- `portals: HubPortal[]` — **2..8** entries, each a Play target. Omitted → the two default
  portals (Arena and Orb Collect → the placeholder `http://localhost:3100/play`). `examples/hub.json`
  overrides them with the two local Play dev hosts: `http://127.0.0.1:4175/play` (Arena FPS) and
  `http://127.0.0.1:4185/play` (Orb Collect).
- `features` — default `["presence", "portals", "chat", "prompt-edits", "revisions", "prompt-plans"]`.
- `roomType` defaults to `world:<worldId>`, `shardId` to `main`.

Types:

```ts
type PropKind = "cube" | "sphere" | "cylinder" | "pillar" | "tree" | "bench" | "arch" | "statue";
type HubProp = { id: string; kind: PropKind; x: number; z: number; yaw: number; scale: number; color: string };
type HubPortal = {
  id: string;
  label: string;
  x: number;
  z: number;
  yaw: number;
  target: { kind: "play"; gameName: string; url: string };
};
```

Validation ceilings (config and every edit):

| Rule | Value |
| --- | --- |
| Props | ≤ 64; ids unique; `id` matches `[a-z0-9][a-z0-9._-]{0,127}` (prompt-friendly lowercase token) |
| Portals | 2..8; ids unique; label 1..80 chars, single line; `target.kind` is `"play"`; `gameName` 1..80 chars; `url` absolute `http(s)` ≤ 2048 |
| Position | finite `x`/`z` inside the bounds **inset by 1** |
| `scale` | 0.5..3 (default 1) |
| `yaw` | degrees; input must be finite in −360..360, stored **normalised to [0, 360)** (default 0) |
| `color` | `#rrggbb`, stored lowercase (default per kind: bench `#8b5e3c`, tree `#4f8a5b`, …) |
| Spawn | finite, inside the bounds (inclusive) |
| Edit batch | 1..8 ops, applied atomically |
| Prompt / chat | 280 / `rules.chat.maxLength` (240) Unicode code points, single line, trimmed |

Seed props may omit `yaw`, `scale` and `color` (defaults above); a fully specified `HubProp` is
returned by `resolveHostConfig` and every read path.

### Invites and presence config

Both sections are optional on `HubHostConfig`; `resolveHostConfig` fills the defaults.

```ts
invites?: {
  ttlSeconds?: number;        // 600 (10 min), range 30..3600
  createIntervalMs?: number;  // 5000, per-player rate limit between createInvite calls, range 0..60000
};
presence?: {
  emoteMinIntervalMs?: number; // 500 (≤ 2/s per player), range 0..10000
  reactMinIntervalMs?: number; // 500 (≤ 2/s per player), range 0..10000
  emoteTtlSeconds?: number;    // 2, lifetime of hub:emote events, range 1..30
  reactTtlSeconds?: number;    // 2, lifetime of hub:react events, range 1..30
};
```

Environment overrides (config wins when both are set): `HUB_INVITE_TTL_SECONDS`,
`HUB_INVITE_CREATE_INTERVAL_MS`, `HUB_EMOTE_MIN_INTERVAL_MS`, `HUB_REACT_MIN_INTERVAL_MS`.
The host adapter passes `process.env`. No new persistence: invites are in memory only and
emote/react/presence events are transient.

### Manifest and `/worlds`

The signed manifest carries a `creaton.gameplay.v1` block with `collision: { boxes: [], circles: [] }`,
`boundsHalfExtent`, `spawn` (`x/z/yaw`), `bounds`, `portals` (id, label, x/z/yaw, target) and
`propKinds`. Live props and revisions never enter the manifest. Default rules are
value-for-value identical to `game-gallery` (`DEFAULT_WORLD_RULES`), so the default ruleset
hash is `5b5fe07458e815552550c52cc7095725c183f0009e0bf0a842ca31ccb9821807` and default hub and
gallery hosts stay portal-compatible.

`worldInfo(runtime)` is merged into the `GET /worlds` entry:

```ts
{ spawn, bounds, props, portals, revision, propKinds }
```

`props` and `revision` are the live authoritative state at the moment of the request;
`portals`, `spawn`, `bounds` and `propKinds` are static config.

## Revisions (invisible version control, v0)

```ts
type EditOp =
  | { op: "placeProp"; prop: { kind: PropKind; x: number; z: number; yaw?: number; scale?: number; color?: string } }
  | { op: "removeProp"; id: string }
  | { op: "setProp"; id: string; x?: number; z?: number; yaw?: number; scale?: number; color?: string };

type HubRevision = {
  revision: number;
  at: number;                 // Unix seconds
  authorPubkey: string;       // 64-hex; the seed revision uses the host server pubkey
  prompt?: string;            // trimmed prompt text when the revision came from submitPrompt
  ops: EditOp[];
  rollbackOf?: number;
  stateHash: string;
  props: HubProp[];           // persistence-only prop snapshot (never sent in interest)
};
```

- Revision 0 is the seed (`ops: []`, no `rollbackOf`, `stateHash = hubStateHash(0, seedProps)`).
  Its `authorName` in interest history is the world name (`The Commons`).
- Every applied edit or rollback creates exactly `current + 1`; numbers are never reused.
- `stateHash = domainHash("creaton.hub.state.v1", { revision, props })` using the framework
  canonical helpers (JCS + SHA-256). A rollback restores the target's props but gets a new
  `stateHash` because `revision` is part of the hash.
- `rollback` requires an existing revision `< current`; the new revision records
  `rollbackOf`, `ops: []` and the target's props. `undo` = rollback to `current - 1` (so undo
  after a rollback restores the previous revision's props).
- Each history entry stores its full prop snapshot so rollback stays possible after trimming.
  History is capped at **100 revisions** (`HISTORY_LIMIT`): the oldest entries are dropped on
  commit without touching current props or the latest `stateHash`. Rolling back to a trimmed
  revision returns `revision_not_found`. `world:interest` sends the newest **50** entries.
- New prop ids are short and prompt-friendly: `prop-1`, `prop-2`, … The next number is one
  above the highest `prop-<n>` in current props or any retained history snapshot, so an id is
  never reused while it is still visible in history.

## Persistence

`dataDir/worlds/<worldId>.json` (`JsonFileStore`, atomic temp+fsync+rename) with a
single-writer `dataDir/worlds/<worldId>.lock` (`InstanceLock`). `HubSave`:

```ts
{
  version: 1,
  worldId, shardId, kind: "hub", rulesetHash,
  clock: { seed, tickRateHz, elapsedSeconds, tick },
  ledger: { portalNonces, usedExports, usedAuthProofs },
  revision: number,
  props: HubProp[],
  history: HubRevision[],          // ascending, newest last, ≤ 100 written
  players: Record<string, { pubkey, name, x, z, yaw, joinedAt, updatedAt }>
}
```

Moderation/safety state lives in a separate sidecar next to it, `dataDir/worlds/<worldId>.safety.json`
(`HubSafetyState`, `SAFETY_VERSION = 1`), written atomically on every safety mutation and
loaded on open; see **Safety baseline (moderation v0)** below. The `HubSave` schema is unchanged.

`validateHubSave` is structural and self-checking: every revision's `stateHash` is recomputed
from its prop snapshot, the latest entry must match `revision`/`props`, rollback entries must
match their target's props when the target is retained, prop lists are canonical (lowercase
colour, normalised yaw, bounds ceiling, unique ids), and history must be strictly ascending.
On open the runtime additionally refuses a snapshot from another world/shard/kind, another
`rulesetHash`, or another tick rate, releasing the lock on any failure.

`flush()` syncs the clock and ledger before every write and leaves the snapshot dirty on
failure for retry. Joining consumes the kind-27000 proof and flushes the ledger **before**
admitting the session; a storage failure returns `auth_ledger_unavailable` and admits nobody.
`tick(dtMs)` advances the clock (bounded to 1 s), refreshes interest for every session, marks
dirty and schedules a background flush at most once per second of injected time.

**Durable acknowledgements.** `submitPrompt`, `edit` and `rollback` persist the new revision
through the same atomic `JsonFileStore` write **before** the command resolves, so an
acknowledged edit survives an abrupt `SIGKILL` (not only a graceful `SIGTERM`). If the write
fails, the in-memory revision is rolled back to the previous one and the command returns
`storage_unavailable` (failed commands are not cached, so a retry applies the edit once when
storage recovers). `move` and `chat` stay non-blocking on disk; the periodic tick flush and
`dispose()` persist player positions.

## Commands

All commands go through `handleCommand` / `CommandEnvelope` with a joined session and
`authenticatedPlayerPubkey` matching the envelope. Commands are serialized, replay-protected
by `commandId` (duplicate successful commands return the original result with
`duplicate: true` and never re-apply), and failures never mutate state, refresh interest or
emit events.

Success responses keep the SDK shape `{ ok: true, result: <payload>, commandId? }` **and**
flatten the payload fields onto the response (`response.revision`, `response.ops`,
`response.portal`, …), so a client may read either `response.result.revision` or
`response.revision`. Failure responses are `{ ok: false, error, code, reason, commandId? }`
with `reason` mirroring `code`.

| Type | Payload | Success payload (`result`) | Failure codes |
| --- | --- | --- | --- |
| `move` | `{ x, z, yaw? }` | `{ x, z, yaw }` — clamped to bounds, yaw wrapped to [0,360) | `move_invalid`, `move_rate_limited` (≥ 50 ms between accepted moves per player), `not_joined` |
| `chat` | `{ text }` | `{ from, name, text, at }` — broadcasts `hub:chat` | `invalid_payload`, `chat_empty`, `invalid_chat_text`, `chat_too_long`, `chat_filtered`, `chat_rate_limited` (≥ `rules.chat.minIntervalMs`, default 400 ms), `muted`, `world_frozen` |
| `submitPrompt` | `{ text }` (1..280 chars) | `{ ok: true, revision, ops }` — applies the parsed edit or rollback | `invalid_payload`, `prompt_empty`, `prompt_too_long`, `unrecognized_prompt`, `muted`, `world_frozen`, plus edit/rollback codes below |
| `edit` | `{ ops: EditOp[] }` (1..8) | `{ ok: true, revision, ops }` (normalised ops) | `invalid_payload`, `invalid_ops`, `invalid_op`, `invalid_prop_kind`, `invalid_position`, `invalid_yaw`, `invalid_scale`, `invalid_color`, `invalid_prop_id`, `out_of_bounds`, `prop_not_found`, `prop_limit_reached`, `prop_id_unavailable`, `muted`, `world_frozen` |
| `rollback` | `{ toRevision }` | `{ ok: true, revision, rollbackOf, ops: [] }` | `invalid_payload`, `invalid_rollback`, `revision_not_found`, `muted`, `world_frozen` |
| `enterPortal` | `{ portalId }` | `{ ok: true, portal: { id, label, x, z, yaw, target } }` — no state change | `invalid_payload`, `portal_unknown` |
| `createInvite` | `{}` | `{ ok: true, invite: { token, issuedAt, expiresAt, worldId, shardId, inviter } }` — one active invite per player, host-signed | `invalid_payload`, `invite_rate_limited` (≥ `invites.createIntervalMs`, default 5000 ms), `not_joined`, `world_frozen` |
| `emote` | `{ emote: "wave" \| "dance" \| "cheer" \| "sit" \| "point" }` | `{ pubkey, name, emote, seq, at, expiresAt }` — broadcasts transient `hub:emote` | `invalid_payload`, `muted`, `world_frozen`, `emote_unknown`, `emote_rate_limited` (≥ `presence.emoteMinIntervalMs`, default 500 ms), `not_joined` |
| `react` | `{ emoji: "👍" \| "🔥" \| "❤️" \| "😂" \| "👋" }` | `{ pubkey, name, emoji, seq, at, expiresAt }` — broadcasts transient `hub:react` | `invalid_payload`, `muted`, `world_frozen`, `react_unknown`, `react_rate_limited` (≥ `presence.reactMinIntervalMs`, default 500 ms), `not_joined` |
| `report` | `{ targetType: "player" \| "chat" \| "prop", targetId, messageId?, reason, note? }` (`pubkey` accepted as alias for `targetId` on player/chat) | `{ ok: true, reportId }` — records a report and audit entry; no event is emitted | `invalid_payload`, `report_invalid_target`, `report_invalid_reason`, `report_invalid_note`, `report_self`, `report_rate_limited` (≥ `moderation.reportIntervalMs`, default 1000 ms), `storage_unavailable` |
| `mute` / `unmute` | `{ pubkey }` | `{ ok: true, pubkey, muted: boolean }` — per-reporter mute; hides the target's chat/emote/react from the caller only | `invalid_payload`, `invalid_pubkey`, `invalid_target`, `safety_limit_reached`, `storage_unavailable` |
| `block` / `unblock` | `{ pubkey }` | `{ ok: true, pubkey, blocked: boolean }` — per-reporter block; hides the target's chat/emote/react, presence and movement (interest) from the caller only | `invalid_payload`, `invalid_pubkey`, `invalid_target`, `safety_limit_reached`, `storage_unavailable` |
| `kick` (owner) | `{ pubkey, reason? }` | `{ ok: true, kicked: boolean, pubkey }` — disconnects the session(s) (close code 4001), announces leave, audits `kick` | `not_owner`, `invalid_payload`, `invalid_pubkey`, `invalid_reason`, `storage_unavailable` |
| `ban` (owner) | `{ pubkey, reason? }` | `{ ok: true, banned: true, pubkey }` — persists the ban, disconnects active session(s); future joins return `{ ok: false, reason: "banned" }` | `not_owner`, `invalid_payload`, `invalid_pubkey`, `invalid_reason`, `storage_unavailable` |
| `unban` (owner) | `{ pubkey, reason? }` | `{ ok: true, banned: false, pubkey }` — removes the persisted ban | `not_owner`, `invalid_payload`, `invalid_pubkey`, `invalid_reason`, `storage_unavailable` |
| `freeze` (owner) | `{ frozen: boolean, reason? }` | `{ ok: true, frozen, reason }` — persists the freeze flag | `not_owner`, `invalid_payload`, `invalid_reason`, `storage_unavailable` |
| `auditLog` (owner) | `{ limit?, since? }` | `{ ok: true, entries: HubAuditEntry[] }` — oldest→newest, `at >= since`, newest `limit` | `not_owner`, `invalid_payload` |

`placeProp`/`setProp` errors are reported with the codes above; `prompt_empty`,
`nothing_to_undo` are prompt/undo specific, and `storage_unavailable` means the durable write
failed and nothing changed. Edit batches are atomic: if any op fails, none is
applied and the revision does not move. A muted player may join, read, move and use portals,
but `chat`, `submitPrompt`, `edit`, `rollback`, `emote`, `react`, `planPrompt` and `applyPlan`
return `muted` (`You are muted.`). Banned players are refused at join before their proof is
consumed. `kick(pubkey, reason)` closes the transport (code 4001), drops the session and keeps
props/revisions/identity.

## Invites and presence rituals

### Invite links (join beside a friend)

`createInvite` mints a host-signed token bound to `serverId`, `worldId`, `shardId`, the inviter
pubkey, a nonce and an expiry (`issuedAt + invites.ttlSeconds`). The token is
`base64url(payload).schnorrSignature` over the domain `creaton.hub.invite.v1` with the host key;
it is URL-safe without extra encoding. One active invite exists per inviter in memory: creating
another replaces (supersedes) the previous token, and the create call is rate-limited per
session. A token can be used by more than one joiner while it is active (so a friend can refresh
or reconnect); it is **not** single-use. After host restart the in-memory record is gone and any
old token fails with `invite_unknown`; an expired token fails with `invite_expired`.

**Join payload.** Pass the token alongside the normal kind-27000 proof:

```ts
joinSession(sessionId, transport, { pubkey, name, auth, invite: token });
// wire join options: { playerPubkey, name, auth, invite? }
```

The invite is validated **before** the auth proof is consumed, so a rejected invite never burns
the player's proof or creates a session/player record. Failure reasons (readable, returned as
`{ ok: false, reason }` from join):

| Reason | Meaning |
| --- | --- |
| `invite_invalid` | malformed token, bad signature, tampered payload or wrong signing key |
| `invite_expired` | token past `expiresAt` |
| `invite_wrong_server` / `invite_wrong_world` / `invite_wrong_shard` | token minted for another host/world/shard |
| `invite_unknown` | no active invite for that inviter (host restarted, never issued) |
| `invite_superseded` | inviter created a newer invite (or a stale nonce) |

**Placement.** On a valid invite, if the inviter has a live session in this world the joiner is
placed beside them: within 2 m (ring search at 1.5 m, 1.0 m, then 2.0 m in 45° steps), inside the
bounds inset by 1, clear of every prop footprint (`PROP_FOOTPRINT_RADIUS × scale + 0.5`) and at
least 0.75 m from other connected players, with `yaw` facing the inviter (`forward = (-sin yaw,
-cos yaw)`). If the inviter is absent/left or every candidate is blocked, the joiner falls back
to `world.spawn` (position and yaw) and no `viaInvite` is announced. Interest payloads are
unchanged; the joiner appears to others through the normal `world:interest` refresh.

**Link format.** hubweb builds the deep link with `buildInviteLink(hubWebUrl, { hostUrl, worldId, token })`:

```
http://localhost:3200/?host=http%3A%2F%2F127.0.0.1%3A4200&world=commons&invite=<token>
```

`host` is the host base URL, `world` the worldId, `invite` the token from `createInvite`.
The hubweb client passes `invite` in the room join options; the host room must forward it to
`runtime.joinSession` (`services/world-rooms/src/room.ts` currently forwards only
`{ pubkey, name, auth }` — one-line integration outside this package).

**Announcements.** A successful join emits `hub:presence` (`action: "joined"`, `welcome: true`
for a pubkey's first-ever join to this world, and `viaInvite: <inviter name>` +
`inviterPubkey` when the joiner was placed beside the inviter). The inviter is within interest
range of the joiner, so they receive the event and can show "B joined from your invite".

### Emotes, reactions and join/leave presence

- `emote` accepts only `wave`, `dance`, `cheer`, `sit`, `point`; unknown names return
  `emote_unknown`. `react` accepts only `👍`, `🔥`, `❤️`, `😂`, `👋` (exact strings, including
  the variation selector on `❤️`); anything else returns `react_unknown`.
- Both are rate-limited per player to one every 500 ms by default (≤ 2/s) and refused for muted
  players (`muted`). Accepted commands increment a runtime-wide transient `seq`, set `at` and
  `expiresAt = at + ttl`, and broadcast `hub:emote` / `hub:react` to the sender and every
  session that has the sender in interest range (same hysteresis grid as `world:interest`).
- Join/leave announcements use `hub:presence` and are delivered to interested sessions only
  (not to the joiner/leaver themselves). `kick` and normal leave both announce `left`.
- Emotes, reactions and presence events are **never persisted**: they do not touch the save,
  the revision or the player record beyond the existing name/position fields; a restart drops
  them, resets `seq` to 1 and replays nothing.
- Interest payloads gain no new fields; avatars/name tags keep working unchanged.

```ts
// world:event data
type HubEmoteEventData = { pubkey, name, emote, seq, at, expiresAt };
type HubReactEventData = { pubkey, name, emoji, seq, at, expiresAt };
type HubPresenceEventData =
  | { action: "joined", pubkey, name, at, welcome?: true, viaInvite?: string, inviterPubkey?: string }
  | { action: "left", pubkey, name, at };
```

## Safety baseline (moderation v0)

Cheap, local, host-side moderation with no paid services, KYC or age vendor. Everything lives
in `packages/game-hub/src/safety.ts` and the `HubRuntime`; hubweb only needs the commands,
results and error codes below.

### Config and environment

`HubHostConfig.moderation` (all optional; defaults in parentheses):

```ts
moderation?: {
  ownerPubkeys?: string[];       // [] — 64-hex owner pubkeys allowed to run owner-only commands
  autoMuteReports?: number;      // 3, range 1..100 — distinct reporters on one player
  autoMuteSeconds?: number;      // 600, range 1..86400 — automatic global mute duration T
  chatFilter?: "reject" | "redact" | "off"; // "reject"
  chatBlockedWords?: string[];   // ["fuck","shit","bitch","asshole"]; [] disables the word list
  auditLimit?: number;           // 500, range 1..5000 — audit ring cap
  reportIntervalMs?: number;     // 1000, range 0..60000 — per-reporter report rate limit
};
```

Environment overrides (config wins when both are set; the host adapter passes `process.env`):
`HUB_OWNER_PUBKEYS` (comma-separated 64-hex pubkeys), `HUB_AUTO_MUTE_REPORTS`,
`HUB_AUTO_MUTE_SECONDS`, `HUB_CHAT_FILTER` (`reject`/`redact`/`off`),
`HUB_CHAT_BLOCKED_WORDS` (comma-separated), `HUB_AUDIT_LIMIT`, `HUB_REPORT_INTERVAL_MS`.
Owner pubkeys are trimmed, lowercased, deduped and validated as 64-hex; a host with no owners
configured rejects every owner-only command with `not_owner`.

### Storage and persistence

The safety sidecar is persisted next to the world save at
`dataDir/worlds/<worldId>.safety.json` through the same atomic `JsonFileStore` (no change to the
`HubSave` schema). It is written before a safety command resolves; a failed write leaves memory
unchanged and returns `storage_unavailable`. `validateHubSafetyState` is structural and is
checked on load; an invalid sidecar refuses the open and releases the single-writer lock.

```ts
type HubSafetyState = {
  version: 1,
  reports: HubReportRecord[],                    // ring, last 500, private reporter + note
  mutes: Record<string, string[]>,               // reporter pubkey -> hidden target pubkeys (≤ 256)
  blocks: Record<string, string[]>,              // reporter pubkey -> hidden target pubkeys (≤ 256)
  autoMutes: Record<string, { pubkey, at, until, reportCount, reason }>,
  bans: Record<string, { pubkey, reason, at, by }>,
  freeze: { frozen: boolean, reason?, at?, by? },
  audit: HubAuditEntry[],                        // ring, last moderation.auditLimit entries
};
type HubAuditEntry = { at: number, kind: HubAuditKind, actorPubkey: string, targetPubkey?: string, detail: string };
type HubAuditKind = "join" | "leave" | "kick" | "ban" | "unban" | "report" | "mute" | "unmute"
  | "block" | "unblock" | "freeze" | "unfreeze" | "edit" | "rollback" | "plan_apply" | "invite_create";
```

Audit entries are append-only in order; when the ring is full the oldest entry is dropped and
retained entries are never rewritten. `auditLog { limit?, since? }` is owner-only: `entries` are
oldest→newest, filtered to `at >= since` (Unix seconds, inclusive) and sliced to the newest
`limit` (1..`moderation.auditLimit`, default all). Non-owners get `not_owner`. Every action
listed in `HubAuditKind` is recorded: joins/leaves, owner kick/ban/unban/freeze/unfreeze,
reports, per-reporter mute/unmute/block/unblock (detail `reporter`/`cleared`), auto-mute
(detail `auto:<n> reports; <seconds>s`, actor = triggering reporter), edits/rollbacks/plan
applies and invite creates. `detail` is single-line and capped at 200 characters.

### Report, auto-mute and per-reporter mute/block

- `report { targetType, targetId (or pubkey), messageId?, reason, note? }` → `{ ok: true, reportId }`.
  `targetType` is `player` | `chat` | `prop`; for `player`/`chat` `targetId` (alias `pubkey`) is
  a 64-hex pubkey and counts toward that player's auto-mute threshold; for `prop` it is a prop
  id (`[a-z0-9][a-z0-9._-]{0,127}`). `reason` is one of `REPORT_REASONS`
  (`harassment`, `spam`, `hate`, `sexual`, `threat`, `griefing`, `pii`, `other`); `note` is
  optional (≤ 280 chars, single line). Reports are rate-limited per reporter and never emit an
  event, so the reported player is never told who reported them (only the owner audit log
  shows the reporter). Errors: `report_invalid_target`, `report_invalid_reason`,
  `report_invalid_note`, `report_self`, `report_rate_limited`.
- **Auto-mute:** when `autoMuteReports` distinct reporters (counted from stored player/chat
  reports) have reported a pubkey, that pubkey is auto-muted for everyone for
  `autoMuteSeconds`: `chat`, `submitPrompt`, `edit`, `rollback`, `planPrompt`, `applyPlan`,
  `emote` and `react` return `{ ok: false, error: "You are muted.", code: "muted" }`. Movement,
  reads, portals and reports still work. The auto-mute persists across restart until `until`;
  after T it lapses (a later report reaching the threshold starts a new window).
- **Per-reporter mute** (`mute`/`unmute { pubkey }`) hides the target's `hub:chat`,
  `hub:emote` and `hub:react` from the caller only; movement visibility and presence remain.
  **Per-reporter block** (`block`/`unblock { pubkey }`) additionally hides the target from the
  caller's `world:interest.players` and `hub:presence` events. The muted/blocked player is not
  restricted and can still play; the filter is applied per receiving session at broadcast time.
  Lists are persisted per reporter, idempotent and capped at 256 entries per list
  (`safety_limit_reached`).

### Owner moderation and freeze

Owner-only commands (anyone else gets `{ ok: false, error: "Only the host owner can run this
command.", code: "not_owner" }`): `kick`, `ban`, `unban`, `freeze`, `auditLog`.

- `kick { pubkey, reason? }` closes the player's session(s) with close code 4001, announces
  `hub:presence` `left` to interested sessions and audits `kick`; the player may rejoin.
- `ban { pubkey, reason? }` persists the ban, disconnects active session(s), audits `ban`, and
  refuses future joins with `{ ok: false, reason: "banned" }` before consuming the auth proof.
  `unban { pubkey }` removes the persisted ban.
- `freeze { frozen: boolean, reason? }` persists the world freeze and audits `freeze`/`unfreeze`.
  While frozen, non-owners get `world_frozen` (`The world is frozen by the host owner.`) for
  `chat`, `emote`, `react`, `edit`, `submitPrompt`, `rollback`, `applyPlan` and `createInvite`.
  Movement (`move`), reads (`enterPortal`, `getPlan`, `planPrompt` preview, `cancelPlan`), safety
  commands (`report`, `mute`, `block`) and all owner commands keep working; the owner can still
  edit/rollback/restore and unfreeze. Freeze state persists across restart.

### Chat filter

`filterChatText` guards `chat` text before rate-limiting/broadcast:

| Category | Pattern |
| --- | --- |
| `email` | `[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}` (case-insensitive) |
| `url` | `(?:https?://\|www\.)[^\s]+` (case-insensitive) |
| `digits` | `\d{7,}` (long digit run / phone-ish PII) |
| `word` | `\b<word>\b` for each `moderation.chatBlockedWords` entry (case-insensitive) |

Modes: `reject` returns `{ ok: false, error: "Chat message blocked by the chat filter (<categories>).", code: "chat_filtered" }`
and emits nothing (and does not consume the chat rate limit); `redact` replaces each match with
`[redacted]` and broadcasts the redacted text; `off` disables the filter. Redaction that pushes
text past `rules.chat.maxLength` returns `chat_too_long`. The default word list is tiny on
purpose (`fuck`, `shit`, `bitch`, `asshole`); set `chatBlockedWords` to replace it.

### Safety error codes

`not_owner`, `world_frozen`, `muted` (auto-mute or external host moderation), `chat_filtered`,
`report_invalid_target`, `report_invalid_reason`, `report_invalid_note`, `report_self`,
`report_rate_limited`, `invalid_pubkey`, `invalid_target`, `invalid_reason`,
`safety_limit_reached`, `storage_unavailable` (safety sidecar write failed; nothing changed),
plus `invalid_payload` for malformed command payloads.

## Prompt grammar v0

Deterministic, host-side, in `src/prompt.ts`. Case-insensitive, whitespace-tolerant; numbers
are negative decimals (`^-?\d+(?:\.\d+)?$`, no exponents); modifier tokens are lowercased.

- `place <kind> at <x> <z> [yaw <deg>] [scale <n>] [color <#rrggbb>]`
- `move <id> to <x> <z> [yaw <deg>] [scale <n>] [color <#rrggbb>]`
- `remove <id>`
- `rollback to <revision>` (`<revision>` a non-negative integer)
- `undo`

Modifiers may appear in any order after the coordinates, each at most once. Anything else
returns `{ ok: false, reason: "unrecognized_prompt", message }` where `message` lists every
supported form and prop kind; the command surfaces it as
`{ ok: false, error: message, code: "unrecognized_prompt", reason: "unrecognized_prompt" }`.
Semantic checks (bounds, scale range, unknown prop, revision range) run when the ops are
applied and use the edit/rollback codes above. The parser is the deterministic target the
prompt planner compiles to; `submitPrompt` remains the direct-apply path for the exact grammar.

## Prompt planner (plan → preview → apply)

`planPrompt` compiles a free-form prompt into a validated, host-owned plan with a diff and
preview props, without touching the world. The player then calls `applyPlan` (one durable
revision) or `cancelPlan`. Plans are private, short-lived, one-shot and base-revision-bound;
they are never persisted (a host restart drops them → `plan_not_found`).

### Planner config and environment

`HubHostConfig.planner` (all optional; defaults in parentheses):

```ts
planner?: {
  mode?: "deterministic" | "llm" | "off";   // default "deterministic"
  llm?: { url: string; model: string; timeoutMs?: number }; // OpenAI-compatible base or /chat/completions URL
  maxOpsPerPlan?: number;       // 12; hard cap 24
  maxRemovesPerPlan?: number;   // 4; hard cap 8
  planTtlSeconds?: number;      // 120; range 30..300
  minConfidence?: number;       // 0.55
  minPlanIntervalMs?: number;   // 500 (deterministic plans, per player)
  llmRate?: { perPlayerMs: number; perPlayerPerMinute: number; perWorldPerMinute: number }; // 2000, 6, 60
  protectedIds?: string[];      // prop ids a plan may never remove (default [])
};
```

`mode: "llm"` requires `llm.url` and `llm.model` at boot; `mode: "off"` disables
`planPrompt`/`applyPlan`/`cancelPlan`/`getPlan` with `planner_disabled` (`submitPrompt` is
unaffected). The API key is read from the environment only — `HUB_PLANNER_LLM_KEY`, falling
back to `FORGE_LLM_KEY`; `planner.llm.key` in config is rejected, never serialized and never
logged. Optional environment overrides: `HUB_PLANNER_MODE`, `HUB_PLANNER_LLM_URL`,
`HUB_PLANNER_LLM_MODEL`, `HUB_PLANNER_LLM_TIMEOUT_MS`. The host adapter passes `process.env`.

Routing is deterministic first: `parseHubPrompt` (v0 grammar, confidence 1) → small English
compiler (`planHeuristic`: recolor/resize a kind, move a kind/id/"everything I placed" by
steps in a compass direction, remove a kind, place N at `x z` or in a ring around an existing
landmark) → optional LLM only when the compiler has no match. `undo`/`rollback` prompts are
refused with `use_rollback_command`; remove-everything and over-cap prompts are refused before
any LLM call. In `deterministic` mode (or when no LLM is configured) an unmatched prompt
returns a `needs_clarification` plan with a question and up to four suggestion chips;
malformed v0-looking prompts return `unrecognized_prompt`.

The LLM client (`src/planner.ts`, injectable via the `HubPlanner` interface) calls
`POST {url}/chat/completions` with a fixed system prompt, the host-built world context (props,
bounds, kinds, limits; no chat, display names, pubkeys or keys) and the player's text as a
JSON string. It uses `temperature: 0`, `max_tokens: 800`, an 8 s abortable timeout, a 64 KiB
response cap, fence-tolerant strict JSON parsing, drops unknown top-level keys and validates
every op host-side: op whitelist (`placeProp`/`removeProp`/`setProp` only), kind/bounds/scale/
yaw/color/limits via the same `applyEditOps` dry run, removal caps, protected ids and
confidence. Any failure produces a private `hub:plan` failed event with a stable code and
never changes state.

Plan JSON (`HubPlan`):

```ts
{
  planId, baseRevision, baseStateHash, prompt, status: "ready" | "needs_clarification",
  ops: EditOp[], summary, notes: string[], question?, suggestions?: string[],
  provider: "deterministic" | "llm", model?, confidence, createdAt, expiresAt,
  requiresConfirm, diff: HubPlanDiff, previewProps: HubProp[], warnings: string[],
  stale?: true // LLM plan delivered after the world moved on; applyPlan returns plan_stale
}
// HubPlanDiff: { added: [{tempId,kind,x,z,yaw,scale,color}],
//                removed: [{id,kind,x,z}],
//                changed: [{id,kind,before,after,fields}],
//                propCountBefore, propCountAfter }
```

`previewProps` is the dry-run prop list with temp ids `new-1…new-n`; real `prop-<n>` ids are
minted inside `applyPlan`. `requiresConfirm` is true when ≥ 2 props are removed, any `seed-`
prop is removed, or confidence < 0.8. Guardrails: ≤ `maxOpsPerPlan` ops, ≤
`maxRemovesPerPlan` and ≤ 50 % of current props removed, protected ids refused, one active
plan per player (a new `planPrompt` cancels/aborts the previous one), per-player/per-world
rate limits, muted players refused, TTL expiry, bounded plan store (64) and audit ring (100).

### Planner commands

| Type | Payload | Success payload (`result`) | Failure codes |
| --- | --- | --- | --- |
| `planPrompt` | `{ text }` (1..280 code points) | ready: `{ ok: true, status: "ready", plan }` (synchronous; also used for `needs_clarification` plans) · LLM pending: `{ ok: true, status: "pending", planId }` | `invalid_payload`, `prompt_empty`, `prompt_too_long`, `muted`, `plan_rate_limited`, `planner_disabled`, `use_rollback_command`, `unrecognized_prompt`, `plan_too_large`, `plan_too_destructive`, `plan_protected_prop`, plus edit validation codes |
| `applyPlan` | `{ planId }` | `{ ok: true, revision, ops, planId, summary, plan: { planId, provider, model?, confidence } }` — commits one revision with `prompt` and `plan` provenance | `invalid_payload`, `muted`, `world_frozen`, `planner_disabled`, `plan_not_found`, `plan_not_owner`, `plan_not_ready`, `plan_expired`, `plan_stale`, `plan_consumed`, `plan_cancelled`, `storage_unavailable`, plus edit validation codes |
| `cancelPlan` | `{ planId }` | `{ ok: true, planId, cancelled: true }`; idempotent for cancelled; `{ cancelled: false, alreadyApplied: true }` for an applied plan | `invalid_payload`, `planner_disabled`, `plan_not_found`, `plan_not_owner` |
| `getPlan` | `{ planId }` | `{ ok: true, planId, status, plan?, code?, error?, expired? }` | `invalid_payload`, `planner_disabled`, `plan_not_found`, `plan_not_owner` |

`applyPlan` checks the plan exists, belongs to the caller, is ready, unexpired, and matches
both `baseRevision` and `baseStateHash` (props hash computed against the plan's base revision);
it then re-validates ops against the current props and commits through
`commitRevisionDurable`. A stale plan returns `plan_stale` naming the current revision.

Private event (sent only to the requesting player's session):

```json
{ "type": "hub:plan", "data": { "planId": "plan-…", "status": "ready", "plan": { … } } }
{ "type": "hub:plan", "data": { "planId": "plan-…", "status": "failed", "code": "planner_timeout", "error": "The planner took too long. Try again or rephrase." } }
```

Failed codes: `planner_timeout`, `planner_http_<status>`, `planner_invalid_json`,
`planner_invalid_output`, `planner_unavailable`, plus validator codes (`invalid_op`,
`invalid_prop_kind`, `out_of_bounds`, `plan_too_large`, `plan_too_destructive`,
`plan_protected_prop`, …). The LLM call runs off the command queue: `planPrompt` returns
`pending` immediately, and the completion handler only stores the validated plan and sends the
private event (never mutating world state).

`HubRevision` and `HubRevisionEventData` / interest history gain an optional
`plan: { planId, provider, model?, confidence }` when a revision came from `applyPlan`;
`HubRevision` validation accepts up to `MAX_OPS_PER_PLAN_HARD` ops when `plan` is present.

## Interest payload (`world:interest`)

Sent on join, leave, every accepted move, every revision change and every tick (10 Hz):

```ts
{
  tick: number;
  worldTimeSeconds: number;
  serverTime: number;            // Unix seconds (injected clock)
  worldId: string;
  shardId: string;
  self: { pubkey, name, x, z, yaw };
  players: Array<{ pubkey, name, x, z, yaw }>;  // excludes self; interest-filtered, sorted by pubkey
  props: HubProp[];              // complete prop list of the current revision
  portals: HubPortal[];          // static world portals
  revision: number;
  history: Array<{ revision, at, authorPubkey, authorName, prompt?, rollbackOf?, opCount }>; // newest last, ≤ 50
}
```

Players are interest-filtered with the shared `InterestGrid` (`enterRadius` 12, `exitRadius`
16, `cellSize` 8 from `rules.interest`). Props, portals and history are global. `authorName`
is resolved from the live player record (the seed revision shows the world name), so a
soft-imported or changed display name is reflected on existing history entries.

`world:event` broadcasts:

- `{ type: "hub:chat", data: { from, name, text, at } }` (every connected session)
- `{ type: "hub:revision", data: { revision, authorPubkey, authorName, prompt?, rollbackOf?, opCount } }` (every connected session)
- `{ type: "hub:emote", data: { pubkey, name, emote, seq, at, expiresAt } }` (sender + interested players)
- `{ type: "hub:react", data: { pubkey, name, emoji, seq, at, expiresAt } }` (sender + interested players)
- `{ type: "hub:presence", data: { action: "joined", pubkey, name, at, welcome?, viaInvite?, inviterPubkey? } | { action: "left", pubkey, name, at } }` (interested players only)

## Soft state, portals and moderation

Portable soft state is **`displayName` only**; props, revisions and positions never travel.
`createPlayerExport(playerPubkey)` signs a `creaton.world.soft.v1` envelope with one
`displayName` entry. `importSoft({ envelope, mode, sourceManifest, now })` uses
`SoftStateImporter` with a hub validator that refuses any other key
(`unsupported_soft_field`) before the export id is consumed; modes follow the SDK semantics
(`new-character`, `merge` refuses conflicting names, `visitor-snapshot` never touches local
state). A successful import creates/updates the player record and refreshes interest.

`acceptPortal(ticket, sourceManifest, now)` consumes a single-use portal ticket against this
runtime's ruleset/world/shard via the shared ledger; the nonce is persisted by the next flush.
`enterPortal` is the in-hub portal prompt and only returns the configured Play target — the
hub never proxies Play state or matchmaking.

## Host adapter

`worldHostAdapter` implements the full `WorldHostAdapter` seam (`id: "game-hub"`):
`resolveHostConfig`, `baseConfig` (the resolved config itself), `worlds`, `manifestForWorld`,
`createRuntime` (`HubRuntime.create`), `worldInfo`. The generic CLI loads it by the specifier
`@creaton/game-hub/host-adapter`. `services/world-rooms` gains only the workspace
devDependency and the `dev:hub` script.

For invites to work end to end, the generic host room must forward `invite` from the join
options to `runtime.joinSession` (`services/world-rooms/src/room.ts`), and the browser client
must accept `invite` in `WorldConnectionOptions`/`WorldJoinPayload` (`packages/game-client`).
Both are outside `packages/game-hub`; the runtime join path and wire test here exercise the
forwarded shape.

## Tests and negative controls

```sh
pnpm --filter @creaton/game-hub check   # tsc --noEmit
pnpm --filter @creaton/game-hub test    # 148 tests (136 + safety), tsx --test test/*.test.ts
```

Suites: `config.test.ts` (defaults, shared ruleset hash, `examples/hub.json`, canonicalisation,
ceilings, manifest gameplay, `worldInfo`), `prompt.test.ts` (grammar, modifiers, unrecognized
messages), `runtime.test.ts` (join proofs, interest, move clamp/rate-limit/filtering, chat,
mute, portals, tick, kick, identity), `revisions.test.ts` (place/undo/move/remove, failure
codes, atomic batches, rollback, idempotency, history caps, 64-prop ceiling, stateHash),
`persistence.test.ts` (save shape, restart, lock, tampered snapshots, foreign ruleset/world/
tick rate, durable pre-ack writes, failed-write rollback, auth-ledger-before-admit, trimming,
soft exports/imports, portal nonces, health), `planner.test.ts` (heuristic rules, diff/preview,
op whitelist, plan assembly, LLM client against a local fake OpenAI-compatible server,
injection corpus), `planner-config.test.ts` (planner defaults, env key/URL/model overrides,
cap validation), `planner-eval.test.ts` (all 31 fixtures in `test/fixtures/hub-planner-eval.json`),
`runtime-planner.test.ts` (preview/apply provenance, off-queue LLM + private events, lifecycle
codes, one-active-plan/abort, rate limits, muted, protected/caps, planner off, injection corpus),
`wire-planner.test.ts` (two real `WorldConnection` clients: preview only → apply once → Bob
gets `plan_not_owner`), `invites.test.ts` (token sign/verify, tamper/scope/expiry codes,
placement bounds/facing/props/players/fallback, link encoding, invite/presence config + env),
`presence.test.ts` (createInvite rate limit/supersede, beside-inviter join + viaInvite, rejected
invites don't join or burn proofs, absent-inviter/blocked fallback, replay within TTL, restart
invalidation, emote/react allowlists + rate limits + muted + interested-only delivery +
never-persisted, join/leave presence + welcome + kick + restart), `wire-presence.test.ts` (two
real `WorldConnection` clients plus a far observer: invite join placement, presence viaInvite,
emote/react delivery only nearby, leave event), `safety.test.ts` (report privacy/rate-limit/
validation, per-reporter mute and block filtering, auto-mute after N distinct reports + expiry,
owner-only commands, kick/ban/unban + restart persistence, freeze matrix + owner rollback/
unfreeze + restart, chat filter reject/redact/off + custom words, audit kinds/limit/since/
append-only ring/restart, full safety sidecar persistence + tamper rejection, moderation
config/env/precedence/validation).

Negative controls run on 2027-01-02 (full log:
`~/.capy/artifacts/captain-capytain/logs/negative-control-crea-13.txt`):

| Mutation | Result |
| --- | --- |
| `PROP_BOUNDS_INSET` 1 → 0 in `src/state.ts` | 2 failures (`world validation …` / `prompt and edit failures …`), 41 pass; restored → 43 pass |
| rollback guard `>=` → `>` in `src/runtime.ts` | 1 failure (`rollback command and prompt …`), 42 pass; restored → 43 pass |
| prompt number regex accepts `1e3` in `src/prompt.ts` | 1 failure (`unrecognized prompts …`), 42 pass; restored → 43 pass |
| pre-ack `await this.flush()` removed from `commitRevisionDurable` in `src/runtime.ts` (D3 control) | 2 failures (`an acknowledged edit, prompt and rollback are already on disk …` — disk revision 0 vs expected 1; `a failed flush keeps the world dirty …`), 42 pass; restored → 44 pass |

Planner negative controls run on 2027-01-02 (full log:
`~/.capy/artifacts/captain-capytain/logs/negative-control-crea-26.txt`):

| Mutation | Result |
| --- | --- |
| removal cap flipped to allow 8 removes in `buildPlanDiff` (`src/planner.ts`) | 2 failures (`protected ids and configured removal caps are enforced` / its 5-of-12 subtest), 119 pass; restored → 121 pass |
| `baseRevision` check removed from `applyPlan` (`src/runtime.ts`) | 1 failure (`applyPlan is stale after a rollback that restores identical props (baseRevision fence)`), 120 pass; restored → 121 pass |
| op whitelist dropped in `validatePlanOps` (`src/planner.ts`) | 5 failures (`hub-28 unknown op variant`, `validatePlanOps enforces the op whitelist …`, `prompt-injection corpus through the LLM path …`), 116 pass; restored → 121 pass |

Invite/presence negative controls run on 2027-01-02 (full log:
`~/.capy/artifacts/captain-capytain/logs/negative-control-crea-29.txt`):

| Mutation | Result |
| --- | --- |
| invite signature check gated with `false &&` in `src/invites.ts` | 2 failures (invite token verify test; tampered/expired/wrong-world join test), 134 pass; restored → 136 pass |
| invite expiry checks disabled (`payload.expiresAt < 0` / `active.expiresAt < 0`) | 2 failures (same two invite tests), 134 pass; restored → 136 pass |
| emote allowlist dropped (`payload.emote === "__never__"`) in `src/runtime.ts` | 1 failure (emote allowlist/rate-limit test), 135 pass; restored → 136 pass |
| emote rate limit removed (`< minInterval` → `< 0`) in `src/runtime.ts` | 1 failure (emote allowlist/rate-limit test), 135 pass; restored → 136 pass |
| interest filtering removed in `broadcastToInterested` (`src/runtime.ts`) | 7 failures (presence/emote/react interested-only tests, invite placement/replay, muted, wire), 129 pass; restored → 136 pass |
| muted check gated with `&& false` in `handleEmote` (`src/runtime.ts`) | 1 failure (muted players cannot emote or react), 135 pass; restored → 136 pass |

Safety baseline negative controls run on 2027-01-02 (full log:
`~/.capy/artifacts/captain-capytain/logs/negative-control-crea-33.txt`):

| Mutation | Result |
| --- | --- |
| per-reporter mute filter removed in `isHiddenFrom` (`src/runtime.ts`: chat/emote/react branch → `false`) | 1 failure (`per-reporter mute hides the target's chat, emotes and reacts from the muter only…`), 147 pass; restored → 148 pass |
| owner check dropped from all 5 owner-only handlers (`src/runtime.ts`: `false && !this.isOwner(actor)`) | 2 failures (`report records into the audit log…` non-owner `auditLog`; `non-owner cannot kick, ban, unban, freeze or read the audit log`), 146 pass; restored → 148 pass |
| ban persistence removed on load (`src/runtime.ts`: `safetyState.bans = {}` after loading the sidecar) | 2 failures (`kick disconnects… ban persists across restart…`; `safety state (mutes, blocks, bans, auto-mutes, freeze, audit) persists across restart…`), 146 pass; restored → 148 pass |
