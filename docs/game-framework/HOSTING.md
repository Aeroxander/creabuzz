# Hosting a world (v0 reference host)

`services/world-rooms` is a **reference host**, not a production platform. It is enough to run a persistent Plaza or
Garden locally, connect the One Game client, and prove federation with a second host. Treat the checklist at the end
as mandatory before exposing it to anyone.

> **Code placement (2026-12):** the persistent-world/farm game layer that these config options drive — `config.ts`,
> `runtime.ts`, `state.ts`, `garden.ts`, `environment.ts` and the demo worlds — now lives in
> [`packages/game-mmorpg`](../../packages/game-mmorpg). `services/world-rooms` is the generic host transport/service
> (Colyseus, HTTP, portals, directory, social/moderation, CLI). It loads a genre through the `WorldHostAdapter` seam;
> the farm adapter is [`@creaton/game-mmorpg/host-adapter`](../../packages/game-mmorpg/src/host-adapter.ts) and the
> second-genre example is [`@creaton/game-gallery/host-adapter`](../../packages/game-gallery/src/host-adapter.ts).
> The JSON config, defaults and demo worlds below describe the farm adapter; another genre supplies its own config
> and interest shape. See [FRAMEWORK_V1.md](FRAMEWORK_V1.md).

## Requirements and commands

```sh
. ./bin/activate-hermit        # pinned Node (24), pnpm and the rest of the toolchain
cd services/world-rooms
pnpm exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --port 4200
```

The farm adapter's defaults are:

- server id `local-host`, public URL `http://localhost:4200`, listen `127.0.0.1:4200`;
- two worlds on one host: **Plaza** (no claims) and **Garden** (claims/plots/crops);
- data directory `.data/world-host` (relative to `services/world-rooms`), containing `server.key` and `worlds/`;
- one live shard `main` per world;
- browser origins `http://localhost:3100` and `http://127.0.0.1:3100` (the local One client).

Useful flags: `--adapter <specifier>`, `--config <json>`, `--port`, `--host`, `--data-dir`, `--url`, `--server-id`,
`--key-file`. The adapter can also come from `WORLD_HOST_ADAPTER` or an `adapter` field in the raw config; the CLI
fails clearly when none is supplied. Package specifiers and local file paths both work. Run from
`services/world-rooms`; the client commands are in [gameweb/README.md](../../gameweb/README.md#one-game-world-lab).

The generic host has no world defaults. For the gallery genre, run
`pnpm exec tsx src/cli.ts --adapter @creaton/game-gallery/host-adapter --port 4210` and open
`http://localhost:3100/lab/gallery?host=http%3A%2F%2F127.0.0.1%3A4210`. Its config, wire shapes and tests are in
[`packages/game-gallery/README.md`](../../packages/game-gallery/README.md).

Example configs: [examples/local.json](../../services/world-rooms/examples/local.json),
[examples/federation/a.json](../../services/world-rooms/examples/federation/a.json),
[examples/federation/b.json](../../services/world-rooms/examples/federation/b.json).

## Configuration reference

```jsonc
{
  "serverId": "host-a",
  "url": "http://127.0.0.1:4210",       // public base URL advertised in manifests
  "dataDir": ".data/host-a",            // snapshots, locks, server.key
  "region": "local",                     // optional manifest metadata
  "operatorKeypair": "programmatic only",// not read from JSON; see HostIdentity in the SDK
  "ruleset": {                           // optional; defaults shared by all worlds on this host
    "gameId": "creaton-v0",
    "engine": "creaton-world-sdk",
    "engineVersion": "0.1.0",
    "stateSchemaVersion": 1,
    "assetSchemaVersion": 1,
    "economyMode": "none",
    "rules": {
      "tickRateHz": 10,
      "movement": { "speedUnitsPerSecond": 6, "boundsHalfExtent": 24 },
      "interest": { "enterRadius": 12, "exitRadius": 16, "cellSize": 8 },
      "chat": { "maxLength": 240, "minIntervalMs": 400 },
      "maxPlayers": 32
    }
  },
  "manifestTtlSeconds": 3600,
  "origins": ["http://localhost:3100", "http://127.0.0.1:3100"],
  "allowLegacyMove": false,          // extra opt-in for old absolute-move clients; default false
  "adminToken": "optional shared secret for /exports, /imports, /reports* and /moderation*",
  "trustedSourceManifests": [],         // or use trustedSourceUrls
  "trustedSourceUrls": ["http://127.0.0.1:4210/.well-known/creaton-worlds/plaza.json"],
  "directoryPeerUrls": ["http://127.0.0.1:4211/.well-known/creaton-worlds/garden.json"], // /directory only, not trust
  "offerRelayUrls": ["https://creaton.io"],       // publish kind-37025 offers via NIP-98 HTTP bridge
  "directoryRelayUrls": ["https://creaton.io"],   // query public world offers for /directory
  "maxExportAgeSeconds": 3600,
  "worlds": [
    {
      "worldId": "garden",
      "name": "Federation Garden",
      "kind": "garden",                 // "plaza" or "garden" in this reference service
      "description": "optional",
      "roomType": "world:garden",       // optional; must be unique; defaults to world:<worldId>
      "shardId": "main",
      "playerCapacity": 16,
      "features": ["presence", "chat", "emotes", "portals", "claims", "garden"],
      "collision": {                    // optional XZ obstacles the host enforces; omitted = empty
        "boxes": [{ "id": "crate", "minX": 2, "maxX": 4, "minZ": -1, "maxZ": 1 }],
        "circles": [{ "id": "tree", "x": -6.5, "z": -2.2, "radius": 0.8 }]
      },
      "npcs": [                         // optional deterministic host-side actors; omitted = none
        { "id": "guide", "name": "Guide", "kind": "guide", "avatar": "wren", "speed": 1.4, "loop": true,
          "route": [{ "x": -10, "z": -8 }, { "x": -10, "z": 8 }, { "x": -2, "z": 8 }],
          "dialogue": ["Welcome, traveler.", "Press E near a plot to garden."],   // optional; 1..16 lines, ≤280 chars
          "dialogueRules": [            // optional contextual lines; first matching rule wins, else base dialogue
            { "maxEnergy": 10, "lines": ["You look worn out. Rest a little."] },
            { "hasItem": "turnip", "minCount": 1, "lines": ["Fine turnip!"] },
            { "activity": "patrolling", "lines": ["I'm making my rounds."] }
          ],
          "schedule": [                 // optional contiguous cycle; segment routes override the base route
            { "from": 0, "to": 30, "activity": "greeting", "route": [{ "x": -2, "z": 0 }] },
            { "from": 30, "to": 90, "activity": "patrolling", "route": [{ "x": -10, "z": -8 }, { "x": -10, "z": 8 }] }
          ] },
        { "id": "elder", "name": "Elder", "kind": "elder", "speed": 1.4, "loop": true,
          "route": [{ "x": 4, "z": -4 }],
          "quests": [                   // optional quests; each needs accept + complete choices in the tree
            { "id": "turnip-errand", "title": "Bram's Turnip Errand",
              "need": { "item": "turnip", "count": 2 }, // or "need": { "items": { "carrot": 2, "turnip": 1 } }
              "reward": { "items": { "carrot": 1 }, "energy": 5 } }
          ],
          "dialogueTree": {             // optional branching conversation; not combinable with dialogue/dialogueRules
            "start": "greet",
            "nodes": [
              { "id": "greet", "text": "Need a hand?", "choices": [
                { "id": "yes", "label": "What do you need?", "next": "ask" },
                { "id": "handin", "label": "Here are your turnips.", "next": "thanks", "completeQuest": "turnip-errand" },
                { "id": "bye", "label": "Just looking.", "next": "farewell" } ] },
              { "id": "ask", "text": "Bring me two turnips.", "choices": [
                { "id": "ok", "label": "I'll be back.", "next": "accepted", "acceptQuest": "turnip-errand" } ] },
              { "id": "accepted", "text": "Two turnips, then. I'll be here." },
              { "id": "thanks", "text": "Just the thing! Take this carrot and a little energy." },
              { "id": "farewell", "text": "Mind the lantern on your way out." }
            ] }
        }
      ],
      "scene": {                        // optional decorative Baku GLBs; host-local, not signed gameplay
        "props": [
          { "asset": "cafe-set", "x": 5.2, "z": -2.8 },
          { "asset": "tree", "x": -15, "z": 6, "scale": 1 },
          { "asset": "well", "x": 9.5, "z": 5 },
          { "asset": "bench", "x": 3.2, "z": 4 },
          { "asset": "lantern", "x": 1, "z": 8.2 },
          { "asset": "fence", "x": 3, "z": 8.6 }
        ]
      },
      "spawn": { "x": 0, "z": 0 },      // optional default spawn for newly created players (within bounds)
      "garden": {
        "growSeconds": 20,              // 0 in tests for deterministic harvest
        "interactionRange": 2,          // metres from a plot edge for the proximity `interact` command
        "plots": [
          { "plotId": "plot-1", "x": -6, "z": -4, "width": 5, "depth": 5 }
        ],
        "crops": ["turnip", "carrot", "tomato"],
        "energy": {                      // optional per-player gardening stamina; omitted = disabled
          "max": 100, "starting": 100, "plantCost": 5, "waterCost": 2, "harvestCost": 3, "regenPerSecond": 1.5
        },
        "seasons": {                     // optional host-wall-clock season cycle; omitted = disabled
          "lengthSeconds": 120,
          "cycle": [
            { "id": "spring", "name": "Spring", "crop": "turnip", "growthMultiplier": 2 },
            { "id": "summer", "name": "Summer", "crop": "tomato", "growthMultiplier": 2 },
            { "id": "autumn", "name": "Autumn", "crop": "carrot", "growthMultiplier": 2 },
            { "id": "winter", "name": "Winter" }
          ]
        }
      },
      "tools": [                        // optional world tools; unlocked per player via quest rewards
        { "id": "hoe", "name": "Hoe", "effect": "plantEnergyDiscount", "value": 1 },
        { "id": "watering-can", "name": "Watering Can", "effect": "waterEnergyDiscount", "value": 1 },
        { "id": "sickle", "name": "Sickle", "effect": "harvestBonus", "value": 1 }
      ],
      "restSpots": [                    // optional benches/rest spots; omitted = none
        { "id": "bench", "name": "bench", "x": 3.2, "z": 4, "radius": 2.2, "cooldownSeconds": 10 }
      ],
      "environment": {                  // optional host-clock day/night + weather; omitted = disabled
        "dayLengthSeconds": 240,
        "weather": {
          "lengthSeconds": 45,
          "cycle": [
            { "id": "clear", "name": "Clear", "energyRegenMultiplier": 1, "cropGrowthMultiplier": 1 },
            { "id": "rain", "name": "Rain", "energyRegenMultiplier": 1.5, "cropGrowthMultiplier": 1.25, "watersCrops": true },
            { "id": "heat", "name": "Heat", "energyRegenMultiplier": 0.75, "cropGrowthMultiplier": 0.8 }
          ]
        }
      }
    }
  ]
}
```

- The **same ruleset** (including `rules`) is used for every manifest on a host. Two hosts federate only when their
  ruleset hashes match.
- `worlds` may hold one or many worlds. Each gets its own signed manifest, room type, runtime, snapshot and lock.
  The manifest advertises a single world and its shards (one live shard in v0).
- `features` is a declaration for clients/directories; claims/garden are only actually present when the runtime is
  Garden. A Plaza does not accept claim commands.
- `collision` is host-authoritative static XZ geometry used by movement. Boxes need finite
  `minX <= maxX`/`minZ <= maxZ`; circles need finite `x`, `z` and `radius > 0`; at most 256 of each per world.
  Malformed values fail startup rather than being dropped. When omitted, the layout is empty. The CLI default demo
  worlds and [`examples/local.json`](../../services/world-rooms/examples/local.json) include four pillar boxes at x/z ±12 that match the client's
  decorative pillars. `spawn` defaults to `{x:0,z:0}`, must be finite and within ±`boundsHalfExtent`, and is used only
  when a player is first created; existing saved positions are kept.
- `npcs` are host-controlled visual actors (not players). Routes/schedules/dialogue remain host config; optional
  world-level `npcSeparation` nudges overlapping NPCs apart and `npcPlayerAvoidance` lets walkers detour around connected
  players (see below), but utility
  NPCs persist their current **need values** in `WorldSave.npcNeeds` (see "Needs-driven NPCs" below). Each entry needs a
  non-empty `id` (unique per world after trim) and `name`, plus a `route` of 1..128 finite `{x,z}` waypoints within
  ±`boundsHalfExtent`; `kind` defaults to `"npc"`, `speed` (units/s) to `1.5` and `loop` to `true`. Optional
  `dialogue` is an array of 1..16 scripted lines (trimmed, non-empty, ≤280 chars each); omitted entries are silent.
  Optional `schedule` is an array of 1..16 contiguous `{from, to, activity, route}` segments (any input order; sorted at
  resolution) starting at `from: 0`, with finite `to > from`, non-empty `activity` ≤64 chars and a valid route; the last
  `to` is the cycle length and must be ≤86400 s. Gaps, overlaps, a non-zero first `from` and empty arrays fail startup.
  Limits: at most 32 NPCs per world and `speed` in `(0, 20]`; malformed entries fail startup rather than being dropped.
  When a world has NPCs the runtime builds a 1 m grid over the `collision` layout (boxes plus circle AABBs padded by 0.5),
  snaps a blocked start to the nearest walkable cell and path-finds every forward (and loop-back) leg at creation; an
  unreachable route fails runtime creation with `world-host: npc "<id>" route is unreachable`. Ticks advance each
  `PathFollower` once (loop-back/stop consumes the tick; residual time is not carried) independently of player presence.
  A route with `loop:false` stops at its last point with `speed: 0`; a one-point route stands still. Every observer's
  `world:interest.npcs` carries all of the world's NPCs (`id`, `name`, `kind`, `avatar`, `x`, `z`, `yaw`, current
  `speed`, `talkable`, `activity`, plus optional `needs` for utility NPCs), with no distance filtering. `avatar` selects the reference client's skinned
  rig: `wren` (default), `gardener`, `merchant`, `dog`, `hen`, `cow` or `sheep`; any other value fails startup
  (`world-host: npc "<id>" avatar must be one of wren, gardener, merchant, dog, hen, cow, sheep`). Avatar choice is client presentation only: it is not persisted, not in signed
  gameplay, and a client that lacks the named rig falls back to Wren, then sprout, then boxes. The reference client
  additionally maps the demo ids to original rigs (guide→Wren, pip→Pip, bram→Bram, moss/tilly→Tilly, biscuit→dog,
  nutmeg→hen, clover→cow, poppy→sheep) and draws players with `farmer.glb` (sprout/box fallbacks); the host
  `avatar` values stay wren/gardener/merchant/dog/hen/cow/sheep. Animal rigs load only the guaranteed Idle/Walk clips
  and fall back from a missing Run to Walk, or another missing state to Idle, rather than rejecting the rig. They
  never block players or
  write player state, are not part of the signed manifest `gameplay` descriptor and are not exported across portals;
  clients render and animate them from interest only. Optional `dialogueRules` (1..8 per NPC) add contextual talk lines,
  and optional `dialogueTree` replaces line/rule dialogue with a branching conversation of nodes and choices; optional
  `quests` add fetch quests accepted/completed through those choices and optional `trades` add barter offers; optional
  `needs` + `activities` replace fixed routes/schedules with needs-driven utility activity selection; see "Talking to
  NPCs", "Trading with NPCs" and "Needs-driven NPCs" below. The CLI defaults and
  `examples/local.json` include five villager NPCs in the Plaza and Garden, plus four animals in the Garden only:
  **Wren** (id `guide`, avatar `wren`; 90 s greeting/patrolling
  schedule, three base lines and low-energy/turnip/patrolling rules), **Moss** (avatar `gardener`; stationary at
  `(6.5, 6)` with activity `tending`, base lines and a carrot rule), **Pip** (avatar `merchant`; stationary at
  `(11.5, 1.5)` with activity `trading`, base lines, turnip and tomato rules, 15 seed trades for the 15-crop roster (4–30 coins
  each) and three stock-limited barter trades — Watering Can for 2 carrots (stock 1), Sickle
  for 2 turnips (stock 1) and Carrot for 1 turnip (stock 2)) and **Bram** (kind `elder`, default `wren`
  avatar; stationary at `(3.5, 1.5)`; a five-node dialogue tree with one repeatable fetch quest, `A turnip for the welcome table`: bring 1
  turnip for 2 carrots and the **Hoe** tool, and accept it again after each completion; the demo worlds enable
  `filterDialogueChoices` so unusable quest replies are hidden; no energy reward so the same NPC config is valid in both
  worlds) and **Tilly** (kind
  `gardener`, `gardener` avatar, speed 1.4; needs-driven utility AI: rests at `(2.5, 6.5)` for 8 s, strolls a three-point
  route for 12 s and tends at `(-4.5, 1.5)` for 10 s, repeating as needs change; one base talk line plus tending, resting
  and strolling lines via `dialogueRules`). The Garden then appends the original animals **Biscuit** (id `biscuit`,
  kind `animal`, avatar `dog`, speed 1.2, talkable loop in the clear side yard west of the farmhouse at
  `(-11,-16)/(-6,-16)/(-6,-12)/(-11,-12)`, six original action lines), **Nutmeg** (hen, speed 0.7, silent loop in front
  of the coop), **Clover** (cow, speed 0.9, silent loop in front of the barn) and **Poppy** (sheep, speed 0.8, silent
  loop in the east meadow). The silent three reject `talk` with `npc_no_dialogue` and gain no friendship points;
  Biscuit uses only the existing NPC talk + friendship paths (no trades, quests, schedules or needs). The Plaza stays
  human-only. `npc-avatars.test.ts` guards demo/example parity and checks that Biscuit's loop is more than
  `NPC_TALK_RANGE` plus the plots' interaction range away from every crop plot, so pressing E near him cannot be
  captured by plot focus.
- `scene.props` are **decorative only**, rendered by the reference client from the original **HM-inspired packs**
  (`/world-assets/hm/{nature,buildings}/*.glb`: oak, pine, bush, flower-bush, flowers, grass-tall, rock, mushroom,
  reeds, lilypad, farmhouse, barn, chicken-coop, shipping-bin, windmill, village-store) plus the older Baku
  `/world-assets/spike/{tree,cafe-set}.glb`, `/world-assets/homestead/{well,bench,lantern,fence}.glb` and the
  Quaternius CC0 `/world-assets/nature/{oak-tree,pine-tree,bush,flower-bush,flowers,grass,rock,mushroom}.glb`.
  Supported assets are those catalogue keys (`tree`, `cafe-set`, `well`, `bench`, `lantern`, `fence`, `oak-tree`,
  `pine-tree`, `bush`, `flower-bush`, `flowers`, `grass`, `rock`, `mushroom`, `hm-oak`, `hm-pine`, `hm-bush`,
  `hm-flower-bush`, `hm-flowers`, `hm-grass`, `hm-rock`, `hm-mushroom`, `hm-reeds`, `hm-lilypad`, `hm-farmhouse`,
  `hm-barn`, `hm-chicken-coop`, `hm-shipping-bin`, `hm-windmill`, `hm-village-store`); one shared
  `SCENE_ASSET_FILES` table in `@creaton/game-play` keeps the host allowlist and client loader in sync. Each prop has
  finite `x`/`z` within ±`boundsHalfExtent`, optional finite `yaw` in radians (default 0) and optional uniform `scale`
  in `[0.25, 4]` (default 1); at most 64 props per world. Malformed values or unknown assets fail startup
  (`world-host: scene ...`). Scene props are **not** signed, not in manifest `gameplay`, not persisted in `WorldSave`,
  and **do not derive collision**: declare matching `collision` boxes/circles separately when a prop should block
  players (the CLI demo and `examples/local.json` do this for their props). `/worlds` exposes the resolved `scene` as
  host-local convenience; older hosts omit it and clients then render no scenic props. The demo **plaza** scene has
  **54 props**: 47 HM nature props (4 oaks, 4 pines, 4 rocks, 6 bushes, 5 flowering bushes, 7 flower clumps, 12 tall
  grass clumps, 5 mushroom clusters), the village store at `(5.2, -2.8)`, well at `(9.5, 5)`, bench at `(3.2, 4)`,
  lantern at `(1, 8.2)` and three 2 m fence segments at `(3/5/7, 8.6)`. The **garden** has **58 props**: the same 47
  HM nature props, the farmhouse at `(0, -14)`, barn at `(14.5, -15.2)`, chicken coop at `(-14.5, -14.5)`, shipping
  bin at `(9.8, 0)`, windmill at `(0, -20)`, plus well/bench/lantern/fences (plots stay clear). Matching demo
  collision has **11 boxes / 14 circles in Garden** and **7 boxes / 14 circles in Plaza**: pillars, bench, combined
  fence box, the store box (Plaza) or five building boxes (Garden, derived from manifest footprints with a few
  centimetres clearance), well/lantern circles and 12 HM tree/boulder circles (trees r 0.55–0.70, boulders r 0.85–0.95).
  A separate tiled meadow layer paints `hm/ground/meadow.png` and instances `hm/nature/grass-tuft.glb` in four merged
  batches (1,035 tufts at 1.3 m desktop, 533 at 1.85 m mobile low-power), cut around plots/collision/spawn; it is
  client presentation only. The HM-inspired packs are original procedural work: crops 19 GLBs / 51,705 tris (five
  stages each), nature 12 / 8,663, buildings 6 / 30,951, characters 5 / 38,282; 42 GLBs / 129,601 tris / 10.4 MB /
  66 previews, Khronos glTF-Validator 0 errors/0 warnings, generators under `scripts/world-assets/hm-*`. The older
  homestead and Quaternius nature packs remain in the catalogue for compatibility and textured-import coverage.
  The CLI demo Garden's `cropTable` carries the 15-crop roster (15 spring/summer/autumn crops with reference seasons
  and growth days) and Pip sells all 15 seed packets plus three barter trades.
- `garden.energy` adds **optional per-player gardening energy** (stamina), disabled unless configured. `max` is required
  (finite, `> 0`, `≤ 10000`); `starting` defaults to `max`; `plantCost`/`waterCost`/`harvestCost` default to
  `4`/`2`/`3`; `regenPerSecond` defaults to `1`; all are finite in `[0, max]`, and unknown fields are dropped/malformed
  values fail startup (`world-host: garden energy for <worldId> ...`). Claim/unclaim/role/transfer commands are free;
  plant/water/harvest (direct or via `interact`, charged once) deduct their cost only after ownership/role/state/touch
  validation succeeds. If the player cannot afford the cost the host returns `{ ok:false,
  code:"not_enough_energy", error:"You're too tired. Rest a little before gardening." }` without changing crops,
  inventory, claims or energy. Energy is per player (co-owners pay separately), stored in the world save as
  `StoredPlayer.energy` (optional; old saves load and initialize lazily to `starting`), capped at `max`, and regenerated
  for every stored player on each tick by `regenPerSecond * dt` (rounded to 3 decimals). It survives reconnects and host
  restarts, but is **host-local**: soft exports/imports and portal transfers never include or overwrite energy; a target
  host starts/keeps its own pool. When enabled, `world:interest.self` adds `energy` and `energyMax` and `/worlds` adds
  `energy: { max, starting, plantCost, waterCost, harvestCost, regenPerSecond }`; without the config those fields are
  absent/null and behavior is unchanged. The CLI demo and `examples/local.json` enable it on the **garden** world with
  `{ max:100, starting:100, plantCost:2, waterCost:2, harvestCost:1, regenPerSecond:0 }` (daily stamina; plaza
  disabled). In a calendar Garden (below) `regenPerSecond` is ignored and every shared-day rollover restores `max`.
- `restSpots` adds **optional benches/rest spots** (`id` trimmed unique ≤64 chars; `name` 1..40 chars, default `bench`;
  finite `x`/`z` within `±boundsHalfExtent`; `radius` 0.5..8, default 2.2; `cooldownSeconds` 0..3600, default 10; at most
  8 per world; empty array allowed; unknown fields dropped). Malformed values fail startup with
  `world-host: restSpots ...`. A `rest { spotId }` command is range-checked on the host against the authoritative
  player position (`player` to spot centre ≤ `radius`), then checked for a per-session/per-spot cooldown before
  `energy_full`. When the world's Garden enables energy, rest restores the player's pool to `max` and returns
  `{ spotId, name, at, energy, energyMax, restored }`; without energy it is a flavor action returning `{ spotId, name,
  at }`. Every success broadcasts `world:event { type:"rest", data:{ from, name, spotId, spotName, at } }`. Cooldowns
  live only in the session (never saved, reset by reconnect) and failures do not extend them. The CLI demo and
  `examples/local.json` put a `bench` rest spot at `(3.2, 4)` with radius 2.2 and a 10 s cooldown in the Plaza,
  matching the decorative bench prop and its `2.28..4.12 × 3.61..4.39` collision box; the demo Garden keeps the
  location but uses a 600 s cooldown so the bench is a daily pause rather than a repeatable refill. The client prompts
  `E — Rest at the bench` inside that radius.
- `garden.seasons` adds **optional host-wall-clock seasons**. `cycle` is required (1..8 entries; each needs a trimmed
  unique `id` and a `name` of 1..32 chars; the host follows the `crops` list, so a season's optional `crop` must be in
  it; `growthMultiplier` is finite 0.25..4, default 1; omitting `crop` makes a fallow season). `lengthSeconds` defaults
  to 60 and must be finite 1..86400. Malformed values fail startup with `world-host: garden seasons for <worldId> ...`.
  The season is a pure function of host wall time: `index = floor(now / lengthSeconds) mod cycle.length`, with
  `progress` (0..1, 4 decimals) and `remainingSeconds` (3 decimals). A season's `growthMultiplier` applies **only to its
  favored crop**: at planting the host freezes the effective duration (`base growSeconds / multiplier`, rounded to
  3 decimals) onto the crop record; non-favored and fallow plantings store the base duration. Growth stages,
  `readyAt`, harvest readiness and `interact` use the stored duration, so a crop keeps its planting-time speed after
  the season changes; old crop records without it fall back to the configured base. With seasons disabled, crop records
  keep their original shape and behavior. Harvesting the **current** season's favored crop yields one extra item
  (`count = previous + 2`); a crop planted in-season but harvested out of season gets no bonus, and non-favored/fallow
  harvests yield one. The bonus applies to direct `harvest` and `interact`, with the energy harvest cost charged once;
  `harvest` result and `garden:harvested` data keep their shapes and carry the bonus count. `/worlds` exposes the
  resolved config as `seasons` (else null); `world:interest` adds `season: { index, id, name, crop, growthMultiplier,
  progress, remainingSeconds }` only when enabled, computed once per tick for every observer. Season state is derived,
  not persisted, signed or exported. The CLI demo and `examples/local.json` configure a 120 s four-season cycle on the
  **garden** (spring/turnip ×2, summer/tomato ×2, autumn/carrot ×2, winter fallow) for legacy helpers; the demo
  Garden's shared calendar (below) uses the same season ids/names for its 10-day seasons, so those legacy growth
  fields are ignored there. The plaza has none.
- `garden.calendar` adds an **opt-in shared day calendar** (the Harvest-Moon-style loop). It requires
  `garden.seasons` and `garden.cropTable`; omitting it leaves legacy timer crops and resolved shapes unchanged.
  `dayLengthSeconds` is finite 1..86400 (default 360), `seasonDays` integer 1..30 (default 10), optional `start`
  (`season` must name a configured season, `day` 1..`seasonDays`, `year` 1..9999, `weekday` 0..6 Monday=0;
  defaults first season/day 1/year 1/Monday) and optional `weather { seed? ≤64 chars, rainChance? 0..1 default 0.2 }`.
  The host persists `WorldSave.calendar { anchor, dayIndex }`; the date is shared and survives restarts, weather is
  deterministic per day (`clear`/`rain`; rain waters crops for that day), and the calendar drives
  `world:interest.calendar` plus the calendar-derived `environment` (legacy weather entries supply display names only;
  calendar worlds omit the legacy `season` view). `garden.cropTable` maps crop ids to
  `{ name?, seasons (1..8 configured ids), days ([d1,d2,d3], each 1..30), regrow? (1..30, at most the total days), harvest? (1..99, default 1),
  seedItem? (default `<id>-seed`), harvestItem? (unique, default id), sellPrice? (1..1e9, default 1) }`; 1..32 crops,
  and an explicit `garden.crops` list must match the table exactly. Crops live on `CropRecord.daysGrown`/`harvests`
  (optional validated integers); only watered nights advance growth; rain satisfies the day; soil dries overnight;
  out-of-season crops are cleared at the rollover (winter included) while tilled soil stays. `till` requires build
  permission, charges `plantCost` (Hoe discounts apply), is a free no-op when already tilled, and `interact` advances
  claim → till → plant → water → harvest. Planting requires tilled soil, an allowed season and one `seedItem`; failures
  are `plot_not_tilled`, `wrong_season` (with the crop's allowed seasons), `no_seed`, and `already_watered` for a
  second water in one day. Harvest yields `harvest + tool harvestBonus` of `harvestItem`; regrow crops keep the plot
  with `daysGrown = totalDays - regrow` and increment `harvests`. Every rollover restores all players' stamina to
  `max`; stale claims release their crop and `tilled` flag. `garden.shipping { cutoffHour? 0..24, default 17 }`
  requires calendar, crop table and world `coins`: `ship { item, count? 1..999 }` moves harvested produce from pocket
  to `StoredPlayer.shipment` while the calendar hour is before the cutoff (`shipping_closed` after it, `not_shippable`
  for non-crop items, `not_enough_items` when short), and the next rollover pays `sellPrice × count` coins, clears the
  shipment and emits `garden:shipment-paid`; the rollover also emits `garden:new-day`. `garden.calendar` cannot be
  combined with `garden.pests` (startup error). The demo Garden configures a 6-minute day, 10-day seasons,
  turnip [1,1,1] spring (sell 8), carrot [1,1,2] spring/autumn (sell 12), tomato [1,2,2] summer with regrow 2 (sell 20),
  30 starting coins, Pip's seed trades (4/6/10 coins) and a 17:00 cutoff. Full rules and browser evidence are in
  [packages/game-mmorpg/README.md](../../packages/game-mmorpg/README.md).
- `garden.cooking` adds **opt-in camp cooking**. `recipes` is an object of 1..8 recipes in config order; recipe ids are
  trimmed 1..32 chars. Each recipe has an optional `name` (trimmed 1..40, default id), `ingredients` (1..4 trimmed
  unique item ids, each integer count 1..99), optional `resultItem` (trimmed 1..32, default recipe id), optional
  `energy` (integer 1..10000; requires `garden.energy`) and optional `sellPrice` (integer 1..1000000000; requires
  `garden.shipping`); every recipe must set at least one of `energy`/`sellPrice`. Result items must be unique and must
  not collide with any crop id, seed item or harvest item, and a recipe's ingredients may not include its own result.
  Malformed config fails startup under `world-host: garden cooking for <worldId> ...` (including
  `requires Garden energy or shipping`, `.recipes must be an object`, `.ingredients must contain between 1 and 4
  items`, `.energy requires Garden energy`, `.sellPrice requires garden shipping`, and result collision errors).
  `cook { recipeId }` checks the recipe (`invalid_recipe`, `unknown_recipe`) and that every ingredient stack is owned
  (`missing_ingredients` with the short stacks) before consuming anything; success consumes the ingredient stacks
  (removing empty ones), adds one result, emits `garden:cooked` (`{ from, name, recipeId, recipeName, item, count }`)
  and returns `{ recipeId, item, count }`. `eat { item }` finds the recipe by result item, requires an owned dish
  (`unknown_meal`, `meal_not_owned`), enabled Garden energy (`energy_not_configured`), an edible recipe
  (`meal_no_energy`) and current stamina below maximum (`energy_full`) before consuming one dish; it restores
  `min(recipe.energy, max - current)`, emits `garden:ate` (`{ from, name, recipeId, recipeName, item, energy,
  energyMax, restored }`) and returns `{ item, energy, energyMax, restored }`. Dishes live in the existing per-player
  inventory; no new save field or manifest/portal data is added. `ship` accepts a recipe result when it has
  `sellPrice` (pending shipment and next-day payout use that price; recipes without `sellPrice` remain
  `not_shippable`). The demo Garden defines Turnip Stew (2 turnip + 1 carrot, +30 stamina, 32 coins), Carrot Soup
  (2 carrots, +22 stamina, 28 coins) and Tomato Salad (2 tomatoes + 1 turnip, +40 stamina, 56 coins); the Plaza has no
  cooking. `/lab/world` adds a Cookbook menu tab, dish counts in the Pocket and dish ship buttons.
- `garden.pests` adds **optional crop pests**: `afterSeconds` (integer 1..86400, default 10) is how long after planting a
  crop may be infested, and optional `weather` (1..8 unique trimmed ids naming configured environment weather entries;
  requires a world weather cycle) restricts spawning to those weather ids at the tick. Non-object or invalid values fail
  startup with `world-host: garden pests for <worldId> ...` (`must be an object`, `afterSeconds must be an integer
  between 1 and 86400`, `weather must be an array`, `weather requires configured environment weather`, `weather must
  contain between 1 and 8 entries`, `weather entry "<id>" must name a configured weather entry`, `weather entry "<id>" is
  duplicated`). When enabled, the garden tick gives each crop at most one pest once `now - plantedAt >= afterSeconds` and
  the weather filter (if any) matches: it records the crop's ready time on the crop record (`CropRecord.readyAt`,
  persisted and kept after clearing so a cleared crop never respawns a pest), sets `pest = now` and emits
  `world:event` `{ type: "garden:pests", data: { plotId, crop, at } }`. While `pest` is set, growth is frozen at the pest
  timestamp (stage/readiness use that effective time; the stored `readyAt` is unchanged during the infestation), direct
  `harvest` is refused with code `pests_present` ("Clear the pests first.") before any mutation/energy/event, and
  `interact` clears the pest only (no energy, no crop change; harvest permission required) by adding the paused duration
  `now - pest` to `readyAt` and deleting `pest`, emitting `{ type: "garden:pests-cleared", data: { plotId, crop, from } }`
  and returning `{ plotId, crop, pestsCleared: true }`. The next `interact` resumes the normal water/growing/harvest
  sequence. Dry and already-ready crops can be infested; clearing a ready crop keeps it ready. Interest plot views add
  `crop.pest: true` only while a pest is active and report the frozen `stage` (pest-free crop views are identical);
  `/lab/world` shows `· pests` in the plot row, prompts `E — Clear pests`, and logs `pests appeared on <plot>` /
  `cleared pests on <plot>` in chat. Pests are host config/tick state persisted only on crop records (`pest` and the
  optional `readyAt` marker, both validated on load); `/worlds`, manifests and exports gain nothing and the demo has no
  `pests`. A browser run (grow 8 s, energy 20, costs 1/1/1, regen 0, `pests: { afterSeconds: 2 }`) watered a crop
  (energy 18, stage 1), then saw pests at ~2.1 s (crop `pest: true`, row `turnip stage 1 · pests`, hint `E — Clear
  pests`); after 2.5 s more the stage was still 1 and `readyAt` unchanged. Pressing E cleared the pest for free (energy
  still 18, `readyAt` shifted +2.74 s, row no longer showed pests, hint back to growing); the crop then reached stage 3,
  harvesting charged 1 energy and gave turnip ×1, and chat contained `pests appeared on plot-2`, `cleared pests on
  plot-2` and `turnip harvested (x1)`. Screenshot: `images/one-game-world-lab-pests.png`.
- `environment` adds **optional host-wall-clock day/night and weather**, disabled when omitted. `dayLengthSeconds`
  defaults to 600 and must be finite 1..86400; `weather` is optional and has `lengthSeconds` (default 60, 1..86400) and
  `cycle` (1..8 entries with trimmed unique `id` and `name` ≤32 chars, `energyRegenMultiplier` 0..4 default 1,
  `cropGrowthMultiplier` 0.25..4 default 1 and optional `watersCrops` boolean default false; unknown fields dropped).
  Malformed values fail startup with
  `world-host: environment for <worldId> ...`. The time of day maps
  the wall-clock cycle onto 24 hours: `hour = (now mod dayLength) / dayLength × 24`; phases are `night` (<5.5 or ≥20 h),
  `dawn` (5.5–7.5), `day` (7.5–18) and `dusk` (18–20), with darkness 0.45/0.2/0/0.2. Weather selects
  `floor(now / lengthSeconds) mod cycle.length` with `progress` and `remainingSeconds`. `/worlds` exposes the resolved
  `environment` config (else null); `world:interest` adds `environment: { timeOfDay: { hour, phase, darkness }, weather?:
  { index, id, name, energyRegenMultiplier, cropGrowthMultiplier, watersCrops, progress, remainingSeconds, next: { index, id, name } } }`
  only when enabled (weather only when a cycle is configured), computed from the same per-tick clock read for every
  observer; `next` is the following cycle entry (wrapping). Weather has three host-side gameplay effects: while `watersCrops` is true the Garden tick sets `watered = true` on every
  still-dry crop (any plot/owner, online or offline) with no water-energy charge, no claim-touch/`lastActiveAt` extension
  and no event — rain does the watering step for free; crops already watered are untouched, dry crops stay dry under
  weather with the flag false, and a rain-watered crop stays watered after the weather changes. Garden energy
  regeneration is multiplied by `energyRegenMultiplier` (all stored players including offline; cap/rounding unchanged;
  `/worlds.energy.regenPerSecond` remains the base), and crops planted during the weather freeze their effective growth
  duration as `base growSeconds / season favored multiplier (if any) / cropGrowthMultiplier` (3 decimals) on the crop
  record; weather at planting only, frozen across later weather changes, stacking multiplicatively with seasons, with
  old crop records falling back to the configured base. A world with seasons or weather writes `growSeconds` (a
  `season` marker only for favored crops); a world with neither keeps the old 3-key crop record. Weather still applies
  with no Garden energy; time-of-day-only environments do not affect growth. Environment is derived, not saved, signed
  or exported. The CLI demo and `examples/local.json` enable it in both worlds with a 360 s day and a 45 s clear/rain/heat
  cycle (regen ×1/×1.5/×0.75; growth ×1/×1.25/×0.8; rain has `watersCrops: true`). In the Garden's calendar mode the
  sub-day gameplay multipliers are superseded by the daily roll (neutral multipliers); the Plaza and legacy worlds
  keep them. The host sends only this environment
  data: the reference client's HUD, overlays and 3D lighting (sun/sky/ambient and lantern glow) are presentation-only
  and add no wire fields, host state or gameplay effects.
- `tools` defines **optional world tools** unlocked per player by quest rewards, barter trades or upgrades (the demo configures no free starter tools).
  Each entry has a trimmed unique `id` (1..32 chars), `name` (1..40 chars), `effect` one of `plantEnergyDiscount`,
  `waterEnergyDiscount`, `harvestEnergyDiscount` or `harvestBonus`, `value` (finite >0..10000 for discounts; integer
  1..10 for `harvestBonus`), optional `uses` (integer 1..10000; omitted = unlimited) and optional upgrade links
  `upgradeFrom` (another configured tool id) with `upgradeCost` (integer 1..1000000000; both required together and
  only allowed when world `coins` is configured); 1..8 entries; malformed values
  fail startup with `world-host: tools for <worldId> ...` (invalid `uses` as `... [i].uses must be an integer between 1
  and 10000`; upgrade links fail on missing fields, unknown/self sources, a source used by two tools or a cycle).
  Quest rewards may list `tools: [id, ...]` (1..8 unique ids that must name configured tools; a tool can also be the
  only reward); completing the quest or barter trade, or running `upgradeTool`, grants those ids permanently to that player's `StoredPlayer.tools` (ordered,
  deduplicated, capped at 32, validated on load, persisted; **host-local**, never in soft exports/imports or portals).
  Owned tools still present in the world's config apply host-side to direct and `interact` Garden actions: matching
  energy discounts sum and reduce the action's energy cost (clamped at 0; the `not_enough_energy` check uses the
  reduced cost; energy disabled means discounts have no effect), and `harvestBonus` values sum into the harvest count
  (`inventory + 1 + seasonBonus + toolBonus`, direct/`interact`, with or without energy). Result/event shapes are
  unchanged. `/worlds.tools` exposes the resolved tool list (else null); with tools, `/worlds.toolMode` also reports
  `"stack"` or `"equip"` (unsigned convenience). `world:interest.self.tools` is present only when the world configures
  tools (empty `[]` until a tool is owned) and lists owned tools in config order as `{ id, name, effect, value }`.
  **Tool switching (equip mode):** an optional world-level `toolMode` is `"stack"` (default) or `"equip"`; any other
  value fails startup with `world-host: tools for <worldId> toolMode must be "stack" or "equip"`, and setting it
  without `tools` fails with `world-host: tools for <worldId> toolMode requires configured tools`. In `stack` mode the
  rules above apply unchanged (the CLI demo and `examples/local.json` stay in `stack`). In `equip` mode only one active
  tool applies to Garden actions: `StoredPlayer.equippedTool` when it names an owned tool that is still configured,
  otherwise the first owned configured tool in world config order, otherwise none. Only that tool's matching energy
  discount or `harvestBonus` applies (never a sum), with the same clamp-at-0, `not_enough_energy`, energy-disabled
  harvest and seasonal stacking rules as stack mode. The host-local `equipTool { toolId }` command checks payload shape
  (`invalid_tool`, "Choose a tool to equip."), joined player (`not_joined`), configured tools
  (`tools_not_configured`), world mode (`tool_mode_stacked`, "This world applies all owned tools automatically."),
  the configured tool (`unknown_tool`) and ownership (`tool_not_owned`, "You don't own that tool.") in that order;
  failures mutate nothing. Extra fields are ignored, there is no range/cooldown/mute gate, success is idempotent and
  sets only `StoredPlayer.equippedTool`, marks the save dirty, returns `{ toolId, name, at }` and emits no world event
  (other players' equip state is not broadcast). In equip mode a quest or trade tool grant auto-equips the first owned
  configured tool only when no valid active tool is recorded (a valid selection is kept); loading a save sanitizes an
  invalid/absent selection to the first owned configured tool when one exists. `StoredPlayer.equippedTool` is trimmed
  1..32 chars when present (validated on load; old saves load without it), host-local and never carried or cleared by
  soft exports/imports or portals; stack worlds never write it. Whenever tools are configured,
  `world:interest.self.equippedTool` is also present: the active id in equip mode, or `null` in stack mode / when none
  is owned. `/lab/world` shows the plain `Tools: <names>` line (`world-lab-tools`) in stack mode and clickable
  `world-lab-tool-<id>` buttons with `aria-pressed` when `equippedTool` is non-null; clicking sends
  `equipTool { toolId }` and refusals appear in `world-lab-command-error`. The CLI demo and `examples/local.json`
  define the base `hoe` (plantEnergyDiscount 1), `watering-can` (waterEnergyDiscount 1) and `sickle` (harvestBonus 1)
  in both worlds without `toolMode` (so `stack`) and without `uses` (unlimited); the Garden additionally defines
  `copper-hoe` (plantEnergyDiscount 2, upgradeFrom hoe, 60 coins), `copper-watering-can` (waterEnergyDiscount 2,
  upgradeFrom watering-can, 80 coins) and `copper-sickle` (harvestBonus 2, upgradeFrom sickle, 100 coins), while the
  Plaza keeps only the base tools. Bram's errand rewards 2 carrots plus the Hoe. A browser run of an
  equip-mode Garden (tools granted by a one-turnip trade) confirmed: no tools 3/2/1 yielding 1; Hoe equipped 2/2/1
  yielding 1; Watering Can equipped 3/1/1 yielding 1; Sickle equipped 3/2/1 yielding 2; HUD buttons switched
  `equippedTool` with `aria-pressed`, and after a real host restart the Sickle/energy 8/4 turnips persisted with the
  Sickle button still pressed.
  **Tool upgrades:** the host-local `upgradeTool { toolId }` command names the target tool. Checks run in order:
  payload (`invalid_tool_upgrade`), session (`not_joined`), configured target (`unknown_tool`), configured upgrade
  (`tool_not_upgradable`), target already owned (`tool_already_owned`), source owned (`tool_upgrade_needs_source`),
  and affordable coins (`tool_not_enough_coins`); extra fields are ignored and there is no range/cooldown/mute gate.
  On success the host deducts `upgradeCost`, removes the source tool and its `toolUses` entry, grants the target and
  initializes charge-limited targets to full, switches an equip-mode player whose active tool was the source to the
  target, emits `tool:upgraded` (`{ from, name, toolId, toolName, fromToolId, fromToolName, cost, at }`; generic
  `player:action` also fires) and returns `{ toolId, toolName, fromToolId, cost }`; refusals change nothing and emit
  nothing. `/worlds.tools` includes the resolved upgrade fields, and `world:interest.self.toolUpgrades` lists
  `{ fromToolId, toToolId, name, cost }` in config order only in worlds that configure upgrades. `/lab/world` renders
  a `world-lab-tool-upgrades` row with `world-lab-tool-upgrade-<fromToolId>` buttons only for owned source tools, and
  logs the event as `upgraded Hoe to Copper Hoe for 60 coins`. A Chromium run on an upgrade-configured Garden at
  1400×1050 and 390×844 bought a Hoe, saw `Upgrade Hoe to Copper Hoe for 60 coins`, upgraded (coins 199 → 139), got
  `Tools: Copper Hoe`, lost the upgrade button, logged the event, and had no page scroll.
  **Tool durability:** a tool with `uses` has a maximum charge count; remaining charges live per player in the host-local
  `StoredPlayer.toolUses` map (`toolId → integer 0..10000`; optional so old saves load, validated on load, persisted,
  never carried or cleared by soft exports/imports or portals). A configured tool with no saved entry starts at full
  `uses`; an unlimited tool (`uses` omitted) ignores stale entries. Only active tools (stack: all owned configured;
  equip: the resolved active tool) with remaining > 0 contribute. Successful plant/water/harvest actions consume 1
  charge from each contributing matching discount tool when energy is enabled (even when the cost clamps to 0; an
  energy-disabled world consumes no discount charges), and a successful harvest consumes 1 from each contributing
  `harvestBonus` tool with or without energy. Refused actions (`not_enough_energy`, plot state/ownership/crop errors)
  consume nothing, and `interact` consumes exactly once per action. Exhausted tools stay owned but contribute nothing
  (in equip mode an exhausted equipped tool gives no effect from other owned tools). Quest and trade tool grants
  initialize charge-limited tools to full; a repeatable quest re-granting an already-owned tool refills it (trade
  `trade_already_owned` refusal is unchanged). Raising `uses` keeps the lower saved remaining, lowering it clamps on
  read, removing `uses` makes the tool unlimited again. `/worlds.tools` exposes `uses` only for configured tools, and
  `world:interest.self.tools[]` gains `uses` (max) and `usesLeft` (remaining, clamped) only for them (unlimited tools
  keep the exact prior `{ id, name, effect, value }` shape). `/lab/world` labels charge-limited tools as e.g. `Hoe
  (2/2)` in the stack `Tools:` line and equip buttons (unlimited tools keep plain names). The CLI demo tools have no
  `uses` (unlimited). A browser run (Hoe 2 uses, Watering Can 2, Sickle 1; energy 60, costs 3/2/1, grow 2 s, regen 0)
  first farmed a turnip with no tools at 3/2/1 (yield 1), then traded it for all three tools with HUD
  `Tools: Hoe (2/2) · Watering Can (2/2) · Sickle (1/1)`. Loop 1 cost 2/1/1 and yielded 2 (HUD `Hoe (1/2) · Watering
  Can (1/2) · Sickle (0/1)`); loop 2 cost 2/1/1 and yielded 1 (HUD charges all 0); loop 3 cost 3/2/1 and yielded 1;
  the save held `toolUses = {hoe:0, watering-can:0, sickle:0}`. After a real SIGTERM restart the HUD still read
  `Tools: Hoe (0/2) · Watering Can (0/2) · Sickle (0/1)` with energy 40 and turnip ×4 persisted. Screenshot:
  `images/one-game-world-lab-tool-durability.png`.
- `coins` enables an optional host-local **currency**: `{ starting?: number }` with integer `starting` 0..1000000000
  (default 0; non-object or invalid starting fails `world-host: world "<worldId>" coins ...`). Omitted means coin-free
  (the demo worlds use `starting: 30` for the seed shop and shipping; omit the field for a coin-free world). Balances live per player in optional `StoredPlayer.coins` (integer 0..1000000000,
  validated on load; old saves load; absent = configured starting; host-local and never carried or cleared by soft
  exports/imports or portals; stale values ignored in coin-free worlds). Every addition clamps at 1000000000 and balances
  are never negative. Quest rewards (`reward.coins`, integer 1..1e9) and trades (`give.coins` / `receive.coins`, integer
  1..1e9) may use coins only when the world configures `coins`; bounds/coin-free violations fail under
  `world-host: npc "<id>" quests[i].reward.coins ...` / `trades[i].give.coins ...` / `.receive.coins ...`.
  `world:interest.self.coins` is present only for coin worlds with the effective integer balance; quest reward views gain
  `reward.coins` only when configured (otherwise reward shapes are identical); `/lab/world` shows `Coins N`
  (`world-lab-coins`) when `self.coins` is present and `N coins` in the quest tracker reward text. Coins add nothing to
  manifests, `/worlds`, exports/imports or portals. A browser run (starting 2 coins; Pip sells `Carrot (3 coins)` with
  stock 2 and buys `Sell turnip (2 coins)`) showed HUD `Coins 2`; a purchase with 2 coins was refused with "You don't
  have enough coins." (coins 2, stock `2 left`, inventory unchanged), selling a turnip gave `Coins 4`, buying a carrot
  gave `Coins 1`/stock `1 left`, a second purchase at 1 coin was refused, and selling another turnip then buying gave
  `Coins 0` with the buy button `Sold out`/disabled. The save held `coins: 0` and `tradeCounts.pip["buy-carrot"] = 2`;
  after a real SIGTERM restart the client auto-reconnected with `Coins 0`, carrot ×2 and the sold-out button persisted.
  Screenshot: `images/one-game-world-lab-coins.png`.
- `allowLegacyMove` is **false by default**: the legacy absolute `move {x,z,yaw?,jump?}` command is rejected with
  `legacy_move_disabled` on public/default hosts. Set `"allowLegacyMove": true` only for old clients/tests that cannot
  send `walk` input intents. The reference client `/lab/world` uses `walk`. `/worlds` exposes the host-level flag.
- **Signed gameplay descriptor:** every manifest now carries `gameplay` with `schema: "creaton.gameplay.v1"` —
  `{ schema, collision, boundsHalfExtent, playerRadius, interactionRange, spawn }` — covered by the manifest signature
  and hash. `/worlds` keeps the equivalent convenience fields (`collision`, `boundsHalfExtent`, `playerRadius`,
  `interactionRange`, `spawn`) for older clients; the signed `manifest.gameplay` is authoritative. `verifyManifest`
  authenticates it on trust-aware paths; `/lab/world` verifies each manifest (signature, expiry, server/world binding)
  before using `manifest.gameplay`, drops invalid/expired worlds, refuses unverified joins and falls back to `/worlds`
  fields only when a verified manifest has no `gameplay`. Gameplay data is not carried across portals: each host
  enforces its own signed manifest.
- **CLI key handling:** the CLI reads/generates `${dataDir}/server.key` (hex, mode 0600). Losing this key means old
  manifests/tickets/exports can no longer be verified as this host; rotate before losing it or restore from backup.
  The library supports an `operatorKeypair`/`operatorSignature` binding for delegated server keys; the CLI does not
  yet load a separate operator key file.
- Ruleset changes: if a stored snapshot's ruleset hash differs from the current manifest, the host refuses to load and
  asks you to start a new world/data directory. This prevents silently mixing namespaces. Deliberately fork with a new
  `worldId` or wipe/archive the old data dir.

## Data directory, snapshots, backups, one writer

```text
<dataDir>/
  server.key                     host signing key, 0600
  worlds/
    plaza.json                   authoritative snapshot (world, shard, kind, rulesetHash, clock, players, claims, crops, ledger,
                                 optional npcNeeds for utility NPCs)
    plaza.lock                   single-writer pid lock (while a host is running)
    garden.json
    garden.lock
  moderation.json                host-wide bans and mutes (all worlds/sharded players)
  social.json                    host-local friend requests/friendships/blocks, groups/invites and reports
```

- **One writer per world shard.** The runtime acquires an exclusive `*.lock` file before loading; a second host
  process pointed at the same data directory fails with the live holder's pid. Stale locks from dead processes are
  reclaimed once. Do not edit snapshots underneath a running host and do not run two writers against one JSON file.
- **Atomic snapshots.** Saves go to a temp file in the same directory, are fsynced, then renamed over the snapshot.
  A crash leaves the previous or new snapshot, not a truncated file. Saves are queued; the runtime writes at most about
  once per second while ticking and flushes on commands/leave/shutdown. A failed write keeps the dirty flag set and
  retries; errors are logged and shutdown does not silently drop them.
- **What survives a restart:** players (position/name/inventory/profile and optional Garden energy), Garden claims and crops, the world clock,
  used portal nonces and used export ids, plus host moderation (`moderation.json`) and the host-local social graph and
  reports (`social.json`). Ephemeral sessions, chat log, in-flight command results and NPC positions do not survive; the
  reference client detects the closed room, shows a reconnect notice, probes `/worlds` and runs a normal signed join once
  the host is back, then re-syncs position/claim/crop/inventory/energy from the snapshot. Intentional world switches and
  cross-host travel do not trigger reconnect. `social.json` and `moderation.json` are not part of any world snapshot or
  soft export and are never federated automatically.
- **Backups:** with the host stopped, copy the data directory (including `server.key`). While running, take a copy of
  the current `*.json` snapshot; atomic rename means any complete read is a valid snapshot, but for a consistent
  backup use the stop/copy/start procedure. Keep the key separately from the snapshots. v0 has no built-in backup
  scheduler.
- The engine/world semantics are not in the snapshot beyond generic player/profile/inventory and Garden fields.
  A future version with Postgres should implement the same `SnapshotStore` seam; the one-writer rule still applies
  to a shard unless the store provides cross-process locking.

## HTTP surface

All routes are on the same origin as Colyseus. Browser CORS uses the configured `origins`; **POST/GET with no Origin
header (server-to-server, curl) is allowed**. `OPTIONS` preflights are answered by Colyseus before the host's express
middleware; its allowlist is extended to `Content-Type, Authorization, X-World-Admin-Token` so browser clients can call
admin routes. Colyseus matchmaking routes use the same allowlist.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | `{ ok, serverId, url, protocolVersion, worlds: HostHealth[] }`; each world reports manifest expiry/expiring-soon, tick, players, capacity, uptime |
| GET | `/.well-known/creaton-worlds.json` | `{ protocolVersion, serverId, manifests: SignedWorldManifest[] }` |
| GET | `/.well-known/creaton-worlds/:worldId.json` | one signed manifest, or 404 |
| GET | `/worlds` | live directory: `{ serverId, allowLegacyMove, worlds }`; each world has world metadata, signed manifest (with `gameplay`), runtime `roomId` (ephemeral), player count, plus convenience `collision` (`boxes`/`circles`), `boundsHalfExtent`, `playerRadius`, `interactionRange` (Garden, else null), `spawn` for client prediction/prompts, host-local decorative `scene` (`{ props: [{ asset, x, z, yaw, scale }] }`), `energy` (resolved Garden energy config, else null), `restSpots` (resolved `{ id, name, x, z, radius, cooldownSeconds }[]`, always present, empty when none), `seasons` (resolved `{ lengthSeconds, cycle: [{ id, name, crop, growthMultiplier }] }`, else null), optional Garden `calendar` (`{ dayLengthSeconds, seasonDays, start, weather }`), `crops` (ordered ids), `cropTable` (resolved entries with `id`, `name`, `seasons`, `days`, `regrow`, `harvest`, `seedItem`, `harvestItem`, `sellPrice`), `shipping` (`{ cutoffHour }`) and, only when configured, `cooking` (`{ recipes: { <id>: { name, ingredients, resultItem, energy?, sellPrice? } } }`), `environment` (resolved `{ dayLengthSeconds, weather?: { lengthSeconds, cycle: [{ id, name, energyRegenMultiplier }] } }`, else null) and `tools` (resolved `{ id, name, effect, value }[]`, else null) |
| GET | `/directory` | seed-host directory: own worlds + trusted manifests + lazily fetched `directoryPeerUrls` + verified kind-37025 offers from `directoryRelayUrls`; returns `{hosts, errors}` |
| GET | `/offers` | signed NIP-01 kind-37025 world offers as JSON, one per world/shard; 503 if a manifest expired. With `offerRelayUrls` configured the CLI also publishes these to relays. |
| POST | `/portals/issue` | source host co-signs a player-consented ticket (player secret never sent) |
| POST | `/portals/accept` | target verifies player auth + ticket and consumes it; returns join target info |
| POST | `/exports` | source host creates a signed soft export for an authenticated player |
| POST | `/imports` | target host imports a soft export under an explicit mode, with player auth |
| GET | `/moderation` | admin-only: host-wide sorted `banned` and `muted` pubkeys |
| POST | `/moderation/ban` | admin-only: persist ban, kick active sessions; refuses future joins |
| POST | `/moderation/unban` | admin-only: remove ban |
| POST | `/moderation/mute` | admin-only: persist mute; chat/emote rejected, movement remains |
| POST | `/moderation/unmute` | admin-only: remove mute |
| POST | `/moderation/kick` | admin-only: close active sessions for a pubkey without banning |
| POST | `/social/*` | player-authenticated (`social` kind-27000 proof) host-local friends, blocks, groups and report filing; see [Private social graph](#private-social-graph-groups-and-reports-host-local) |
| GET | `/reports` | admin-only: report list, newest first; optional `?status=open\|resolved\|dismissed` |
| POST | `/reports/:id/resolve` | admin-only: resolve an open report with `{ action: "dismiss"\|"mute"\|"ban", note? }` |

### Access control

- **Every join requires a signed player session proof.** Pass `auth` in the Colyseus join options: a NIP-01 event of
  kind **27000** signed by the claimed player key, purpose `join`, matching `serverId`/`worldId`/`shardId`, with a
  random nonce and expiry. Proofs are single-use by event id and persisted in the runtime's transfer ledger. Missing,
  invalid or replayed proofs fail the join. See [PROTOCOL.md](PROTOCOL.md#player-session-proofs-kind-27000).
- `/portals/accept`, `/exports` and `/imports` also require a fresh body `auth` proof (`portal-accept`, `export`,
  `import`, scoped to the target world/shard and player). Every `/social/*` POST requires a fresh body `auth` proof with
  purpose `social` for that world/player (`worldId` selects the runtime). HTTP auth failures are `401` (missing/invalid)
  or `403` (replayed/untrusted). The proof is consumed and the auth ledger flushed before any social mutation; a banned
  player is then rejected with `403 { ok: false, error: "banned" }`. These endpoints are no longer open just because no
  admin token is configured.
- `adminToken`, when configured and correctly presented via `X-World-Admin-Token` or `Authorization: Bearer`, is an
  operator bypass for `/exports` and `/imports` only. It never bypasses `/portals/accept`. When no token is configured,
  there is no admin bypass.
- `/portals/issue` requires the player's portal consent event (kind 27000 `portal-consent`; legacy raw signature still
  accepted) over the exact journey. It does not require a
  session proof; the target still requires the player's `portal-accept` proof, and a stolen ticket alone cannot be
  consumed.
- `/portals/accept` requires a trusted source manifest for the ticket's `sourceServerId`, consumes the ticket nonce
  once, and consumes the player auth proof once.
- `/directory` is discovery only. Listing a peer/URL there (or in `trustedSourceUrls`) does **not** grant portal/import
  trust for a peer that is only in `directoryPeerUrls`; accepting tickets still requires `trustedSourceManifests` /
  `trustedSourceUrls`.
- `/moderation*` and `/reports*` endpoints require a configured **`adminToken`** via `X-World-Admin-Token` or
  `Authorization: Bearer`. With no token configured they return `403 { "error": "admin_not_configured" }`; a missing/
  wrong token returns `401 { "error": "admin_auth_required" }`. Bans/mutes are host-wide across all worlds and persist
  in `<dataDir>/moderation.json` (atomic JSON via the SDK store), and reports live in `<dataDir>/social.json`. This is
  operator moderation of host-local reports, not a cross-host reputation system.
- **Still missing for public hosting:** per-account revocation/rate limits, relay/NIP-42 auth for social writes where a
  relay requires it, and a hardened public service. Gameweb has passkey/local/recovery-key and NIP-07 extension sign-in;
  NIP-07/passkey portal consent is event-based and supported; the reference host
  correctly verifies key possession but is not a hardened public service. See [THREAT_MODEL.md](THREAT_MODEL.md).

### Player session proof helper

In Node/tests:

```ts
const auth = createPlayerSessionProofEvent({
  purpose: "join", playerPubkey, serverId, worldId, shardId,
  nonce: randomUUID(), issuedAt: now, expiresAt: now + 120,
}, playerSecretKey);
await client.joinOrCreate(roomType, { playerPubkey, name, auth });
```

The browser lab builds and signs the same event with the player's Nostr identity. Every HTTP request and room join
needs a **fresh** proof; never reuse one. The `gameweb` portal travel flow does this automatically.

### Trusted source manifests

A target needs to resolve the source host before accepting its portal or import. You can provide:

- `trustedSourceManifests` programmatically; or
- `trustedSourceUrls` in config — fetched once at startup **before** the host listens (the CLI fails fast if a URL is
  unreachable/invalid). Each URL must return a single manifest or `{ manifests: [...] }`. Manifests are verified when
  added. A host always trusts its own manifests.

Trust is explicit configuration in v0; no public directory or registry is consulted. Restart the target (or refetch)
after a source host reissues/rotates its manifest.

### Seed-host directory (`directoryPeerUrls` / `GET /directory`)

A host may advertise a small seed-directory view in addition to its own worlds and its trusted peers. Config
`directoryPeerUrls` is fetched lazily on `/directory` (5s timeout, 60s success cache) and returned with expiry/signature
verification; failures are listed in `errors` and retried on the next request. It is **not** a portal trust list and is
not a global registry. The response groups valid manifests by `serverId`, and clients must still verify manifests and
hide expired ones. The world lab displays these entries in its Portal travel panel and can use one as a target.
The automated federation test checks that both hosts' `/directory` converge on `host-a` + `host-b`.

### Publishing offers to a relay (`offerRelayUrls` / `directoryRelayUrls`)

- `offerRelayUrls` makes the host publish one signed kind-37025 event per world/shard to each relay's HTTP
  `POST /events` bridge at startup (after listening), using NIP-98 auth signed by the host server key. Publication is
  best-effort per relay: the CLI logs counts/errors and the local host stays up. The relay must be running a build that
  includes the world-offer ingest/scope/bypass changes; **production relays must be redeployed** for this to work.
- `directoryRelayUrls` makes `GET /directory` query each relay's NIP-98 `POST /query` bridge for `{kinds:[37025]}`
  (60s success cache). Each returned event is verified with `parseWorldOfferEvent` (Nostr signature, tags, manifest
  signature, expiry). Invalid/stale offers and unreachable relays appear in `errors` and are never trusted for portals;
  relay discovery remains discovery only. The relay's public read path must allow kind-37025 queries.
- No background re-publish loop is implemented: offers are published at CLI startup. Restart the host before manifest
  expiry to refresh them; the /offers JSON and relay offer expire with the manifest.

### POST `/portals/issue`

Source host co-signs a journey the player already consented to. The player's secret key never reaches the host.

Request:

```json
{
  "targetManifest": { "...signed manifest of the target world..." },
  "targetShardId": "main",
  "playerPubkey": "…64 hex…",
  "playerConsentEvent": { "kind": 27000, "pubkey": "…", "content": "…", "tags": [], "id": "…", "sig": "…", "created_at": 1760000000 },
  "nonce": "single-use string",
  "exportId": "optional soft export id",
  "issuedAt": 1760000000,
  "expiresAt": 1760000120
}
```

The player signs a kind-27000 `portal-consent` event (`createPortalConsentEvent`) for the exact journey; NIP-07 and
passkey signers can sign it. A legacy `playerConsentSignature` is still accepted when no event is present.
`sourceServerId` must be the source host's advertised id.
The host verifies the target manifest, requires its ruleset hash to equal the host's, validates ticket times (lifetime
at most 600s, not expired, not >60s in the future), verifies the player consent and returns
`201 { ok: true, ticket }`. Failures: `400` invalid manifest/times/consent, `409 ruleset_mismatch`.
Also `400 target_shard_not_live` when a named shard is not live in the target manifest, and
`400 ticket_outlives_target_manifest` when `expiresAt` is later than the target manifest's expiry.

### POST `/portals/accept`

Request `{ "ticket": PortalTicket, "auth": PlayerSessionProofEvent }`. The target first verifies and consumes the
`auth` proof for `ticket.playerPubkey` with purpose `portal-accept` scoped to the target world/shard, then looks up its
local runtime by `ticket.targetWorldId`, resolves the source manifest from its trusted set by `ticket.sourceServerId`,
verifies and consumes the ticket, and returns:

```json
{ "ok": true, "playerPubkey": "…", "worldId": "garden", "shardId": "main",
  "roomType": "world:garden", "targetUrl": "http://127.0.0.1:4211", "targetServerId": "host-b" }
```

The target flushes its ledger before replying. Failures: `401`/`403` auth, `404 target_world_not_found`,
`403 source_not_trusted`, `400` with `error` such as `portal_ticket_expired`, `portal_ruleset_mismatch`,
`portal_nonce_replayed`, `portal_source_bad_signature`, `portal_player_consent_bad_signature`, or
`503 accept_not_durable`.

The ticket does **not** automatically join the player to the room or import their soft state. The client joins the
target room with a fresh `join` proof and separately requests a soft import if desired. The join and ticket are two
separate single-use proofs for the same player key; binding a ticket id directly into the room join is still a future
hardening option.

### POST `/exports`

Body `{ "worldId": "garden", "playerPubkey": "…", "auth": PlayerSessionProofEvent }` (worldId may be omitted on a
single-world host). `auth` must be a fresh `export` proof for that player and world/shard, unless a configured admin
token is presented. Requires the player to exist in that world's state. Returns `201 { ok: true, worldId, envelope }`.
The envelope is built from the player's soft profile (name, inventory, imported profile fields), signed by this host's
key. Export does not mutate or remove the source state. `404 player_not_found` if unknown. The consumed auth proof is
flushed before the export is returned.

### POST `/imports`

Body `{ "worldId": "garden", "mode": "new-character" | "visitor-snapshot" | "merge",
"envelope": ExportEnvelope, "auth": PlayerSessionProofEvent }`. `auth` must be a fresh `import` proof for
`envelope.playerPubkey` and the target world/shard, unless a configured admin token is presented. The target resolves
the source manifest from trust, verifies the export
(signature/source/ruleset/player/age/hash/soft-only/claim keys) and applies the selected mode before responding:

```json
{ "ok": true, "mode": "new-character", "exportId": "…",
  "state": { "displayName": "Ada", "inventory.turnip": 1 } }
```

`visitor-snapshot` additionally returns `visitor: { exportId, state }` and does not modify local state. Errors are
`400` with `{ ok: false, reason }` (`export_replayed`, `profile_exists`, `merge_conflict`, `claim_not_portable`,
`export_ruleset_mismatch`, `export_too_old`, etc.), `401`/`403` auth, `403 source_not_trusted`, or
`503 import_not_durable`.

### HTTP limits

- JSON body limit: 512 KiB; the protocol's soft payload cap is 256 KiB.
- Colyseus WebSocket payload limit: 64 KiB; `world:command` messages are additionally bounded at 16 KiB.
- Portal ticket lifetime accepted by `/portals/issue`: at most 600 seconds; default helper uses 120 seconds.
- Player session proof lifetime: at most 300 seconds; browser helper uses 120 seconds; each proof is single-use.
- Manifest lifetime: default 3600 seconds, minimum 60; static for the lifetime of the process.
- Export import age: default 3600 seconds (`maxExportAgeSeconds`).
- Chat: length and minimum interval from the ruleset; movement: speed/bounds from the ruleset.
- Collision: at most 256 boxes and 256 circles per world; player collision radius 0.38 (`PLAYER_RADIUS`).
- NPCs: at most 32 per world, 128 route points each, speed in `(0, 20]`, up to 16 schedule segments with a cycle of at
  most 86400 s and activity strings ≤64 chars; optional `dialogueRules` ≤8 per NPC (conditions `activity`/`hasItem`
  ≤64 chars, `minCount` integer 1..1,000,000 only with `hasItem`, `minEnergy`/`maxEnergy` in `[0, 10000]` with
  `minEnergy ≤ maxEnergy`, 1..16 lines ≤280 chars); optional `dialogueTree` (1..16 nodes, unique node ids ≤32 chars,
  text ≤280 chars, 0..4 choices per node with unique ids ≤32 chars, labels ≤60 chars and `next` naming an existing
  node, `start` naming a node, not combined with `dialogue`/`dialogueRules`); optional world-level
  `npcSeparation` (`radius` 0.5..5 default 1.5, `strength` 0..1 default 0.5; host-local, never in `/worlds` or manifest);
  optional world-level `npcPlayerAvoidance` (`radius` 0.5..5 default 1.2; host-local, never in `/worlds` or manifest);
  optional world-level `filterDialogueChoices` boolean (default false; hides unavailable quest choices, see above); optional quests (1..4 per NPC, id ≤32,
  title ≤60, need either legacy item ≤32 + integer count 1..1000 or 1..4 item entries with keys ≤32 and integer counts
  1..1000 (forms not combinable), reward items ≤8 with integer counts 1..1000, energy reward >0 and
  ≤10000 only when Garden energy is enabled, optional `repeatable` boolean (default false), optional `timeLimitSeconds`
  integer 1..86400 (player `questAcceptedAt` timers validated finite 0..1e15, host-local, never exported), optional
  `steps` array of 1..7 `{ need, reward?, line? }` intermediate hand-ins (step `reward` uses the quest reward rules,
  `line` ≤280 chars; player `questSteps` counters validated integers 0..7, host-local, never exported), optional
  `requires { npcId, questId }` each ≤32 chars naming a quest on an NPC in the same world, acyclic dependency graph, each quest referenced
  by accept and complete choices, choice effects
  mutually exclusive and naming an existing quest on that NPC); `avatar` must be `wren`, `gardener`, `merchant`,
  `dog`, `hen`, `cow` or `sheep` (default `wren`); all active routes are path-found and validated when the runtime is created.
- Scene props: at most 64 per world, supported assets `tree`/`cafe-set`/`well`/`bench`/`lantern`/`fence`, x/z within
  bounds, yaw finite radians, scale in `[0.25, 4]`. Scene is host-local `/worlds` data and never signed.
- Garden energy: optional; `max`/`starting`/costs/regen finite within `[0, 10000]` and costs/starting/regen `≤ max`;
  per-player energy persisted only in the world save, never in soft exports; every tick regenerates all stored players
  (weather may multiply the regen rate).
- Garden pests: optional `garden.pests` object with integer `afterSeconds` 1..86400 (default 10) and optional `weather`
  array 1..8 configured weather ids (requires environment weather); at most one pest per crop; crop records gain
  optional `pest`/`readyAt` timestamps (validated, persisted); pest freezes growth, blocks harvest (`pests_present`), and
  is cleared free via `interact` (harvest permission), shifting `readyAt`; interest adds `crop.pest: true` only while
  active.
- Coins: optional world `coins` object with integer `starting` 0..1e9 (default 0); player balances `StoredPlayer.coins`
  integer 0..1e9 (host-local, validated on load, never exported/imported/portalled, additions clamped); quest
  `reward.coins` and trade `give.coins`/`receive.coins` integer 1..1e9 only when coins are configured; coin affordability
  checked after item affordability (`trade_not_enough_coins`); interest exposes `self.coins` only for coin worlds.
- Shared calendar: optional `WorldSave.calendar { anchor (finite), dayIndex (non-negative integer) }` and
  `WorldSave.tilled` (plain map of plot ids to `true`) are host-local; crop records may carry validated
  `daysGrown`/`harvests` integers (0..1e6); players may carry `shipment { items: positive integer counts,
  value: non-negative integer ≤1e15 }`; all are optional so old saves load unchanged, and none enter soft exports,
  imports, manifests or portals. Interest `self.shipment` is present only for shipping-enabled calendar Gardens.
- Cooking: optional `garden.cooking` recipes (1..8; 1..4 ingredient stacks, counts 1..99; unique results not colliding
  with crop/seed/harvest keys; at least one of `energy` 1..10000 or `sellPrice` 1..1e9; `energy` requires Garden
  energy, `sellPrice` requires Garden shipping; ids/names bounded; no self-result ingredients). Dishes are ordinary
  per-player inventory entries, so they persist with inventory and are never exported/imported/portalled; `cook` and
  `eat` validate all inputs before mutating; `ship` uses the recipe `sellPrice`; no new save fields.
- Tools: optional; 1..8 entries, ids ≤32 chars, names ≤40 chars, effect in the four supported values, discount value
  >0..10000, harvestBonus integer 1..10, optional `uses` integer 1..10000, optional `upgradeFrom` (another configured
  tool id) with `upgradeCost` integer 1..1000000000 (both together, only with world `coins`, one upgrade per source, no
  cycles); optional `toolMode` `"stack"` (default) or
  `"equip"` (requires tools); quest `reward.tools` 1..8 unique ids naming configured tools; owned tools, optional
  `equippedTool` and per-tool remaining charges `toolUses` (validated 0..10000) persist in the player save and never
  appear in soft exports or portals; `equipTool` is validated host-side (unknown/unowned/stack rejected) and switchable
  at most one tool at a time in equip mode; only active tools with charges remaining contribute, and one charge is
  consumed per successful contributing action (grants/refills initialize full charges).
- Trades: optional; 1..8 per NPC (NPC must be talkable), id ≤32 / label ≤60 chars, give items 1..4 entries (keys ≤32
  chars, integer counts 1..1000), receive items 1..4 and/or tools 1..4 unique ids naming configured world tools, at least
  one receive kind; optional per-player `stock` integer 1..1000; purchases tracked in host-local `StoredPlayer.tradeCounts`
  (validated on load, never exported/imported/portalled); interest adds `remaining` only for stocked trades; trades
  otherwise add no manifest fields.
- Utility NPCs: `needs` 1..4 and `activities` 1..8 configured together (not with `schedule`); bounded ids/labels/
  routes/durations/utilities/reliefs, `satisfies` must name a need; optional `weatherUtility` (keys must be configured
  weather ids, values ±1000) and `timeOfDayUtility` (keys `night`/`dawn`/`day`/`dusk`, values ±1000) require the
  corresponding environment config; optional `playerUtility` (`radius` 0.5..32, `near`/`alone` ±1000, at least one
  bonus) reads host-authoritative connected-player positions at the activity's route start; optional `utilityRandomness`
  `{ jitter 0..1000 default 0, seed integer 0..2147483647 default 0 }` requires needs+activities; all activity routes
  path-found at creation; need values persist in validated `WorldSave.npcNeeds` (restored clamped on load) and random
  draw counters in validated `WorldSave.npcUtilityDraws` (integers 0..1e9, only while jitter > 0 and draws exist), while
  activity/timer/pose state is ephemeral; choices are deterministic (config-order ties) when `utilityRandomness` is
  omitted or jitter is 0; `needs` is read-only in interest.
- Environment: optional; `dayLengthSeconds` 1..86400 (default 600), weather `lengthSeconds` 1..86400 (default 60), 1..8
  weather entries with id/name ≤32 chars, `energyRegenMultiplier` 0..4 (default 1), `cropGrowthMultiplier` 0.25..4
  (default 1) and `watersCrops` boolean (default false); derived from the host wall clock, never persisted or in
  manifests/exports.

### Host-authoritative movement and collision

The reference client (`/lab/world`) predicts movement with `@creaton/game-play`'s `CharacterController`/collision rules
and sends **input intents** (`walk`) at about 10 Hz; it never sends an accepted position. Payload:
`{ moveX, moveZ, sprint?, jump? }`, where `moveX`/`moveZ` are the world-space desired direction components (finite
numbers, clamped to −1..1), and `sprint`/`jump` count only when exactly `true`. Invalid payloads return
`invalid_walk` (primitive payloads are rejected earlier by the shared command envelope as `command_payload`). A jump is
sent immediately on Space rather than waiting for the next 10 Hz input tick. The host remains authoritative:

1. on the first `walk` of a session (or first since a legacy `move`) it lazily creates a shared `CharacterController`
   over the world's collision layout at the accepted pose/vertical state; later `walk` commands replace the stored
   input intent and reset the stale counter;
2. each tick advances the controller in substeps of at most 1/60 s (jump offered only to the first substep); the
   accepted `x`, `z`, `yaw` are written to the player, the interest grid is updated, and `y/vy/grounded` are mirrored
   into the session so `world:interest` broadcasts `y` in `self` and each `players[]` entry;
3. if no fresh `walk` arrives for **more than 4 ticks**, horizontal input/sprint/jump are cleared and the controller
   decelerates to rest, so a stalled client cannot keep walking forever;
4. the controller uses the shared walk/run speeds (3.2 / 5.2 m/s), jump/gravity constants (5.4 / 16), flat-ground
   landing at `y = 0`, collision sliding against the world's `collision` boxes/circles and the same ±`boundsHalfExtent`
   centre clamp. Double jumps are ignored; vertical state is ephemeral per connection (not persisted), so a rejoin
   starts on the ground.

**Legacy absolute `move` is disabled by default.** With `allowLegacyMove` omitted/false, `move` returns
`{ ok:false, code:"legacy_move_disabled", error:"Legacy absolute move is disabled on this host; use walk input intents." }`.
Operators may explicitly set `"allowLegacyMove": true` for old clients/tests; the behaviour is then the original one:
clamp the target to ±`boundsHalfExtent`, limit the step to `moveSpeed * dt + 0.75` (`dt` clamped 0.05..1 s), resolve
through `moveWithCollisions`, snap unblocked targets to the step-clamped endpoint, and simulate jump/gravity with the
same shared constants. A legacy `move` starts a jump only when grounded. When enabled, switching between modes
transfers the accepted position/vertical state and clears held walk input, so mixing is safe; a client should use one
mode. `/lab/world` only uses `walk`.

Clients reconcile from `world:interest.self` when predicted and accepted positions/heights diverge.

**Host NPCs.** NPCs use `@creaton/game-play`'s `NavigationGrid` and `PathFollower` inside the world runtime, not in the
client. Every leg is validated at runtime creation, so a bad route is an operator error instead of an NPC stuck against a
wall. Most NPC state is ephemeral: a restart sends every base-route or schedule NPC back to the start of whichever base
route or schedule segment matches the persisted world clock. Utility-AI need values persist (see below), but the chosen
activity, remaining timer and pose restart at that activity's route start. Clients treat interest `npcs` as server-authoritative targets and interpolate/render
them alongside remote players. The reference client renders host NPCs with the skinned **villager** asset
(`/world-assets/villager/villager.glb`, 15 joints, Idle/Walk/Run/Jump/Use) while players keep `sprout.glb`; if the
villager asset fails to load, NPCs fall back to sprout (or box) rendering. Avatar choice is client-side presentation and
is not sent by the host or required by the protocol.

**NPC schedules.** An optional `schedule` is a repeating cycle of `[from, to)` segments keyed by the persisted world
clock's `elapsedSeconds`; each segment supplies an `activity` and `route`. When a schedule exists its segment routes are
what run and are all reachability-validated at creation (the base `route` is still shape-validated but not walked); any
unreachable segment rejects runtime creation. On each tick after the clock advances, the host evaluates
`elapsedSeconds % cycleSeconds` and picks the segment with `from <= phase < to`. When the active segment changes, the
NPC resets to that segment's start (snapped with `nearestWalkable`, fresh follower, yaw reset; the transition tick is
reset-only), then walks/loops or stops per the NPC's `loop`; a one-point segment stands still. Switching away and back
restarts that segment. `world:interest.npcs[].activity` reports the active segment's activity (`null` when the NPC has no
schedule) and the client HUD shows it next to the NPC. Schedules are static host config, not signed, and schedule
schedule activity/route state is ephemeral; there is no hiding or automatic travel between segments. Contextual dialogue rules can vary spoken
lines by active activity, player inventory or energy (see below).

**Crowd separation.** An optional world-level `npcSeparation` (`{ radius?, strength? }`; `radius` finite 0.5..5 default
1.5, `strength` finite 0..1 default 0.5; unknown fields dropped; resolved present only when configured) nudges overlapping
host NPCs apart so they do not stack on each other. Malformed values fail startup with `world-host: world "<worldId>"
npcSeparation must be an object`, `...npcSeparation.radius must be a finite number between 0.5 and 5` or
`...npcSeparation.strength must be a finite number between 0 and 1`. After every NPC tick (after all route/schedule/utility
movement and resets, before interest snapshots) each unordered pair of NPCs in config order (i < j) closer than `radius`
is separated: "moving" means `!stopped && !done && speed > 0`; if both are moving each is pushed away along the pair
normal by `(radius - dist) * strength / 2`, if only one is moving it is pushed by the full `(radius - dist) * strength`,
and two stationary NPCs are left alone. An exact overlap (`dist <= 1e-6`) uses a deterministic direction derived from the
pair indices, so identical-route NPCs separate the same way every run. A pushed point is accepted only when it is inside
the navigation grid and walkable (collision boxes/circles + padding); otherwise the host tries an X-only then Z-only slide
from the old position, else leaves that NPC where it was — separation never pushes an NPC into a wall or out of bounds
and never snaps to a grid centre. Only `follower.state.x/z` change: `yaw`, `speed`, `done`, `stopped`, route targets,
activity/schedule/utility state, timers and needs are untouched, so a nudged NPC continues toward the same target next
tick and there is no repathing, teleport to a route start or hiding (host NPCs still neither block nor avoid players
through separation; optional `npcPlayerAvoidance` handles connected-player avoidance separately, below). Separation
applies to base-route, schedule and utility NPCs equally, only when configured; demo worlds
configure none. It is host-local simulation config: `/worlds`, the signed manifest, saves, exports and portals add
nothing, and interest carries only the resulting authoritative x/z. A browser run (two identical-route `twin-a`/`twin-b`
walkers in a Garden, route `(-8,5) → (-8,-2) → (-3,-2)` looped at 1.4 u/s) kept them 1.798–1.859 m apart (avg 1.819;
107 samples) with `npcSeparation: { radius: 1.8, strength: 1 }`, while the same world without `npcSeparation` reported
distance 0 for all 107 samples; `/worlds` exposed no separation config. Screenshots:
`images/one-game-world-lab-crowd-separation.png` and `images/one-game-world-lab-crowd-separation-baseline.png`.

**NPC player avoidance (dynamic replanning).** An optional world-level `npcPlayerAvoidance` (`{ radius? }`; radius finite
0.5..5 default 1.2; unknown fields dropped; resolved present only when configured) lets walking NPCs detour around or wait
for connected players. Malformed values fail startup with `world-host: world "<worldId>" npcPlayerAvoidance must be an
object` or `...npcPlayerAvoidance.radius must be a finite number between 0.5 and 5`. Only sessions currently connected
whose pubkey has a stored player record count (`this.sessions` + `state.players`), read from their authoritative stored
x/z; offline/stored-only players and sessions without a player record do not block. Before moving an NPC toward its
current target waypoint, the host checks the distance from every connected player to the closed segment from the NPC's
current position to that target (projection clamped; zero-length segment uses the current position); a player at or
within `radius` (`<=`) blocks the leg. When blocked, the host builds a temporary 1 m `NavigationGrid` with the same
bounds, padding and static obstacles as the NPC grid plus one square box of half-size `radius` per connected player and
runs A* from the current position to the same target. If a detour exists (and keeps at least `radius` clearance from every
player), the NPC follows it (`follower.setPath`); if not (target or current cell blocked, or no route around all players)
the NPC **waits**: it does not move that tick, reports `speed: 0` and keeps its path/target/yaw. Once the leg is clear
again the host rebuilds the normal leg from the current position to the same target on the static grid (keeping an active
detour if the straight leg would bend back inside `radius`, and retrying later) and the NPC resumes; a detour always ends
at the exact target waypoint, so normal waypoint/target/loop transitions are unchanged. `playerAvoiding` is ephemeral and
reset by schedule/utility route resets. Schedule and utility timers/needs keep advancing while waiting; optional
`npcSeparation` still runs after the tick and may nudge positions. Only the follower's path/state and the internal
avoidance flag change: waypoints, target index, route/schedule/utility config, saves, events and interest shapes are
untouched (interest carries the resulting authoritative x/z and speed). Players are not blocked or moved by NPC
avoidance, and clients cannot control which players block NPCs beyond their own authoritative position. Demo worlds
configure none. A browser run (Garden with one walker on `(-5,8) → (-5,-4)` at 1.0 u/s and a player standing at
`(-4.5, 0)` on its snapped path): without avoidance the walker passed 0.204 m from the player with no sideways deviation
and reached its end waypoint; with `npcPlayerAvoidance: { radius: 1.2 }` it deviated up to 2.0 m sideways, kept 1.205 m
minimum distance while passing (radius 1.2; client-interpolated samples), reached and stopped at the end waypoint (165
samples), and `/worlds` exposed no avoidance config. Screenshots:
`images/one-game-world-lab-npc-avoidance.png` and `images/one-game-world-lab-npc-avoidance-baseline.png`.

**Needs-driven NPCs (utility AI).** An NPC may instead configure `needs` (1..4: `{ id, start?, max?, growthPerSecond?,
weight? }`; id trimmed unique 1..32 chars, start finite 0..10000 default 0, max finite >0..10000 default 100 with
`start <= max`, growth 0..1000 default 1, weight 0..1000 default 1) and `activities` (1..8: `{ id, activity, route,
utility?, satisfies?, relief?, durationSeconds?, weatherUtility?, timeOfDayUtility?, playerUtility? }`; id unique
1..32 chars, activity label 1..64 chars, route 1..128 points within bounds, utility −1000..1000 default 0, `satisfies`
naming one of this NPC's needs, relief 0..10000 default 0, durationSeconds 1..86400 default 10). `weatherUtility`
optionally maps configured weather ids to additive utility bonuses (−1000..1000; requires a world weather cycle), and
`timeOfDayUtility` maps `night`/`dawn`/`day`/`dusk` to additive bonuses (−1000..1000; requires a configured environment);
duplicate keys after trimming, unknown weather ids/phases and non-numbers fail under `world-host: npc "<id>"
activities[i].weatherUtility ...` / `... .timeOfDayUtility ...`. `playerUtility` optionally sets a presence preference
`{ radius, near?, alone? }`: radius is finite 0.5..32, `near`/`alone` are finite −1000..1000 and at least one must be
supplied; malformed values fail `world-host: npc "<id>" activities[i].playerUtility must be an object` / `.radius must
be a finite number between 0.5 and 32` / `.near must be ...` / `.alone must be ...` / `must define near or alone`. The two must be configured together and `activities` cannot be combined with a
non-empty `schedule`; malformed values fail startup (`world-host: npc "<id>" needs ...` / `... activities ...`). Optional
`utilityRandomness` (`{ jitter?, seed? }`, requires needs+activities on that NPC) adds **seeded random utility
weighting**: `jitter` is a finite number 0..1000 (default 0) and `seed` an integer 0..2147483647 (default 0); unknown
fields are dropped. Malformed values fail `world-host: npc "<id>" utilityRandomness must be an object` /
`utilityRandomness.jitter must be a finite number between 0 and 1000` / `utilityRandomness.seed must be an integer
between 0 and 2147483647`, and configuring it on a non-utility NPC fails `utilityRandomness requires needs and
activities on the same NPC`. The resolved config carries `utilityRandomness: { jitter, seed }` only when configured. The base
`route` remains schema-required but is not walked in utility mode. At runtime creation every activity route is
path-found (an unreachable one fails with `world-host: npc "<id>" activity "<activityId>" route is unreachable`). Each
runner's needs start from the saved `WorldSave.npcNeeds[npcId][needId]` value when one exists (finite, clamped to
`0..max`), otherwise from the configured `start`; the NPC then picks the activity maximizing `utility + (satisfies ?
needValue * needWeight : 0) + weatherUtility[currentWeatherId] + timeOfDayUtility[currentPhase] + presenceBonus` (missing keys and
worlds without an environment/weather contribute 0; ties keep config order). Without `utilityRandomness`, or with
`jitter === 0`, the choice is fully deterministic and no random draws are consumed. With `jitter > 0`, each decision adds
an independent uniform offset in `[-jitter, +jitter]` to every activity's score after all deterministic terms:
`score += (utilityRandomUnit(seed, drawBase + index) * 2 - 1) * jitter`, where `drawBase` is the NPC's persisted draw
count and `index` its 0-based config position; the highest resulting score still wins (strict `>`, so exact ties keep
config order). `utilityRandomUnit(seed, drawIndex)` is a pure 32-bit MurmurHash3-style mix returning `[0, 1)`: same inputs
always give the same value (locked values include `(0,0) = 0.07026689755730331`, `(0,1) = 0.7311201016418636`,
`(42,7) = 0.6482970004435629`, `(2147483647,0) = 0.9949183166027069`), and different seeds/indices vary. After scoring,
`drawBase += activities.length`: exactly one draw per configured activity per decision, including the initial choice at
runtime creation and single-activity NPCs. The presence bonus is
`playerUtility.near` when any connected session with a player record has authoritative x/z within `playerUtility.radius`
(inclusive, horizontal distance) of **that activity's snapped route start** (`plan.waypoints[0]`), otherwise
`playerUtility.alone`; activities without `playerUtility` add 0. Presence is derived host-side from player positions at
that instant (no client-supplied coordinates, no per-player identity weighting), so a player at spawn can make one
activity's location "near" and another's "alone". The NPC enters the chosen activity's `route[0]` (snapped) and reports
its `activity` label immediately. Scoring happens only at creation and activity boundaries using the host clock at that
decision instant: weather/phase changes or players joining, leaving or moving mid-activity do not interrupt or re-time
the running activity; they apply at the next choice. Each tick advances every need by `growthPerSecond * dt` (clamped to `max`), advances the
follower along the current activity route (using the NPC's `loop`; one-point routes stand still) and decrements the
activity timer. When the timer reaches zero the host applies `relief` to that activity's satisfied need (clamped to
`0..max`), re-scores the activities, resets the NPC to the next activity's route start (the switch tick does not move;
leftover time is not carried), sets the new label and resets the duration. At most one switch happens per tick. The
utility sequence is designed so the demo Tilly cycles resting (8 s) → strolling (12 s) → tending (10 s) → resting in
clear daytime; her activities also carry `weatherUtility` (`tend` rain −10/heat −2, `rest` rain +12/heat +2, `stroll`
rain −12/heat −3), `timeOfDayUtility` (`tend` night −6, `rest` night +12, `stroll` night −8), and `playerUtility`
(`tend` radius 4/near +6: she likes an audience at the patch; `rest` radius 5/near −12: she is shy about resting while
watched). With players at spawn `(0, 0)` the two stations are 4.74 m and 6.96 m away, outside those radii, so the base
cycle is unchanged; a player within 4 m of the tend patch raises tending, and one within 5 m of the rest spot lowers
resting. Host tests at controlled instants confirmed the base cycle at clear daytime, rest preference in rain/night and
presence-driven choices; a browser run of a 4× faster plain version confirmed the repeating cycle and movement only
while strolling; a browser run with a 20 s day / 6 s clear-rain cycle confirmed tending only in clear non-night steady
windows and resting in rain/night; and a third browser run (one NPC with `rest` utility 1 + `playerUtility` radius
5/near −20 vs `tend` utility 0 + radius 4/near +10, 1.5 s activities) showed resting at `(2.5, 6.5)` while the player
stood at spawn, tending at `(-4.5, 1.5)` after the player walked to `(0, 3.4)` (3.92 m from the rest start, 4.92 m from
the tend start, so only rest was "near"), and resting again after the player walked to `(0, −3.4)`, with matching HUD
rows and 98 samples. A seeded random-utility browser run (`steady` with three equal-utility 2 s activities and no
randomness; `wanderer` with the same activities plus `utilityRandomness: { jitter: 100, seed: 7 }`) watched both NPCs for
15 s: `steady` stayed on `alpha` throughout, while `wanderer` varied `alpha → beta → gamma → beta` (3 distinct labels),
with HUD rows `Steady tester · alpha | -2.5 / 0.5 | bored 0/100` and `Wanderer tester · alpha | 3.5 / 0.5 | bored 0/100`,
`bored 0/100` needs intact and `/worlds` exposing neither randomness nor draw counters. After stopping the host the garden
save held `npcUtilityDraws: { wanderer: 24 }` (8 decisions × 3 draws; no `steady` entry) alongside `npcNeeds` for
`steady`/`tilly`/`wanderer`. **Need persistence and HUD:** raw need values are mirrored into `WorldSave.npcNeeds`
(`npcId → needId → value`) after runner creation and after every NPC tick; the existing ~1 s save throttle writes them
with the rest of the snapshot (a flush also syncs first). The field is optional and validated on load: a plain
npcId→needId→finite-number map with non-empty ids and values 0..10000; malformed entries make the save invalid, old saves
without it load, and worlds with no utility NPCs omit the key entirely. On restart the saved values are restored and
clamped to the current `max`, unknown NPC/need ids are ignored, new need ids use `start`, and a lowered `max` clamps the
value; a removed utility NPC's entry disappears on the next sync. The initial activity is re-scored from the restored
needs at the current host clock and the NPC re-enters that activity's route start with a full `durationSeconds`. Only
need values persist: the active activity id, remaining timer and pose do not, so restart may re-pick the activity and
teleports the NPC to its route start. `npcNeeds` is host-local save state: soft exports/imports, portal tickets, the
signed manifest and `/worlds` neither include nor alter it. Every observer's `world:interest.npcs` entry also adds
`needs: [{ id, value, max }]` for utility NPCs only, in config order, with the current (post-tick, unrounded) values and
a fresh array each snapshot; route/schedule NPCs omit the key. Needs are read-only display data for the HUD (the demo
shows e.g. `work 4/100 · rest 26/100` under Tilly); clients cannot set them and scoring still uses the host runner's
state. **Random draw persistence:** an NPC's consumed random draws are mirrored into `WorldSave.npcUtilityDraws`
(`npcId → integer` draws consumed) by the same sync points as needs (runner creation, every NPC tick, flush). The field is
optional and validated: a plain map of non-empty NPC ids to integers 0..1,000,000,000; old saves without it load,
malformed entries invalidate the save, and it is absent unless at least one `jitter > 0` utility NPC has consumed draws
(when present it holds one entry per `jitter > 0` utility NPC). Deterministic worlds, old saves and the demo keep their
exact prior save shape; removing randomness or the NPC drops the key on the next sync. On restart the saved counter is
restored for `jitter > 0` NPCs (deterministic NPCs ignore any stale saved value), so the next decisions continue the
seeded sequence as if the host had never restarted; changing `seed` continues the sequence at the existing draw index,
and setting `jitter` to 0 stops consuming draws and drops the key. `npcUtilityDraws` is host-local save state and never
appears in soft exports/imports, portal tickets, the manifest or `/worlds`; interest carries only the chosen `activity`
label and needs, so the wire shape is unchanged. Tilly and both demo worlds configure no `utilityRandomness`, so the demo
remains deterministic. A browser run (work start 10, +2/s, one 60 s `tending` activity at `(-4.5, 1.5)`, Guide alongside) showed the HUD
`work 12/100` → `work 22/100` over 5 s (snapshot 11.63 → 21.59), saved `npcNeeds.tilly.work = 25.25` (no Guide entry),
and after a real host restart on the same data dir the client auto-reconnected to needs resuming at 26.06 → 29.31
(`work 26/100` → `work 29/100`) with Tilly re-tending at `(-4.5, 1.5)`; Guide rendered no needs row. The live demo showed
Tilly's row (`work 4/100 · rest 26/100` → `work 5/100 · rest 2/100`) while the other four NPCs exposed none. The model
is deterministic by default and bounded: weather/day-night and player-presence modifiers, need persistence, optional
seeded `utilityRandomness` with persisted draw counters, optional world-level `npcSeparation` crowd separation,
`npcPlayerAvoidance` connected-player detours/waits and the needs HUD are in place, but there is no per-player identity
weighting, moving-platform/other-obstacle replanning or LLM provider.

**Talking to NPCs.** A configured `dialogue` list, at least one `dialogueRules` entry, or a `dialogueTree` makes an
NPC talkable (`talkable: true` in interest). The host-local `talk { npcId }` command trims the id, requires the player's
authoritative position to be within the shared `NPC_TALK_RANGE` (2.5 m centre-to-centre from `@creaton/game-play`) of
the NPC's current follower pose, and rejects silent NPCs, muted players, and repeat talk from the same session within
250 ms. Error codes are `invalid_talk`, `not_joined`, `muted`, `unknown_npc`, `too_far`, `npc_no_dialogue` and
`talk_rate_limited`. Success returns `{ npcId, name, kind, line, lineIndex, at }` and broadcasts `world:event`
`npc:talk` with `{ from, name, npcId, kind, line, lineIndex, at }` to every client (the speaker included), plus the
generic `player:action` `{ from, action: "talk", npcId }` so avatars play `Use`.

**Contextual dialogue rules.** Each `dialogueRules` entry is `{ activity?, hasItem?, minCount?, minEnergy?, maxEnergy?,
lines }` with 1..8 rules per NPC, at least one condition per rule, and 1..16 lines (≤280 chars each). Rules are evaluated
in config order on every talk against live host state; all supplied conditions must hold: `activity` equals the NPC's
active schedule activity; `hasItem` requires that inventory count to be at least `minCount` (default 1); `minEnergy`/
`maxEnergy` are inclusive bounds on the player's host-authoritative energy and only match when the Garden enables
energy (with energy disabled such a rule never matches). The **first matching rule** supplies the line pool; if none
match, the base `dialogue` is used. If the chosen pool is empty, `npc_no_dialogue` is returned. Rules only select
host-configured text; client payloads other than `npcId` are ignored and never influence selection. Each player has an
independent per-NPC cursor that remembers the selected pool (`base` or rule index) and its position: switching to a
different pool starts at line 0, repeated talks cycle/wrap within that pool, and returning to an earlier pool restarts
it. Cursors and the single 250 ms cooldown live on the ephemeral session record (per player/per NPC; never persisted;
reset on reconnect). Talking never changes NPC movement. Linear line/rule dialogue has no quest effects or branching
choices (those are configured separately on tree NPCs below); needs-driven utility behaviour is configured separately
via `needs`/`activities`, and there is still no player-written text or model call. `/lab/world` prompts talkable NPCs, sends `talk` on E when an NPC (rather than a Garden plot) is
focused, and shows the broadcast line in the HUD and chat log for all clients.

**Branching dialogue trees.** An NPC may instead define `dialogueTree: { start, nodes }`: `nodes` holds 1..16 nodes
with a trimmed unique `id` (≤32 chars), trimmed non-empty `text` (≤280 chars) and optional `choices` of 0..4 entries.
Each choice needs a unique-per-node trimmed `id` (≤32 chars), a trimmed non-empty `label` (≤60 chars) and a `next`
that names an existing node. `start` must name a node. Nodes with no choices are terminal; cycles/loops are allowed.
`dialogueTree` cannot be combined with `dialogue` or `dialogueRules` (startup fails); unknown fields are dropped and all
errors start `world-host: npc "<id>" dialogueTree ...`. A tree talk still requires the player to be within 2.5 m,
checks mute and the 250 ms talk cooldown, and ignores client-supplied node ids. `talk { npcId }` without a `choiceId`
starts (or restarts) at `start`; `talk { npcId, choiceId }` must name a choice on that player's current node. A missing,
empty, non-string or unknown `choiceId`, or any `choiceId` when no node with choices is active, fails with
`{ ok:false, code:"unknown_dialogue_choice", error:"That reply is not available." }`; the cooldown is checked before
the active node changes, so a rate-limited reply does not advance the conversation. **Choice filtering:** an optional
world-level `filterDialogueChoices: true` (default false; non-boolean fails `world-host: world "<worldId>"
filterDialogueChoices must be a boolean`) makes the host compute the choices available to the speaking player at each
node from authoritative state: choices without a quest effect are always available; an `acceptQuest` choice only when
it would activate (no stored status, or `done` + `repeatable`) and its prerequisite (if any) is `done`; a `completeQuest`
choice only when the quest is `active` and every required stack is present (multi-objective aware). Unavailable quest
choices are omitted from both the command result and the `npc:talk` event (observers receive the speaker's list), in
config order; the active node id is still stored and a node with zero available choices returns `choices: []`. Directly
sending a choice that exists in config but is unavailable to that player returns `unknown_dialogue_choice` ("That reply
is not available.") before the cooldown, effects, mutation or node advance, so locked accepts and not-ready hand-ins
cannot be forced. With the flag off/unset every configured choice is returned and the legacy `quest_locked` /
`quest_not_active` / `quest_not_ready` paths apply exactly as before. Filtering is derived host-side (never from client
input); saves, manifests, `/worlds`, events' other fields and client code are unchanged. Both CLI demo worlds and
`examples/local.json` enable it, so Bram's `greet` shows only offer/bye before accepting (hand-in hidden) and
offer/handin/bye once the active errand is ready; after completion the repeatable accept returns at `errand` while the
hand-in stays hidden at `greet`. A browser run (Mira's repeatable turnip-run with the same tree shape) showed:
fresh greet `['offer','bye']` with no hand-in button; errand `['accept','decline']`; accepted without a turnip
`['later']`; after farming, greet `['offer','handin','bye']`; hand-in → done with carrot ×1; greet after done
`['offer','bye']`; errand after done `['accept','decline']`; re-accept → accepted `['later']`. On the live demo, a fresh
player's `greet` rendered only offer/bye (0 hand-in buttons), `errand` accept/decline and a terminal `accepted`; an
active quest with no turnip still showed offer/bye, and the repeatable two-cycle run (carrots 2 then 4, accepted/completed
chat counts 2 each) passed with filtering enabled. On success the host sets the
player's active node to the chosen node's target (or clears it on a terminal node) and broadcasts `world:event`
`npc:talk` with `{ from, name, npcId, kind, line, nodeId, choices: [{ id, label }], at }`; the command result is
`{ npcId, name, kind, line, nodeId, choices, at }` (no `lineIndex`). Choice labels are host-configured and sent to all
clients so observers see the same line, but only the speaking player's client shows choice buttons. Active nodes are
kept per player/per NPC on the ephemeral session (never saved/exported), reset on reconnect, and terminal nodes clear
the state so a later bare talk restarts at `start`. Plain line/rule NPCs keep their existing cursor, result and event
shapes; a `choiceId` sent to them is ignored like other extra payload fields. `/lab/world` renders the choice buttons
under the dialogue line (`world-lab-dialogue-choices`, one `world-lab-dialogue-choice-<id>` button each) and sends
`talk { npcId, choiceId }` on click.

**Quests.** An NPC with a `dialogueTree` may also define `quests` (1..4): each has a trimmed unique `id` (≤32 chars), a
`title` (1..60 chars), a `need` fetch target and a `reward` with `items` (1..8 entries, keys 1..32 chars, integer counts
1..1000), `energy` (finite >0 and ≤10000; allowed only when the world's Garden enables energy), `tools` (1..8 unique ids
naming configured world tools) and/or `coins` (integer 1..1000000000; only when the world configures `coins`; a
coins-only reward is valid); at least one of items/energy/tools/coins is required. `need` is either the legacy
single-item form `{ item: string (≤32 chars), count: integer 1..1000 }` or the multi-objective form
`{ items: Record<string, number> }` (plain object, 1..4 entries, trimmed keys 1..32 chars unique after trimming,
integer counts 1..1000, map order preserved); supplying both forms or neither fails startup under
`world-host: npc "<id>" quests[i].need ...` (`need must supply item/count or items`, `need must not combine item/count
with items`, `need.items must contain between 1 and 4 entries`, `need.items key "<item>" is duplicated`,
`need.items["<item>"] must be an integer between 1 and 1000`, etc.; legacy errors are unchanged). Internally every
quest resolves to `need: { items: [{ item, count }, ...] }` in config/map order. A quest may also declare `repeatable: true`
(optional boolean, default false; non-boolean values fail `world-host: npc "<id>" quests[i].repeatable must be a
boolean`): after a repeatable quest is `done`, a later accept re-activates it, and each completion grants its rewards
again. A quest may also declare `timeLimitSeconds` (optional integer 1..86400; non-integer/out-of-range fails
`world-host: npc "<id>" quests[i].timeLimitSeconds must be an integer between 1 and 86400`; default null = untimed). A
timed quest's acceptance time is stored host-locally per player in `StoredPlayer.questAcceptedAt` (`npcId → questId →
epoch seconds`, optional/validated finite 0..1e15, old saves load, never exported/imported/portalled; repeatable re-accept
overwrites it, completion and expiry delete it, untimed accepts write nothing). A quest may also declare `steps`
(optional ordered intermediate hand-ins, 1..7 entries; each is `{ need, reward?, line? }`, with `need` using the same
single-item or multi-item rules, optional `line` a trimmed non-empty string of at most 280 chars, and optional `reward`
using the exact same shape/rules as the quest's final `reward` — items 1..8, energy only with Garden energy, configured
tool ids, coins only with coins enabled, at least one kind required; unknown fields are dropped). Malformed values fail
startup with `world-host: npc "<id>" quests[i].steps must be an array`, `...steps must contain between 1 and 7 entries`,
`...steps[j] must be an object`, `...steps[j].need ...`, `...steps[j].line must be a string` / `be a non-empty string` /
`be at most 280 characters`, or `...steps[j].reward ...` with the same wording as the quest reward errors
(`must be an object`, `must supply items, energy, tools or coins` (or `items, energy or tools` when coins are not
configured), etc.). `steps` resolve to `{ need: { items } }` plus `reward`/`line` only when configured, and are present
only when `steps` is configured; the existing `need` remains required and is the **final** hand-in. Step validation runs
before runtime creation regardless of whether the step is reached. A quest may also declare `requires: { npcId, questId }` (both trimmed, 1..32 chars): the
referenced NPC must exist in the same world and define that quest; the dependency graph across all quests in the world
must be acyclic (self-references and cycles fail startup with `world-host: npc "<id>" quests[i].requires ...`; forward
and cross-NPC references are allowed, so a chain can span two villagers in one world). At least one reward kind is
required; unknown fields are dropped; malformed values fail startup with `world-host: npc "<id>" quests ...`. Every quest
must be referenced by at least one tree choice with
`acceptQuest` and at least one with `completeQuest`; a choice may set at most one effect and its value must name a quest
on that same NPC (otherwise startup fails). Effects run only for a selected choice (a bare `talk { npcId }` that
restarts never applies one). **Accept** activates a quest when the player has no stored status for that NPC/quest, or when
the status is `done` and the quest is `repeatable` (the only added transition is `done → active`); both activating cases
run the prerequisite gate when `requires` is configured, and the prerequisite must be `done` for that player or the
choice fails with `{ ok:false, code:"quest_locked", error:"Finish the earlier errand first." }` and no mutation, node
advance, event or cooldown stamp. Accepting an already-active quest, or a done non-repeatable quest, stays idempotent
(no reset, no event) even if the prerequisite state is unusual. Re-accepting a done repeatable quest emits the same
`quest: accepted` result/event/chat as a first accept. Every activating accept deletes any stored intermediate-step
progress (so repeatable cycles, expired runs and configs that dropped `steps` all start at step 1); idempotent accepts
leave progress untouched. Accepting a timed quest records the acceptance time; untimed accepts leave/clear no timer.
**Complete** requires an `active` quest and **every** required stack of the **current** hand-in in the player's
inventory (all-or-nothing: 2 carrots + 1 turnip needs both stacks; having only one is not a partial hand-in). The current
hand-in is the next intermediate `steps` entry while any remain, otherwise the final `need`; quests without `steps`
always use `need`. Otherwise the talk fails with no mutation, node advance or event (`quest_not_active` — "That errand is
not active." / "That errand is already complete." — `quest_expired` — "That errand has expired." when the active quest is
timed and `now >= acceptedAt + timeLimitSeconds` even before the expiry tick — or `quest_not_ready` — "You don't have
everything for that errand yet."), leaving inventory, cooldown and active node untouched. The tree's normal 250 ms
cooldown applies and is checked after eligibility but before any mutation, so a rate-limited hand-in consumes nothing.
After the cooldown the host consumes the current hand-in stacks (deleting inventory keys at zero). **Intermediate
hand-in:** when intermediate steps remain, the host consumes only that step's stacks, increments the persisted
`StoredPlayer.questSteps` counter for that player (0..7), and keeps the quest `active` with any timed deadline unchanged;
the node still advances with the normal cooldown. If that step configures `reward`, the host then grants it exactly like
a completion reward — reward items added (an item both handed in and rewarded nets out), energy added/clamped to the
Garden's current pool, reward tools granted/deduplicated with full uses and equip selection, and coins added/clamped
(item → energy → tools → coins order). Steps without `reward` grant no items/energy/tools/tool uses/coins and make no
equip change. For the talk response, if the completed step configures `line`, that line is used as the `npc:talk` event
`data.line` and the talk result `line` (for the speaker and every observer) instead of the destination tree node's text;
`nodeId`, the stored active node, offered choices/filtering and restart semantics all still follow the configured
destination node, and steps without `line` keep the node text. The host broadcasts `npc:talk` followed by `world:event`
`{ type:"quest", data:{ from, name, npcId, questId, title, status:"progress", step, stepCount, at } }` (`step` = 1-based
intermediate step just completed, `stepCount` = total hand-ins including the final one, i.e. `steps.length + 1`) and
returns `quest: { npcId, questId, status:"progress", step, stepCount }`; accepted/completed results/events keep their
exact prior shapes with no step fields. **Final
hand-in:** the host adds the reward items (so an item both required and rewarded nets out), adds/clamps the energy
reward to the Garden's current pool, grants any reward tools to `StoredPlayer.tools` (deduplicated), marks the quest
`done` (a repeatable quest stays `done` until accepted again; handing it in again without re-accepting returns "already
complete", and each completed cycle grants rewards again including clamped energy and deduped tools), clears the timer
and the step counter, advances the node, broadcasts `npc:talk` followed by `world:event` `{ type:"quest", data:{ from,
name, npcId, questId, title, status:"accepted"|"completed", at } }` when state changed, and adds `quest: { npcId, questId,
status }` to the talk result only for that change. Completion clears the quest's timer; a done timed quest never
expires. Quest state lives on the player as
`StoredPlayer.quests` (`npcId → questId → "active" | "done"`), is validated on save load, persists across restarts, and
is **host-local**: soft exports/imports and portals never include or clear it. **Timed expiry:** on every host tick
(after the clock advances and before interest snapshots), for every stored player (online or offline) each active timed
quest whose stored acceptance time satisfies `now >= acceptedAt + timeLimitSeconds` is expired: its status and timer are
deleted and the host broadcasts `world:event` `{ type:"quest", data:{ from, name, npcId, questId, title,
status:"expired", at } }` (one per expired quest) with no reward, inventory, energy, tool, claim or dialogue change. Done
timed quests never expire, expired statuses can be accepted again (fresh timer), and expiry of a prerequisite removes its
status so new dependent accepts are locked as usual while active/done dependents stay untouched. Expiry also deletes any
stored intermediate-step progress, so a re-accept starts at step 1. If an active timed quest
has no stored timer at tick time (old save or config gained a limit), it is initialized to the tick's `now` (full timer,
no instant expiry); repeated ticks are idempotent. `world:interest.self.quests` is present
(possibly `[]`) only when at least one NPC in the world configures quests, in NPC/quest config order, with
`{ npcId, npcName, questId, title, item, count, have, status, reward: { items, energy } }` for quests with exactly one
required stack (legacy single-item quests **and** `items` with one entry), with `have` the live inventory count capped at
`count`. Quest rows with two or more stacks instead carry `{ npcId, npcName, questId, title, items: [{ item, count, have },
...], status, reward }` in config order, each `have` capped at its `count`, and omit the legacy `item`/`count`/`have`
keys; row ordering, stored-status filtering, done rows and reward objects are the same. Both row shapes gain
`repeatable: true` only when the quest is repeatable (omitted for non-repeatable quests, so prior rows stay identical),
`reward.coins` only when the quest configures coins (so coin-free reward objects stay `{ items, energy }`), and — only
for active timed quests — `expiresAt` (acceptedAt + timeLimitSeconds, host epoch seconds) plus `remainingSeconds`
(`max(0, expiresAt - now)`, fresh per snapshot). Untimed/done/unaccepted rows omit both timer fields; a missing timer at
snapshot time reports the full limit. For active quests with `steps`, the row's need display shows the **current** hand-in
(its single-stack `item`/`count`/`have` or multi-stack `items[]` shape and live capped `have` follow that step's need; the
shape may therefore change between steps), and the row gains `step` (1-based current hand-in) and `stepCount`
(`steps.length + 1`). Done stepped rows show the final `need` and omit both step fields; quests without `steps` keep
their exact prior rows. Step and timer fields compose on active timed/stepped rows, and expiry removes the row.
`/lab/world` shows a **Quests**
tracker (`world-lab-quests`, rows `world-lab-quest-<npcId>-<questId>`) with `item have/count · reward` (joining several
stacks as `carrot 2/2 · turnip 1/1`) while active and `✓ <title>` when done, plus a `↻` marker after the title for
repeatable quests, a `Step N/M · ` prefix from `step`/`stepCount` before the need for active stepped quests, and a
countdown (`· Ns left`, ceil of `remainingSeconds`) for active timed quests; chat lines cover accept/complete events,
`advanced “<title>” (n/m)` for progress events, and `expired “<title>”` for expiry events.
Locked quests are not listed in interest/tracker until accepted. Quest saves keep the same `StoredPlayer.quests` status
map; multi-item and repeatable quests require no new save fields and add nothing to manifests, `/worlds` or exports. The
demo NPCs and `examples/local.json` give Bram the legacy 1-turnip errand rewarding 2 carrots and the Hoe (no energy
reward, so the same config is valid in plaza and Garden) with **`repeatable: true`**; its tracker row stays single-item
and shows `↻`. The other demo villagers keep their line/rule dialogue. A browser run with a custom multi-objective quest
(`items: { carrot: 2, turnip: 1 }`, reward tomato ×1) showed the tracker `carrot 0/2 · turnip 0/1` → `carrot 1/2` →
`carrot 2/2` → `carrot 2/2 · turnip 1/1`, refused an early hand-in with "You don't have everything for that errand yet."
without mutation, then consumed 2 carrots + 1 turnip and granted 1 tomato on hand-in (done row `✓`, chat completed,
energy 50 → 41). A repeatable-quest browser run (`turnip-run`: 1 turnip → carrot ×1, repeatable) showed the tracker
`Mira's Turnip Run ↻ — turnip 0/1 · reward carrot ×1`; after hand-in `✓ Mira's Turnip Run ↻` with carrot 1; a repeat
hand-in without re-accept returned "That errand is already complete." with inventory/state unchanged;
offer → accept re-activated it (`active`, fresh `turnip 0/1`); a second farm and hand-in granted carrot 2 (total),
with accepted/completed chat twice (energy 50 → 47 → 44). On the live demo, a fresh player completed Bram's repeatable
errand twice: `↻` active → `✓ … ↻` with carrot 2 + Hoe, re-accept → active again, second hand-in → carrot 4 with
accepted/completed chat counts of 2 each; the tracker read `Bram's Turnip Errand ↻ — turnip 0/1 · reward carrot ×2`.
The demo has no `timeLimitSeconds` or `steps`, so demo quest rows/saves carry no timer or step fields. A sequential-quest
browser run (`homestead-errand`: steps turnip ×1 then carrot+turnip, final tomato ×1, reward carrot ×2, repeatable;
grow 2 s, energy 50) accepted at step 1/3 (`turnip 0/1`). A carrot farmed first was refused as a wrong-order hand-in
("You don't have everything for that errand yet.") with the quest still active at step 1 and the carrot kept. Handing in
a turnip advanced to step 2/3 (`carrot 1/1 · turnip 0/1`, inventory `{carrot:1}`, no reward, energy 44), and handing in
the carrot + second turnip advanced to step 3/3 (`tomato 0/1`, inventory empty, no reward). An empty final hand-in was
refused without mutation; handing in a tomato completed the quest (`✓ … ↻`, inventory `{carrot:2}`, energy 38, chat
completed) and the done row carried no `step`/`stepCount`. Re-accepting reset progress to `Step 1/3` with the reward kept.
Screenshot: `images/one-game-world-lab-quest-steps.png`. A per-step reward/line browser run (`homestead-errand`,
repeatable: step 1 turnip ×1 → step reward carrot ×1 + line "Lovely turnip! Have a carrot for the road."; step 2
carrot + turnip → step reward tomato ×2 + 5 energy + line "Just what I needed. Energy for the road."; final tomato ×1 →
carrot ×2; grow 2 s, energy 50) accepted with empty inventory and no reward. An empty step-1 hand-in was refused
without granting the step reward. Handing in a turnip advanced to step 2/3: the talk response/`npc:talk` line was the
step line (`nodeId` still the destination `handed`), inventory `{carrot:1}`, energy 47, chat showed the step line and
`advanced “Mira's Homestead Errand” (1/3)`. Handing in carrot + turnip advanced to step 3/3 with the second step line,
inventory `{tomato:2}`, energy 49 (44 + 5), tracker `Step 3/3 · tomato 1/1 · reward carrot ×2`. The final hand-in used
the destination node text "Handed over. What's next?" and granted carrot ×2 (inventory `{tomato:1, carrot:2}`, energy
unchanged, `✓ … ↻`, done row without step fields); re-accept reset to `Step 1/3` with inventory/energy kept. Screenshot:
`images/one-game-world-lab-quest-step-rewards.png`. A timed-quest browser run
(`turnip-run`: 1 turnip → carrot ×1, repeatable, `timeLimitSeconds: 10`) showed the active row with
`expiresAt`/`remainingSeconds` (~10 s) and tracker `… · reward carrot ×1 · 10s left`; 2 s later `remainingSeconds` was
7.67 with the same `expiresAt` and tracker `8s left`. At the deadline the row disappeared (tracker absent, `quests: []`,
inventory untouched) and chat showed `expired “Mira's Turnip Run”`; offer → accept re-activated it with a fresh ~10 s
timer and later `expiresAt`. Farming and handing in before that deadline completed the quest (`✓ … ↻`, carrot ×1, chat
completed) and the done row carried no `expiresAt`/`remainingSeconds`. Screenshot:
`images/one-game-world-lab-quest-timed.png`.

**Friendship hearts.** A world may opt in with `friendship: { enabled?, talkGain?, tradeGain?, questGain?, max?, hearts? }`
(defaults 2 / 2 / 10 / 100 / 5; `enabled` defaults true when the block is present, and `false` resolves to no feature,
the same shape as an omitted block). Gains are bounds-validated integers (`*Gain` 0..1000, `max` 1..1000000, `hearts`
1..100); bad values fail host startup. The host keeps per-player points in `StoredPlayer.friendship` and the last
gain day in `StoredPlayer.friendshipTalkDays`: the first accepted `talk` with an NPC per player per host day adds
`talkGain` (a Garden calendar day key `garden:<dayIndex>` when the world has a calendar, otherwise a UTC day key
`utc:<floor(epoch/86400)>`; persisted so a restart cannot repeat it), each accepted `trade` adds `tradeGain`, and each
real dialogue-tree quest completion (repeatables included) adds `questGain`. Failed or rate-limited talks, failed
trades and incomplete hand-ins add nothing; client-supplied point fields are ignored; clamping at `max` never blocks an
action. `world:interest.self.friendship` is present only when enabled, in NPC config order, including zero rows
(`[]` with no NPCs): `{ npcId, name, points, max, hearts, maxHearts }[]`, where `hearts = floor(points * maxHearts /
max)`. State validates on load, old saves start at zero, rows for NPCs no longer configured are pruned/clamped on open,
and disabling the feature clears it. It is host-local and never enters soft exports, portals, manifests or `/worlds`.
The demo worlds and `examples/local.json` enable the default block. `/lab/world` renders the hearts in Nearby and the
Journal; see [HM_DIRECTION.md](HM_DIRECTION.md) for the UI and the roadmap (gifts/likes and heart-gated dialogue are
not built yet).

**Trading with NPCs.** Any talkable NPC (base `dialogue`, at least one `dialogueRules` entry or a `dialogueTree`) may
define `trades` (1..8 per NPC): each is `{ id, label, give: { items?: { <item>: count }, coins?: number }, receive: {
items?: { ... }, tools?: [toolId], coins?: number }, stock?: number }`. Limits: trimmed unique `id` ≤32 chars, trimmed
`label` ≤60 chars; `give.items` 1..4 entries and `receive.items` (when present) 1..4 entries, item keys trimmed 1..32
chars unique with integer counts 1..1000; `receive.tools` (when present) 1..4 unique ids ≤32 chars each naming a
configured world tool; `give.coins`/`receive.coins` (when present) integers 1..1000000000 and only allowed when the
world configures `coins`; give must contain items and/or coins and receive must contain items and/or tools and/or coins;
optional `stock` is an integer 1..1000 (per-player purchase limit; omitted = unlimited,
resolved as `null`); unknown fields dropped; malformed values fail startup with `world-host: npc "<id>" trades ...`
(`stock` errors end in `.stock must be an integer between 1 and 1000`). Trades are host config, not signed; the only
saved state is the per-player `StoredPlayer.tradeCounts` below. Every observer's `world:interest.npcs` entry adds
`trades` for NPCs with trades (config order): `{ id, label }`, plus `remaining: max(0, stock - count)` only for stocked
trades, computed per observer from host state. The host-local `trade { npcId, tradeId }` command checks, in order: ids
(`invalid_trade` — "Choose a trade."), joined player (`not_joined`), NPC (`unknown_npc`), trade (`unknown_trade`),
authoritative range (shared 2.5 m; `too_far` — "<name> is too far away to trade with."), whether the player already owns
any receive tool (`trade_already_owned` — "You already own that tool."), **stock** (`trade_out_of_stock` — "That trade is
sold out." when a stocked trade's count is already at its limit), affordability of every give item
(`trade_cannot_afford` — "You don't have what that trade needs."), then affordability of `give.coins` when configured
(`trade_not_enough_coins` — "You don't have enough coins."). The stock check sits after ownership (so a repeat tool
purchase still reports `trade_already_owned`) and before affordability; coin affordability comes after item affordability.
Failures mutate nothing, including balances, items, tools, stock counts and events. There is no mute
gate and no extra cooldown (trading is not chat; the command idempotency cache still applies). Success consumes the give items (deleting zero keys), subtracts `give.coins`, adds receive
items, grants receive tools into `StoredPlayer.tools`, adds `receive.coins` (clamped at 1e9), increments the player's
count by 1 for stocked trades only (never above `stock`; unlimited trades write no count), returns
`{ npcId, tradeId, label, at }`, broadcasts `world:event` `{ type:"trade", data:{ from, name, npcId, tradeId, label, at } }`
and the generic `player:action` `{ from, action:"trade", npcId }` so avatars play `Use`. It does not touch dialogue
nodes/cursors, talk cooldown, energy, claims or quests. Unlimited item trades repeat as long as the player can pay; a
stocked trade succeeds at most `stock` times per player (a second player has their own stock); a tool trade is refused
once owned. `StoredPlayer.tradeCounts` is an optional host-local map `npcId → tradeId → integer count` (0..1000,
validated on load; old saves load without it), persisted with the player, per-player, and never carried or cleared by
soft exports/imports or portals; stale npc/trade ids are ignored, removing `stock` makes a trade unlimited again, a
lowered stock can make it sold out immediately and a raised stock adds remaining. `/lab/world` shows a **Trades** row
(`world-lab-trades`, buttons `world-lab-trade-<id>` with the label) only while the focused talkable NPC has trades, with
a stock chip (`world-lab-trade-stock-<id>`: `N left` or `Sold out`) for stocked trades and the button disabled at zero;
chat shows `<name> traded: <label>`. The demo NPCs and `examples/local.json` give **Pip** 18 trades: 15 seed trades
for coins (one packet per crop in the 15-crop roster, 4–30 coins) plus Watering Can for
2 carrots (`stock: 1`), Sickle for 2 turnips (`stock: 1`) and Carrot for 1 turnip (`stock: 2`, repeatable twice); Bram's
repeatable errand still rewards 2 carrots + the Hoe each cycle, so the loop is grow a turnip → hand it to Bram or
exchange turnips for carrots
with Pip (up to 2) → buy the Watering Can → farm faster. A two-client browser run verified Alice's carrot trade went
`2 left` → `1 left` → `Sold out` (button disabled), Bob still had `2 left` with his own `remaining: 2`, an unlimited
tomato trade had no chip/`remaining`, the save held `tradeCounts.pip["carrot-for-turnip"] = 2` only, and after a real
host restart Alice was still sold out with inventory/energy intact while Bob remained at `2 left`.

**Garden interaction.** A Garden world's `garden.interactionRange` (default 2 m) is the maximum distance from a plot's
rectangle edge for the `interact` command. `interact` with `{ plotId?, crop? }` picks the nearest plot in range (or the
given one), then advances the next valid step: claim (unclaimed) → plant (claimed, no crop) → water (unwatered) →
**clear pests** (crop has an active pest; clears only, free) → harvest (stage 3 ready); a growing crop returns
`crop_not_ready`. Direct `harvest` refuses a pest-infested crop with `pests_present` ("Clear the pests first.") before
energy or mutation; `interact` clears the pest instead, adding the paused time to the crop's ready time. At the plant step `crop` selects any supported crop from the
world's `garden.crops` list (default `turnip`); an unsupported/non-string crop returns `unknown_crop`. `crop` is ignored on
non-plant steps. It delegates to the normal handlers, so ownership and
role checks are re-validated and the normal Garden events fire. When `garden.energy` is enabled, plant/water/harvest
deduct their configured costs (claim is free) and an unaffordable action fails with `not_enough_energy` before mutating
anything; `interact` charges exactly once via the delegated action. `/lab/world` shows the equivalent prompt and sends
`interact` on E; the direct `claim`/`plant`/`water`/`harvest` commands still exist.

Successful action commands (including `interact` and the claim/role/transfer actions) broadcast a generic
`world:event` `player:action` with `data: { from, action, plotId? }`; Garden events also carry `data.from`. Clients
replay the acting avatar's `Use` animation from these host-validated events; duplicate command replays do not re-emit
the event. Collision layout, interaction range and spawn are signed in the host's manifest `gameplay` descriptor (see
above) but are not carried across portals; a target host enforces its own signed rules. Legacy absolute `move` is opt-in
(`allowLegacyMove`, default false); the vertical model is flat-ground only (no terrain/slopes).

## Private social graph, groups and reports (host-local)

This is a host-level HTTP API for the reference Plaza/Garden worlds, **not** a kernel protocol primitive and **not** a
portable profile. Friendships, blocks, groups and reports live in `<dataDir>/social.json` on this host and do not
travel through portals, exports or imports. The world lab's Nostr **Friends & safety** panel remains a separate layer
(mutual NIP-02 follows, private NIP-51 mutes, invite links).

All player routes are `POST` with a JSON body `{ worldId, playerPubkey, auth, ...fields }`. `auth` is a fresh
single-use kind-27000 proof with purpose `social`, scoped to that world/shard and player. The proof is consumed and the
auth ledger flushed before the banned check and any social mutation. Errors are `{ ok: false, error: "snake_case" }`
with 400/403/404/409; auth uses the usual 401/403. A banned player gets `403 banned`.

**Friends and blocks**

| Route | Body / behavior |
| --- | --- |
| `POST /social/state` | Own state: `{ ok, playerPubkey, friends[{pubkey,since}], incomingFriendRequests[{from,createdAt}], outgoingFriendRequests[{to,createdAt}], blocked[], groups[], incomingGroupInvites[{groupId,groupName,from,createdAt}] }` |
| `POST /social/friends/request` | `{target}` → `{autoAccepted}`. A reverse pending request auto-accepts. Self 400 `cannot_friend_self`; block in either direction 403 `blocked`; existing friend 409 `already_friends`; cap 100 outgoing requests. |
| `POST /social/friends/respond` | `{from, accept}` → `{accepted, since?}`. 404 `friend_request_not_found`. |
| `POST /social/friends/remove` | `{target}` → `{removed}`; idempotent. |
| `POST /social/blocks` | `{target, blocked}` → `{blocked}`. Directed block; blocking removes the friendship and all pending requests between the pair. The target is not told who blocked them; unblock is idempotent. |

**Groups / towns**

| Route | Body / behavior |
| --- | --- |
| `POST /social/groups` | `{name, visibility?}` (`invite-only` default, or `open`; name 1–40 chars) → `{group}`. Creator is owner; max 20 owned groups. |
| `POST /social/groups/invite` | `{groupId, target}` → `{group}`; owner/moderator only. |
| `POST /social/groups/respond` | `{groupId, accept}` → `{accepted, group}`; invitee only. |
| `POST /social/groups/join` | `{groupId}` → `{group}`. Open groups join directly; invite-only requires a pending invite (consumed). |
| `POST /social/groups/leave` | `{groupId}` → `{group \| null}`. Owner exit promotes the alphabetically first moderator, else first member; the last member deletes the group and its invites. |
| `POST /social/groups/role` | `{groupId, target, role}` → `{group}`. Owner only; `moderator` or `member`. |
| `POST /social/groups/remove-member` | `{groupId, target}` → `{group}`. Owner may remove any non-owner; a moderator may remove only plain members; the owner is never removable. |

Group views are `{groupId, worldId, name, owner, visibility, members: {pubkey: "owner"|"moderator"|"member"}, memberCount, joined, invited, inviteFrom?, createdAt}`. Open groups are visible to every player in that world; invite-only groups only to members and invitees. Member pubkeys/roles are visible inside the group. Capacity is 100 members (pending invites count toward it).

**Reports (player → operator)**

| Route | Body / behavior |
| --- | --- |
| `POST /social/reports` | `{target, reason, detail?}` → `{reportId}`. Reason 1–80 chars, detail ≤500; max 20 open reports per reporter. Filing a report does not mute or ban anyone. |
| `GET /reports[?status=open\|resolved\|dismissed]` | admin-only, newest first: `{ok, reports}`. Each report has `reportId, reporter, target, worldId, reason, detail?, createdAt, status, resolvedAt?, resolutionNote?, resolvedBy?`. |
| `POST /reports/:id/resolve` | admin-only: `{action: "dismiss"\|"mute"\|"ban", note?}` → `{ok, report, kicked}`. `mute`/`ban` apply host-wide moderation first (ban also kicks active sessions), then mark the report resolved. |

**Durability and limits.** `social.json` is validated on load, written atomically through a serialized queue, and a
failed write rolls back in-memory state (`503 social_not_durable`). A corrupt file fails startup rather than being
treated as empty. Report resolution is not atomic: moderation is saved first, then the report. A moderation save
failure returns `503 moderation_not_durable` and leaves the report open; if moderation succeeds but the report save
fails, the response is `503 report_not_durable`, the report stays open for retry, and moderation may already be applied.
A retry of a ban is safe; a retry of a mute is idempotent on the target.

**Scope and privacy.** These lists are host-local and non-portable: no cross-host friend/block/group sync, no shared
moderation lists, no player moderator roles, no appeals workflow, and no report history UI beyond the open queue.
Reports and report text are plaintext on the host and visible to anyone with the admin token. There is no rate limit
beyond the 20-open-reports cap, and reports can name any pubkey, so operators should treat the queue as untrusted
player input. The operator UI is `/lab/moderation` in gameweb (web + admin token in page memory only).

## Host moderation (admin-only MVP)

Moderation is host-wide for all worlds on the host. Players can file host-local reports through `/social/reports`;
an operator views the open queue in `/lab/moderation` or `GET /reports` and resolves each report with `dismiss`,
`mute` or `ban` (or uses the direct endpoints below). There are no player moderator roles, appeals workflow, or shared
cross-host moderation lists yet. Set `adminToken` in the config, then:

```sh
TOKEN=change-me
curl -s -H "X-World-Admin-Token: $TOKEN" http://127.0.0.1:4200/moderation
curl -s -X POST -H "Content-Type: application/json" -H "X-World-Admin-Token: $TOKEN" \
  -d '{"pubkey":"<64 lowercase hex>"}' http://127.0.0.1:4200/moderation/mute
curl -s -X POST -H "Content-Type: application/json" -H "X-World-Admin-Token: $TOKEN" \
  -d '{"pubkey":"<64 lowercase hex>"}' http://127.0.0.1:4200/moderation/ban
curl -s -X POST -H "Content-Type: application/json" -H "X-World-Admin-Token: $TOKEN" \
  -d '{"pubkey":"<64 lowercase hex>"}' http://127.0.0.1:4200/moderation/kick
```

- `ban`: persists the ban, then closes active sessions (close code `4001`, reason `banned`). Future joins fail with
  `banned` before consuming an auth proof. A ban does not erase stored player/soft state.
- `unban`: removes the ban; the player can join again with a fresh proof.
- `mute`: persists mute; chat and emote commands return code `muted` and are not broadcast. Movement remains allowed.
- `kick`: closes active sessions (reason `kicked`) without banning; the player may rejoin.
- Pubkey input is trimmed/lowercased; invalid values return `400 invalid_pubkey`. State persists across host restarts
  in `<dataDir>/moderation.json`. A failed write rolls back and returns `503 moderation_not_durable`; it does not kick.
- Admin tokens are shared operator secrets. Do not ship them in a client bundle.

Two social layers coexist. **Host-local** friends/blocks/groups/reports live in `social.json` and are covered by the
section above and the world lab's **Private social & groups** panel. **Nostr** social identity lives in the world lab's
**Friends & safety** panel: mutual NIP-02 follows are shown as friends, follows/private mutes are portable NIP-02/NIP-51
lists, and muted players' chat is hidden client-side. Neither layer replaces host moderation.

## Federation demo

Start two independent hosts with the same ruleset, in this order (B reads A's manifest at startup):

```sh
cd services/world-rooms
pnpm exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --config examples/federation/a.json --port 4210 &
pnpm exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --config examples/federation/b.json --port 4211 &
curl -s http://127.0.0.1:4210/health
curl -s http://127.0.0.1:4211/health
curl -s http://127.0.0.1:4211/.well-known/creaton-worlds/garden.json
```

Open the One client at `http://localhost:3100/lab/world?host=http://127.0.0.1:4210&world=plaza`. In the **Portal
travel** panel set the target host to `http://127.0.0.1:4211`, choose **Find worlds**, select `Federation Garden`, and
click **Travel**. The lab signs the auth proofs, export, consent and ticket flow for you.

The automated proof is `pnpm --filter @creaton/world-rooms test` (specifically
`test/federation.test.ts`; the host suite is 524 tests (515 protocol/host integration + 9 deterministic simulation), plus 112 genre tests in
`pnpm --filter @creaton/game-mmorpg test`, 636 combined). It starts two CLI processes with temporary data dirs and verifies:

1. both hosts sign different manifests with the same ruleset hash;
2. a player joins A's Plaza with a signed join proof, and A exports signed soft state with an export proof;
3. the player signs consent, A co-signs the portal ticket, B accepts it once with a fresh player auth proof;
4. B refuses replay of the ticket/auth proof and refuses a correctly signed ticket with a different ruleset;
5. A refuses to issue a ticket to a target with a different ruleset;
6. B imports A's soft export under `new-character` with an import proof, refuses replay and a second `new-character` overwrite;
7. B uses the imported display name when the player joins B's Garden, and B's own export is signed by B;
8. `/offers` on both hosts return parseable kind-37025 directory records.

The same flow was exercised in Chromium through the world lab's portal UI. A public relay directory/ranking is not
built yet; target hosts are entered manually in the lab.

## Deterministic simulation and replay

The reference host can be driven without Colyseus, wall time or disk, which makes long gameplay sequences, restarts
and storage faults reproducible:

- `WorldRuntime.createWithStore({ world, config, manifest, store, lock?, now?, newId?, validate? })` is the
  deterministic entry point. `WorldRuntime.create()` still wires the production `JsonFileStore` and `InstanceLock`.
  A `RuntimeStore` supplies `load()`/`save()`/optional `whenIdle()`; omit `lock` when the in-memory run owns the shard.
  Restored snapshots are validated before use, and a different `worldId`/`shardId`/`kind`, ruleset hash or
  `clock.tickRateHz` is refused. A failed open releases the lock. `newId` makes host-created export ids deterministic.
- `WorldRuntime.advance(dtMs)` ticks once and then waits for an in-flight auto-save (`settle()` does the waiting
  alone). The Colyseus room now always steps the simulation by exactly `1000 / tickRateHz`, never by the measured
  event-loop delta; the 10 ms timer floor only affects callback scheduling. Wall jitter and pauses therefore change
  when ticks happen, not their size.
- Production still injects `Date.now()`. Calendar dates/seasons, environment weather, crop/quest timestamps, timed
  quest expiry, the save cadence and idempotency TTLs read the injected clock; a deterministic run must advance that
  clock in lockstep with its ticks (the simulator does: 50 ms per tick at 20 Hz). Wall time remains authoritative for
  a persistent world; a host pause does not make ticks catch up.
- Commands are serialized in arrival order through a promise queue, so identity checks, the idempotency lookup, the
  handler/feature module and the cache write form one ordered step. Two concurrent deliveries of the same command
  execute once; the retry returns the cached success (`duplicate: true`) without mutating state. The idempotency
  cache is per-player (TTL 10 minutes, at most 256 entries) with a global LRU cap of 1024 player buckets; failures
  are not cached, and the cache is process-local (dialogue nodes and rest cooldowns are likewise ephemeral).
- Feature `onTick` hooks are synchronous by contract. Every module ticks before movement/interest snapshots, so
  delayed work belongs on a later tick rather than in a fire-and-forget promise.
- A rejected auto-save leaves the world dirty and is retried on the next tick; an explicit `flush()` rejects. A join
  whose auth-proof ledger flush fails is refused with `auth_ledger_unavailable` rather than admitting an unrecorded
  proof. Atomic writes remove their temp file after a failed write/sync/close/rename, and a lock read error other
  than `ENOENT` is not treated as an empty lock.

The simulator in [`services/world-rooms/sim`](../../services/world-rooms/README.md#deterministic-simulation-dst) runs
the real runtime with a seeded state-aware policy, real signed joins, network drop/duplicate/delay injection,
graceful and crash restarts, rejected saves and snapshot-corruption checks. It records an exact event log; replaying
it reproduces the event order, command counters and canonical state hash. `test/sim.test.ts` covers determinism,
replay, every season/crop/quest/cooking/shipping/tool path, fault recovery, corrupt snapshots, restart equivalence
and concurrent duplicate delivery. Current counts: **524 host tests** (515 protocol/host integration + 9 simulation),
**112 farm-genre tests**, **19 world-SDK tests**, **23 browser-SDK tests**, **30 gallery tests** and **153 client tests**.

## Rotating manifests and keys (current v0 reality)

- Manifests are signed at host start for `manifestTtlSeconds` (default one hour). There is no background reissue:
  `/health` reports `manifestExpiringSoon` near expiry and `/offers` returns 503 once expired. **Restart the host before
  expiry** for a new `issuedAt`/`expiresAt`. The room state persists across the restart; clients must refresh
  manifests/exports.
- Key rotation records are defined in the protocol and tested (`signKeyRotation`/`verifyKeyRotation`), but the CLI does
  not yet perform a cut-over or publish a rotation record. Until then, treat `server.key` as long-lived and rotate by
  coordinated redeploy; old manifests/tickets expire. `operatorKeypair` binding is available to library users.
- Do not delete `server.key` when restarting: new key → new manifests that old trusted peers will not trust.

## Before exposing this host (security checklist)

1. Add account revocation/rate limiting and relay/NIP-42 auth for social writes where needed. Gameweb sign-in/recovery
   (passkey, local key, recovery key, extension) works; the signed session proofs, event-based portal consent and
   portal/export/import auth are implemented, but this is still a reference host.
2. Put the host behind TLS and restrict `origins`; do not use `*` outside throwaway tests.
3. Set `adminToken` or put `/exports`/`/imports`/`/reports*`/`/moderation*` behind an authenticated operator endpoint.
   The token is a shared operator secret; `/lab/moderation` keeps it only in page memory, never in storage.
4. Back up snapshots and keys; monitor disk space and write failures; watch manifest expiry.
5. Keep `maxExportAgeSeconds`, portal TTLs and CORS tight; rate-limit room messages, social writes and report filing at
   the edge (beyond the per-session/per-reporter caps in the host).
6. Treat this as a single-shard, single-process reference. There is no horizontal scaling, cross-shard migration,
   production moderation console (only the `/lab/moderation` operator lab), analytics or production observability.
7. If hard assets/value are introduced later, do **not** put them in exports; use an on-chain/shared registry the host
   cannot mint. Re-read the [threat model](THREAT_MODEL.md).
