# @creaton/game-gallery

A minimal persistent **tag wall** genre for Framework v1. It is the second genre
on the generic host transport and exists to prove that the host adapter,
runtime surface, persistence, interest, portal and soft-state seams are not tied
to one game. The package depends only on `@creaton/game-framework` and
`@creaton/game-world-sdk`.

## Run

From `services/world-rooms`, where this package is linked as a workspace dev dependency:

```sh
. ../../bin/activate-hermit
pnpm exec tsx src/cli.ts --adapter @creaton/game-gallery/host-adapter --port 4210
```

Open `http://127.0.0.1:3100/lab/gallery?host=http%3A%2F%2F127.0.0.1%3A4210`. The
client page is [`gameweb/src/features/lab/GalleryLab.tsx`](../../gameweb/src/features/lab/GalleryLab.tsx);
it uses only [`@creaton/game-client`](../game-client/README.md) and the gallery's
public interest/command shapes. The package has 30 tests.

## Exports

```ts
import { worldHostAdapter } from "@creaton/game-gallery/host-adapter";
// or from the package root
import { worldHostAdapter, GalleryRuntime, resolveHostConfig } from "@creaton/game-gallery";
```

- `worldHostAdapter` — the `WorldHostAdapter` the generic CLI/host loads.
- `GalleryRuntime` — `HostedWorldRuntime` implementation for one shard.
- `resolveHostConfig`, `runtimeSettings`, `manifestForWorld`, `galleryWorldInfo`,
  `validateGallerySave` and the types in `src/config.ts`, `src/state.ts`,
  `src/runtime.ts` are exported from the root for tests and tooling.

## World

- Kind: `gallery`; the default world is `{ worldId: "gallery", name: "The Tag Wall", kind: "gallery" }` when `worlds` is omitted.
- Players join with the existing single-use kind-27000 join proof, then post short
  single-line tags. Authors can remove their own tags, including after reconnecting.
  Leaving does not remove tags or the player identity.
- Default limits: **24 tags per world**, **80 characters per tag** (Unicode code
  points after trimming), **3 tags per player**. A world can override
  `maxTags`, `maxTagLength`, `maxTagsPerPlayer` either at the top level or under
  `gallery`; conflicting values are rejected. Absolute ceilings are 256 tags,
  240 characters and the world's `maxTags`.
- Tags are trimmed, rejected (not rewritten) when empty, multi-line/control
  characters, or over the limit. Text is stored host-authoritatively.
- Banned players are refused before a proof is consumed. Muted players may join,
  read and remove their own tags, but `postTag` returns `muted`.
- Duplicate sessions/pubkeys, capacity and proof ordering follow the shared
  runtime contract: a valid proof is consumed and flushed **before** the
  `already_joined` / `world_full` decision.

## Config

The generic CLI supplies `serverId`, `url`, `dataDir` and `keypair` from its own
flags/env; everything else comes from the JSON passed to `resolveHostConfig`.

```json
{
  "serverId": "local-host",
  "url": "http://localhost:4200",
  "dataDir": ".data/gallery-host",
  "keypair": { "pubkey": "…", "secretKey": "…" },
  "origins": ["http://localhost:3100", "http://127.0.0.1:3100"],
  "trustedSourceManifests": [],
  "trustedSourceUrls": [],
  "directoryPeerUrls": [],
  "offerRelayUrls": [],
  "directoryRelayUrls": [],
  "manifestTtlSeconds": 3600,
  "maxExportAgeSeconds": 3600,
  "worlds": [
    {
      "worldId": "gallery",
      "name": "The Tag Wall",
      "kind": "gallery",
      "gallery": { "maxTags": 24, "maxTagLength": 80, "maxTagsPerPlayer": 3 }
    }
  ]
}
```

- `worlds` omitted → the single default wall above. An explicit empty list is
  rejected. At most 16 worlds per host.
- IDs are validated: `worldId` matches `[a-z0-9][a-z0-9_-]{0,47}`; `shardId`
  defaults to `main`; `roomType` defaults to `world:<worldId>`; duplicate ids or
  room types are rejected. `playerCapacity` defaults to the rules `maxPlayers`
  (32) and is bounded to 1..1024.
- Defaults for `origins`, the ruleset descriptor and `rules` are identical to the
  shared defaults (`gameId: "creaton-v0"`, `engine: "creaton-world-sdk"`,
  `engineVersion: "0.1.0"`, `stateSchemaVersion: 1`, `assetSchemaVersion: 1`,
  `economyMode: "none"`). The default rules hash is
  `5b5fe07458e815552550c52cc7095725c183f0009e0bf0a842ca31ccb9821807`, so default
  gallery and other default-ruleset hosts are portal-compatible.
- `settings.tickRateHz` comes from `rules.tickRateHz` (default 10). Bounds,
  interest and chat settings are parsed with the same fallbacks as the shared
  rules parser; the wall itself only uses tick rate, bounds for spawn validation
  and `maxPlayers` for default capacity.

## Host adapter

`worldHostAdapter` implements the full `WorldHostAdapter` seam:

| Method | Result |
| --- | --- |
| `id` | `"game-gallery"` |
| `resolveHostConfig(raw)` | validated `ResolvedGalleryHostConfig` (a superset of `ResolvedWorldHostBaseConfig`) |
| `baseConfig(config)` | the resolved config itself; it carries every base field |
| `worlds(config)` | resolved world definitions |
| `manifestForWorld(config, world, now)` | signed manifest from `createHostManifest` |
| `createRuntime({ config, world, manifest, moderation, now })` | an open `GalleryRuntime` |
| `worldInfo(runtime)` | safe `/worlds` fields below |

The signed manifest carries a `creaton.gameplay.v1` block:

```json
{
  "schema": "creaton.gameplay.v1",
  "collision": { "boxes": [], "circles": [] },
  "boundsHalfExtent": 24,
  "spawn": { "x": 0, "z": 0 },
  "gallery": { "maxTags": 24, "maxTagLength": 80, "maxTagsPerPlayer": 3 }
}
```

`worldInfo(runtime)` returns exactly the same safe client fields (collision,
spawn, `boundsHalfExtent`, `gallery` limits). The host adds the common identity,
manifest, capacity and player-count fields. No mutable wall state, sessions or
keys are exposed here. The default manifest features are
`["presence", "portals", "tags"]`; override `features` per world if needed.

Minimal host composition:

```ts
import { worldHostAdapter } from "@creaton/game-gallery/host-adapter";

const host = await createWorldHost(worldHostAdapter, rawConfig, { now });
```

The generic CLI should load the adapter by the specifier
`@creaton/game-gallery/host-adapter` (or a path to that file) and must **not**
substitute its own default worlds; omit/forward `worlds` so this adapter applies
its default. Raw config only needs the host flags it normally fills in.

## Runtime surface and persistence

- Snapshot: `dataDir/worlds/<worldId>.json`, single-writer lock
  `dataDir/worlds/<worldId>.lock` (via `JsonFileStore` + `InstanceLock`), with
  JSON shape `{ schemaVersion, worldId, shardId, kind, rulesetHash, clock, ledger, players, tags }`.
- A snapshot is refused when it fails structural validation, belongs to another
  world/shard/kind, was written under another `rulesetHash`, or records another
  clock tick rate. A failed open releases the lock.
- `flush()` syncs `clock` and `ledger` before each write and leaves the snapshot
  dirty for retry when a write fails; errors propagate to the caller. `dispose()`
  flushes, drains writes, releases the lock and is idempotent. Joining flushes the
  consumed auth proof before a session is admitted; a storage failure returns
  `auth_ledger_unavailable` and admits nobody.
- `tick(dtMs)` advances the `WorldClock` (bounded to one second per call),
  refreshes interest, marks dirty and schedules a background flush at most once
  per second of injected host time while writes succeed; callers that need
  durability await `flush()`.
- `kick(pubkey, reason)` attempts `transport.close(4001, reason)` and always
  removes the session (even if closing throws or is unsupported). It never bans
  the player and never removes their tags.
- `health(nowSeconds)` is built with `buildHostHealth` from the manifest expiry,
  start time, tick, connected players and world capacity.

## Commands

Commands use the SDK `CommandRouter` (envelope validation, target
world/shard/ruleset checks, authenticated player match, per-player `commandId`
idempotency). A joined session and an envelope player pubkey matching that
session are required. Invalid commands do not mutate state, refresh interest or
emit events; failed commands are not cached.

| Type | Payload | Success result |
| --- | --- | --- |
| `postTag` | `{ "text": string }` | `{ id, text, authorPubkey, authorName, createdAt }` |
| `removeTag` | `{ "id": string }` | `{ id, removed: true }` |

Command failure codes: `not_joined`, `identity_mismatch`, `muted`,
`invalid_payload`, `tag_empty`, `invalid_tag_text`, `tag_too_long`,
`tag_wall_full`, `tag_limit_reached`, `tag_not_found`, `not_tag_owner`, plus the
shared `invalid_command` / `unknown_command` / `internal_error` / `host_closed`
codes. Envelope errors from the router use the shared `command_*` reasons.
A duplicate successful command returns the original result with `duplicate: true`
and does not execute, refresh interest or emit an event again.

## Interest and events

`world:interest` payload (sent on join, leave, tag changes, name changes, ticks
and each player's own join):

```ts
{
  tick: number;
  worldTimeSeconds: number;
  serverTime: number;
  worldId: string;
  shardId: string;
  self: { pubkey: string; name: string };
  players: Array<{ pubkey: string; name: string }>; // other connected players, sorted by pubkey
  tags: Array<{ id: string; text: string; authorPubkey: string; authorName: string; createdAt: number }>; // oldest first
  tagCount: number;
  limits: { maxTags: number; maxTagLength: number; maxTagsPerPlayer: number };
}
```

`players` excludes the receiver (`self` is the receiver). `tags` is the complete
wall in posting order. `authorName` is resolved from the live player record, so a
soft-imported display name is reflected on the author's existing tags.

`world:event` broadcasts (to every connected session):

- `gallery:tagged` → `{ from: pubkey, name: authorName, tag: TagView, at: unixSeconds }`
- `gallery:removed` → `{ from: pubkey, name: authorName, id, at: unixSeconds }`

## Soft state, imports and portals

Portable soft state is **`displayName` only**; tags and wall membership never
travel. `createPlayerExport(playerPubkey, now)` returns a signed
`ExportEnvelope` (`payload.schema: "creaton.world.soft.v1"`, one
`displayName` entry). `importSoft({ envelope, mode, sourceManifest, now })` uses
`SoftStateImporter` and a gallery-specific validator that refuses any other key
(for example an inventory count) with `unsupported_soft_field` before the export
id is consumed. Modes follow the SDK semantics: `new-character` requires an
empty profile, `merge` refuses conflicting display names, and `visitor-snapshot`
returns the incoming map without touching local state. A successful import
creates/updates the player record and refreshes interest.

`acceptPortal(ticket, sourceManifest, now)` uses `consumePortalTicket`, checking
the target ruleset/world/shard, source signature, player consent and single-use
nonce ledger. A ticket never carries soft payload or assets; issue a separate
export/import if the player wants to carry a name. The nonce is persisted by the
next flush (the host flushes before telling the player to travel).

## Tests

```bash
cd packages/game-gallery
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/tsx --test test/*.test.ts
# or, when workspace linking is available:
pnpm --filter @creaton/game-gallery check
pnpm --filter @creaton/game-gallery test
```

The tests cover config validation and default ruleset compatibility, the adapter
seam/manifest/`worldInfo`, join proof verification and replay, moderation,
duplicate/capacity handling, display names, tag validation/caps/ownership,
idempotency (including concurrent duplicates), interest/event refreshes,
persistence/reopen and lock/failed-open behavior, snapshot rejection, flush
retry, flush-before-admit, soft export/import modes and validation, portal
nonce/ledger/restart behavior, health, kick and dispose.
