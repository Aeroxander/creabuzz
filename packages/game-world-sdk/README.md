# @creaton/game-world-sdk

Generic world SDK used by the reference host and available to other hosts. It knows nothing about farms or claims.

- **Interest:** `InterestGrid` (2D grid, enter/exit radius hysteresis, bounded local queries, per-observer deltas).
- **Commands:** `CommandRouter` + `IdempotencyCache` (validation, authenticated-player check, duplicate success replay,
  TTL 10 min / 256 entries per player and a 1024-bucket global LRU cap, feature-module fallback). `CommandRouter` itself
  is re-entrant; the reference runtime serializes commands in arrival order so lookup/apply/cache-set is one step.
- **Persistence:** `SnapshotStore`, `JsonFileStore` (atomic temp+fsync+rename, serialized saves, validation; the temp
  file is removed after any write/sync/close/rename failure), `InstanceLock` (one writer, stale reclaim; only `ENOENT`
  is treated as a missing lock, other read errors propagate), `withInstanceLock`.
- **World:** `WorldClock`, `seededRandom`, `WorldFeatureModule`/`FeatureRegistry`. `onTick` is synchronous so all
  modules finish before the host's movement/interest snapshot; `FeatureRegistry.tick` runs them in registration order.
- **Travel/value:** `TransferLedger` (portal nonces, export ids and kind-27000 auth proof ids), `issuePortalTicket`,
  `consumePortalTicket`, `SoftStateImporter` with `new-character` / `visitor-snapshot` / `merge` and one-time export ids.
- **Host:** `createHostManifest`, `buildHostOfferDraft`, `buildHostHealth`, `loadOrCreateServerKeypair`; see the
  reference host in [`services/world-rooms`](../../services/world-rooms) for `createWorldHost`.
- **Host adapter seam:** `WorldHostAdapter` and `HostedWorldRuntime` describe everything the generic
  transport needs from a genre: config resolution, signed manifest, runtime creation, shard lifecycle and command
  handling. A host creates a `WorldHostAdapter` from its genre package; the transport never imports farm types.
  The farm adapter and the minimal gallery genre are the two consumers.

See [HOSTING.md](../../docs/game-framework/HOSTING.md), [PROTOCOL.md](../../docs/game-framework/PROTOCOL.md) and
[EXTENDING.md](../../docs/game-framework/EXTENDING.md).

```sh
pnpm --filter @creaton/game-world-sdk check
pnpm --filter @creaton/game-world-sdk test
```

The 19 SDK tests cover interest, router/idempotency (including TTL, per-player and global bucket bounds), command
envelopes, persistence (including temp-file cleanup after a failed rename), lock behavior (including I/O errors that
must not look like an empty lock), clock, transfer ledgers, portal tickets and soft import. Synchronous feature-tick
ordering is tested directly. The reference
deterministic simulator composes this SDK with the genre runtime (see
[`services/world-rooms/README.md`](../../services/world-rooms/README.md#deterministic-simulation-dst)).

Main entry point: [`src/index.ts`](src/index.ts).
