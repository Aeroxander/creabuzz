# Creaton Game Framework — v0 plan

Branch: `gameframework` (from `gameweb`)

## Goal

A reusable, open game-world framework for **sharded, portal-connected, player-chosen worlds**: a cozy Harvest Moon /
Animal Crossing social MMO should be buildable on it, while the framework itself stays independent of art and story.

The framework must make it possible to:

- run a persistent world on any host;
- choose another host or run your own;
- fork a ruleset, or federate with servers on the same ruleset;
- move players between worlds through consenting portals;
- protect valuable assets without putting every gameplay action on-chain;
- add social trust and NPC intelligence as optional layers.

## Product shape

**Homestead → town → portal**, not one open claimable world.

- **Homestead:** private persistent farm for one player or a small co-op group; friends visit through a portal.
- **Public town:** 16–32 player shard for festivals, shops, NPCs and social life; location is discoverable.
- **Co-op town / neighborhood:** opt-in shared space with claims and role-based permissions.
- **Portal:** explicit consent boundary and the transport handshake. Players do not become someone's neighbor by accident.

## Non-goals for v0

- No Harvest Moon/Animal Crossing game content, art import, story or NPCs.
- No one global seamless MMO world.
- No production deployment.
- No on-chain contracts, TEE, WAVS, ZK, Trustgraphs proof or Jev/LLM runtime yet.
- No custom server code added to the game page.
- No token/speculation design.

## Architecture layers and ownership

| Layer | Choice | Owns | Not responsible for |
| --- | --- | --- | --- |
| Client | One + `one/game` + React HUD | rendering, input, local prediction | authority, ownership, rule enforcement |
| Realtime host | Colyseus room per world/shard | player/NPC/claim state in range, actions, ordering | persistence, cross-world value, social feed |
| Persistence | Postgres (later) / JSON or SQLite file for v0 | farm plots, claims, roles, soft state, exports | trustless truth |
| Identity / directory | Nostr | keys, server offers, chat, invites, social graph | ownership, ACL, asset truth |
| Protocol | `@creaton/game-framework` | ruleset/manifest hashing, signatures, portal/export, claims | game rules, networking, UI |
| Trust | Trustgraphs, later | weighted vouches/reputation, fair jury selection | proof that inputs happened |
| Value | L2 + contracts, later | hard currency, rare items, marketplace, bonds | gameplay fairness |
| Execution proof | TEE/WAVS/ZK, optional later | targeted claims, not the whole MMO | input truth, pressing narrative |

## v0 milestones

### 0. Protocol package (`packages/game-framework`)

A dependency-light TypeScript package with pure, testable primitives:

- **Ruleset descriptor and hash**
  - `protocol`, `gameId`, `engine`, `rules` (canonical rule parameters), `assetSchema`, `economyMode`.
  - A deterministic `rulesetHash`; same hash means federation-compatible.
  - Changing a rule creates a new hash/namespace; no automatic asset portability.
- **World server manifest**
  - `serverId`, `worldId`, `name`, `region`, `url`, `operator` identity, `capacity`, `ruleset`, `features`
    (portals, visitors, claims, soft export), `expiresAt`, optional asset registry reference.
  - Signed by the server; clients verify before joining.
  - `manifestHash` for directory records and offers.
- **World offer on Nostr**
  - Parameterized replaceable event carrying the manifest + signature, tagged for discovery.
  - The offer is a directory record; it is never a join credential.
- **Portal ticket / world export**
  - Short-lived signed portal ticket: player → target world, only for a matching ruleset.
  - Server-signed export: player's soft state (crops, quest flags, soft currency) + ruleset hash.
  - Accept only when the target world's ruleset matches; hard/value assets are never in an export.
  - Add an export hash and an explicit "local-only / non-transferable" value marker.
- **Claim model**
  - Grid or polygon bounds, owner, roles (`owner`, `co-owner`, `trusted`, `visitor`).
  - Server-side `can(actor, action, point)` checks: build/plant/water/harvest/use/enter.
  - Non-overlap, bounds, add/remove/grant/revoke; no global land scarcity.
  - Claims live in world storage, not Nostr.
- **Value policy types**
  - `hard` (on-chain/shared ledger, host cannot mint) vs `soft` (host-local, non-transferable) vs `reputation`.
  - Consumers must declare which class an asset/currency belongs to.
- **Trust / NPC extension interfaces**
  - Small interfaces only: a trust provider and an NPC decision provider; no implementation in v0.

Tests: canonical hashing, manifest sign/verify + expiry, portal rules, export compatibility, claim permissions/overlap,
offer template round-trip.

### 1. Reference world service (`services/world-rooms`)

Minimal persistent shared town, enough to prove the framework:

- Colyseus room named by `worldId`; one room per town shard.
- World state: players, positions, plots, claims, day/time, world seed.
- Messages: join/intro, move input with server checks, claim, plant, water, harvest, portal/export request.
- Persist claims, plots, roles and soft state to a local store; reload on restart.
- Serve the signed world manifest and Nostr offer draft.
- Server authority for claims/actions; clients never send final inventory/claim state.
- Tests: two clients see the same claim; unauthorized action rejected; overlap rejected; export/import; server restart
  reloads.

### 2. One Game world lab (in `gameweb`)

A small route using `one/game` rather than the Godot iframe:

- Join the reference world room; move in a tiny 3D town.
- Render players, claim boundaries and a few plots from Colyseus state.
- Claim/plant/water via HUD; no full game loop yet.
- This replaces the narrow FPS lab as the framework demo while keeping the FPS lab available.

### 3. Federation proof

Two reference servers, same ruleset:

- server A manifest + offer, server B manifest + offer;
- portal ticket A → B; B accepts matching ruleset and rejects a changed ruleset;
- soft export → import; hard assets rejected/untouched in export;
- a server with modified rules is a separate namespace, with no shared value federation.

### 4. Docs

- Framework README with protocol diagrams and threat model.
- "What to build next": chain asset layer, TEE host attestation, Trustgraphs network, Jev/LLM NPC provider,
  Postgres persistence.

## Trust and anti-cheat boundaries (important)

- Hosts are trusted for **soft** gameplay state. That is acceptable only while soft value cannot exit.
- **Hard assets/currency** live on a shared ledger/contract; hosts read ownership and cannot mint.
- Off-chain items with an on-chain sale must be backed/issued by the shared registry, or explicitly labelled an IOU.
- Trustgraphs addresses **Sybil/collusion/reputation**, not speedhacks, fabricated logs or modified server code.
- TEE/WAVS/ZK are optional, targeted execution-trust layers added after there is a real claim to prove; none is a
  prerequisite for v0.
- The framework should expose extension points and event hooks now, not fake implementations.

## Open design decisions before implementation

1. **Server identity keys:** one Nostr secp256k1 key for directory + protocol signatures, or an Ed25519 protocol key
   bound to a Nostr operator pubkey. Recommendation: decide after a small signature spike; avoid two unrelated keys
   silently.
2. **Persistence for the reference service:** file-backed JSON first for speed, then Postgres; do not let the v0
   service pretend to be production-safe.
3. **Exact claim shape:** rectangular grid first; polygons later. Keep claim ownership off-chain.
4. **Soft export content:** opaque plugin-defined JSON with size cap; core only guarantees ruleset/hash/signature.
5. **Portal flow:** source server signs ticket; target server verifies target/ruleset/expiry. Whether the platform also
   co-signs is a later policy choice.

## First implementation order

1. `packages/game-framework` protocol + claim model + tests.
2. `services/world-rooms` reference world service + tests.
3. `gameweb` One Game world lab.
4. Two-server federation test.
5. Add optional integrations: on-chain asset read, TEE/WAVS/Trustgraphs/Jev.

## Acceptance for v0

- `game-framework` tests pass; no chain/network dependency.
- `world-rooms` tests pass: claims, permissions, persistence, export/import; two clients sync.
- One Game lab joins the world room and renders players/claims.
- A portal between two same-ruleset servers works; a different ruleset is refused.
- A clear document states what is trusted, what is host-local, and what must be on-chain later.
