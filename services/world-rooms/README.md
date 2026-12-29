# @creaton/world-rooms

Reference **host service** for the Creaton game framework: Colyseus rooms and the HTTP surface around the protocol
kernel. It composes the persistent-world genre layer in [`@creaton/game-mmorpg`](../../packages/game-mmorpg/README.md)
for the default demo, but owns only the generic hosting concerns:

- `src/server.ts` — `createWorldHost`: HTTP routes (manifest/offer/directory, health, joins/portals, exports/imports,
  admin moderation, private social), Colyseus room wiring, request auth and CORS.
- `src/room.ts` — the Colyseus transport adapter around a world runtime.
- `src/social.ts`, `src/moderation.ts`, `src/relay.ts` — host-local private social graph/reports, bans/mutes, and
  relay offer publish/query (generic reference-host services).
- `src/cli.ts` — argument parsing/startup; default worlds come from `@creaton/game-mmorpg` and can be overridden with
  `--config`.
- `examples/` — host config examples, including the two-world demo and the federation pair.

The farm/Plaza gameplay — garden claims and crops, the shared day calendar, tilled daily crops, daily stamina, seed
shop, shipping and camp cooking, NPCs, dialogue and quests, trades, coins, tools, seasons, pests, world environment and the demo
worlds — lives in
[`packages/game-mmorpg`](../../packages/game-mmorpg/README.md). Its host-side documentation (features, config,
test matrix, browser evidence) moved with it.

## Run

```sh
. ./bin/activate-hermit
cd services/world-rooms
pnpm exec tsx src/cli.ts --port 4200
```

Default: Plaza + Garden on port 4200, data under `.data/world-host`. For local and federation example configs see
[`examples/`](examples). The One client is `http://localhost:3100/lab/world`; the operator moderation lab is at
`http://localhost:3100/lab/moderation` (needs `adminToken` in the host config).

The host is a **local reference, not production**. See
[HOSTING.md](../../docs/game-framework/HOSTING.md) and
[THREAT_MODEL.md](../../docs/game-framework/THREAT_MODEL.md) before exposing it.

## Tests

```sh
pnpm --filter @creaton/game-mmorpg check   # genre layer
pnpm --filter @creaton/game-mmorpg test    # 112 tests
pnpm --filter @creaton/world-rooms check   # host transports
pnpm --filter @creaton/world-rooms test    # 498 tests (host integration, real Colyseus/HTTP/social/federation)
```

The previous 586-test `world-rooms` suite was split without losing coverage: the original 90 pure package tests moved
to `packages/game-mmorpg/test`, while the 496 integration tests that need the host, example config, moderation or
social code stay here. The shared-calendar slice adds 12 package tests, the tool-upgrade slice 3 more and the
camp-cooking slice 7 more, so the current total is **610** (112 + 498).

## Boundary (what is deliberately not generic yet)

`server.ts` still imports `@creaton/game-mmorpg`'s `WorldRuntime`/config directly because the reference host is
composing the first genre package. The genre-owned parts of `GET /worlds` are already delegated to
`worldGenreFields(runtime.world)` so the host does not hard-code garden/NPC fields. Extracting a
runtime/host-adapter seam so a `game-fps` or `game-racing` package can plug into the same HTTP/room plumbing is the
next structural step; those packages are not pre-built. The protocol kernel, world SDK, claims and shared
`game-play` rules remain genre-neutral and unchanged by this extraction.
