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

### 0a. Protocol envelope decisions (locked before code)

These are the cheap-to-fix-now details; do not leave them to the first two servers.

- **Canonical hashing:** RFC 8785 JSON Canonicalization Scheme (JCS). Hashes are SHA-256 over
  `domain-separated bytes || JCS(payload)`. Every signed object names its own domain:
  `creaton-game-world-manifest-v1`, `creaton-game-world-portal-v1`, `creaton-game-world-export-v1`, etc.
- **One server key for v0:** a Nostr secp256k1 key. `serverPubkey` is its x-only pubkey. All protocol signatures are
  BIP-340 over the domain-separated SHA-256 above; Nostr offers are NIP-01 events signed with the same key. No
  Ed25519 + secp256k1 dual-key scheme in v0.
- **Server identity vs operator identity:** the manifest carries both `serverPubkey` and `operatorPubkey`, plus an
  optional `operatorSignature` binding. v0 may use the same key for both; a delegated server key is bound by the
  operator. The operator entry is what a registry/reputation system knows.
- **Key rotation:** the old key signs a rotation record (or cross-signs the new manifest) naming the new key and a
  cut-over time; new-key manifests are only accepted after that. Old tickets expire; a compromised key is revoked and
  any tickets/offers under it are treated as suspect.
- **Ruleset preimage:** `protocolVersion`, `gameId`, `engine`, `engineVersion`, `stateSchemaVersion`,
  `assetSchemaVersion`, `economyMode`, and the canonical `rules` parameters. `rulesetHash` is a **compatibility
  declaration**, not proof of equivalent code. `engineCodeDigest` and `attestationRef` are separate optional manifest
  fields; actual code equivalence needs attestation or reputation. Changing a rule rehashes the ruleset.
- **IDs:** `worldId` = persistent world, `shardId` = live instance of that world, `roomId` = Colyseus runtime room.
  A manifest describes a world and the shards currently offered; one live shard per world in v0. A portal targets a
  world and optionally a shard; the directory/routing layer resolves a live server.
- **Interest management:** one spatial grid/chunk per shard; an explicit interest radius with hysteresis. Send nearby
  players, NPCs, crops and claim boundaries — never the whole world. Tests assert entities outside the radius are
  absent for a client.
- **Portal ticket:** `protocolVersion`, `rulesetHash`, `playerPubkey`, `sourceServerId`, `targetWorldId`,
  optional `targetShardId`, `exportId`/nonce, `issuedAt`, `expiresAt`, **source-server signature and player consent
  signature**. Target verifies the source key against a trusted manifest, expiry, matching ruleset, single-use nonce,
  and that the ticket belongs to that player. A ticket from an unresolvable source is rejected. Source-issued portal
  tickets never carry hard assets.
- **Export envelope:** structurally typed `soft` payload only (crops, quest flags, soft currency), with `formatVersion`,
  `exportId`, `playerPubkey`, source identity, `rulesetHash`, `exportedAt`, size cap and hash. A hard asset in the
  payload is rejected by type. Import modes are explicit: `new-homestead`, `visitor-snapshot`, or `merge`; never
  silently overwrite an existing farm. Target stores used export IDs to stop replay. Copying soft state is allowed
  because it is non-transferable; the plan must say so and never copy claims/land.
- **Nostr world offer:** a distinct parameterized replaceable kind (proposed **37025**, not Play's 37022), `t` =
  `creaton-world-server`, `d` = `worldId:shardId:serverId`; tags carry `ruleset`, `world`, `manifest` hash and
  `expiry`; content carries the signed manifest. Directory only — never a join credential. Clients refresh; stale or
  expired offers are hidden.
- **Claim ownership is world-local** in v0. It must not appear in a portal export or be transferable as a hard asset.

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

- **Hard invariant:** soft value must never convert into hard value, directly or indirectly. If a soft item can be
  sold for hard currency, or used to buy something that can, it is not soft. Any off-chain item with an on-chain exit
  is labelled **IOU** with issuer/bond terms, not soft.
- Hosts are trusted for **soft** gameplay state. That is acceptable only while soft value cannot exit.
- **Hard assets/currency** live on a shared ledger/contract; hosts read ownership and cannot mint.
- Off-chain items with an on-chain sale must be backed/issued by the shared registry, or explicitly labelled an IOU.
- Trustgraphs addresses **Sybil/collusion/reputation**, not speedhacks, fabricated logs or modified server code.
- TEE/WAVS/ZK are optional, targeted execution-trust layers added after there is a real claim to prove; none is a
  prerequisite for v0.
- The framework should expose extension points and event hooks now, not fake implementations.

## Open design decisions before implementation

1. **Ruleset preimage details:** settle the exact JCS field ordering and which rule parameters are hashed; those are
   part of the v0 protocol and cannot drift after servers launch.
2. **Persistence for the reference service:** file-backed JSON first for speed, then Postgres; do not let the v0
   service pretend to be production-safe.
3. **Exact claim shape:** rectangular grid first; polygons later. Keep claim ownership off-chain and world-local.
4. **Soft export payload:** plugin-defined **typed** schema inside the fixed envelope; the core validates envelope,
   format version, size cap, value class, no claims and replay. Not an opaque arbitrary bag.
5. **Platform co-signing:** source server + player signatures are required in v0; whether a platform/registry also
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
- Tests cover forged signer / wrong key, expired manifest + ticket, portal replay, ruleset mismatch, hard asset in
  export rejected, import replay/overwrite refusal, duplicate command, simultaneous claim conflict, unauthorized
  action, restart persistence, and interest-radius filtering.
- A clear document states what is trusted, what is host-local, and what must be on-chain later.
