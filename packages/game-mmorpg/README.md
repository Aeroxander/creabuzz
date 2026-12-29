# @creaton/game-mmorpg

Persistent-world MMORPG/farm **genre layer** for the Creaton game framework. It owns the host-side simulation and
content that used to live in `services/world-rooms`: world config/resolution, the authoritative runtime, save schema,
optional claims/garden, NPCs, dialogue/quests, trades, coins, villager friendship, tools, seasons, pests and the world environment. It is
loaded by the generic reference host (`services/world-rooms`) through its exported host adapter, while the host keeps
the Colyseus/HTTP transport, portals, directory, social and moderation surface. The Garden also has an opt-in shared-day farm loop: a host calendar with
weekdays, seasons and daily weather, watered-night crop growth from a crop table, daily stamina, tilling, a seed shop
and shipping that pays out at the next day rollover. Camp cooking turns harvested crops into dishes that restore
stamina when eaten or ship for more coins than their ingredients.

This package sits on the generic protocol kernel (`@creaton/game-framework`) and world SDK (`@creaton/game-world-sdk`);
it does not replace them. FPS/racing genre packages are deliberately **not** pre-built: they would bring their own
runtime/tick model (deterministic rollback for racing, high-rate simulated input for FPS) and share only the protocol.

## Package layout

| Module | What it owns |
| --- | --- |
| [`src/config.ts`](src/config.ts) | World/host config types and resolution: garden/claims, energy, seasons, shared calendar, crop table, shipping, cooking recipes, pests, tools, NPCs, dialogue trees, quests, trades, coins, friendship, rest spots, scene props, environment and spawned worlds |
| [`src/runtime.ts`](src/runtime.ts) | `WorldRuntime` — authoritative simulation, interest snapshots, commands, NPC A*/schedules/utility AI, dialogue/quests/trades/coins/friendship, persistence and portal/export hooks; `manifestForWorld` / `worldGenreFields` |
| [`src/host-adapter.ts`](src/host-adapter.ts) | `WorldHostAdapter` implementation for the generic host: raw/resolved/partial config resolution, signed manifest, runtime creation, and the genre-owned fields for `GET /worlds` |
| [`src/state.ts`](src/state.ts) | `WorldSave` schema, soft-state mapping, tool/quest/trade/NPC counters, calendar/tilled/shipment state and structural validation |
| [`src/garden.ts`](src/garden.ts) | Optional garden `WorldFeatureModule` (claims, plots, crops, tilling, energy, seasons, calendar growth, shipping, cooking, pests, tools, weather watering) |
| [`src/calendar.ts`](src/calendar.ts) | Pure shared-calendar helpers: date/weekday/year math, per-day deterministic weather, crop stage progress, calendar and environment views, shipping cutoff |
| [`src/environment.ts`](src/environment.ts) | Day/night and weather clock helpers |
| [`src/demo.ts`](src/demo.ts) | `DEFAULT_WORLDS`: the Plaza + Garden demo composition (five villagers in both, plus four original farm animals in the Garden; 15 seed trades, 15-crop daily farm calendar, HM-inspired farmstead/store/nature scenes, meadow-ready collision, environment) |
| `test/` | 112 tests for config, runtime, garden, shared calendar, tool upgrades, camp cooking, NPC rules, walk/spawn and quest chains; the other 524 integration tests live in `services/world-rooms/test` |

Two small worlds share the same protocol/client:

- **Plaza** — presence, interest-filtered players, movement, chat and emotes. **No claims module.**
- **Garden** — the same protocol plus the optional `@creaton/game-claims` module: fixed plots, claims with
  owner/co-owner/trusted/visitor roles, role grants, transfer, leave/promotion, plant/water/harvest, growth
  timestamps and inventory counts; the demo also enables the shared-day calendar (till / plant / water / harvest,
  daily stamina, a seed shop and shipping). Garden saves use the v0.2 `ClaimStore` format.

One live shard per world in v0, atomic JSON snapshots, a single-writer lock, persisted portal-nonce/export-id ledgers,
signed manifests and offers, plus HTTP portal/export/import routes. Joins, portal acceptance, exports and imports
require single-use signed kind-27000 player session proofs (the One Game world lab signs them locally).
`GET /directory` is a seed-host discovery view over own worlds, trusted manifests, optional `directoryPeerUrls` and
verified kind-37025 offers queried from configured relays; `offerRelayUrls` publishes this host's offers via NIP-98.

Worlds can also configure deterministic **host NPCs** (`npcs`: id/name/kind/route/speed/loop plus optional `dialogue` and
`schedule`; at most 32, ≤128 route points, speed ≤20, 1..16 lines of ≤280 chars, 1..16 contiguous schedule segments with
cycle ≤86400 s and activity ≤64 chars). The runtime builds a 1 m A* grid over the collision layout, path-finds every
active route/schedule leg at creation (any unreachable route rejects runtime creation), advances followers once per
tick and sends every NPC in `world:interest.npcs` (`avatar`, `talkable`, `activity` included) to all observers. `avatar`
selects the reference client's skinned rig (`wren` default, `gardener`, `merchant`, `dog`, `hen`, `cow`, `sheep`; any
other value fails startup); it is presentation only, never persisted or in signed gameplay. The client draws the demo cast
with the original rigs (guide→Wren, pip→Pip, bram→Bram, moss/tilly→Tilly, biscuit→dog, nutmeg→hen, clover→cow,
poppy→sheep) and players with `farmer.glb` (sprout fallback), falling back to the host `avatar` hint for unknown NPC
ids. Animal rigs load only their guaranteed Idle/Walk clips and map a missing Run to Walk and other missing states to
Idle. Schedules are
fixed cycles keyed by the persisted world clock: the host selects the `[from,to)` segment for
`elapsedSeconds % cycleSeconds`, resets to the segment's route start on a change (`nearestWalkable`), and reports the
segment's `activity` (null when unscheduled); a one-point segment stands still. Base NPC, schedule and dialogue state is
ephemeral; utility-AI need values persist in `WorldSave.npcNeeds` and optional random draw counters in
`WorldSave.npcUtilityDraws` (see below). An optional world-level `npcSeparation` nudges overlapping NPCs apart after each
tick and `npcPlayerAvoidance` lets walkers detour around or wait for connected players (both host-local only). NPCs are not in exports or the signed
manifest `gameplay` descriptor, and never block players. The
host-local `talk { npcId }` command re-checks the shared 2.5 m range against the authoritative pose, rejects silent
NPCs, muted players and repeat attempts within 250 ms, and reports `invalid_talk`/`unknown_npc`/`too_far`/
`npc_no_dialogue`/`muted`/`talk_rate_limited`; success returns the selected line and broadcasts `npc:talk`
(`{from,name,npcId,kind,line,lineIndex,at}`) to every client plus generic `player:action` `talk` for `Use`. Per-player
cursors are per player/per NPC and pool-aware (switching line pools starts at line 0; same pool cycles/wraps;
session-ephemeral, reset on reconnect). Optional `dialogueRules` (≤8 per NPC) select the line pool host-side in config
order from live state: active `activity`, `hasItem`/`minCount` inventory, and inclusive `minEnergy`/`maxEnergy` bounds
(only when Garden energy is enabled); first match wins, else base `dialogue`; an empty chosen pool returns
`npc_no_dialogue`. Rules only choose configured lines; client payload fields beyond `npcId` are ignored. The CLI
defaults and `examples/local.json` include a looping, talkable **Wren** (id `guide`) with a 90 s `greeting` (0..30) / `patrolling`
(30..90) schedule, three base lines and three rules (low energy, turnip in pocket, patrolling). Both worlds also include
stationary **Moss** (avatar `gardener`, activity `tending` at (6.5,6), carrot rule), **Pip** (avatar `merchant`,
activity `trading` at (11.5,1.5), tomato rule, 15 seed trades for coins (one packet per crop in the 15-crop roster,
4–30 coins each) and three stock-limited barter trades: Watering Can for 2 carrots (stock 1), Sickle for 2 turnips (stock 1)
and Carrot for 1 turnip (stock 2)), **Bram** (kind `elder`, default `wren` avatar, stationary at
(3.5,1.5), a five-node dialogue tree and repeatable `A turnip for the welcome table`: bring 1 turnip for 2 carrots and the Hoe
tool per cycle) and
**Tilly** (kind `gardener`, `gardener` avatar, speed 1.4; needs-driven utility AI cycling resting at (2.5,6.5) 8 s,
strolling a three-point route 12 s and tending at (-4.5,1.5) 10 s in clear daytime, with rain/heat/night modifiers biasing
her to rest and player-presence preferences — an audience within 4 m of the tend patch boosts tending, being watched
within 5 m of the rest spot discourages resting; one talk line; her current need values are exposed in interest and shown
in the client HUD, e.g. `work 5/100 · rest 2/100`; Tilly configures no `utilityRandomness`, so the demo stays
deterministic).

NPCs can also define a **dialogue tree** (`dialogueTree: { start, nodes }`): 1..16 nodes with unique trimmed `id`
(≤32 chars), trimmed text (≤280 chars) and 0..4 `choices` (`id` ≤32 chars unique per node, `label` ≤60 chars, `next`
naming an existing node); `start` must name a node; terminal nodes have no choices; cycles are allowed; `dialogueTree`
cannot be combined with `dialogue`/`dialogueRules`; malformed config fails startup with
`world-host: npc "<id>" dialogueTree ...`. A tree NPC is `talkable` in interest. `talk { npcId }` without `choiceId`
starts/restarts at `start`; `talk { npcId, choiceId }` is accepted only for a choice on that player's current active
node (per-session/per-NPC state, never client node ids). Unknown/empty/non-string/stale choices fail with
`unknown_dialogue_choice` (`That reply is not available.`); the 250 ms cooldown is checked before the node changes, and
range/mute checks still apply. Success returns/broadcasts `nodeId` and `choices` (`[{id,label}]`) alongside `line`; the
`npc:talk` event carries `choices` to all observers but only the speaker's client renders buttons. Terminal nodes clear
the active node so the next bare talk restarts; state is ephemeral and never saved/exported. Plain line/rule NPCs keep
their existing cursor/result/event shapes and ignore `choiceId`. A two-client browser run verified E starting at
`greet`, clicks through `about` → `restless` → terminal `farewell`, observer lines without buttons, E restart and chat
delivery; the plain-dialogue browser regression stayed green.

An optional world-level **`filterDialogueChoices: true`** (default false; non-boolean fails `world-host: world
"<worldId>" filterDialogueChoices must be a boolean`) makes the host omit quest-effect choices that cannot currently
succeed for the speaking player from both the `talk` result and the `npc:talk` event `choices`: choices without a quest
effect always remain; an `acceptQuest` choice only when it would activate (no stored status, or `done` + repeatable) and
its prerequisite is `done`; a `completeQuest` choice only when the quest is `active` and every required stack is present
(multi-objective aware). The stored active node is unchanged, so a node with all choices hidden returns `choices: []`;
bare talk still restarts at `start`. Sending a choice that exists in config but is unavailable to that player fails
`unknown_dialogue_choice` ("That reply is not available.") before the cooldown, effects, mutation or node advance; with
the flag off, all configured choices are returned and legacy `quest_locked` / `quest_not_active` / `quest_not_ready`
paths apply. Filtering uses authoritative quest/inventory state, never client input; saves, manifests, exports and
`/worlds` are unchanged and the reference client needs no changes. Both demo configs set the flag; Bram's `greet` shows
only offer/bye before accepting and offer/handin/bye once the active errand is ready. A browser run (`filterDialogueChoices:
true`, repeatable `turnip-run`) saw fresh greet `['offer','bye']` (no hand-in button), errand `['accept','decline']`,
accepted-without-turnip `['later']`, greet after farming `['offer','handin','bye']`, hand-in → carrot ×1, greet after
done `['offer','bye']`, errand after done `['accept','decline']`, re-accept → accepted `['later']`; the live demo Bram
greet showed offer/bye (0 hand-in buttons) and the repeatable two-cycle run still passed.

A tree NPC can also define **quests** (`quests`: 1..4 per NPC; each `{ id, title, need, reward: { items?, energy?,
tools? } }`; id ≤32 chars unique per NPC, title ≤60, reward items 1..8 integer counts 1..1000, energy finite >0 and
≤10000 only when Garden energy is enabled, tools 1..8 ids naming configured world tools, at least one reward kind).
`need` is either legacy `{ item: string ≤32, count: integer 1..1000 }` or multi-objective `{ items: Record<string,
number> }` (plain object, 1..4 entries, trimmed unique keys ≤32 chars, integer counts 1..1000, map order preserved);
supplying both or neither is rejected. Malformed config fails startup with `world-host: npc "<id>" quests ...` (e.g.
`quests[i].need must supply item/count or items`, `quests[i].need must not combine item/count with items`,
`quests[i].need.items must contain between 1 and 4 entries`); every quest resolves internally to `need: { items:
[{ item, count }, ...] }`. A quest may also set `repeatable: true` (optional boolean, default false; non-boolean fails
`world-host: npc "<id>" quests[i].repeatable must be a boolean`). A quest may also set `timeLimitSeconds` (optional
integer 1..86400; invalid fails `world-host: npc "<id>" quests[i].timeLimitSeconds must be an integer between 1 and
86400`). A quest may also set `steps` (optional ordered intermediate hand-ins, 1..7 entries, each `{ need, reward?, line? }`
using the same single/multi-item need rules, optional `reward` validated with the same rules/wording as the quest reward
(items/energy/tools/coins, at least one kind) and optional `line` a trimmed response ≤280 chars; unknown fields dropped;
`reward`/`line` resolved only when configured; invalid fails `world-host: npc "<id>" quests[i].steps must be an array`,
`...steps must contain between 1 and 7 entries`, `...steps[j] must be an object`, the shared `...steps[j].need ...`
errors, `...steps[j].line must be a string` / `be a non-empty string` / `be at most 280 characters`, or
`...steps[j].reward ...` with the quest reward wording). `need` remains the final hand-in. Quests require a `dialogueTree`; every quest must be
referenced by at least one choice with `acceptQuest` and at least one with `completeQuest`; a choice sets at most one
effect and must name a quest on the same NPC. A bare `talk {npcId}` never applies an effect. Accept activates when no
status exists, or when status is `done` and the quest is `repeatable` (`done → active`, the only added transition);
active accepts and done non-repeatable accepts stay idempotent (no event). Every activating accept (including a
repeatable re-accept) re-runs the prerequisite gate. A completed repeatable quest stays `done` until re-accepted, and
each completed cycle grants its rewards again (tools deduped, energy clamped). Complete requires status `active` and **every**
required stack of the current hand-in (the next intermediate step while any remain, otherwise the final `need`) in the
player's inventory (all-or-nothing; having only some stacks is not a partial hand-in):
absent → `quest_not_active` "That errand is not active."; done → `quest_not_active` "That errand is already complete.";
any stack short → `quest_not_ready` "You don't have everything for that errand yet."; an active timed quest past its
deadline → `quest_expired` "That errand has expired." (also before the 250 ms cooldown and with no mutation/node
advance/events) — all before the 250 ms cooldown and with no mutation, node advance or events. After cooldown, an
intermediate hand-in consumes only the current step's stacks (deleting keys at 0), increments the per-player
`StoredPlayer.questSteps` counter (`npcId → questId → integer 0..7`, optional/validated, old saves load, never
exported/imported/portalled), and grants that step's configured `reward` if any with the same ordering/clamping as a
final reward — items added (an item both handed in and rewarded nets out), energy clamped to the Garden max, tools
deduped with uses refilled and equip selection updated, coins clamped (steps without `reward` grant nothing); keeps the
quest `active` and any timer unchanged, and sets the applied status to `progress` (the node still advances with the
normal cooldown). When the completed step configures `line`, that text is used as the `npc:talk` event `data.line` and
the talk result `line` for speaker and observers instead of the destination node's text, while `nodeId`, stored active
node and choices/filtering still follow the configured destination node; steps without `line` keep the node text, and
step lines apply only to intermediate hand-ins (never accept or final completion).
A final hand-in consumes `need` (deleting keys at 0), then adds reward items (an item required and rewarded nets out),
adds/clamps reward energy via the Garden's current pool, grants reward tools into `StoredPlayer.tools`, marks `done`,
and clears the timer and step counter. Every activating accept deletes stored step progress so each cycle starts at
step 1; idempotent accepts leave it. The talk result gains `quest: { npcId, questId, status }` only when state changed,
and for `progress` also `step` (1-based step just completed) and `stepCount` (`steps.length + 1`); events are `npc:talk`
then `world:event` `quest` (`{ from, name, npcId, questId, title, status: "accepted" | "progress" | "completed", at }`,
with `step`/`stepCount` only on progress). Timed quests record their
acceptance time per player in `StoredPlayer.questAcceptedAt` (`npcId → questId → epoch seconds`, optional/validated finite
0..1e15; old saves load; repeatable re-accept resets it, completion clears it; host-local and never in
exports/imports/portals). Sequential quests record completed intermediate hand-ins in `StoredPlayer.questSteps`
(`npcId → questId → integer 0..7`; old saves load; activating accepts reset it, completion and expiry clear it;
host-local and never in exports/imports/portals). On every host tick (before interest), each stored player's active timed quest with `now >=
acceptedAt + timeLimitSeconds` loses its status, timer and any step progress and broadcasts `world:event` `quest` with `status: "expired"`
(`{ from, name, npcId, questId, title, status: "expired", at }`, one per quest, no rewards/inventory/energy/tool/claim/
dialogue change; offline players included; idempotent). Done timed quests never expire; expired quests can be accepted
again with a fresh timer; expiry of a prerequisite removes its status; a missing timer on an active timed quest is
initialized to the tick's `now` (full timer). Quest state persists per player as `StoredPlayer.quests` (`npcId →
questId → "active" | "done"`) plus the host-local `questAcceptedAt` and `questSteps` maps, validated on load,
host-local and never in exports/imports/portals. When any NPC defines quests, `world:interest.self.quests` lists the player's stored-status
quests in NPC/quest config order. Single-stack quests keep the legacy `{ item, count, have }` fields (`have =
min(inventory[item], count)`); multi-objective quests carry `items: [{ item, count, have }, ...]` in config order with
each `have` capped at its `count`, and omit the legacy three fields. Repeatable quests additionally carry
`repeatable: true` (omitted for non-repeatable rows, active and done). Active timed quests additionally carry
`expiresAt` (`acceptedAt + timeLimitSeconds`) and `remainingSeconds` (`max(0, expiresAt - now)`, fresh per snapshot);
untimed/done/unaccepted rows omit both. Active rows of quests with `steps` show the current step's need (single-stack
`item`/`count`/`have` or multi-stack `items[]`, shape may change between steps) and carry `step` (1-based current
hand-in) and `stepCount` (`steps.length + 1`); done stepped rows show the final `need` and omit both step fields. The
client shows a **Quests** tracker (joining multi rows as e.g. `carrot 2/2 · turnip 1/1`, appending `↻` for repeatable
rows, prefixing active stepped rows with `Step N/M · ` and appending `· Ns left` countdowns for active timed rows) and
renders `advanced “<title>” (n/m)` and `expired “<title>”` in chat. Quest saves keep the status map plus the host-local
`questAcceptedAt` timers and `questSteps` progress; no manifest/`/worlds`/export fields are added. A two-client browser run verified accept, tracker/reward text, both incomplete
hand-in refusals, farming (energy 6→3→1→0), hand-in (turnip consumed, carrot ×1, energy 0→4, `✓` tracker,
accepted/completed chat) and the observer's lack of a tracker. A multi-objective browser run (2 carrots + 1 turnip →
tomato ×1) showed the active row with `items` and no legacy fields, tracker progress `carrot 0/2 · turnip 0/1` →
`1/2` → `2/2` → `carrot 2/2 · turnip 1/1`, an early hand-in refused with no mutation, and a successful hand-in consuming
both stacks and granting tomato ×1 (energy 50 → 41); the demo's single-item Bram tracker keeps its single-item row. A
repeatable browser run (`turnip-run`: 1 turnip → carrot ×1, `repeatable: true`) showed tracker `… ↻ — turnip 0/1`;
hand-in → `✓ … ↻` (carrot 1, energy 47); a duplicate hand-in without re-accept returned "That errand is already
complete." unchanged; offer → accept re-activated it; second farm + hand-in gave carrot 2 total and accepted/completed
chat counts of 2 (energy 44). On the live demo a fresh player completed repeatable Bram twice: `↻` active → `✓` with
carrot 2 + Hoe, re-accept active again, second hand-in carrot 4, chat counts 2/2. A timed browser run (`turnip-run` with
`timeLimitSeconds: 10`) showed tracker `… · reward carrot ×1 · 10s left` and `remainingSeconds` ≈ 10; 2 s later
`remainingSeconds` 7.67 with the same `expiresAt` and tracker `8s left`; at the deadline the tracker row disappeared
(`quests: []`, inventory empty) with chat `expired “Mira's Turnip Run”`; re-accept gave a fresh ≈10 s timer and later
`expiresAt`; farming/handing in before that deadline completed (`✓`, carrot ×1) and the done row carried no timer
fields. A sequential browser run (`homestead-errand`, repeatable: steps turnip ×1 then carrot + turnip, final tomato ×1
→ carrot ×2) showed active `step: 1, stepCount: 3` with tracker `Step 1/3 · turnip 0/1`; a carrot-first wrong-order
hand-in was refused (`quest_not_ready`) with no mutation; handing in a turnip advanced to `step: 2` with `items:
[carrot 1/1, turnip 0/1]`, inventory `{carrot:1}` and no reward; handing in carrot + turnip advanced to `step: 3`
(`tomato 0/1`, inventory empty); an empty final hand-in was refused; handing in a tomato completed (`✓`, inventory
`{carrot:2}`, energy 38, done row without step fields); re-accept reset to `Step 1/3` with the reward kept. A per-step
reward/line browser run (repeatable `homestead-errand`: step 1 turnip ×1 → carrot ×1 + "Lovely turnip! Have a carrot for
the road."; step 2 carrot + turnip → tomato ×2 + 5 energy + "Just what I needed. Energy for the road."; final tomato ×1 →
carrot ×2) showed an empty step-1 hand-in refused with no step reward; step 1 granting carrot ×1 with the step line as
the dialogue/HUD/chat response (`nodeId` still destination `handed`), inventory `{carrot:1}`, energy 47, tracker
`Step 2/3`; step 2 granting tomato ×2 and +5 energy (44 → 49) with its own line, inventory `{tomato:2}`, tracker
`Step 3/3 · tomato 1/1`; the final hand-in using the destination node text `Handed over. What's next?` and granting
carrot ×2 (inventory `{tomato:1, carrot:2}`, energy 49, done row without step fields); re-accept reset to `Step 1/3`
keeping inventory/energy.

A quest can declare a prerequisite `requires: { npcId, questId }` (both trimmed 1..32 chars) naming a quest on the same
or another NPC in the same world. Startup validates that the NPC exists, the quest exists on it, and the whole-world
dependency graph is acyclic (self/cycles fail with `world-host: npc "<id>" quests[i].requires ...`; forward/cross-NPC
references are allowed). Accepting a quest that has a prerequisite is locked until that prerequisite is `done` for the
player: a newly activating accept fails `quest_locked` ("Finish the earlier errand first.") with no mutation, node
advance, event or cooldown stamp; after the prerequisite is done the same choice succeeds. Already-active accepts and
done non-repeatable accepts stay idempotent (a repeatable quest re-accepts from done under the same gate); completion is
unaffected; locked quests are not listed in `self.quests` until accepted. The CLI defaults and `examples/local.json` now include **Bram** in both worlds (see above) so the demo
offers a playable quest-giver; a two-client browser run verified a cross-NPC chain (Mara's carrot-soup quest locked
until Bram's turnip errand was done, then accepted/completed for +3 energy) and a live-demo check verified Bram's tree
and tracker on `:4200`.

Worlds can also declare **rest spots** (`restSpots`: up to 8; each `{ id, name?, x, z, radius?, cooldownSeconds? }`;
defaults name `bench`, radius 2.2, cooldown 10 s; id trimmed/unique ≤64 chars, name 1..40, radius 0.5..8, cooldown
0..3600; malformed values fail startup with `world-host: restSpots ...`; empty array allowed). The resolved list is
always present in `/worlds.restSpots` and is host-local (not signed gameplay, not persisted, not portal data). `rest
{ spotId }` checks the id, authoritative distance from the stored player position to the spot centre against `radius`,
then the per-session/per-spot cooldown, then energy fullness (`invalid_rest`, `not_joined`, `unknown_rest_spot`,
`too_far`, `rest_cooldown`, `energy_full`). With Garden energy enabled it restores the pool to `max` and returns
`{ spotId, name, at, energy, energyMax, restored }`; without energy it is a flavor action returning `{ spotId, name,
at }`. Success broadcasts `world:event` `rest` (`{ from, name, spotId, spotName, at }`); cooldowns are ephemeral and
failures never extend them. The CLI defaults and `examples/local.json` place a `bench` rest spot at (3.2, 4) radius
2.2 with a 10 s cooldown in both worlds, matching the bench prop and its collision box. A two-client browser run
verified farming a turnip down to 2.28 energy, resting to 10/10 at the bench, broadcast chat and the cooldown refusal.

Garden worlds can also configure **seasons** (`garden.seasons`: `{ lengthSeconds?, cycle }`; 1..8 seasons, unique trimmed
`id`/`name` ≤32 chars, optional `crop` from the world's `crops`, `growthMultiplier` 0.25..4 default 1, `lengthSeconds`
1..86400 default 60; malformed values fail startup with `world-host: garden seasons for <worldId> ...`). The season is a
pure function of host wall time (`index = floor(now / lengthSeconds) mod cycle.length`), exposed as `/worlds.seasons`
(resolved config or null) and `world:interest.season` (`{ index, id, name, crop, growthMultiplier, progress,
remainingSeconds }`, present only when enabled and computed from one clock read per tick). A season's multiplier applies
only to its favored crop at planting: the host freezes the effective `growSeconds` (`base / multiplier`, 3 decimals)
onto the crop record (`CropRecord.growSeconds`; favored plantings also record the informational `season` id), and
stages/`readyAt`/harvest/`interact` use that frozen duration. Old crop records fall back to the configured base; with
seasons disabled records keep their original shape. Harvesting the current season's favored crop yields one extra item
in the existing `count` (direct or via `interact`, energy charged once); out-of-season, non-favored and fallow harvests
yield one. Seasons are host-local and derived: never in the save, manifest, exports or portals. The demo Garden's
calendar drives season names and dates (10 days per season), so its legacy season fields (`lengthSeconds 120`,
spring/turnip ×2, summer/tomato ×2, autumn/carrot ×2, winter fallow) are retained only for legacy helpers and other
time-based worlds. A two-client browser run verified the legacy season HUD (`Season Spring · turnip growth ×2 · +1
harvest · 34% · 20s left`), a 2003 ms turnip growth vs the 4 s base, `turnip × 2` + `turnip harvested (x2)` on both
clients, and no season HUD on an older host.

### Shared day calendar (opt-in farm loop)

`garden.calendar` turns the Garden from an arcade timer into a shared Harvest-Moon-style farm loop. Presence requires
`garden.seasons` (season ids/names) and `garden.cropTable`; omitting it keeps every legacy behavior and resolved shape
unchanged. The resolved calendar is:

```ts
{
  dayLengthSeconds: 360,          // 1..86400, default 360
  seasonDays: 10,                 // integer 1..30, default 10
  start: { season: "spring", day: 1, year: 1, weekday: 0 }, // optional; weekday 0 = Monday
  weather: { seed: "creaton-demo-weather", rainChance: 0.25 } // rainChance 0..1, default 0.2
}
```

The host stores one anchor and last-applied day index in `WorldSave.calendar`; the calendar is shared by every
player and persists across restarts. A day rolls on the host wall clock at
`anchor + n * dayLengthSeconds` (the first anchor is the host-clock boundary when the world initializes). `dayIndex`
counts shared days since that anchor; dates wrap through the configured season cycle and a year counts every
`seasonDays * cycle.length` days. Every day has deterministic weather from
`seed(weather.seed || clock.seed, dayIndex)`; only `clear` and `rain` exist, and rain satisfies that day's watering.
The shared clock also drives `world:interest.calendar` (season/day/weekday/year, hour, phase, day progress, remaining
seconds, today's weather and tomorrow's forecast) and `world:interest.environment` (calendar time-of-day and daily
weather, with configured weather entries supplying display names and neutral regen/growth multipliers). Calendar
worlds omit the legacy `season` payload. NPC utility scoring also uses this calendar environment.

`garden.cropTable` maps crop ids (the `garden.crops` order may be supplied explicitly and must then match exactly) to
`{ name?, seasons, days: [d1,d2,d3], regrow?, harvest?, seedItem?, harvestItem?, sellPrice? }`:

- `seasons` are 1..8 configured season ids in which the crop may be planted and grown; `days` are three integers
  1..30 giving watered nights in stages 0→1, 1→2 and 2→3; `regrow` is the watered nights from harvest back to ready
  (1..30, no more than the total `days`; omit for single-harvest); `harvest` defaults to 1 (1..99); `seedItem` defaults to `<id>-seed`; `harvestItem`
  defaults to the crop id (must be unique); `sellPrice` defaults to 1 (1..1e9).
- Planting consumes one `seedItem` and a `till` is required first. Season and seed checks happen before stamina or
  claim-touch; an out-of-season crop returns `wrong_season`, a missing seed returns `no_seed`, and an untilled plot
  returns `plot_not_tilled`. `interact` advances claim → till → plant → water → harvest.
- Crops store `daysGrown` and `harvests`. Each shared-day rollover adds one day to a crop only if it was watered that
  day (manual water or rain) and its season is still valid; soil dries overnight, rain on the new day waters again,
  and at the season boundary (including winter) an out-of-season crop is cleared while tilled soil remains. Stage
  boundaries are cumulative `days`; harvest requires stage 3. A regrow crop stays on the plot with `daysGrown`
  reduced so exactly `regrow` more watered nights are needed, and keeps its `harvests` count; other crops are removed.
  `harvest` yields `harvestItem × (harvest + tool harvestBonus)`.
- Stamina stays the existing `garden.energy` pool, but in calendar mode `regenPerSecond` is ignored: every shared-day
  rollover restores every player to `max`, and benches/rest spots keep their normal full-rest behavior and cooldown
  (the demo Garden uses a 600 s bench cooldown vs the Plaza's 10 s, so a bench is not an unlimited refill).
  `plantCost` is charged for both tilling and planting, `waterCost` for watering and `harvestCost` for harvesting.
- `garden.shipping` adds `{ cutoffHour?: number }` (0..24, default 17) and requires `calendar`, `cropTable` and world
  `coins`. `ship { item, count? }` (count 1..999) removes harvested produce from the player's pocket and records
  `StoredPlayer.shipment` while the host hour is before `cutoffHour`; after the cutoff it returns `shipping_closed`.
  At the next shared-day rollover the bin pays `sellPrice × count` coins (clamped to the coin cap), clears the
  shipment and emits `garden:shipment-paid`. Unknown/shipped items are refused with `not_shippable`/`not_enough_items`.
- `garden.cooking` adds `{ recipes: { <id>: { name?, ingredients: { <item>: count }, resultItem?, energy?,
  sellPrice? } } }` (1..8 recipes, 1..4 ingredient stacks with counts 1..99). `energy` (1..10000) requires Garden
  energy; `sellPrice` (1..1e9) requires Garden shipping; every recipe needs at least one so it can be eaten or sold.
  Results default to the recipe id and must be unique and distinct from every crop id, seed and harvest item; an
  ingredient may not be the recipe's own result. `cook { recipeId }` checks all ingredients first, then
  consumes exactly those stacks, adds one dish, emits `garden:cooked` (`{ from, name, recipeId, recipeName, item,
  count }`) and returns `{ recipeId, item, count }`; a short stack returns `missing_ingredients` with nothing
  consumed. `eat { item }` consumes an owned dish and restores its `energy` up to the Garden maximum, emits
  `garden:ate` (`{ from, name, recipeId, recipeName, item, energy, energyMax, restored }`) and returns
  `{ item, energy, energyMax, restored }`; refusals are `invalid_meal`, `unknown_meal`, `meal_not_owned`,
  `energy_not_configured`, `meal_no_energy` and `energy_full`, all before mutation. Dishes live in the existing
  inventory and `ship` accepts a recipe result at its `sellPrice`; prepared dishes survive restarts but no new save
  field, manifest or portal data is added.
- The rollover emits one `garden:new-day` event with the new date and weather forecast, and the host's interest plot
  views add `tilled`, `daysGrown`, `daysToReady`, `harvests` (legacy views keep their exact shape). `till` is an
  idempotent free no-op once tilled; `already_watered` prevents double-watering the same day. Releasing/reclaiming a
  claim clears its tilled flag and crop; `tilled`, `calendar`, `shipment`, `daysGrown` and `harvests` are validated as
  optional host-local save fields and never enter soft exports, portals, manifests or `/worlds` (except the static
  resolved config).
- `/worlds` additionally advertises `calendar`, `cropTable`, `crops`, `shipping` and `cooking` only when configured; the client
  uses `/worlds.cropTable` for seed names and sale prices, shows the `world-lab-calendar` date/clock/weather chip,
  dynamic seed options/inventory counts, tilled plot rows, the shipping card with pending value and cutoff status,
  and a Cookbook menu tab with recipe readiness plus Eat buttons for prepared dishes.
  Legacy worlds still show the `world-lab-season` chip and use `turnip`/`carrot`/`tomato` directly.

Calendar mode currently has one deterministic clear/rain weather axis, no storms/crop damage, no greenhouse, no
animals, no festivals/hearts, no offline stock or price simulation, and one shared calendar per world (no
per-player sleep-to-skip). Pests are rejected together with `calendar` rather than silently ignored; combining
`calendar` and `pests` fails startup. The demo Garden uses 6-minute days, 10-day seasons, crops turnip [1,1,1] spring,
carrot [1,1,2] spring/autumn and tomato [1,2,2] summer with regrow 2; seeds cost 4/6/10 coins, shipping cuts off at
17:00, and the starting coin balance is 30. The demo Garden adds Turnip Stew (2 turnip + 1 carrot, +30 stamina,
sells for 32), Carrot Soup (2 carrots, +22 stamina, sells for 28) and Tomato Salad (2 tomatoes + 1 turnip, +40
stamina, sells for 56). The browser run recorded in this change exercised the seed shop, tilling,
three watered nights with daily stamina, harvest, shipping, next-day payout (30 → 26 → 34 coins) and the calendar HUD.

Worlds can also configure an **environment** (`environment: { dayLengthSeconds?, weather? }`; `dayLengthSeconds` 1..86400
default 600; weather `lengthSeconds` 1..86400 default 60 and `cycle` of 1..8 entries with trimmed unique `id`/`name` ≤32
chars, `energyRegenMultiplier` 0..4 default 1, `cropGrowthMultiplier` 0.25..4 default 1 and `watersCrops` boolean default
false; malformed values fail startup with `world-host: environment for <worldId> ...`). Pure helpers in `src/environment.ts` derive
`timeOfDayAt(dayLengthSeconds, now)` = `{ hour, phase, darkness }` (phases night <5.5 or ≥20 h, dawn 5.5..7.5, day
7.5..18, dusk 18..20; darkness 0.45/0.2/0/0.2) and `weatherAt(weather, now)` = `{ index, id, name,
energyRegenMultiplier, cropGrowthMultiplier, watersCrops, progress, remainingSeconds, next: { index, id, name } }` from host wall time
(`next` wraps from the last entry to the first). `/worlds.environment` exposes the resolved config or null;
`world:interest.environment` adds `{ timeOfDay, weather? }` only when configured (weather only with a cycle), computed
from the same per-tick clock read for all observers. When the world has weather and Garden energy, `tickGardenEnergy`
multiplies regen by the current weather's `energyRegenMultiplier` for every stored player (existing cap/rounding;
`/worlds.energy.regenPerSecond` stays the base). At planting, a crop's frozen `growSeconds` is
`base / favored-season multiplier (if any) / weather cropGrowthMultiplier`, rounded to 3 decimals; it stays frozen when
weather changes, stacks with seasons, and is written whenever seasons or weather are configured (old 3-key records are
kept only when neither is configured). While the active weather has `watersCrops: true` the Garden tick (order:
reclaim → weather watering → energy regen) sets `watered = true` on every still-dry crop for free — no water energy
charge, claim-touch/`lastActiveAt` extension or `garden:watered` event — across all plots/owners including offline
players; already-watered crops are untouched, dry crops stay dry under flag-false weather, and a rain-watered crop stays
watered. Environment is derived, never persisted/signed/exported. Both demo worlds use a 360 s day/night cycle and a
45 s clear/rain/heat cycle (regen ×1/×1.5/×0.75, growth ×1/×1.25/×0.8, rain `watersCrops: true`); the Garden's daily
calendar supersedes that sub-day weather for gameplay and shows one daily clear/rain roll with neutral multipliers,
while the Plaza and legacy worlds keep the sub-day cycle. Browser runs observed all
four phases/three weather states with matching overlay alpha (0/0.2/0.45), rain overlay only during rain, measured regen
0.507/s clear, 0.739/s rain, 0.381/s heat, frozen planting durations 3.000 s clear / 2.400 s rain / 3.750 s heat with
the forecast/growth HUD, and a turnip planted in clear and left unwatered being auto-watered by rain (energy unchanged
at 7, HUD `Rain · waters crops · next Heat in 3s`, harvest 7→6); a no-env host showed no keys/HUD/overlays. The
reference client also renders this environment as presentation-only 3D lighting (sun/sky/ambient values and warm lantern
point lights driven purely by the host environment; no wire or host behavior change).

Garden worlds can also configure **crop pests** (`garden.pests`: `{ afterSeconds?: integer 1..86400 (default 10), weather?:
[1..8 configured weather ids] }`, malformed failing `world-host: garden pests for <worldId> ...`; `weather` requires a
world weather cycle; unknown fields dropped). On each tick, each crop with neither `pest` nor `readyAt` gets at most one
pest once `now - plantedAt >= afterSeconds` and the current weather matches the filter (if set): the host stores
`CropRecord.readyAt` (persisted, kept after clearing so cleared crops never respawn), sets `CropRecord.pest = now` and
emits `garden:pests` `{ plotId, crop, at }`. Both fields are optional crop-record numbers validated on load (old crops
load); pest-free crop records/math are unchanged. While `pest` is set, growth/readiness calculations freeze at the pest
timestamp (interest `stage` frozen; stored `readyAt` unchanged) and direct `harvest` is refused with code `pests_present`
("Clear the pests first.") before energy/mutation/events. `interact` on a pest crop clears only — free, requires harvest
permission (owner/co-owner/trusted) — by adding `now - pest` to `readyAt` and deleting `pest`, emitting
`garden:pests-cleared` `{ plotId, crop, from }` and returning `{ plotId, crop, pestsCleared: true }`; the next interact
resumes water/growing/harvest. Dry and ready crops can be infested; clearing a ready crop keeps it ready. Interest plot
views add `crop.pest: true` only while a pest is active (pest-free views identical). `/worlds`, manifests and exports gain
nothing; demo worlds have no `pests`. A browser run (grow 8 s, `afterSeconds: 2`, energy 20, costs 1/1/1, regen 0) saw
pests at ~2.1 s (stage 1, `readyAt` unchanged, row `turnip stage 1 · pests`, hint `E — Clear pests`); after 2.5 s the
stage was still 1; E cleared them for free (energy 18, `readyAt` shifted +2.74 s), growth resumed to stage 3, harvest
charged 1 energy and gave turnip ×1, and chat logged appearance/clear/harvest.

Worlds can also configure **tools** (`tools`: 1..8 entries `{ id, name, effect, value, uses?, upgradeFrom?, upgradeCost? }`; unique trimmed `id` ≤32 chars,
`name` ≤40 chars; `effect` one of `plantEnergyDiscount`, `waterEnergyDiscount`, `harvestEnergyDiscount`,
`harvestBonus`; discount `value` finite >0..10000; harvestBonus integer 1..10; optional `uses` integer 1..10000 (omitted =
unlimited); malformed values fail startup with `world-host: tools for <worldId> ...`, invalid uses as
`world-host: tools for <worldId>[i].uses must be an integer between 1 and 10000`). Optional upgrade links must set both
`upgradeFrom` (another configured tool id) and `upgradeCost` (integer 1..1000000000), require world `coins`, allow at
most one upgrade per source and cannot cycle; failures use `world-host: tools for <worldId> ...`. Optional world-level
`toolMode` is `"stack"` (default) or `"equip"` (exact
strings only; invalid fails `world-host: tools for <worldId> toolMode must be "stack" or "equip"`, and setting it
without tools fails `... toolMode requires configured tools`). Tools are world-level (both plaza and garden can declare
them) but only affect Garden actions. Ownership is granted by quest rewards: `reward.tools` (1..8 unique ids
naming configured tools; a tool can be the only reward; lint errors under `world-host: npc "<id>" quests[i].reward.tools
...`), barter `receive.tools`, or a tool upgrade, and they are added to `StoredPlayer.tools` on success (deduped, capped at 32, validated
on load, persisted and host-local; never exported/imported/portalled). In `stack` mode owned tools still present in
config apply host-side to direct and `interact` actions cumulatively: matching energy discounts sum and reduce the
charged cost (clamped at 0, `not_enough_energy` uses the reduced cost), and `harvestBonus` sums into `inventory + 1 +
seasonBonus + toolBonus`, with or without energy; result/event shapes are unchanged. In `equip` mode only one active
tool applies: `StoredPlayer.equippedTool` when it names an owned configured tool, otherwise the first owned configured
tool in world config order, else none — only that tool's discount or `harvestBonus` value is used (never a sum), with
the same clamp/energy-disabled/season rules. The host-local `equipTool { toolId }` command validates shape
(`invalid_tool`), session (`not_joined`), configured tools (`tools_not_configured`), mode (`tool_mode_stacked`),
configured id (`unknown_tool`) and ownership (`tool_not_owned`) in order, ignores extra fields, has no
range/cooldown/mute gate, emits no event, and on success sets only `StoredPlayer.equippedTool` (trimmed 1..32 chars when
present, validated on load, persisted host-locally, excluded from exports/imports/portals), returning `{ toolId, name,
at }`; equipping is idempotent. Quest/trade tool grants auto-equip the first owned configured tool only when no valid
active tool is recorded, and loading sanitizes invalid/absent selections; stack worlds never write it.
**Tool durability:** a tool with `uses` has charge-limited uses. Remaining charges live per player in the host-local
`StoredPlayer.toolUses` map (`toolId → integer 0..10000`; optional, validated on load, persisted, never carried or
cleared by soft exports/imports or portals; an absent entry means full `uses`; unlimited tools ignore stale entries).
Only active tools (stack: owned configured; equip: resolved active) with remaining > 0 contribute. Successful
plant/water/harvest with energy enabled consume 1 charge from each contributing matching discount tool (even when the
energy cost clamps at 0; energy-disabled worlds consume no discount charges); a successful harvest consumes 1 from each
contributing `harvestBonus` tool with or without energy. Refused actions consume nothing, and `interact` consumes exactly
once. Exhausted tools stay owned but give no effect (an exhausted equipped tool in equip mode gives no other tool's
effect). Quest/trade tool grants initialize charge-limited tools to full; a repeatable quest re-grant refills an owned
tool (trade ownership refusal unchanged). Raising `uses` keeps lower saved remaining, lowering clamps it, removing
`uses` restores unlimited.
**Tool upgrades:** a tool with `upgradeFrom` and `upgradeCost` is a higher tier of its source tool. The host-local
`upgradeTool { toolId }` command names the target tool and validates, in order: payload (`invalid_tool_upgrade`),
session (`not_joined`), configured target (`unknown_tool`), upgradability (`tool_not_upgradable`), target not already
owned (`tool_already_owned`), source owned (`tool_upgrade_needs_source`), and affordable cost (`tool_not_enough_coins`).
It ignores extra fields, has no range/cooldown/mute gate, and is all-or-nothing. On success it deducts the coin cost,
removes the source tool and its charge entry, grants the target at full configured charges, switches an equip-mode
player whose active tool was the source to the target, emits `tool:upgraded` (`{ from, name, toolId, toolName,
fromToolId, fromToolName, cost, at }`; generic `player:action` also fires) and returns `{ toolId, toolName,
fromToolId, cost }`. Refused upgrades mutate nothing and emit no events. `world:interest.self.toolUpgrades` lists
`{ fromToolId, toToolId, name, cost }` in tool config order, present only in worlds that configure upgrades, so
ordinary tool worlds keep their prior self shape.
`/worlds.tools` exposes the resolved config (including `uses` for configured tools and `upgradeFrom`/`upgradeCost` when
present) or null and `/worlds.toolMode` reports the mode when tools exist;
`world:interest.self.tools` is present only when tools are configured (empty `[]` until unlocked) and lists owned
tools in config order as `{ id, name, effect, value }`, plus `uses`/`usesLeft` only for charge-limited tools;
`world:interest.self.equippedTool` is present whenever tools are configured (active id in equip mode, `null` in stack
mode or when none is owned). `/lab/world` shows `Tools: <names>` text in stack mode and clickable
`world-lab-tool-<id>` buttons with `aria-pressed` when `equippedTool` is non-null, labelling charge-limited tools as
e.g. `Hoe (2/2)` (and `Hoe (0/2)` when exhausted). The `/lab/world` Pocket adds a `world-lab-tool-upgrades` row with
`world-lab-tool-upgrade-<sourceId>` buttons (for example `Upgrade Hoe to Copper Hoe for 60 coins`) only for owned
source tools, and logs `tool:upgraded` as `upgraded Hoe to Copper Hoe for 60 coins`. Demo worlds define the base
hoe/watering-can/sickle without `uses` (unlimited) and stay in `stack` mode; the Garden additionally defines
`copper-hoe` (plantEnergyDiscount 2, from hoe, 60 coins), `copper-watering-can` (waterEnergyDiscount 2, from
watering-can, 80 coins) and `copper-sickle` (harvestBonus 2, from sickle, 100 coins), while the Plaza keeps only the
base tools because it has no Garden. Bram's errand rewards 2 carrots + the Hoe. A browser run verified no tools/HUD at join,
first-loop costs 3/2/1, the hand-in granting `Hoe` (`Tools: Hoe`), and the next planting costing 2 while water/harvest
stayed 2/1; a no-tools host had null `/worlds.tools`, empty `tools` and no HUD. An equip-mode browser run (one-turnip
trade granting all three tools) saw buttons and `equippedTool: "hoe"` after the trade, then loops with Hoe **2/2/1**
(yield 1), Watering Can **3/1/1** (yield 1) and Sickle **3/2/1** (yield **2**); after a real restart the Sickle stayed
active with tools, energy 8 and 4 turnips persisted. A tool-durability browser run (Hoe 2 uses, Watering Can 2, Sickle
1; one-turnip trade grants all three) saw HUD `Tools: Hoe (2/2) · Watering Can (2/2) · Sickle (1/1)`, then loop 1
**2/1/1** yielding 2 with charges `(1/2)(1/2)(0/1)`, loop 2 **2/1/1** yielding 1 with all charges 0, loop 3 **3/2/1**
yielding 1; the save held `toolUses = {hoe:0, watering-can:0, sickle:0}`, and after a real restart the HUD stayed at
zeros with energy 40 and turnip ×4 persisted.
An isolated upgrade-configured Garden (200 starting coins and a test trade granting the Hoe) was exercised in Chromium
at 1400×1050 and 390×844: owning the Hoe revealed `Upgrade Hoe to Copper Hoe for 60 coins`; clicking it changed coins
from 199 to 139, replaced `Tools: Hoe` with `Tools: Copper Hoe`, removed the upgrade button, logged the upgrade event,
and produced no page scroll on either viewport.

Talkable NPCs can also define **barter trades** (`trades`: 1..8 per NPC; `{ id, label, give: { items }, receive: { items?,
tools? }, stock? }`; unique trimmed id ≤32/label ≤60 chars; give items 1..4 entries and receive items 1..4 entries with
trimmed keys ≤32 chars and integer counts 1..1000; receive tools 1..4 unique ids naming configured world tools; at least
one receive kind; optional per-player `stock` integer 1..1000, omitted = unlimited; NPC needs `dialogue`,
`dialogueRules` or `dialogueTree`; malformed values fail `world-host: npc "<id>" trades ...`, with stock errors
`.stock must be an integer between 1 and 1000`). `world:interest.npcs` adds `trades` only for NPCs with trades, in
config order: `{ id, label }` plus `remaining: max(0, stock - count)` only for stocked trades, computed per observer.
New host command `trade { npcId, tradeId }` checks ids/session/NPC/trade/authoritative 2.5 m range/already owned receive
tool/stock/affordable give inventory (`invalid_trade`, `not_joined`, `unknown_npc`, `unknown_trade`, `too_far`,
`trade_already_owned`, `trade_out_of_stock`, `trade_cannot_afford`) and mutates nothing on failure; there is no mute
gate or extra cooldown. Success consumes give items (zero keys deleted), adds receive items, grants receive tools into
`StoredPlayer.tools`, increments the player's count by 1 for stocked trades only, returns `{ npcId, tradeId, label, at }`,
broadcasts `world:event` `trade` (`{from,name,npcId,tradeId,label,at}`) plus generic `player:action` `trade`, and leaves
dialogue cursors/nodes/cooldown, energy, claims and quests untouched. Completed counts live in the per-player host-local
`StoredPlayer.tradeCounts` (`npcId → tradeId → integer 0..1000`; optional old saves load; validated on load; persisted;
never exported/imported/portalled; stale ids ignored; removing `stock` makes a trade unlimited again, lowering it can
sell out immediately, raising it adds remaining). Items, tools and counts persist; results/events and manifest fields
are unchanged. Unlimited item trades repeat while affordable; stocked trades succeed at most `stock` times per player;
tool trades are refused once owned. Demo Pip trades Watering Can (2 carrots, stock 1), Sickle (2 turnips, stock 1) and
Carrot (1 turnip, stock 2) in both worlds; Bram's errand gives 2 carrots + Hoe, so the demo loop is farm → hand in or
exchange turnips for carrots → buy the Watering Can → farm faster → buy the Sickle. A browser run verified the three-loop
sequence (base costs 3/2/1; Bram reward; Watering Can purchase + already-owned refusal; discounted 2/1/1 loop; Sickle
purchase; final 2/1/1 loop yielding 2 turnips) and a live-demo check found both trades on Pip at (11.5,1.5); that run
predates stock limits. A two-client stock run (Carrot stock 2, unlimited Tomato; grow 2 s, energy start 50, costs 1/1/1)
showed Alice's carrot chip `2 left` → `1 left` → `Sold out` (disabled) while Bob kept `2 left`, the unlimited trade had no
chip/remaining, saved counts were `{pip: {"carrot-for-turnip": 2}}` only, and after a real host restart Alice remained
sold out (carrot 2, tomato 1, energy 41) while Bob still had `2 left`; the live demo showed Pip's three trades at
`1 left`/`1 left`/`2 left`.

Worlds can also enable an optional host-local **currency**: `coins: { starting?: integer 0..1000000000 }` (default 0;
non-object or invalid fails `world-host: world "<worldId>" coins must be an object` / `... coins.starting must be an
integer between 0 and 1000000000`). Omitted means coin-free (both demo worlds enable `starting: 30` for the seed shop
and shipping; omit the field for a coin-free world). Player balances live
in optional `StoredPlayer.coins` (integer 0..1e9; validated on load; old saves load; absent = configured starting;
additions clamp at 1e9 and balances never go negative; host-local and never carried or cleared by
soft exports/imports/portals; stale values ignored in coin-free worlds). Quest `reward.coins` and trade
`give.coins`/`receive.coins` are integers 1..1e9 and allowed only when the world configures coins (`world-host: npc
"<id>" quests[i].reward.coins ...` / `trades[i].give.coins ...` / `.receive.coins ...` fail otherwise); a coins-only
reward is valid, give needs items and/or coins, receive needs items/tools/coins. Quest completion grants coins atomically
with items/energy/tools (repeatable cycles included) and the interest reward object gains `coins` only when configured.
`trade` checks gain coin affordability after item affordability: `trade_not_enough_coins` ("You don't have enough
coins."); success subtracts `give.coins`, adds `receive.coins`, and existing result/event shapes stay unchanged. When
coins are configured, `world:interest.self.coins` exposes the effective balance; the client shows `Coins N`
(`world-lab-coins`) and appends `N coins` to quest reward text. `/worlds`, manifests, exports and portals carry no
coins. A browser run (`coins.starting: 2`; Pip sells `Carrot (3 coins)` stock 2 and buys `Sell turnip (2 coins)`) saw
HUD `Coins 2`; buying with 2 coins was refused with "You don't have enough coins." (stock/inventory unchanged); selling
gave `Coins 4`; buying gave `Coins 1`/stock `1 left`; a second purchase was refused; a second sale+purchase reached
`Coins 0`, carrot ×2 and `Sold out`/disabled; saved `coins: 0` and `tradeCounts.pip["buy-carrot"] = 2`; after a real
restart `Coins 0`, carrot ×2 and sold-out persisted. That run used a coin-free config; the current demo starts both
worlds at 30 coins so seeds can be bought before the first harvest.

Worlds can opt into host-local **villager friendship** with `friendship: { enabled?, talkGain?, tradeGain?, questGain?,
max?, hearts? }`. The block itself opts in (`enabled` defaults true); `enabled: false` resolves to no configuration,
exactly like omitting it. Gains are integers 0..1000 (defaults 2/2/10 for talk/trade/quest), `max` is an integer
1..1,000,000 (default 100) and `hearts` an integer 1..100 (default 5); malformed values fail
`world-host: world "<worldId>" friendship ...`, and bounds are checked even when the block is disabled. Only
host-accepted actions earn points: the first successful `talk` with an NPC each host day (bare, continuation and
choice replies share one grant; the talk cooldown still refuses rapid repeats), each successful `trade` (no daily cap;
stock/ownership/affordability still gate it) and each real dialogue-tree quest completion (accepts, intermediate
hand-ins and refused hand-ins pay nothing; repeatable quests pay again on each real completion). A full row never
blocks talking, trading or quest completion, and client-supplied point fields are ignored. The talk-day key is the
persisted shared calendar's absolute day (`garden:<dayIndex>`) in calendar Gardens and the UTC day of host time
(`utc:<unixDay>`) elsewhere. Points live in optional `StoredPlayer.friendship` (`npcId → integer 0..max`) and the last
awarding talk day in optional `StoredPlayer.friendshipTalkDays` (`npcId → bounded trimmed string`); both are validated
on load, persist across reconnect/restart, never enter soft state, exports/imports, portals, manifests, `/worlds` or
the world-save top level, and are pruned on open for NPCs the config no longer names (saved points above the current
maximum clamp; disabling the feature clears them). Old saves without either field load at zero. When friendship is
enabled, `world:interest.self.friendship` is an array in NPC config order covering **every** configured NPC, including
zero-point rows (and `[]` when no NPC is configured): `{ npcId, name, points, max, hearts, maxHearts }`, where
`hearts = floor(points * maxHearts / max)` (so max 100 / hearts 5 shows 5 hearts at 20 points each). Worlds without
the feature keep their exact prior self payload, config and save shape. Both demo worlds enable
`{ enabled: true, talkGain: 2, tradeGain: 2, questGain: 10, max: 100, hearts: 5 }` identically in `src/demo.ts` and
`examples/local.json`.

An optional world-level `npcSeparation` (`{ radius?, strength? }`; radius finite 0.5..5 default 1.5, strength finite 0..1
default 0.5; unknown fields dropped; resolved only when configured) nudges overlapping NPCs apart after every NPC tick,
before need/edit sync and interest snapshots. Malformed values fail startup with `world-host: world "<worldId>"
npcSeparation must be an object`, `...npcSeparation.radius must be a finite number between 0.5 and 5` or
`...npcSeparation.strength must be a finite number between 0 and 1`. Unordered NPC pairs in config order closer than
`radius` are separated: moving (`!stopped && !done && speed > 0`) pairs each move half of `(radius - dist) * strength`
along the pair normal, a mover against a stationary NPC takes the full push, two stationary NPCs stay, and exact overlaps
use a deterministic pair-index direction. Pushed points are accepted only inside the walkable navigation grid (collision
padding included), else an X-only then Z-only slide from the old position is tried, else the NPC stays. Only
`follower.state.x/z` change: routes/targets, schedule/utility state, timers, needs, yaw/speed/done and players are
untouched (no repathing, teleport, hiding or player avoidance). It is host-local config: `/worlds`, the manifest, saves,
exports and interest shapes add nothing (interest carries the nudged authoritative x/z). Demo worlds configure none. A
browser run with two identical-route walkers kept 1.798–1.859 m apart (avg 1.819, 107 samples) with `npcSeparation:
{ radius: 1.8, strength: 1 }`, while the same world without it reported distance 0 for all 107 samples; `/worlds` exposed
no separation config.

An optional world-level `npcPlayerAvoidance` (`{ radius? }`; radius finite 0.5..5 default 1.2; unknown fields dropped;
resolved only when configured) lets walking NPCs avoid connected players: malformed values fail startup with
`world-host: world "<worldId>" npcPlayerAvoidance must be an object` or `...npcPlayerAvoidance.radius must be a finite
number between 0.5 and 5`. Only connected sessions with a stored player count (offline/stored-only players and
record-less sessions do not); before moving toward the current target waypoint the host checks each such player's
distance to the closed segment current position → target (projection clamped, zero-length uses the current position); a
player at or within `radius` blocks the leg. When blocked the host builds a temporary same-bounds/same-padding nav grid
with the static obstacles plus one box per connected player of half-size `radius`, and A*-plans a detour from the current
position to the same target; the detour is used only when it keeps at least `radius` clearance from every player. If no
detour exists (target/current cell blocked or no route around all players) the NPC waits: no movement that tick,
`speed: 0`, path/target/yaw kept. Once clear, the host rebuilds the normal leg from the current position to the same
target on the static grid (keeping an active detour if the straight leg would bend back inside `radius`, retrying later)
and resumes; a detour ends at the exact target waypoint so normal target/loop transitions are unchanged. `playerAvoiding`
is ephemeral and reset by schedule/utility resets; timers/needs keep advancing while waiting and `npcSeparation` still
runs after the tick. Only follower path/state and the internal flag change: waypoints, target index, saves, events and
interest shapes are untouched (interest carries the authoritative x/z and speed 0 while held); players are not moved or
blocked, and clients cannot steer NPCs beyond their own authoritative position. Demo worlds configure none. A browser run
(Garden walker `(-5,8) → (-5,-4)` at 1.0 u/s, player at `(-4.5,0)` on the snapped path) passed 0.204 m from the player
with no sideways deviation without avoidance; with `npcPlayerAvoidance: { radius: 1.2 }` the walker deviated up to 2.0 m,
kept 1.205 m minimum distance while passing and reached/stopped at the end waypoint (165 samples; `/worlds` exposed
nothing).

NPCs can replace their fixed route/schedule with **needs-driven utility AI** (deterministic unless optional
`utilityRandomness` adds seeded jitter) (`needs` 1..4 + `activities`
1..8, configured together and never with `schedule`; `needs`: unique id ≤32 chars, start 0..10000 default 0, max >0..10000
default 100 with start ≤ max, growthPerSecond 0..1000 default 1, weight 0..1000 default 1; `activities`: unique id ≤32,
activity label 1..64, route 1..128 in-bounds points, utility −1000..1000 default 0, optional satisfies naming one of the
NPC's needs, relief 0..10000 default 0, durationSeconds 1..86400 default 10; malformed values fail
`world-host: npc "<id>" needs ...` / `... activities ...`). Activities may also set optional `playerUtility`
`{ radius, near?, alone? }` (radius finite 0.5..32; `near`/`alone` finite −1000..1000 and at least one supplied; unknown
fields dropped); malformed values fail `world-host: npc "<id>" activities[i].playerUtility must be an object` / `.radius
must be a finite number between 0.5 and 32` / `.near must be a finite number between -1000 and 1000` / `.alone must be ...` /
`must define near or alone`. Optional `utilityRandomness` on the NPC (`{ jitter?, seed? }`; jitter finite 0..1000 default
0, seed integer 0..2147483647 default 0; unknown fields dropped; requires needs+activities) adds seeded random utility
weighting; malformed values fail `world-host: npc "<id>" utilityRandomness must be an object` / `.jitter must be a finite
number between 0 and 1000` / `.seed must be an integer between 0 and 2147483647` / `requires needs and activities on the
same NPC`, and resolved config carries it only when configured. All activity routes are path-found at creation (unreachable
fails `world-host: npc "<id>" activity "<activityId>" route is unreachable`). Needs start from saved
`WorldSave.npcNeeds[npcId][needId]` values when present (finite, clamped to `0..max`), otherwise from `start`; the NPC
picks the activity maximizing `utility + satisfiedNeed × needWeight + weatherUtility[currentWeather] + timeOfDayUtility[currentPhase] +
presenceBonus` (config-order ties). Without `utilityRandomness` or with jitter 0 this is deterministic and consumes no
draws; with `jitter > 0` each decision adds `(utilityRandomUnit(seed, draws + index) * 2 - 1) * jitter` to every activity
score after those terms (config order, one draw per activity; draw counter advances by `activities.length` after scoring;
`utilityRandomUnit` is a pure 32-bit MurmurHash3-style mix in `[0, 1)`) and picks the highest resulting score (ties keep
config order). The NPC enters its route start and reports its label. The presence bonus is
`playerUtility.near` when any connected session with a player record has authoritative x/z within `playerUtility.radius`
(inclusive horizontal distance) of **that activity's snapped route start**, otherwise `playerUtility.alone`; activities
without `playerUtility` resolve to `null` and add 0. Presence is derived host-side at the choice instant from connected
players' authoritative positions (no client-supplied coordinates, no per-player identity weighting); presence itself is
not stored or exposed in interest (only the resulting activity and need values are). `weatherUtility` (optional map of configured
weather ids → finite −1000..1000 bonuses) and `timeOfDayUtility` (optional map of `night`/`dawn`/`day`/`dusk` → finite
−1000..1000 bonuses) require the matching environment config; non-object maps, non-finite/out-of-range values, duplicate
keys after trimming, unknown weather ids/phases and missing weather/environment config fail startup under
`world-host: npc "<id>" activities[i].weatherUtility ...` / `... .timeOfDayUtility ...`. Missing entries and worlds
without environment contribute 0. Scoring runs only at creation and activity boundaries using the clock at that instant,
so weather/phase changes and players joining, leaving or moving do not interrupt or re-time a running activity; they
apply at the next choice. Both environment maps are always present (possibly `{}`) on resolved utility activities and
`playerUtility` is `null` when omitted; those three are host config and not saved/exported. Each tick grows needs
(clamped at max), advances the follower (loop applies; one-point routes stand still) and decrements the timer; on ≤0 it
applies relief to the satisfied need (clamped 0..max), re-scores, resets to the next activity's route start (no movement
that tick, leftover time dropped, at most one switch per tick), sets the label and resets the timer. Need **values** are
mirrored to `WorldSave.npcNeeds` (npcId → needId → raw value) after creation and every tick, saved by the existing
throttled snapshot, and validated on load as a plain map of non-empty ids to finite numbers 0..10000; the field is
optional (old saves load, non-utility worlds omit it), clamped to each need's current max on restore, and unknown ids are
ignored (new ids use `start`). On restart the initial activity is re-scored from restored needs at the current clock and
the NPC re-enters that activity's route start with a full duration; active activity id, remaining timer and pose are
ephemeral. `npcNeeds` is host-local and not in soft exports/imports, portal tickets, `/worlds` or the signed manifest.
Random-utility NPCs also mirror consumed draws into optional `WorldSave.npcUtilityDraws` (`npcId → integer 0..1e9`,
validated on load, old saves load, absent unless at least one `jitter > 0` NPC has consumed draws; when present it holds
one entry per `jitter > 0` utility NPC; dropped when randomness or the NPC is removed); restart restores the counters and
continues the seeded sequence (changing seed continues at the existing index; jitter 0 consumes none). Seed, jitter and
draw counters are host-only and never sent to clients; interest adds only the chosen `activity` label and `needs`.
Every observer's interest NPC view for a utility NPC also carries `needs: [{ id, value, max }]` in config order with
current raw values (route/schedule NPCs omit it) — read-only HUD display data that clients cannot set and that scoring
does not read back. Poses/activity in interest are unchanged and shared by observers. The demo Tilly cycles resting 8 s → strolling 12 s → tending 10 s →
resting in clear daytime, with rain/heat/night modifiers biasing her to rest and player-presence preferences (tend
radius 4/near +6, rest radius 5/near −12; with players at spawn `(0,0)` the stations are 4.74 m and 6.96 m away, so the
base cycle is unchanged). A browser run of a 4× faster Tilly
recorded resting → strolling → tending → resting → strolling → tending over 12.5 s (rest/tend speed 0, strolling
1.4 u/s with changing positions); the live demo showed Tilly strolling. An environment-aware browser run (20 s day, 6 s
clear/rain, `tend` 0/rain −150/night −150 vs `rest` 0/rain +10/night +10, 1.5 s activities) collected 272 samples/105
steady with 40 tending in clear daytime, 27 resting in rain, 34 resting in clear night, 4 in night+rain and no wrong
steady choice; transitions tended → resting in rain → tending (next clear day) → resting in rain, confirming modifiers
only apply at boundaries. A player-presence browser run (one NPC with `rest` utility 1/radius 5/near −20 vs `tend`
utility 0/radius 4/near +10, work 100 static, 1.5 s activities) collected 98 samples: resting at `(2.5, 6.5)` with the
player at spawn, tending at `(-4.5, 1.5)` after the player walked to `(0, 3.4)` (3.92 m from the rest start, 4.92 m from
the tend start), and resting again after the player walked to `(0, −3.4)`; transitions were resting → tending → resting
with matching HUD rows. A needs HUD + real host-restart browser run (Guide + Tilly; work start 10, +2/s, one 60 s
`tending` activity at `(-4.5, 1.5)`) saw the HUD `work 12/100` → `work 22/100` over 5 s (snapshot 11.63 → 21.59), saved
`npcNeeds.tilly.work = 25.25` (no Guide entry), and after SIGTERM restart + auto-reconnect needs resuming at 26.06 → 29.31
(`work 26/100` → `work 29/100`) with Tilly re-tending at `(-4.5, 1.5)`; Guide had no needs row. The live demo showed five
NPCs, Tilly's row (`work 4/100 → 5/100`, `rest 26/100 → 2/100`) and no needs for the other four. A seeded random-utility
browser run (two added Garden NPCs `steady` and `wanderer`, one `bored` need weight 0, three 2 s activities
`alpha`/`beta`/`gamma` at utility 0; only `wanderer` configured `utilityRandomness: { jitter: 100, seed: 7 }`) watched for
15 s showed `steady` always `alpha` while `wanderer` varied `alpha → beta → gamma → beta`; HUD rows read `Steady tester ·
alpha | -2.5 / 0.5 | bored 0/100` and `Wanderer tester · alpha | 3.5 / 0.5 | bored 0/100`, `/worlds` exposed no randomness,
and the garden save after stopping the host held `npcUtilityDraws: { wanderer: 24 }` (8 decisions × 3 draws; no `steady`
entry) with `npcNeeds` for `steady`/`tilly`/`wanderer`. A crowd-separation browser run (two identical-route `twin-a`/`twin-b`
Garden walkers) kept them 1.798–1.859 m apart (avg 1.819, 107 samples) with `npcSeparation: { radius: 1.8, strength: 1 }`,
while the same world without it reported distance 0 for all 107 samples; `/worlds` exposed no separation config. A
connected-player avoidance browser run (Garden walker at 1.0 u/s, player on its snapped path) passed 0.204 m from the
player with no sideways deviation without avoidance; with `npcPlayerAvoidance: { radius: 1.2 }` the walker deviated up to
2.0 m, kept 1.205 m minimum distance while passing and reached/stopped at the end waypoint (165 samples). There is no
per-player identity weighting, moving-platform/other-obstacle replanning or LLM/decision-provider seam (optional NPC–NPC
crowd separation and connected-player avoidance exist).

Worlds can also declare decorative **scene props** (`scene.props`: assets from the shared `SCENE_ASSET_FILES`
catalogue — the HM-inspired `hm-oak`, `hm-pine`, `hm-bush`, `hm-flower-bush`, `hm-flowers`, `hm-grass`, `hm-rock`,
`hm-mushroom`, `hm-reeds`, `hm-lilypad`, `hm-farmhouse`, `hm-barn`, `hm-chicken-coop`, `hm-shipping-bin`,
`hm-windmill`, `hm-village-store`, plus the older `tree`, `cafe-set`, `well`, `bench`, `lantern`, `fence`,
`oak-tree`, `pine-tree`, `bush`, `flower-bush`, `flowers`, `grass`, `rock`, `mushroom`; at most 64, finite x/z within
bounds, yaw radians, scale 0.25..4; malformed/unknown entries fail startup). Props are purely visual: they are not
signed, not persisted and do not derive collision — declare matching collision boxes/circles separately. `GET /worlds`
exposes the resolved `scene` (host-local convenience). The demo places **54 Plaza / 58 Garden props**: 47 HM nature
props each (4 oaks, 4 pines, 4 rocks, 6 bushes, 5 flowering bushes, 7 flower clumps, 12 tall grass clumps, 5 mushroom
clusters), the village store at `(5.2, -2.8)` in the Plaza; the Garden has the farmhouse `(0, -14)`, barn
`(14.5, -15.2)`, chicken coop `(-14.5, -14.5)`, shipping bin `(9.8, 0)` and windmill `(0, -20)`; both keep the well
`(9.5, 5)`, bench `(3.2, 4)`, lantern `(1, 8.2)` and three fence segments at `(3/5/7, 8.6)`. Matching demo collision
has **11 Garden / 7 Plaza boxes and 14 circles per world**: pillars, bench, fence, store box / five manifest-derived
building boxes (padded a few centimetres), well/lantern circles and 12 HM tree/boulder circles (trees r 0.55–0.70,
boulders r 0.85–0.95). The HM-inspired packs are original procedural work: 19 five-stage crop GLBs (15 crops + 4
flowers), 12 nature GLBs (incl. instancing grass tufts), 6 building GLBs and 5 rigged character GLBs; 42 GLBs /
129,601 tris / 10.4 MB / 66 previews, Khronos glTF-Validator 0 errors/0 warnings, generators under
`scripts/world-assets/hm-*`. The client layers an instanced `hm/nature/grass-tuft.glb` meadow over
`hm/ground/meadow.png` (client presentation only). The older Baku homestead and Quaternius nature packs remain in the
catalogue.

Beyond the kernel, the host has a **host-local private social layer** (`/social/*`, `social.json`): friend requests,
directed blocks, invite-only/open groups (towns) with owner/moderator/member roles, and player reports. Reports use the
admin-only `/reports` queue/resolve endpoints, alongside `/moderation*` ban/mute/kick. These are host-local and
non-portable; the Nostr mutual-follow/mute lists in the client are a separate layer. Endpoint shapes and failure
semantics are in [HOSTING.md](../../docs/game-framework/HOSTING.md#private-social-graph-groups-and-reports-host-local).

**Movement and collision.** Each world can define XZ `collision.boxes`/`collision.circles` (validated at startup,
≤256 per kind) and an optional `spawn` (default 0,0, within bounds). Every manifest carries the signed `gameplay`
descriptor (`schema: "creaton.gameplay.v1"`: collision, `boundsHalfExtent`, `playerRadius`, Garden `interactionRange`,
`spawn`); `GET /worlds` keeps the equivalent convenience fields plus `spawn`. The reference client sends `walk` input
intents (`{ moveX, moveZ, sprint?, jump? }`, world-space
direction); the host runs the shared `CharacterController` per session in ≤1/60s tick substeps — collision sliding,
walk/run acceleration, grounded-only jump/gravity, flat-ground landing and `y` broadcast in interest. Unrefreshed input
stops after 4 ticks. The legacy absolute `move` command is disabled by default (`legacy_move_disabled`); operators can
opt in with `allowLegacyMove: true` (old clients/tests), with its original step/bounds/collision/jump semantics and
safe mode switching. `/worlds` reports the host-level allowLegacyMove flag.

Garden `interact` accepts `{ plotId?, crop? }`, picks the nearest plot within `garden.interactionRange` (default 2m,
advertised in `/worlds`) of the player's rectangle edge and advances claim → plant (turnip/carrot/tomato via `crop`) →
water → harvest with the normal ownership/role checks; an unsupported crop returns `unknown_crop`. `world:interest.self`
includes a copy of the player's `inventory` for client pockets. Optional `garden.energy` adds per-player gardening
stamina: `max` (required, ≤10000), `starting` (default max), `plantCost`/`waterCost`/`harvestCost` (4/2/3) and
`regenPerSecond` (1); claims/roles are free, plant/water/harvest are charged once including through `interact`, and an
unaffordable action fails with `not_enough_energy` before mutating state. Energy persists in `StoredPlayer.energy`,
regenerates for all stored players each tick, is capped at max, and is never exported/imported or carried by portals.
When enabled `world:interest.self` carries `energy`/`energyMax` and `/worlds` exposes the resolved `energy` config (else
null); the demo garden enables `{max:100, starting:100, plantCost:2, waterCost:2, harvestCost:1, regenPerSecond:0}`
(daily stamina; `regenPerSecond` is ignored in calendar mode).
A real browser host-restart run verified that the reference client shows a reconnect notice while the host is down,
auto-rejoins the restarted host with the same data dir, and restores the persisted position, claim/crop, inventory and
energy (the restored crop then grew and harvested). Successful actions emit a generic `player:action` event (`from`, `action`, `plotId?`) and Garden
events also carry `data.from`; clients replay remote `Use` from these host-validated events. The protocol uses the
reference client's `walk` intents (legacy absolute `move` is opt-in); host NPCs walk A* routes and can speak scripted
lines through `talk`, while the client's solo farm/A* lab remains separate. New players start at the configured spawn (existing saved positions are
kept). The CLI default demo worlds and `examples/local.json` include the four decorative pillars as boxes, five villagers
(`guide`, `moss`, `pip`, `bram`, `tilly`) including a looping `Guide` and quest-giver Bram, and four Garden-only animals
(`biscuit` the talkable dog, plus silent `nutmeg` the hen, `clover` the cow and `poppy` the sheep); the day/night-weather
environment and the hoe/watering-can/sickle tools (Bram's errand grants the Hoe).

## Run the composed demo host

The package is not a standalone process; the reference host composes it. From the repo root:

```sh
. ./bin/activate-hermit
cd services/world-rooms
pnpm exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --port 4200
```

The host CLI loads [`src/host-adapter.ts`](src/host-adapter.ts) through `@creaton/game-mmorpg/host-adapter`; on a raw
config with no `worlds` field it falls back to `DEFAULT_WORLDS` from this package. Override with `--config`. Host-only concerns such as
`server.ts`, `room.ts`, portal/directory routes, moderation and the social graph are documented in
[`services/world-rooms/README.md`](../../services/world-rooms/README.md).

Default: Plaza + Garden on port 4200, data under `.data/world-host`. For local and federation example configs see
[`examples/`](../../services/world-rooms/examples/). The One client is `http://localhost:3100/lab/world`; it includes a portal travel panel for
cross-host trips (start Host A, then Host B, and point the lab at Host A), a Private social & groups panel, and the
operator moderation lab at `http://localhost:3100/lab/moderation` (needs `adminToken` in the host config).

The host is a **local reference, not production**: key possession is checked for joins, travel, exports, imports and
social writes; gameweb has passkey/local/recovery-key/NIP-07 sign-in and event-based portal consent, but account
revocation/rate limiting and a hardened public service are not finished. Read
[HOSTING.md](../../docs/game-framework/HOSTING.md) and
[THREAT_MODEL.md](../../docs/game-framework/THREAT_MODEL.md) before exposing it.

## Deterministic runtime seam

`WorldRuntime` owns an authoritative, host-only state machine that can run without a Colyseus room or disk:

- `WorldRuntime.createWithStore({ world, config, manifest, store, lock?, now?, newId?, validate? })` accepts a
  `RuntimeStore` (`load`, `save`, optional `whenIdle`), optional `RuntimeLock`, an injected clock and a deterministic
  id source. `create()` is the production wrapper that supplies `JsonFileStore` + `InstanceLock`. Snapshots are
  validated on load; a mismatched world/shard/kind, ruleset hash or `clock.tickRateHz` is refused and a failed open
  releases the lock. The in-memory simulator uses this seam, so tests and replays exercise the real runtime.
- `advance(dtMs)` runs one `tick(dtMs)` and then awaits `settle()` (an in-flight auto-save plus `whenIdle()`).
  `settle()` alone waits without ticking. The Colyseus room steps by exactly `1000 / tickRateHz`, not the measured
  event-loop delta, so pauses and jitter change tick timing rather than tick content. Auto-saves leave the world dirty
  and retry after failure; explicit flushes reject; a join whose auth-proof ledger flush fails returns
  `auth_ledger_unavailable`.
- `handleCommand` serializes all commands on one runtime in arrival order through a promise queue. Identity,
  idempotency lookup, guards, handler/feature module, cache write and event emit are one ordered step; concurrent
  deliveries of one `commandId` execute once. The per-player idempotency cache (10-minute TTL, 256 entries) has a
  1024-player global LRU cap and is process-local. Feature `onTick` hooks are synchronous and run before movement and
  interest snapshots.
- Production passes `Date.now()`, so persistent calendar/seasons/environment, crop/quest timestamps, timed quest
  expiry and the save cadence use wall time. A deterministic run injects `now` and advances it in lockstep with
  fixed ticks; the reference simulator (20 Hz, 50 ms per tick) then reproduces crop growth, weather, season changes
  and quest expiry exactly across replay and restart.

The reference simulator lives in [`services/world-rooms/sim`](../../services/world-rooms/sim) with 9 tests in
`services/world-rooms/test/sim.test.ts`: seeded determinism, exact event replay, gameplay coverage (all seasons, crops,
quest hand-in, cooking, eating, shipping, barter, equip/copper upgrade), drop/duplicate/delay faults, graceful/crash
restarts, rejected auto-save retry, fail-closed joins, corrupt-snapshot rejection/recovery, scripted restart
equivalence and concurrent duplicate delivery. See
[`services/world-rooms/README.md`](../../services/world-rooms/README.md#deterministic-simulation-dst).

## Test

```sh
# genre layer: config, runtime, garden, calendar, tool upgrades, camp cooking, NPCs, quests, environment (112 tests)
pnpm --filter @creaton/game-mmorpg check
pnpm --filter @creaton/game-mmorpg test

# host transport + genre integration (524 tests; 636 total with the genre layer)
pnpm --filter @creaton/world-rooms check
pnpm --filter @creaton/world-rooms test
```

The pure package test files moved here (`garden`, `calendar-farm`, `calendar-runtime`, `tool-upgrades`, `cooking`, `npc-dialogue-trees`,
`npc-quest-chains`, `npc-schedules`, `npc-talk`, `runtime`, `walk`, `spawn`); the remaining 509 tests stay with the
host because they drive a real in-process/Colyseus host or the example config. The 112 package tests are the original
90 plus 12 shared-calendar, 3 tool-upgrade and 7 camp-cooking tests; the 9 friendship tests stay host-local too, so the
combined farm/host suite is now 636 (the host also has the adapter-seam and gallery-conformance tests). The two animal tests cover avatar names/error text, demo/example value parity, Biscuit's
talkable action lines and +2 friendship gain, the three silent loops, route starts/speeds and Biscuit's side-yard loop
clearance from crop-plot interaction focus.

Tests: 11 calendar-farm tests (dates/weekdays/weather/clock views, config and demo resolution, till/seed/stamina costs,
watered-night growth, rain watering, season/winter clearing, regrow harvests, shipping cutoff and next-day payout,
save validation) plus one calendar-runtime test (interest calendar/environment/shipment, daily stamina without regen,
shared rollover and payout), 7 camp-cooking tests (recipe config/defaults/order, malformed bounds/collisions,
energy/shipping requirements, demo recipes, all-or-nothing cook and missing-stack errors, eat ownership/clamping/full/
no-energy refusals, dish shipping and next-day payout alongside crops), and the existing Garden claims/roles/transfer/reclaim/timing, Plaza
interest/movement/idempotency, Garden restart persistence and
single-writer lock, soft-import modes/replay/overwrite refusal, in-process host + Colyseus SDK integration, host
moderation and admin CORS preflight, relay offer publish/query with a mock relay, host-local social/report flows
(friends, blocks, groups/roles, reports, resolution, banned actors), and a two-process federation test (signed session
auth, portal consent, ruleset mismatch, export/import, offers). Collision/vertical/interaction/walk tests cover
box/circle stop+slide, unchanged empty-obstacle bounds, `/worlds` advertising the layout/range, malformed-config
rejection, authoritative jump/double-jump/landing, the host-validated `interact` loop, generic `player:action` events
7 `walk` input tests for speeds, stale input, jump, collision and legacy-move switching, 5 spawn/manifest-mirror tests,
the legacy-move gate/default check, crop-selection/interact inventory tests and 10 NPC route/interest tests
(config/validation, movement around obstacles, loop/stop/unreachable route, interest equality, no player/persistence
impact), 11 NPC dialogue tests (config, talkable view, cycling/wrap, per-player cursors, 2.5 m range, errors,
cooldown, mute, broadcast payloads, save/reconnect isolation) and 9 NPC schedule tests (config/contiguity/limits,
phase selection, boundaries/wrap, route reset, one-point/loop:false, unreachable segments, multi-client activity
equality, restart/clock behavior), 9 scene-prop tests (config validation/defaults, `/worlds` exposure, manifest
separation, demo props/collision), 17 garden-energy tests (config/defaults/limits, state and old saves,
costs/interact/exhaustion, independence, regen/rounding, restart persistence, exports, interest//worlds), 13
contextual-dialogue-rule tests (config/limits, activity/inventory/energy selection, precedence/fallback, pool cursors,
events/cooldown, demo rules), 8 NPC-avatar tests (default/wren/gardener/merchant, invalid values, NpcView avatar,
demo five-NPC data, both demo worlds opening) and 14 rest-spot tests (config defaults/limits/demo bench/bounds,
`/worlds` exposure, range/unknown/invalid/not-joined checks, energy restore/rounding/cap, flavor rest without energy,
cooldown ordering vs `energy_full`, zero cooldown and exact boundary, per-player/per-spot independence, ephemeral
cooldown across reconnect/save/restart, broadcast payload and no generic `player:action`), 16 season tests (config
defaults/bounds/validation, `seasonAt` boundaries/wrap/progress/remaining, `/worlds` + interest exposure and observer
identity, frozen favored/non-favored/fallow growth, growth across season change, in/out-of-season and fallow harvest
bonuses, direct and `interact` paths/result+event shapes, energy charged once, old-save fallback, persistence across
restart, disabled-world behavior and demo configs) and 17 branching-dialogue-tree tests (config validation/limits/
conflicts, talkable view, start/choose/advance/terminal/restart, unknown/stale/non-string choices, cooldown not
advancing, per-player/per-NPC independence, observer event equality, client node-id and payload isolation, mute/range/
unknown NPC, reconnect reset, cycles, plain-dialogue compatibility, no manifest/save leakage) and 25 quest tests
(config validation/limits/effects/coverage, old saves and malformed state, state persistence and export/import
exclusion, accept idempotency, not-active/already-done/not-ready failures, cooldown-before-mutation, inventory
consumption/deletion and reward arithmetic, energy clamp, per-player independence, observer quest events, tracker
order/cap/done, range/mute/unknown-NPC gates, no-quest worlds/self shape and manifest invariance), 15 quest-chain tests
(same-/cross-NPC `requires` shapes/trimming, unknown NPC/quest, self/two-/three-node cycles and cross-NPC cycles,
multi-level chains allowed, locked accept with no mutation/node/event/cooldown, prerequisite-only-active lock, unlock
after done, idempotent active/done accepts, full cross-NPC chain runtime + tracker order/cap/locked absence, per-player
independence, restart persistence, export/import exclusion, manifest unchanged, demo Bram tree/quest/open/flow) and 15
environment tests (config/limits/errors, pure `timeOfDayAt`/`weatherAt` boundaries/wrap/rounding, `/worlds` and interest
exposure/observer parity/absence, no manifest/save/export data, energy regen under base/clear/rain/heat/zero/cap/
offline, Garden without energy, demo configs), 10 rain-watering tests (watersCrops config/boolean rejection, weatherAt
and interest//worlds exposure, free rain watering and stage progression, no energy/event/claim-touch, reclaim-before-
watering, already-watered/clear/heat/flag-false/no-weather untouched, staying watered, multiple/offline crops,
harvest/interact behavior and demo rain flags), 9 weather-growth tests (cropGrowthMultiplier config/bounds/errors,
next-weather wrapping, planting durations under clear/rain/heat, seasons × weather stacking, frozen duration across
weather changes, old crops/saves, interact/harvest readiness, 3-key records without seasons/weather and demo values) and
19 tools tests (config validation/limits/effects, reward.tools
validation, old/malformed saves, persistence and export/import exclusion, grants on completion/idempotency/per-player,
interest and `/worlds` shapes, plant/water/harvest discounts cumulative/clamped/free and via `interact`, harvestBonus
with/without energy and stacked with seasons, unowned/missing config tools ignored, demo tools + Bram reward/Hoe
unlock), 20 trade tests (config/limits/errors including non-talkable rejection, give/receive validation and unknown
tools; item-for-item, item-for-tool and combined trades; result/event/player:action shapes; range/unknown/invalid/
not-joined failures with no mutation; already-owned refusal; unaffordable refusal; repeatable item trades; muted players
allowed; dialogue/cooldown preservation; per-player independence; persistence; export/import exclusion; interest
trades ordering/omission; manifest/save unchanged; demo Pip trades and Bram→Pip loop), 18 utility-AI tests
(needs/activities config/bounds/errors/pairing/schedule conflict/unreachable routes; initial utility choice and
config-order ties; need growth and choice changes; relief clamping and duration boundaries; one switch per tick/no
movement on switch; route reset and movement/stop; exact rest→stroll→tend→rest cycle; loop behavior; observer pose/label
equality; ephemeral restart reset; utility NPC talk/quest/trade compatibility; demo Tilly order/avatars/views and
sequence), 12 utility-environment tests (weatherUtility/timeOfDayUtility config, unknown weather ids/phases, non-object/
non-finite/out-of-range values and duplicates, environment-required errors, empty maps, resolved `{}` defaults,
weather and phase bonuses at creation, bonus-driven switches at boundaries, mid-activity weather/phase changes not
interrupting, missing-key/no-environment zero contribution, config-order ties, demo Tilly modifiers and sequences),
13 utility-presence tests (playerUtility config: omitted → null, non-object, radius range, near/alone range, neither
bonus, zeros accepted, unknown keys dropped; near/alone scoring at creation and boundaries; inclusive radius; snapped
route-start rather than current-pose semantics; any connected session counts; sessions without player records ignored;
mid-activity joins/moves/leaves not interrupting; player movement drives boundary switches; config-order ties;
wire/save/manifest/export unchanged; demo Tilly modifiers and base sequence with players at spawn plus presence-driven
demo choice), 21 utility-random tests (`utilityRandomness` config: absent omitted, defaults, unknown fields dropped,
non-object/jitter/seed bounds/type errors, needs+activities requirement; `utilityRandomUnit` locked values, determinism,
range and seed/index variation; jitter 0/absent identical deterministic choices with no draws or save key; draw
accounting one per activity per decision including creation; exact seeded argmax with flips and gaps > 2×jitter;
same-state reproducibility and seed variation; `npcUtilityDraws` save validation/old saves/export-import-portal
non-leak, mirroring, restart sequence continuation matching a never-restarted reference, deterministic NPCs consuming no
draws, cleanup on removed/disabled randomness, interest activity/needs and manifest/`/worlds` unchanged; demo untouched),
8 needs-persistence tests (save `npcNeeds` validation/rejection, old saves without the field, non-utility
saves unchanged, utility save round-trip, restored values choose the initial activity, lowered-max clamp and
new/removed/unknown ids, removed utility NPC, interest `needs` shape/order/freshness/omission, export/import/portal/
manifest non-leakage, demo Tilly needs exposure), 16 tool-equip tests (toolMode config default/valid/invalid/requires
tools, `/worlds.toolMode`; equippedTool save validation/old saves/export-import non-leak; equip-mode single-tool
discounts and harvest bonus, fallback order, stale ids, auto-equip on grant and keeping a valid selection, stack mode
unchanged; `equipTool` shape/session/mode/unknown/unowned failures with no mutation, success/idempotence/extra
fields/trim/per-player/persistence/no event; interest `equippedTool` null stack/none-owned, updates and per-player
isolation; host restart; demo configs stay stack; manifest unchanged), 13 trade-stock tests (stock config
bounds/errors/trim; save `tradeCounts` validation/old saves/export-import non-leak; per-player limits, exactly-at-limit
and unlimited trades; `trade_out_of_stock` ordering after already-owned and before affordability with no mutation;
remaining in interest only for stocked trades; lowered/raised/removed stock; persistence/restart; muted players;
equip-mode tool trades; demo Pip's three trades and loop), 7 multi-quest tests (multi-item `need` config accepted,
normalized array, every malformed form rejected, legacy single form and one-entry `items` still legacy tracker rows;
all-or-nothing completion with `quest_not_ready` and no mutation; consumption/rewards/tools/energy/events/net rewards;
mixed single/multi interest views; multi quest across a prerequisite chain and save restart; manifest/export/import/
`/worlds` unchanged; demo Bram untouched), 7 repeat-quest tests (repeatable config default/true/non-boolean; resolved
shape; done re-accept re-activates with accepted event while active accepts stay idempotent; two-cycle rewards for items,
clamped energy and deduped tools; multi-objective repeat cycles; hand-in without re-accept refused; prerequisite gate on
first and re-accept and repeatable prerequisite chains; interest `repeatable` only for repeatable single/multi rows;
persistence and manifest/export/`/worlds` unchanged; demo Bram two cycles in both worlds), 20 tool-durability tests
(`uses` config accepted/rejected/resolved/omitted and `/worlds.tools`; `toolUses` save validation/old saves/export-import
non-leak; unlimited tools never consume; initial full charges; per-action consumption for plant/water/harvest discounts
and harvestBonus, clamp-at-0, refused actions consuming nothing, energy-disabled discount exemption, stack and equip
modes, exhausted tools with active stack tools, `interact` consuming once, quest/trade grant initialization, repeatable
re-grant refill, raised/lowered/removed `uses`, stale ids, persistence/restart, interest `uses`/`usesLeft`; demo tools
unchanged), 13 choice-filter tests (config default/true/false/non-boolean, resolved shape, demo configs, flag-off
regression, single/multi/repeatable/prerequisite availability matrices, per-player and observer filtering, filtered
result/event lists, hidden-choice direct sends with no mutation/node/event/cooldown, all-hidden nodes, terminal nodes,
quest-free/linear worlds, manifest/`/worlds`/save/export unchanged), 21 coin tests (coins config/starting bounds/errors,
resolved shapes, coin-free configs and demo; `coins` save validation/old saves/export-import-portal non-leak/helpers;
trade buy/sell/mixed coin transfers, `trade_not_enough_coins` ordering with no mutation, exact boundaries, stock,
per-player, muting, clamping and result/event shapes; quest coin rewards single/multi/repeatable/clamped and reward views
only when configured; interest `self.coins` only in coin worlds and updates; manifest/`/worlds` unchanged), 17 pest
tests (config afterSeconds/weather validation, resolved shape, demo untouched; crop `pest`/`readyAt` save validation/old
crops/persistence; spawn threshold, weather filter, one-per-crop/no-respawn, ready/dry crops and events; stage freeze and
`readyAt` shift on clear, ready-crop clear, resume; direct harvest `pests_present` with no mutation/energy;
interact clears only/free/permission/range, next interact harvests; interest `pest: true` only active with frozen stage;
manifest/`/worlds` unchanged), 16 timed-quest tests (`timeLimitSeconds` config/bounds/errors/resolved; `questAcceptedAt`
save validation/old saves/export-import-portal non-leak/restart; accept sets/repeatable re-accept resets/completion
clears/untimed writes none; expiry tick boundaries, status+timer removal, `quest` expired event, no reward/inventory/
energy/tool/claims/dialogue mutation, multiple/offline/idempotent/missing-timer init, prereq semantics; overdue hand-in
`quest_expired` with no mutation/cooldown, after-tick `quest_not_active`; choice-filter integration; interest
`expiresAt`/`remainingSeconds` only for active timed rows, countdown, per-player; demo unchanged), 19 sequential-quest
tests (`steps` config/bounds/shape/errors/resolved; `questSteps` save validation/old saves/export-import-portal
non-leak/restart/pruning; accept reset/idempotent retention/repeatable cycle; intermediate hand-in consumes only current
step, advances, grants no reward/energy/tool/coin and keeps status/timer; wrong-order and empty hand-in `quest_not_ready`
without mutation; final completion reward/done/cleanup; multi-item step; filtering per current step; interest current
need/shape/have plus `step`/`stepCount` only on active stepped rows, done row final need without step fields, timer
composition; expiry clears progress and re-accept restarts at step 1; prereq/demo/manifest unchanged), 19 step-reward
tests (step `line`/`reward` config, trimming, bounds, error wording and resolved-only-when-configured shapes; quest
reward errors unchanged; demo untouched; step reward item/energy/tool/coin grants including netting, clamping, dedupe,
uses and equip; no rewards on failed/expired/filtered/rate-limited hand-ins; steps without reward grant nothing; final
hand-in grants the final reward on top; repeatable cycles re-grant; multi-item step rewards; expiry/re-accept reset;
step `line` used for `npc:talk` and result for speaker and observers while `nodeId`, active node and choices follow the
destination; no line → node text; accept/final unchanged; interest/manifest/`/worlds` unchanged), 20 separation tests
(`npcSeparation` config defaults/bounds/errors/omitted shape and demo/config non-exposure; identical-route coincidence
without config vs deterministic separation with it; half/full pushes, stationary pairs, strength scaling, deterministic
zero-distance fallback, radius boundary; walkable/axis-slide/bounds clamping; schedule reset ordering, route
continuation/utility state preservation; interest shape and player isolation), 23 avoidance tests (`npcPlayerAvoidance`
config defaults/bounds/errors/omitted shape and demo/config/manifest/`/worlds`/save non-exposure; legacy straight-through
baseline equality; connected-player detours with per-tick radius clearance and target progression; off-leg/behind
non-avoidance; target/start-cell holds with speed 0 and recovery; inclusive radius boundary and radius changes; multiple
players; connected-only rules (offline/record-less ignored, disconnect resumes); base/schedule/utility routes with timers
and resets during holds; loop/multi-tick/large-dt resume; determinism; separation combination; interest shape/speed,
no events, unchanged player state; 636 tests total across this package and the host integration suite).
