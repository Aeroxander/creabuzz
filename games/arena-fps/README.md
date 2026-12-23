# Arena — reference authoritative FPS

`@creaton/arena-fps` is the first vertical-slice game for Creaton Play: a small 4v4 browser arena
shooter that proves the Colyseus 0.18 authoritative netcode path. It is not a large game; it is
the package a creator can build from.

## What is here

- `game.json` — manifest v1 (`client/index.html`, server room `arena`, 30 Hz, max 8 players).
- `src/shared` — constants, flat input/state schemas, deterministic movement/collision, hitscan
  geometry. Both the server and the predicting client import these same files.
- `src/server` — `ArenaRoom`: fixed 30 Hz simulation, server-owned movement/health/ammo/respawn/
  score/round clock, hitscan bullets with cooldown and reload, and Colyseus `Rewind` lag
  compensation via `allowRewindState()` + `rewind.lastSeenBy()`.
- `src/client` — vanilla TypeScript + Three.js + `@colyseus/sdk`: pointer-lock FPS, `Predict`
  reconciler for own movement, interpolated remote players, tracers, hit markers, kill feed, HUD.
- `src/server/index.ts` — exports the `room` class (`ArenaRoom`, also the default export). The host
  wraps it for join-ticket auth and sets `client.auth = { name, ... }`; standalone runs fall back
  to `joinById`'s `{ name }` option.

## Build and test

```bash
pnpm --filter @creaton/arena-fps check   # tsc (client, shared, tests) + tsc (server/shared, NodeNext)
pnpm --filter @creaton/arena-fps test    # 7 @colyseus/testing integration tests
pnpm --filter @creaton/arena-fps build   # Vite client, esbuild server bundle, package zip
```

`build` produces:

- `dist/package/game.json`
- `dist/package/client/**`
- `dist/package/server/index.js`
- `dist/arena-fps.zip` (root is that package)

The server bundle leaves `@colyseus/core` and `@colyseus/schema` external on purpose: the host's
Colyseus core singleton must be the same one the room extends.

## Run a local match

```bash
pnpm --filter @creaton/arena-fps build
pnpm --filter @creaton/arena-fps dev:host
```

`dev:host` starts the built server on `127.0.0.1:3110`, serves the built client at
`http://127.0.0.1:4175/g/dev/client/`, opens an `arena` room and prints a complete URL with the
three query parameters the app passes:

`creatonMatchEndpoint`, `creatonMatchRoom`, `creatonMatchTicket`.

Open the printed link in a desktop browser and click **Enter** (pointer lock). Open the same link
with `creatonMatchTicket=dev-<another name>` for a second player. The dev host is a local harness
(no ticket signature check); the real host runtime replaces its `onAuth` wrapper.

The client can be pointed at any host by loading its `client/index.html` with those three query
parameters. It calls `new ColyseusSDK(endpoint)`, sets `sdk.http.authToken = ticket`, then
`joinById(roomId)`.

## What the tests cover (and what only a browser can)

`@colyseus/testing` exercises the real room and input path:

1. `room` export is the Colyseus Room class.
2. two clients join with names on opposite teams.
3. fixed-speed movement from real inputs, matched to `MOVE_SPEED * dt`.
4. sanitized impossible movement input and arena bounds.
5. a shot that only hits because `Rewind` goes back to the shooter's 100 ms-old view; kill, score,
   ammo and kill/shot broadcasts.
6. fire cooldown: two back-to-back fire inputs spend one bullet; one after 200 ms spends another.
7. dropped client keeps its entity through the 30 s reconnect grace and rejoins with the same
   session; leaving removes it.

A browser smoke run in headless Chromium verified client boot, pointer-lock request (headless
Chromium refuses pointer lock, so controls were enabled through the opt-in `creatonDebug=1`
handle), WASD movement, predicted camera catching up to the server, a shot spending ammo, a second
browser page appearing as a remote body, and the roster. Real pointer lock still needs a headed
desktop browser check.
