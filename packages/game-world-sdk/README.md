# @creaton/game-world-sdk

Generic world SDK used by the reference host and available to other hosts. It knows nothing about farms or claims.

- **Interest:** `InterestGrid` (2D grid, enter/exit radius hysteresis, bounded local queries, per-observer deltas).
- **Commands:** `CommandRouter` + `IdempotencyCache` (validation, authenticated-player check, duplicate success replay,
  TTL/bounded per-player cache, feature-module fallback).
- **Persistence:** `SnapshotStore`, `JsonFileStore` (atomic temp+fsync+rename, serialized saves, validation),
  `InstanceLock` (one writer, stale reclaim), `withInstanceLock`.
- **World:** `WorldClock`, `seededRandom`, `WorldFeatureModule`/`FeatureRegistry`.
- **Travel/value:** `TransferLedger` (portal nonces, export ids and kind-27000 auth proof ids), `issuePortalTicket`,
  `consumePortalTicket`, `SoftStateImporter` with `new-character` / `visitor-snapshot` / `merge` and one-time export ids.
- **Host:** `createHostManifest`, `buildHostOfferDraft`, `buildHostHealth`, `loadOrCreateServerKeypair`; see the
  reference host in [`services/world-rooms`](../../services/world-rooms) for `createWorldHost`.

See [HOSTING.md](../../docs/game-framework/HOSTING.md), [PROTOCOL.md](../../docs/game-framework/PROTOCOL.md) and
[EXTENDING.md](../../docs/game-framework/EXTENDING.md).

```sh
pnpm --filter @creaton/game-world-sdk check
pnpm --filter @creaton/game-world-sdk test
```

Main entry point: [`src/index.ts`](src/index.ts).
