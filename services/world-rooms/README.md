# @creaton/world-rooms

Reference world host for the Creaton game framework: a Colyseus service using `@creaton/game-framework` and
`@creaton/game-world-sdk`.

Two small worlds share the same protocol/client to prove genericity:

- **Plaza** — presence, interest-filtered players, movement, chat and emotes. **No claims module.**
- **Garden** — the same protocol plus an optional claims/garden module: fixed plots, claims, owner-only plant/water/
  harvest, growth timestamps and inventory counts.

One live shard per world in v0, atomic JSON snapshots, a single-writer lock, persisted portal-nonce/export-id ledgers,
signed manifests and offers, plus HTTP portal/export/import routes.

## Run

```sh
. ./bin/activate-hermit
cd services/world-rooms
pnpm exec tsx src/cli.ts --port 4200
```

Default: Plaza + Garden on port 4200, data under `.data/world-host`. For local and federation example configs see
[`examples/`](examples). The One client is `http://localhost:3100/lab/world`.

The host is a **local reference, not production**: v0 trusts the supplied `playerPubkey` on join and has no public
authentication. Read [HOSTING.md](../../docs/game-framework/HOSTING.md) and
[THREAT_MODEL.md](../../docs/game-framework/THREAT_MODEL.md) before exposing it.

## Test

```sh
pnpm --filter @creaton/world-rooms check
pnpm --filter @creaton/world-rooms test
```

Tests: Garden permissions/timing, Plaza interest/movement/idempotency, Garden restart persistence and single-writer
lock, soft-import modes/replay/overwrite refusal, in-process host + Colyseus SDK integration, and a two-process
federation test (portal consent, ruleset mismatch, export/import, offers).
