# @creaton/world-rooms

Generic reference **host service** for the Creaton game framework: Colyseus rooms and the HTTP surface around the
protocol kernel. Genre packages plug in through the `WorldHostAdapter`/`HostedWorldRuntime` seam; the repository ships
the farm ([`@creaton/game-mmorpg`](../../packages/game-mmorpg/README.md)) and tag-wall
([`@creaton/game-gallery`](../../packages/game-gallery/README.md)) adapters. The host owns only the generic concerns:

- `src/server.ts` — `createWorldHost(adapter, config, options)`: HTTP routes (manifest/offer/directory, health,
  joins/portals, exports/imports, admin moderation, private social), Colyseus room wiring, request auth and CORS.
- `src/room.ts` — the Colyseus transport adapter around a `HostedWorldRuntime`.
- `src/social.ts`, `src/moderation.ts`, `src/relay.ts` — host-local private social graph/reports, bans/mutes, and
  relay offer publish/query (generic reference-host services).
- `src/cli.ts` — argument parsing/startup; loads a genre adapter from `--adapter <specifier>` (or
  `WORLD_HOST_ADAPTER`, or an `adapter` field in the raw config) and starts the host. Package specifiers and local
  file paths both work.
- `sim/` — deterministic simulation harness and CLI over the real runtime with an in-memory,
  fault-injecting store (see [Deterministic simulation](#deterministic-simulation-dst)).
- `examples/` — farm config examples, including the two-world demo and the federation pair.

The farm/Plaza gameplay — garden claims and crops, the shared day calendar, tilled daily crops, daily stamina, seed
shop, shipping and camp cooking, NPCs, dialogue and quests, trades, coins, tools, seasons, pests, world environment and the demo
worlds — lives in
[`packages/game-mmorpg`](../../packages/game-mmorpg/README.md). Its host-side documentation (features, config,
test matrix, browser evidence) moved with it. The gallery's config, storage and wire shapes are documented in
[`packages/game-gallery/README.md`](../../packages/game-gallery/README.md). The host transport itself contains no
genre rules.

## Run

```sh
. ./bin/activate-hermit
cd services/world-rooms
pnpm exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --port 4200
```

Convenience scripts: `pnpm --filter @creaton/world-rooms dev:farm` starts the same farm demo, and
`pnpm --filter @creaton/world-rooms dev:gallery` starts the gallery genre on port 4210. For local and
federation example configs see
[`examples/`](examples). The One client is `http://localhost:3100/lab/world`; the operator moderation lab is at
`http://localhost:3100/lab/moderation` (needs `adminToken` in the host config).

The gallery proof runs on its own host because one host process loads one adapter:

```sh
cd services/world-rooms
pnpm exec tsx src/cli.ts --adapter @creaton/game-gallery/host-adapter --port 4210
# then open:
# http://localhost:3100/lab/gallery?host=http%3A%2F%2F127.0.0.1%3A4210
```

For the farm adapter, defaults are Plaza + Garden, data under `.data/world-host`. The generic CLI itself has no world
defaults; the loaded adapter supplies them.

The host is a **local reference, not production**. See
[HOSTING.md](../../docs/game-framework/HOSTING.md) and
[THREAT_MODEL.md](../../docs/game-framework/THREAT_MODEL.md) before exposing it.

## Tests

```sh
pnpm --filter @creaton/game-mmorpg check   # genre layer
pnpm --filter @creaton/game-mmorpg test    # 112 tests
pnpm --filter @creaton/game-world-sdk check && pnpm --filter @creaton/game-world-sdk test   # 19 SDK tests
pnpm --filter @creaton/game-client check && pnpm --filter @creaton/game-client test          # 23 browser-SDK tests
pnpm --filter @creaton/game-gallery check && pnpm --filter @creaton/game-gallery test       # 30 tag-wall tests
pnpm --filter @creaton/world-rooms check   # host transports
pnpm --filter @creaton/world-rooms test    # 524 tests (515 host integration + 9 deterministic simulation)
pnpm --filter @creaton/world-rooms sim -- --seed 12 --out /tmp/world-sim.json
pnpm --filter @creaton/world-rooms sim -- --replay /tmp/world-sim.json
```

The previous 586-test `world-rooms` suite was split without losing coverage: the original 90 pure package tests moved
to `packages/game-mmorpg/test`, while the 496 integration tests that need the host, example config, moderation or
social code stay here. The shared-calendar slice adds 12 package tests, the tool-upgrade slice 3 more and the
camp-cooking slice 7 more, the HM-inspired art/crop-roster slice a few more, the deterministic-simulation slice 9,
the friendship-hearts slice 9 more, the farm-animal slice 2 more, the host-adapter seam 5 more and the gallery
conformance test 1 more, so the current total is **636** (112 + 524; the 19 world-SDK, 23 browser-SDK and 30
gallery tests are separate). The animal tests cover supported avatar names/error text, demo/example value parity, Biscuit's
talkable action lines and +2 friendship gain, the three silent loop NPCs (`npc_no_dialogue`, no points), route starts/speeds
and Biscuit's clear side-yard loop (guarded against plot-focus capture); the GLBs and live browser checks live in the
root animal pass docs.

## Deterministic simulation (DST)

`sim/` drives the **real `WorldRuntime`** with real signed join proofs, real idempotency and real feature modules; it
does not mock the game. `WorldRuntime.createWithStore` accepts an in-memory `RuntimeStore`, an optional lock, an injected
`now` clock and a deterministic `newId`; `WorldRuntime.advance(dtMs)` ticks once and waits for any auto-save that tick
started, and `settle()` does the waiting alone.

```sh
# seeded run with summary output and a full event-log/final-state file
pnpm --filter @creaton/world-rooms sim -- --seed 12 --days 20 --players 4 --out /tmp/world-sim.json
# replay exactly that log and compare event order and final state hash
pnpm --filter @creaton/world-rooms sim -- --replay /tmp/world-sim.json
# all network/restart/save faults at once
pnpm --filter @creaton/world-rooms sim -- --seed 12 --drop-rate 0.08 --duplicate-rate 0.12 \
  --delay-rate 0.1 --delay-max-ticks 3 --restart-every 240 --fail-save-at 5,7
```

`--drop-rate`, `--duplicate-rate`, `--delay-rate`/`--delay-max-ticks`, `--restart-every` (graceful, or crash with
`--crash`) and `--fail-save-at` inject network loss, duplicate redelivery, reordering, process restarts and rejected
writes. `--fail-save-at` counts every 1-based `store.save()` attempt, including the join auth-ledger flushes and the
final flush; the first four joins each flush their auth proof, so fail later attempts (for example `5,7`) to exercise
auto-save retry. Failing attempt 1 is a useful fail-closed test: the join is refused with `auth_ledger_unavailable`.
The CLI exits 1 on any invariant failure or replay mismatch. `--json` prints or writes the whole result.

The fixed demonstration world (`sim/world.ts`) is a Garden with a 2 s day, 5-day seasons, eight radial plots in range
of spawn, four tool definitions with an equip/copper-upgrade chain, a 40-point daily energy pool, seven crops, three
cooking recipes, 50 starting coins, two stationary shopkeepers, a patrolling Guide, Bram's turnip errand and shipping.
`sim/policy.ts` is a seeded, state-aware client: it buys seeds from Pip, claims/tills/plants/waters/harvests through
both `interact` and direct plot commands, follows Bram's dialogue tree (offer → accept → hand-in) while respecting the
250 ms talk cooldown, barters, cooks/eats, ships, rests, equips/upgrades tools, chats, emotes and walks away/back. The
standard 20-day run exercises all four seasons, all eight plots, six of the seven crop types, three completed errands,
cooking, eating, shipping, barter and the copper-hoe upgrade.

`sim/invariants.ts` checks semantic invariants after every event and tick: `validateWorldSave` plus world/ruleset
identity, clock/tick consistency, the persisted-vs-runtime ledger, calendar day index (never ahead of the injected
clock, lag at most one tick), non-negative player balances/energy bounds, configured tool ownership and equip rules,
policy trade stock per player, claims, plot bounds and non-overlap, calendar crop/tilled ownership, crop/tilling only
on configured plots, quest shape, tool uses and NPC utility bounds. These are deliberately **not** asserted: total coin
or item conservation (shipping, rewards, cooking and seeds legitimately create/destroy items and coins), claim ownership
by a connected player or claim limits under `transfer-claim` (targets are arbitrary pubkeys by design).

`test/sim.test.ts` (9 tests) proves: two seeded runs produce identical event logs, counters and state hashes; the
standard run reaches every season/crop/quest/cooking/shipping/tool path; drop/duplicate/delay faults never corrupt state
and all same-epoch duplicates hit the cache; graceful and crash restarts replay exactly; injected auto-save failures are
retried without changing state or player-visible decisions; a failed auth-ledger flush refuses the join; a corrupt or
wrong-tick-rate snapshot is rejected while the previous durable snapshot opens and consumed proofs stay spent; a
scripted graceful restart plus rejoin yields the exact same state as leave/rejoin on the live runtime; and two
concurrent deliveries of one command execute once (the retry returns the cached result).

Scope and limits: one world/shard, no portals, social, moderation or federation; the policy is a deterministic test
client rather than a bot; the idempotency cache, dialogue nodes, rest cooldowns and NPC poses are intentionally
process-local, so a duplicate delivered after a restart re-executes (the harness only asserts cache hits within the
same epoch), and crash restarts lose progress since the last auto-save (about 1 s simulated) while graceful restarts
flush first. Production still injects `Date.now()` for wall-clock calendar/environment/quest semantics and steps the
room by exactly `1 / tickRateHz`; DST injects a clock advanced in lockstep with each tick. Corruption is tested on
open, not injected mid-run.

## Boundary (current v1)

`server.ts`, `room.ts` and `cli.ts` import no genre package and contain no farm vocabulary; the transport knows only
`WorldHostAdapter` and `HostedWorldRuntime` from [`@creaton/game-world-sdk`](../../packages/game-world-sdk/README.md).
The farm and gallery adapters are loaded by the CLI and used by the reference tests as workspace dev dependencies.
`GET /worlds` common fields (URL, capacity, manifest and hashes) are host-owned; genre extras come from
`adapter.worldInfo(runtime)`.

The Vite client is similarly split: [`@creaton/game-client`](../../packages/game-client/README.md) owns discovery,
auth, connection, command and portal flow; rendering, interest interpretation and HUD state live in `gameweb`.
One host process loads one adapter today; a future multi-genre host would compose multiple adapters at the service
layer, not add genre flags to the transport. The protocol kernel, claims and shared `game-play` rules remain
genre-neutral. Hard assets, identity binding, public hosting and Trustgraph/WAVS remain separate framework slices —
see [FRAMEWORK_V1.md](../../docs/game-framework/FRAMEWORK_V1.md).
