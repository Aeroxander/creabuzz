# One Game capability spike — Harvest Moon-style client

**Date:** 2026-12-28 · **Branch:** `gameframework` · **App:** `gameweb`
**Engine under test:** One `3.27.1` (`one/game`, web target) · **Node:** `24.15.0` via Hermit · **Validation tool:** Baku `0.7.5` (Blender 5.3)
**Lab:** `/lab/engine` (`gameweb/routes/lab/engine.tsx` → `gameweb/src/features/lab/OneGameEngineLab.tsx`)

No commits, no dependency installs, no existing gameweb source/components, packages, services, Baku assets or other docs were changed.

## Decision update (2026-12-29)

**Renderer decision: One Game is the single primary client for the cozy game. Godot is a fallback decision, not a planned parallel client.** The protocol stays engine-agnostic — that is cheap and already true — but “keep Godot viable” below means the geometry/protocol is not locked to One, not that we maintain a second playable client. Two clients would mean two implementations of controller/camera, animation state, interaction, HUD/inventory/farm UI, asset tuning and QA for the same game. If a trigger in the recommendation section is hit, decide then whether to **pivot** the primary 3D client (to Godot, a web shell + Godot iframe, or native) rather than run both.

**Jolt recheck (2026-12-29; One 3.27.1 is the current release).** The One binary embeds `game/physics` (`index.js`, `backend.js`, `physics.wasm`) and its package exports map includes `./game/physics`, so the physics feature exists in the runtime. A minimal route with a static import still fails `one build` with `Could not resolve: "one/game/physics"` (and `one dev` failed earlier). That points to a **One web-bundler/resolution defect in the current release**, not a missing engine feature. Treat Jolt as unavailable in the web client until an One release resolves it; retest after upgrades and report it upstream. Do not choose Godot merely because of this bug.

**Follow-up (2026-12-29): the gameplay layer now exists and is shared with the host.** The controller, collision, animation state machine, interaction, navigation and farm loop live in `packages/game-play` (`@creaton/game-play`), wired into the playable `/lab/play` (Sprout Hollow) with a five-clip sprout avatar and an A* NPC. The world host imports the collision rules and `CharacterController`; it simulates `/lab/world`'s `walk` input intents (collision, acceleration, authoritative jump/gravity, `y` broadcast), range-checks Garden `interact` (E), and emits `player:action`/Garden events tagged with the acting player so clients replay remote `Use`; `/lab/world` predicts with the same rules, renders the sprout avatar and shows E prompts. See [ONE_GAME_GAMEPLAY.md](ONE_GAME_GAMEPLAY.md).

## Verdict

**One Game is sufficient for the presentation and game-feel core of the web client, but not sufficient as-is for the Harvest Moon-style game.**
Build the client on One Game only if the game logic sits in an app-level gameplay layer (character controller, collision rules, interaction, farming/inventory state, save/sync). The protocol stays engine-agnostic; Godot is only a decision-trigger fallback (see the decision update above).

What was proven in a real browser (Chromium + WebGPU, macOS Apple GPU):

- static Baku GLBs render alongside a **skinned, two-joint glTF avatar** with **two embedded glTF clips**; the engine clocks the clip, and movement triggers a **0.28 s crossfade** between them;
- a **custom character controller** (WASD, gravity/jump, circle-vs-AABB/circle blocking, axis sliding) works, including blocking at the crate, sliding along the café wall, and landing back on the ground;
- **pointer ray-picking** of GLB entities works through `Scene.Pickable` + `Scene.PointerTarget` (`hit.entity` / `target`), and `Scene.project` maps world points to screen coordinates;
- **audio** decodes a synthesized WAV through Web Audio (`decodeAudioData`) and starts both a spatial one-shot (E interaction) and a stereo one-shot (button); buses and a listener are wired.

What is missing or blocked:

- **No character controller** in One Game; `/lab/engine` implements one itself and the reusable version now lives in `packages/game-play/src/character.ts` (see the gameplay-layer follow-up).
- **Jolt physics is documented, typed and embedded in the One runtime, but `one/game/physics` did not resolve in this app's web bundle (One 3.27.1).** `one dev` fails to compile it; a production build with a dynamic import left the bare specifier for the browser and failed at runtime; a static import fails `one build`. Jolt was therefore **not exercised**. See [Built-in physics](#built-in-physics) and the decision update. This looks like a One bundler defect, not a missing Jolt backend.
- No built-in movement/physics gameplay, navigation/pathfinding, terrain, streaming music, animation state machine/blend trees, IK or networking. The framework protocol is engine-agnostic and stays outside One Game.
- **WebGPU only**: no WebGL or software fallback. The lab works on Chromium + Metal here; older browsers/devices are unsupported by design.

## Capability matrix

| Capability | Status | Evidence / limit |
| --- | --- | --- |
| ECS `World`, systems, fixed/update schedules, hierarchy | **Supported** | Lab uses `World.system` in `FixedUpdate` (controller, `.tsx:369-425`) and `Update` (camera, picking, interaction, animation). |
| WebGPU scene rendering, lights, shadows, sky, PBR | **Supported** | `.one/docs/game-rendering.md:6`; lab loaded and rendered with 60 fps, 179 draws, 59 culled/instance draws at 1280×800 `quality.medium`. |
| WebGL / software fallback | **Missing** | `.one/docs/game-rendering.md:6`: "no WebGL or software fallback". |
| Static GLB (Baku tree + café set) | **Supported** | Both loaded as entities via `Scene.glb` (`.tsx:589-613`); HUD reports `3/3 GLBs`. Reuses `/world-assets/spike`; asset lab not duplicated. |
| Skinned glTF + inverse bind matrices + `JOINTS_0`/`WEIGHTS_0` | **Supported** | `Scene.prefab` auto-attaches `Skin`; lab avatar is a hand-built 7,768-byte GLB with 2 joints, 3 primitives and 2 clips (`.tsx:278`, `.tsx:567-583`). |
| glTF animation clips: translation / rotation / scale | **Supported** | `Animation.clip({ glb, animation })` selects a clip by name/index. Idle/Wobble ran in the lab. Runtime `readGlbClip` skips `path: 'weights'` channels. |
| Clip clocking, loop, speed, weight, playing/seek, crossfade | **Supported** | `Animation.Player` + `Animation.Blend`. Verified clock 0.70 s → 1.40 s; Idle↔Wobble crossfades (2 switches on one walk); `w.has(player, Animation.Blend)` gate. |
| Blend trees, layered/partial-body animation, events, IK, root-motion extraction | **Missing** | Type surface only exposes `Player`, `Blend`, `Skin`, `clip`, `skeleton`. The lab's Idle/Wobble choice is a hand-written state machine. |
| Programmatic keyframe/skeleton API | **Supported (typed)** | `Animation.clip(tracks)` + `Animation.skeleton(data)` in `.one/types/.../animation/index.d.ts`; not separately exercised in the lab. |
| Built-in character controller (capsule move/slide/step/slope/grounding) | **Missing** | No such type in `game/**`; physics surface is only `plugin`, `RigidBody`, `Collider`, `Velocity`, `raycast`, `Collision` (`.one/types/.../physics/index.d.ts`). Lab builds a custom controller (`.tsx:177-199`, `.tsx:369-425`). |
| Custom app-level collision (2D AABB/circle) | **Supported with custom layer** | Verified: crate block x≈2.17 (expected 2.22), café-front slide z≈-0.05 with x continuing to 7.72. Flat ground only; no slopes, steps, step-up, vertical collision or crouch. |
| Built-in Jolt physics (rigid bodies, colliders, contacts) | **Blocked in this build** | Docs/type exist (`.one/docs/game-systems.md:127-154`, `.one/types/.../physics/index.d.ts`), but `one/game/physics` fails to resolve in `one dev` and a dynamic import failed at runtime after `one build`. Not exercised. |
| `Physics.raycast` | **Blocked / unverified** | Same import failure. `Scene.Pickable` picking and `Scene.project` were exercised instead. |
| Pointer picking / raycast from pointer | **Supported (partial)** | `Scene.Pickable` + `Scene.PointerTarget` → `Pointer.target` and `hit.entity`; café and crate picked. `pointermove` was only delivered during a pressed drag in Chromium, so hover picking needs polling or click/drag-based interaction. |
| `Scene.ray` / `Scene.project` | **Supported (typed); `project` exercised** | `Scene.project` used to aim test clicks (`.tsx:499-507`). `Scene.ray` not directly called; pointer events already carry a ray/hit. |
| Audio clips, one-shots, looping sources, buses, spatial listener | **Supported** | `Audio.clip`, `Audio.play`, `Audio.Source`, `Audio.Listener`, `Audio.Bus` (`.one/types/.../audio.d.ts`). Verified decode (0.6 s mono WAV → 48 kHz) and two `AudioBufferSourceNode.start()` calls. |
| Music streaming / playlists / gapless / streaming buffers | **Missing** | Clips are fully fetched/decoded into memory (Web Audio `decodeAudioData`); no stream API. Long music must be clipped or looped via `Source`. |
| Instancing (`Scene.Instances`) | **Supported (typed); not exercised** | `.one/types/.../scene/instances.d.ts`; docs describe CPU or GPU-buffer count and `place` matrix. FrameStats `instances: 59` is renderer output, not proof of a user `Instances` batch. |
| LOD | **Supported (typed); not exercised** | `Scene.mesh(..., { lods })`, up to 7 levels (`.one/types/.../scene/components.d.ts:359`; `.one/docs/game-rendering.md:244`). |
| glTF materials, textures, samplers, extensions | **Supported; base-colour textures exercised** | `.one/docs/game-rendering.md` (glTF 2.0, TEXCOORD_0/1, KHR clearcoat/transmission/ior/volume/specular/basisu). Baku assets are flat-shaded; the Quaternius nature pack in `/lab/world` now exercises textured GLB import (embedded 512px JPEG/PNG base-colour textures, MASK alpha, samplers, `COLOR_0` vertex colours) on desktop and mobile Chromium. KTX2/Basis, normal/ORM maps and the other KHR material extensions remain unexercised. |
| Performance tooling (quality tiers, dynamic resolution, culling, GPU particles/compute) | **Supported; guidance only, not benchmarked** | `Scene.quality.*`, `dynamicScale`, `FrameStats`, mesh LODs, instance culling, GPU compute, particles, indirect draws. Lab observed 60 fps at 1280×800 medium on this Mac; not a device budget. |
| Networking / authoritative world | **Outside One Game** | Colyseus world-rooms/protocol as in `/lab/world`; `/lab/engine` needs no host. The protocol layer stays engine-agnostic. |
| Built-in navigation/pathfinding, terrain, farming, inventories, persistence | **Missing** | Not in `one/game`; app-level or engine-alternative responsibility. |

## The lab

`/lab/engine` (route: `gameweb/routes/lab/engine.tsx`; typed route added to `gameweb/routes/routes.d.ts:13`) is a single `World` + `Scene.View` with:

- **World:** Baku `tree.glb` at `[-6.5, 0, -2.2]` and `cafe-set.glb` at `[5.2, 0, -2.8]`; ground, path, directional light + 1024 shadow, sky, ambient, tonemap; `quality.medium`; WebGPU required.
- **Avatar:** the skinned "Sprout" GLB (Idle + Wobble). The GLB is embedded as base64 in the lab file (`.tsx:278`) so no asset or dependency was added. It was generated for this spike, then imported into Blender through Baku to confirm a valid two-bone armature, skinned mesh and two actions (`Idle`, `Wobble`) before being used.
- **Controller:** a 0.38 m player circle, `PLAYER_SPEED 4.2`, gravity 16 m/s², jump 5.2 m/s; camera-relative WASD/arrows, Space jump, X-then-Z resolution for sliding. Obstacles: café footprint AABB `[1.76..8.98] × [-5.42..-0.43]`, crate AABB `[2.6..3.8] × [3.9..5.1]`, tree trunk circle radius 0.82, walkable bounds ±18. It is 2D and ignores obstacle height (a jump cannot clear the crate).
- **Camera:** custom follow-orbit (drag on empty space, wheel over the canvas). `Scene.orbitControls` was deliberately not used because its target is captured at plugin creation, so it cannot chase a moving player; `Scene.followCamera` exists (typed) but was not exercised.
- **Interaction:** clicking the café, tree or crate ray-picks the GLB entity and writes `ray-picked <label> at <n> m`; proximity + `E` triggers the nearest target (café terrace / produce crate / apple tree), plays a chime at that world position and triggers a short Wobble. Tree picking is hidden under the HUD in the default framing; orbit to expose it.
- **Audio:** a 0.6 s three-partial chime is synthesized as a 16-bit mono WAV at runtime (`.tsx:210-256`) and decoded through the real `Audio.clip(ArrayBuffer)` path. `Audio.Listener` sits on the camera; one-shots run on the `ui` bus; buses are set via `world.set(Audio.Bus, …)`.
- **HUD/test hooks:** `data-testid`s `engine-lab-{status,player,grounded,animation,pick,hover,audio,hint,physics,sound-button,error,action}`. A read-only `window.__oneGameEngineLab.snapshot()` exposes state for automation (`.tsx:655-702`), never controls. No world host or login is required.

Controls: WASD/arrows move · Space jump · drag orbit · wheel zoom · E interact · click café/tree/crate to ray-pick · "Play chime (ui bus)" button.

## Test results

Commands (from repo root, Hermit activated):

```bash
. ./bin/activate-hermit
cd gameweb
one check        # 0 errors, 0 warnings
one build        # Built web · dist
one test         # all router/account tests PASS
one dev --port 4321
# open http://127.0.0.1:4321/lab/engine
```

Browser smoke: headless Chromium via Playwright (`channel: 'chromium'`), 1280×800, launched with `--enable-unsafe-webgpu --ignore-gpu-blocklist --enable-gpu`. `navigator.gpu.requestAdapter()` returned `apple / metal-3`. The smoke waited for `rendererReady` and all three GLB loads, then drove the page with real keyboard/mouse input and read the test hook. Measured:

| Check | Result |
| --- | --- |
| Renderer and assets | `rendererReady: true`; all 3 GLBs loaded; 60 fps, 179 draws, 59 instances at 1280×800 medium; canvas 1280×800. |
| Animation clock (idle, 700 ms apart) | `animTime` 0.70 s → 1.40 s → ticking. |
| Walk (hold W 650 ms) | z 5.00 → 2.27; animation target `idle → wobble` during walk, `wobble → idle` after; 2 crossfades; blending flag observed. |
| Crate blocking (hold D 1.6 s) | x pinned at 2.17 (expected 2.22 = 3.2−0.6−0.38), `blocked: true`, z unchanged at 5.00. |
| Café wall sliding (hold W+D 2.6 s) | z pinned at −0.05 (café front at −0.43 + radius), x kept increasing to 7.72, `blocked: true`. Proves per-axis sliding, not a dead stop. |
| Jump/grounding | Space: max y 0.80, airborne (`grounded:false`) then landed `y=0`, `grounded:true`. |
| Proximity + E | After walking to the crate: hint "Press E — inspect the produce crate"; E → interactions 1, audioPlays 1, animation target Wobble, action "Inspected the produce crate…". |
| Pointer ray-pick | Clicked projected café point and crate point: "ray-picked café terrace at 13.5 m" (`target`/`hit.entity` 1048630) and "ray-picked produce crate at 11.0 m" (1048581). |
| Audio | Instrumented Web Audio: `decodeAudioData` resolved 0.6 s / 1 channel / 48 kHz; 2 source `start()` calls (E one-shot + button one-shot); 1 AudioContext, resumed by the first gesture. |
| Console/page errors from the lab | **None.** Only pre-existing app-level noise: `/favicon.ico` 404 and `https://creaton.io/info` CORS fetch failures. |

Not covered by the automated run: human visual review (screenshots were captured in the harness but this model cannot consume images), long-running memory, mobile/Safari, audio loudness/timbre by ear, and every capability marked "not exercised" above. Browser smoke is evidence for this macOS Chromium configuration only.

## Findings in detail

### Animation

The docs and declarations match what ran: `Scene.prefab` imports glTF skins (`JOINTS_0`, `WEIGHTS_0`, inverse bind matrices) and attaches `Skin`; `Animation.clip({ glb, animation })` reads glTF clips; `Animation.Player` clocks a clip; `Animation.Blend` crossfades to a target clip; the C++ frame core evaluates keyframes and the renderer skins vertices (`.one/docs/game-systems.md:46-105`, `.one/types/.../animation/*`).

Proven in the lab: a skinned GLB with two joints + two clips loads from bytes, its animation clock advances, and a hand-driven state machine crossfades Idle→Wobble→Idle while the player moves. The Baku-imported GLB produced the expected armature and two actions, so the result is not an artefact of an unvalidated file.

Limits that matter for a Harvest Moon client:

- The glTF reader skips channels with `path: 'weights'` (morph targets), so only translation/rotation/scale clips are usable. No blend shapes.
- The exposed API models one current clip (`Player`) plus one crossfade (`Blend`): no blend trees, partial-body masks, additive layers, animation events, root-motion extraction, or IK. NPC/animal/farmer variety will need an app-level animation state machine and clip-per-state (as in the lab). That is workable: the lab already proves the state machine pattern.
- Clips are keyed to glTF node indices; retargeting across different skeletons is not part of the API. Author each character's clips with its own skeleton (or share one rig).
- The API has no skeleton retargeting and no procedural override layer beyond clip tracks and the TypeGPU vertex/surface hooks; treat both as out of scope for now.

### Collision and character controller

One Game has no character-controller component/plugin. Its physics-shaped API is Jolt rigid bodies only: `Physics.plugin`, `RigidBody`, `Collider` (box/sphere/capsule/plane), `Velocity`, `raycast`, `Collision` contact messages (`.one/types/.../physics/index.d.ts`, `.one/docs/game-systems.md:127-154`). There is no capsule-move/character virtual, slope limit, step offset, grounding query, or mover. A dynamic body can be pushed around, but the engine does not provide the controller a cozy walk-and-interact game needs.

The lab therefore implements an app-level controller. Results above: blocking, sliding, gravity/jump/grounding all behave. Bounds and obstacle shapes are hard-coded to this scene; a production layer would derive them from world data (or a physics/collision engine) and share them with the server. The current controller is 2D on a flat plane; a full client needs slopes, steps, height, moving obstacles and server reconciliation.

**Built-in physics.** This is the one place where the spike is blocked rather than proven missing:

- Documented import: `import { Physics } from 'one/game/physics'` (`.one/docs/game-systems.md:127-154`); type declarations exist (`.one/types/.../physics/index.d.ts`).
- `one check` passes with the import (it does not catch module resolution failures).
- `one dev --port 4321` failed to compile the lab with both a static and a dynamic import:
  `Could not resolve: "one/game/physics". Maybe you need to "bun install"?` (Bun bundler error from the One dev server).
- A production `one build` with a **dynamic** `import("one/game/physics")` completed, but at runtime the browser reported `Failed to resolve module specifier 'one/game/physics'` — the bare specifier was left in the client bundle, so Jolt did not load.
- The static-import production path was not tested because the dev server could not compile it; it may work in another One setup/version. Treat Jolt as "documented/typed, unverified here" and put it behind a follow-up spike before relying on it.
- **Recheck (One 3.27.1 is the latest release):** the CLI binary embeds `packages/one/src/game/physics/{index.js,backend.js,physics.wasm}` and its package exports map includes `./game/physics`; a minimal probe route with a static `import { Physics } from "one/game/physics"` still fails `one build` with `Could not resolve: "one/game/physics"`. So the backend ships, but the web bundler cannot resolve the subpath in this release. Retest on each One upgrade; keep the custom controller until it resolves.
- Even if the import works elsewhere, the Jolt API still ships **no character controller**; it would supply collisions/raycasts/rigid bodies under a custom mover.

### Raycast and pointer interaction

- Picking works with `Scene.Pickable` + `Scene.PointerTarget` on the entity. In our first run, with `Pickable` alone, `hit.entity` was populated but `Pointer.target` stayed `null`; adding `PointerTarget` made both `target` and `hit.entity` point at the picked entity. Use both.
- `Scene.Pointer` messages are produced for `down`, drag `move`, `up`, `cancel`. In headless Chromium, **hover moves with no button pressed produced no `Pointer` messages**; only moves during a captured drag arrived. The lab therefore sets its target label from hit entities on click/drag, not from hover. Design click/drag-based interaction or add your own DOM `pointermove` listener if hover highlights are required.
- `Scene.ray(world, camera, viewport)` and `Scene.project(world, camera, point)` are exported and typed (`.one/types/.../scene/input.d.ts:44-45`). `Scene.project` was exercised to place test clicks and worked. `Scene.ray` was not called directly; pointer events already include a ray. `Physics.raycast` could not be tested.
- `Scene.orbitControls` reads `Scene.Pointer` and ignores drags that start on a target; its target is fixed at plugin creation. Use `Scene.followCamera` (typed) or a custom system (as the lab does) for a moving player. The lab's custom camera yields to clicks on pickables and orbits on empty area.
- Interaction beyond picking (prompt, E key, nearest target, cooldown/state) is app-level; the lab's proximity + E path is a small reference.

### Audio

API (`.one/types/packages/one/src/game/audio.d.ts`, `audio/contract.d.ts`; docs `game-systems.md:107-125`): `Audio.clip` (encoded bytes, URL, or loader), `Audio.play` one-shot with optional `at`, `Audio.Source` component (volume, pitch, loop, playing, spatial, ref/max distance, rolloff, bus), `Audio.Listener`, and `Audio.Bus` with master/sfx/music/ambient/ui gains.

Verified: a runtime-synthesized WAV decoded through the engine's Web Audio path and played. The engine unlocks a suspended `AudioContext` on pointerup/keydown and creates the context lazily. For a game: SFX and looping ambient/music are feasible via one-shots and `Source` loops; music is fully decoded, not streamed. There is no playlist/crossfade/beat-sync API. Browser codec support applies on web (`decodeAudioData`); the docs only promise mono/stereo WAV on both targets, so sticking to WAV/OGG/MP3 that your target browsers decode is safest. No per-source filters/reverb/HRTF controls are exposed (inverse-distance panning only). Loudness and latency were not judged by ear.

### Instancing, LOD, assets and performance

- `Scene.Instances({ mesh, material, count, place })` is declared and documented: one instanced draw per pass, count either a number or a GPU buffer, with placements shared by shadows (`scene/instances.d.ts`, `game-rendering.md:316`). Not exercised in this lab.
- LOD is real in the type surface: `Scene.mesh(geometry, { lods })`, up to 7 levels, each with a `below` screen-height share; shadows use the chosen level; blended materials and GPU-count instances always draw the full mesh (`components.d.ts:359`, `game-rendering.md:244-257`). Not exercised.
- glTF import covers PBR materials, textures/samplers, TEXCOORD_0/1, KHR clearcoat/transmission/ior/volume/specular, emissive, alpha modes; KTX2/Basis via `KHR_texture_basisu` (`.one/docs/game-rendering.md`). Baku assets in this spike are flat coloured and were verified by `/lab/assets`; the Quaternius nature pack in `/lab/world` now exercises textured GLB import (base-colour JPEG/PNG, MASK alpha, samplers, `COLOR_0`) on desktop and mobile Chromium. Normal/ORM maps, KTX2/Basis and the other KHR material extensions remain unexercised.
- Performance tooling is unusually rich for a small engine: quality tiers, `dynamicScale`, MSAA/TAA, cascades, shadow atlas, GPU culling, LODs, instancing, particles, compute pipelines and `FrameStats`. The lab measured 60 fps / 179 draws / 59 instances at 1280×800 on an Apple GPU. That spike was a sanity check, not a device budget: no low-end GPU, mobile, memory or long-session test was run at the time. The later `/lab/world` device matrix (see [ONE_GAME_GAMEPLAY.md](ONE_GAME_GAMEPLAY.md) and the gameweb README) adds a desktop medium/low-power, narrow-touch mobile and 4× CPU-throttled budget plus a low-power mode, but physical devices and long sessions remain unmeasured.
- For "cozy Harvest Moon" content, the likely hot spots are many animated NPCs/animals (each skinned draw), foliage instancing, and shadow atlas cost. Use `Instances` for repeated props, `lods` for trees/buildings, `dynamicScale` for low-end hardware, and profile real content before committing.

### WebGPU, build and tooling caveats

- `Scene.View` needs WebGPU. On failure `onError` reports the reason and the HUD stays usable, but there is no 3D fallback. The lab reports `Engine error: …` and keeps the controls visible.
- `frame` here was `apple / metal-3`; WebGPU availability varies by browser/OS/device. Mobile Safari and older Chrome are the obvious risk. If broad reach matters more than web-native custom rendering, that is a Godot argument.
- The production build and dev build differ in how they resolve `one/game/physics` (see above). `one check` does not detect this. Add a smoke test that loads the route in a browser to CI; compile/type checks alone would have shipped a broken physics probe.
- Console noise from the surrounding app (`creaton.io/info`, favicon 404) is pre-existing; the lab itself produced no console/page errors in the final run.
- The model that ran this spike cannot judge images, so visual quality (lighting, avatar pose, palette, clipping) was **not** visually reviewed. The evidence here is state, timing, input/output and `FrameStats`; a human should look at `/lab/engine` and decide whether the look is acceptable.
- This spike did not run `one verify`, did not test native targets (`one.config.ts` sets `native: false`), and did not exercise the `one/game/inspector` dev panel.

## Recommendation

**Can One Game be the Harvest Moon client as-is? No.** Its rendering (WebGPU), GLB/skinned animation, picking, audio and ECS are good enough to build a charming cozy scene, and they are a much better fit than the earlier static-asset labs. But a Harvest Moon game is mostly gameplay systems: a grounded character controller, collision with the world, interaction/prompt rules, crop/plot/inventory state, NPC schedules, navigation, save/load and authoritative sync. One Game supplies almost none of that, and its physics path is not currently importable in this app. The protocol layer is already separate (Colyseus world-rooms) and should stay that way.

**Recommended path: One Game web client + a thin gameplay layer.**

- Keep One Game for the web build: `World`/`Scene.View`, GLB/`prefab` assets from Baku, `Animation` for character states, `Pickable` + `PointerTarget` for interaction, `Audio` for SFX/loops.
- Add an app-level layer: the controller from this lab (or an external collision/physics library once Jolt or an alternative is importable), world collision data shared with the server, interaction/proximity rules, inventory/plot/farm state, animation state machines, save/load. Keep gameplay rules server-authoritative where other players are involved.
- Put a CI browser smoke test on `/lab/engine` (readiness, input, picking, audio) so resolution/bundling regressions are caught; add `one verify` once the route is final.

**When to reconsider the renderer (a decision to pivot, not a parallel client).**

- If the client needs a mature character controller, physics interactions (pushing objects, slopes, navmesh), complex NPC animation, or rich tooling now rather than building them; or if native/console/mobile reach is required beyond WebGPU browsers. `/lab/one-game` already demonstrates a Godot client sharing the authoritative Colyseus room with a One Game view, so the protocol need not change.
- If one of those triggers fires, **choose one primary client**. Pivoting the 3D client to Godot (optionally embedded as a web iframe under the web account/social shell, like the existing Play FPS) means rebuilding the in-world controller, UI and assets in Godot; that is a deliberate cost, not a low-risk hybrid. Do not keep two full cozy-game clients in step.

**Decision triggers for revisiting the engine decision:** unresolved Jolt import across One releases plus a steering/navigation need the app layer cannot cover cleanly; verified WebGPU coverage gaps on the target device matrix; a music/streaming strategy; and a real-content performance test. Until those are done, One Game is a strong rendering/input/spike engine with custom gameplay code, not a turnkey game engine. A trigger means evaluating a single-client pivot; it does not mean adding Godot alongside One by default.

## Files

- `gameweb/src/features/lab/OneGameEngineLab.tsx` — new lab (skinned GLB, controller, camera, picking, audio, HUD, test hook).
- `gameweb/routes/lab/engine.tsx` — new route.
- `gameweb/routes/routes.d.ts` — regenerated by `one check`; added `/lab/engine`.
- `docs/game-framework/ONE_GAME_CAPABILITY.md` — this report.

No other files owned by this spike were modified. No dependencies were added; the avatar GLB is embedded in the lab file and the chime WAV is synthesized at runtime.

## Reproduction checklist

1. `one check` → 0 errors.
2. `one build` → success.
3. `one test` → pass.
4. `one dev --port 4321`, open `/lab/engine` in Chromium with WebGPU. Expect: "3/3 GLBs", "renderer ready", 60 fps, visible café/tree/sprout (human check).
5. Move with WASD; hold D into the crate and confirm the player stops at x≈2.2; hold W+D into the café and confirm sliding along the front; press Space and confirm landing.
6. Click the café and crate; confirm the HUD reports "ray-picked …"; walk to a target and press E; confirm the chime and Wobble response.
7. Click the chime button; confirm it plays and the play counter increments.
