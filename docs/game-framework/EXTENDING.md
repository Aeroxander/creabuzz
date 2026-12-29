# Extending the framework

This page is for the next layer: a different world, a farm game, a portable profile/social layer, hard assets, trust
providers or NPC intelligence. The kernel is intentionally small; most of these are **optional modules**, not new
core primitives.

Read [PROTOCOL.md](PROTOCOL.md) and [THREAT_MODEL.md](THREAT_MODEL.md) first. The scope guardrail still holds: do not
build all nine missing framework pieces at once. Add one layer when a concrete world/claim needs it, with tests.

## 1. Add a feature module to a world

The protocol has no claims, plots, crops, social features or NPCs. The reference service's Garden uses a
`WorldFeatureModule<WorldSave>` registered only for Garden; the Plaza registers none. Core commands (`move`, `chat`,
`emote`) are ordinary handlers on `CommandRouter`.

```ts
import type { CommandEnvelope } from "@creaton/game-framework";
import type { CommandResult, FeatureContext, WorldFeatureModule } from "@creaton/game-world-sdk";

export function createGalleryModule(): WorldFeatureModule<MyWorldSave> {
  return {
    id: "gallery",
    onJoin(ctx, player) { /* optional */ },
    onTick(ctx, dtSeconds) { /* optional, keep bounded */ },
    onCommand(ctx, command) {
      if (command.type !== "frame") return undefined; // let the router/next module handle it
      // Validate command.payload fully, check permissions, mutate ctx.state, ctx.emit(...)
      return { ok: true, result: { framed: true } };
    },
  };
}
```

- Register the module in your host/runtime (`FeatureRegistry.register`). Modules are ordered; the first non-`undefined`
  command result wins. All modules receive join/leave/tick hooks. The reference runtime serializes commands in arrival
  order, so your `onCommand` never runs concurrently with another command on the same runtime and can own the
  idempotency check/apply/cache-write step without an extra lock.
- The reference runtime routes unknown command types to `FeatureRegistry.command` through `CommandRouter.setFallback`,
  so module commands still get envelope validation, identity checks and the same per-player idempotency cache.
  **Return `undefined` for commands you do not own**; returning success for unknown commands would poison the cache.
- `onTick` is synchronous by contract and runs for every module before movement and interest snapshots. Do not return
  a promise or defer state changes to fire-and-forget work; do deferred work on the next ordered tick. It is for small,
  bounded work: do not scan the whole world per player per tick; use the [`InterestGrid`](../../packages/game-world-sdk/src/interest.ts)
  for proximity work.
- Test custom rules through the deterministic seam rather than by sleeping: `WorldRuntime.createWithStore` accepts an
  in-memory `RuntimeStore`, an injected `now` clock and `newId`, and `advance(dtMs)`/`settle()` make tick + auto-save
  ordering explicit. The reference simulator under [`services/world-rooms/sim`](../../services/world-rooms/README.md#deterministic-simulation-dst)
  is a worked example with replay, restart and fault injection.
- Modules own their persisted fields. Add them to the world snapshot with a schema/version and a validator; the runtime's
  `validateWorldSave` is structural and will need to know about them. A ruleset change/new schema version should start a
  new world namespace, not silently reinterpret old state.
- Claims are a good example of what stays out of the kernel: fixed rectangles, explicit owner checks, overlap checks,
  idempotent commands, no claim export. The Garden implementation is in [`packages/game-mmorpg/src/garden.ts`](../../packages/game-mmorpg/src/garden.ts).
  A future co-op towns layer should add claim lifecycle (inactivity/reclaim, transfer, inherited roles, per-action
  permissions) **inside its module**, not in `@creaton/game-framework`. The optional
  [`@creaton/game-claims`](../../packages/game-claims) package now provides those pure primitives (role hierarchy,
  per-action permissions, transfer, owner exit/promotion, inactivity/absolute reclaim) and tests, and it is now
  integrated into Garden for claim ownership/roles/lifecycle. A full co-op town module (membership/invites/UI) is still
  future work.

## 2. Add a new world or game on the same protocol

A world is a persistent `worldId` plus one live shard in v0. Its host chooses:

- a `ruleset` (same hash needed for federation), including engine/engine-version/state-schema/asset-schema/economy-mode
  and canonical rules;
- a `roomType` and server-side runtime/modules;
- a manifest `name`, `features`, `shards`, `capacity` and business URL.

The protocol is engine-agnostic: a Godot, Unity, canvas or another web client can speak the same envelopes/room
messages. `one/game` is only the reference client. That portability does **not** mean maintaining parallel clients:
the cozy game has one primary client (currently One Game), and switching renderer would be a deliberate single-client
pivot with its own rebuild cost. The generic reference host (`services/world-rooms`) loads a genre package through the
`WorldHostAdapter` seam in `@creaton/game-world-sdk`. The farm
([`@creaton/game-mmorpg`](../../packages/game-mmorpg), which maps `kind: "plaza"` to a core-only world and
`kind: "garden"` to core + the optional garden module) and the minimal tag wall
([`@creaton/game-gallery`](../../packages/game-gallery)) are the two wired examples. To add a different genre, add a
new genre package implementing the adapter/runtime interface instead of adding genre flags to the kernel; the generic
CLI starts it with `--adapter <package>/host-adapter`, and the browser world SDK can discover and join it without
knowing the genre. See [FRAMEWORK_V1.md](FRAMEWORK_V1.md).

### Genre packages vs feature modules

- **Feature module:** one optional capability inside an existing runtime (`WorldFeatureModule` / `FeatureRegistry`),
  such as Garden/claims. It shares the host's tick and interest model.
- **Genre package:** its own host config, runtime/simulation and content over the generic SDK; the current example is
  `@creaton/game-mmorpg` (persistent-world MMORPG/farm: claims, NPCs, quests, trades, coins, seasons, environment).
  A genre package may need a different tick/input model.
- **One package per genre, built lazily — not a framework per genre.** Do not fork `@creaton/game-framework` or the
  world SDK. `game-fps` and `game-racing` are deliberately not pre-built: an FPS brings high-rate authoritative input,
  racing brings deterministic rollback/replay, and neither is provided by the current command/interest SDK. Build them
  when a real second world needs them.
- **Host adapter seam (in place):** `WorldHostAdapter`/`HostedWorldRuntime` in `@creaton/game-world-sdk` cover config
  resolution, manifest, runtime creation, world info, join/leave, commands, tick/flush, transfers, moderation and
  health. The host transport imports no genre package. One host process still loads one adapter; multi-genre
  composition would be a service-layer composite, not a transport change.

Federation compatibility is by ruleset hash. A modded world should use a new hash/world namespace; same-ruleset hosts
can later exchange soft state and portals. Do not assume asset portability across changed rulesets.

## 3. Portable soft profile and social layer

v0's reference soft map is deliberately small:

- `displayName` (string ≤40 chars)
- `inventory.<crop>` (finite non-negative integer counts)
- other imported profile keys (string keys ≤128 chars, JSON values) stored under `player.profile`

The generic importer returns a `SoftState = Record<string, JsonValue>` and only guarantees soft classification and
claim/land exclusion. The reference host additionally calls `validateSoftStateMap` and `applySoftState` from
[`packages/game-mmorpg/src/state.ts`](../../packages/game-mmorpg/src/state.ts). For a new schema:

1. bump `payload.schema`/`schemaVersion` in exports;
2. extend validation before consuming the export id (SDK `SoftImportOptions.validate`);
3. decide how each key maps onto local state for `new-character`, `visitor-snapshot`, `merge`;
4. keep claims/land and world-specific state out;
5. add round-trip, tamper, replay, conflict and cross-ruleset tests.

**Social/discovery layers.** The protocol defines Nostr keys, manifests and kind-37025 offers. The reference host adds a
**host-local** private social layer (`/social/*`): friend requests/friends, directed blocks, invite-only/open groups with
roles, player reports and admin resolution/moderation. It is stored in `social.json`, intentionally not portable
across hosts and not a Nostr standard. A future portable/Nostr social standard would add profile/follow/group records,
town/topic channels, invites and moderation policy. Keep the distinction: **Nostr is messages/directory/social
discovery, not spatial interest or authoritative world state.** Spatial proximity still comes from the host's grid;
Colyseus carries the hot state; Postgres is the durability path.

- Kind 37025 is registered in `buzz-core` (`KIND_WORLD_OFFER`, `ALL_KINDS`) and kind 27000 as the ephemeral
  `KIND_PLAYER_SESSION_PROOF`. Relay ingest/scope/public-publish for 37025 and host `offerRelayUrls`/`directoryRelayUrls`
  are implemented in the repo; production relays still need redeploying, and global ranking/moderation is not built.
- The reference host has a seed-host `GET /directory` (own + trusted manifests + lazily fetched `directoryPeerUrls` +
  verified relay offers) and the One Game lab lists/uses those entries. That is a stepping stone for local/known-peer
  discovery, **not** a public ranked directory.
- Do not treat offers as join credentials; they are signed advertisements.
- A portable profile should be an interface with a Nostr implementation and a local fallback. Host-local friend/group/
  report state does not follow the player today; decide with user consent and privacy rules before adding a portable
  social graph, and never copy world-specific relationships/claims implicitly.

## 4. Asset and inventory standard

Kernel seams: `AssetProvider` and `valueClass` (`soft`, `hard`, `reputation`, `IOU`) in
[`extensions.ts`](../../packages/game-framework/src/extensions.ts) / [`export.ts`](../../packages/game-framework/src/export.ts).
Nothing in v0 reads a chain.

**Content pipeline today:** `scripts/world-assets/spike` is the first reproducible Baku (headless Blender) pipeline:
Psychoscript generates an original tree, five turnip stages and a café set, exports GLB, renders previews/contact sheets
and validates them; `gameweb` `/lab/assets` loads the GLBs into One Game. It is procedural-only and static (no rigs,
animations, LODs, colliders or textures). `scripts/world-assets/nature` now adds a textured third-party CC0 pack: eight
curated Quaternius Stylized Nature MegaKit models (oak/pine trees, bush, flowering bush, flowers, grass, rock, mushroom)
are converted to GLBs with embedded 512px base-colour JPEG/PNG textures (`@gltf-transform/cli`), previewed in Baku,
validated and composed into the demo worlds through the shared `SCENE_ASSET_FILES` catalogue. The next asset steps are
converting Quaternius Ultimate Crops and KayKit interior/food props, choosing one coherent style, and adding manifest
fields/derived collision for LODs and animation clips. Raw pack downloads stay outside git.

When adding value:

- Hard currency/items/deeds come from a **shared registry/L2** the host cannot mint. The host reads ownership and
  validates use; it never holds the player's signing key. See the value tiers in [THREAT_MODEL.md](THREAT_MODEL.md).
- Hard assets never enter `ExportEnvelope`, `PortalTicket` or the soft map. Extend tests to prove a hard value cannot
  be smuggled through plain values or bridged through trades/redeemables.
- If an off-chain item can be sold for hard value, it is an **IOU** with issuer, reserve/bond, redemption and dispute
  terms — or it must be on the registry from issuance. Do not allow a soft→hard conversion path.
- Define asset IDs, ownership reads, use/consumption (escrow/lock) and transfer semantics separately from soft
  inventory counts. A host can grant a temporary local copy for play without granting ownership.
- Start with one hard asset class; don't put crops/turnips on-chain.

## 5. Trust, moderation and reputation

Kernel seams: `TrustProvider` (advisory scores with signals) and the existing host-vouch patterns in Play.
Trustgraphs is a pattern for deterministic graph programs over committed inputs with proofs of correct computation.
It is useful for Sybil/collusion resistance, host/player ranking, jury/allocation proofs and reward weighting; it does
not prove the inputs happened or prevent speedhacks.

A concrete first use: signed participation/portal receipts + host/player vouches + report outcomes → a seeded
Trustgraphs-style program → a host/player trust root; show raw counts and the graph, never ban from one score alone;
keep appeals and per-community inputs/seeds. Add proofs with the program when a community actually needs third-party
verification; an operator-computed trust score is still a trust assumption.

Moderation hooks: a feature module or host middleware can observe commands/events and reject/flag. v0 has no moderation
console, mute/ban persistence or appeals workflow; those are product surfaces to design, not kernel concerns.

## 6. NPCs: scripts, Jev and LLMs

The reference host now has a **route + schedule + contextual scripted-dialogue** NPC layer: each world's `npcs` config
supplies an `avatar` rig hint (`wren`, `gardener`, `merchant`, `dog`, `hen`, `cow`, `sheep`; the reference client maps its demo cast ids to the
original rigs guide→Wren, pip→Pip, bram→Bram, moss/tilly→Tilly, biscuit→dog, nutmeg→hen, clover→cow, poppy→sheep and draws players with `farmer.glb`, falling back
to the hint for other NPCs), waypoints, speed, `loop`, optional `dialogue` lines,
optional `dialogueRules` (activity/inventory/energy conditions selecting a line pool, first match else base), an
optional `dialogueTree` (branching nodes/text/choices, not combined with line rules) and an optional contiguous
`schedule` of timed `[from,to)` activity segments with per-segment routes (keyed by the persisted world clock, reset to
the segment start on a change).
The runtime path-finds the active routes once at creation with the shared `NavigationGrid`/`PathFollower`, advances them
deterministically on the tick, replicates every NPC (including its `activity`) in `world:interest.npcs` to all observers
and handles `talk {npcId}` by range-checking the authoritative pose and cycling the host-selected scripted pool (pool
changes restart at line 0), or by traversing a host-configured dialogue tree with validated `choiceId` replies. NPC
state/pool cursors/active tree nodes/cooldown are ephemeral, while quest status lives in `StoredPlayer.quests`;
schedules are fixed cycles (optional needs-driven utility AI exists as noted below), and there is no multi-step/cross-NPC
quest chain, timed objective, player-written text or model call yet. That is the concrete seam this section extends; anything below remains future
work.

Kernel seam: `NpcDecisionProvider` with bounded `facts`, `allowedActions`, server-chosen `seed` and optional dialogue.
Recommended layering (from the earlier design discussion):

1. story/schedule scripts — birthdays, festivals, shop hours, relationship thresholds, quests; deterministic/testable;
2. needs/utility — hunger, energy, work, social, weather, season; most choices need no model;
3. Jev/typed decision model — bounded ambiguous choices (which approved activity, gift appropriateness, warmth, festival
   participation), returning choices/scores/probabilities, not prose;
4. LLM — dialogue/diaries/rumors/reflection, called on conversation/reflection cadence, prompted with bounded facts and
   short memories, validated/capped, template fallback;
5. memory — structured facts + recent-event summaries, not the whole transcript.

Run shared NPC decisions **server-side**; browser Jev is for solo/offline/previews, not canonical shared NPC state.
Never let a model mutate crops, inventory, currency or quests directly. It proposes; a validated command (or server
script) changes state. Batch decisions, cache and fall back to rules; do not run per NPC per frame. WAVS exact-match
aggregation is a poor fit for live non-deterministic NPC dialogue; deterministic epoch settlement is a better fit.

**Candidate Jev alternative (later):** [`vllm-sr/mobius-1-flash`](https://huggingface.co/vllm-sr/mobius-1-flash) looks
promising as a small/fast typed-decision model; it can be hosted on a user's Windows GPU machine behind an API, so the
same `NpcDecisionProvider` seam could target Mobius if its API supports bounded typed decisions/scores. This is deferred
and not wired. Scripted NPCs/needs remain the default; any model provider stays server-side, bounded, cached and unable
to mutate state directly.

## 7. Execution proof, settlement and host accountability

Targeted use only, after a concrete claim exists:

- **TEE:** prove a premium host ran the expected binary; fast stateful execution; trust hardware/attestation. Does not
  prove fair inputs/collusion resistance.
- **WAVS:** deterministic epoch computation (rewards, rent, season settlement, host payout, marketplace fees) with an
  operator set, submitted on-chain. Not a realtime MMO runtime, and not a correctness proof of fabricated inputs.
- **ZK:** narrow claims (reward calculation, private withdrawal, trade validity), not “prove the whole MMO.”
- **On-chain contracts:** hard value, marketplace, bonds/slashing, payout execution.
- Host accountability evolves from reputation → bonds → TEE/attestation → operator-verified settlement, in order of
  need. Do not make all four prerequisites for a cozy prototype.

## 8. What follows a player between worlds (product promise)

| Thing | Follows in v0? | Mechanism / plan |
| --- | --- | --- |
| Identity pubkey | Yes, by key | Nostr key; joins, portal acceptance, exports and imports require single-use kind-27000 session proofs |
| Display name / soft profile / soft inventory counts | Optional, same ruleset | Signed `ExportEnvelope` + explicit target import mode; copy not move; never claims/land |
| Hard currency/assets | Not implemented | Future shared registry/L2; never in exports or tickets |
| Claims, land, crops, plots, houses | **No** | World-local; optional modules; never exported; later co-op town rules only |
| Social graph / friends / groups | **No** for host-local lists; public NIP-02 follows are portable | Host-local friends/blocks/groups/reports live on one host and are not exported; mutual NIP-02 follows and NIP-51 mutes are client-side Nostr lists. A consent-based portable social standard is future work |
| Chat / presence | Ephemeral | Colyseus events in v0; Nostr town/group chat later for durable social |
| Appearance/avatar | Not standard yet | Portable profile field + creator/client convention; hosts may override for world style |
| Reputation/achievements | Not in v0 | Signed claims + `reputation` value class; future Trustgraphs weighting |
| NPC relationships / quest flags | Not portable by default | World-specific; only explicitly soft schema keys if a world chooses, and target mode decides |

Portal = consent boundary and handshake. A player chooses to visit another town/host; being someone's neighbor is not
the default. The northern-star game shape remains **Homestead → public town → portal**, with claims optional in co-op
towns and never on the public town by default.

### Custom clients: joining and portal travel

Any client (web, Godot, Unity, test script) can speak the reference host protocol:

1. Fetch `/worlds` from a host. Verify manifests/offers if you care about host claims; read `serverId`, `worldId`,
   `shardId`, `rulesetHash`, `roomType` and the signed `manifest`.
2. Build a kind-27000 player session proof (`createPlayerSessionProofEvent` in Node or an equivalent Nostr event in
   another client) for `join` and pass it as `auth` to the Colyseus join options. Use a fresh proof for every join.
3. Send commands as `world:command` envelopes with the world/shard/ruleset from the directory. The room binds them to
   the authenticated session; there is no per-command signature yet.
4. For travel: `POST /exports` with an `export` proof; fetch the target manifest; sign the portal consent event
   (`createPortalConsentEvent` in framework, or `buildPortalConsentEvent` in `gameweb/src/features/lab/world-auth.ts`);
   `POST
   /portals/issue`; `POST /portals/accept` with a fresh `portal-accept` proof; optionally `POST /imports` with a fresh
   `import` proof; then join the target with a fresh `join` proof.
5. Keep local wallet/key material client-side. A host never needs a player's secret. All player-signed operations,
   including portal consent, are Nostr events, so NIP-07/passkey signers can complete the flow. Legacy raw consent is
   still accepted for compatibility.

## 9. Suggested next milestones

1. **Auth hardening.** Signed kind-27000 session proofs cover join, portal accept, export and import with persisted
   replay ids; portal consent is a kind-27000 event; the gameweb account UX supports passkey/local/recovery-key and
   browser-extension (NIP-07) modes. Next: account-level revocation/rate limiting, relay/NIP-42 auth for social writes
   if needed, and optionally bind the ticket id into the target join.
2. **Host ergonomics.** Manifest refresh/rotation (with rotation record), operator key files, graceful restart/backup
   helper, logs/metrics, Postgres snapshot adapter, moderation hooks and a deployment story. Keep one-writer semantics.
3. **Discovery/social.** The MVP has mutual NIP-02 follow "friends", private NIP-51 mutes and invite links in the world
   lab, plus a host-local private layer (`/social/*`): friend requests, directed blocks, groups/towns with
   owner/moderator/member roles, player reports and an operator moderation lab (`/lab/moderation`), all behind
   `social` kind-27000 proofs. Next: cross-host/portable social state with consent, player moderator roles and an
   audit trail, rate limits/spam controls, cross-host moderation signals, and ranking/moderation for relay-discovered
   offers. Relay kind-37025 ingest/publication + host `offerRelayUrls`/`directoryRelayUrls` are implemented in the
   repo; production relay deployment and global ranking remain. Never use Nostr for fine-grained spatial interest.
4. **Creator template.** The second genre is in place (`@creaton/game-gallery`, a persistent tag wall, plus the
   `/lab/gallery` client on the shared browser SDK). Next: extract a minimal creator template/quickstart from the two
   genres and a browser SDK document, so a third-party world needs only its config, adapter, runtime and UI.
5. **One hard asset class on an L2** with a provider interface, wallets/passkeys, host-read-only ownership and explicit
   IOU policy. No soft→hard bridge. Add threat tests and an audit before value.
6. **Farm MMO as first game.** Homestead + town + portal, claims as optional module, offline growth timestamps,
   scripts/needs first, then Jev for bounded decisions, optional LLM dialogue; measure latency/cost at 16–32 players.
   The web client is One Game; the reusable gameplay layer now lives in `packages/game-play` (`@creaton/game-play`),
   shared by the host and the client ([ONE_GAME_GAMEPLAY.md](ONE_GAME_GAMEPLAY.md)). The host enforces per-world XZ
   collision, simulates the jump/gravity arc and broadcasts `y`, and includes the acting player on Garden events;
   `/lab/world` predicts with the same rules, reconciles accepted positions/heights, interpolates remotes, renders the
   five-clip farmer avatar (sprout fallback) with Idle/Walk/Run/Jump/Use and a follow-orbit camera, and replays remote `Use` from hosted
   Garden events. The host also range-checks Garden `interact` (claim→plant→water→harvest) and `/lab/world` shows an E
   prompt for the nearest in-range plot; generic `player:action` events now drive remote `Use`. `/lab/play` remains the
   solo Sprout Hollow lab (A* NPC, local farm loop). `/lab/world` sends host-simulated `walk` input intents (legacy
   absolute `move` is disabled by default; `allowLegacyMove` opts in) and manifest gameplay data
   (collision/bounds/radius/interaction range/spawn) is signed in each world manifest. The host now simulates configured
   A* NPC routes, timed schedules/activities and sends them in `world:interest.npcs`; `/lab/world` renders/interpolates
   them and talks to them with E (`talk` → `npc:talk` scripted lines), while the solo lab's NPC is still local. Browser
   manifest verification, shared browser session-proof/consent/command helpers and the default legacy-`move` gate are
   in place, the world lab composes host-advertised Baku café/tree plus the Baku-generated homestead props
   (well/bench/lantern/fence), host NPCs render with the three palette villager rigs (**Wren** guide, **Moss** gardener,
   **Pip** merchant; each NPC picks one via `avatar`), and optional host-authoritative garden energy
   (costs/regen/persistence), bench rest spots (`rest`, range/cooldown checked) and wall-clock seasons (favored-crop
   growth boost, +1 in-season harvest, HUD readout) are in place; NPCs can also offer host-configured branching
   dialogue trees (`dialogueTree`, choice buttons in the HUD, host-validated `choiceId`, ephemeral per-player node
   state, optional host-side `filterDialogueChoices` that hides unusable quest choices and rejects hidden ids) and host
   fetch quests on tree NPCs (`quests` + `acceptQuest`/`completeQuest` choices, persisted per-player
   status, legacy single-item or multi-objective 1..4-stack needs handed in all-or-nothing, item/energy/tool rewards,
   HUD quest tracker with legacy `item/count/have` rows or `items[]` rows plus a `↻` marker and `repeatable: true`
   interest flag for repeatable quests, optional `timeLimitSeconds` deadlines with host-local `questAcceptedAt` timers,
   tick expiry (`quest` event with status `expired`, no rewards), `quest_expired` on overdue hand-ins, `expiresAt`/
   `remainingSeconds` countdown rows and tracker countdowns, optional ordered `steps` (1..7 intermediate hand-ins, each
   `{ need, reward?, line? }`, tracked in host-local `questSteps`; an intermediate hand-in grants its configured step
   reward — nothing when omitted — and may substitute its configured `line` for the `npc:talk`/talk-result `line` while
   `nodeId`, the active node and choices follow the destination node; it keeps the quest active and emits `quest` status
   `progress` with `step`/`stepCount`; interest shows the current step need plus `step`/`stepCount` on active rows and the
   tracker prefixes `Step N/M · `), `quest` events, optional single prerequisite `requires` for
   same-/cross-NPC acyclic chains and `quest_locked` on premature accepts). The demo worlds include quest-giver Bram
   with a repeatable errand (no time limits or steps).
   An optional world environment derives host-clock day/night phases and a weather cycle (with a next-weather forecast),
   shown as HUD/overlays and environment-driven 3D lighting (sun/sky/ambient and lantern point lights; pure presentation
   via the client's `world-lighting` helper, no wire or host change), scaling Garden energy regeneration via `energyRegenMultiplier`, freezing planting-time crop
   growth via `cropGrowthMultiplier` (stacking with seasons) and auto-watering dry crops for free when a weather entry
   sets `watersCrops`; optional host-timed `garden.pests` (`afterSeconds`, optional `weather` filter) add deterministic
   crop pests: one per crop, growth frozen at the pest timestamp, direct harvest refused (`pests_present`) and a free
   `interact` clear that shifts `readyAt` (interest adds `crop.pest: true`/frozen stage; the demo has no pests).
   Environment is derived, host-local and never persisted or exported. Quest rewards can grant world **tools** (`plantEnergyDiscount`/`waterEnergyDiscount`/`harvestEnergyDiscount`/
   `harvestBonus`) into per-player host-local ownership (quest rewards or barter `trade` offers on talkable NPCs such as
   the demo merchant Pip, validated for range/inventory/ownership); immune to client price/reward control, they change
   charged energy costs and harvest counts host-side and appear as `Tools: <names>` (stack mode) or as switchable
   `world-lab-tool-*` buttons in opt-in `toolMode: "equip"` worlds (`equipTool` selects one owned tool, persisted as
   `StoredPlayer.equippedTool` and exposed read-only as `self.equippedTool`; demo worlds stay `stack`). Tools may also
   set `uses` for charge-limited durability: remaining charges persist in host-local `StoredPlayer.toolUses` (excluded
   from exports/portals), successful contributing actions consume one charge, exhausted tools stop contributing, and
   grants/refills reset charges; interest adds `uses`/`usesLeft` only for such tools. Tools may configure one
   coin **upgrade** per source (`upgradeFrom` + `upgradeCost`, both required, world `coins` required, acyclic):
   `upgradeTool { toolId }` consumes the source and its price, grants the target at full charges, moves an equipped
   source in equip worlds, and exposes owned-source offers as `self.toolUpgrades` for the Pocket's upgrade buttons and
   the `tool:upgraded` event (the Garden demo adds Copper Hoe/Watering Can/Sickle for 60/80/100 coins; the Plaza stays
   base-only). Camp cooking is another opt-in host-local layer: `garden.cooking.recipes` defines bounded ingredients,
   optional stamina-restoring and shippable dishes; `cook { recipeId }` and `eat { item }` validate all inputs before
   mutating, dishes live in the ordinary inventory and `ship` uses the recipe price (demo: Turnip Stew, Carrot Soup and
   Tomato Salad). There is no kitchen/station proximity, buff, gift or spoilage layer yet. Talkable NPCs can
   also offer barter `trades` with optional per-player `stock`: purchases are tracked in host-local
   `StoredPlayer.tradeCounts`, checked host-side (`trade_out_of_stock`) and exposed read-only as `trades[].remaining` for
   the sold-out HUD (demo Pip sells tools at stock 1 and exchanges turnips for carrots at stock 2). Worlds may also enable
   optional host-local **coins** (`coins.starting`): balances persist in `StoredPlayer.coins` (excluded from
   exports/portals, clamped), quests can reward coins, trades can price give/receive sides in coins
   (`trade_not_enough_coins`), tool upgrades deduct coins (`tool_not_enough_coins`), and interest exposes read-only
   `self.coins` for a Coins HUD; both demo worlds now start with 30 coins. The world lab also exposes live renderer telemetry and a
   persisted low-power render tier (30 fps cap, dynamic resolution) that defaults on narrow/touch viewports, with a
   documented browser/emulated device budget. NPCs can also replace fixed routes/schedules with
   **needs-driven utility AI** (`needs` + `activities`, utility = base + need × weight + weatherUtility[currentWeather] +
   timeOfDayUtility[currentPhase] + playerPresenceBonus, config-order ties unless optional `utilityRandomness { jitter,
   seed }` adds seeded uniform score offsets, per-activity durations/relief, activity routes path-found at creation; need
   values persist in `WorldSave.npcNeeds` and random draw counters in host-local `WorldSave.npcUtilityDraws` (restored so
   restarts continue the seeded sequence), with needs exposed read-only as interest `needs` for the HUD while
   activity/timer/pose remain ephemeral; demo Tilly cycles resting/strolling/tending in clear daytime, rests in
   rain/heat/night and prefers tending to resting when watched). Optional world-level `npcSeparation` (`radius` 0.5..5
   default 1.5, `strength` 0..1 default 0.5; validated host-local config, absent from `/worlds`/manifest/saves) nudges
   overlapping NPCs apart after each tick on walkable cells (both movers half each, mover vs stationary full, stationary
   pairs stay; deterministic zero-distance fallback; no repathing, teleport or player avoidance through separation).
   Optional world-level `npcPlayerAvoidance` (`radius` 0.5..5 default 1.2) makes walking NPCs A* detour around
   connected players within `radius` of their current leg, or wait (`speed: 0`) when no detour exists, then rebuild the
   normal leg when clear (deterministic, walkable, same target; no save/event/interest fields; players are not blocked).
   Host-restart persistence with client
   auto-reconnect is browser-verified.
   Next: deeper quests (random/branching objectives), moving-platform/other
   dynamic-obstacle replanning, behaviour trees or per-player identity weighting, or a decision-provider seam, deeper tools/economy (general shop UI, starting tools), deeper weather (cloud/rain physics, cross-host calendar),
   physical-device and long-session performance coverage, and content-pipeline work (more villager characters/outfits and
   clips, the crops/interior CC0 packs still to convert, LODs/collider tooling). The controller is flat-ground today. Keep Godot as a single-client pivot decision,
   not a second client maintained in parallel.
7. **Optional trust/execution layers.** Trustgraphs for host/player trust and moderation weighting; TEE for premium
   hosts; WAVS for deterministic season/payout settlement if there is a real multi-operator need; ZK only for a narrow
   high-value claim. In that order of necessity, with tests for the exact claim each proves.

If you add something here, update the protocol version/domain when signed data changes, add a test that fails without
the guard, update the threat model and hosting guide, and keep the honest label up to date.
