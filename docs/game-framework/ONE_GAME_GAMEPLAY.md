# One Game gameplay layer — cozy slice

**Date:** 2026-12-29 · **Branch:** `gameframework` · **App:** `gameweb`
**Engine under test:** One `3.27.1` (`one/game`, web target) · **Lab:** `/lab/play`
**Asset pipeline:** [`scripts/world-assets/spike/`](../../scripts/world-assets/spike/README.md) (Baku 0.7.5 previews) + the Node-generated `sprout.glb`

This is the next step after [ONE_GAME_CAPABILITY.md](ONE_GAME_CAPABILITY.md). The engine spike proved rendering, skinned
animation, picking, audio and a hand-written controller in one file. This layer extracts the gameplay rules into pure,
framework-free TypeScript modules and wires them into a small, playable cozy loop on One Game.

**Renderer decision:** One Game is the single primary client. Godot is only a decision-trigger fallback, not a parallel
client maintained alongside One. See the decision update in [ONE_GAME_CAPABILITY.md](ONE_GAME_CAPABILITY.md).

## What shipped

| Piece | Where | What it does |
| --- | --- | --- |
| Collision | [`gameweb/src/gameplay/collision.ts`](../../gameweb/src/gameplay/collision.ts) | XZ collision world of bounds + AABB boxes + circle obstacles; circle movement with substepping, per-axis resolution/wall sliding and bounds clamping |
| Character controller | [`character.ts`](../../gameweb/src/gameplay/character.ts) | World-space input → walk/sprint acceleration, deceleration, jump/gravity, grounding, yaw, collision events; `groundHeight` seam for future terrain |
| Animation state machine | [`animation-state.ts`](../../gameweb/src/gameplay/animation-state.ts) | `Idle` / `Walk` / `Run` / `Jump` / `Use` selection from speed/grounded, crossfade durations, playback rate and a lockable `Use` one-shot |
| Interaction | [`interaction.ts`](../../gameweb/src/gameplay/interaction.ts) | Nearest target within radius, deterministic ties, dynamic target lists and focused prompt |
| Navigation | [`navigation.ts`](../../gameweb/src/gameplay/navigation.ts) | Grid A* (8-direction, octile heuristic, no corner cutting, padded obstacles), nearest-walkable helper and a waypoint `PathFollower` |
| Farm loop | [`farm.ts`](../../gameweb/src/gameplay/farm.ts) | Local `untilled → tilled → seeded → watered → ready → tilled` loop, grow timer and turnip inventory |
| Lab | [`gameweb/routes/lab/play.tsx`](../../gameweb/routes/lab/play.tsx) → [`OneGamePlayLab.tsx`](../../gameweb/src/features/lab/OneGamePlayLab.tsx) | Playable Sprout Hollow scene: Baku tree/café/crops, skinned sprout avatar, four farm plots, café bell, an NPC walking A* legs, orbit/follow camera, HUD and read-only test hook |
| Avatar asset | [`sprout.glb`](../../gameweb/public/world-assets/spike/sprout.glb) + [`sprout.mjs`](../../scripts/world-assets/spike/sprout.mjs) | 896-triangle, two-joint skinned sprout with five real glTF clips (Idle 2.0 s, Walk 1.0 s, Run 0.7 s, Jump 0.5 s, Use 0.6 s); Khronos glTF-Validator clean |

All `src/gameplay` modules are pure TypeScript — no React, DOM, One or network imports and no dependencies. They are
deterministic and run in `one test`; the same rules can later run on the host for authoritative movement/navigation.

## The playable slice (`/lab/play`)

- **Controls:** WASD/arrows to move (camera-relative), **Shift** to run, **Space** to jump, **E** to interact, drag on the
  canvas to orbit the follow camera, wheel to zoom, and **Back to start** to reset the avatar.
- **Scene:** the Baku tree, café set, produce crate and four soil plots; the crate and café footprint plus the tree trunk
  are real collision obstacles. The low fence around the garden and the path are decorative only.
- **Avatar:** the new `sprout.glb` with genuine `Idle/Walk/Run/Jump/Use` clips; the state machine picks the state and the
  lab crossfades clips with `Animation.Blend` and adjusts playback speed. `Jump`/`Use` are one-shots on the avatar while
  `Use` is also locked in the state machine.
- **Farm loop:** walk to a plot, then press **E** to till, plant, water, wait for the turnip to grow (8 s in the lab), and
  harvest. Prompts come from the interaction manager; the inventory and plot states are shown in the HUD.
- **Café bell:** a proximity interaction near the café terrace that plays a spatial chime on the UI bus.
- **NPC:** a second sprout walks an A* route around the café, crate and tree. It has its own `PathFollower` and
  `AnimationStateMachine` (Idle/Walk/Run clips), looping through six garden waypoints.
- **Test hook:** `window.__oneGamePlayLab.snapshot()` is read-only state for automation (positions, animation state/clip/
  switches, grounded/collision events, focus, plot states, inventory, NPC leg, asset flags). It cannot control the game.

The farm state in this lab is **local** and is not persisted. The host-authoritative Garden claims/crops remain separate in
`/lab/world`; this lab is the reusable gameplay seam and game-feel prototype for the cozy client.

## Verified evidence

Automated unit tests (`one test`) cover the pure layer: **55 new tests** across collision, character, animation,
interaction, navigation and farm, bringing the gameweb total to **69**. `one check` reports 0 errors and `one build`
passes.

A Chromium + WebGPU Playwright run against the built lab verified the end-to-end flow:

| Check | Observed |
| --- | --- |
| Renderer/assets | WebGPU ready; tree, café, sprout, crops and NPC loaded; 4 plots; ~60 fps on the test machine |
| Idle | initial state `idle` / clip `Idle`, grounded |
| Walk | holding W reaches 3.2 m/s, state `walk`, clip `Walk`, returns to `idle` after release |
| Run | Shift+W reaches 5.2 m/s, state `run`, clip `Run` |
| Jump | Space leaves the ground (`y > 0.24`), state `jump` / clip `Jump`, lands grounded and returns to idle |
| Collision | walking into the produce crate stops at the box edge (`z ≈ 5.48`), `collided` event true while pushing |
| Interaction | approaching a plot focuses `plot:plot-south-east`; E tills, plants, waters and harvests; the `Use` clip plays and turnips reach 1 |
| Growth | the watered plot becomes `ready` after the grow window, then harvest returns it to `tilled` |
| NPC | the second sprout walks its first A* leg with the `Walk` clip (`pathLength` 11) |
| Audio | spatial chime queued for each interaction (4 plays observed) |
| HUD | state, position, grounded, inventory, plots and NPC readouts update; no engine/page errors beyond a favicon 404 |

The Playwright run's screenshot is [images/one-game-play-lab.png](images/one-game-play-lab.png) (1400×1000; desktop
layout over the WebGPU canvas). The sprout preview render is
[`previews/sprout.png`](../../gameweb/public/world-assets/spike/previews/sprout.png) (Baku 0.7.5, imported GLB holding
Idle).

## What is still missing (deliberate limits)

- **No host integration yet.** `/lab/world` still uses the host's simple 2D bounds/step movement and box avatars; this
  gameplay layer is not connected to the Colyseus protocol, room interest, auth or Garden commands. Collision data is
  not yet shared with the server, and the host does not enforce these obstacles or jumps.
- **Flat ground only.** `groundHeight` is a seam and can raise/lower the landing plane, but there are no ramps, slopes,
  steps, stairs, heightfields, moving platforms or kinematic rigid bodies. The controller is 2D ground-plane movement
  with a vertical jump. Jolt still does not resolve in the One 3.27.1 web bundle (see the capability report).
- **Animation is a simple five-state machine.** No blend trees, layered/partial-body masks, additive clips, IK,
  root-motion extraction or animation events; clip/state tuning is hand-authored. `Use` and `Jump` are single clips.
- **Navigation is static and local.** The grid is built once from boxes; there is no dynamic rebuild, moving-obstacle
  replanning, off-mesh links, crowd separation or behaviour tree. The NPC is a demo walker, not a simulated villager.
- **Farm is a lab-local loop.** No persistence/save/load, seasons, crops beyond turnip, inventory UI, tools/energy,
  economy, host ownership or anti-cheat. It intentionally does not replace Garden's host-authoritative claims/crops.
- **No pointer/ray interaction, mouse click-to-move or gamepad remapping yet.** Interaction is nearest-in-range + E.
- **Asset coverage:** one stylized sprout avatar and the existing static Baku set; no humanoid villagers, animals,
  transition/tool animations, LODs, collision meshes or textured assets.

## Next steps

1. **Shared rules with the host.** Move `src/gameplay` into a framework/engine-agnostic package or shared module, add
   world collision/nav data to the host config/advertised world data, validate move/jump/use intents on the host, and
   integrate the animated avatar + interaction prompts into `/lab/world` with prediction/reconciliation.
2. **Controller depth.** Ramps/steps/height, slopes and moving obstacles; retest `one/game/physics` after One upgrades;
   add falling/step-up logic and server/client reconciliation tests.
3. **Animation depth.** More clips per action, state-machine events, blend trees/layers for upper-body tool use,
   root-motion handling and a tool/harvest action set; continue the Baku/glTF pipeline for humanoid villagers.
4. **Navigation depth.** Rebuildable grid or navmesh, jump links, moving-obstacle updates, agent avoidance and simple
   NPC schedules/needs.
5. **Game loop.** Save/load the local farm, then make plots/crops server-authoritative (reusing the Garden claim/crop
   module where appropriate), add inventory/tool UI, seeds/season/energy and a vertical slice.

## Reproduce

```sh
cd gameweb
. ../bin/activate-hermit
~/.local/bin/one check
~/.local/bin/one test          # 69 tests, including the 55 gameplay tests
~/.local/bin/one build
~/.local/bin/one serve --port 3100
# open http://127.0.0.1:3100/lab/play in a WebGPU browser
```

The browser run used the Playwright Chromium already present for the repo (`--enable-unsafe-webgpu
--ignore-gpu-blocklist --enable-gpu`). The read-only snapshot hook is `window.__oneGamePlayLab.snapshot()`.

Regenerate the sprout asset and its preview:

```sh
node scripts/world-assets/spike/sprout.mjs          # rebuild + structural validation
node scripts/world-assets/spike/sprout.mjs --check  # validate existing sprout.glb
bash scripts/world-assets/spike/run.sh              # full asset rebuild incl. sprout preview
```
