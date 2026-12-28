# Hosting a world (v0 reference host)

`services/world-rooms` is a **reference host**, not a production platform. It is enough to run a persistent Plaza or
Garden locally, connect the One Game client, and prove federation with a second host. Treat the checklist at the end
as mandatory before exposing it to anyone.

## Requirements and commands

```sh
. ./bin/activate-hermit        # pinned Node (24), pnpm and the rest of the toolchain
cd services/world-rooms
pnpm exec tsx src/cli.ts --port 4200
```

The CLI defaults to:

- server id `local-host`, public URL `http://localhost:4200`, listen `127.0.0.1:4200`;
- two worlds on one host: **Plaza** (no claims) and **Garden** (claims/plots/crops);
- data directory `.data/world-host` (relative to `services/world-rooms`), containing `server.key` and `worlds/`;
- one live shard `main` per world;
- browser origins `http://localhost:3100` and `http://127.0.0.1:3100` (the local One client).

Useful flags: `--config <json>`, `--port`, `--host`, `--data-dir`, `--url`, `--server-id`, `--key-file`.
Run from `services/world-rooms`; the client commands are in [gameweb/README.md](../../gameweb/README.md#one-game-world-lab).

Example configs: [examples/local.json](../../services/world-rooms/examples/local.json),
[examples/federation/a.json](../../services/world-rooms/examples/federation/a.json),
[examples/federation/b.json](../../services/world-rooms/examples/federation/b.json).

## Configuration reference

```jsonc
{
  "serverId": "host-a",
  "url": "http://127.0.0.1:4210",       // public base URL advertised in manifests
  "dataDir": ".data/host-a",            // snapshots, locks, server.key
  "region": "local",                     // optional manifest metadata
  "operatorKeypair": "programmatic only",// not read from JSON; see HostIdentity in the SDK
  "ruleset": {                           // optional; defaults shared by all worlds on this host
    "gameId": "creaton-v0",
    "engine": "creaton-world-sdk",
    "engineVersion": "0.1.0",
    "stateSchemaVersion": 1,
    "assetSchemaVersion": 1,
    "economyMode": "none",
    "rules": {
      "tickRateHz": 10,
      "movement": { "speedUnitsPerSecond": 6, "boundsHalfExtent": 24 },
      "interest": { "enterRadius": 12, "exitRadius": 16, "cellSize": 8 },
      "chat": { "maxLength": 240, "minIntervalMs": 400 },
      "maxPlayers": 32
    }
  },
  "manifestTtlSeconds": 3600,
  "origins": ["http://localhost:3100", "http://127.0.0.1:3100"],
  "adminToken": "optional shared secret for /exports and /imports",
  "trustedSourceManifests": [],         // or use trustedSourceUrls
  "trustedSourceUrls": ["http://127.0.0.1:4210/.well-known/creaton-worlds/plaza.json"],
  "maxExportAgeSeconds": 3600,
  "worlds": [
    {
      "worldId": "garden",
      "name": "Federation Garden",
      "kind": "garden",                 // "plaza" or "garden" in this reference service
      "description": "optional",
      "roomType": "world:garden",       // optional; must be unique; defaults to world:<worldId>
      "shardId": "main",
      "playerCapacity": 16,
      "features": ["presence", "chat", "emotes", "portals", "claims", "garden"],
      "garden": {
        "growSeconds": 20,              // 0 in tests for deterministic harvest
        "plots": [
          { "plotId": "plot-1", "x": -6, "z": -4, "width": 5, "depth": 5 }
        ],
        "crops": ["turnip", "carrot", "tomato"]
      }
    }
  ]
}
```

- The **same ruleset** (including `rules`) is used for every manifest on a host. Two hosts federate only when their
  ruleset hashes match.
- `worlds` may hold one or many worlds. Each gets its own signed manifest, room type, runtime, snapshot and lock.
  The manifest advertises a single world and its shards (one live shard in v0).
- `features` is a declaration for clients/directories; claims/garden are only actually present when the runtime is
  Garden. A Plaza does not accept claim commands.
- **CLI key handling:** the CLI reads/generates `${dataDir}/server.key` (hex, mode 0600). Losing this key means old
  manifests/tickets/exports can no longer be verified as this host; rotate before losing it or restore from backup.
  The library supports an `operatorKeypair`/`operatorSignature` binding for delegated server keys; the CLI does not
  yet load a separate operator key file.
- Ruleset changes: if a stored snapshot's ruleset hash differs from the current manifest, the host refuses to load and
  asks you to start a new world/data directory. This prevents silently mixing namespaces. Deliberately fork with a new
  `worldId` or wipe/archive the old data dir.

## Data directory, snapshots, backups, one writer

```text
<dataDir>/
  server.key                     host signing key, 0600
  worlds/
    plaza.json                   authoritative snapshot (world, shard, kind, rulesetHash, clock, players, claims, crops, ledger)
    plaza.lock                   single-writer pid lock (while a host is running)
    garden.json
    garden.lock
```

- **One writer per world shard.** The runtime acquires an exclusive `*.lock` file before loading; a second host
  process pointed at the same data directory fails with the live holder's pid. Stale locks from dead processes are
  reclaimed once. Do not edit snapshots underneath a running host and do not run two writers against one JSON file.
- **Atomic snapshots.** Saves go to a temp file in the same directory, are fsynced, then renamed over the snapshot.
  A crash leaves the previous or new snapshot, not a truncated file. Saves are queued; the runtime writes at most about
  once per second while ticking and flushes on commands/leave/shutdown. A failed write keeps the dirty flag set and
  retries; errors are logged and shutdown does not silently drop them.
- **What survives a restart:** players (position/name/inventory/profile), Garden claims and crops, the world clock,
  used portal nonces and used export ids. Ephemeral sessions, chat log and in-flight command results do not survive;
  the client reconnects and re-syncs interest.
- **Backups:** with the host stopped, copy the data directory (including `server.key`). While running, take a copy of
  the current `*.json` snapshot; atomic rename means any complete read is a valid snapshot, but for a consistent
  backup use the stop/copy/start procedure. Keep the key separately from the snapshots. v0 has no built-in backup
  scheduler.
- The engine/world semantics are not in the snapshot beyond generic player/profile/inventory and Garden fields.
  A future version with Postgres should implement the same `SnapshotStore` seam; the one-writer rule still applies
  to a shard unless the store provides cross-process locking.

## HTTP surface

All routes are on the same origin as Colyseus. Browser CORS uses the configured `origins`; **POST/GET with no Origin
header (server-to-server, curl) is allowed**. `OPTIONS` is answered for allowed origins. Colyseus matchmaking routes use
the same allowlist.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | `{ ok, serverId, url, protocolVersion, worlds: HostHealth[] }`; each world reports manifest expiry/expiring-soon, tick, players, capacity, uptime |
| GET | `/.well-known/creaton-worlds.json` | `{ protocolVersion, serverId, manifests: SignedWorldManifest[] }` |
| GET | `/.well-known/creaton-worlds/:worldId.json` | one signed manifest, or 404 |
| GET | `/worlds` | live directory: world metadata, manifest, runtime `roomId` (ephemeral), player count |
| GET | `/offers` | signed NIP-01 kind-37025 world offers, one per world/shard; 503 if a manifest expired |
| POST | `/portals/issue` | source host co-signs a player-consented ticket (player secret never sent) |
| POST | `/portals/accept` | target verifies and consumes a ticket; returns join target info |
| POST | `/exports` | source host creates a signed soft export for a player |
| POST | `/imports` | target host imports a soft export under an explicit mode |

### Access control

- `adminToken`, when set, is required on `/exports` and `/imports` via `X-World-Admin-Token: <token>` or
  `Authorization: Bearer <token>`. Without it those routes are open (local development only).
- `/portals/issue` checks the player's consent signature; a valid player signature is required. It does **not**
  authenticate the caller as that player, and a player public key is public anyway.
- `/portals/accept` requires a trusted source manifest for the ticket's `sourceServerId` and consumes the nonce once.
- **There is no player login on join or on HTTP routes in v0.** The Colyseus room trusts the supplied
  `playerPubkey`. Do not treat this as a security boundary; see [THREAT_MODEL.md](THREAT_MODEL.md).

### Trusted source manifests

A target needs to resolve the source host before accepting its portal or import. You can provide:

- `trustedSourceManifests` programmatically; or
- `trustedSourceUrls` in config — fetched once at startup **before** the host listens (the CLI fails fast if a URL is
  unreachable/invalid). Each URL must return a single manifest or `{ manifests: [...] }`. Manifests are verified when
  added. A host always trusts its own manifests.

Trust is explicit configuration in v0; no public directory or registry is consulted. Restart the target (or refetch)
after a source host reissues/rotates its manifest.

### POST `/portals/issue`

Source host co-signs a journey the player already consented to. The player's secret key never reaches the host.

Request:

```json
{
  "targetManifest": { "...signed manifest of the target world..." },
  "targetShardId": "main",
  "playerPubkey": "…64 hex…",
  "playerConsentSignature": "…128 hex signature…",
  "nonce": "single-use string",
  "exportId": "optional soft export id",
  "issuedAt": 1760000000,
  "expiresAt": 1760000120
}
```

The player signs `signPortalConsent({ rulesetHash, playerPubkey, sourceServerId, targetWorldId, targetShardId?,
nonce, exportId?, issuedAt, expiresAt }, playerSecretKey)`. `sourceServerId` must be the source host's advertised id.
The host verifies the target manifest, requires its ruleset hash to equal the host's, validates ticket times (lifetime
at most 600s, not expired, not >60s in the future), verifies the player consent and returns
`201 { ok: true, ticket }`. Failures: `400` invalid manifest/times/consent, `409 ruleset_mismatch`.
Also `400 target_shard_not_live` when a named shard is not live in the target manifest, and
`400 ticket_outlives_target_manifest` when `expiresAt` is later than the target manifest's expiry.

### POST `/portals/accept`

Request `{ "ticket": PortalTicket }`. The target looks up its local runtime by `ticket.targetWorldId`, resolves the
source manifest from its trusted set by `ticket.sourceServerId`, verifies and consumes the ticket, and returns:

```json
{ "ok": true, "playerPubkey": "…", "worldId": "garden", "shardId": "main",
  "roomType": "world:garden", "targetUrl": "http://127.0.0.1:4211", "targetServerId": "host-b" }
```

The target flushes its ledger before replying. Failures: `404 target_world_not_found`, `403 source_not_trusted`,
`400` with `error` such as `portal_ticket_expired`, `portal_ruleset_mismatch`, `portal_nonce_replayed`,
`portal_source_bad_signature`, `portal_player_consent_bad_signature`, or `503 accept_not_durable`.

The ticket does **not** automatically join the player to the room or import their soft state. The client joins the
target room with its identity and separately requests a soft import if desired. Binding the join to the consumed
ticket (or real login) is a required next step.

### POST `/exports`

Optional admin guard. Body `{ "worldId": "garden", "playerPubkey": "…" }` (worldId may be omitted on a single-world
host). Requires the player to exist in that world's state. Returns `201 { ok: true, worldId, envelope }`. The envelope
is built from the player's soft profile (name, inventory, imported profile fields), signed by this host's key. Export
does not mutate or remove the source state. `404 player_not_found` if unknown.

### POST `/imports`

Optional admin guard. Body `{ "worldId": "garden", "mode": "new-character" | "visitor-snapshot" | "merge",
"envelope": ExportEnvelope }`. The target resolves the source manifest from trust, verifies the export
(signature/source/ruleset/player/age/hash/soft-only/claim keys) and applies the selected mode before responding:

```json
{ "ok": true, "mode": "new-character", "exportId": "…",
  "state": { "displayName": "Ada", "inventory.turnip": 1 } }
```

`visitor-snapshot` additionally returns `visitor: { exportId, state }` and does not modify local state. Errors are
`400` with `{ ok: false, reason }` (`export_replayed`, `profile_exists`, `merge_conflict`, `claim_not_portable`,
`export_ruleset_mismatch`, `export_too_old`, etc.), `403 source_not_trusted`, or `503 import_not_durable`.

### HTTP limits

- JSON body limit: 512 KiB; the protocol's soft payload cap is 256 KiB.
- Colyseus WebSocket payload limit: 64 KiB; `world:command` messages are additionally bounded at 16 KiB.
- Portal ticket lifetime accepted by `/portals/issue`: at most 600 seconds; default helper uses 120 seconds.
- Manifest lifetime: default 3600 seconds, minimum 60; static for the lifetime of the process.
- Export import age: default 3600 seconds (`maxExportAgeSeconds`).
- Chat: length and minimum interval from the ruleset; movement: speed/bounds from the ruleset.

## Federation demo

Start two independent hosts with the same ruleset, in this order (B reads A's manifest at startup):

```sh
cd services/world-rooms
pnpm exec tsx src/cli.ts --config examples/federation/a.json --port 4210 &
pnpm exec tsx src/cli.ts --config examples/federation/b.json --port 4211 &
curl -s http://127.0.0.1:4210/health
curl -s http://127.0.0.1:4211/health
curl -s http://127.0.0.1:4211/.well-known/creaton-worlds/garden.json
```

The automated proof is `pnpm --filter @creaton/world-rooms test` (specifically
`test/federation.test.ts`). It starts two CLI processes with temporary data dirs and verifies:

1. both hosts sign different manifests with the same ruleset hash;
2. a player joins A's Plaza, A exports signed soft state;
3. the player signs consent, A co-signs the portal ticket, B accepts it once;
4. B refuses replay of the ticket and refuses a correctly signed ticket with a different ruleset;
5. A refuses to issue a ticket to a target with a different ruleset;
6. B imports A's soft export under `new-character`, refuses replay and a second `new-character` overwrite;
7. B uses the imported display name when the player joins B's Garden, and B's own export is signed by B;
8. `/offers` on both hosts return parseable kind-37025 directory records.

The world lab can point at either host with `?host=...`; a browser-driven portal UI is not built yet.

## Rotating manifests and keys (current v0 reality)

- Manifests are signed at host start for `manifestTtlSeconds` (default one hour). There is no background reissue:
  `/health` reports `manifestExpiringSoon` near expiry and `/offers` returns 503 once expired. **Restart the host before
  expiry** for a new `issuedAt`/`expiresAt`. The room state persists across the restart; clients must refresh
  manifests/exports.
- Key rotation records are defined in the protocol and tested (`signKeyRotation`/`verifyKeyRotation`), but the CLI does
  not yet perform a cut-over or publish a rotation record. Until then, treat `server.key` as long-lived and rotate by
  coordinated redeploy; old manifests/tickets expire. `operatorKeypair` binding is available to library users.
- Do not delete `server.key` when restarting: new key → new manifests that old trusted peers will not trust.

## Before exposing this host (security checklist)

1. Add real player authentication (Nostr login/NIP-42 or signed commands/join tokens) and bind portal acceptance to the
   authenticated player. v0's `playerPubkey` claim is not authentication.
2. Put the host behind TLS and restrict `origins`; do not use `*` outside throwaway tests.
3. Set `adminToken` or put `/exports`/`/imports` behind an authenticated client endpoint.
4. Back up snapshots and keys; monitor disk space and write failures; watch manifest expiry.
5. Keep `maxExportAgeSeconds`, portal TTLs and CORS tight; rate-limit room messages at the edge (beyond the per-session
   Colyseus limits).
6. Treat this as a single-shard, single-process reference. There is no horizontal scaling, cross-shard migration,
   moderation console, analytics or production observability.
7. If hard assets/value are introduced later, do **not** put them in exports; use an on-chain/shared registry the host
   cannot mint. Re-read the [threat model](THREAT_MODEL.md).
