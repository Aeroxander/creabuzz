# One Game gameplay layer — cozy slice

**Date:** 2026-12-29 · **Branch:** `gameframework` · **App:** `gameweb`
**Engine under test:** One `3.27.1` (`one/game`, web target) · **Lab:** `/lab/play`
**Asset pipeline:** [`scripts/world-assets/spike/`](../../scripts/world-assets/spike/README.md) (Baku 0.7.5 previews) + the Node-generated `sprout.glb`

This is the next step after [ONE_GAME_CAPABILITY.md](ONE_GAME_CAPABILITY.md). The engine spike proved rendering, skinned
animation, picking, audio and a hand-written controller in one file. This layer extracts the gameplay rules into the
shared, pure TypeScript package `@creaton/game-play`, wires them into a small playable cozy loop (`/lab/play`) and now
connects collision, prediction and the animated avatar to the multiplayer world (`/lab/world` + `services/world-rooms`).

> **Code placement (2026-12):** the host-side game layer described below — world config/runtime, Garden/claims, shared
> day calendar, daily crops/stamina/shipping/cooking, NPCs, quests, trades, coins, tools, seasons, pests, environment and the
> demo worlds — now lives in
> [`packages/game-mmorpg`](../../packages/game-mmorpg). The `services/world-rooms` reference host supplies Colyseus/HTTP
> transport, portals, directory, social/moderation and the CLI, and composes the genre package. "The host" below means
> that composition; host-side files that used to be under `services/world-rooms/src/{config,runtime,state,garden,environment}.ts`
> are now under `packages/game-mmorpg/src/`. The protocol/SDK and shared `@creaton/game-play` remain genre-neutral.

**Renderer decision:** One Game is the single primary client. Godot is only a decision-trigger fallback, not a parallel
client maintained alongside One. See the decision update in [ONE_GAME_CAPABILITY.md](ONE_GAME_CAPABILITY.md).

## What shipped

| Piece | Where | What it does |
| --- | --- | --- |
| Shared package | [`packages/game-play`](../../packages/game-play) (`@creaton/game-play`) | Imported by `services/world-rooms` (pnpm workspace) and `gameweb` (`file:` link). Pure modules plus 4 package smoke tests; the 55 detailed tests remain in `gameweb/tests/gameplay-*.one.test.ts` |
| Collision | [`packages/game-play/src/collision.ts`](../../packages/game-play/src/collision.ts) | XZ collision world of bounds + AABB boxes + circle obstacles; circle movement with substepping, per-axis resolution/wall sliding and bounds clamping |
| Character controller | [`character.ts`](../../packages/game-play/src/character.ts) | World-space input → walk/sprint acceleration, deceleration, jump/gravity, grounding, yaw, collision events; `groundHeight` seam for future terrain |
| Animation state machine | [`animation-state.ts`](../../packages/game-play/src/animation-state.ts) | `Idle` / `Walk` / `Run` / `Jump` / `Use` selection from speed/grounded, crossfade durations, playback rate and a lockable `Use` one-shot |
| Interaction | [`interaction.ts`](../../packages/game-play/src/interaction.ts) | Nearest target within radius, deterministic ties, dynamic target lists and focused prompt |
| Navigation | [`navigation.ts`](../../packages/game-play/src/navigation.ts) | Grid A* (8-direction, octile heuristic, no corner cutting, padded obstacles), nearest-walkable helper and a waypoint `PathFollower` |
| Farm loop | [`farm.ts`](../../packages/game-play/src/farm.ts) | Local `untilled → tilled → seeded → watered → ready → tilled` loop, grow timer and turnip inventory |
| Lab | [`gameweb/routes/lab/play.tsx`](../../gameweb/routes/lab/play.tsx) → [`OneGamePlayLab.tsx`](../../gameweb/src/features/lab/OneGamePlayLab.tsx) | Playable Sprout Hollow scene: Baku tree/café/crops, skinned sprout avatar, four farm plots, café bell, an NPC walking A* legs, orbit/follow camera, HUD and read-only test hook |
| Avatar asset | [`sprout.glb`](../../gameweb/public/world-assets/spike/sprout.glb) + [`sprout.mjs`](../../scripts/world-assets/spike/sprout.mjs) | 896-triangle, two-joint skinned sprout with five real glTF clips (Idle 2.0 s, Walk 1.0 s, Run 0.7 s, Jump 0.5 s, Use 0.6 s); Khronos glTF-Validator clean |

All `@creaton/game-play` modules are pure TypeScript — no React, DOM, One or network imports and no dependencies. They are
deterministic and run in `one test`; the host now imports the collision rules and player radius for its authoritative
movement.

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

## Host and `/lab/world` integration (2026-12-29)

**Shared rules.** `@creaton/game-play` is now a workspace package imported by both `services/world-rooms` and `gameweb`.
The host enforces the same XZ collision geometry the client predicts with; no second collision implementation exists.

**Host-authoritative collision (`services/world-rooms`).**

- A world definition can carry `collision: { boxes?: BoxCollider[]; circles?: CircleCollider[] }`. The host validates and
  normalizes it at config resolution (finite bounds, `minX <= maxX`, `minZ <= maxZ`, positive circle radius, ≤256 entries
  per kind; malformed config fails startup rather than letting players walk through geometry). Omitted means an empty
  layout, so programmatic test worlds are unchanged.
- `WorldRuntime` builds a shared `CollisionWorld`; `handleMove` keeps payload validation, the bounded step-speed clamp,
  yaw and the legacy ±`boundsHalfExtent` centre clamp, then applies the step-clamped delta through `moveWithCollisions`
  with `PLAYER_RADIUS` (0.38). Players stop at and slide along host-enforced boxes/circles; an unblocked move is snapped to
  the exact step-clamped endpoint to preserve old bounds results.
- `GET /worlds` now returns per world `collision`, `boundsHalfExtent` and `playerRadius` alongside the existing fields.
  The CLI default demo worlds and [`examples/local.json`](../../services/world-rooms/examples/local.json) include four
  pillar boxes at x/z ±12 that match the client's decorative pillars.
- Every world manifest now carries a **signed `gameplay` descriptor** (`schema: "creaton.gameplay.v1"`): collision
  boxes/circles, `boundsHalfExtent`, `playerRadius`, Garden `interactionRange` (or null), and the default `spawn`.
  Manifest signatures/hashes cover it (tampering fails `manifest_bad_signature`), and the kernel treats it as opaque
  JSON. `/worlds` keeps the same convenience fields for older clients; `/lab/world` prefers `manifest.gameplay` and
  reports `gameplaySource: "manifest"` in its test hook. Gameplay data is not carried across portals — a target host
  enforces its own signed rules.
- **Browser-side verification:** `/lab/world` now imports the shared framework (`@creaton/game-framework` linked via
  Bun `file:`) and verifies every manifest from `/worlds` and `/directory`: signature, expiry, and server/world id
  binding (`checkWorldManifest`). Worlds with invalid or expired manifests are dropped (`manifestVerified`, reason shown),
  `/worlds` user-controlled labels are not trusted until verified, join refuses an unverified world, target discovery
  drops unverified target worlds, and `/directory` entries are filtered to verified manifests. The world lab shows the
  verified manifest hash; the debug hook reports `manifestVerified`, `manifestHash`, `manifestReason` and
  `gameplaySource`. A tampered-`gameplay` browser run produced `manifest_bad_signature`, no world tabs and no join.
- **Spawn:** worlds gain optional `spawn: { x, z }` (default 0,0, validated within bounds). New players created by join
  or a new-character soft import start there; existing saved positions are untouched. Spawn is signed in the manifest
  and advertised in `/worlds` for future client/preview use (the world lab still gets its position from the host).
- **Input-intent movement (`walk`)**: `/lab/world` no longer sends accepted positions. It sends `walk
  { moveX, moveZ, sprint?, jump? }` (world-space desired direction, 10 Hz while moving/decelerating; jump sent
  immediately). The host stores the intent on the session, lazily creates a shared `CharacterController` for the
  session (same collision/bounds/constants as the client) and advances it each tick in ≤1/60 s substeps; the jump flag
  is offered only on the first substep. Accepted `x/z/yaw` and `y` become authoritative and are written to the interest
  grid and `world:interest`. Unrefreshed input expires after **4 ticks** (then input clears and the controller
  decelerates to rest). Invalid payloads are rejected (`invalid_walk`; primitive payloads are caught earlier by the
  router as `command_payload`). The consuming client never sends a position or vertical state.
- **Legacy `move` opt-in**: `move { x, z, yaw?, jump? }` is disabled by default (`legacy_move_disabled`); a host can set
  `allowLegacyMove: true` for old clients/tests, preserving its clamp/step/collision/vertical path. Switching between
  modes (legacy → walk → legacy) transfers the accepted position/vertical/yaw and clears the held input. `/worlds`
  exposes the host-level flag; `/lab/world` only uses `walk`.
- **Authoritative vertical/jump:** both modes keep ephemeral per-session `{ y, vy, grounded }` (not persisted; a rejoin
  starts on the ground), start a jump only when grounded, and advance gravity using the shared `JUMP_SPEED` (5.4) /
  `GRAVITY` (16) constants with ~1/60 s substeps. `world:interest` carries `y` in `self` and every `players[]` entry, so
  all clients see the same arc. Double jumps are ignored and landing returns to `y = 0`.
- **Action events:** successful action commands now emit a generic `world:event` `player:action` with
  `data: { from, action, plotId? }` (claim/unclaim/plant/water/harvest/interact/role/member/transfer/leave). Garden
  events also include the acting pubkey as `data.from`, so clients can replay the acting avatar's `Use` animation from
  the authoritative event; replaying a duplicate command does not re-emit the event.
- **Host-validated proximity interaction (`interact`):** a new Garden command picks the nearest plot within
  `garden.interactionRange` metres of the plot rectangle's edge (default 2; `GET /worlds` exposes `interactionRange`),
  or the requested `plotId` if supplied, and advances the next valid step: claim → plant turnip → water → harvest
  (calendar worlds: claim → till → plant → water → harvest). It
  delegates to the normal action handlers, so ownership/role/state are re-validated and the usual events fire. Errors:
  `no_interaction`, `unknown_plot`, `crop_not_ready`/permission codes. This gives clients a one-key proximity loop
  without trusting client-side range checks.
- **Shared day calendar farm loop:** the Garden can opt into `garden.calendar` (requires `garden.seasons` and
  `garden.cropTable`; omitted keeps every legacy timer behavior). The host keeps one shared date and clock for all
  players: `dayLengthSeconds` (demo 360 s), `seasonDays` (demo 10), starting date/weekday and a deterministic daily
  clear/rain roll. `world:interest.calendar` carries season/day/weekday/year, hour, phase, day progress, remaining
  seconds, today's weather and tomorrow's forecast; calendar worlds omit the legacy `season` payload and derive
  `environment` time-of-day/weather from the same daily clock. The crop table defines season locks, three growth-stage
  day counts, harvest item/count, sell price and optional regrow nights. Planting requires tilled soil and consumes a
  seed item; a crop advances one stage per **watered** night, rain waters the day's crops, soil dries overnight, and
  season-end/winter clears crops while tilled soil stays. `till` charges the plant stamina cost and is a free no-op
  when repeated; `interact` chains claim → till → plant → water → harvest and refuses double-watering with
  `already_watered`. Harvests add to the pocket; `ship { item, count? }` moves produce into the player's shipping bin
  before the configured cutoff hour and pays `sellPrice × count` coins at the next shared-day rollover (the demo
  Garden cuts off at 17:00 and starts players with 30 coins and a seed shop at Pip). Shared-day rollover restores every
  player's stamina to `max` and emits `garden:new-day`; payouts emit `garden:shipment-paid`. Energy
  `regenPerSecond` is ignored in calendar mode. The new commands/events (`till`, `ship`, `garden:tilled`,
  `garden:shipped`, `garden:new-day`, `garden:shipment-paid`) and the save fields (`calendar`, `tilled`,
  `CropRecord.daysGrown`/`harvests`, `StoredPlayer.shipment`) are host-local. Pests are rejected with `calendar`
  rather than silently ignored. Full config/rules are in
  [`packages/game-mmorpg/README.md`](../../packages/game-mmorpg/README.md#shared-day-calendar-opt-in-farm-loop).
- **Camp cooking:** the Garden can add `garden.cooking` recipes (1..8; optional name and result item; 1..4 ingredient
  stacks with counts 1..99; optional `energy` 1..10000 requiring Garden energy and `sellPrice` 1..1e9 requiring Garden
  shipping, at least one per recipe). Result items must be unique and distinct from crop ids, seeds and harvest items;
  a recipe cannot consume its own result. `cook { recipeId }` checks the recipe and every ingredient stack before
  consuming anything, consumes the stacks, adds one dish, emits `garden:cooked` and returns `{ recipeId, item,
  count }`; a short stack is refused with `missing_ingredients`, `invalid_recipe` or `unknown_recipe`. `eat { item }`
  consumes an owned dish only when the Garden tracks energy, the recipe has an `energy` value and stamina is not full
  (`invalid_meal`, `unknown_meal`, `meal_not_owned`, `energy_not_configured`, `meal_no_energy`, `energy_full`), restores
  `min(energy, max - current)`, emits `garden:ate` and returns `{ item, energy, energyMax, restored }`. Dishes are
  ordinary inventory entries with no new save field; `ship` accepts a recipe result at its `sellPrice` and pays it at
  the next day rollover like crops. The demo Garden adds Turnip Stew (2 turnip + 1 carrot, +30 stamina, 32 coins),
  Carrot Soup (2 carrots, +22 stamina, 28 coins) and Tomato Salad (2 tomatoes + 1 turnip, +40 stamina, 56 coins); the
  Plaza has no cooking. Exact validation and refusals are in
  [`packages/game-mmorpg/README.md`](../../packages/game-mmorpg/README.md#shared-day-calendar-opt-in-farm-loop).

**Reference client (`/lab/world`).**

- The client builds the same collision world from the host's advertised `collision`, `boundsHalfExtent` and
  `playerRadius` and runs `CharacterController` locally for prediction: camera-relative WASD/arrows, Shift run, Space
  jump, acceleration/deceleration and wall sliding. It sends `walk { moveX, moveZ, sprint }` input intents at 10 Hz
  while moving or decelerating (including zero input to stop), and sends `jump: true` immediately; it never sends an
  accepted position. The host integrates the same controller and remains authoritative; accepted `x`/`z`/`y` reconcile
  from `world:interest.self` when prediction drifts clearly (position >1.25 m or height >1.0 m).
- Self and remote players render the skinned `sprout.glb` avatar (`Scene.prefab` + `Animation.Player`) instead of boxes;
  self animation comes from the controller's speed/grounded state; remote avatars derive Idle/Walk/Run/Jump from
  interest position deltas and `y`. Clip changes crossfade with `Animation.Blend`; the client does not trigger `Use`
  locally — the acting client and observers both replay it from the host's `player:action`/Garden event (the duplicate
  event pair is harmless because an active `Use` one-shot ignores a second trigger). If the asset fails to load, the
  world still joins with the original boxes.
- The camera is now a follow-orbit camera: drag on the canvas to orbit, wheel to zoom; movement is camera-relative.
- **E interaction:** each frame the client computes the nearest Garden plot within the advertised `interactionRange`
  (same rectangle-edge distance as the host) and shows a prompt (`E — Claim plot`, `E — Plant <seed>`, `Water <crop>`,
  `Harvest <crop>`, or `<Crop> is growing…`). A **Seed** selector (turnip/carrot/tomato) is sent as `interact.crop` at the
  plant step; the host plants that supported crop (default turnip) and ignores `crop` on other steps. Pressing E sends
  `interact` with the chosen `plotId`/seed; the host validates range, crop and state and advances the next step. The
  existing plot buttons use the selected seed too. `world:interest.self.inventory` drives a **Pocket** readout
  (`turnip × N · carrot × N · tomato × N`); prompt/hint is exposed as `world-lab-interact-hint` and in the test hook's
  `focus`/`serverSelf.inventory`. When the host enables optional `garden.energy`, `world:interest.self.energy` /
  `energyMax` drive an **Energy** readout (`world-lab-energy`, e.g. `Energy 100.0 / 100 · plant 5 · water 2 · harvest 3 ·
  +1.5/s` from `/worlds.energy`) and the test hook's `energy`; the host charges plant/water/harvest once (claim is free)
  and an unaffordable action shows `not_enough_energy` without mutating crops, inventory, claims or energy. Without the
  config no energy readout or fields appear. A Garden plot in range keeps priority; next comes the nearest talkable
  NPC, and then a host-advertised **rest spot** (bench) when the locally predicted position is within its advertised
  `radius` (`/worlds.restSpots`). The focus is `{ kind: "rest", spotId, prompt: "Rest at the <name>" }`, the hint reads
  `E — Rest at the bench`, and E sends host-local `rest { spotId }`; the host re-checks the authoritative player
  distance, the per-session cooldown and energy fullness. A successful rest restores energy to `max` (when the Garden
  enables energy), updates the HUD, and broadcasts `world:event` `rest` to every client, which renders
  `<name> rested at the <spotName>` in chat (e.g. `Traveler 81ae7b rested at the bench`); a second press inside the
  cooldown shows `You just rested. Take a moment before resting again.`, and a rest at full energy shows
  `You're already fully rested.`. When no target is focused the idle hint lists every interaction the world offers
  (e.g. `Walk near a plot, an NPC or a bench and press E.`), and the debug hook reports `restSpots` (count). On worlds
  without energy the same bench rest works as a flavor action and still broadcasts the event.
- **Shared calendar HUD and daily farm flow:** when `/worlds` advertises `calendar` and `cropTable`, the top bar adds
  `world-lab-calendar` (`Spring 5 · Friday · Year 1 · 14:30 · Rain today · Clear tomorrow`), replacing the legacy
  season chip (`world-lab-season` remains for legacy worlds), and the Garden plot prompt gains `E — Till plot` before
  planting. The seed selector lists the world's crop names in `crops` order from `cropTable` (still sent as
  `interact.crop`), and `world-lab-inventory` counts seed items (`Turnip 0 · Carrot 0 · Tomato 0`) and harvested
  produce (`Turnip ×1`). Parsed interest `calendar` / `self.shipment` are exposed in the test hook and reset on world
  switch/reconnect. Once the pocket holds shippable produce (or a payout is pending), the Pocket shows a Shipping card
  with `world-lab-shipping-value` (`Shipping: 8 coins pending`), `world-lab-shipping-status` (`Shipping open · closes
  at 17:00` / closed) and one `world-lab-ship-<item>` button per held crop; clicking sends `ship { item, count: 1 }`,
  and the next day's payout updates `world-lab-coins`. The calendar E loop is claim → till → plant → water → wait for
  watered nights → harvest (the HUD also shows `0/3 days` / `1 harvests` on tilled rows and `world-lab-till` in the
  Garden card). The direct `plant`/`water`/`harvest`/`till` buttons remain; legacy worlds keep the old direct-plant
  flow, static three-seed picker and season HUD. Browser evidence: a fresh garden at 24 s/day with 20 stamina and no
  regen bought a turnip seed (30→26 coins), tilled (`Till plot` prompt, energy 18), planted (seed 1→0, energy 14),
  watered and waited three watered nights (daily stamina restored to 20 each rollover), harvested (`Turnip ×1`,
  energy 19), shipped under the cutoff (`Shipping: 8 coins pending`), and saw the next rollover pay `Coins 34`; mobile
  390×844 HUD layout stayed non-overlapping. The legacy seasons/environment/pest bullets below describe timer worlds
  and the Plaza; in a calendar Garden the daily clock and clear/rain roll supersede their sub-day gameplay effects.
- **Cookbook HUD:** when `/worlds.cooking` is present, the menu adds a **Cookbook** tab listing recipes in config order
  with owned/required ingredient counts, stamina/coin benefits and a Cook button per recipe (disabled while any stack is
  short). The Cookbook also lists prepared dishes with Eat buttons (disabled at full stamina), while the Pocket
  inventory line appends owned dishes and the Shipping card adds dish buttons at their configured sell prices. The
  commands are the normal `cook { recipeId }`, `eat { item }` and `ship { item, count: 1 }` actions; the client only
  uses `/worlds.cooking` for labels and readiness and never applies host costs or gains. Kitchen/station placement is
  not required: cooking is a menu action rather than a proximity interaction, and that is the deliberate limit of this
  slice.
- **Garden seasons:** when the host configures `garden.seasons`, `/worlds.seasons` advertises the cycle and every
  `world:interest` tick adds `season: { index, id, name, crop, growthMultiplier, progress, remainingSeconds }` (the host
  reads its clock once per tick so every observer of that tick gets the same value). `/lab/world` shows the top-centre
  season chip (`world-lab-season`), e.g. `Season Spring · turnip growth ×2 · +1 harvest · 34% · 20s left` or
  `Season Winter · fallow · 52% · 9s left`, and the test hook exposes `season` plus `plots` (`crop.stage`, `readyAt`,
  `plantedAt`) for timing checks. The plant step freezes the effective growth duration in the host crop record, and
  harvesting the current season's favored crop yields +1 in the host result count; because the existing harvest event
  already carries `count`, both clients show the bonus (`turnip harvested (x2)`, Pocket `turnip × 2`) without extra
  client logic. Seasons affect growth speed and harvest yield only; there are no seasonal visuals or off-season planting
  restrictions yet (weather forecast and weather growth are part of the separate environment below).
- **Environment (day/night and weather):** when the host configures `environment`, the same once-per-tick clock produces
  `world:interest.environment` with `timeOfDay: { hour, phase, darkness }` and (when a weather cycle exists) `weather:
  { index, id, name, energyRegenMultiplier, cropGrowthMultiplier, watersCrops, progress, remainingSeconds, next: { index,
  id, name } }`. `/lab/world` shows the top-centre environment chip (`world-lab-environment`, HH:MM from the host
  hour), e.g. `Night · 04:11 · Rain · regen ×1.5 · growth ×1.25 · waters crops · next Heat in 1s`; neutral multipliers
  (1) are omitted, `waters crops` appears only when the flag is true, and clear reads
  `Night · 01:35 · Clear · next Rain in 2s`. It also renders a fixed daylight tint overlay with alpha equal to
  `darkness` (`world-lab-daylight`, e.g. 0.45 at night, 0.2 at dawn/dusk, 0 at day) and animated rain streaks during
  weather id `rain` (`world-lab-rain`). The debug hook exposes `environment`, which resets on world switch. Weather has
  three host-side effects: Garden energy regeneration is multiplied by `energyRegenMultiplier` (clear 1, rain 1.5, heat
  0.75 in the demo), still capped at max and rounded to 3 decimals; a crop planted during the weather freezes
  `base growSeconds / season favored multiplier (if any) / cropGrowthMultiplier` (demo clear 1, rain 1.25, heat 0.8) on
  its crop record, so growth speed follows the weather at planting and stays frozen after it changes, stacking with
  seasons; and while `watersCrops` is true (demo rain) the Garden tick sets `watered = true` on every still-dry crop
  for free — no water-energy charge, no claim-touch/`lastActiveAt` extension and no `garden:watered` event. Rain
  therefore does the watering step itself (the E focus moves from `Water turnip` to growing), crops already watered are
  untouched, dry crops stay dry under clear/heat, and a rain-watered crop stays watered after the rain ends. A world with
  seasons or weather writes `growSeconds`; only a world with neither keeps the old 3-key record.
  `/worlds.energy.regenPerSecond` remains the base rate, and weather applies even without Garden energy. The `next`
  entry and countdown come from the same host clock (last entry wraps to first). The reference client also drives
  **3D lighting** from the same environment: a pure `world-lighting` helper interpolates day → twilight → night on
  `darkness` (sun 70,000/30,000/6,000 lux, sun colour, ambient intensity ×1/0.65/0.38 of the engine baseline, sky
  zenith/horizon/ground/clouds, lantern 0/450/1,500 lumens), rotates the sun by host `hour`, and applies presentational
  weather styling (rain: sun ×0.62, cooled colour, ambient ×0.85, clouds 0.92; heat: sun ×1.08, warm colour, ambient
  ×1.05, clouds 0.28; clear/other keep the phase cloud stops). Warm point lights at `lantern` scene props glow at
  dusk/night. The debug hook adds `lighting` (`mode`, `phase`, `weatherId`, `darkness`, `hour`, sun/ambient/sky colours
  and intensities, `clouds`, `lanternIntensity`, `lanternCount`); hosts without an environment keep the static
  70,000-lux baseline (`mode: "static"`). Lighting is presentation only, resets on world switch and is not in the
  protocol, saves or `/worlds`. There is no cloud/rain physics or cross-host calendar; the opt-in per-world shared
  calendar (above) adds season-locked crops and winter clearing. 3D lighting, overlays and HUD are presentation only.
  Optional host-timed crop pests are separate fixed-cycle behaviour (below), not weather simulation.
- **Crop pests:** a Garden may configure `garden.pests` (`afterSeconds` integer 1..86400 default 10, optional `weather`
  1..8 configured weather ids requiring a weather cycle; invalid/non-object values fail `world-host: garden pests for
  <worldId> ...`; omitted = no pests, and the demo has none). The garden tick deterministically gives each crop at most
  one pest once `now − plantedAt >= afterSeconds` and the current weather matches the filter (when set): it stores the
  crop's ready time (`readyAt` marker, persisted), sets `pest = now` and emits `garden:pests` `{ plotId, crop, at }`. While
  a pest is active the crop's growth stages are frozen at the pest timestamp (no growth toward ready) and direct
  `harvest` is refused with `pests_present` ("Clear the pests first.") before energy or mutation. Pressing E on the plot
  (`interact`) clears pests only — free, harvest permission required — by adding the paused duration `now − pest` to
  `readyAt` and deleting `pest`, emitting `garden:pests-cleared` `{ plotId, crop, from }` and returning `{ plotId, crop,
  pestsCleared: true }`; the next E resumes water/growing/harvest. Dry and ready crops can be infested; clearing a ready
  crop keeps it ready; cleared crops never get a second pest. Interest crop views add `pest: true` only while active and
  report the frozen `stage`; `/lab/world` shows `· pests` in the plot row, prompts `E — Clear pests`, and logs `pests
  appeared on <plot>` / `cleared pests on <plot>` in chat. Only crop records gain optional `pest`/`readyAt` fields
  (validated on load); `/worlds`, manifests and exports are unchanged. A browser run (grow 8 s, `pests.afterSeconds: 2`,
  energy 20, costs 1/1/1, regen 0) watered a crop (energy 18, stage 1); pests appeared at ~2.1 s (crop `pest: true`, row
  `turnip stage 1 · pests`, hint `E — Clear pests`); 2.5 s later the stage was still 1 and `readyAt` unchanged. E
  cleared the pest for free (energy 18, `readyAt` shifted +2.74 s, row clean, hint growing); the crop resumed to stage 3,
  harvest charged 1 energy and gave turnip ×1, and chat logged `pests appeared on plot-2`, `cleared pests on plot-2` and
  `turnip harvested (x1)`. Screenshot: [images/one-game-world-lab-pests.png](images/one-game-world-lab-pests.png);
- **Tools:** worlds can define up to 8 optional tools (`{ id, name, effect, value, uses?, upgradeFrom?, upgradeCost? }`; effects
  `plantEnergyDiscount`, `waterEnergyDiscount`, `harvestEnergyDiscount`, `harvestBonus`; discounts >0..10000, harvest
  bonus integer 1..10; optional `uses` integer 1..10000, omitted = unlimited; optional upgrade links need both
  `upgradeFrom` naming another configured tool and `upgradeCost` integer 1..1e9, require world `coins`, allow one
  upgrade per source and cannot cycle). Players own none initially and unlock tools through quest rewards
  (`reward.tools`), barter trades or upgrades; ownership is stored per
  player in `StoredPlayer.tools`, deduplicated and host-local (never exported or portalled). Owned tools still in the
  world's config apply host-side to direct and `interact` actions: matching discounts sum and reduce the energy cost,
  clamped at 0 (the `not_enough_energy` check uses the reduced cost; energy disabled makes discounts moot), and
  `harvestBonus` values sum into the harvest count on top of the season bonus (`inventory + 1 + seasonBonus +
  toolBonus`), direct or via `interact`, with or without energy. `/worlds.tools` advertises the config and
  `world:interest.self.tools` lists owned tools in config order (present only when tools are configured, empty until
  unlocked); `/lab/world` shows `Tools: <names>` (`world-lab-tools`) when any tool is owned, and the debug hook exposes
  `tools`. An optional world-level `toolMode` is `"stack"` (default) or `"equip"`; both are host config, and `toolMode`
  without tools, or any other value, fails startup (`world-host: tools for <worldId> toolMode ...`). In `equip` worlds
  only one active tool applies to Garden actions: `StoredPlayer.equippedTool` when it names an owned configured tool,
  otherwise the first owned configured tool in config order (or none); only that tool's discount or harvest bonus is
  used, never a sum. `equipTool { toolId }` switches the active tool host-side (`invalid_tool`, `not_joined`,
  `tools_not_configured`, `tool_mode_stacked`, `unknown_tool`, `tool_not_owned`; extra fields ignored; no
  range/cooldown/mute gate; no event), persists `equippedTool` in the player save (host-local, never exported,
  imported or portalled) and returns `{ toolId, name, at }`; quest/trade grants auto-equip the first owned configured
  tool only when no valid active tool is recorded. `world:interest.self.equippedTool` is present whenever tools are
  configured (active id in equip mode, `null` in stack mode or when none is owned), and `/worlds.toolMode` is exposed
  as unsigned convenience. `/lab/world` keeps the text line in stack mode and renders clickable
  `world-lab-tool-<id>` buttons with `aria-pressed` when `equippedTool` is non-null; the debug hook exposes
  `equippedTool` and `tools`. **Tool durability:** a tool with `uses` has charge-limited uses (invalid values fail
  `world-host: tools for <worldId>[i].uses must be an integer between 1 and 10000`). Remaining charges live per player
  in host-local `StoredPlayer.toolUses` (`toolId → integer 0..10000`, optional/validated/persisted/never exported,
  imported or portalled; absent entry = full). Only active tools (stack: all owned configured; equip: the active tool)
  with remaining > 0 contribute. Successful plant/water/harvest with energy enabled consume 1 charge per contributing
  matching discount tool (even when cost clamps at 0; energy-disabled worlds consume no discount charges), and a
  successful harvest consumes 1 per contributing `harvestBonus` tool with or without energy. Refused actions consume
  nothing; `interact` consumes once per action. Exhausted tools stay owned but give no effect (equip mode with an
  exhausted equipped tool gives no other tool's effect). Quest/trade grants initialize/refill charge-limited tools to
  full; a repeatable quest re-grant refills an owned tool (trade already-owned refusal unchanged). Raising `uses`
  keeps lower saved remaining, lowering clamps it, removing `uses` restores unlimited. `world:interest.self.tools[]`
  gains `uses` (max) and `usesLeft` (remaining) only for charge-limited tools; `/lab/world` labels them as e.g.
  `Hoe (2/2)` in the stack line and equip buttons. **Tool upgrades:** `upgradeTool { toolId }` (target id) validates
  payload (`invalid_tool_upgrade`), session (`not_joined`), configured target (`unknown_tool`), configured upgrade
  (`tool_not_upgradable`), target not already owned (`tool_already_owned`), source owned (`tool_upgrade_needs_source`)
  and affordable coins (`tool_not_enough_coins`) before mutating. Success deducts `upgradeCost`, removes the source
  tool and its charge entry, grants the target at full configured charges, switches an equip-mode player whose active
  tool was the source to the target, emits `tool:upgraded` (`{ from, name, toolId, toolName, fromToolId, fromToolName,
  cost, at }`; generic `player:action` also fires) and returns `{ toolId, toolName, fromToolId, cost }`; refusals
  mutate nothing and emit nothing. `world:interest.self.toolUpgrades` lists `{ fromToolId, toToolId, name, cost }` in
  config order only when upgrades are configured, and the Pocket shows a `world-lab-tool-upgrades` row with
  `world-lab-tool-upgrade-<fromToolId>` buttons only for owned source tools. The demo worlds define the base `hoe`
  (plant −1 energy), `watering-can` (water −1 energy) and `sickle` (+1 harvest) without `uses` (unlimited) and stay in the default `stack` mode, where
  Bram's errand grants the Hoe: the first planting costs 3 energy, the next after the hand-in costs 2. There is no
  general shop UI, starting tool or client-computed effect; tools can also be bought through NPC barter trades below
  (including coin-priced trades when a world configures `coins`). The Garden additionally offers copper upgrades that
  replace their base tools: `copper-hoe` (plant −2 energy, 60 coins from Hoe), `copper-watering-can` (water −2 energy,
  80 coins from Watering Can) and `copper-sickle` (+2 harvest, 100 coins from Sickle); the Plaza keeps only the base
  tools. A Chromium run verified the Pocket flow at 1400×1050 and 390×844: after acquiring a Hoe, the upgrade button
  `Upgrade Hoe to Copper Hoe for 60 coins` appeared and clicking it moved coins 199 → 139, replaced the tool, removed
  the button, and logged `upgraded Hoe to Copper Hoe for 60 coins`.
- **Trading:** any talkable NPC may configure `trades` (1..8 barter offers `{ id, label, give: { items?, coins? }, receive:
  { items?, tools?, coins? }, stock? }`; bounded items/counts/labels, receive tools must name configured world tools,
  optional `give.coins`/`receive.coins` integers 1..1e9 only when the world configures `coins`, give requires items and/or
  coins, receive requires items and/or tools and/or coins; optional per-player `stock` integer 1..1000, omitted =
  unlimited; malformed config fails `world-host: npc "<id>" trades ...`). `world:interest.npcs` carries `trades` only for NPCs with trades: `{ id, label }` plus
  `remaining: max(0, stock − count)` for stocked trades (computed per observer; absent for unlimited trades). When the
  focused talkable NPC has trades, `/lab/world` shows a **Trades** row (`world-lab-trades`, buttons
  `world-lab-trade-<id>` with the label, a `world-lab-trade-stock-<id>` chip showing `N left`/`Sold out` for stocked
  trades, and sold-out buttons disabled); the debug hook exposes `tradeFocus`. Clicking sends host-local
  `trade { npcId, tradeId }`; the host checks ids, session, NPC, trade, authoritative 2.5 m range, that the player does
  not already own a receive tool, that a stocked trade is not at its per-player limit, that the inventory covers every
  give item and that the balance covers `give.coins` — failures mutate nothing (`invalid_trade`, `not_joined`,
  `unknown_npc`, `unknown_trade`, `too_far`, `trade_already_owned`, `trade_out_of_stock`, `trade_cannot_afford`,
  `trade_not_enough_coins` "You don't have enough coins."; stock after ownership, item affordability before coin
  affordability). Success consumes the give items (deleting zero keys), subtracts `give.coins`, adds receive items,
  grants receive tools into `StoredPlayer.tools`, adds `receive.coins` (clamped at 1e9), increments the player's count
  by 1 for stocked trades only, returns `{ npcId, tradeId, label, at }`, broadcasts `world:event` `trade` (chat `<name> traded: <label>`) plus generic `player:action` `trade`, and
  leaves dialogue nodes/cursors, talk cooldown, energy, claims and quests untouched. There is no mute gate or extra
  cooldown; unlimited item trades repeat while affordable, stocked trades succeed at most `stock` times per player
  (separate per player), and tool trades are refused once owned. Completed counts live in the per-player host-local
  `StoredPlayer.tradeCounts` (validated on load; old saves load; persisted across restarts; never carried or cleared by
  soft exports/imports/portals; stale ids ignored; removing `stock` makes a trade unlimited again, lowering it can sell
  out immediately and raising it adds remaining). Results/events are unchanged and trades add no manifest fields. The
  demo gives **Pip** 18 trades — 15 seed trades for the 15-crop roster (4–30 coins each) plus
  Watering Can (2 carrots, stock 1), Sickle (2 turnips, stock 1) and Carrot (1 turnip, stock 2) — while the Watering Can
  costs 2 carrots; because Bram's errand rewards 2 carrots + the Hoe, the legacy loop is farm a turnip → hand it to Bram
  or exchange turnips for carrots with Pip (up to 2) → buy the Watering Can → farm faster → buy the Sickle. The current
  calendar demo starts both worlds at 30 coins so seeds can be bought before the first harvest.
- **Coins (optional currency):** a world may configure `coins: { starting?: integer 0..1000000000 }` (default 0; non-object
  or invalid fails `world-host: world "<worldId>" coins ...`); omitted means coin-free (the demo worlds enable
  `starting: 30` for the seed shop and shipping; omit the field for a coin-free world).
  Quest `reward.coins` (integer 1..1e9) and trade `give.coins`/`receive.coins` (1..1e9) are accepted only when the world
  configures `coins`; wrong bounds/coin-free violations fail `world-host: npc "<id>" quests[i].reward.coins ...` /
  `trades[i].give.coins ...` / `.receive.coins ...`. Balances live per player in optional host-local
  `StoredPlayer.coins` (integer 0..1e9; validated on load; old saves load; absent = configured starting; additions clamp
  at 1e9 and balances never go negative; never carried or cleared by soft exports/imports/portals; stale values ignored in
  coin-free worlds). Quest completion grants coins atomically with items/energy/tools (repeatable cycles included;
  reward views gain `reward.coins` only when configured); trades check coin affordability after item affordability
  (`trade_not_enough_coins`), then move coins with the give/receive sides; coin-free result/event shapes are unchanged.
  `world:interest.self.coins` appears only for coin worlds with the effective balance; `/lab/world` shows `Coins N`
  (`world-lab-coins`) and appends `N coins` to quest reward text (debug hook exposes `coins`). Manifests, `/worlds` and
  exports gain nothing. A browser run (starting 2 coins; Pip sells `Carrot (3 coins)` stock 2 and buys `Sell turnip (2
  coins)`) showed HUD `Coins 2`; buying with 2 coins was refused with "You don't have enough coins." (coins 2, stock
  `2 left`, inventory unchanged); selling a turnip gave `Coins 4`; buying a carrot gave `Coins 1`/stock `1 left`; another
  purchase at 1 coin was refused; selling the second turnip then buying gave `Coins 0` with the buy button
  `Sold out`/disabled. The save held `coins: 0` and `tradeCounts.pip["buy-carrot"] = 2`; after a real SIGTERM restart the
  client auto-reconnected with `Coins 0`, carrot ×2 and the sold-out button persisted. Screenshot:
  [images/one-game-world-lab-coins.png](images/one-game-world-lab-coins.png);
- **Needs-driven NPCs (utility AI):** an NPC may replace its fixed route/schedule with bounded `needs` (1..4: id, start,
  max, growthPerSecond, weight) and `activities` (1..8: id, activity label, route, utility, optional satisfies, relief,
  durationSeconds, optional weatherUtility/timeOfDayUtility/playerUtility), configured together and never with
  `schedule`; malformed config fails `world-host: npc "<id>" needs ...` / `... activities ...`, and every activity route
  is path-found at creation. `weatherUtility` maps configured weather ids to additive bonuses (±1000) and
  `timeOfDayUtility` maps `night`/`dawn`/`day`/`dusk` to additive bonuses (±1000); each requires the matching environment
  config, and bad keys or values fail startup. `playerUtility` is `{ radius, near?, alone? }` (radius 0.5..32; near/alone
  ±1000; at least one bonus) and adds `near` when any connected player is within `radius` of that activity's snapped
  route start, else `alone`; presence comes from authoritative host player positions at the choice instant, and bad
  values fail startup. Optional `utilityRandomness` (`{ jitter?, seed? }`, requires needs+activities; jitter finite 0..1000
  default 0, seed integer 0..2147483647 default 0; unknown fields dropped; resolved only when configured) adds seeded
  random weighting; malformed config fails `world-host: npc "<id>" utilityRandomness ...` (`must be an object`, `.jitter
  must be a finite number between 0 and 1000`, `.seed must be an integer between 0 and 2147483647`, or `requires needs and
  activities on the same NPC`). Each runner's needs start from saved `WorldSave.npcNeeds[npcId][needId]` values when present
  (finite, clamped to `0..max`), otherwise from `start`. Each tick needs grow (clamped at max); the NPC picks the activity
  maximizing `utility + satisfiedNeed × needWeight + weatherUtility[currentWeather] + timeOfDayUtility[currentPhase] +
  presenceBonus` (missing entries and worlds without environment contribute 0; ties keep config order). Without
  `utilityRandomness` or with `jitter === 0` the choice is deterministic and consumes no draws. With `jitter > 0` each
  decision adds an independent uniform offset in `[-jitter, +jitter]` to every activity score after those terms
  (`(utilityRandomUnit(seed, drawBase + index) * 2 - 1) * jitter`, one draw per activity in config order; `drawBase`
  advances by `activities.length` after each choice), then picks the highest resulting score (exact ties keep config
  order); `utilityRandomUnit` is a pure 32-bit MurmurHash3-style mix returning `[0, 1)` from `(seed, drawIndex)`.
  Draws are consumed by the initial choice at creation and by every activity-boundary choice, including single-activity
  NPCs. The NPC walks
  that activity's route for its duration using the NPC's `loop`, then applies `relief` to the satisfied need (clamped
  0..max) and re-scores, resetting to the next activity's route start on the switch tick (no movement that tick, no
  leftover time, at most one switch per tick). Scoring runs only at creation and activity boundaries with the clock at
  that instant, so weather/phase changes and players joining, leaving or moving do not interrupt the running activity;
  they apply at the next choice. **Need values persist:** raw values are mirrored to `WorldSave.npcNeeds` after creation
  and every tick and saved with the existing ~1 s throttle; the optional field is validated on load (plain
  npcId→needId→finite 0..10000 map; old saves without it load; worlds with no utility NPCs omit it) and is host-local —
  not in soft exports/imports, portal tickets, `/worlds` or the signed manifest. Seeded random utility NPCs also mirror
  their consumed draw counters to optional `WorldSave.npcUtilityDraws` (`npcId → integer 0..1e9`, validated on load, old
  saves load, absent unless at least one `jitter > 0` NPC has draws; when present it has one entry per `jitter > 0`
  utility NPC; removing randomness or the NPC drops the key). On restart saved needs and draw counters are restored
  (clamped to the current max; unknown ids ignored; new ids use `start`) and the initial activity is re-scored from them
  at the current clock, re-entering that activity's route start with a full duration; active activity id, remaining timer
  and pose are still ephemeral, so restart may re-pick the activity and resets the pose to its route start. The wire
  shape adds only optional `world:interest.npcs[].needs` (`[{ id, value, max }]`, utility NPCs only, config order,
  current raw values, read-only display data for the HUD); `activity` still reports the current label and
  x/z/yaw/speed stay host-authoritative, and `/lab/world` renders a needs row under such NPCs (e.g. `work 4/100 · rest
  26/100`). Seed, jitter and draw counters are host-only and never sent to clients; restarting with the saved counter
  continues the seeded sequence (changing `seed` continues at the existing index; jitter 0 consumes none). The demo
  **Tilly** (gardener, speed 1.4) starts resting at `(2.5, 6.5)` and in clear daytime cycles resting 8 s → strolling a
  three-point route 12 s → tending at `(-4.5, 1.5)` 10 s, repeating as her rest/work needs change; her modifiers (tend
  rain −10/heat −2/night −6, rest rain +12/heat +2/night +12, stroll rain −12/heat −3/night −8) bias her to rest in
  rain, heat and at night, and her player preferences (tend radius 4/near +6 — an audience at the patch; rest radius
  5/near −12 — shy about resting while watched) bias her toward tending when someone is at the patch and away from
  resting when someone is at the rest spot; the HUD lists e.g. `Tilly gardener · strolling` and a needs row under her
  (e.g. `work 5/100 · rest 2/100`). The model is deterministic by default and bounded: weather/day-night and
  player-presence modifiers, persisted need values and the needs HUD exist, and optional host-config `utilityRandomness`
  adds seeded random weighting with persisted draw counters; there is no per-player identity weighting,
  moving-platform/other dynamic-obstacle replanning or LLM/decision-provider integration (connected-player avoidance
  exists via `npcPlayerAvoidance`, below).
- **Crowd separation:** a world may set optional `npcSeparation` (`{ radius?, strength? }`: radius finite 0.5..5 default
  1.5, strength finite 0..1 default 0.5; unknown fields dropped; resolved only when configured; malformed fails
  `world-host: world "<id>" npcSeparation must be an object` / `.radius must be a finite number between 0.5 and 5` /
  `.strength must be a finite number between 0 and 1`). After each NPC tick (after all movement/resets, before interest)
  every unordered NPC pair closer than `radius` is nudged apart: both moving (`!stopped && !done && speed > 0`) → each
  moves half of `(radius - dist) * strength` along the pair normal; only one moving → it takes the full push; two
  stationary NPCs stay; an exact overlap uses a deterministic pair-index direction. Pushes are accepted only on walkable
  grid cells (grid bounds + collision padding), else an X-only then Z-only slide from the old position is tried, else the
  NPC stays. Only `follower.state.x/z` change — routes, targets, activity/schedule/utility state, yaw/speed and players
  are untouched, so there is no repathing, teleport or hiding through separation (optional `npcPlayerAvoidance` handles
  connected-player avoidance below); host-local only (`/worlds`, manifest,
  saves, exports and interest shapes unchanged; interest simply carries the nudged authoritative x/z). Demo worlds
  configure none. Browser run: two identical-route `twin-a`/`twin-b` walkers stayed 1.798–1.859 m apart (avg 1.819, 107
  samples) with `npcSeparation: { radius: 1.8, strength: 1 }`, vs distance 0 for all 107 samples without it; `/worlds`
  exposed nothing. Screenshots: [images/one-game-world-lab-crowd-separation.png](images/one-game-world-lab-crowd-separation.png)
  and [images/one-game-world-lab-crowd-separation-baseline.png](images/one-game-world-lab-crowd-separation-baseline.png).
- **NPC player avoidance (dynamic replanning):** a world may set optional `npcPlayerAvoidance` (`{ radius? }`: finite
  0.5..5 default 1.2; unknown fields dropped; resolved only when configured; malformed fails `world-host: world "<id>"
  npcPlayerAvoidance must be an object` / `.radius must be a finite number between 0.5 and 5`). Before a walking NPC moves
  toward its current target waypoint, the host checks every **connected** session with a stored player (offline/stored
  players do not block): a player at or within `radius` of the closed segment current position → target blocks the leg.
  When blocked, the host builds a temporary same-bounds/same-padding `NavigationGrid` with the static obstacles plus one
  square player box of half-size `radius` per connected player and A*-plans a detour from the current position to the
  same target. A detour is used only when it keeps at least `radius` clearance from every player; if none exists (target
  or own cell blocked, or no route around all players) the NPC waits — no movement that tick, `speed: 0`, path/target/yaw
  kept. Once clear, the normal leg is rebuilt from the current position to the same target on the static grid (an active
  detour is kept if the straight leg would bend back inside `radius`, retried later) and the NPC resumes; a detour always
  ends at the exact target waypoint so waypoint/target/loop transitions are unchanged. `playerAvoiding` is ephemeral and
  reset by schedule/utility resets; timers and needs keep advancing while waiting; `npcSeparation` still runs after the
  tick. Only the follower path/state changes — waypoints, target index, config, saves, events and interest shapes are
  untouched (interest carries the nudged authoritative x/z and held speed 0). Players are not moved or blocked, and
  clients cannot steer NPCs beyond their own authoritative position. Demo worlds configure none. Browser run: a Garden
  walker on `(-5,8) → (-5,-4)` at 1.0 u/s with the player standing at `(-4.5,0)` on its snapped path — without avoidance
  it passed 0.204 m from the player with no sideways deviation and reached its end waypoint; with
  `npcPlayerAvoidance: { radius: 1.2 }` it deviated up to 2.0 m sideways, kept **1.205 m** minimum distance while passing
  and reached/stopped at the end waypoint (165 samples; `/worlds` exposed no avoidance config). Screenshots:
  [images/one-game-world-lab-npc-avoidance.png](images/one-game-world-lab-npc-avoidance.png) and
  [images/one-game-world-lab-npc-avoidance-baseline.png](images/one-game-world-lab-npc-avoidance-baseline.png).
- **Game HUD and menu:** `/lab/world` is a game HUD and opens with **no query string required** (remembered host/world,
  local default `http://127.0.0.1:4200`, Garden preferred). Top-left: profile chip + **Friends** button, which opens a
  left drawer with invite link, mutual friends, in-range follow/mute and the host-local private
  friends/blocks/groups/reports. Top-centre: environment + season chips. Top-right: **Menu** and **Close** (Close leaves
  for `/play`; the global bottom tab bar is hidden on this screen). Right: Nearby (players, NPCs/needs, world features).
  Bottom-left: **Pocket** (items, energy bar/readout, tools, coins, Seed). Bottom-centre: interaction-hint chip +
  contextual card (Garden plots/actions, or dialogue/choices/trades). Bottom-right: **Chat** with emotes, auto-scrolling
  log and input (collapsible on desktop, sheet on mobile). The **Menu** modal has **World & travel** (one-click destination
  cards for the other worlds on this host + portal Travel button + expandable other-host discovery), **How to play**,
  **Settings** (low-power/performance telemetry) and **Lab tools** (host/connect/worlds/manifest/avatar status/lab links),
  plus Friends & social, Home and Close world lab in its footer. Escape closes the menu/drawer/sheets; movement keys are
  ignored while the menu or drawer is open. The tree switches at 1024 px (`world-lab-hud-desktop` / `world-lab-hud-mobile`)
  so test hooks stay unique. On mobile the Pocket/action stack sits above the touch controls, Chat and Nearby open from
  top-bar buttons, and the Garden card appears when a plot is focused. `?host=`/`?world=` remain optional deep links
  (invites); world choice and travel are in-game UI.
- **Performance and low-power rendering:** `/lab/world` has a `world-lab-performance` section in the Menu's **Settings**
  tab with a **Low-power mode** checkbox (`world-lab-low-power`) and a live readout (`world-lab-perf`, e.g. `30 fps · 114 draws · 151 instances ·
  scale 0.52 · 721×515`). `Scene.View.onFrame` writes fps/draws/instances/renderScale/dpr/backing size/frame/sim/render
  timing into a ref at display rate; React only copies a summary at 2 Hz, so telemetry adds no per-frame rerenders.
  The debug hook exposes `lowPower` and `perf`. Medium quality (`Scene.quality.medium`) is the fine-pointer desktop
  default; low-power uses `Scene.quality.low` plus a **30 fps cap** and dynamic resolution scaling 0.5–1
  (`frameMs: 24`). Coarse-pointer or narrow (<768 px) viewports start in low-power; the user's choice is stored in
  `localStorage` (`creaton.worldLab.lowPower`) and survives reload. Measured in Chromium/WebGPU against a demo-like
  Garden (4 NPCs, 8 props, 114 draws, 151 instances): desktop medium 60.3 fps at 1400×1000 (18.2 ms frame, 868 ms join,
  21.8 MB JS heap, 51 resources / ~2.06 MB); low-power on the same page 30.1 fps with 592×423 backing (0.42× dynamic
  scale, ~18% of pixels, 24.1 MB heap); mobile 390×844 DPR2 touch defaulted to low-power at 30.1 fps / 244×528 backing
  / 17.3 MB heap with touch controls; 4× CPU throttling medium ~61 fps (GPU-bound, ~1 ms sim) and low-power ~30.2 fps.
  Reload kept low-power enabled. **With the Quaternius nature pack** (45 garden props; 8 textured GLBs; 1.50 MB), the
  same lab measured desktop medium **59.9–60.2 fps** at 1400×1050 (116 draws / 203–211 instances, 25.2 MB heap, join
  742 ms, scene ready 837 ms, 63 resources / **3.36 MB** initial transfer) and mobile 390×844 DPR2 touch defaulting to
  low-power at **30 fps** / 253×547 backing / 19.5 MB heap (join 872 ms, scene ready 923 ms, 64 resources / 3.38 MB),
  with no WebGPU or scene error. Working budgets: join ≤3 s, initial transfer **≤4 MB** (3.36 MB measured after the
  nature pack; the earlier 8-prop scene was ~2.06 MB), desktop-medium ≥50 fps, low-power/mobile ≥28 fps, JS heap
  ≤40 MB, low-power backing ≤~35% of desktop pixels. Physical iOS/Android/low-end GPUs, long sessions and larger
  worlds are still unmeasured.
- **Host restart / auto-reconnect:** if the room closes unexpectedly (for example the host is restarted), `/lab/world`
  keeps the selected world, shows `Connection lost — waiting for the host…` plus a `world-lab-reconnecting` notice and a
  `world-lab-reconnect-now` Retry button, and probes the same host's `/worlds` about once a second. Once the host answers
  again it runs a normal join (signed session proof, same world/shard), clears the notice and re-syncs position, claim,
  crop, inventory and energy from host state; persisted host state survives the restart. Intentional world switches and
  the cross-host travel flow do not trigger reconnect because the effect cleanup cancels the old room first. Reconnect
  reuses the previously verified world entry and still performs the normal authenticated join; if the host's
  ruleset/config changed, the join fails and a page refresh re-discovers/verifies worlds.
- **Touch controls:** on coarse-pointer devices (phones/tablets) or narrow viewports (<768px) `/lab/world` renders a
  bottom-left D-pad (forward/back/left/right) and bottom-right **Jump** / **E** buttons anchored above the bottom safe
  area (the global tab bar is hidden on `/lab/world`) (`world-touch-controls`,
  `world-touch-forward`/`-back`/`-left`/`-right`/`-jump`/`-interact`, with accessible labels). Held direction buttons feed
  the same `keysRef` codes as WASD and release on pointerup/cancel/lost-capture (pointer capture keeps a drifting finger
  from sticking a key); Jump/Interact set the same one-shot refs as Space/E. The mobile Pocket/action stack sits above
  the controls, controls have `touch-action: none`, and fine-pointer desktop at 1400px renders none of them. No gamepad
  remapping, click-to-move or target picking yet.
- Remote positions, height and yaw are interpolated toward each 10 Hz interest update at display rate (exponential
  smoothing; large corrections snap), so remote motion no longer snaps at the tick rate.
- **Host NPCs, schedules and scripted dialogue:** the runtime simulates configured NPC routes with the shared
  `NavigationGrid`/`PathFollower`, optionally following a contiguous timed `schedule` of activity segments keyed by the
  persisted world clock, and sends every observer `world:interest.npcs` (`id`, `name`, `kind`, `avatar`, `x`, `z`, `yaw`,
  current `speed`, `talkable`, `activity`). On a segment change the host resets the NPC to that segment's start; an
  active one-point segment stands still. `/lab/world` preloads the five original HM-inspired character GLBs
  (`farmer.glb`, `wren.glb`, `pip.glb`, `bram.glb`, `tilly.glb`) and the four original animal GLBs
  (`animals/dog.glb`, `hen.glb`, `cow.glb`, `sheep.glb`), and renders each host NPC with its demo-cast rig when the
  id is known (`guide`→Wren, `pip`→Pip, `bram`→Bram, `moss`/`tilly`→Tilly, `biscuit`→dog, `nutmeg`→hen,
  `clover`→cow, `poppy`→sheep), otherwise the host `avatar` hint (`wren` default, `gardener`→Tilly,
  `merchant`→Pip, `dog`/`hen`/`cow`/`sheep`→their own rig; fallback chain: cast rig → hinted rig → Wren → farmer → box).
  Animal rigs request only the guaranteed `Idle`/`Walk` clips; a missing `Run` plays `Walk` and any other missing
  state plays `Idle`, so they never fail the whole avatar load and fall back to a villager.
  Players use `farmer.glb` with `sprout.glb` and box fallbacks. The debug hook reports `npcAvatars`
  (`bram`, `cow`, `dog`, `hen`, `pip`, `sheep`, `tilly`, `wren`), each NPC's host `avatar` and the `rig` actually drawn. The client interpolates
  their transforms, animates from the host-reported speed (`Walk` when moving, `Idle`
  when stopped) and lists them with their
  current `activity` under **Host NPCs** in the Players panel (`world-lab-npcs`, e.g. `Guide guide · greeting`). A
  Garden plot in range keeps priority (Biscuit's side-yard loop is kept clear of plot focus, guarded by the host
  tests); otherwise the client
  uses the shared `findNearestTalkableNpc`/`NPC_TALK_RANGE` (2.5 m) helper to prompt `E — Talk to <name>` for the
  nearest talkable NPC, skipping silent walkers. Pressing E sends host-local `talk { npcId }`; the host re-checks the
  actor's authoritative distance, dialogue presence, mute state and a 250 ms per-session cooldown. Success returns the
  selected line and broadcasts `npc:talk` to **every** client, so the speaker and observers see it in the chat log and
  the HUD dialogue line (`world-lab-dialogue`); the generic `player:action` for `talk` plays `Use`. Each NPC also has
  optional **contextual dialogue rules** evaluated host-side at talk time against authoritative state: active schedule
  activity, player inventory count (`hasItem`/`minCount`) and/or gardening energy bounds (`minEnergy`/`maxEnergy`, only
  when energy is enabled). The first matching rule in config order supplies the lines; otherwise the base `dialogue`
  applies. Switching line pool starts at line 0; repeated talks cycle/wrap within that pool; returning to an earlier
  pool restarts it. Cursors/cooldown are session-ephemeral and reset on reconnect; client payloads other than `npcId`
  never affect selection. Optional host-configured **dialogue trees** replace line/rule dialogue for an NPC with a
  branching conversation: `talk { npcId }` (E) starts at the tree's `start`; the host returns the node text plus up to
  four configured `choices` (`{ id, label }`) and broadcasts them in the same `npc:talk` event. `/lab/world` renders the
  choices as buttons under the dialogue line (`world-lab-dialogue-choices`, `world-lab-dialogue-choice-<id>`), only on
  the speaker's client; clicking one sends `talk { npcId, choiceId }`. The host validates the choice against that
  player's current node (never a client node id), enforces the same range/mute/250 ms cooldown (checked before the node
  advances), and updates the per-session/per-NPC active node. With world-level `filterDialogueChoices: true` (optional
  boolean, default false; non-boolean fails `world-host: world "<worldId>" filterDialogueChoices must be a boolean`), the
  host also computes the speaking player's **available choices** at each node and returns/broadcasts only those:
  non-effect choices always remain; `acceptQuest` only when it would activate (no status, or `done` + `repeatable`) and
  its prerequisite (if any) is `done`; `completeQuest` only when the quest is `active`, not past a timed deadline, and every required stack of the
  CURRENT hand-in is present (multi-objective and sequential-step aware). Hidden choices render no buttons; a direct `choiceId` for a configured-but-unavailable
  choice fails `unknown_dialogue_choice` before the cooldown, effects, mutation or node advance; the active node is still
  stored, so a node with all choices hidden returns `choices: []` and a later bare talk restarts at `start`. With the
  flag off, every configured choice is returned and legacy `quest_locked` / `quest_not_active` / `quest_not_ready` codes
  apply; filtering is derived host-side from quest/inventory state and needs no client or wire-shape change (save,
  manifest and `/worlds` untouched). Terminal nodes (no choices) hide the buttons and clear the
  active node, so the next E restarts at `start`; observers see every line but never the buttons. Tree state is
  ephemeral and not saved or exported. Tree choices may also carry host-config **quest effects**: `acceptQuest` starts a
  fetch quest and `completeQuest` hands it in. A quest's `need` is either the legacy single-item `{ item, count }` or a
  multi-objective `{ items: { <item>: count, ... } }` (1..4 stacks, trimmed unique keys, integer counts 1..1000; forms not
  combinable; bad config fails `world-host: npc "<id>" quests[i].need ...`); both resolve to ordered stacks. Completion
  requires an `active` status and **every** required stack in the inventory (all-or-nothing — a partial set is refused),
  consumes all required stacks, grants configured item/energy/tool rewards plus `coins` when configured (energy clamped
  to max, coins clamped at 1e9), and fails atomically
  (`quest_not_active` / `quest_expired` / `quest_not_ready`) without moving the node or consuming anything (the 250 ms
  cooldown is checked after eligibility and before mutation). A quest may also set `repeatable: true` (optional boolean, default false;
  non-boolean fails `world-host: npc "<id>" quests[i].repeatable must be a boolean`): after it is `done`, a later accept
  re-activates it (`done → active`) and each completion grants its rewards again; active accepts and done non-repeatable
  accepts stay idempotent, and every activating accept (including a repeatable re-accept) re-runs the prerequisite gate.
  A completed repeatable quest must be re-accepted before another hand-in (`That errand is already complete.`
  otherwise). A quest may also set `timeLimitSeconds` (optional integer 1..86400; invalid values fail `world-host: npc
  "<id>" quests[i].timeLimitSeconds must be an integer between 1 and 86400`): accepting records a per-player host-local
  timer in `StoredPlayer.questAcceptedAt` (`npcId → questId → epoch seconds`, validated, never exported/imported/portalled;
  repeatable re-accept overwrites it, completion clears it, untimed quests write none). An overdue active timed quest
  fails hand-in with `quest_expired` (`That errand has expired.`) before item checks/cooldown and without mutation, and
  on every host tick each stored player's overdue active timed quest (online or offline) loses its status and timer and
  broadcasts a `quest` event with `status: "expired"` (`<player> expired “<title>”` in chat) with no reward/inventory/
  energy/tool/claim/dialogue change; done timed quests never expire, expired quests can be accepted again with a fresh
  timer, expiry of a prerequisite removes its status (new dependents lock as usual; active/done dependents unaffected),
  and a missing timer on an active timed quest is initialized to the tick's `now` (full timer). A quest may also set
  `steps` (optional ordered intermediate hand-ins, 1..7 entries, each `{ need, reward?, line? }` using the same
  single/multi-item need rules, optional `reward` with the same validated shape/rules as the final `reward`, and optional
  `line` a trimmed non-empty response line ≤280 chars; unknown fields are dropped). Invalid values fail `world-host: npc
  "<id>" quests[i].steps must be an array`, `...steps must contain between 1 and 7 entries`, `...steps[j] must be an
  object`, the shared `...steps[j].need ...` errors, `...steps[j].line must be a string` / `be a non-empty string` / `be
  at most 280 characters`, or `...steps[j].reward ...` with the quest reward wording (`must be an object`, `must supply
  items, energy, tools or coins`, etc.). `need` stays the final hand-in; every activating accept (first accept,
  repeatable or expired re-accept) clears stored progress and starts at step 1. The current requirement is the next
  intermediate step while any remain, otherwise `need`. Checked against that current requirement, a hand-in is
  all-or-nothing (`quest_not_ready` when short); after the cooldown an intermediate hand-in consumes only the current
  step's stacks, increments the host-local `StoredPlayer.questSteps` counter (`npcId → questId → integer 0..7`, validated,
  never exported/imported/portalled), and if that step configures `reward` grants it with the same item → energy (clamped
  to max) → tools (deduped, uses refilled, equip selection updated) → coins (clamped) handling as a completion reward
  (steps without `reward` grant nothing); the quest stays active with its timed deadline unchanged. If the step
  configures `line`, that text replaces the destination node's text as the `npc:talk` `line` and talk result `line` for
  the speaker and observers, while `nodeId`, the stored active node and the offered/filtered choices still follow the
  configured destination node; steps without `line` keep the node text. It returns `quest: { npcId, questId, status:
  "progress", step, stepCount }`, broadcasts `world:event` `quest` with `status: "progress"` plus `step` (1-based step
  just completed) and `stepCount` (`steps.length + 1`), and chat renders the NPC line plus `<player> advanced “<title>”
  (n/m)`. Only the final `need` hand-in completes the quest, grants the final reward and clears the timer and step
  counter. A hand-in adds `quest: { npcId,
  questId, status }` (plus `step`/`stepCount` for progress) to the tree result and broadcasts `world:event` `quest` after
  `npc:talk` (`accepted`/`progress`/`completed`, rendered in chat as `<player> accepted “<title>”`, `advanced “<title>”
  (n/m)` and `completed “<title>”`); expiry events render `expired “<title>”`. Quest rewards may also include `tools` (configured tool ids), which are granted
  permanently to the player on completion. Quest progress is per player, persisted as `StoredPlayer.quests`
  (`npcId → questId → active|done`), plus the host-local `questAcceptedAt` timer and `questSteps` step maps, and excluded
  from exports/portals. When any NPC configures quests,
  `world:interest.self.quests` lists the player's stored-status quests: single-stack quests keep the legacy
  `item`/`count`/`have` fields, while multi-objective quests carry `items: [{ item, count, have }, ...]` in config order
  and omit those legacy fields (each `have` capped at its `count`). Repeatable quests additionally carry
  `repeatable: true` (omitted for non-repeatable rows), and active timed quests carry `expiresAt` (`acceptedAt +
  timeLimitSeconds`, host epoch seconds) plus `remainingSeconds` (`max(0, expiresAt − now)`, fresh per snapshot; omitted
  for untimed/done/unaccepted rows). Active rows of quests with `steps` show the current step's need as their need display
  (single `item`/`count`/`have` or multi-stack `items[]`; the shape can change between steps) and carry `step` (1-based
  current hand-in) and `stepCount` (`steps.length + 1`); done stepped rows show the final `need` and omit both step
  fields. `/lab/world` shows a **Quests** tracker in the left column (mobile: the middle column) (`world-lab-quests`,
  `world-lab-quest-<npcId>-<questId>`) with `title — item have/count · reward ...` for single-stack quests and
  `title — carrot have/2 · turnip have/1 · reward ...` for multi-objective ones while active, and `✓ title` when done;
  repeatable rows append a `↻` marker after the title, active stepped rows prefix the need with `Step N/M · `, and
  active timed rows append a countdown (`· Ns left`, ceil of `remainingSeconds`), and the tracker header reports
  `N active` (e.g. `QUESTS | 1 active | …`). Quest saves keep the same
  `StoredPlayer.quests` status map plus the host-local `questAcceptedAt` timer and `questSteps` progress maps;
  multi-objective, repeatable, timed and sequential quests add nothing to manifests, `/worlds` or exports. A quest can declare a host-config **prerequisite** `requires: { npcId,
  questId }` pointing at another quest on the same or another villager in the same world (the dependency graph is
  validated acyclic at startup). When an accept would newly activate a quest whose prerequisite is not `done` for that
  player, the talk fails with `quest_locked` (`Finish the earlier errand first.`) and does not mutate state, advance the
  node, emit events or stamp the cooldown; once the prerequisite is done, accept succeeds. Already-active accepts and
  done non-repeatable accepts stay idempotent (a repeatable quest re-accepts from done under the same gate); completion
  is unaffected; locked quests are not listed in interest until accepted. The demo world
  has five villagers: **Guide** (Wren; greeting/patrolling schedule, base lines and low-energy/turnip/patrolling rules),
  **Moss** the gardener (avatar `gardener`, stationary at (6.5, 6), `tending`, carrot rule), **Pip** the merchant
  (avatar `merchant`, stationary at (11.5, 1.5), `trading`, tomato rule, 15 seed trades for the crop roster and three
  stock-limited barter trades — Watering Can for 2 carrots (stock 1), Sickle for 2 turnips (stock 1) and Carrot for 1
  turnip (stock 2)), **Bram** the elder
  (host avatar hint `wren` but drawn with the Bram rig, stationary at (3.5, 1.5), a dialogue tree with `Bram's Turnip
  Errand`: bring 1 turnip for 2 carrots and the **Hoe** tool, repeatable — accept and hand in again for 2 carrots each
  cycle; choice filtering hides the hand-in until the errand is active and the turnip is held) and **Tilly** the gardener (avatar `gardener`, needs-driven
  utility AI cycling resting at (2.5, 6.5) → strolling → tending at (-4.5, 1.5) in clear daytime, preferring rest in
  rain/heat/night via weather/time modifiers, liking an audience within 4 m of the tend patch and being shy about
  resting within 5 m of the rest spot via player-presence modifiers, one talk line). Routes, collision, schedules and
  dialogue are host config; NPCs do not block players, only utility need values are persisted (`WorldSave.npcNeeds`) and
  none of them are in the signed manifest. The Garden additionally has four original animals made with the same
  NPC mechanics: **Biscuit** the dog (talkable; six action lines; his first talk per host day adds real friendship
  points; side-yard loop clear of crop plots), and silent ambient **Nutmeg** (hen, coop), **Clover** (cow, barn) and
  **Poppy** (sheep, meadow). They have no trades, quests or utility needs; the three silent animals reject talk with
  `npc_no_dialogue` and stay at 0/5 hearts. The Plaza stays human-only.
- **Scene composition:** host `/worlds` may advertise decorative `scene.props` (validated assets in the shared
  `SCENE_ASSET_FILES` table in `@creaton/game-play`: the original HM-inspired keys `hm-oak`, `hm-pine`, `hm-bush`,
  `hm-flower-bush`, `hm-flowers`, `hm-grass`, `hm-rock`, `hm-mushroom`, `hm-reeds`, `hm-lilypad`, `hm-farmhouse`,
  `hm-barn`, `hm-chicken-coop`, `hm-shipping-bin`, `hm-windmill`, `hm-village-store`, plus the older `tree`,
  `cafe-set`, `well`, `bench`, `lantern`, `fence`, `oak-tree`, `pine-tree`, `bush`, `flower-bush`, `flowers`, `grass`,
  `rock`, `mushroom`; x/z/yaw/scale). `/lab/world` loads each GLB by catalogue key, cached by asset, composes parts
  under the prop's yaw/uniform scale (`scene-props.ts`, 5 pure helper tests), spawns them as scenery and clears them
  when the world changes. A missing asset records a `scene.error` and never blocks joining. Scene is unsigned
  presentation, not in `manifest.gameplay`: it derives no collision, so demo host configs declare matching collision
  separately. The demo now places **54 Plaza / 58 Garden props**: 47 HM nature props each (4 oaks, 4 pines, 4 rocks,
  6 bushes, 5 flowering bushes, 7 flower clumps, 12 tall grass clumps, 5 mushroom clusters), the village store at
  (5.2, -2.8) in the Plaza and the farmhouse (0, -14), barn (14.5, -15.2), chicken coop (-14.5, -14.5), shipping bin
  (9.8, 0) and windmill (0, -20) in the Garden, plus the older well/bench/lantern/fences. Matching collision is
  **7 Plaza / 11 Garden boxes and 14 circles per world** (12 HM tree/boulder circles + well + lantern; building boxes
  come from manifest footprints padded a few centimetres). A tiled **meadow** ground layer adds
  `hm/ground/meadow.png` and four merged batches of instanced `hm/nature/grass-tuft.glb` (1,035 tufts at 1.3 m desktop;
  533 at 1.85 m mobile low-power), cut around plots, collision and spawn; the hook exposes
  `meadow: { count, spacing, batches, source, geometries }`. The HM-inspired packs are original procedural work
  (crops 19 GLBs/51,705 tris, nature 12 GLBs/8,663 tris, buildings 6 GLBs/30,951 tris, characters 5 GLBs/38,282 tris;
  42 GLBs/129,601 tris/10.4 MB/66 previews; Khronos glTF-Validator 0 errors/0 warnings; generators and provenance
  notes are under `scripts/world-assets/hm-*`). The older **homestead pack** (4 GLBs, 2,274 tris, 149.6 KB,
  5 previews) and **Quaternius nature pack** (8 GLBs, 14,783 tris, 20,809 verts, 1,500,392 bytes, 12 embedded 512px
  base-colour textures, 9 previews; CC0) remain in the catalogue for compatibility and as the textured-import test.
- **Crop visuals:** for every crop in `world:interest.plots`, `/lab/world` fetches
  `/world-assets/hm/crops/crop-<id>.glb` on demand, splits its five `<Crop>_Stage_N` nodes from the GLB node names
  and draws the selected stage's parts at the plot origin (position re-centered from the atlas X offsets -1.6..1.6;
  1.35× scale for the 12 m camera). `world/crop-visuals.ts` maps host state to atlas stage — dry stage 0 → stage 1
  (sprout), watered stage 0 → stage 2, host stage 1 → stage 3, stage 2 → stage 4, stage 3 → stage 5
  (harvest-ready) — and the plot signature includes watered, stage, days, harvests and the atlas load epoch, so the
  crop re-renders on change without touching unchanged plots. Unknown/failed atlases keep the earlier colored boxes
  and record an error; the hook exposes `cropAssets: { loaded, pending, errors }` and
  `cropVisuals: [{ plotId, crop, hostStage, visualStage, mode: "atlas" | "marker", parts }]`. The three pure helpers
  are tested in `gameweb/tests/world-crop-visuals.one.test.ts`. A fast-calendar browser run (`12 s/day`, desktop
  1400×1000 + mobile 390×844) grew turnip, carrot and strawberry from planted through all five atlas stages
  (host stages 0→3; visual stages 1–5, 7–16 parts, `mode: "atlas"`), harvested one of each (strawberry regrew with
  `harvests: 1`), stopped at `z ≈ -11.02` against the farmhouse box, loaded 58 props / 283 entities / 17 assets with
  `scene.error: null`, and joined with `avatar: "farmer"`, `npcAvatar: "hm-villagers"` and the five cast rigs. No
  page/console/asset error; only the pre-existing missing `/favicon.ico`. Human visual sign-off remains pending.

Integration evidence (two Chromium/WebGPU clients against a live host with one test box obstacle):

- a **game HUD audit** opened `/lab/world` with **no query string** on two desktop clients (1400×1050, 1280×900) and a
  390×844 touch mobile. Both desktops auto-connected to `Claim Garden` at `http://127.0.0.1:4200`; at 1400/1280/1024
  there was no page scroll and no overlapping panel: Chat bottom-right (`1064..1384 × 828..1034` at 1400), Pocket
  bottom-left, Garden card bottom-centre, Nearby right column, profile+Friends top-left, Menu+Close top-right, app tab
  bar absent. Chat/emote crossed both ways; Friends opened the drawer with invite + private social; Menu tabs showed
  World & travel, How to play, Settings (low power + telemetry) and Lab tools (host/worlds/manifest/avatar status);
  Escape closed both overlays. **Portal travel** in the menu went Garden → Plaza ("Arrived in Creaton Plaza — soft
  profile imported"; Garden controls gone, World features shown) and back to Garden with the other player still there.
  **Close** navigated a test client to `/play`. At 390×844 the compact HUD mounted, Pocket sat above the touch controls
  (bottom 656 vs controls top 672), Chat opened as a sheet and delivered a message to the desktop client, Nearby opened
  from its pill, and the menu/friends drawer worked. Re-ran on the new HUD with all green: timed quests, crop pests,
  stock-limited trades and dialogue-choice filtering. Screenshots:
  [images/one-game-world-lab-hud-desktop.png](images/one-game-world-lab-hud-desktop.png),
  [images/one-game-world-lab-hud-menu.png](images/one-game-world-lab-hud-menu.png),
  [images/one-game-world-lab-hud-social.png](images/one-game-world-lab-hud-social.png),
  [images/one-game-world-lab-hud-mobile.png](images/one-game-world-lab-hud-mobile.png),
  [images/one-game-world-lab-hud-mobile-chat.png](images/one-game-world-lab-hud-mobile-chat.png);
- the host `/worlds` response advertised `collision.boxes` (1), `boundsHalfExtent: 24`, `playerRadius: 0.38` and the
  manifest carried the same values plus `spawn` under signed `gameplay`; the client test hook reported
  `gameplaySource: "manifest"`; the clients each loaded the five-clip sprout and saw the other's avatar;
- walking into the advertised box stopped both prediction and server acceptance at the boundary (`predicted x 1.62`,
  server `x 1.6`, `collided` true) — the host enforces the obstacle the client predicts;
- `Walk`/`Run`/`Jump` states and clips, camera orbit (yaw 0 → −0.64), remote `Walk` → `Idle`, chat delivery and
  walk prediction/server reconciliation (predicted z −1.56 vs server −1.6) all passed; during a jump the host
  reported `self.y = 0.45` and the observer saw the remote `Jump` clip with interpolated `y = 0.17`, then landing;
- an **E-only Garden loop** at plot-2 from spawn (prompt `E — Claim plot`) claimed, planted, watered, observed the
  growing prompt/error, waited for stage 3 and harvested; the observer saw the claim/crop sync and replayed `Use` on the
  remote avatar from the host action event;
- a **multi-crop run** selected carrot in the Seed selector, claimed/planted/watered/harvested only with E: the rows went
  `carrot stage 0` → `carrot stage 1` → `carrot stage 3`, prompts became `Water carrot`/`Harvest carrot`, the Pocket
  showed `carrot × 1`, and `serverSelf.inventory` was `{ carrot: 1 }`; the garden button and avatar regressions passed;
- a **host-NPC run** with two clients in the plaza saw the same `Guide` (1.6 u/s route prepared around the test box):
  both clients rendered `Walk` with `speed 1.6`, movement exceeded 0.6 m, their interest targets were identical
  (`targetDelta 0`, render delta 0.02), the HUD showed `Guide guide` with live coordinates, alice's walk did not stop
  the NPC and the avatar/collision regression stayed green; the screenshot is
  [images/one-game-world-lab-npcs.png](images/one-game-world-lab-npcs.png);
- a **contextual dialogue run** with two clients against a Guide at a one-point station on a 12 s greeting/patrolling
  cycle (energy max 20, grow 2 s; base lines 2; rules: `maxEnergy 3`, `hasItem turnip ≥1`, `activity patrolling`):
  greeting with full energy and no turnips returned base line 0 and then line 1 on repeated talk; switching to
  patrolling returned the patrolling rule line; after claiming/planting/watering/harvesting a turnip, the inventory rule
  beat the still-active patrolling rule and returned `I see turnips in your pocket. Fine work!`, and the observer (Bob)
  received every line in order in his chat log. Screenshot:
  [images/one-game-world-lab-dialogue-rules.png](images/one-game-world-lab-dialogue-rules.png);
- a **branching dialogue-tree run** with two clients against a plaza whose tree NPC **Bram** (one-point station, tree
  `greet` → `restless`/`about` → `farewell`) stood 1.58 m from spawn: both clients reported `Bram talkable: true` and
  the silent walker `talkable: false`, with focus `{ kind: "npc", npcId: "bram", prompt: "Talk to Bram" }` and hint
  `E — Talk to Bram`. Alice pressed E: the HUD read `Bram Evening, traveler. The garden's been restless.` with three
  buttons (`What do you mean?`, `Who are you?`, `Just passing through.`); Bob saw the same line in his HUD/chat but
  **zero** choice buttons and debug `dialogueChoices: []`. Clicking `about` moved Alice to `Bram. I keep the old bench
  and the old stories.` with two buttons; `ask` moved her to the `restless` node; `leave` reached the terminal
  `Mind the lantern on your way out.` with the choice container gone. Bob saw every line in order and never a button.
  Pressing E after the terminal restarted at `greet` with three choices and no command error; both chat logs contained
  all five lines. Screenshot: [images/one-game-world-lab-dialogue-tree.png](images/one-game-world-lab-dialogue-tree.png).
  The plain line/rule dialogue browser regression (line cycling, independent cursors, cooldown, walk-away) stayed
  green on the same client, with no choice buttons for plain NPCs;
- a **quest run** with two clients in a Garden (grow 2 s; energy max 10, starting 6, costs 3/2/1, regen 0; tree NPC
  **Bram** at `(2.2, 2.2)` offering `Bram's Turnip Errand`: need 1 turnip, reward carrot ×1 + 4 energy): both clients
  joined with no active quest and no tracker. Walking to Bram showed `Talk to Bram` and E opened `greet` with three
  choices. Clicking `handin` before accepting was refused with `That errand is not active.`, left the node at `greet`,
  quest list empty and no tracker. `offer` → `accept` set the quest active: the HUD read
  `Bram's Turnip Errand — turnip 0/1 · reward carrot ×1, +4 energy`, both chat logs showed
  `Traveler 7cc26f accepted “Bram's Turnip Errand”`, and Bob had no tracker of his own. Clicking `handin` without the
  turnip was refused with `You don't have everything for that errand yet.`, leaving the node, quest and tracker
  unchanged. Alice walked back to plot-2 and claimed/planted/watered/harvested a turnip with E: energy went 6 → 3 → 1
  → 0, inventory showed `turnip × 1`, and the tracker updated to `turnip 1/1`. Returning to Bram and clicking `handin`
  from `greet` completed the quest: the node showed `Just the thing! Take this carrot and a little energy.`, the
  tracker became `✓ Bram's Turnip Errand`, the turnip was gone from inventory, `carrot × 1` was added, energy jumped
  from 0 to 4 (exactly +4, clamped at max 10), both chat logs showed `completed “Bram's Turnip Errand”`, and the
  dialogue choices were gone. Screenshot: [images/one-game-world-lab-quests.png](images/one-game-world-lab-quests.png);
  the branchless dialogue-tree regression (no quests configured) stayed green with no quest tracker or `quest` events;
- a **quest-chain run** with two clients in a Garden (grow 2 s, energy max 10 starting 6 costs 3/2/1 regen 0; **Bram**
  at `(2.2, 2.2)` offering the 1-turnip errand for carrot ×1 + 4 energy; **Mara** at `(0, 2.5)` offering
  `Mara's Carrot Soup`: requires `{ npcId: "bram", questId: "turnip-errand" }`, need 1 carrot, reward +3 energy): walking
  to Mara first showed `Talk to Mara`; choosing `ask` → `accept` returned `Finish the earlier errand first.`, left the
  node at `errand`, quest list empty and no tracker. Alice then accepted and completed Bram's errand (energy 6 → 0 →
  4, `carrot ×1`, tracker `✓ Bram's Turnip Errand`), returned to Mara and accepted: the tracker showed
  `✓ Bram's Turnip Errand` plus `Mara's Carrot Soup — carrot 1/1 · reward +3 energy`, with both chat logs carrying
  `accepted “Mara's Carrot Soup”`. E restarted Mara's tree at `greet`; clicking `handin` completed it: the carrot was
  consumed, energy went 4 → 7 (exactly +3), the tracker showed both `✓` rows, both chat logs carried
  `completed “Mara's Carrot Soup”`, and Bob had no tracker of his own. Screenshot:
  [images/one-game-world-lab-quest-chain.png](images/one-game-world-lab-quest-chain.png);
- a **repeatable quest run** in a Garden with a custom quest (`turnip-run`: 1 turnip → carrot ×1, `repeatable: true`;
  grow 2 s, energy max 60 starting 50, costs 1/1/1, regen 0; Mira at (2.2, 2.2)): accepting showed the active row with
  `repeatable: true` and tracker `Mira's Turnip Run ↻ — turnip 0/1 · reward carrot ×1`. After farming one turnip and
  handing in, the tracker read `✓ Mira's Turnip Run ↻` with carrot 1 (energy 50 → 47). A second hand-in without
  re-accepting was refused with "That errand is already complete."; the quest stayed done, inventory stayed carrot 1 and
  the node stayed at `greet`. Offer → accept then showed `active` again with `turnip 0/1` and `↻`; after a second farm and
  hand-in the tracker read `✓ Mira's Turnip Run ↻` with carrot 2 (energy 44) and chat carried accepted and completed
  messages twice each. Screenshot: [images/one-game-world-lab-quest-repeat.png](images/one-game-world-lab-quest-repeat.png);
- a **live-demo repeatable-quest run** (fresh identity, clean demo data): Bram's tracker read
  `Bram's Turnip Errand ↻ — turnip 0/1 · reward carrot ×2`; after farming plot-1 and handing in, `✓ Bram's Turnip
  Errand ↻` with carrot 2 + Hoe; re-accepting showed the active row again; a second farm and hand-in gave carrot 4.
  Accepted and completed chat messages each appeared twice and the final tracker was `✓ Bram's Turnip Errand ↻`;
- a **sequential-quest run** in a Garden with `homestead-errand` (`steps`: turnip ×1 then carrot+turnip; final `need`
  tomato ×1; reward carrot ×2; repeatable; grow 2 s, energy 60/50, costs 1/1/1): accepting showed active row `step: 1,
  stepCount: 3`, `turnip 0/1`, and tracker `Mira's Homestead Errand ↻ — Step 1/3 · turnip 0/1 · reward carrot ×2`.
  Farming a carrot first and attempting hand-in returned `You don't have everything for that errand yet.` with the quest
  active at step 1, inventory `{carrot:1}`, node `greet`. Handing in a turnip advanced to `step: 2, stepCount: 3` with
  `items: [carrot 1/1, turnip 0/1]`, inventory `{carrot:1}` (no reward), energy 44, chat `advanced “Mira's Homestead
  Errand” (1/3)` and tracker `Step 2/3 · …`. Farming the second turnip and handing in carrot+turnip advanced to `step: 3`
  (`tomato 0/1`, inventory empty, energy unchanged, chat `(2/3)`); an empty final hand-in was refused without mutation.
  After farming a tomato, hand-in completed (`✓ Mira's Homestead Errand ↻`, inventory `{carrot:2}`, energy 38, chat
  completed) and the done row had no `step`/`stepCount`. Offer → accept re-activated at `Step 1/3 · turnip 0/1` with
  carrot 2 kept. Screenshot:
  [images/one-game-world-lab-quest-steps.png](images/one-game-world-lab-quest-steps.png);
- a **per-step reward and line run** in a Garden with a repeatable `homestead-errand` (step 1 turnip ×1 → carrot ×1 +
  "Lovely turnip! Have a carrot for the road."; step 2 carrot + turnip → tomato ×2 + 5 energy + "Just what I needed.
  Energy for the road."; final tomato ×1 → carrot ×2; grow 2 s, energy 60/50, costs 1/1/1): accepting granted nothing. An
  empty step-1 hand-in was refused with no step reward. Handing in a turnip advanced to `step: 2`, `stepCount: 3` with the
  step line as the talk response (`nodeId: "handed"`, HUD/chat `Lovely turnip! Have a carrot for the road.`), inventory
  `{carrot:1}`, energy 47, chat `advanced “Mira's Homestead Errand” (1/3)` and tracker `Step 2/3 · carrot 1/1 · turnip
  0/1 · reward carrot ×2`. Handing in carrot + turnip advanced to `step: 3` with the second step line, inventory
  `{tomato:2}`, energy 49 (44 + 5), tracker `Step 3/3 · tomato 1/1 · reward carrot ×2`. The final hand-in used the
  destination node text `Handed over. What's next?`, consumed one tomato and granted carrot ×2 (inventory `{tomato:1,
  carrot:2}`, energy unchanged, `✓ Mira's Homestead Errand ↻`, done row without step fields); re-accept reset to `Step
  1/3` with inventory/energy kept. Screenshot:
  [images/one-game-world-lab-quest-step-rewards.png](images/one-game-world-lab-quest-step-rewards.png);
- a **timed-quest run** in a Garden with a repeatable 1-turnip → carrot quest carrying `timeLimitSeconds: 10` (grow 2 s,
  energy 60/50, costs 1/1/1): accepting showed active row `expiresAt`/`remainingSeconds` ≈ 10 and tracker `Mira's Turnip
  Run ↻ — turnip 0/1 · reward carrot ×1 · 10s left`; 2 s later `remainingSeconds` was 7.67 with the same `expiresAt` and
  tracker `8s left`. At the deadline the tracker disappeared (`quests: []`, inventory empty) and chat showed
  `expired “Mira's Turnip Run”`. Offer → accept re-activated it with a fresh ≈10 s timer and later `expiresAt`; farming
  and handing in before that deadline completed it (`✓ Mira's Turnip Run ↻`, carrot ×1, chat completed) and the done row
  had no `expiresAt`/`remainingSeconds`. Screenshot:
  [images/one-game-world-lab-quest-timed.png](images/one-game-world-lab-quest-timed.png);
- a **dialogue-choice-filter run** in a Garden with `filterDialogueChoices: true` and a repeatable quest (`turnip-run`:
  1 turnip → carrot ×1; grow 2 s, energy max 60 starting 50, costs 1/1/1; tree nodes greet [offer, handin, bye], errand
  [accept, decline], accepted [handin, later]): a fresh player's `greet` returned only `['offer','bye']` (no hand-in
  button in the DOM), `errand` returned `['accept','decline']`, and `accepted` without a turnip returned only
  `['later']`. After farming, `greet` returned `['offer','handin','bye']`; hand-in → done with carrot ×1. After
  completion `greet` returned `['offer','bye']`, `offer` → `errand` returned `['accept','decline']` (repeatable re-accept
  still offered), and re-accepting activated the quest with `accepted` back to `['later']`. Screenshot:
  [images/one-game-world-lab-choice-filter.png](images/one-game-world-lab-choice-filter.png). On the live demo a fresh
  player's Bram `greet` rendered only `offer`/`bye` (0 hand-in buttons), `errand` accept/decline and a terminal
  `accepted`; an active quest with no turnip still showed only offer/bye, while the repeatable two-cycle run (carrots 2
  then 4, accepted/completed chat counts 2 each) passed with filtering enabled;
- a **multi-objective quest run** in a Garden with a custom quest (`items: { carrot: 2, turnip: 1 }`, reward tomato ×1;
  grow 2 s, energy max 60 starting 50, costs 1/1/1, regen 0; Mira at (2.2, 2.2) with a dialogue tree): accepting showed the
  active row `items: [{item:"carrot",count:2,have:0},{item:"turnip",count:1,have:0}]` with no legacy `item`/`count`/`have`
  keys and tracker `Mira's Basket Order — carrot 0/2 · turnip 0/1 · reward tomato ×1`. Re-talking (which restarts the
  tree at `greet`) and clicking hand-in with an empty inventory was refused with `You don't have everything for that
  errand yet.`; the quest stayed active, inventory stayed empty and the node stayed at `greet`. Farming 2 carrots and 1
  turnip (seed select carrot/carrot/turnip) moved the tracker through `carrot 1/2 · turnip 0/1` → `carrot 2/2 · turnip
  0/1` → `carrot 2/2 · turnip 1/1` (snapshot haves 2 and 1; energy 50 → 41). Handing in then set the tracker to
  `✓ Mira's Basket Order`, chat `completed “Mira's Basket Order”`, consumed both carrots and the turnip and granted
  `tomato ×1`; the done row still carried `items` with haves 0. Screenshot:
  [images/one-game-world-lab-quest-multi.png](images/one-game-world-lab-quest-multi.png);
- a **live-demo quest check** against the demo host (`:4200` Garden, then four NPCs incl. Bram at the snapped `(3.5, 1.5)`):
  walking from spawn to Bram showed `Talk to Bram` and E opened the tree; `offer` → `accept` set the quest active with
  tracker `Bram's Turnip Errand — turnip 0/1 · reward carrot ×2`, the accepted chat line, and debug `quests` carrying the
  active row. Screenshot: [images/one-game-world-lab-demo-quest.png](images/one-game-world-lab-demo-quest.png);
- an **environment run** with one client in a Garden (day length 10 s, weather length 4 s cycling clear/rain/heat at
  regen ×1/×1.5/×0.75, base regen 0.5/s, energy start 10): 174 samples over 16.5 s saw all four phases (`day`,
  `dusk`, `night`, `dawn`) and all three weather states. HUD lines included `Day · 17:12 · Heat · regen ×0.75`,
  `Dusk · 18:04 · Heat · regen ×0.75`, `Night · 20:01 · Clear` and `Dawn · 05:31 · Rain · regen ×1.5`; the daylight
  overlay alpha tracked darkness (0 at day, 0.2 at dawn/dusk, 0.45 at night), and the rain overlay existed only during
  rain (1 during rain, 0 during heat/clear). Measured energy regen over contiguous runs averaged **0.507/s clear,
  0.739/s rain, 0.381/s heat** (expected 0.5 / 0.75 / 0.375), confirming the weather multiplier in the real client.
  Screenshot: [images/one-game-world-lab-environment.png](images/one-game-world-lab-environment.png). On a host without
  environment config, `/worlds.environment` was null, debug `environment` was null, and no environment HUD/daylight/rain
  elements rendered; the dialogue-tree browser regression stayed green;
- an **environment-lighting run** in a Garden (16 s day, 8 s clear/rain/heat cycle; 280 samples over 24 s) covered all
  four phases and three weathers. Clear day: 70,000 lux, sun `[1,0.97,0.9]`, ambient 1000, clouds 0.12, lantern 0.
  Clear night: 6,000 lux, sun `[0.58,0.68,1]`, ambient 380, clouds 0.15, lantern 1,500, sun direction
  `[-0.613,-1,-0.379]` → `[0.593,-1,-0.411]` across the run. Rain day: 43,400 lux, cooled sun `[0.72,0.795,0.882]`,
  ambient 850, clouds 0.92. Heat day: 75,600 lux, warm sun `[1,0.873,0.684]`, ambient 1050, clouds 0.28. Nine distinct
  sun levels (3,720–75,600 lux) and lantern levels 0–1,500 were observed with one lantern point light; the daylight
  tint overlay remained present at day and night and the HUD was unchanged. On a host without environment config (plaza)
  debug `environment` was null and `lighting.mode` was `"static"` with 70,000 lux, white sun `[1,1,1]`, baseline
  ambient 1000 / sky colour / clouds 0.5, lantern intensity 0 and no daylight overlay. Screenshots:
  [images/one-game-world-lab-lighting-day.png](images/one-game-world-lab-lighting-day.png),
  [images/one-game-world-lab-lighting-night.png](images/one-game-world-lab-lighting-night.png),
  [images/one-game-world-lab-lighting-rain.png](images/one-game-world-lab-lighting-rain.png). Visual sign-off is a
  human task;
- a **live-demo environment check** on `:4200` Garden: before the calendar slice the demo host advertised the 240 s day /
  45 s clear-rain-heat cycle for both worlds; the Garden HUD read `Day · 16:21 · Rain · regen ×1.5` with the daylight
  and rain overlays present. The current demo uses 360 s days; the Garden's shared calendar (above) supplies its daily
  weather and clock, while the Plaza keeps the 45 s weather cycle;
- a **tools run** in a Garden (energy max 20 starting 12, costs 3/2/1, regen 0; tools `hoe`
  plantEnergyDiscount 1, `watering-can` waterEnergyDiscount 1, `sickle` harvestBonus 1; Bram's errand reward carrot ×1
  + `tools: ["hoe"]`): at join debug `tools` was `[]` and no `world-lab-tools` row rendered. Alice accepted Bram's
  errand and farmed a turnip with E: plant/water/harvest changed energy by exactly **3 / 2 / 1** (12 → 9 → 7 → 6) and
  inventory held `turnip × 1`. Handing it in granted `carrot × 1`, the **Hoe** (`tools: [{ id: "hoe", name: "Hoe",
  effect: "plantEnergyDiscount", value: 1 }]`), `Tools: Hoe` in the HUD, and `✓ Bram's Turnip Errand`. Farming a second
  turnip on the same plot: plant changed energy by **2** (6 → 4, the Hoe discount), while water still cost 2 and
  harvest still cost 1 (no Watering Can/Sickle), energy ended at 1, inventory `carrot × 1 · turnip × 1`, and no second
  harvest bonus appeared. Screenshot: [images/one-game-world-lab-tools.png](images/one-game-world-lab-tools.png). On a
  host without tools config, `/worlds.tools` was null, debug `tools` was `[]` and no Tools HUD rendered;
- an **equip-mode tool-switch run** in a Garden (`toolMode: "equip"`; energy max 40 starting 30, costs 3/2/1, grow 2 s,
  regen 0; tools `hoe`/`watering-can`/`sickle`; a one-turnip trade grants all three): no tools loop costs **3/2/1**
  (energy 30 → 24) yielding 1, with no Tools HUD. After the trade the HUD showed `Tools: HOE | WATERING CAN | SICKLE`
  buttons and `equippedTool` was `hoe` (auto-equipped first in config order). Hoe loop: **2/2/1** (24 → 19), harvest
  yielded **1** (Sickle did not leak). Clicking `world-lab-tool-watering-can` changed `equippedTool` and
  `aria-pressed`; its loop cost **3/1/1** (19 → 14), yield 1. Clicking `world-lab-tool-sickle` gave **3/2/1** (14 → 8)
  and the harvest yielded **2 turnips**. Screenshot:
  [images/one-game-world-lab-tool-equip.png](images/one-game-world-lab-tool-equip.png). After a real SIGTERM host
  restart on the same data dir the client auto-reconnected with `equippedTool` still `sickle`, all three tools,
  energy 8 and 4 turnips intact, and the Sickle button still `aria-pressed="true"` (no errors);
- a **tool-durability run** in a Garden (energy max 80 starting 60, costs 3/2/1, grow 2 s, regen 0; `hoe` uses 2,
  `watering-can` uses 2, `sickle` uses 1; a one-turnip trade grants all three): the no-tools loop cost **3/2/1**
  (60 → 54) yielding 1. After the trade all charges were full (`usesLeft` 2/2/1) and the HUD read
  `Tools: Hoe (2/2) · Watering Can (2/2) · Sickle (1/1)`. Loop 1 cost **2/1/1** (54 → 50) and yielded **2**; the HUD
  read `Hoe (1/2) · Watering Can (1/2) · Sickle (0/1)`. Loop 2 cost **2/1/1** (50 → 46) and yielded **1** (Sickle
  exhausted); the HUD read `Hoe (0/2) · Watering Can (0/2) · Sickle (0/1)`. Loop 3 cost the full **3/2/1** (46 → 40)
  and yielded 1. The save held `toolUses = {hoe:0, watering-can:0, sickle:0}`; after a real SIGTERM host restart the
  HUD still read `Hoe (0/2) · Watering Can (0/2) · Sickle (0/1)` with energy 40 and turnip ×4 persisted. Screenshot:
  [images/one-game-world-lab-tool-durability.png](images/one-game-world-lab-tool-durability.png);
- a **live-demo tools check** on `:4200`: `/worlds` exposed `hoe`, `watering-can` and `sickle` for both demo worlds;
- a **performance matrix** in a demo-like Garden (4 NPCs, 8 props, no weather overlay; fresh identity per context):
  desktop medium **60.3 fps** (59.8–60.8) at 1400×1000, 114 draws / 151 instances, 18.2 ms frame, join 868 ms, 21.8 MB
  JS heap; toggling low-power on the same page gave **30.1 fps** at a dynamic 0.42× scale (592×423 backing, ~18% of
  pixels; screenshots captured 721×515 at 0.52×) and 24.1 MB heap, and a reload kept low-power enabled (`localStorage`
  `1`). A 390×844 DPR2 touch context defaulted to low-power: 30.1 fps, 244×528 backing (0.50×, DPR 1.25), 17.3 MB heap,
  touch controls present, join 721 ms. With 4× CPU throttling, desktop medium held ~61 fps (0.99 ms sim) and low-power
  ~30.2 fps at 592×423. Navigation transferred 50–51 resources / ~2.06 MB; page errors were only the favicon 404.
  Screenshots: [images/one-game-world-lab-performance.png](images/one-game-world-lab-performance.png) (desktop
  low-power card) and [images/one-game-world-lab-performance-mobile.png](images/one-game-world-lab-performance-mobile.png)
  (mobile);
- a **weather-growth run** in a Garden (grow base 3 s, energy start 40 with plant/water/harvest costs 1/1/1 and regen 0,
  weather cycle 3 s clear/rain/heat; no seasons): planting a turnip in **clear** stored `readyAt − plantedAt = 3.000 s`
  with HUD `Night · 01:35 · Clear · next Rain in 2s`; in **rain** the frozen duration was **2.400 s** with HUD
  `Night · 04:11 · Rain · regen ×1.5 · growth ×1.25 · next Heat in 1s`; in **heat** it was **3.750 s** with HUD
  `Dawn · 06:18 · Heat · regen ×0.75 · growth ×0.8 · next Clear in 2s`. All three crops harvested normally (Pocket
  turnip 1 → 2 → 3, energy 40 → 37 → 34 → 31), the debug weather view carried the matching `cropGrowthMultiplier` and
  `next` entries, and a no-environment host still showed no environment HUD/overlays or `/worlds.environment`.
  Screenshot: [images/one-game-world-lab-weather-growth.png](images/one-game-world-lab-weather-growth.png);
- a **rain-watering run** in a Garden (grow 6 s, energy start 10 with plant/water/harvest costs 3/2/1 and regen 0,
  weather cycle 3 s clear/rain/heat where only rain has `watersCrops: true`; no seasons): Alice claimed plot-2 and
  planted a turnip during **clear** (energy 10 → 7) and deliberately did **not** press water — the crop stayed dry
  (stage 0, `watered: false`, focus `Water turnip`, HUD `Day · 16:49 · Clear · next Rain in 3s`). When **rain** started,
  the host auto-watered it without input: `watered: true`, stage 1, focus `Turnip is growing…`, energy still **7** (no
  water cost), HUD `Dusk · 18:00 · Rain · waters crops · next Heat in 3s`. Harvesting pressed E once and charged only
  the harvest cost (7 → 6), adding `turnip × 1`. Later **heat** read `Dusk · 19:21 · Heat · next Clear in 3s` with no
  `waters crops` marker and `watersCrops: false`. Screenshot:
  [images/one-game-world-lab-rain-watering.png](images/one-game-world-lab-rain-watering.png);
- a **trading run** in a Garden (grow 1 s, energy start 16 with costs 3/2/1 and regen 0; tools hoe/watering-can/sickle;
  Bram's errand rewards carrot ×1 + Hoe; Pip at `(0.5, 2.5)` trades Watering Can for 1 carrot and Sickle for 1 turnip):
  the first turnip cost 3/2/1 energy (16 → 10) and paid out `turnip × 1`; handing it to Bram gave `carrot × 1`, the Hoe
  and `Tools: Hoe`. Walking to Pip showed focus `Talk to Pip` and two trade buttons (`Watering Can (1 carrot)`, `Sickle
  (1 turnip)`; debug `tradeFocus` listed both). Buying the Watering Can consumed the carrot, added the tool (`Tools: Hoe
  · Watering Can`) and emitted `traded: Watering Can (1 carrot)`; clicking it again was refused with `You already own
  that tool.` and changed nothing. A second turnip then cost 2 (plant, Hoe) / 1 (water, Watering Can) / 1 (harvest), and
  its turnip bought the Sickle (`Tools: Hoe · Watering Can · Sickle`, chat `traded: Sickle (1 turnip)`). A third turnip
  cost 2/1/1 and harvesting it yielded **2 turnips** (Sickle bonus), leaving energy 2. The trade panel disappeared when
  leaving Pip's range. Screenshot: [images/one-game-world-lab-trades.png](images/one-game-world-lab-trades.png);
  a live-demo check walked to Pip at `(11.5, 1.5)` and found focus `Talk to Pip` with both demo trades
  (`Watering Can (2 carrots)`, `Sickle (2 turnips)`) and no tools yet (this run predates stock limits);
- a **stock-limited trade run** in a Garden with two clients (grow 2 s, energy max 60 starting 50, costs 1/1/1, regen 0,
  no tools; Pip at `(2.2, 2.2)` with `Carrot (1 turnip)` stock 2 and an unlimited `Tomato (1 turnip)` trade): Alice
  claimed plot-2 and farmed 3 turnips with E (energy 50 → 41, inventory turnip × 3), then both clients walked to Pip.
  Initially Alice and Bob each saw the carrot button enabled with `2 left` (`tradeFocus` remaining 2) and the tomato
  button had **no** stock chip or `remaining`. Alice's first purchase showed `1 left` (turnip 2, carrot 1); the second
  showed **`Sold out`** with the button disabled (turnip 1, carrot 2) while Bob still saw **`2 left`** and remaining 2.
  Alice's unlimited tomato purchase succeeded (tomato 1, turnip 0) with no stock chip. The save file held
  `tradeCounts.pip["carrot-for-turnip"] = 2` for Alice and no tomato count. After a real SIGTERM host restart on the same
  data dir both clients auto-reconnected at Pip: Alice was still sold out with carrot 2, tomato 1, energy 41, and Bob
  still had `2 left`. Screenshot: [images/one-game-world-lab-trade-stock.png](images/one-game-world-lab-trade-stock.png);
- a **live-demo stock check**: walking to Pip at `(11.5, 1.5)` showed three trade buttons and chips
  `Watering Can (2 carrots)` **1 left**, `Sickle (2 turnips)` **1 left**, `Carrot (1 turnip)` **2 left**, with
  `tradeFocus` remaining 1/1/2 and no errors;
- a **coin-currency run** in a Garden with `coins: { starting: 2 }` (grow 2 s, energy 60/50, costs 1/1/1, regen 0; Pip at
  `(2.2, 2.2)` with `Carrot (3 coins)` stock 2 and `Sell turnip (2 coins)`): HUD read `Coins 2` and debug `coins` was 2.
  Buying a carrot with 2 coins was refused with "You don't have enough coins." (coins 2, stock `2 left`, inventory
  unchanged). Selling the farmed turnip gave coins 4 (`Coins 4`, turnip 0); buying a carrot gave coins 1 (`Coins 1`,
  carrot 1, stock `1 left`); a second purchase at 1 coin was refused; a second turnip sale then purchase gave coins 0
  (`Coins 0`, carrot 2, stock `Sold out`, button disabled). The save held `coins: 0` and `tradeCounts.pip["buy-carrot"] =
  2`; after a real SIGTERM host restart the client auto-reconnected at Pip with `Coins 0`, carrot ×2 and the sold-out
  button persisted. Screenshot: [images/one-game-world-lab-coins.png](images/one-game-world-lab-coins.png). A live demo
  check (before the coin-enabled seed-shop/shipping slice) confirmed a coin-free demo had no `coins` in the debug snapshot or HUD while filtered Bram dialogue
  still worked;
- a **crop-pest run** in a Garden (grow 8 s, energy max 30 starting 20, costs 1/1/1, regen 0, `pests: { afterSeconds: 2 }`):
  claim/plant/water left energy 18 and stage 1; pests appeared at ~2.1 s (`crop.pest` true, stage 1, `readyAt` unchanged,
  hint `E — Clear pests`, plot row `turnip stage 1 · pests`). After 2.5 s more the stage was still 1 and `readyAt` was
  unchanged. Pressing E cleared pests only: energy stayed 18, the crop remained, `readyAt` shifted from `…012.286` to
  `…015.027` (+2.74 s paused), the row lost `pests`; the crop then reached stage 3, E harvested it (energy 17, turnip ×1)
  and chat logged `pests appeared on plot-2`, `cleared pests on plot-2` and `turnip harvested (x1)`. Screenshot:
  [images/one-game-world-lab-pests.png](images/one-game-world-lab-pests.png);
- a **utility-AI run** against a Plaza with one needs-driven NPC (4× faster cycle: rest 2 s, stroll 3 s, tend 2.5 s;
  work/rest growth 2.0/3.2): 12.5 s of sampling recorded the repeating order **resting → strolling → tending → resting →
  strolling → tending**. The HUD rows read `Tilly gardener · resting` at `(2.5, 6.5)`, `Tilly gardener · strolling` at
  `(-7.5, -1.5)` and `Tilly gardener · tending` at `(-4.5, 1.5)`. Resting and tending stayed stationary (speed 0);
  strolling moved at 1.4 u/s with changing positions (never reaching its route end within the 3 s duration), and the
  strolling screenshot was captured mid-walk. On the live demo (`:4200` Garden, five NPCs) Tilly was observed
  `strolling` with HUD `Tilly gardener · strolling · -7.5 / -0.4`. Screenshot:
  [images/one-game-world-lab-utility-ai.png](images/one-game-world-lab-utility-ai.png);
- an **environment-aware utility run** in a Plaza (day 20 s, 6 s clear/rain weather; one NPC with work 100 static and
  `tend` 0/rain −150/night −150 vs `rest` 0/rain +10/night +10, 1.5 s activities): 272 samples over 26 s (105 steady
  after ≥2.1 s in the same phase+weather) produced **40 tending samples in clear daytime**, **27 resting in rain**,
  **34 resting at night (clear)** and 4 resting in night+rain, with **zero** steady samples choosing the wrong activity.
  Transitions were tending (t≈0, day/clear) → resting (t≈2.3 s, day/rain) → tending (t≈20.6 s, day/clear) → resting
  (t≈25.1 s, day/rain), with HUD rows `Tilly gardener · tending` and `Tilly gardener · resting`. A screenshot was taken
  while resting in rain. Screenshot: [images/one-game-world-lab-utility-environment.png](images/one-game-world-lab-utility-environment.png);
- a **live-demo Tilly check** after her modifiers were added: five NPCs, weather clear/day, Tilly transitioned
  `resting → strolling` with HUD `Tilly gardener · strolling · -7.5 / -1.5`;
- a **player-presence utility run** in a Plaza (one NPC with work 100 static; `rest` utility 1 + `playerUtility` radius
  5/near −20 at `(2.5, 6.5)` vs `tend` utility 0 + radius 4/near +10 at `(-4.5, 1.5)`, 1.5 s activities; spawn
  `(0, 0)`): 98 samples over three phases. With the player at spawn (6.96 m from the rest start, 4.74 m from the tend
  start — outside both radii) the NPC stayed resting at `(2.5, 6.5)`. After the player walked to `(0, 3.4)` — 3.92 m
  from the rest start (inside radius 5, so rest lost its 1-point base edge) and 4.92 m from the tend start (outside
  radius 4) — the next boundary chose tending at `(-4.5, 1.5)`. After the player walked to `(0, −3.4)` (10.18 m / 6.63 m
  away) the next boundary chose resting again at `(2.5, 6.5)`. Transitions were resting (t≈0) → tending (t≈4.8 s) →
  resting (t≈10.8 s) with HUD rows `Tilly gardener · tending` and `Tilly gardener · resting`; no steady sample left the
  expected activity, and the player distances show only the rest location was "near" during the middle phase.
  Screenshot: [images/one-game-world-lab-utility-presence.png](images/one-game-world-lab-utility-presence.png);
- a **seeded random-utility run** in a Garden with two added utility NPCs (`steady` and `wanderer`: one `bored` need weight
  0 and three 2 s activities `alpha`/`beta`/`gamma` at utility 0; only `wanderer` configured `utilityRandomness: {
  jitter: 100, seed: 7 }`): over 15 s of sampling `steady` stayed `alpha` while `wanderer` varied `alpha → beta → gamma
  → beta` (3 distinct labels). HUD rows read `Steady tester · alpha | -2.5 / 0.5 | bored 0/100` and `Wanderer tester ·
  alpha | 3.5 / 0.5 | bored 0/100`; `/worlds` exposed no randomness or draw fields, and the garden save after stopping
  the host held `npcUtilityDraws: { wanderer: 24 }` (8 decisions × 3 draws; no `steady` entry) with `npcNeeds` for
  `steady`/`tilly`/`wanderer`;
- a **crowd-separation run** in a Garden with two added identical-route walkers (`twin-a`, `twin-b`: route `(-8,5) →
  (-8,-2) → (-3,-2)` looped at 1.4 u/s): with `npcSeparation: { radius: 1.8, strength: 1 }`, 107 samples kept them
  1.798–1.859 m apart (avg 1.819) while they walked the same route in parallel; the same world without `npcSeparation`
  reported distance 0 for all 107 samples (exact overlap). `/worlds` exposed no `npcSeparation` in either run. Screenshots:
  [images/one-game-world-lab-crowd-separation.png](images/one-game-world-lab-crowd-separation.png) and
  [images/one-game-world-lab-crowd-separation-baseline.png](images/one-game-world-lab-crowd-separation-baseline.png);
- a **connected-player avoidance run** in a Garden with one walker (`walker`, route `(-5,8) → (-5,-4)`, speed 1.0 u/s,
  loop false) and the player standing at `(-4.5, 0)` on the snapped route: without `npcPlayerAvoidance` the walker
  passed **0.204 m** from the player with **0 m** sideways deviation and reached its end waypoint; with
  `npcPlayerAvoidance: { radius: 1.2 }` it deviated up to **2.0 m** sideways, kept **1.205 m** minimum distance while
  passing (client-interpolated samples, radius 1.2), reached and stopped at the end waypoint (165 samples), and `/worlds`
  exposed no avoidance config. Screenshots: [images/one-game-world-lab-npc-avoidance.png](images/one-game-world-lab-npc-avoidance.png)
  and [images/one-game-world-lab-npc-avoidance-baseline.png](images/one-game-world-lab-npc-avoidance-baseline.png);
- a **live-demo Tilly check** after her audience/shyness modifiers were added: five NPCs, weather heat/day, Tilly
  transitioned `resting → tending` with HUD `Tilly gardener · tending · -4.5 / 1.5`;
- an **NPC needs HUD + restart run** with a real host restart on the same data dir (Plaza with Guide and Tilly; Tilly
  `work` start 10, max 100, growth 2/s, one 60 s `tending` activity at `(-4.5, 1.5)`): over 5 s the HUD needs row moved
  `work 12/100` → `work 22/100` (host snapshot 11.63 → 21.59) while Tilly stayed tending at `(-4.5, 1.5)`; Guide showed
  no needs row or `needs` data. The save held `npcNeeds.tilly.work = 25.25` and no Guide entry. After stopping the host,
  auto-reconnect to the restarted host resumed needs at 26.06 → 29.31 (`work 26/100` → `work 29/100`, i.e. from the
  saved value rather than the `start` of 10), with Tilly re-tending at `(-4.5, 1.5)`; 33 samples before and 11 after the
  restart, no page/console errors. Screenshot:
  [images/one-game-world-lab-npc-needs.png](images/one-game-world-lab-npc-needs.png);
- a **live-demo NPC needs check**: five NPCs; Tilly's HUD line read `Tilly gardener · strolling | -7.5 / 1.9 | work
  5/100 | rest 2/100` with needs changing (`work 4/100 → 5/100`, `rest 26/100 → 2/100` as relief applied), while Guide,
  Moss, Pip and Bram rendered no needs row and exposed no `needs`;
- a **villager NPC run** with two clients against a host whose Guide was walking: both clients loaded
  `sprout.glb` and `villager.glb`, reported `avatar: "sprout"`, `npcAvatar: "villager"` (fallback false) and the HUD
  `Host NPC avatar: villager (Idle/Walk/Run/Jump/Use)`. The Guide played `Walk`/`walk` at speed 1.6 with identical
  interest targets on both clients (`targetDelta 0`), and players stayed sprout avatars. The live demo simultaneously
  loaded the villager, sprout and all six scene assets (nine props / 105 entities). Screenshot:
  [images/one-game-world-lab-villager.png](images/one-game-world-lab-villager.png);
- a **three-villager run** with two clients against a plaza with Guide (`wren`), Moss (`gardener`) and Pip (`merchant`)
  at a station: both clients preloaded `villager.glb`, `villager-gardener.glb` and `villager-merchant.glb` plus
  `sprout.glb`, reported `npcAvatar: "villager"`, fallback false and all three rigs loaded, and each NPC reported its own
  `avatar` and idle clip in interest and debug (bob agreed on all three). The HUD listed `Guide guide · greeting`,
  `Moss gardener · tending` and `Pip merchant · trading`; E from spawn (Guide 2.12 m away) focused Guide. The live demo
  simultaneously loaded all three villagers, all six scene assets and 105 prop entities. Screenshot:
  [images/one-game-world-lab-villagers.png](images/one-game-world-lab-villagers.png);
- a **bench-rest run** with two clients in a Garden (energy max 10, costs plant 5 / water 2 / harvest 1, regen 0.1/s,
  grow 1 s; `bench` rest spot at `(3.2, 4)`, radius 2.2, 10 s cooldown): Alice claimed plot-2 and claimed/planted/
  watered/harvested a turnip with E, dropping her energy to 2.12 with `turnip × 1` in her pocket. She walked to
  `(2.6, 2.4)` (focus `{ kind: "rest", spotId: "bench", prompt: "Rest at the bench" }`, hint `E — Rest at the bench`,
  energy 2.28). E restored the pool from 2.28 to 10; the
  HUD read `Energy 10.0 / 10 · plant 5 · water 2 · harvest 1 · +0.1/s`, and both Alice's and Bob's chat logs gained
  `Traveler 81ae7b rested at the bench`. A second E immediately after was refused with
  `You just rested. Take a moment before resting again.` and energy stayed 10. Screenshot:
  [images/one-game-world-lab-rest.png](images/one-game-world-lab-rest.png);
- a **Garden seasons run** with two clients against a one-season spring cycle (length 30 s, turnip growth ×2, base grow
  4 s, energy max 10 with plant/water/harvest costs 5/2/1, regen 0.1/s): `/worlds.seasons` reported the cycle and both
  HUDs read `Season Spring · turnip growth ×2 · +1 harvest · 34% · 20s left`, changing to `39% · 19s left` 1.3 s
  later while the debug `season` advanced (index 0, crop `turnip`, multiplier 2). Alice claimed plot-2 and planted and
  watered a turnip with E; the crop reached stage 3 in 2003 ms (`readyAt − plantedAt = 2.000 s`) rather than the 4 s
  base. Harvesting it with E gave `turnip × 2` in the Pocket and `garden turnip harvested (x2)` in both Alice's and
  Bob's chat logs, with energy 10 → 2.22 (5 + 2 + 1 spent, regen applied). Screenshot:
  [images/one-game-world-lab-seasons.png](images/one-game-world-lab-seasons.png). On an older host without season
  config, `/worlds.seasons` was null, the HUD row was absent and debug `season` was null; the Garden and mobile-touch
  regressions stayed green;
- a **real host-restart run** (Playwright spawned the host itself on port 4212 with a dedicated data dir; grow 4 s;
  energy max 50 / starting 20 / costs 2/1/1 / regen 0.1/s): Alice claimed plot-2, planted and watered (row
  `turnip stage 1`, energy 17.22), walked to x=0.94 and let the host save. After a graceful SIGTERM the host stayed down
  while both clients showed the reconnect notice/status (`aliceJoined`/`bobJoined` false). Restarting the same host and
  data dir made both clients auto-rejoin (`Connected · Restart Garden`, notice gone): Alice's position was still x=0.94,
  energy was 17.28 (persisted, not reset to 20), inventory was still empty, and the row was `turnip stage 2` with the
  same owner label for both clients. The restored crop then grew to the `Harvest turnip` prompt, E harvested it
  (`turnip × 1`, energy 17.41 → 16.42) and both clients saw the row cleared. Screenshot:
  [images/one-game-world-lab-reconnect.png](images/one-game-world-lab-reconnect.png);
- a **mobile touch run** in a 390×844 touch viewport (`hasTouch`, `isMobile`, DPR 2) against the Garden: all six
  controls were visible with accessible names; tapping **E** claimed plot-2 (row owned, `Plant turnip`); holding
  **→** moved to x=1.45 and releasing stopped at speed 0; holding **←** returned to x=0.02 and plot focus came back;
  tapping **Jump** reached `y=0.17`, `state=jump`, `clip=Jump`, landed and returned to idle; tapping **E** planted
  (`turnip stage 0`, `Water turnip`). A desktop page at 1400×1000 rendered none of the touch controls. Screenshot:
  [images/one-game-world-lab-mobile.png](images/one-game-world-lab-mobile.png);
- a **gardening energy run** with two clients against a Garden configured with `max 5`, `starting 5`, `plantCost 3`,
  `waterCost 1`, `harvestCost 1`, `regenPerSecond 0.5` and a 2 s grow window: both clients started at `5.0 / 5` and the
  HUD read `Energy 5.0 / 5 · plant 3 · water 1 · harvest 1 · +0.5/s`. Claiming plot-2 cost 0; planting left ~2.05;
  watering left ~1.10; after growth (~2.07) harvesting deducted 1 and yielded `turnip × 1` (~1.12). The next plant was
  rejected with `You're too tired. Rest a little before gardening.` while the plot stayed empty; after regen reached
  ~3.11 the same E press planted (energy ~0.16, error cleared). Bob never acted and stayed at `5.0 / 5` the whole time.
  The energy HUD is absent on hosts without the config. Screenshot: [images/one-game-world-lab-energy.png](images/one-game-world-lab-energy.png);
- a **host NPC dialogue run** with two clients against a talk-enabled host (a stationary `Greeter` with three lines and a
  silent walker) showed `talkable` true/false, `focus: { kind: "npc", npcId: "greeter", prompt: "Talk to Greeter" }` and
  the prompt `E — Talk to Greeter` while skipping the silent NPC. Alice's first E broadcast line 0 to both clients'
  HUD/chat (`Greeter “Welcome to the plaza, traveler.”`); Bob's own first talk also returned line 0 (fresh event
  timestamp), Alice's next talk returned line 1 and Bob's next own talk returned line 1 with a fresh timestamp,
  confirming independent per-player cursors. Alice's 3-line sequence wrapped back to line 0. A second press inside the
  250 ms cooldown produced `Slow down a little before talking again.` without advancing the line. Walking beyond 2.5 m
  cleared the prompt/focus while the dialogue stayed visible in the HUD. The screenshot is
  [images/one-game-world-lab-npc-talk.png](images/one-game-world-lab-npc-talk.png);
  the live demo with a walking `Guide` was also verified: the Guide passed within talk range, E showed
  `Welcome, traveler. Mind the pillars.` in the HUD/chat, and the avatar/garden/crop/tamper/travel/NPC-motion
  regressions passed;
- a **host NPC schedule run** with two clients against an 8 s cycle (0..4 s `greeting` at a one-point station; 4..8 s
  `patrolling` on a four-point route) observed both clients reporting the same activity. In `greeting` the Guide stood
  at the snapped station `(0.5, 1.5)` with `clip: "Idle"`, the HUD read `Guide guide · greeting`, the interaction prompt was
  `E — Talk to Guide`, and talking returned line 0. On `patrolling` both clients switched activity, the HUD read
  `Guide guide · patrolling`, the NPC reset to the patrol route start and walked >0.4 m with `Walk`. The next wrap
  returned both to `greeting`, reset to the station and idled again. Screenshot:
  [images/one-game-world-lab-npc-schedule.png](images/one-game-world-lab-npc-schedule.png);
- **three world scene runs** verified the progression: a base café + two-tree scene (3 props / 63 entities), then the full
  homestead scene with two clients loading all six assets from `tree.glb`/`cafe-set.glb`/`well.glb`/`bench.glb`/
  `lantern.glb`/`fence.glb`, reporting the same **105 prop entities** each, `scene.error: null`, and unchanged scenery
  while walking. `/worlds` listed the nine resolved props; `manifest.gameplay` still had only
  `boundsHalfExtent/collision/interactionRange/playerRadius/schema/spawn`; signed collision carried the café/bench/fence
  boxes and well/lantern/tree circles. The live demo rendered the same nine-prop plaza and eight-prop garden, including
  the new well, bench, lantern and fences. Screenshots:
  [images/one-game-world-lab-scene.png](images/one-game-world-lab-scene.png) (café + trees) and
  [images/one-game-world-lab-homestead.png](images/one-game-world-lab-homestead.png) (full homestead scene);
- a **nature-pack scene run** with a fresh host and two desktop clients in the Garden plus a third client in the Plaza
  loaded all eight textured Quaternius GLBs (`oak-tree`, `pine-tree`, `bush`, `flower-bush`, `flowers`, `grass`, `rock`,
  `mushroom`) alongside the homestead assets: `scene.loaded` was those 12 assets (13 with `cafe-set` in Plaza),
  `scene.error: null`, 96 Garden / 139 Plaza entities, 45 / 46 props, no page or console errors, and every nature GLB
  was served HTTP 200 at the manifest byte size. Desktop medium ran 59.9–60.2 fps at 1400×1050 and 1280×900 (116 draws /
  203–211 instances); a 390×844 DPR2 touch client defaulted to low-power at 30 fps / 253×547 backing with touch
  controls; a long clear-day host cycle produced the daylight screenshots:
  [images/one-game-world-lab-nature-garden.png](images/one-game-world-lab-nature-garden.png) (Garden),
  [images/one-game-world-lab-nature-plaza.png](images/one-game-world-lab-nature-plaza.png) (Plaza),
  [images/one-game-world-lab-nature-mobile.png](images/one-game-world-lab-nature-mobile.png) (mobile) and
  [images/one-game-world-lab-nature-pack.png](images/one-game-world-lab-nature-pack.png) (pack contact sheet);
- a Garden button regression run with two clients still synced claim → plant → water → harvest through the host,
  showed the `Use` animation on the claiming client, replayed `Use` on the observer's remote avatar and cleared the crop
  for the observer after harvest;
- a **tampered-manifest run** (Playwright rewrote `manifest.gameplay.playerRadius`/`spawn` in `/worlds`) was rejected:
  `manifest_bad_signature` for both worlds, no world tabs and no join; the real host's manifest verified and the suite
  passed, including a target host whose manifest verified during portal travel;
- the cross-host portal flow still worked: the client exported, signed consent, consumed the ticket on a second host,
  imported the soft profile and joined the target Garden with the sprout avatar;
- after switching `/lab/world` to `walk` input intents, the whole two-client browser suite was rerun green: collision/
  prediction (`x 1.62` predicted vs `1.6` accepted), Walk/Run/Jump (host `self.y 0.45`, remote jump/landing), camera,
  remote Idle, chat, Garden buttons and the E-only loop.

Screenshots: [images/one-game-world-lab-avatar.png](images/one-game-world-lab-avatar.png) and
[images/one-game-world-lab-interact.png](images/one-game-world-lab-interact.png).

**Round-two HUD, story and friendship (2026-12-29 follow-up).** The Pocket is now a paged icon inventory
(`PocketPanel.tsx`, `HmItemIcon.tsx`, `HmHearts.tsx`, `pocketInventoryEntries()` in `helpers.ts`) with a
selected-item card, compact coin/energy/seed rows, tool belt, and shipping from the selected produce/dish.
The menu gains a **Journal** tab (original Larkspur Hollow framing, Bram's letter, live-derived Chapter 1
goals, villager cards and chapter teasers) and the quest/dialogue copy was rewritten in the same original
voice. Village friendship is host-authoritative: `StoredPlayer.friendship` / `friendshipTalkDays` persist
points from the first talk per NPC per host day, trades and real quest completions; interest exposes
`self.friendship` when a world enables the `friendship` block, and Nearby/Journal render the hearts. The
demo finds Wren (id `guide`), and the live demo host was restarted with the new config while preserving the
`Traveler ee4734` save. Full reference study, status and roadmap: [HM_DIRECTION.md](HM_DIRECTION.md).

**Round-three original 3D farm animals (2026-12-29 follow-up).** The user supplied the Back to Nature decomp and
`HM_BTN_HD_PACK.zip` as references; both are reference-only (the HD pack is 2.5D textures/sprites with no meshes or
licence, and the decomp has no licence or art data). Four **original** skinned 3D animals were authored from scratch:
**Biscuit** the honey/cream dog (Idle/Walk/Run), **Nutmeg** the buff speckled hen, **Clover** the cream-and-chocolate
cow and **Poppy** the fluffy cream sheep (Idle/Walk). They are 0.48–1.33 m tall, 5.7–6.3k tris, 2.54 MB total, and
pass Khronos glTF-Validator with 0 errors/warnings/infos; 8 previews are under
`gameweb/public/world-assets/hm/previews/animals/`. Garden gains them as host NPCs (Biscuit talkable, the other three
silent); Nearby lists nine neighbours and the Journal adds a **Companions** card for Biscuit with host-sent hearts.
The real-browser pass caught the old front-yard loop competing with plot focus; Biscuit moved to the clear side yard
and a host-test geometry guard now prevents regression. No livestock care/collect mechanic was added this pass.
The reference brief is [BTN_REFERENCE.md](BTN_REFERENCE.md); the pass status and next livestock loop are in
[HM_DIRECTION.md](HM_DIRECTION.md).

## Verified evidence

Automated unit tests cover the pure layer: **55 new tests** across collision, character, animation, interaction,
navigation and farm still run through `gameweb`'s `one test` (69 total with the 14 existing app tests); the package has
4 additional smoke tests (`pnpm --filter @creaton/game-play test`), gameweb **100** (69 + 12 world-lighting + 4
manifest-verification + 4 protocol-template + 4 NPC-talk-helper + 5 scene-transform + 2 performance-helper tests), framework **45** (36 + manifest gameplay + 8 browser
template/command tests), SDK **15** (14 + gameplay pass-through) and the cozy genre/host suite has **586 tests** (90 in `@creaton/game-mmorpg` + 496 host integration tests in
`@creaton/world-rooms`; 42 existing + 7
collision/config/`/worlds` + 1 vertical/jump + 1 interact loop + 7 `walk` input + 5 spawn/manifest-mirror + 1
legacy-move-gate + 1 crop-selection + 10 NPC route/interest + 11 NPC dialogue + 13 dialogue-rule + 9 NPC schedule + 9
scene-prop + 17 garden-energy + 8 NPC-avatar + 14 rest-spot + 16 season + 17 dialogue-tree + 25 quest + 15 quest-chain
+ 15 environment + 9 weather-growth + 10 rain-watering + 19 tools + 20 trade + 18 utility-AI + 12 utility-environment
+ 13 utility-presence + 21 utility-random + 8 needs-persistence + 16 tool-equip + 13 trade-stock + 7 multi-quest + 7 repeat-quest + 20 tool-durability + 13 choice-filter + 21 coin + 17 pest + 16 timed-quest + 19 quest-step + 19 quest-step-reward + 20 separation + 23 avoidance tests; Garden/runtime event assertions cover `data.from`, generic `player:action`, `npc:talk`, tree node/choice
payloads, `quest` accept/progress/complete events, `rest`, `trade`, seasonal harvest counts, environment
phases/weather/forecast and regen/growth/watering, tool grants/discounts/harvest bonuses, energy and duplicate
suppression).
`one check` reports 0 errors and `one build` passes.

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

- **Host integration is partial.** Input-intent `walk` movement, XZ collision, host-simulated jump/gravity,
  authoritative `interact`/E proximity, generic `player:action` events, remote vertical/action replay,
  prediction/reconciliation, interpolated remotes and animated avatars are wired. Collision, bounds, radius,
  interaction range and spawn are carried in the signed manifest `gameplay` descriptor (with `/worlds` fallback).
  Host-side A* NPCs with interest replication, client rendering/animation, timed schedules/activities and scripted
  per-player dialogue (`talk`, `npc:talk`) are now in place, the world lab renders host NPCs with the skinned villager
  avatar and host-advertised café/homestead and textured Quaternius nature scenery; legacy `move` is disabled by default. Still missing: the
  lab's `FarmModel` as host Garden (the host Garden is authoritative; optional gardening energy, rest spots and seasons
  are in place, and quest-unlocked tools modify costs/harvest), needs-driven utility NPCs with
  weather/day-night-weighted activities, player-presence preferences, optional seeded random utility weighting,
  persisted need/random-draw state and a needs HUD, deeper quests (fetch quests with host-local state, multi-item objectives,
  rewards and single prerequisites/cross-NPC chains are in place alongside contextual rules and branching dialogue
  trees), additional distinct villager designs/animations (three palette rigs exist; Tilly adds a fifth demo NPC),
  deeper weather (day/night, weather
  with energy-regen, planting-time growth and rain auto-watering effects plus a next-weather forecast are in place),
  deeper tools/economy (general shop UI, starting tools; barter and coin trades, stock limits, opt-in tool switching,
  tool durability, tool upgrades and camp cooking exist; coins are optional and the current demo enables them for
  seeds/shipping), physical-device performance/long-session
  coverage and the remaining CC0 crop/interior packs (the Quaternius nature pack is done). Gameplay data does not travel through portals; the target host enforces its own
  signed rules. The world lab verifies manifest signatures/expiry/host+world binding before using `gameplay`; session
  proofs/portal consent now come from shared `playerSessionProofTemplate`/`portalConsentTemplate` builders and commands
  from `buildCommandEnvelope` (signed with the app's NIP-07/passkey/local signer), so the duplicated browser protocol
  constants/tags/field order are gone. Vertical simulation is flat-ground with the shared constants; the client still
  predicts locally and the host remains the acceptance boundary.
- **Flat ground only.** `groundHeight` is a seam and can raise/lower the landing plane, but there are no ramps, slopes,
  steps, stairs, heightfields, moving platforms or kinematic rigid bodies. The controller is 2D ground-plane movement
  with a vertical jump. Jolt still does not resolve in the One 3.27.1 web bundle (see the capability report).
- **Animation is a simple five-state machine.** No blend trees, layered/partial-body masks, additive clips, IK,
  root-motion extraction or animation events; clip/state tuning is hand-authored. `Use` and `Jump` are single clips.
- **Navigation is static and route-based.** Host NPCs use one 1 m grid built once from boxes and circle AABBs; every
  route leg is path-found at runtime creation and there is no dynamic rebuild for the static layout, moving-platform/other
  dynamic-obstacle replanning, off-mesh links or behaviour tree; optional world-level `npcSeparation` nudges overlapping
  NPCs apart without repathing and `npcPlayerAvoidance` replans detours around or waits for connected players. Schedules are fixed contiguous cycles (≤16 segments, ≤86400 s) keyed by
  the world clock: on a segment boundary the NPC teleports to the segment start. Optional needs-driven utility NPCs
  (needs 1..4 + activities 1..8; deterministic scoring with config-order ties unless optional `utilityRandomness` adds
  seeded jitter; activity durations/relief) choose activities host-side and reset to the next activity's route start on
  a switch; utility need values and random draw counters persist in the world save and needs are shown in the HUD, but
  there is no per-player identity weighting, hiding/despawn or per-activity dialogue. Dialogue is a scripted per-player line
  cycle (≤16 lines, ≤280 chars, 250 ms cooldown, 2.5 m shared range) with contextual activity/inventory/energy rules,
  plus optional host-configured branching trees (≤16 nodes, ≤4 choices per node, ≤60-char labels, terminal nodes,
  cycles allowed) and optional fetch quests (≤4 per NPC; accept/complete choices; persisted per-player quest status;
  item/energy/tool/coin rewards; multi-objective quests with 1..4 item stacks handed in all-or-nothing; repeatable
  quests re-accepted from done with fresh rewards; optional timed quests with host-clock deadlines, expiry events and a
  tracker countdown; optional sequential quests with 1..7 ordered intermediate hand-ins, optional per-step rewards and
  step-specific response lines, `Step N/M` tracker rows and a `progress` event; one optional prerequisite pointing at a
  same/cross-NPC quest in the same world, acyclic). Sequential steps without a configured reward grant nothing and keep
  the destination node text. There is still no random or branching quest objective, quest log UI/history beyond
  active/done rows, voice/sound, player-written text or model call; talking does
  not affect NPC movement. NPC activity/timer/pose state, dialogue cursors, active tree nodes and cooldowns are ephemeral
  and reset on restart or reconnect; utility need values and quest status persist in the world save. The `/lab/play` solo lab still uses its own
  local A* walker. NPCs are scripted/utility demo actors, not full simulated villagers.
- **Farm loop.** Turnip/carrot/tomato selection, crop-aware E prompts, harvest, a Pocket inventory and optional
  per-player gardening energy (plant/water/harvest costs, exhaustion, regen, persistence) are wired through
  host-authoritative Garden claims/crops; host snapshots persist claims, crops, inventory and energy across restarts,
  and a real browser restart playthrough verified auto-reconnect plus restored position/claim/crop/inventory/energy and
  post-restart harvest. **Rest spots:** host-configured benches (≤8 per world) give a proximity `rest { spotId }`
  command that refills energy to full when a Garden enables energy (or is a flavor action otherwise), with
  host-authoritative range and per-session/per-spot cooldown checks and a broadcast `rest` event; the client prompts
  `E — Rest at the <name>` and shows the event in chat. **Seasons:** an optional host-wall-clock cycle (≤8 seasons, each
  with a favored crop and growth multiplier or fallow) speeds the favored crop's growth when planted in season (frozen
  into the crop record) and yields +1 when harvested during that same season; `world:interest.season` drives a HUD
  readout with progress/countdown. **Environment:** an optional host-clock day/night and weather cycle supplies HUD
  clock/phase/weather, forecast, daylight-tint and rain overlays, a weather multiplier on Garden energy regeneration,
  planting-time weather growth and free rain auto-watering of dry crops. **Tools:** quest-unlocked world tools reduce
  plant/water/harvest energy costs and/or add harvest items, applied
  host-side and shown as `Tools: <names>` (or as switchable buttons in opt-in `toolMode: "equip"` worlds); talkable NPCs
  can also barter items or optional coins for tools/items (`trade`) with a Trades row on focus; coin worlds show a
  `Coins N` HUD line. **Cooking:** optional Garden recipes (`garden.cooking`) turn ingredient stacks into dishes through
  the all-or-nothing `cook` command; dishes restore stamina with `eat`, appear in the Pocket and can be shipped for
  coins at their recipe price. **Performance:** live FPS/draw telemetry and a persisted low-power mode
  (30 fps cap, dynamic resolution; default on mobile/narrow viewports) keep the reference lab usable on weaker devices.
  **Weather depth:** planting-time weather growth (stacking with seasons), next-weather forecast, a HUD line, free rain
  auto-watering of dry crops and optional host-timed crop pests (afterSeconds + optional weather filter; freeze growth
  until a free E clear). Still missing: a general shop UI and starting tools, deeper economy, and the lab's
  standalone `FarmModel` becoming the host Garden.
- **Client entry and UX:** `/lab/world` now uses a responsive game HUD with an in-game menu, friends drawer, bottom
  Pocket, contextual action card, bottom-right Chat and in-menu portal travel (no URL editing; URL-less auto-connect;
  Close → `/play`), but it is still the reference-client route with generated `Traveler <hex>` names: there is no lobby,
  name picker, party/co-op quest or shared-plot UI, player–player collision, name tags/chat bubbles or audio yet. Friends,
  private groups and reports are behind the top-left Friends button; world travel and low-power/telemetry settings are in
  the Menu.
- **No pointer/ray interaction in `/lab/world`, mouse click-to-move or gamepad remapping yet.** The world lab now
  supports proximity + E for the next Garden step and on-screen touch D-pad/Jump/E controls for phones/tablets; it still
  uses nearest-in-range + E, has no target picking and no camera-relative touch look beyond the existing drag orbit.
  A browser/emulated device budget and low-power mode now exist (see above); physical iOS/Android/low-end GPUs,
  long-session memory growth and larger worlds are still unmeasured.
- **Asset coverage:** the original procedural packs total **16 GLBs / 27,542 tris / 23 previews**: the spike set (9
  GLBs / 16,106 tris / ~1.1 MB / 10 previews: tree, 5 turnip stages, café, sprout), the homestead pack (4 GLBs / 2,274
  tris / 149.6 KB / 5 previews: well, bench, lantern, fence) and the villager pack (3 GLBs / 9,162 tris / 1,066,796
  bytes / 8 previews: Wren, Moss and Pip; each 3,054 tris, 6,570 verts, 18 material slots, 15 joints, five clips,
  355,600 bytes). The **nature pack** (`scripts/world-assets/nature/`) is the first textured third-party CC0 pack:
  eight curated Quaternius Stylized Nature MegaKit models (oak-tree, pine-tree, bush, flower-bush, flowers, grass, rock,
  mushroom; 8 GLBs / 14,783 tris / 20,809 verts / 1,500,392 bytes / 12 embedded 512px base-colour textures / 9
  previews; gltf-transform 4.5.1 + Baku previews; own validator/manifest; Khronos glTF-Validator 0 errors/warnings,
  2 non-power-of-two texture infos). The **HM-inspired original packs** add 46 GLBs / 153,257 tris / 12.9 MB / 74
  previews: 19 five-stage crop atlases (15 crops + 4 flowers), 12 nature props (incl. instanced grass tufts), 6
  buildings (farmhouse, barn, coop, shipping bin, windmill, village store), 5 rigged characters (farmer, Wren, Pip,
  Bram, Tilly), 4 rigged farm animals (Biscuit the dog, Nutmeg the hen, Clover the cow, Poppy the sheep) and the
  meadow ground texture. Combined with the earlier packs: **70 GLBs / 195,582 tris / 106 previews**. `/lab/world` now
  preloads the farmer, four villager rigs and four animal rigs, renders crops from the HM stage atlases,
  and composes the HM farmstead/store + nature props via host `scene` props (58 Garden / 54 Plaza props; 11/7 boxes
  and 14 circles per demo world) over a four-batch instanced meadow. Still missing: interior/food packs, more
  villager expressions/tool clips, LODs, KTX2/normal-map pipeline, asset-derived colliders, asset-size/LOD budgets
  and physical-device coverage; visual sign-off is a human task.

## Next steps

1. **World content and operator policy.** Decide whether gameplay/NPC routes belong in signed manifests or portal
   trust, and how worlds are authored/deployed. Transport/browser protocol sharing and the legacy-`move` gate are done.
2. **Controller depth.** Ramps/steps/height, slopes and moving obstacles; retest `one/game/physics` after One upgrades;
   add falling/step-up logic and server/client reconciliation tests.
3. **Animation depth.** More clips per action, state-machine events, blend trees/layers for upper-body tool use,
   root-motion handling and a tool/harvest action set; extend the Baku/glTF pipeline with more villager characters,
   outfits and clips (sitting, carrying, waving, tool use).
4. **NPC depth.** Deeper quests beyond single prerequisites, cross-NPC chains, multi-item, repeatable, timed and
   sequential fetch quests (fetch quests, contexts, multi-objective needs, repeatable/timed/sequential quests, choice
   filtering and branching dialogue trees exist now), moving-platform/other dynamic-obstacle replanning, behaviour trees
   (connected-player avoidance and NPC–NPC crowd separation exist), and additional
   villager characters (the guide rig exists now); NPC state/save semantics, seeded random utility weighting exists,
   signed/content-owned routes and a typed
   `NpcDecisionProvider` seam for optional server-side models.
5. **Game loop.** Add a general shop UI/economy layer, deeper weather (cloud/rain physics) and a
   combined homestead/town world with claims and social groups, and a multi-player vertical slice; host-restart
   persistence is browser-verified with auto-reconnect, and seasonal growth/yield rules, a day/night-weather cycle with
   energy-regen, planting-time growth and rain auto-watering effects plus a forecast, and quest-unlocked stat tools are
   in place.
6. **Content pipeline.** Extend the asset pipelines: more villager outfits/clips, animal care/tool clips and interior/food
   sets; the Quaternius nature pack is converted and the original HM-inspired crop, nature, building, character and
   farm-animal packs are in
   place; add LODs, KTX2/normal-map and asset-derived collider tooling, asset budgets and physical-device coverage;
   visual approval needs a human.

## Reproduce

```sh
# shared rules + host
. ./bin/activate-hermit
pnpm --filter @creaton/game-play check
pnpm --filter @creaton/game-play test          # 4 package smoke tests
pnpm --filter @creaton/game-framework test     # 45 tests (manifest gameplay + browser templates/commands)
pnpm --filter @creaton/game-world-sdk test     # 19 tests (SDK units incl. cache bounds, lock/persistence hardening and sync ticks)
pnpm --filter @creaton/game-client test        # 23 browser world-SDK tests (discovery, auth, connection, travel)
pnpm --filter @creaton/game-gallery test       # 30 second-genre tests (tag wall, caps, persistence, transfers)
pnpm --filter @creaton/game-mmorpg check
pnpm --filter @creaton/game-mmorpg test        # 112 genre tests (config/runtime/garden/calendar/tool upgrades/camp cooking/NPC rules)
pnpm --filter @creaton/world-rooms check
pnpm --filter @creaton/world-rooms test        # 524 host tests (515 integration + 9 deterministic simulation; 636 combined with game-mmorpg)

# web client/package tests + build
cd gameweb
~/.local/bin/one check
~/.local/bin/one test          # 153 tests, including 3 world-discovery + 55 gameplay + 12 world-lighting + 8 atmosphere palette + 5 Pocket-inventory + 12 Journal + 4 NPC-talk helper + 5 scene-transform + 2 performance-helper + 4 manifest + 4 protocol-template + 6 shared-calendar helper + 4 tool-upgrade helper + 8 camp-cooking helper + 3 crop-visual helper + 4 meadow helper tests
node scripts/test-unit.mjs     # the same 153 pure tests without the One binary (Node 24 + tsx + test-support shims)
~/.local/bin/one build
~/.local/bin/one serve --port 3100
# open http://127.0.0.1:3100/lab/play in a WebGPU browser
```

For the multiplayer world lab, start a host (`pnpm --filter @creaton/world-rooms exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --port 4200`, or
`services/world-rooms/examples/local.json`), then open
`http://127.0.0.1:3100/lab/world?host=http%3A%2F%2F127.0.0.1%3A4200&world=plaza`. A world's `collision` boxes/circles
can be edited in the host config (see [`examples/local.json`](../../services/world-rooms/examples/local.json) for the
four-pillar demo); `/worlds` advertises the resolved layout. The demo configs include a looping, talkable `Guide` NPC
whose route, collision and dialogue are resolved at startup; walk up to the Guide and press E (or edit `npcs` in the
same config to author more). A Garden plot in range takes E priority over a nearby NPC. The browser runs used the Playwright Chromium already
present for the repo (`--enable-unsafe-webgpu --ignore-gpu-blocklist --enable-gpu`). Read-only hooks:
`window.__oneGamePlayLab.snapshot()` for `/lab/play` and `window.__oneGameWorldLab.snapshot()` for `/lab/world`.

Regenerate the sprout asset and its preview:

```sh
node scripts/world-assets/spike/sprout.mjs          # rebuild + structural validation
node scripts/world-assets/spike/sprout.mjs --check  # validate existing sprout.glb
bash scripts/world-assets/spike/run.sh              # full asset rebuild incl. sprout preview
```
