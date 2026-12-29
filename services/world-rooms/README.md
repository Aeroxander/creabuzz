# @creaton/world-rooms

Reference world host for the Creaton game framework: a Colyseus service using `@creaton/game-framework` and
`@creaton/game-world-sdk`, with host-authoritative collision from the shared `@creaton/game-play` package.

Two small worlds share the same protocol/client to prove genericity:

- **Plaza** — presence, interest-filtered players, movement, chat and emotes. **No claims module.**
- **Garden** — the same protocol plus the optional `@creaton/game-claims` module: fixed plots, claims with
  owner/co-owner/trusted/visitor roles, role grants, transfer, leave/promotion, plant/water/harvest, growth
  timestamps and inventory counts. Garden saves use the v0.2 `ClaimStore` format.

One live shard per world in v0, atomic JSON snapshots, a single-writer lock, persisted portal-nonce/export-id ledgers,
signed manifests and offers, plus HTTP portal/export/import routes. Joins, portal acceptance, exports and imports
require single-use signed kind-27000 player session proofs (the One Game world lab signs them locally).
`GET /directory` is a seed-host discovery view over own worlds, trusted manifests, optional `directoryPeerUrls` and
verified kind-37025 offers queried from configured relays; `offerRelayUrls` publishes this host's offers via NIP-98.

Beyond the kernel, the host has a **host-local private social layer** (`/social/*`, `social.json`): friend requests,
directed blocks, invite-only/open groups (towns) with owner/moderator/member roles, and player reports. Reports use the
admin-only `/reports` queue/resolve endpoints, alongside `/moderation*` ban/mute/kick. These are host-local and
non-portable; the Nostr mutual-follow/mute lists in the client are a separate layer. Endpoint shapes and failure
semantics are in [HOSTING.md](../../docs/game-framework/HOSTING.md#private-social-graph-groups-and-reports-host-local).

**Movement and collision.** Each world can define XZ `collision.boxes`/`collision.circles` (validated at startup,
≤256 per kind). `GET /worlds` advertises that layout with `boundsHalfExtent` and `playerRadius` (0.38). `move`
targets are clamped to step speed and bounds and resolved through the shared `moveWithCollisions` rules before the
host accepts them, so clients cannot walk through advertised obstacles; a diagonal push slides along the free axis.
A `move` may also carry `jump: true`: grounded jumps start a host-side flat-ground gravity arc with the shared
`JUMP_SPEED`/`GRAVITY` constants and broadcast `y` in interest (double jumps are ignored; vertical state is ephemeral).
Garden `interact` accepts `{ plotId? }`, picks the nearest plot within `garden.interactionRange` (default 2m, advertised
in `/worlds`) of the player's rectangle edge and advances claim → plant turnip → water → harvest with the normal
ownership/role checks. Successful actions emit a generic `player:action` event (`from`, `action`, `plotId?`) and Garden
events also carry `data.from`; clients replay remote `Use` from these host-validated events. The protocol still uses
absolute `move` targets (no input-intent command), and the client farm/A* lab is not host gameplay. The CLI default
demo worlds and `examples/local.json` include the four decorative pillars as boxes.

## Run

```sh
. ./bin/activate-hermit
cd services/world-rooms
pnpm exec tsx src/cli.ts --port 4200
```

Default: Plaza + Garden on port 4200, data under `.data/world-host`. For local and federation example configs see
[`examples/`](examples). The One client is `http://localhost:3100/lab/world`; it includes a portal travel panel for
cross-host trips (start Host A, then Host B, and point the lab at Host A), a Private social & groups panel, and the
operator moderation lab at `http://localhost:3100/lab/moderation` (needs `adminToken` in the host config).

The host is a **local reference, not production**: key possession is checked for joins, travel, exports, imports and
social writes; gameweb has passkey/local/recovery-key/NIP-07 sign-in and event-based portal consent, but account
revocation/rate limiting and a hardened public service are not finished. Read
[HOSTING.md](../../docs/game-framework/HOSTING.md) and
[THREAT_MODEL.md](../../docs/game-framework/THREAT_MODEL.md) before exposing it.

## Test

```sh
pnpm --filter @creaton/world-rooms check
pnpm --filter @creaton/world-rooms test
```

Tests: Garden claims/roles/transfer/reclaim/timing, Plaza interest/movement/idempotency, Garden restart persistence and
single-writer lock, soft-import modes/replay/overwrite refusal, in-process host + Colyseus SDK integration, host
moderation and admin CORS preflight, relay offer publish/query with a mock relay, host-local social/report flows
(friends, blocks, groups/roles, reports, resolution, banned actors), and a two-process federation test (signed session
auth, portal consent, ruleset mismatch, export/import, offers). Collision/vertical/interaction tests cover box/circle
stop+slide, unchanged empty-obstacle bounds, `/worlds` advertising the layout/range, malformed-config rejection,
authoritative jump/double-jump/landing, the host-validated `interact` loop and generic `player:action` events
(51 tests total).
