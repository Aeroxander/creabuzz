# Orb Collect — Babylon.js multiplayer starter

A small, complete **authoritative multiplayer game** for Creaton Play, built with **Babylon.js**. It is the
"start here" counterpart to the Arena FPS reference: easy to read, easy to reskin, and it runs through the same
package → upload → match host → ticket path as every other Play game.

**The game:** up to 8 players appear as glowing avatars in a dark arena, walk with WASD/arrows, and collect floating
orbs. The server owns movement, clamp, pickups and the leaderboard. The client sends a direction and renders the state
it receives (20 Hz state sync, no prediction).

## Run it locally

```bash
. ./bin/activate-hermit
pnpm install
pnpm -C starters/babylon-multiplayer build
pnpm -C starters/babylon-multiplayer dev:host
```

Open the printed link. To add players, open the same link in another tab with `dev-Orb` changed to
`dev-Second` (the local dev host uses the part after `dev-` as the name; a real host verifies the signed ticket).

Or use the real stack described in [docs/play-games.md](../../docs/play-games.md): upload
`dist/babylon-starter.zip` in **Make a game**, open the game and choose **Play with a friend**.

## Build, test, upload

```bash
pnpm -C starters/babylon-multiplayer check   # client + server TypeScript
pnpm -C starters/babylon-multiplayer test    # @colyseus/testing room tests (join, move, pickups, leave)
pnpm -C starters/babylon-multiplayer build   # Vite client, esbuild server, dist/babylon-starter.zip
```

`dist/babylon-starter.zip` contains `game.json`, `client/` and `server/`, the uploadable package. The server bundle
imports only `@colyseus/core` and `@colyseus/schema`, which the Play host provides; the client is self-contained.

## The pieces

| File | What it does | Change it to… |
| --- | --- | --- |
| `game.json` | package manifest; room `orbs`, 20 Hz, up to 8 players | rename the room/limits |
| `src/shared/constants.ts` | arena size, speed, orb count, colours | tune the game |
| `src/shared/schema.ts` | synced state: players map + orbs array | add fields (health, teams, items…) |
| `src/server/index.ts` | `OrbsRoom`: authoritative movement, clamping, pickup/score, leave | replace the rules |
| `src/client/main.ts` | Babylon scene, camera, input, meshes, HUD | replace the world and avatar look |
| `src/client/style.css` | HUD overlay | restyle |
| `test/orbs.test.ts` | room tests against the real Colyseus room | add your rules' tests |

The server receives one message: `move` with `{ x, z }` (a direction, length ≤ 1). The client sends it through the
SDK and renders `state.players` / `state.orbs`. Add your own messages with `this.onMessage("your-message", …)` on the
room and `match.send("your-message", data)` in the client.

> New to the network code? This starter is the simple state-sync path. For client prediction, reconciliation,
> lag-compensated hits and reconnection, read `games/arena-fps` — it is the same package and SDK contract with an
> advanced netcode example.

## The SDK in two lines

The client gets its match from the Play frame:

```ts
import { connectMatch } from "@creaton/play-sdk";

const match = await connectMatch();          // reads creatonMatchEndpoint / Room / Ticket from the URL
match.onStateChange((state) => render(state)); // state is the Colyseus state your server defines
match.send("move", { x: 1, z: 0 });
```

`connectMatch()` sets the signed ticket on the Colyseus connection and returns `{ room, sessionId, state,
onStateChange, onMessage, send, leave }`. No bundler? Load the prebuilt script from the app:

```html
<script src="https://<your-play-app>/assets/creaton-play-sdk.v1.js"></script>
<script>
  const match = await CreatonPlay.connectMatch();
</script>
```

Full API and server contract: [docs/play-sdk.md](../../docs/play-sdk.md).

## Other engines

The package contract (`game.json` + static `client/` + `server/` exporting a Colyseus room) is engine-agnostic. To use
Babylon.js’s WebGPU engine, import `WebGPUEngine` from `@babylonjs/core/Engines/webgpuEngine` instead of `Engine`; the
rest of the scene and the Play SDK stay the same. PlayCanvas, Three.js, Phaser, Pixi and plain Canvas games can bundle
the SDK the same way — this starter is only the first template.
