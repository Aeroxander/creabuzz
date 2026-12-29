# Creaton Game Framework — generic v0 plan

Branch: `gameframework` (from `gameweb`)

Honest label for v0: **a federated game-world protocol and reference world SDK** with player-chosen hosting and
consenting portals — not yet a metaverse, and not yet a full developer framework.

## Implementation status (v0.2)

The generic v0 plan below is implemented on `gameframework`:

- **Protocol kernel:** `packages/game-framework` — JCS/SHA-256 + domain separation, Nostr secp256k1/BIP-340 identity,
  ruleset/manifest/operator binding/rotation, **single-use kind-27000 player session proofs**, player-consented portal
  tickets, typed soft exports, commands, value classes and kind-37025 offers.
- **World SDK:** `packages/game-world-sdk` — interest grid, idempotent command router, atomic JSON persistence,
  one-writer lock, clock, transfer ledgers (portal nonces, export ids, auth proof ids), explicit soft-import modes,
  host builders and feature modules.
- **Optional claims module:** `packages/game-claims` — pure claim/permission/lifecycle primitives (roles, transfer,
  owner exit, inactivity/absolute reclaim); now wired into Garden for claim ownership/roles/lifecycle (v0.2 save format).
- **First genre package:** `packages/game-mmorpg` — the persistent-world MMORPG/farm layer extracted from the reference
  host: world config + authoritative runtime, optional claims/garden (plots, crops, energy, seasons, pests, tools),
  NPCs (A*, schedules, utility AI, dialogue trees, quests, trades, host-local coins), day/night + weather environment,
  and the Plaza/Garden demo worlds. The Garden demo now includes an opt-in Harvest-Moon-style shared calendar, a
  15-crop table and 15-seed shop, tilled daily crops, daily stamina, next-day shipping payout, coin tool upgrades and camp cooking, with HM-inspired farmstead/store/nature scenes and five-stage crop atlases. **112 package
  tests.** It consumes the generic SDK; it is not a second framework.
- **Reference host service:** `services/world-rooms` — Colyseus/HTTP transport composing `@creaton/game-mmorpg` for
  the demo, with manifests, offers, health, seed-host `/directory`, auth-gated portals/exports/imports, relay offer
  publication/discovery (`offerRelayUrls`/`directoryRelayUrls`), a host-local private social graph (friend requests,
  directed blocks, invite-only/open groups with owner/moderator/member roles), player reports with admin resolution,
  host-wide admin ban/mute/kick moderation, a one-command CLI and a deterministic in-memory simulator/CLI over the real
  runtime (`sim/`). **507 host tests** (498 protocol/host integration + 9 deterministic simulation; previously 586 in
  one package; 619 combined with the genre package). The host does not contain farm rules or demo content.
- **Deterministic simulation and replay:** `WorldRuntime.createWithStore` accepts a host-owned `RuntimeStore`, optional
  `RuntimeLock`, injected `now` and `newId`; `advance(dtMs)` ticks once and awaits `settle()` (an in-flight auto-save).
  The Colyseus room steps by fixed `1000 / tickRateHz` instead of the measured delta; feature `onTick` hooks are
  synchronous; `handleCommand` serializes commands in arrival order so idempotency check/apply/cache-set cannot race; the
  idempotency cache has a 1024-bucket LRU cap; atomic writes clean temp files after any failure; lock read errors other
  than `ENOENT` propagate; a join whose auth-ledger flush fails returns `auth_ledger_unavailable`. The simulator
  (`services/world-rooms/sim`, `pnpm --filter @creaton/world-rooms sim`) runs real signed joins, a seeded policy,
  network drop/duplicate/delay faults, graceful/crash restarts, rejected saves and corrupt-snapshot checks. Seed 12
  over 20 simulated days reaches all four seasons, 11 harvests, 3 completed turnip errands, cooking, eating, shipping,
  barter, rest, equip and the copper-hoe upgrade; its 616-event log replays to the same event order and state hash.
  Nine simulation tests cover determinism/replay, gameplay coverage, network faults, restarts, auto-save retry,
  fail-closed joins, corrupt-snapshot recovery, scripted restart equivalence and concurrent duplicate delivery.
- **Reference client:** `gameweb` `/lab/world` — world-agnostic One Game client in a **game HUD** (top-left profile +
  Friends button opening a drawer with invite link, mutual friends, follow/mute and the host-local **Private social &
  groups** panel; top-right **Menu** + **Close**; right Nearby; bottom-left Pocket with items/energy/tools/Seed;
  bottom-centre hint + Garden/dialogue/trades card; bottom-right Chat with emotes; a modal Menu with **World & travel**,
  How to play, Cookbook, Settings and Lab tools; URL-less auto-connect remembering host/world and preferring Garden; in-menu
  portal travel; Close → `/play`; app tab bar hidden; responsive desktop/mobile trees) with signed joins, interest
  rendering, movement, chat, emotes, Garden actions, **event-based portal consent + browser travel across hosts**,
  mutual-follow friends/private mutes/invite links, a host-local **Private social & groups** panel
  (friends/blocks/groups/reports), NIP-07 extension sign-in (plus passkey/local/recovery-key), WebGPU fallback and the
  `/lab/moderation` operator lab;
  `/lab/one-game`, `/lab/assets`, `/lab/engine` remain. The engine spike found One Game viable with a custom gameplay
  layer (skinned animation, custom controller/collision, picking, audio) but missing built-in controller/state
  machine/streaming, and Jolt does not resolve in the web build yet. One Game is the single primary client; Godot is
  only a decision-trigger fallback, not a parallel client. The HUD audit opened `/lab/world` with no query string at
  1400×1050, 1280×900, 1024×768 and 390×844 with no page scroll or panel overlap: Chat bottom-right (e.g.
  `1064..1384 × 828..1034` at 1400), Pocket bottom-left, Garden card bottom-centre, Nearby right, profile+Friends
  top-left, Menu+Close top-right; chat/emote both ways, Friends drawer with invite + private social, Menu tabs, Escape
  close, in-menu portal travel Garden ↔ Plaza, and Close → `/play`. At 390×844 the compact HUD mounted with Pocket above
  the touch controls and Chat as a sheet that delivered a message to the desktop client. Timed quests, crop pests,
  stock trades and dialogue-choice filtering re-ran green on the new HUD. Screenshots:
  `docs/game-framework/images/one-game-world-lab-hud-{desktop,menu,social,mobile,mobile-chat}.png`.
- **One Game gameplay layer:** `packages/game-play` (`@creaton/game-play`, shared by host and web) — pure, deterministic
  modules for XZ collision/wall sliding, character controller (walk/run/jump/gravity/grounding), five-state animation
  with real Idle/Walk/Run/Jump/Use clips, proximity interaction, grid A* + waypoint follower and a local farm loop.
  The host enforces per-world collision; collision/bounds/radius/interaction range/default spawn are signed into each
  manifest's `gameplay` descriptor and mirrored in `/worlds`; `/lab/world` prefers the signed descriptor and predicts
  with the same rules, rendering the five-clip `farmer.glb` avatar (sprout fallback) with prediction/reconciliation, follow camera and
  `Use` on garden actions. `/lab/play` remains the solo Sprout Hollow farm/A* NPC lab. `/lab/world` sends `walk` input
  intents that the host simulates with the shared `CharacterController` (collision, acceleration, authoritative jump,
  stale-input stop) and broadcasts `x/z/yaw/y`; the host also range-checks Garden `interact` (E), emits generic
  `player:action` events and remote positions are interpolated. New players start at the configured spawn. Gameweb has
  125 tests (55 gameplay + 12 world-lighting + 4 NPC-talk helpers + 5 scene-transform helpers + 2 performance helpers + 4 manifest + 4
  protocol-template + 14 existing app + 6 shared-calendar helpers + 4 tool-upgrade helpers + 8 camp-cooking helpers + 3
  crop-visual helpers + 4 meadow helpers); 4 package smoke tests; framework 45; SDK 19; 544 new host tests
  (619 combined: 112 in `game-mmorpg`, 507 host integration in `world-rooms`); browser evidence.
  The host exposes host-local decorative `scene.props` in `/worlds` (validated HM-inspired `hm-*` assets plus the older
  `tree`/`cafe-set`/`well`/`bench`/`lantern`/`fence`/`oak-tree`/`pine-tree`/`bush`/`flower-bush`/`flowers`/`grass`/
  `rock`/`mushroom` assets, ≤64 props with x/z/yaw/scale; unsigned, not in manifest gameplay or saves, no collision
  derived; one shared `SCENE_ASSET_FILES` table in `@creaton/game-play` keeps host and client in sync); `/lab/world`
  loads the HM farmstead/store/nature GLBs, composes each part under prop yaw/uniform scale, and renders the demo plaza
  (47 HM nature props + village store + well/bench/lantern/three fences = **54 props**) and garden (47 HM nature props +
  farmhouse/barn/coop/shipping bin/windmill + well/bench/lantern/fences = **58 props**) over a four-batch instanced
  grass meadow, with separately declared host collision (**11 Garden / 7 Plaza boxes, 14 circles per world**). The
  **HM-inspired original packs** add 19 five-stage crop GLBs, 12 nature GLBs, 6 building GLBs and 5 rigged character
  GLBs (42 GLBs / 129,601 tris / 10.4 MB / 66 previews; Khronos 0/0), rendered as five-stage crop atlases, a
  farmer player avatar and Wren/Pip/Bram/Tilly villager rigs. The **homestead pack** adds 4 Baku-generated
  GLBs (well, bench, lantern, fence; 2,274 tris, 149.6 KB, 5 previews) with its own validator/manifest (Khronos
  glTF-Validator 0 errors/warnings); the **villager pack** adds three palette variants on one 15-joint/5-clip rig —
  **Wren** guide, **Moss** gardener, **Pip** merchant (3 GLBs; 3,054 tris, 18 material slots each; 9,162 tris,
  1,066,796 bytes, 8 previews; Wren unchanged) via a Node glTF generator + Baku previews and its own validator/manifest
  (Khronos 0 errors/warnings); the **nature pack** (`scripts/world-assets/nature/`) is the first textured third-party
  CC0 pack: 8 curated Quaternius Stylized Nature MegaKit GLBs (oak-tree, pine-tree, bush, flower-bush, flowers, grass,
  rock, mushroom; 14,783 tris, 20,809 verts, 1,500,392 bytes, 12 embedded 512px base-colour textures, 9 previews;
  gltf-transform 4.5.1 + Baku previews; own validator/manifest; Khronos 0 errors/warnings, 2 NPOT infos), bringing the
  public asset folders to **24 GLBs / 42,325 tris / 32 previews** (original procedural packs 16 GLBs / 27,542 tris /
  23 previews). `/lab/world` preloads all three rigs, renders players as sprout and
  each host NPC with its `avatar` rig (fallback: requested → Wren → sprout → box) and exposes `npcAvatars`/per-NPC
  `avatar` in the test hook. Demo worlds have Guide/`wren`, Moss/`gardener`, Pip/`merchant`; a two-client run verified all
  three rigs/assets and per-NPC avatars. The host simulates configured A*
  NPC routes deterministically, replicates them in `world:interest.npcs` to every observer, follows fixed timed
  schedules (contiguous 0..cycle segments with activity labels; segment routes validated at creation; reset to segment
  start on change) and serves scripted per-player dialogue via `talk {npcId}` / `npc:talk` (2.5 m shared range, 250 ms
  cooldown, 1..16 lines, ephemeral per-pool cursors; routes/schedules/dialogue are host config, not signed gameplay).
  Contextual `dialogueRules` (≤8 per NPC, host-evaluated in order against active activity, player inventory
  `hasItem`/`minCount` and inclusive energy bounds when energy is enabled; first match else base lines, pool switch
  restarts at line 0) drive the demo Guide's low-energy, turnip-in-pocket and patrolling lines. A two-client browser run
  verified base cycling → activity line → inventory line beating activity, broadcast to the observer. Optional
  **branching dialogue trees** (`dialogueTree` on an NPC: 1..16 nodes of ≤280-char text with 0..4 choices per node,
  unique ids, labels ≤60 chars, `next` naming an existing node, `start` naming a node, not combinable with
  `dialogue`/`dialogueRules`) let `talk {npcId}` start/restart at the tree root and `talk {npcId, choiceId}` advance
  only through a host-validated choice on that player's current node (client node ids ignored; stale/unknown choices
  return `unknown_dialogue_choice`; the 250 ms cooldown is checked before the node moves). Tree results/events carry
  `nodeId` and `choices` (labels configured; observers see the line but only the speaker's client renders buttons);
  active nodes are per-player/per-NPC session state, terminal nodes clear them, and nothing is saved/exported. A
  two-client browser run verified E → `greet` (3 choices) → `about` → `restless` → terminal `farewell`, observer lines
  without buttons, E restart and chat delivery; plain line/rule dialogue regressions stayed green. Optional **quests**
  on tree NPCs (`quests`: 1..4 fetch quests with id/title/need/reward{items,energy,tools}; each must be
  referenced by an accept and a complete choice, effects mutually exclusive per choice, energy rewards only when
  Garden energy is enabled) let a choice set a quest active (idempotent) or hand it in. A need is either legacy
  `{item,count}` or multi-objective `{items: Record<item,count>}` (1..4 stacks, trimmed unique keys, integer counts
  1..1000; forms not combinable; malformed fails `world-host: npc "<id>" quests[i].need ...`; both resolve to ordered
  stacks). Hand-in requires `active` and **every** required stack in authoritative inventory (all-or-nothing; partial sets
  fail `quest_not_ready`), consumes all stacks, grants reward items/clamped energy/tools, persists
  `StoredPlayer.quests` (npcId → questId → active/done, host-local, not exported/portaled), and fails atomically
  (`quest_not_active`/`quest_not_ready`) before the 250 ms cooldown/mutation. Success emits `npc:talk` then a `quest`
  event (`accepted`/`completed`), adds `quest` to the talk result, and surfaces read-only `self.quests` tracker rows in
  interest when any NPC defines quests. Single-stack quests keep `item`/`count`/`have`; multi-objective rows carry
  `items: [{item,count,have}]` (config order, capped haves) and omit the legacy fields; `/lab/world` joins them in the
  tracker (e.g. `carrot 2/2 · turnip 1/1`). No save/manifest/export shape changes. A two-client browser run verified accept → tracker/reward text → incomplete
  hand-in refusals with unchanged node/state → farm (energy 6→3→1→0) → hand-in (turnip consumed, carrot ×1, energy 0→4,
  `✓ Bram's Turnip Errand`, accepted/completed chat on both clients; observer had no tracker). Quests can declare one
  prerequisite `requires { npcId, questId }` on a quest of the same or another villager in the same world (forward/cross-NPC
  references allowed; startup validates references and rejects any cycle → `world-host: npc "<id>" quests[i].requires ...`).
  Newly accepting a quest whose prerequisite is not `done` fails `quest_locked` ("Finish the earlier errand first.") with
  no mutation/node advance/event/cooldown stamp; already-active/done accepts stay idempotent and completion is unaffected.
  A quest may also set `repeatable: true` (optional boolean, default false; non-boolean fails `quests[i].repeatable must
  be a boolean`): a done repeatable quest can be accepted again (`done → active`, prerequisite gate re-run) and completed
  again for fresh rewards (items/clamped energy/deduped tools); active accepts and done non-repeatable accepts stay
  idempotent; a completed repeatable quest must be re-accepted before another hand-in. Interest rows for repeatable quests
  carry `repeatable: true` (omitted otherwise); no new save fields (status map only). Demo worlds (CLI defaults +
  examples/local.json) now include **Bram** (default Wren avatar, stationary at (3.5, 1.5)) with a five-node tree and
  repeatable `Bram's Turnip Errand` (1 turnip → 2 carrots and the Hoe per cycle; no energy reward, so both worlds are
  valid). A
  two-client browser run verified Mara's carrot-soup quest locked before Bram's errand, unlocked afterward, then
  completed (+3 energy, energy 4→7, both rows ✓, chat events on both clients); a live-demo check verified Bram's tree and
  active tracker on `:4200`. A multi-objective browser run (Mira's Basket Order: 2 carrots + 1 turnip → tomato ×1, grow
  2 s, energy 60/50 costs 1/1/1) showed the active row with `items` and no legacy fields, tracker `carrot 0/2 · turnip
  0/1` → `carrot 1/2` → `carrot 2/2` → `carrot 2/2 · turnip 1/1`, an early hand-in refused with no mutation, and a
  successful hand-in consuming both stacks and granting tomato ×1 (✓ row, completed chat, energy 50 → 41); demo Bram's
  single-item tracker stayed unchanged (`turnip 0/1`). A repeatable browser run (`Mira's Turnip Run`: 1 turnip → carrot
  ×1, grow 2 s, energy 60/50 costs 1/1/1) showed tracker `Mira's Turnip Run ↻ — turnip 0/1`; hand-in → `✓ Mira's Turnip
  Run ↻` with carrot 1; duplicate hand-in without re-accept returned "That errand is already complete." unchanged;
  offer → accept re-activated it; second farm + hand-in gave carrot 2 total and accepted/completed chat counts of 2,
  energy 50 → 47 → 44. On the live demo a fresh identity completed repeatable Bram twice: tracker `↻`, first hand-in
  carrot 2 + Hoe, re-accept active again, second hand-in carrot 4, chat counts 2/2. Optional world-level
  `filterDialogueChoices` (boolean, default false; non-boolean fails `world-host: world "<worldId>"
  filterDialogueChoices must be a boolean`) hides quest choices that cannot succeed for the speaking player: non-effect
  choices always, accept only when it would activate and its prerequisite is done, complete only when active and every
  required stack is present. It filters both the `talk` result and `npc:talk` event `choices`; stored active nodes and
  wire shapes are unchanged; a node with no available choices returns `[]`; direct sends of hidden ids fail
  `unknown_dialogue_choice` before cooldown/mutation, while flag-off hosts keep legacy `quest_locked`/`quest_not_active`/
  `quest_not_ready` paths. Demo worlds enable it. A browser run (repeatable `turnip-run`) saw fresh greet
  `['offer','bye']`, errand `['accept','decline']`, accepted-without-turnip `['later']`, greet after farming
  `['offer','handin','bye']`, greet after done `['offer','bye']`, errand after done `['accept','decline']`, and
  re-accept → accepted `['later']`; the live demo Bram greet showed offer/bye (0 hand-in buttons) and the repeatable
  two-cycle run still passed. Quests may set optional `timeLimitSeconds` (integer 1..86400; invalid fails `world-host: npc
  "<id>" quests[i].timeLimitSeconds must be an integer between 1 and 86400`): accepting records a host-local timer in
  `StoredPlayer.questAcceptedAt` (npcId→questId→epoch seconds, validated, never exported/imported/portalled; repeatable
  re-accept resets, completion clears); an overdue hand-in fails `quest_expired` ("That errand has expired.") before
  item checks/cooldown with no mutation, and each host tick expires overdue active timed quests for all stored players
  (status+timer removed; `quest` event with status `expired`; no rewards; idempotent; done quests never expire; missing
  timers initialize to the tick's now). Interest rows for active timed quests add `expiresAt` and `remainingSeconds`; the
  tracker appends `· Ns left` and chat renders `expired “<title>”`. A timed-quest browser run (repeatable 1-turnip →
  carrot quest, `timeLimitSeconds: 10`, grow 2 s) showed tracker `… · 10s left`; 2 s later remainingSeconds 7.67 with
  tracker `8s left` and unchanged expiresAt; at deadline the row/tracker vanished (`quests: []`, inventory empty) with
  chat `expired “Mira's Turnip Run”`; re-accept gave a fresh ~10 s timer and later expiresAt; farming/handing in before
  the new deadline completed (`✓`, carrot ×1) with no timer fields on the done row. Quests may also set optional ordered
  `steps` (1..7 intermediate hand-ins before the final `need`, each `{ need, reward?, line? }` with the same single/multi-item need rules, optional step `reward` using the quest reward rules (items/energy/tools/coins) and optional `line` a trimmed response ≤280 chars):
  progress persists host-locally in `StoredPlayer.questSteps` (npcId→questId→integer 0..7, validated, never exported);
  every activating accept resets it, while completion and expiry delete it. A hand-in is checked against the current
  step; an intermediate hand-in consumes only that step's stacks, grants that step's configured `reward` when present
  (items added, energy clamped, tools deduped/uses/equip, coins clamped; nothing when omitted) and keeps the quest
  active/timer; when the step configures `line`, that text is used as the `npc:talk` and result `line` instead of the
  destination node's text while `nodeId`, stored active node and choices follow the destination. It broadcasts `quest`
  with status `progress` plus `step`/`stepCount`, adds the same to the result, and chat renders the NPC line and
  `advanced “<title>” (n/m)`. Active interest rows show the current step's need and `step`/`stepCount`; done rows show
  the final need without step fields; the tracker prefixes `Step N/M · `. A sequential-quest browser run (repeatable
  `homestead-errand`: turnip ×1, then carrot+turnip, final tomato ×1 → carrot ×2; grow 2 s) showed `Step 1/3 · turnip
  0/1`; a carrot-first hand-in was refused without mutation; intermediate hand-ins advanced to step 2/3 (`carrot 1/1 ·
  turnip 0/1`, inventory `{carrot:1}`, no reward) and step 3/3 (`tomato 0/1`, inventory empty); the final tomato
  completed (`✓`, inventory `{carrot:2}`, energy 38) with no step fields on the done row; re-accept reset to `Step 1/3`
  keeping carrot 2. A per-step reward/line browser run (repeatable `homestead-errand`: step 1 turnip ×1 → carrot ×1 +
  "Lovely turnip! Have a carrot for the road."; step 2 carrot + turnip → tomato ×2 + 5 energy + "Just what I needed.
  Energy for the road."; final tomato ×1 → carrot ×2; grow 2 s) showed an empty step-1 hand-in refused with no reward,
  step 1 granting carrot ×1 with the step line as the talk response (`nodeId` still destination `handed`), inventory
  `{carrot:1}`, energy 47 and tracker `Step 2/3`; step 2 granting tomato ×2 and +5 energy (44→49) with its own line,
  inventory `{tomato:2}`, tracker `Step 3/3 · tomato 1/1`; the final hand-in used the destination node text `Handed over.
  What's next?` and granted carrot ×2, inventory `{tomato:1, carrot:2}`, energy 49, done row without step fields;
  re-accept reset to `Step 1/3` keeping inventory/energy. Screenshot:
  `docs/game-framework/images/one-game-world-lab-quest-step-rewards.png`. Optional world **environment** (`dayLengthSeconds` 1..86400 default 600; optional weather
  `lengthSeconds` 1..86400 default 60 and 1..8 entries with id/name ≤32 chars, `energyRegenMultiplier` 0..4 default 1 and
  `cropGrowthMultiplier` 0.25..4 default 1) derives `timeOfDay { hour, phase, darkness }` (night/dawn/day/dusk, darkness
  0.45/0.2/0/0.2) and optional `weather { index, id, name, energyRegenMultiplier, cropGrowthMultiplier, progress,
  remainingSeconds, next: {index, id, name} }` from the host wall clock. `/worlds.environment` exposes the config;
  interest adds `environment` only when configured; weather multiplies Garden energy regen host-side (all stored
  players, existing cap/rounding) and `/worlds.energy.regenPerSecond` stays the base. Crops planted under weather freeze
  `base growSeconds / favored-season multiplier (if any) / cropGrowthMultiplier` (3 decimals) on their crop record and
  keep it after the weather changes; seasons and weather stack, a world with seasons or weather writes `growSeconds`,
  and old records fall back to the base. The client shows e.g. `Night · 04:11 · Rain · regen ×1.5 · growth ×1.25 · next
  Heat in 1s` (`world-lab-environment`), a daylight tint overlay and rain streaks, and the debug hook exposes
  `environment` and `lighting`. The client also drives 3D lighting via `world-lighting.ts`: a pure helper interpolates
  day → twilight → night on darkness (sun 70,000/30,000/6,000 lux, sun colour, ambient baseline ×1/0.65/0.38, sky
  colours/clouds, lantern 0/450/1,500 lumens), rotates the sun by host hour, applies presentational rain/heat styling
  (rain sun ×0.62/cooled/clouds 0.92; heat sun ×1.08/warm/clouds 0.28) and spawns warm point lights at `lantern` scene
  props; hosts without environment keep the static baseline (`lighting.mode: "static"`). A browser run saw all four phases and clear/rain/heat with matching overlay alpha and measured regen
  0.507/s clear, 0.739/s rain, 0.381/s heat; a later weather-growth run measured frozen planting durations 3.000 / 2.400
  / 3.750 s (base 3 s, clear/rain/heat) with the forecast/growth HUD and normal harvests; a no-env host showed no
  keys/HUD/overlays, and the live demo read `Night · 00:10 · Rain · regen ×1.5 · growth ×1.25 · next Heat in 14s`. The
  demo worlds use a 360 s day and 45 s clear/rain/heat cycle (growth ×1/×1.25/×0.8); the Garden's calendar mode rolls
  weather daily and uses neutral legacy multipliers, while these earlier runs used 240 s days. A 3D-lighting browser run (Garden 16 s
  day, 8 s clear/rain/heat; 280 samples over 24 s) covered all four phases and three weathers: clear day 70,000 lux /
  ambient 1000 / clouds 0.12 / lantern 0; clear night 6,000 lux / ambient 380 / clouds 0.15 / lantern 1,500; rain day
  43,400 lux / cooled sun / ambient 850 / clouds 0.92; heat day 75,600 lux / warm sun / ambient 1050 / clouds 0.28; sun
  direction moved across hours; the no-environment plaza stayed static (70,000 lux, white sun, baseline sky/ambient,
  lantern intensity 0, no overlay). Screenshots:
  `docs/game-framework/images/one-game-world-lab-lighting-day.png`, `...-night.png`, `...-rain.png`. Weather entries can also set
  `watersCrops` (boolean, default false): while true the Garden tick sets `watered = true` on every dry crop for free
  (no water energy, claim touch or `garden:watered` event; all plots/owners, online or offline), leaving already-watered
  crops and dry crops under other weather untouched; a rain-watered crop stays watered. HUD shows `· waters crops` when
  active. Demo rain sets it true (clear/heat false). A browser run verified a turnip planted in clear and left unwatered
  was watered by rain (stage 0 → 1, focus `Water turnip` → `Turnip is growing…`), energy stayed 7 (no water cost) with
  HUD `Rain · waters crops · next Heat in 3s`, harvest cost only 1 (7→6), and heat showed no `waters crops` marker. World-level
  **tools** (`tools`: 1..8 entries `{id, name, effect, value, uses?}`; effects plantEnergyDiscount/waterEnergyDiscount/
  harvestEnergyDiscount with value >0..10000 or harvestBonus integer 1..10; optional `uses` integer 1..10000, omitted =
  unlimited) are unlocked per player only by quest `reward.tools` (1..8 unique ids naming configured tools; a tool can
  be the only reward); grants land in persisted host-local `StoredPlayer.tools` (deduped, capped 32, excluded from
  exports/imports/portals) and initialize/refill `StoredPlayer.toolUses` for charge-limited tools. Tool durability:
  remaining charges live in host-local `StoredPlayer.toolUses` (`toolId → integer 0..10000`, optional/validated on
  load/persisted/never exported; absent entry = full). Only active tools with remaining > 0 (or unlimited) contribute;
  successful plant/water/harvest with energy enabled consume one charge per contributing discount tool (even at clamped
  0; energy-disabled consumes no discount charges), and a successful harvest consumes one per contributing harvestBonus
  tool with or without energy; refused actions consume nothing and `interact` consumes once; exhausted tools stay owned
  but give no effect (an exhausted equipped tool in equip mode gives no other tool's effect). Repeatable quest re-grants
  refill an owned tool; raising `uses` keeps lower remaining, lowering clamps, removing `uses` restores unlimited.
  Interest `self.tools[]` adds `uses`/`usesLeft` only for charge-limited tools; the HUD labels them e.g. `Hoe (2/2)`. Optional world-level
  `toolMode` is `"stack"` (default) or `"equip"` (other values/tool-less configs fail). In `stack` worlds owned tools
  still in config apply host-side to direct and `interact` actions: discounts sum and reduce charged energy (clamped at
  0; the insufficient-energy check uses the reduced cost), harvestBonus sums into `inventory + 1 + seasonBonus +
  toolBonus`. In `equip` worlds only one active tool applies: `StoredPlayer.equippedTool` (trimmed 1..32 chars when
  present, validated on load, persisted host-locally, never exported/imported/portalled) when it names an owned
  configured tool, otherwise the first owned configured tool in config order, else none — discounts use only that
  tool and harvestBonus is that tool's value only. `equipTool { toolId }` switches the active tool
  (`invalid_tool`/`not_joined`/`tools_not_configured`/`tool_mode_stacked`/`unknown_tool`/`tool_not_owned`, no event, no
  side effects on failure, idempotent); quest/trade tool grants auto-equip the first owned configured tool only when no
  valid active tool is recorded. `/worlds.tools` (and `/worlds.toolMode` when tools exist) and
  `world:interest.self.tools`/`equippedTool` (present only when tools are configured; `equippedTool` is the active id
  in equip mode, else null) expose the state; `/lab/world` shows `Tools: <names>` text in stack mode and
  `world-lab-tool-<id>` buttons (`aria-pressed`) when `equippedTool` is non-null, and debug exposes `tools`/`equippedTool`.
  Demo worlds define hoe(plant −1)/watering-can(water −1)/sickle(+1 harvest) and stay in `stack` mode, and Bram's
  errand rewards 2 carrots + the Hoe. A browser run verified no tools/HUD at join, a first turnip loop costing
  plant/water/harvest 3/2/1 energy (12→9→7→6), the hand-in unlocking `Hoe` with `Tools: Hoe`, and a second planting
  costing 2 (water 2, harvest 1, no sickle bonus); a host without tools showed null `/worlds.tools`, empty `tools` and
  no HUD. An equip-mode browser run (one-turnip trade granting all three tools) saw the HUD buttons auto-equip Hoe,
  then loops with Hoe **2/2/1** (yield 1), Watering Can **3/1/1** (yield 1) and Sickle **3/2/1** (yield **2**); after a
  real host restart the Sickle stayed active with all tools, energy 8 and 4 turnips persisted. A durability browser run
  (Hoe 2 uses, Watering Can 2, Sickle 1; energy 60, costs 3/2/1, grow 2 s, regen 0) traded a turnip for all three tools
  (HUD `Tools: Hoe (2/2) · Watering Can (2/2) · Sickle (1/1)`), then: loop 1 cost 2/1/1 and yielded 2 (HUD
  `Hoe (1/2) · Watering Can (1/2) · Sickle (0/1)`); loop 2 cost 2/1/1 and yielded 1 (all charges 0); loop 3 cost 3/2/1
  and yielded 1. The save held `toolUses = {hoe:0, watering-can:0, sickle:0}`; after a real SIGTERM restart the HUD
  stayed at zeros with energy 40 and turnip ×4 persisted. Demo tools remain unlimited (no `uses`). Talkable NPCs can also
  configure **barter trades** (`trades`: 1..8 `{id, label, give:{items}, receive:{items?, tools?}, stock?}`; bounded
  ids/labels/items/counts, receive tools must name configured world tools, at least one receive kind; optional per-player
  `stock` integer 1..1000; NPC must be talkable; malformed fails `world-host: npc "<id>" trades ...`). Interest
  `npcs[].trades` carries `{id,label}` plus `remaining` only for stocked trades (config order, per observer); the client
  shows a Trades row (world-lab-trades, world-lab-trade-<id>, stock chip world-lab-trade-stock-<id> `N left`/`Sold out`,
  sold-out buttons disabled) while that NPC is focused. Host `trade {npcId, tradeId}` checks
  ids/session/NPC/trade/2.5 m authoritative range/already-owned receive tool/per-player stock/affordable give inventory
  (`invalid_trade`, `not_joined`, `unknown_npc`, `unknown_trade`, `too_far`, `trade_already_owned`,
  `trade_out_of_stock`, `trade_cannot_afford`), mutates nothing on failure, and on success consumes give items (zero keys
  deleted), adds receive items, grants receive tools into StoredPlayer.tools, increments the count by 1 for stocked
  trades only, returns `{npcId, tradeId, label, at}`, broadcasts world:event `trade` (chat `<name> traded: <label>`)
  plus generic `player:action` trade, and leaves dialogue state/cooldown, energy, claims and quests untouched. No mute
  gate/extra cooldown; unlimited item trades repeat while affordable, stocked trades succeed at most stock times per
  player, tool trades refuse once owned; result/event shapes and manifest fields are unchanged. Counts live in the
  per-player host-local `StoredPlayer.tradeCounts` (npcId→tradeId→integer 0..1000, optional/validated on load, persisted,
  never exported/imported/portalled; stale ids ignored; removing stock makes a trade unlimited, lowering it can sell out
  immediately and raising it adds remaining). Demo Pip (both worlds) trades Watering Can (2 carrots, stock 1), Sickle (2
  turnips, stock 1) and Carrot (1 turnip, stock 2); Bram's errand gives 2 carrots + Hoe, forming a
  farm→hand-in/exchange→tool→faster-farm loop. A browser run verified the full three-loop sequence (first loop 3/2/1
  costs, Bram reward, Pip Watering Can purchase + already-owned refusal, second loop 2/1/1, Sickle purchase, third loop
  2/1/1 yielding 2 turnips; trade row hidden away from Pip), and a live-demo check found both trades on Pip at
  (11.5,1.5); that run predates stock limits. A two-client stock run (Carrot stock 2, unlimited Tomato; grow 2 s, energy
  start 50, costs 1/1/1) showed Alice's carrot chip `2 left` → `1 left` → `Sold out` (disabled) while Bob kept `2 left`,
  the unlimited trade had no chip/remaining, saved counts were `{pip: {"carrot-for-turnip": 2}}` only, and after a real
  host restart Alice was still sold out (carrot 2, tomato 1, energy 41) while Bob still had `2 left`; the live demo showed
  Pip's three trades with `1 left`/`1 left`/`2 left` chips. Optional world-level **coins** (`coins: { starting?: integer
  0..1e9 }`, default 0; invalid/non-object fails `world-host: world "<worldId>" coins ...`; omitted = coin-free, demo
  coin-free) add a host-local currency: `StoredPlayer.coins` (integer 0..1e9, validated on load, old saves load, absent =
  starting, additions clamp at 1e9, never exported/imported/portalled). Quest `reward.coins` and trade
  `give.coins`/`receive.coins` are integers 1..1e9, only with configured coins; reward views gain `reward.coins` only when
  configured; `world:interest.self.coins` is present only for coin worlds; the HUD shows `Coins N` (`world-lab-coins`) and
  tracker reward text includes `N coins`. Trade checks gain coin affordability after item affordability
  (`trade_not_enough_coins`, "You don't have enough coins."), then consume give items/coins before granting receive
  items/coins/tools; failures mutate nothing and result/event shapes stay unchanged. Quest completion grants coins
  atomically (repeatable cycles included). A coin browser run (`coins.starting: 2`; Pip sells `Carrot (3 coins)` stock 2
  and buys `Sell turnip (2 coins)`) saw `Coins 2`; buying with 2 refused with "You don't have enough coins." unchanged;
  selling gave `Coins 4`; buying gave `Coins 1`/stock `1 left`; another purchase refused; a second sale+purchase reached
  `Coins 0`, carrot ×2, `Sold out`/disabled; save held `coins: 0` and `tradeCounts.pip["buy-carrot"]=2`; after a real
  restart `Coins 0`, carrot ×2 and sold-out persisted. That live demo remained coin-free before the seed-shop/shipping
  slice; the current demo starts at 30 coins. Optional `garden.pests` (`afterSeconds`
  integer 1..86400 default 10; optional `weather` 1..8 configured weather ids requiring environment weather; malformed
  fails `world-host: garden pests for <worldId> ...`; omitted = pest-free, demo has none) add deterministic crop pests:
  each crop gets at most one pest once `now - plantedAt >= afterSeconds` and the weather filter matches (host tick), with
  stored `CropRecord.pest`/`readyAt` (validated, persisted; `readyAt` kept after clearing so pests never respawn) and a
  `garden:pests` event. While infested, stages/readiness are frozen at the pest timestamp and direct `harvest` is refused
  with `pests_present` ("Clear the pests first."); `interact` clears only — free, harvest permission — shifting `readyAt`
  by the paused duration, deleting `pest`, emitting `garden:pests-cleared` and returning `{plotId, crop, pestsCleared:
  true}`; the next interact resumes water/growing/harvest. Interest adds `crop.pest: true` only while active with a frozen
  stage; the client shows `· pests`, prompts `E — Clear pests` and logs the two events. A browser run (grow 8 s, energy 20,
  costs 1/1/1, `pests.afterSeconds: 2`) saw pests at ~2.1 s (stage 1, readyAt unchanged), no stage change 2.5 s later, a
  free clear (energy 18, readyAt +2.74 s), resumed growth to stage 3, harvest (energy 17, turnip ×1) and appearance/clear/
  harvest chat. NPCs can instead run a **needs-driven utility AI**
  (`needs` 1..4 + `activities` 1..8 configured together and never with `schedule`; bounded ids/labels/routes/
  utility/relief/durations, `satisfies` naming a need, every activity route path-found at creation; deterministic unless
  optional `utilityRandomness` adds seeded jitter). Needs grow per tick;
  each activity scores `utility + satisfiedNeed × weight + weatherUtility[currentWeather] + timeOfDayUtility[currentPhase] +
  playerPresenceBonus` (ties config order; with `utilityRandomness.jitter > 0` the host adds a seeded uniform offset
  `±jitter` per activity from `utilityRandomUnit(seed, draws + index)`, one draw per activity per decision) and runs for its duration; at the end its relief is applied to the satisfied need
  (clamped), the next activity is chosen, and the NPC resets to that route's start (no movement on the switch tick,
  leftover time dropped, at most one switch per tick). Optional `weatherUtility` (keys must be configured weather ids)
  and `timeOfDayUtility` (night/dawn/day/dusk) maps add bounded ±1000 bonuses and require the matching environment;
  scoring runs only at creation and activity boundaries, so weather/phase changes do not interrupt a running activity.
  Optional `playerUtility` `{ radius 0.5..32, near?/alone? ±1000, at least one bonus }` adds `near` when any connected
  player's authoritative x/z is within `radius` of that activity's snapped route start, else `alone` (derived at the
  choice instant; no client coordinates or per-player identity weighting); players joining/leaving/moving mid-activity do
  not interrupt it. Raw need values are mirrored to `WorldSave.npcNeeds` after creation and every tick (validated plain
  npcId→needId→finite 0..10000 map, optional so old saves/non-utility worlds stay unchanged; clamped to the current max
  on load, unknown ids ignored, new ids use `start`; host-local and not exported/imported/portalled). Restart restores
  needs and re-scores the initial activity from them at the current clock, re-entering its route start with a full
  duration; active activity id, remaining timer and pose stay ephemeral. Interest adds optional `npcs[].needs`
  (`[{ id, value, max }]` for utility NPCs only, config order, read-only HUD data); `/lab/world` renders a needs row
  under those NPCs. Optional `utilityRandomness` (`{ jitter? 0..1000 default 0, seed? integer 0..2147483647 default 0 }`,
  requires needs+activities; malformed values fail `world-host: npc "<id>" utilityRandomness must be an object`, `.jitter
  must be a finite number between 0 and 1000`, `.seed must be an integer between 0 and 2147483647`, or `requires needs and
  activities on the same NPC`) adds seeded random utility weighting with no client control: each decision adds
  `(utilityRandomUnit(seed, draws + index) * 2 - 1) * jitter` to every activity score after the deterministic terms and
  picks the highest (ties config order); `utilityRandomUnit` is a pure 32-bit MurmurHash3-style mix in `[0, 1)` (e.g.
  `(0,0) = 0.07026689755730331`, `(42,7) = 0.6482970004435629`). After each decision the NPC's draw counter advances by
  `activities.length` and is mirrored to validated host-local `WorldSave.npcUtilityDraws` (`npcId → integer 0..1e9`,
  absent unless a `jitter > 0` NPC has draws; key dropped when randomness/NPC is removed; never exported/imported/
  portalled or in `/worlds`/manifest). Restart restores the counter and continues the seeded sequence; `jitter: 0` and
  absent randomness consume no draws and keep the deterministic save/wire shapes. A seeded random-utility browser run
  (two Garden NPCs with three equal-utility 2 s activities `alpha`/`beta`/`gamma`; `steady` deterministic, `wanderer` with
  `{ jitter: 100, seed: 7 }`) watched for 15 s showed `steady` always `alpha` while `wanderer` varied `alpha → beta →
  gamma → beta`; HUD rows read `Steady tester · alpha | -2.5 / 0.5 | bored 0/100` and `Wanderer tester · alpha | 3.5 /
  0.5 | bored 0/100`; the save held `npcUtilityDraws: { wanderer: 24 }` (8 decisions × 3 draws, no `steady` entry) and
  `/worlds` exposed no randomness. Tilly/demo configure no randomness and stay deterministic. An optional world-level
  `npcSeparation` (`radius` 0.5..5 default 1.5, `strength` 0..1 default 0.5; errors `world-host: world "<id>"
  npcSeparation ...`; host-local, never in `/worlds`/manifest/saves) runs after each NPC tick: unordered pairs closer than
  `radius` are nudged apart — moving NPCs (`!stopped && !done && speed > 0`) each move half of `(radius - dist) * strength`
  when both move, the mover takes the full push against a stationary NPC, stationary pairs stay; exact overlaps use a
  deterministic pair-index direction; pushes are accepted only on walkable grid cells (else X-only/Z-only slide or no
  move). Only follower x/z change: routes, targets, schedule/utility state, yaw/speed and players are unaffected (no
  repathing or player avoidance); demo configs configure none. A browser run (two identical-route `twin-a`/`twin-b`
  walkers looped at 1.4 u/s) kept 1.798–1.859 m (avg 1.819, 107 samples) with `npcSeparation: { radius: 1.8, strength: 1 }`
  vs distance 0 for all 107 samples without it; `/worlds` exposed nothing. Screenshots:
  `docs/game-framework/images/one-game-world-lab-crowd-separation.png` and `...-baseline.png`. An optional world-level
  `npcPlayerAvoidance` (`radius` 0.5..5 default 1.2; errors `world-host: world "<id>" npcPlayerAvoidance ...`; host-local,
  never in `/worlds`/manifest/save) makes walking NPCs avoid connected players: if a connected session's stored player
  lies on the closed segment from the NPC's current position to its current target waypoint within `radius`, the host
  builds a temporary same-bounds/same-padding nav grid with the static obstacles plus one player box per connected player
  and A*-plans a detour (used only when it keeps `radius` clearance from every player); if no detour exists (target/own
  cell blocked, no route) the NPC waits (`speed: 0`, no movement/target advance). Once clear, the normal leg is rebuilt
  from the current position to the same target on the static grid (an active detour is kept if the straight leg would
  bend back inside `radius`, retried later); `playerAvoiding` is ephemeral and reset by schedule/utility resets; timers
  and needs keep advancing while waiting, and separation still runs after the tick. Only follower path/state changes:
  waypoints, target index, saves, events and interest shapes are untouched (interest carries x/z and speed 0 while
  held); players are not blocked or moved. A browser run (Garden walker `(-5,8) → (-5,-4)` at 1.0 u/s, player at
  `(-4.5,0)` on the snapped path) passed 0.204 m from the player with 0 m sideways deviation without avoidance, while
  `npcPlayerAvoidance: { radius: 1.2 }` deviated up to 2.0 m, kept 1.205 m minimum distance while passing and
  reached/stopped at the end waypoint (165 samples; `/worlds` exposed nothing). Screenshots:
  `docs/game-framework/images/one-game-world-lab-npc-avoidance.png` and `...-baseline.png`.
  Active activity id, remaining timer and pose stay ephemeral and `activity`, poses/speed remain authoritative. The demo
  gains a fifth NPC **Tilly** (gardener, speed 1.4) cycling resting at (2.5,6.5) 8 s → strolling 12 s → tending at
  (-4.5,1.5) 10 s → resting; both demo configs updated and demo tests extended. A browser run against a 4× faster Tilly
  saw resting → strolling → tending → resting → strolling → tending over 12.5 s (rest/tend stationary at speed 0,
  strolling at 1.4 u/s with changing positions) and the live demo showed Tilly strolling with the HUD activity. A second
  browser run (day 20 s, 6 s clear/rain; one NPC with `tend` 0/rain −150/night −150 vs `rest` 0/rain +10/night +10,
  1.5 s activities) collected 272 samples/105 steady: 40 tending samples in clear daytime, 27 resting in rain, 34 resting
  in clear night and 4 in night+rain, with zero steady wrong choices; transitions were tending → resting (rain) →
  tending (next clear day) → resting (rain), showing modifiers apply only at activity boundaries. The demo Tilly now
  carries rain/heat/night preferences (tend −10/−2/−6, rest +12/+2/+12, stroll −12/−3/−8) and player-presence
  preferences (tend radius 4/near +6, rest radius 5/near −12); the live demo showed five NPCs and Tilly resting →
  strolling in clear daytime, then resting → tending in heat. A third browser run (one NPC with `rest` utility 1 + radius
  5/near −20 vs `tend` utility 0 + radius 4/near +10, 1.5 s activities) recorded 98 samples over three phases: resting
  at `(2.5, 6.5)` with the player at spawn (6.96 m from the rest start, 4.74 m from the tend start), tending at
  `(-4.5, 1.5)` after the player walked to `(0, 3.4)` (3.92 m from the rest start, 4.92 m from the tend start, so only
  rest was near), and resting again at `(2.5, 6.5)` after the player walked to `(0, −3.4)`; transitions were resting
  (t≈0) → tending (t≈4.8 s) → resting (t≈10.8 s) with matching HUD rows. A fourth browser run with a real host restart
  (Plaza with Guide + Tilly, work start 10, +2/s, one 60 s tending activity) saw the needs HUD `work 12/100` →
  `work 22/100` over 5 s (snapshot 11.63 → 21.59), saved `npcNeeds.tilly.work = 25.25` (no Guide entry), then after
  restart/auto-reconnect needs resuming at 26.06 → 29.31 (HUD `work 26/100` → `work 29/100`) with Tilly re-tending at
  `(-4.5, 1.5)`; Guide had no needs row. The live demo showed Tilly's row (`work 4/100 → 5/100`, `rest 26/100 → 2/100`)
  while Guide/Moss/Pip/Bram exposed none. The world
  lab now has a
  **performance card**: live renderer telemetry (`world-lab-perf`: fps/draws/instances/renderScale/backing from
  `Scene.View.onFrame` into a ref, copied to React at 2 Hz; debug `perf`) and a persisted **Low-power mode** toggle
  (`world-lab-low-power`) switching `Scene.quality.medium` to `Scene.quality.low` plus a 30 fps cap and dynamic
  resolution scale 0.5–1 (`frameMs: 24`). Low-power starts on coarse-pointer/narrow (<768 px) viewports; the choice is
  stored in `localStorage` (`creaton.worldLab.lowPower`). A device-matrix run against a demo-like Garden (4 NPCs, 8
  props, 114 draws / 151 instances) measured desktop medium 60.3 fps at 1400×1000 (18.2 ms frame, 868 ms join, 21.8 MB
  heap, 51 resources/~2.06 MB), low-power on the same page 30.1 fps at a dynamic 0.42× scale (592×423 backing, ~18% of
  pixels, 24.1 MB heap) with the choice surviving reload, mobile 390×844 DPR2 touch defaulting to low-power at 30.1 fps
  / 244×528 backing / 17.3 MB heap with touch controls, and 4× CPU throttle medium ~61 fps (GPU-bound, ~1 ms sim) vs
  low-power ~30.2 fps. With the 45-prop nature scene, desktop medium held 59.9–60.2 fps at 1400×1050 (116 draws /
  203–211 instances, 25.2 MB heap, 742 ms join, 63 resources / 3.36 MB) and mobile 390×844 DPR2 touch low-power 30 fps /
  253×547 backing / 19.5 MB heap (872 ms join, 64 resources / 3.38 MB). Working budgets documented in gameweb README:
  join ≤3 s, transfer ≤4 MB (3.36 MB measured with the nature pack), desktop-medium ≥50 fps, low-power/mobile ≥28 fps,
  heap ≤40 MB, low-power backing ≤~35% of desktop pixels. Physical devices, long sessions and larger worlds remain
  unmeasured.
  `/lab/world` renders/interpolates NPCs (host NPCs use the skinned villager rig named by their `avatar` — Wren,
  gardener Moss or merchant Pip; players stay sprout), offers on-screen touch D-pad/Jump/E controls on coarse-pointer or
  narrow viewports (mobile 390×844 run verified move/release, jump, claim and plant; hidden on desktop), with activity
  labels, prompts talkable ones on E (Garden plots keep priority), shows broadcast dialogue and composes the café/homestead plus
  textured Quaternius nature scene. Optional Garden **energy** (config-gated; max/starting/costs/regen; plant/water/harvest
  charged once including through `interact`; `not_enough_energy`; per-player persisted pool, tick regen; `self.energy`/
  `energyMax` in interest and `/worlds.energy`; excluded from soft exports) is enabled in the demo garden (100 max,
  costs 5/2/3, regen 1.5/s) and shown in the world-lab HUD (`world-lab-energy`). Host-configured **rest spots**
  (`restSpots`: ≤8 benches per world with id/name/x/z/radius/cooldown, host-local `/worlds.restSpots`) back a
  host-authoritative `rest {spotId}` command: range and per-session/per-spot cooldown are re-checked host-side before
  `energy_full`; with energy enabled it refills the pool to max (`{spotId,name,at,energy,energyMax,restored}`), without
  energy it is a flavor action, and every success broadcasts `rest` (chat `<name> rested at the <spotName>`). The
  demo worlds place a bench spot at (3.2, 4) matching the bench prop/collision. A two-client browser run verified Alice
  farming down to 2.28, resting to 10/10 at the bench, broadcast chat, and the cooldown refusal on an immediate second
  E; `/lab/world` prompts `E — Rest at the <name>` after plot/NPC priority. Optional **Garden seasons** (`garden.seasons`:
  ≤8 wall-clock seasons with id/name/optional favored crop/growthMultiplier 0.25..4 and length 1..86400 s; `/worlds.seasons`
  and `world:interest.season`) freeze the favored crop's effective grow duration at planting (base / multiplier) and give
  +1 harvest when the current season favors the harvested crop; result/event shapes are unchanged and old saves fall
  back to the base duration. `/lab/world` shows `Season Spring · turnip growth ×2 · +1 harvest · 34% · 20s left`
  (`world-lab-season`); a two-client run verified live countdown, turnip ready in 2003 ms vs 4 s base, `turnip × 2` and
  `turnip harvested (x2)` on both clients, and no season HUD on an older host. The demo garden uses a 120 s
  spring/turnip, summer/tomato, autumn/carrot, winter-fallow cycle. A real browser host-restart run verified
  that clients show a reconnect notice while the host is down, auto-rejoin the restarted host on the same data dir, and
  keep position, claim/crop, inventory and energy; the restored crop then grew and harvested. Still partial: the
  controller is flat-ground without slopes/steps or Jolt, random/branching quest objectives, moving-platform/other
  dynamic-obstacle replanning are absent (optional host-level NPC crowd separation and connected-player avoidance exist;
  contextual rules, branching
  dialogue trees with host-side choice filtering, fetch quests including multi-item, repeatable, timed and sequential
  quests with per-step rewards/step lines, single-prerequisite/cross-NPC chains and
  needs-driven utility NPCs with weather/day-night and player-presence modifiers, optional seeded random weighting,
  persisted need values/random-draw counters and a needs HUD, plus optional NPC crowd separation and connected-player
  avoidance are in place, with demo quest-giver Bram, merchant Pip and utility-AI Tilly),
  no additional distinct
  villager designs are built yet and the crops/interior CC0 packs are not converted (the Quaternius nature pack is),
  deeper tools/economy (a general shop UI, starting tools) and deeper
  weather simulation (cloud/rain physics, cross-host calendar) are absent though quest-unlocked stat tools with optional
  durability and opt-in equip-mode switching, stock-limited NPC barter trades, optional host-local coins (coin-priced
  trades and quest coin rewards), deterministic host-timed crop pests and day/night phases plus a
  weather cycle with HUD overlays, forecast, energy-regen, planting-time growth, rain auto-watering effects and
  environment-driven 3D lighting are in place, physical-device/long-session performance coverage is still missing though an emulated browser device budget and
  low-power mode are in place, and the lab's standalone farm is not host gameplay. The client is now a responsive game HUD
  with an in-game menu, friends drawer, bottom Pocket/Chat, in-menu portal travel and URL-less auto-connect, but it is
  still the `/lab/world` reference route: no lobby, name picker, party/co-op UI, player collision, name tags/chat bubbles
  or audio yet. Legacy
  absolute `move` is disabled by default (`allowLegacyMove` opt-in). The world lab verifies manifests before using
  signed gameplay, and browser proofs/consent/commands now use shared framework helpers.
- **Federation proof:** two independent CLI hosts in `services/world-rooms/test/federation.test.ts`, with signed auth
  for join, accept, export and import.
- **Kind registry:** `crates/buzz-core/src/kind.rs` registers `KIND_WORLD_OFFER` (37025, parameterized replaceable) and
  the ephemeral `KIND_PLAYER_SESSION_PROOF` (27000). Relay ingest/scope/public-publish for 37025 is implemented in the
  repository; production relays must be redeployed. Host `offerRelayUrls` publishes, `directoryRelayUrls` queries, and
  `/offers` remains a local signed JSON view; global ranking/moderation is not built.
- **Recent pre-game additions:** event-based portal consent, NIP-07 extension sign-in, mutual-follow friends/private
  mutes in the client, host-wide admin ban/mute/kick plus host-local private friends/blocks/groups/reports and the
  moderation lab, relay offer publish/query, Garden-integrated claims, a 3D asset pipeline (Baku spike/homestead/
  villager, the textured Quaternius nature pack and the original HM-inspired crop/nature/building/character packs)
  loaded into One Game, the One Game capability spike lab, and the reusable gameplay layer + `/lab/play` with a
  five-clip sprout avatar.
  The gameplay layer is now a shared `@creaton/game-play` package: the host enforces per-world collision, `/lab/world`
  predicts with it and renders animated sprout avatars with follow camera/reconciliation, authoritative jump and
  interpolated remotes; remote `Use` replays from host Garden events. `/lab/world` now uses `walk` input intents,
  generic `player:action`, range-checked E interaction and signed `manifest.gameplay` (collision/range/spawn); legacy
  absolute `move` is disabled by default (`allowLegacyMove` opt-in); the host simulates configured A* NPC routes
  replicated through interest, fixed timed activity schedules (`activity` in interest), scripted NPC dialogue through
  `talk`/`npc:talk`, exposes decorative Baku and Quaternius nature scene props in `/worlds` for `/lab/world` to compose, and offers optional
  Garden energy with per-player costs, regen and persistence.

See [docs/game-framework/README.md](../docs/game-framework/README.md) for what is verified and what is not done
(account revocation/rate limits, relay deployment, portable/cross-host social state, player moderator roles/audit,
global ranking, hard assets, creator pipeline, host module registration, farm game, and optional
Trustgraphs/TEE/WAVS/ZK/Jev layers). The rest of
this file remains the scope plan.

## Why generic first

The protocol must be useful for more than a farm. A Harvest Moon / Animal Crossing MMO is the **first game to build on
the framework afterwards**, not the shape of the kernel. Farm plots, claims, crops, NPCs, seasons and story belong to a
world/game package; the kernel only carries identity, signatures, hosting, travel, value class and transport.

The framework still aims to make all of this possible:

- run any world on any host, choose another host or run your own;
- fork a ruleset or federate with servers on the same ruleset;
- move players between worlds through consenting portals;
- keep hard assets separately from host-local soft state;
- add social trust and NPC intelligence as optional layers.

## North-star application shape (later game, not v0)

**Homestead → town → portal**, not one open claimable world:

- **Homestead:** private persistent farm for one player or a small co-op group; friends visit through a portal.
- **Public town:** 16–32 player shard for festivals, shops, NPCs and social life.
- **Co-op town / neighborhood:** opt-in shared space with claims and role-based permissions.
- **Portal:** explicit consent boundary and transport handshake.

Claims are an **optional world feature/module**, not a protocol primitive. The kernel and reference SDK must work for a
plaza, a gallery, a racing lobby or a tag game with no claims at all.

## Non-goals for v0

- No farm game, art import, story, NPC content, seasons or claim system in the kernel.
- No one global seamless MMO world; no production deployment.
- No on-chain contracts, TEE, WAVS, ZK, Trustgraphs proof or Jev/LLM runtime yet.
- No full social network, marketplace, creator pipeline or asset indexer yet (interfaces only).
- No token/speculation design.

## Generic boundary

| Layer | Package | Ownership |
| --- | --- | --- |
| Protocol kernel | `@creaton/game-framework` | canonical JSON/hash, ruleset + manifest, server offers, portals, export envelope, value classes, command envelope, interest contract, extension interfaces |
| Generic world SDK | `@creaton/game-world-sdk` | interest grid, idempotent command handling, persistence adapter, world clock, portal/export, host config, lifecycle + hooks |
| World feature modules | optional packages | claims, plots, seasons, NPC scripts, inventory, social features — opt-in per world |
| First genre package | `@creaton/game-mmorpg` | persistent-world MMORPG/farm simulation and content (config, runtime, Garden, NPCs/quests/trades/coins, environment, demo worlds); consumes the SDK |
| Reference host service | `services/world-rooms` | Colyseus/HTTP transport, portals/directory/social/moderation/CLI; composes `@creaton/game-mmorpg` for the demo |
| Reference client | `gameweb` One Game lab | joins a world, renders in-range entities, sends commands |
| Identity / directory | Nostr | keys, portable profile, server offers, chat/invites |
| Value | L2 + contracts, later | hard assets, marketplace, bonds |
| Trust | Trustgraphs, later | weighted vouches, fair juries |
| Execution proof | TEE/WAVS/ZK, optional later | targeted claims only |

### Genre packages are not frameworks

Keep one genre-neutral kernel + SDK and build genre packages lazily; never fork the kernel per genre.

- `@creaton/game-mmorpg` exists now because the persistent Plaza/Garden worlds are real (MMORPG/farm first).
- A `game-fps` package would add a high-rate authoritative input/simulation runtime; a `game-racing` package would add
  a deterministic tick, rollback and replay. Both would consume `@creaton/game-framework`/`@creaton/game-world-sdk` and
  share identity/manifests/portals/exports. **Neither is pre-built**; the current command/interest SDK does not provide
  their tick models.
- A genre package is a **consumer** of the kernel/SDK (host config/runtime/simulation plus any client adapter), not a
  parallel framework. `game-mmorpg` is the first example.
- **Next seam:** `services/world-rooms` currently imports `@creaton/game-mmorpg`'s config/runtime directly (and calls
  `worldGenreFields` for `/worlds`). Extract a runtime/host-adapter interface before adding a second genre, so a host
  can compose any genre package without editing the transport.
- **Framework freeze (2026-12):** freeze new gameplay on the kernel/SDK/host service. New cozy-MMO features go into
  `@creaton/game-mmorpg`; `world-rooms` changes only for generic host fixes or the adapter seam.

## Protocol envelope decisions (locked before code)

- **Canonical hashing:** RFC 8785 JSON Canonicalization Scheme (JCS). Hashes are SHA-256 over
  `domain-separated bytes || JCS(payload)`. Signed objects name their domain, e.g.
  `creaton-game-world-manifest-v1`, `creaton-game-world-portal-v1`, `creaton-game-world-export-v1`.
- **One server key for v0:** a Nostr secp256k1 key. `serverPubkey` is its x-only pubkey. Protocol signatures are
  BIP-340 over the domain-separated SHA-256; Nostr offers are NIP-01 events signed with the same key.
- **Server vs operator identity:** manifest carries `serverPubkey` and `operatorPubkey`, with an optional
  `operatorSignature` binding. v0 may use the same key for both; delegated server keys are bound by the operator.
- **Key rotation:** old key signs a rotation record (or cross-signs the new manifest) naming the new key and cut-over
  time; old tickets expire; compromised keys are revoked.
- **Ruleset preimage:** `protocolVersion`, `gameId`, `engine`, `engineVersion`, `stateSchemaVersion`,
  `assetSchemaVersion`, `economyMode`, canonical `rules` parameters. `rulesetHash` is a **compatibility declaration**,
  not proof of equal code. `engineCodeDigest` and `attestationRef` are separate optional manifest fields; code
  equivalence needs attestation or reputation. Changing a rule rehashes.
- **IDs:** `worldId` = persistent world; `shardId` = live instance; `roomId` = Colyseus runtime ID; `serverId` = host.
  Manifest describes a world and its currently offered shards. One live shard per world in v0. A portal targets a world
  and optionally a shard; routing resolves a live server.
- **Interest:** one spatial grid/chunk per shard; interest radius with hysteresis. Only nearby players/NPCs/objects/
  boundaries are sent — never the whole world. The SDK owns the grid; each world declares what entities are interest-
  bearing.
- **Command envelope:** every mutation has a `commandId`, player pubkey, world/shard, expected ruleset and a typed
  payload. Handlers are idempotent; recent command IDs are kept per player; clients never send final authoritative
  state. The SDK provides validation hooks; the world/game module defines the command schemas.
- **Portal ticket:** `protocolVersion`, `rulesetHash`, `playerPubkey`, `sourceServerId`, `targetWorldId`, optional
  `targetShardId`, `exportId`/nonce, `issuedAt`, `expiresAt`, **source-server signature and player consent signature**.
  Target verifies source key against a trusted manifest, expiry, ruleset match, single-use nonce and player identity;
  tickets from unresolvable sources are rejected. Tickets never carry hard assets.
- **Export envelope:** structurally typed **soft** payload only; `formatVersion`, `exportId`, `playerPubkey`, source
  identity, `rulesetHash`, `exportedAt`, size cap and hash. Hard assets in the payload are rejected by type. Explicit
  import modes: `new-character`, `visitor-snapshot`, `merge`; never silently overwrite.
  Target stores used export IDs to stop replay. Copying soft state is allowed because it is non-transferable; claims/
  land are never copied.
- **Soft/hard invariant:** soft value must never convert into hard value directly or indirectly. If a soft item can be
  sold for hard currency, or used to buy something that can, it is not soft. Any off-chain item with an on-chain exit
  is labelled **IOU** with issuer/bond terms.
- **Nostr world offer:** distinct parameterized replaceable kind (proposed **37025**, not Play's 37022), tag
  `creaton-world-server`, `d = worldId:shardId:serverId`; tags carry ruleset, world, manifest hash and expiry; content
  carries the signed manifest. Directory only — never a join credential. Clients refresh; stale offers are hidden.
- **What follows a player between worlds:** identity, portable profile, hard assets, social graph; optional soft export
  where the destination ruleset accepts it. Claims, land and world-specific state are local.

## v0 milestones

### 0. Protocol kernel (`packages/game-framework`)

Dependency-light pure TypeScript with tests:

- canonical JCS hashing + domain separation;
- Nostr-key server identity, manifest sign/verify, rotation record, expiry;
- ruleset descriptor/hash and compatibility check;
- world/shard/observer manifests and Nostr world-offer template;
- portal ticket (server + player signatures) and export envelope;
- command envelope, value policy types (`hard`, `soft`, `reputation`, `IOU`);
- placeholder (small interfaces only): asset provider, player profile source, trust provider, NPC decision provider;
- **no claims model**: claims live in an optional world feature module.

### 1. Generic world SDK (`packages/game-world-sdk`)

- spatial interest grid with radius + hysteresis;
- idempotent command handling and recent-command cache;
- pluggable persistence adapter (JSON file first, Postgres later);
- world clock/tick and world seed;
- portal consume/issue helpers and export import with used-ID ledger;
- host config, manifest builder, health, moderation hooks;
- extension points for feature modules (claims, plots, social, NPC).

### 2. Two tiny reference worlds (`services/world-rooms`)

Same protocol/SDK, different content — the genericity test:

- **Plaza:** a walk-around shared room, presence, emotes/chat; **no claims, no crops**.
- **Claim/garden sandbox (optional feature module):** simple 3D area, a claimable plot, plant/water/harvest; proves
  claims are opt-in and not in the kernel.

Each: one Colyseus shard, one writer, atomic JSON snapshots, restart reload, interest filtering, command replay
protection, restart tests. The old JSON store is the v0 persistence seam; Postgres is next.

### 3. Host SDK / one-command local run

- `createWorldHost(config)` / CLI: world config, signed manifest, offer draft, health, data dir, backups doc;
- no production hosting claim yet; no chain.

### 4. One Game reference client (`gameweb` lab)

- Joins a `world-rooms` world using the SDK protocol, moves with `one/game`, renders in-range players and objects.
- WebGPU error/fallback path; existing FPS lab stays accessible.
- World-agnostic: the same client can render the Plaza and the Claim sandbox.

### 5. Federation proof

Two hosts, same ruleset:

- A and B manifests/offers; portal A → B with player consent;
- B accepts matching ruleset, rejects changed ruleset;
- soft export → import; hard assets rejected/untouched;
- mismatch = separate namespace, no shared value.

### 6. Docs and the next layer

- Protocol diagrams, threat model, host guide, “what follows between worlds”.
- Clear extension points for: on-chain hard asset provider, Nostr profile/social/discovery, Trustgraphs, TEE/WAVS/ZK,
  Jev/LLM NPCs, creator templates.
- **After v0:** build the farm MMO as the first game on the SDK; add host SDK/deployment hardening, portable profile/
  social, discovery/reputation/moderation, one hard asset class on L2; only then optional trust/proof layers.

## Trust and anti-cheat boundaries

- Hosts are trusted for **soft** gameplay state; that is acceptable only while soft value cannot exit.
- **Hard assets/currency** live on a shared ledger/contract; hosts read ownership and cannot mint.
- Off-chain items with an on-chain sale must be backed/issued by the shared registry, or explicitly labelled IOU.
- Trustgraphs addresses **Sybil/collusion/reputation**, not speedhacks, fabricated logs or modified server code.
- TEE/WAVS/ZK are optional, targeted execution-trust layers added after there is a real claim to prove; none is a v0
  prerequisite.
- **Don't build all nine missing framework pieces at once.** v0 proves the protocol + genericity + host choice; social,
  discovery, asset standards and creator templates are the next layer, not v0.

## Open decisions before code

1. Exact JCS field ordering and ruleset preimage parameters.
2. Persistence: file-backed JSON first; Postgres interface next.
3. Claim shape: deferred to optional feature module; rectangular grid first if/when built.
4. Soft export payload: plugin-defined **typed** schema inside the fixed envelope; not an opaque arbitrary bag.
5. Registry/platform co-signing: source server + player signatures are required in v0; platform co-sign is later.

## First implementation order

1. `packages/game-framework` protocol kernel + tests.
2. `packages/game-world-sdk` interest/commands/persistence + tests.
3. `services/world-rooms` Plaza first, then optional Claim sandbox + tests.
4. `gameweb` One Game lab against Plaza.
5. Two-host federation test.
6. Farm game on the SDK (after v0), then optional chain/trust/TEE/WAVS/Jev.

## Acceptance for v0

- Kernel tests pass with no chain/network dependency: forged signer, expired manifest/ticket, portal replay, ruleset
  mismatch, hard asset in export rejected, import replay/overwrite refusal, duplicate command, interest filtering.
- SDK + reference worlds: two clients sync, claim plugin unauthorized/overlap tests, restart persistence, one writer.
- The **same client/protocol** runs a no-claims Plaza and a claim-enabled sandbox without protocol changes.
- A portal between two same-ruleset hosts works; a different ruleset is refused.
- The old FPS lab remains accessible; WebGPU failure has a clear fallback.
- Docs state the honest label: **federated game-world protocol + reference SDK**, not yet a metaverse.
