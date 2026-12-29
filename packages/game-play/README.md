# @creaton/game-play

Pure, framework-free gameplay rules shared by the Creaton world host and the One Game client. Collision,
character control, animation state, proximity interaction, navigation and the turnip farm lifecycle live
here once so the authoritative host and the One Game lab cannot drift apart.

> **Status: shared and integrated.** `services/world-rooms` imports the collision rules, `PLAYER_RADIUS`, `CharacterController` and the
> `JUMP_SPEED`/`GRAVITY` constants for host-authoritative per-world movement, jump and input-intent (`walk`) simulation;
> `gameweb` imports the package for `/lab/play` and the `/lab/world` prediction, collision, avatar and animation state. Remote
> `Use` replay is derived from host Garden events; there is no generic action protocol yet.

The package is TypeScript source with no runtime dependencies. It imports no React, DOM, One or Node
runtime modules, has no side effects at module load and does not depend on rendering, input devices or a
clock of its own (time and collision data are injected). The only Node usage is in the package-local
smoke tests, which use `node:test`.

```sh
pnpm --filter @creaton/game-play check
pnpm --filter @creaton/game-play test
```

The detailed behavior suite (55 tests) stays in the client for now and runs with:

```sh
cd gameweb && one test
```

Main entry point: [`src/index.ts`](src/index.ts).

## Modules

| Module | Responsibility |
| --- | --- |
| [`collision.ts`](src/collision.ts) | Circle-vs-box/circle overlap, free-position checks and substepped `moveWithCollisions` with axis sliding and bounds clamping |
| [`character.ts`](src/character.ts) | Walk/run/jump controller with acceleration, gravity, ground-height seam and `PLAYER_RADIUS` (0.38) default collision radius |
| [`animation-state.ts`](src/animation-state.ts) | Idle/Walk/Run/Jump/Use state machine, crossfade metadata and playback rates |
| [`interaction.ts`](src/interaction.ts) | Nearest-in-range interaction lookup and `InteractionManager` focus tracking |
| [`navigation.ts`](src/navigation.ts) | Deterministic A* over an 8-connected grid (`NavigationGrid`) and waypoint following (`PathFollower`) |
| [`farm.ts`](src/farm.ts) | Deterministic till/plant/water/grow/harvest farm model and inventory |
| [`scene-assets.ts`](src/scene-assets.ts) | Shared decorative scene-asset catalogue: host-validated asset ids and the client GLB paths under `/world-assets/` |

## Use from the host and the One Game client

Both consumers import from the package root; subpath exports are not defined. The One Game client already
depends on the package via `"@creaton/game-play": "file:../packages/game-play"` in `gameweb/package.json`:

```ts
import {
  CharacterController,
  PLAYER_RADIUS,
  moveWithCollisions,
  type CollisionWorld,
} from "@creaton/game-play";
```

The world host uses the same import specifier via `"@creaton/game-play": "workspace:*"`. It keeps ownership of
persistence, networking and authority: this package only contains the deterministic rules. The host advertises the
per-world collision layout, `boundsHalfExtent` and `playerRadius` in `GET /worlds`, and `/lab/world` predicts with the
same layout before sending `walk` input intents that the host simulates with the shared `CharacterController`.

## Commands

```sh
pnpm --filter @creaton/game-play check   # tsc --noEmit
pnpm --filter @creaton/game-play test    # node:test smoke tests via tsx
```

`PLAYER_RADIUS` is exported so consumers and tests can use the same collision radius instead of repeating
`0.38`. Passing an explicit `CharacterOptions.radius` still overrides it.
