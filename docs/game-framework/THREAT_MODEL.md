# Threat model and trust boundaries (v0.2)

**Short version:** this layer makes host choice, consenting travel, soft-state portability and value separation explicit.
It does **not** make a game server trustless. A host is still trusted for the soft gameplay state it owns. Player
control of a Nostr key is now proven with single-use signed session proofs for joins, portal acceptance, exports and
imports; account revocation/rate limiting is still unfinished (passkey/local/recovery-key and NIP-07 extension sign-in
now exist). Hard assets are deliberately absent instead of being
protected badly.

If you take one rule from this document: **soft value must never convert into hard value, directly or indirectly.**
Any off-chain item with an on-chain exit is an **IOU**, not soft value, and needs an issuer/bond/reserve design.

## Assets and actors

| Actor/asset | Trust position in v0 |
| --- | --- |
| Player Nostr key / pubkey | The player's identity. Portal consent and export signatures use it. Joins, portal acceptance, exports and imports require a single-use signed kind-27000 session proof from this key. |
| Host server key | Signs manifests, offers, portal tickets and soft exports. Its compromise lets an attacker impersonate that host for everything except another key's signatures. Stored in `server.key` (0600). |
| Operator key | Optional key that binds a delegated server key via `operatorSignature`. May equal the server key. Key rotation records are signed by the previous key. |
| Ruleset hash | A signed **compatibility declaration**. Same hash = same declared rules; it does not prove the host runs matching code. |
| Soft state (names, inventory counts, imported profile fields, crops, claims) | Owned and mutable by the host. Portable only as signed soft export; non-transferable; never redeemable for hard value. |
| Hard assets (future) | Not implemented. Must live in a shared ledger/contract the host cannot mint. Never in an export envelope or portal ticket. |
| Trusted source manifests | Explicit configuration on a target host. No public registry yet. |
| Portal nonce/export-id/auth-proof ledgers | Persisted in the host snapshot; prevent replay on that host. |

## What is actually enforced (with evidence)

These are enforced by the kernel/host and covered by tests:

| Property | Enforcement |
| --- | --- |
| Canonical hash/signature integrity | RFC 8785 JCS; SHA-256 over `domain\nJCS`; BIP-340. `test/canonical-ruleset.test.ts`, `test/envelope.test.ts` |
| Forged/tampered manifests and wrong keys are rejected | `verifyManifest`; optional operator binding; expiry and future-skew checks. Tests tamper name, key, signature, operator binding, expiry. |
| Ruleset compatibility | `rulesetsCompatible` compares hashes only; target rejects portal/export ruleset mismatch; source refuses to issue to a different-ruleset target; host refuses a snapshot from another ruleset. |
| Portal requires player consent *and* source signature | Two independent signatures over the journey. Tampering either, expiry, wrong target world/shard, wrong ruleset, invalid source manifest or nonce replay fails. |
| Player key possession is proven per operation | Kind-27000 NIP-01 events signed by the player key (join/portal-accept/export/import), with server/world/shard scope, lifetime/expiry, and persisted single-use event ids. Missing, forged, tampered, scoped-wrong and replayed proofs fail. `auth.test.ts`, host/runtime/federation tests. |
| Tickets never carry value | Token shape has no assets/payload; asset-like fields are explicitly rejected. |
| Soft exports reject hard/IOU/reputation values | Runtime validation rejects any entry or nested object with a non-soft `valueClass`; 256 KiB cap; payload hash + signature + optional source/ruleset/player/age checks. |
| Claims/land never travel | Export payload builder excludes claims; SDK importer rejects claim/land keys and kinds; tests assert claim data absent and `claim_not_portable`. |
| No silent overwrite | Explicit `new-character` (empty profile only), `visitor-snapshot` (no local mutation), `merge` (whole-import refusal on conflict). Replay/overwrite scenarios tested. |
| Duplicate commands do not re-execute | The runtime serializes commands in arrival order through one promise queue, so lookup/apply/cache-set is a single ordered step; two concurrent deliveries of one command execute once and the retry returns cached success with `duplicate: true`. Failures are not cached. The cache is bounded per player (TTL 10 min, 256 entries) and globally (1024-bucket LRU, refreshed on write). It is process-local, so a retry after a restart re-executes; the deterministic harness asserts cache hits only within one epoch. |
| Unauthorized Garden actions | Claim ownership checked for plant/water/harvest/unclaim; double claim and overlapping rectangles refused; tests cover non-owner actions. |
| One writer per shard | Advisory pid lock; second runtime refuses while live; stale locks reclaimed once. A lock read error other than `ENOENT` propagates rather than being mistaken for an empty lock, so a transient filesystem error cannot let a second writer in. Atomic snapshot writes remove their temp file after any write/sync/close/rename failure. |
| Restart persistence | Atomic fsync+rename JSON snapshots; clock, players, claims/crops, ledgers and utility NPC need values (`npcNeeds`) survive restart. `npcNeeds` is validated on load (plain npcId→needId→finite 0..10000 map) and clamped to each need's configured max; malformed saves are rejected rather than partially applied. Restored snapshots are validated before use and a changed `clock.tickRateHz` is refused. A failed save keeps the dirty flag and retries; a failed auth-proof ledger flush refuses the join (`auth_ledger_unavailable`) instead of admitting an unrecorded proof; shutdown waits for queued writes before releasing the lock. |
| Deterministic simulation is a host-local seam | `WorldRuntime.createWithStore` accepts a host-supplied `RuntimeStore`, optional `RuntimeLock`, injected `now` and `newId`; production `create()` keeps `JsonFileStore` + `InstanceLock` + `Date.now`. There is no HTTP/room input that selects a store, clock, seed or fault, and the simulator is an in-process host tool. The Colyseus room steps by a fixed `1000 / tickRateHz` ms per callback; a pause changes tick timing, not tick size. Commands are serialized; feature `onTick` hooks are synchronous and finish before interest snapshots. Gameplay timestamps still use the injected clock (wall time in production), so deterministic replay requires the injected clock to advance with ticks. |
| Interest is filtered | Spatial grid with radius/hysteresis; two-client runtime + browser tests show a far player is not sent; self is not duplicated in the player list. |
| Host NPCs are server-controlled | Each world simulates its configured NPCs on the host tick with the shared A* grid/follower; every base/schedule route is validated at runtime creation and base/schedule NPC state is never persisted. The `avatar` hint is restricted to host-supported rig names (`wren`/`gardener`/`merchant`/`dog`/`hen`/`cow`/`sheep`) and only selects client-side visuals; clients allowlist and fall back if a rig is missing. Schedules are static host config: the host picks `[from,to)` segments from the persisted clock and resets the NPC to the segment start; clients cannot choose activities or move NPCs. Optional needs-driven utility NPCs use validated host config (`needs` 1..4 + `activities` 1..8, not combined with a schedule; bounded ids/labels/routes/utility/relief/duration, `satisfies` naming a need; optional `weatherUtility` keyed by configured weather ids and `timeOfDayUtility` keyed by night/dawn/day/dusk, both ±1000 and requiring the matching environment config; optional `playerUtility` `{ radius 0.5..32, near?/alone? ±1000, at least one bonus }`; optional `utilityRandomness` `{ jitter 0..1000, seed integer 0..2147483647 }` requiring needs+activities; all activity routes path-found at creation) and a utility score (`utility + need × weight + weather bonus + phase bonus + presence bonus`, computed at creation/activity boundaries from the host clock, config-order ties). The score is deterministic when `utilityRandomness` is absent or `jitter` is 0; with `jitter > 0` the host adds a seeded uniform offset in `[-jitter, +jitter]` to each activity's score from host-owned `utilityRandomUnit(seed, drawIndex)` (32-bit hash, one draw per activity per decision) before picking the highest. Seeding and jitter are host config, the per-NPC draw counter persists in validated host-local `WorldSave.npcUtilityDraws` (integers 0..1e9, key absent on deterministic saves, never in exports/imports/portals/manifests/`/worlds`, restored on restart so the sequence continues), and clients receive no seed, jitter, draw state or RNG control — they cannot request a re-roll or influence the sequence beyond the already-authorised player-presence positions. The presence bonus is derived host-side from the authoritative x/z of any connected session with a player record relative to the activity's snapped route start (inclusive radius); clients cannot supply positions or choose near/alone, and there is no per-player identity weighting. An optional world-level `npcSeparation` (`radius` 0.5..5 default 1.5, `strength` 0..1 default 0.5; validated host-local config, never in `/worlds`, the manifest or saves) nudges overlapping NPCs apart after each tick: unordered pairs in config order, moving NPCs (`!stopped && !done && speed > 0`) pushed along the pair normal (half each when both move, full when only one moves), stationary pairs skipped, exact overlaps using a deterministic pair-index direction, and no push leaving the walkable grid/collision layout (axis slide or stay). Only follower x/z change — routes, targets, activity state, yaw/speed and players are unaffected, so clients receive nudged authoritative positions with no new fields and cannot request, prevent or control separation. An optional world-level `npcPlayerAvoidance` (`radius` 0.5..5 default 1.2; validated host-local config, never in `/worlds`/manifest/saves) makes walking NPCs A* detours around connected players whose authoritative position is within `radius` (inclusive) of the current leg, or wait (`speed: 0`, no movement/target advance) when no route around them exists; only currently connected sessions with a stored player are obstacles, a detour keeps `radius` clearance and ends at the same target waypoint, and only follower path/state changes (routes, target index, timers, needs, saves, events and interest shapes unchanged). The authoritative stored player positions are the sole input, so a client can at most delay NPCs with its own avatar (bounded; no despawn, teleport or desync) and cannot steer NPCs around other players, disable avoidance or change the radius. Need **values** are mirrored into the validated host save field `npcNeeds` after creation and every tick (only for utility NPCs; worlds without them omit the key; stale ids removed by re-sync), so they survive restarts and are clamped/ignored/re-defaulted against current config on load; the active activity, timer and pose are ephemeral and restart re-scores. NPC state is never client-supplied. Current need values are exposed read-only to every observer as `world:interest.npcs[].needs` (`[{ id, value, max }]`, utility NPCs only, config order); this is display data derived from the host simulation and clients cannot set it, and scoring uses the host runner's internal values regardless of what the client displays. `talk {npcId}` is range-checked (shared 2.5 m) against the authoritative player/NPC poses, rejects silent NPCs, muted players and repeat attempts within 250 ms, and only ever emits host-configured dialogue lines (never player-supplied text). Contextual dialogue rules are evaluated host-side against authoritative NPC activity, player inventory and (when enabled) player energy; the client cannot choose a rule/pool or supply condition state, and payload fields other than `npcId` are ignored. Branching `dialogueTree` NPCs use only host-configured nodes/text/choices: the client sends at most a `choiceId`, and the host accepts it only if it names a choice on that player's current active node (stored per-session/per-NPC); node ids are never accepted from clients, unknown/stale choices return `unknown_dialogue_choice`, and the 250 ms cooldown is checked before the active node is mutated. Choice labels are configured text sent to all observers; active nodes are ephemeral and reset on reconnect. When a world enables host-config `filterDialogueChoices`, the host computes the speaking player's available choices from authoritative quest status, prerequisite status and inventory (non-effect choices always; accept only if it would activate and its prerequisite is done; complete only if active and every required stack is present) and sends only those in the talk result and `npc:talk` event; direct sends of a configured-but-unavailable choice are rejected as `unknown_dialogue_choice` before cooldown, effects, mutation or node advance. Clients cannot supply condition state or force hidden choices, and with the flag off the legacy `quest_locked`/`quest_not_active`/`quest_not_ready` paths remain. Tree config is bounded (≤16 nodes, ≤4 choices each, ≤280-char text, ≤60-char labels, valid `next`/`start`, not combined with line rules) and fails startup when malformed. |
| Scenery is presentation, not authority | Host `/worlds` scene props are validated (the shared allowlisted asset keys, including the original HM-inspired `hm-oak`/`hm-pine`/`hm-bush`/`hm-flower-bush`/`hm-flowers`/`hm-grass`/`hm-rock`/`hm-mushroom`/`hm-reeds`/`hm-lilypad` and `hm-farmhouse`/`hm-barn`/`hm-chicken-coop`/`hm-shipping-bin`/`hm-windmill`/`hm-village-store`; ≤64 props, finite coords/yaw, scale 0.25..4) but unsigned, host-local and never part of manifest gameplay, saves or portals. The client renders only its allowlisted GLB assets and derives no collision; scene changes can only alter visuals. Host collisions for blocking props are separate config carried in signed `gameplay`. |
| Tools are host-owned | Optional world `tools` are validated config (1..8 entries; unique id ≤32/name ≤40 chars; effect in the four supported values; discount value >0..10000; harvestBonus integer 1..10; optional `uses` integer 1..10000, omitted = unlimited; optional `upgradeFrom` naming another configured tool together with `upgradeCost` integer 1..1000000000, both required together, requiring world `coins`, one upgrade per source and no cycles; optional `toolMode` `"stack"` default or `"equip"`, requiring tools). Quest `reward.tools` and barter `receive.tools` must list configured ids. Players cannot choose or grant tools: only completing a host-validated quest or trade, or running the host-validated `upgradeTool`, grants them, into per-player persisted `StoredPlayer.tools` (deduplicated, capped, validated on load, host-local and excluded from soft exports/imports/portals). In `stack` mode energy discounts and harvest bonuses are computed host-side from all owned tools still in config; in `equip` mode only the active tool applies — `StoredPlayer.equippedTool` (trimmed 1..32 chars, optional, validated on load, host-local, never carried/cleared by exports/imports/portals) when it names an owned configured tool, else the first owned configured tool in world config order, else none. The `equipTool { toolId }` command can only select an owned, configured tool and is rejected in stack mode (`tool_mode_stacked`), for unknown/unowned ids and malformed payloads without mutating state; it has no range/cooldown/mute gate and emits no event. The `upgradeTool { toolId }` command names a configured target tier, then checks joined session (`not_joined`), target (`unknown_tool`), configured upgrade (`tool_not_upgradable`), target not already owned (`tool_already_owned`), source owned (`tool_upgrade_needs_source`) and balance (`tool_not_enough_coins`) before the first mutation; it has no range/cooldown/mute gate, consumes the source tool and its charge entry, deducts the configured cost, grants the target at full charges, switches an equip-mode active source to the target, returns `{ toolId, toolName, fromToolId, cost }` and emits `tool:upgraded` plus `player:action`. Clients cannot pick an unconfigured upgrade, name a different source, skip the cost/source check or choose the charge/equip outcome; refused upgrades mutate nothing and emit nothing. Per-tool durability is host-owned: `StoredPlayer.toolUses` (`toolId → integer 0..10000`, optional, validated on load, persisted, excluded from soft exports/imports/portals; absent entry = full `uses`) records remaining charges. Only active tools with remaining > 0 (or unlimited) contribute; the host consumes one charge per contributing discount tool on successful plant/water/harvest when energy is enabled (even when the cost clamps to 0; none when energy is disabled) and one per contributing `harvestBonus` tool on a successful harvest (with or without energy); refused actions consume nothing, `interact` consumes once, and quest/trade/upgrade grants initialize or refill charge-limited tools to full (repeatable quest re-grants refill; trade ownership refusal unchanged). Clients cannot set or refill charges, bypass an exhausted tool, or choose which tools are consumed. Both modes apply effects to direct and `interact` actions with energy costs clamped at 0 and harvest count `inventory + 1 + seasonBonus + toolBonus`; base action result/event shapes are unchanged and upgrades add the dedicated `tool:upgraded` event plus generic `player:action`. `/worlds.tools`/`worlds.toolMode` are unsigned convenience and `self.tools`/`self.equippedTool`/`self.toolUpgrades` are read-only interest data (`self.tools[]` adds `uses`/`usesLeft` only for charge-limited tools); clients never compute or apply effects or grant tools. Tools affect only host-local inventory/energy/coins (soft state, not hard value). |
| Camp cooking is host-owned | Optional `garden.cooking.recipes` is validated host config (1..8 recipes in config order; recipe ids trimmed 1..32; optional name 1..40; 1..4 trimmed unique ingredient ids with integer counts 1..99; optional resultItem default recipe id; optional `energy` integer 1..10000 requiring Garden energy; optional `sellPrice` integer 1..1e9 requiring Garden shipping; at least one of energy/sellPrice; result items unique and distinct from every crop id, seed and harvest item; ingredients cannot include the recipe's own result). Malformed config fails startup under `world-host: garden cooking for <worldId> ...`. Clients never send ingredient counts, prices, stamina gains or recipe results: `cook { recipeId }` re-checks the joined player, recipe (`invalid_recipe`, `unknown_recipe`) and every ingredient stack (`missing_ingredients`) before consuming any stack, and `eat { item }` requires an owned dish (`unknown_meal`, `meal_not_owned`), enabled Garden energy (`energy_not_configured`), an edible recipe (`meal_no_energy`) and stamina below maximum (`energy_full`) before consuming one dish and restoring `min(energy, max - current)`. Both mutate all-or-nothing and emit read-only `garden:cooked`/`garden:ate` events; clients cannot choose a different result, amount, price or restore beyond the configured recipe and current maximum. Dishes are ordinary host-local inventory entries (same persistence/exclusion as inventory; no new save field, manifest `gameplay`, `/worlds` signed data or portal/export data); `/worlds.cooking` is unsigned convenience. `ship` accepts a dish only at its host-configured recipe `sellPrice` through the normal shipping checks and host day rollover. Cooking affects only host-local soft inventory/stamina/coins. |
| Environment is host-owned | Optional world `environment` is validated host config (`dayLengthSeconds` 1..86400 default 600; weather `lengthSeconds` 1..86400 default 60; 1..8 cycle entries with unique id/name ≤32 chars, `energyRegenMultiplier` 0..4 default 1, `cropGrowthMultiplier` 0.25..4 default 1 and `watersCrops` boolean default false). Time of day, phase/darkness, weather and its next-weather forecast are pure functions of the host wall clock; clients receive them read-only in `world:interest.environment` and `/worlds.environment` is unsigned convenience like `season`. Weather's gameplay effects are host-computed: it scales Garden energy regeneration by `energyRegenMultiplier` (existing cap/rounding; all stored players) and freezes a planted crop's growth duration using the planting-time `cropGrowthMultiplier` (stacked with any favored-season boost; old records fall back to the base); and while `watersCrops` is true the Garden tick sets dry crops `watered = true` for free (no water energy charge, claim touch or event; all plots/owners, online or offline). Clients cannot choose the weather, time, growth/regen factors or grant energy or watering; overlays/HUD/forecast and the reference client's 3D lighting (sun/sky/ambient values and lantern glow derived only from the host environment) are advisory presentation. Environment is not persisted, signed, exported, imported or carried through portals. |
| Garden energy is host-owned | Optional `garden.energy` costs are checked and deducted by the host on plant/water/harvest (including `interact`), capped at `max`, regenerated on ticks and validated as finite non-negative numbers in saves. Clients only receive `energy`/`energyMax` in interest; no command can set or grant energy. The only refill is the host-checked `rest {spotId}` command, which requires an authoritative position inside a host-configured rest spot's radius, enforces a per-session/per-spot cooldown (checked before `energy_full`), and restores at most `max`; the client cannot choose the amount or spoof its position. Spot ids/coordinates/radii/cooldowns are host config exposed in `/worlds.restSpots` (not signed and not portal data), and cooldowns are ephemeral. Energy is host-local, excluded from soft exports/imports and portals, and not hard value. |
| Coins are host-owned | Optional world `coins` is validated config (`{ starting?: integer 0..1000000000 }`, default 0; non-object/invalid fails startup), and coin fields are only accepted when it is configured: quest `reward.coins` and trade `give.coins`/`receive.coins` are integers 1..1e9 (else `world-host: npc "<id>" ...` fails startup). Balances live per player in optional host-local `StoredPlayer.coins` (integer 0..1e9, validated on load, old saves load, persisted, excluded from soft exports/imports/portals; absent = configured starting; additions clamp at 1e9; never negative). Only the host moves balances: successful quest completions (including repeatable cycles) and successful trades (after all eligibility, stock, item and coin checks) add or subtract coins; failures mutate nothing. Clients cannot set, credit, debit or export balances, price trades or claim rewards, and `self.coins` is read-only interest data exposed only for coin-enabled worlds. Coin values affect only host-local soft state, not hard value. |
| NPC trades are host-owned | Optional NPC `trades` are validated host config (1..8 per talkable NPC; unique id ≤32/label ≤60 chars; give items 1..4 entries and receive items 1..4 entries/keys ≤32 chars with integer counts 1..1000; receive tools 1..4 unique ids naming configured world tools; at least one receive kind; optional per-player `stock` integer 1..1000). Clients never send prices, rewards, stock or state: `trade { npcId, tradeId }` is re-checked host-side for authoritative range (2.5 m), current tool ownership (`trade_already_owned`), stock (`trade_out_of_stock` when the player's persisted count for a stocked trade is at its limit), sufficient give inventory (`trade_cannot_afford`) and sufficient coins for `give.coins` (`trade_not_enough_coins`), in that order, with no mutation on failure; there is no mute gate or extra cooldown (command idempotency still applies). Success consumes give items, adds receive items, grants only configured tools into `StoredPlayer.tools`, and increments the player's count by 1 for stocked trades only (never above `stock`); dialogue cursors/cooldowns, energy, claims and quests are untouched. Inventory/tools and the per-player host-local `StoredPlayer.tradeCounts` (npcId→tradeId→integer 0..1000, optional, validated on load, persisted, excluded from exports/imports/portals) are host-owned; a modified client cannot reset counts, buy beyond stock or choose prices. `world:interest.npcs[].trades[].remaining` is read-only per-observer data for stocked trades (absent for unlimited trades); clients never use it to authorize a purchase. Trades add no manifest fields; item-only trades repeat up to their stock (unlimited when omitted), tool trades are refused once owned. |
| Quests are host-owned | Optional NPC quests are validated host config (1..4 per NPC, bounded ids/titles/items/counts, reward items ≤8, energy rewards only when the Garden enables energy and clamped to its max, every quest referenced by accept and complete tree choices, each choice effect naming an existing quest on that NPC). A quest `need` is either legacy `{ item, count }` or a multi-objective `{ items: Record<item, count> }` (1..4 stacks, trimmed unique keys, integer counts 1..1000; forms not combinable); both resolve host-side to ordered stacks. A quest may declare a prerequisite `requires { npcId, questId }` referencing a quest on an NPC in the same world; references and the dependency graph are validated at startup (unknown NPC/quest and any self/cycle fail startup), so chains cannot loop. A quest may also declare `repeatable: true` (optional boolean, validated host config): a done repeatable quest can be accepted again (`done → active`, validated host-side, emitting the normal accepted event) and completed again with fresh rewards each cycle; no counter or new save state exists beyond the existing `active`/`done` status. Clients never send quest state, rewards or node targets: only a host-validated tree choice can accept/complete a quest. An accept activates only from no stored status, or from `done` on a repeatable quest; every activating accept (including a repeatable re-accept) requires a configured prerequisite to be `done` for that player (otherwise `quest_locked` with no mutation). Accepting an already-active quest, or a done non-repeatable quest, is an idempotent no-op with no event. Quest config may also set `timeLimitSeconds` (optional integer 1..86400; validated host config). Accepting a timed quest records a per-player host-local timer in `StoredPlayer.questAcceptedAt` (`npcId → questId → epoch seconds`, optional/validated finite 0..1e15, excluded from soft exports/imports/portals; repeatable re-accept overwrites it, completion/expiry delete it). On every host tick (before interest) each stored player's active timed quest with `now >= acceptedAt + timeLimitSeconds` loses its status/timer and broadcasts a `quest` event with `status: "expired"` (no rewards/inventory/energy/tool/claim/dialogue changes; idempotent; offline players included); overdue hand-ins fail `quest_expired` before item checks/cooldown with no mutation; clients cannot start, extend, reset or clear timers and the expiry clock is the host's. Quest config may also set `steps` (optional ordered 1..7 intermediate hand-ins, each `{ need, reward?, line? }`: `need` follows the single/multi-item rules, optional `reward` follows the same validated reward rules as the final reward, optional `line` is trimmed text ≤280 chars; validated host config). Intermediate progress is tracked per player in host-local `StoredPlayer.questSteps` (`npcId → questId → integer 0..7`, optional/validated, excluded from soft exports/imports/portals); activating accepts, completions and expiries delete it so every cycle starts at step 1, and idempotent accepts leave it untouched. A hand-in is checked against the CURRENT requirement (next intermediate step while any remain, else the final `need`): an intermediate hand-in consumes only that step's stacks, increments progress, and grants only that step's configured `reward` (none when omitted; same item/energy/tool/coin grant and clamping as a completion reward) while keeping the quest active with any timed deadline unchanged; it broadcasts a `quest` event with `status: "progress"` plus host-derived `step`/`stepCount`, and when the step configures `line` the host uses that text as the `npc:talk` line and talk result `line` instead of the destination node's text while `nodeId`, stored active node and choices still follow the configured destination node. Only the final `need` hand-in grants the final reward and marks the quest done. Clients cannot select, alter or skip step rewards/lines, only host-validated tree choices hand in, and failed/expired/cooldown hand-ins grant nothing. Clients cannot skip, reorder, replay or complete steps — only host-validated tree choices can hand in, short current steps fail `quest_not_ready`, choice filtering uses the current step, and interest exposes the current step's need read-only plus `step`/`stepCount` only on active stepped rows (done stepped rows show the final `need` and omit step fields). Completion requires an `active` status and **every** required stack of the current hand-in in authoritative inventory (all-or-nothing: partial sets are refused with `quest_not_ready`), consumes all required stacks and grants rewards host-side (items, clamped energy, deduped tools and, when configured, clamped coins); and eligibility/cooldown are checked before any mutation (failed, locked or rate-limited hand-ins consume nothing and do not advance the node). Interest exposes single-stack quests with the legacy `item`/`count`/`have` fields and multi-stack quests with read-only `items: [{ item, count, have }]` instead; repeatable quests additionally expose read-only `repeatable: true` (omitted otherwise); clients never use those rows to authorize completion. Quest status is per-player, persisted host-locally in `StoredPlayer.quests`, excluded from soft exports/imports and portals, and exposed only as read-only `world:interest.self.quests` tracker rows and `quest` events. Rewards affect only host-local inventory and energy (soft state, not hard value). |
| Crop pests are host-owned | Optional `garden.pests` is validated host config (`afterSeconds` integer 1..86400 default 10; optional `weather` array of 1..8 unique configured weather ids, requiring environment weather). The garden tick deterministically gives each crop at most one pest once its planted age reaches `afterSeconds` (and the host-clock weather matches when filtered), persisting optional `pest`/`readyAt` timestamps on the crop record (validated on load; old crops load; `/worlds`/manifests/exports gain nothing). While `pest` is set, host-side stage/readiness calculations freeze at the pest timestamp and direct `harvest` is refused with `pests_present` before energy/mutation; `interact` clears the pest for free only for players with harvest permission (owner/co-owner/trusted), shifting `readyAt` by the paused duration and deleting `pest`; cleared crops never respawn. Clients only receive read-only `plots[].crop.pest: true`/frozen `stage` and the `garden:pests`/`garden:pests-cleared` events; they cannot spawn, clear or bypass pests or manipulate timestamps. |
| Garden seasons are host-owned | Optional `garden.seasons` is validated host config (1..8 seasons, unique ids/names, favored crop from the Garden crop list, multiplier 0.25..4, length 1..86400 s); it is derived from the host wall clock, never from client input. Plant growth duration is frozen host-side from the planting season, harvest bonus is computed host-side from the harvest-time season, and `plant`/`harvest` results and `garden:harvested` data keep their existing shapes. Clients only receive `season` in interest; `/worlds.seasons` is unsigned convenience like `energy`/`restSpots`. Seasons are not persisted, signed, or exported/imported, and the harvest bonus only affects host-local Garden inventory (not hard value). |
| Server-authoritative movement/action | The reference client sends `walk` input intents; the host runs the shared `CharacterController` over the XZ collision layout from signed manifest `gameplay` (`boxes`/`circles`, radius 0.38) with ≤1/60 s substeps, grounded-only jump/gravity and flat-ground landing, clears input unrefreshed for >4 ticks, and broadcasts accepted `x`/`z`/`yaw`/`y` in interest. A legacy absolute `move` command is disabled by default (`legacy_move_disabled`); a host can opt in with `allowLegacyMove: true` (bounds/step clamp + collision still apply). Host checks ownership/timing and owns inventory/claim state. `interact` is range-checked against the plot rectangle and re-validates ownership/role/state; successful actions emit generic `player:action` (`from`, `action`, `plotId?`) plus Garden events for remote `Use` replay. Client prediction/visuals are advisory. |

## What a host can still do

The host is the authority for its shard. That is the v0 trust assumption, not a bug being hidden.

- **Reshape soft state:** give itself or a friend crops, inventory, energy, names, relationships or claims, or alter history.
- **Run modified code while claiming the same ruleset hash.** The hash is a declaration; code equivalence needs
  attestation or reputation. Nothing on-chain or in the kernel proves what binary executed.
- **Censor, kick, shadow-modify or blackhole players**, or stop serving. Host choice and exit are the mitigation.
- **Select which trusted sources it accepts** and which exports it imports. Target policy is configuration, not
  consensus.
- **Fabricate soft exports** for players on its own shard, because it controls their source state and signs as source.
  This is why exports are non-transferable and carry no hard value.
- **Lie in offers** (name, capacity, features, player count), publish stale/misleading manifests, or run many hosts.
  Discovery/ranking/reputation is the next layer; do not treat an unverified offer as trustworthy.
- **Curate `/directory` listings.** The seed directory is convenience only; manifests are still verified by clients and
  listing a peer in `directoryPeerUrls` never grants portal/import trust.
- **Choose or fabricate scenery.** `/worlds` scene props are unsigned host-local decoration; a host (or a tamperer of
  that HTTP response) can change which Baku props appear or where. This is visual only: the client's allowlist limits
  assets to known GLBs, no collision is derived from props, and signed gameplay/collision remain authoritative. Do not
  treat scenery as a map/obstacle oracle; use the signed `manifest.gameplay.collision` for movement.
- **Move, hide or invent NPCs, choose what they say and when they work.** Routes, schedules, activity labels,
  dialogue lines and contextual dialogue rules are operator config outside the signed manifest `gameplay` descriptor,
  and the host can teleport, omit or change NPCs at will (including arbitrary segment resets). Clients cannot drive NPCs,
  pick their schedule, choose a dialogue rule or inject dialogue text (talk only selects a configured line from the
  host-chosen pool), but NPC positions/activities/events are presentation, not trust or anti-cheat evidence; do not
  settle quests, rewards or hard value from unauthenticated client-side dialogue.
- **Collude with players, use bots, or fake participation logs.** No fraud proof is generated by this layer.
- **Issue a portal ticket for an unwilling player?** No: it needs that player's consent signature. It can refuse to
  issue one, or issue a ticket to a different target the player signed for. A third party who obtains a ticket cannot
  consume it at the target without a fresh kind-27000 `portal-accept` proof from that player's key.
- **Replay an export on a different target** unless that target enforces its own nonce/export ledger; v0 reference
  hosts do, but another implementation may not.

## Authentication: what is enforced, what remains

**Now enforced:**

- A Colyseus join must carry an `auth` kind-27000 event signed by the claimed player key, scoped to the host, world
  and shard, with a random nonce and short expiry. The proof id is consumed and flushed before the session exists.
  Commands are then bound to that session's authenticated pubkey; a client cannot send a command labelled as another
  player.
- `/portals/accept`, `/exports` and `/imports` each require a fresh player session proof (or a configured+correct admin
  token for exports/imports only). `/portals/accept` never allows an admin bypass.
- Used proof ids are persisted alongside portal nonces and export ids, so replay is refused across requests and normal
  restarts. Auth stops being accepted after the proof expires (lifetime ≤300 s; browser uses 120 s).
- A stolen portal ticket alone is no longer enough: the target also requires the player's `portal-accept` proof and a
  separate `join` proof.
- Portal consent is now a player-signed kind-27000 Nostr event, so NIP-07/passkey signers can travel without exposing
  or requiring a raw local key. The source verifies the event before co-signing; the target verifies it inside the
  ticket; legacy raw signatures remain accepted for compatibility.

**Still missing / limitations:**

- The gameweb account UX now supports passkey, local-key, recovery-key and browser-extension (NIP-07) sign-in; hosts
  authenticate with kind-27000 proofs and do not need NIP-42. Still missing: account-level revocation/rate limiting and
  explicit relay/NIP-42 auth for social writes where a relay requires it.
- `/portals/issue` is protected by the player's consent event, not by a session proof. The target's accept auth
  keeps a stolen ticket from being consumed, but issuing is not bound to an authenticated caller.
- Admin tokens are shared operator secrets, not player identities. Rate limiting, proof-request throttling, key
  revocation/rotation for players, device/session management and abuse handling are not implemented.
- Commands are not individually signed; their identity is the authenticated room session. Moving a command to another
  transport/offline relay would need per-command signatures.
- The join and portal ticket are separate single-use proofs; a ticket id is not cryptographically bound into the join.
- Host moderation is an admin-token MVP: bans/mutes are host-wide and persistent, and players can file host-local
  reports (`/social/reports`) that an operator resolves via `/reports/:id/resolve` or `/lab/moderation`. There are
  still no player moderator roles, audit log, appeals, or cross-host moderation lists. A compromised `adminToken` can
  ban/mute/kick anyone and read/resolve reports; keep it server-side. Report reason/detail and resolution notes are
  player/operator-supplied text rendered as plain text; treat them as untrusted content (for example social
  engineering or false accusations), not instructions.
- The **host-local** social layer adds private friend requests, directed blocks, groups/towns with roles, and reports
  in `social.json`. "Private" means not shown to other players: the host stores the graph and report text in plaintext,
  group members/roles are visible to the group, open groups are visible to every player in the world, and an operator or
  anyone with host disk access can read friend lists. Open group creation is capped at 20 owned groups per player and
  100 members including pending invites, but an attacker can still create many identities. Friend requests and report
  filing are capped per sender (100 outgoing requests, 20 open reports) and blocks hide who blocked whom, but there is
  no rate limiting, spam filtering or cross-host sync.
- Report resolution is not atomic: moderation is saved before the report is marked resolved. If the report save fails,
  the moderation change may already be applied while the report stays open for retry (`503 report_not_durable`); a
  retry re-applies the same action. An operator UI must not treat the report list as an audit log.
- "Friends" in the world lab's **Friends & safety** panel are **mutual public NIP-02 follows**; mutes use the private
  NIP-51 mute list. Public follows reveal the social graph to relay readers. The host-local friend list above does not
  make those Nostr follows private and is not portable across hosts.

**Do not treat this host as hardened production infrastructure yet.** For a public launch, add real login/recovery and
revocation, rate limits and monitoring, and decide whether to bind ticket ids into joins.

## Threat scenarios and current posture

| Scenario | v0 posture |
| --- | --- |
| Player edits an export payload to add currency/items | Payload hash/signature fail; value-class validation rejects hard/IOU/reputation; target requires trusted source. |
| Player copies a soft export to another same-ruleset host | Allowed by design; copy is non-transferable and carries no claims. Target must choose an explicit mode. |
| Player replays a portal ticket, export id or auth proof | Target's persisted ledger rejects (`portal_nonce_replayed` / `export_replayed` / `auth_replayed`). Auth proofs are also expiry-bounded. |
| A third party steals a portal ticket | Replay/accept requires the player's fresh `portal-accept` proof; the ticket is not a bearer credential. |
| A client joins claiming someone else's pubkey | Join requires a fresh kind-27000 proof signed by that key; missing/invalid/replayed proof fails. |
| Host mints soft money then sells it for hard currency | **Forbidden invariant.** Soft must have no exit. If a host issues an exit-capable item, it must be an IOU or a registry-issued hard asset, with issuer/bond terms. v0 implements no such exit. |
| Host changes a rule to benefit itself | New ruleset hash = separate namespace; other hosts/players need to accept that hash. Same hash still does not prove code. |
| Source host key stolen | Attacker can sign manifests/offers/tickets/exports as that host. Rotate with the old key or revoke; trusted peers/players must drop old manifest. Losing the old key means you must restart trust explicitly. |
| Target host lies about accepting a portal | It simply does not accept; the player cannot force entry. Portal is consent from both sides. |
| Sybil hosts/players farm reputation | No reputation system in v0. Later Trustgraphs (or equivalent) can weight graph inputs; inputs still need truth. |
| Speedhack/teleport/aimbot on a fair host | Host-side bounds/step checks, authority, and game-specific anti-cheat. The protocol does not stop a modified host. |
| Host fabricates a play log to claim rewards | Possible; WAVS/operators verify computation over the inputs, not the truth of inputs. Use client-signed receipts, witnesses, TEE, bonds or restrict rewards to verifiable events. |
| Player PII/data handling | Avoid putting sensitive data in snapshots/chat. Chat is ephemeral broadcast in v0; snapshots include pubkeys, names and profile/inventory. Offers/manifests are meant to be public. |

## Where the optional layers belong

Do not combine these into a subconscious “trustless MMO stack.” Each proves or enforces a different sentence.

| Layer | Appropriate job | What it does not solve |
| --- | --- | --- |
| On-chain/L2 assets, bonds, marketplace | Ownership/transfer, host cannot mint hard value, bond-backed disputes, creator/host payout rails | Fairness of soft gameplay, who really played, host code correctness |
| TEE-attested host | “This process ran the expected binary/measurement,” confidential or stateful execution; host attestation | Fairness, collusion, input fabrication, hardware/attestation trust |
| WAVS | Multi-operator deterministic off-chain computation + on-chain settlement for epochs/payouts/rewards/rent | Realtime MMO state, non-deterministic dialogue, input truth |
| ZK | Narrow mathematical claims (e.g. a reward calculation, private withdrawal, valid trade settlement) | Realtime game simulation, true inputs, game design fairness |
| Trustgraphs | Deterministic graph programs over committed records for Sybil/collusion resistance, host/player trust scoring, juries, allocation proofs | Speedhacks, modified server code, fabricated facts, bad seed/governance choice |
| Scripts/rules + Jev/LLM NPCs | Story/schedules/utility decisions live in server-owned scripts; Jev for bounded typed decisions; LLM for capped dialogue/reflection | Authority or value. LLM output must never directly mutate crops/inventory/currency/quest state. |

A realistic later stack for **value and accountability**:

1. hard assets/currency on an L2 or shared registry; hosts only read ownership;
2. optional host bond and reputation/Trustgraphs for discovery and disputes;
3. TEE-attested hosts for premium worlds once “the host ran the right code” is a real claim to make;
4. WAVS or a simpler operator set for deterministic season/reward settlement with independently verifiable inputs;
5. ZK only for narrow high-value claims where the circuit is tractable.

Input truth remains the hard problem: if a host controls the input log, validators can faithfully verify a fabricated
history. Fixes are client-signed actions/receipts, independent witnesses, TEE, bonds/slashing and limits on what can
be rewarded.

## Soft/hard policy checklist for the next layer

Before shipping any token, item, currency or redeemable thing:

- [ ] Can a host create it? If yes, it cannot be hard value or have an on-chain exit.
- [ ] Can soft A buy/sell/trade into an item with an exit? If yes, A is not soft; relabel or redesign.
- [ ] Does an off-chain item have an on-chain sale path? Then it is an IOU or registry-backed asset; document issuer,
      reserve/bond, redemption and dispute semantics.
- [ ] Can an export/portal carry it? Both envelopes must structurally reject it; tests must cover nested/bridged paths.
- [ ] Is the launch explicitly **not** a token/speculation design? The v0 plan says yes; keep that line until the
      economic design is deliberate.

## Residual risks / next security work

- Add account revocation/rate limits (NIP-07/passkey/local/recovery-key login UX exists), relay/NIP-42 auth for social
  writes if required, and consider binding portal ticket ids into the target join.
- Add rate limits/abuse controls for social writes and report filing, report retention/audit and operator monitoring
  (including appeals and player moderator roles), and keep admin tokens out of client bundles.
- Decide whether host-local social state should ever be portable (for example user-consented export) and how
  cross-host block/mute/moderation signals would be trusted; today it is deliberately host-local.
- The gameplay transport is still partial: the reference client's `walk` input intents are host-simulated by the shared
  `CharacterController` (collision, speed/acceleration, grounded-only jump, substeps, stale-input stop) and `y` is
  broadcast; `interact` is range-checked and generic `player:action` events drive remote `Use` only after host
  acceptance. The legacy absolute `move` command is **disabled by default**; a host may explicitly set
  `allowLegacyMove: true` for old clients/tests, in which case it retains bounds/step/collision clamping and a modified
  client could request targets within that envelope via `move`. Neither mode lets a client pass collision, exceed its
  allowance, interact from out of range or advance a plot without permission checks. Interaction range, collision layout and spawn are validated host
  config (≤256 collision entries per kind; spawn within bounds) and are carried in the signed manifest `gameplay`
  descriptor. The kernel treats `gameplay` as opaque JSON: it is covered by the manifest signature/hash (tampering fails
  `manifest_bad_signature`), but `verifyManifest` does not schema-validate it; verifiers should validate the schema
  before using it, and `/worlds` convenience fields are unsigned so clients should prefer the manifest copy. Portals do
  not carry gameplay data; each host enforces its own signed rules. Remote avatars infer Walk/Run/Jump from interest
  samples plus interpolation; host tick rate bounds update frequency. Vertical state is ephemeral and flat-ground only.
  Garden energy is host-local soft state: a host enforces its own config, pool and regen, and the value is persisted
  locally but not portable/exported; clients cannot spend or grant energy without a valid command, and the client HUD
  is advisory. Rest refills are governed by host-configured spots and `/worlds.restSpots` is unsigned convenience like
  `scene`/`energy`; a modified client can only send `rest {spotId}` and the host re-checks range, cooldown and fullness
  against its own player state, never trusting client position or an energy delta. Cooldowns are per session and are
  intentionally lost on reconnect/restart; a reconnecting player could rest immediately again, which only affects
  host-local soft stamina. Host NPC positions, activities and dialogue come solely from host interest/events; client
  interpolation/animation is cosmetic. NPC routes/schedules/limits/dialogue are validated host config (≤32 NPCs, ≤128
  points, speed ≤20, avatar `wren`/`gardener`/`merchant`/`dog`/`hen`/`cow`/`sheep`, 1..16 lines of ≤280 chars, ≤8 dialogue rules with
  `activity`/`hasItem` ≤64 chars, `minCount` 1..1,000,000 and energy bounds 0..10000, ≤16 contiguous schedule segments
  with cycle ≤86400 s and activity ≤64 chars, optional dialogueTree ≤16 nodes with ≤4 choices each, ids ≤32 chars,
  text ≤280 chars, labels ≤60 chars, valid `next`/`start`, not combined with line rules, optional world-level
  `filterDialogueChoices` boolean (default false), optional quests ≤4 with
  bounded ids/titles/items/counts (legacy single item or 1..4-stack `items`, forms exclusive) and item/energy/tool
  rewards (energy only when the Garden enables it), covered by
  accept/complete choices, optional single prerequisite `{ npcId, questId }` each ≤32 chars referencing a quest on an
  NPC in the same world with an acyclic graph), Garden seasons are valid config (≤8 seasons, id/name ≤32 chars,
  favored crop from the world's crop list, growthMultiplier 0.25..4, lengthSeconds 1..86400, otherwise startup fails),
  and environment is validated config (dayLengthSeconds 1..86400, weather lengthSeconds 1..86400, 1..8 entries with
  id/name ≤32 chars, energyRegenMultiplier 0..4, cropGrowthMultiplier 0.25..4 and watersCrops boolean, otherwise startup fails), and world tools are validated config
  (1..8 entries, id ≤32 and name ≤40 chars, four fixed effects, discount value >0..10000, harvestBonus integer 1..10;
  quest reward.tools 1..8 unique ids must name configured tools), and NPC trades are validated config (≤8 per talkable
  NPC, bounded ids/labels/items/counts, receive tools naming configured world tools, at least one receive kind)
  but are not carried in the signed manifest or portals; NPC state, per-player pool cursors, dialogue-tree active nodes
  and the 250 ms talk cooldown are ephemeral. Dialogue rules use host-owned inventory/energy state only; the client
  cannot force a rule. Dialogue trees offer only configured lines/choices; quest effects are host-validated choice
  metadata and the active node is per session, so a reconnecting player restarts at the tree root. With
  `filterDialogueChoices`, choices that cannot currently succeed are additionally hidden host-side from the talk
  result/event using authoritative state, and their direct ids are rejected as `unknown_dialogue_choice`. Quest progress is
  host-local and per player, so it does not follow a player across portals or exports; a modified client can only
  choose configured replies, and the host re-checks quest status, prerequisites and inventory and applies rewards
  itself. Single-prerequisite chains (including cross-NPC chains within one world) are supported and acyclic by
  validation; multi-objective fetch quests (several item stacks, all-or-nothing hand-in) and timed or sequential quests
  (host-clock deadlines with expiry events; ordered intermediate hand-ins with host-owned progress, optional per-step
  rewards and step lines) are supported, but there is no branching or random quest objective, quest reward beyond
  inventory/energy/tools/coins, or client-side quest state (repeatable, timed and sequential quests reuse the host
  status map plus host-owned acceptance-timer and step-progress maps). Legacy Garden
  seasons are derived from the host wall clock, not persisted or client-settable; they are host-local and are not
  carried through portals. A modified client cannot choose the season or claim the growth/harvest bonus: the host
  recomputes both from its own clock and persisted crop record, and the bonus is only extra host-local inventory.
  Seasons are optional; a Garden may instead use the per-world shared day calendar (host-owned `calendar.anchor`/day
  index, daily deterministic clear/rain roll, host-computed watered-night growth and season checks). The calendar is
  per-host, not synchronized across hosts, and the host owns the date/weather/crop table, so a modified client cannot
  set the date, choose a crop's season, advance growth without a watered night, plant without a seed item, or forge a
  shipment price/count; `ship` re-checks pocket inventory, the host-clock cutoff and the configured sell price, and
  payout happens only at the host day rollover. The client's seed selector, tilled rows and shipping card are
  presentation derived from host data. Tilling/day/shipment state is host-local and excluded from exports/portals.
  Environment (day/night phase, weather and next-weather forecast) is a fixed wall-clock cycle for legacy worlds; in a
  calendar Garden the shared day clock and daily weather supersede it: no cloud/rain physics, cross-host
  calendar or weather effects beyond the host-computed energy-regeneration multiplier, planting-time crop-growth
  multiplier, free rain auto-watering of dry crops and optional deterministic host-timed crop pests (`afterSeconds`
  plus optional weather filter; freeze growth until cleared). The client's darkness/rain overlays, HUD and 3D lighting
  (sun/sky/ambient colour and intensity plus lantern glow, derived purely from host environment data) are presentation
  only; the host owns the effective
  regen/growth rates and the state, so a modified client cannot change weather, time, regen, growth or energy. Tools are only obtainable through host-validated quest completions or trades and are not
  portable; their costs/bonuses are host-computed, and a modified client cannot claim an unowned tool, bypass a cost or
  inflate a harvest. Barter trades are host-configured and host-validated (authoritative range, inventory, ownership,
  per-player stock in `StoredPlayer.tradeCounts`) and coin transfers (host-local `StoredPlayer.coins`, validated and
  clamped, excluded from exports/portals); clients cannot set prices/rewards/stock/balances or grant tools or coins.
  There is no general shop UI or hard-value currency; per-player stock limits, coin balances and tool durability (`uses`,
  host-owned `StoredPlayer.toolUses` charges) are host-side, and tool switching is opt-in (`toolMode: "equip"`,
  host-validated `equipTool`) and the demo worlds remain `stack` (demo tools are unlimited; the current demo enables 30
  starting coins for seeds and shipping, while coin-free configs still work).
  Schedules are fixed cycles and their segment resets can teleport an NPC; optional needs-driven utility NPCs are
  deterministic, bounded host state (weather/day-night modifiers and player-presence preferences are host config, with
  presence derived from authoritative player positions at the activity route start; need values persist in the validated
  host save and are exposed read-only for the HUD; optional seeded random utility weighting is host-owned config with a
  persisted draw counter; optional host-owned NPC–NPC crowd separation and connected-player avoidance/replanning exist;
  no per-player identity weighting, LLM/decision provider, moving-platform/other dynamic-obstacle replanning or behaviour
  trees) and their activity labels are host-config text, not trust signals;
  clients must not infer
  server trust from activity labels. `talk` is muted-player-gated and broadcasts only configured text to all clients;
  it is not an authenticated player message and must not be trusted for value/quest settlement without host state
  checks. Do not treat client-side prediction/animation as anti-cheat evidence.
- The `/lab/world` browser client now verifies manifest signatures, expiry and server/world binding before using
  `manifest.gameplay`; tampered/expired worlds are dropped and unverified joins/targets refused. Browser session-proof and
  portal-consent templates plus command envelopes now come from the shared framework (signed by the app's signer), so
  there is one field-order/tag definition rather than app-local copies. After an unexpected disconnect the client shows a
  reconnect notice, probes `/worlds` and re-runs the normal signed join for the same selected host/world; reconnect does
  not bypass host auth or manifest verification (it reuses the previously verified world entry, so a changed host
  ruleset/config requires refreshing discovery). Persisted state restored after a restart is host snapshot state, not
  client-supplied.
- Add automatic manifest refresh/rotation with a rotation record and old-key trust window.
- Kind-37025 relay ingest/scope/publication and host `offerRelayUrls`/`directoryRelayUrls` are implemented in the repo;
  production relays still need redeployment, and global ranking/moderation of offers is not built. Relay-discovered
  offers are verified (Nostr event, manifest, expiry) and are discovery only, never portal trust. Session proofs are
  never published.
- Harden persistence for horizontal scaling (Postgres/advisory locks), backups, audit logs and metrics.
- Define hard-asset registry/provider contracts and IOU rules before any value-bearing launch.
- Choose a concrete execution-trust mechanism only when a specific risk justifies it; add tests for that claim.
