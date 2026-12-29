# Protocol envelope — v0.1

This is the wire-level description of what [`@creaton/game-framework`](../../packages/game-framework)
and [`@creaton/game-world-sdk`](../../packages/game-world-sdk) implement. The code is small enough to read; this
document is the contract the world host and future hosts should match.

- **Protocol version:** `creaton-game-world/0.1`
- **Time:** Unix **seconds** for every `issuedAt`, `createdAt`, `expiresAt`, `cutOverAt` and `exportedAt`.
- **JSON:** RFC 8785 JCS. Object keys sort by UTF-16 code units; arrays keep order; numbers use ECMAScript
  serialization; non-finite numbers, non-plain objects, cycles and lone surrogates are rejected.
- **Hashes/signatures:** SHA-256 hex; BIP-340 Schnorr over SHA-256 with a Nostr secp256k1 key; **x-only public keys** and
  signatures are lowercase hex (64 and 128 chars). `sha256`/`domainHash` are lowercase hex.
- **Domain separation:** `hash = SHA-256(UTF-8(domain + "\n" + JCS(payload)))`. Signatures sign the same 32-byte digest.
- **Clock skew:** objects more than 60 seconds in the future are treated as not yet valid.

## Domains and value classes

```text
creaton-game-world-manifest-v1          manifest server signature + manifest hash
creaton-game-world-manifest-v1:ruleset  (in code: DOMAINS.ruleset) ruleset hash
creaton-game-world-portal-v1            source-server signature on a portal ticket
creaton-game-world-player-consent-v1    player signature consenting to that journey
creaton-game-world-export-v1            export signature
creaton-game-world-export-v1:payload    payload hash
creaton-game-world-rotation-v1          old-key signature on a key rotation record
creaton-game-world-operator-binding-v1  operator signature binding a delegated server key
creaton-game-world-offer-v1             reserved metadata domain (NIP-01 signs offers; see below)
```

Value classes are declarations: `soft`, `hard`, `reputation`, `IOU`.

> **Hard invariant:** soft value must never convert into hard value directly or indirectly. If a soft item can be sold
> for hard currency, or can buy something that can, it is not soft. Any off-chain item with an on-chain exit is an
> **IOU** with issuer/bond terms. v0 exports allow only `soft`.

## IDs

| ID | Meaning | Lifetime |
| --- | --- | --- |
| `worldId` | persistent world identity | long-lived, chosen by operator |
| `shardId` | live instance of a world | v0: one live shard per world (`main` by default) |
| `serverId` | host identity | operator-chosen |
| `roomId` | Colyseus runtime room id | ephemeral, never in a manifest |
| `serverPubkey` | host signing key | rotated with a rotation record |
| `operatorPubkey` | operator/owner key | may equal `serverPubkey` in v0 |

A **manifest describes one world** and its currently offered shards; a host configured with two worlds serves two
manifests with the same `serverId`/key. A portal targets `targetWorldId` and optionally `targetShardId`; a directory
or client resolves which host currently serves it. Colyseus room names are **types**, not world IDs; the host maps
a world to a unique room type and clients join that type.

## Ruleset

A ruleset is a compatibility **declaration**, not proof that two hosts run identical code.

```ts
interface RulesetDescriptor {
  protocolVersion: string;        // "creaton-game-world/0.1"
  gameId: string;
  engine: string;                 // e.g. "creaton-world-sdk"
  engineVersion: string;
  stateSchemaVersion: number;     // non-negative integer
  assetSchemaVersion: number;     // non-negative integer
  economyMode: string;            // e.g. "none" in v0; not a guarantee about code
  rules: JsonValue;               // canonical game/world parameters
  rulesetHash: string;            // hash over all fields above except rulesetHash
}
```

`rulesetHash = domainHash(creaton-game-world-manifest-v1:ruleset, { protocolVersion, gameId, engine,
engineVersion, stateSchemaVersion, assetSchemaVersion, economyMode, rules })`.

- Same `rulesetHash` → protocol-compatible federation namespace.
- Changed rules → new hash and a separate namespace; no automatic asset/soft-state portability.
- Real code equivalence needs a separate `engineCodeDigest` and/or `attestationRef` in the manifest, plus
  attestation or reputation. Those fields are optional and are not checked by v0.

`rulesetsCompatible(a, b)` compares only hashes. The host rejects state snapshots whose stored ruleset differs from the
host's current ruleset (start a new world/data directory to change rules).

## World manifest

```ts
interface WorldManifest {
  protocolVersion: "creaton-game-world/0.1";
  serverId: string;
  serverPubkey: string;           // x-only hex
  operatorPubkey: string;         // x-only hex
  operatorSignature?: string;     // required when operatorPubkey !== serverPubkey
  worldId: string;
  name: string;
  description?: string;
  ruleset: RulesetDescriptor;
  rulesetHash: string;            // must equal ruleset.rulesetHash
  engineCodeDigest?: string;
  attestationRef?: string;
  shards: Array<{ shardId: string; live?: boolean; roomType?: string; playerCapacity?: number }>;
  observers?: Array<{ observerId: string; url: string; region?: string }>;
  url: string;                    // public base URL of the host
  region?: string;
  capacity?: number;
  features: string[];             // e.g. ["presence","chat","emotes","portals"] or + ["claims","garden"]
  gameplay?: JsonValue;           // optional, opaque host-defined signed gameplay descriptor
  issuedAt: number;
  expiresAt: number;
}
// SignedWorldManifest = WorldManifest & { signature: string }
```

- `manifestSigningPayload` is the manifest with only `signature` removed; all other fields (including
  `operatorSignature`, if present) are covered. Unknown extra fields are covered too.
- `manifestHash = domainHash(creaton-game-world-manifest-v1, manifestSigningPayload(manifest))`; it is not stored
  inside the manifest. Nostr tags/directories reference it.
- `gameplay` is an optional host-defined JSON descriptor covered by the manifest signature and hash; the kernel does
  not interpret or schema-validate it. The reference host writes `schema: "creaton.gameplay.v1"` with:
  `{ schema, collision: { boxes, circles }, boundsHalfExtent, playerRadius, interactionRange (number|null),
  spawn: { x, z } }`. Peers/clients that verify the manifest can authenticate these host gameplay rules; the reference web client verifies
  manifests with the shared framework before using `manifest.gameplay`, while `/worlds` still exposes convenience
  fields for older clients; the signed copy is authoritative.
  Hosts remain free to change their own gameplay data by issuing a new signed manifest; it does not transfer across
  portals. See [HOSTING.md](HOSTING.md#host-authoritative-movement-and-collision). A manifest without `gameplay` stays
  valid for older hosts.
- **Operator binding:** `operatorSignature = signDomain(creaton-game-world-operator-binding-v1, { serverId, serverPubkey,
  operatorPubkey, worldId, rulesetHash })` by the operator key. Required when keys differ. A server key is
  `serverPubkey`; it can be rotated separately from the operator key.
- **Verification** (`verifyManifest`): protocol version, required fields/format, shard list has a live shard, feature
  list, timestamp ordering, descriptor/hash consistency, server signature, optional `expectedServerPubkey`, operator
  binding when required (or if a self-binding signature is present), and expiry (`now < expiresAt`; issued not more
  than 60s ahead). `checkExpiry: false` exists for historical/directory checks.
- **Key rotation:** `KeyRotationRecord { protocolVersion, serverId, previousServerPubkey, newServerPubkey, cutOverAt,
  issuedAt, reason? }`, signed by the previous key under the rotation domain. `verifyKeyRotation` checks the previous
  key, timestamps and that the keys differ. v0 defines the record and verification; automatic client key-history
  resolution/hot cut-over is not wired into the reference host yet. Old manifests/tickets must still expire.

`manifestHash` and offers are only proofs of what a host **claims** and signs. A host can still run modified code under
the declared ruleset; TEE/attestation or reputation is how that risk is addressed later.

## Player session proofs (kind 27000)

v0.2 replaces the "trust the supplied playerPubkey" placeholder with **single-use signed session proofs**. They are
ephemeral NIP-01 events signed by the player's own secp256k1 key and presented directly to the host; they are never
published to a relay. The world protocol envelopes stay at `creaton-game-world/0.1`.

- **Kind:** proposed ephemeral kind **27000**; `pubkey` = player; `created_at` = issue time.
- **Tags (exact order from the reference implementation):** `["t","creaton-player-session"]`,
  `["purpose", purpose]`, `["server", serverId]`, `["player", playerPubkey]`, `["nonce", nonce]`,
  `["expiration", String(expiresAt)]`, `["protocol", protocolVersion]`, then optional `["world", worldId]`,
  `["shard", shardId]`.
- **Content (plain JSON, parsed by the host; key order not security-relevant):**
  `{ protocolVersion, purpose, playerPubkey, serverId, worldId?, shardId?, nonce, issuedAt, expiresAt }`.
- **Purposes:** `join`, `portal-accept`, `export`, `import`, `social`. Each proof authorizes one operation only and is
  consumed once by event id. `social` authorizes the reference host's private social/report HTTP endpoints; it is not a
  portable social-graph protocol.
- **Lifetime:** `expiresAt > issuedAt`, lifetime ≤ 300 s by default (browser uses 120 s), not expired, and `issuedAt` /
  `created_at` not more than 60 s in the future. Nonce is 1..256 printable ASCII characters with a non-whitespace
  character.
- **Verification** (`verifyPlayerSessionProofEvent`): validates kind/fields/NIP-01 signature, the exact known tag set,
  content↔tag agreement, content protocol/purpose/player/server/world/shard against the expected operation, times and
  the caller's used-proof-id set. It never mutates a ledger; callers check then consume. Stable failures include
  `auth_required`/`auth_missing`, `auth_wrong_kind`, `auth_bad_signature`, `auth_wrong_purpose`, `auth_wrong_server`,
  `auth_wrong_player`, `auth_wrong_world`, `auth_wrong_shard`, `auth_expired`, `auth_not_yet_valid`, `auth_replayed`,
  `auth_lifetime_too_long`, `auth_bad_content`, `auth_invalid`.
- **Browser builders:** the framework exports `playerSessionProofTemplate`, `portalConsentTemplate` and
  `buildCommandEnvelope` so browser clients (NIP-07/passkey/local signers) build the exact same unsigned event templates
  and envelopes without copying constants/tags/field order; signing still happens in the client's signer.
- **Replay ledger:** consumed proof ids live in the host's persisted `TransferLedger` (`usedAuthProofs`, optional on old
  snapshots). The reference host consumes the id and flushes before admitting a join / returning an export, so a crash
  cannot permit replay here.

Reference-host enforcement:

| Operation | Expected proof | Notes |
| --- | --- | --- |
| Colyseus join (`joinOrCreate` options) | purpose `join`, matching `serverId`, `worldId`, `shardId`, `playerPubkey` | Sent as `options.auth`; missing/invalid/replay throws `auth_required` etc. and closes the join |
| `POST /portals/accept` | purpose `portal-accept`, `ticket.playerPubkey`, target world/shard | Body `auth`; required before the ticket is consumed; admin token never bypasses |
| `POST /exports` | purpose `export`, `body.playerPubkey`, source world/shard | Body `auth`; or a configured+correct admin token |
| `POST /imports` | purpose `import`, `envelope.playerPubkey`, target world/shard | Body `auth`; or a configured+correct admin token; checked before export id consumption |
| `POST /social/*` | purpose `social`, `body.playerPubkey`, `body.worldId` runtime, its shard | Body `auth`; banned actors are rejected after auth; used for host-local friends, blocks, groups and report filing |
| `POST /portals/issue` | none | Protected by the player's portal consent event (or legacy raw signature) over the exact journey |

HTTP auth failures are `401` for missing/invalid proofs and `403` for `auth_replayed` / untrusted sources. A configured
`adminToken` is a shared operator secret for `/exports`, `/imports`, `/reports*` and `/moderation*`; when unset there
is **no** admin bypass. A player's public key is public, but a valid proof shows control of the corresponding private
key for that one operation.

**Host-local social layer.** The reference host also exposes friends, blocks, groups/towns and player reports at
`/social/*` with admin report resolution at `/reports*` and moderation at `/moderation*`. Those are host HTTP APIs, not
kernel events or portable profile data: nothing in this section is exported, imported, federated or published to
relays, and the game's Nostr mutual-follow/mute lists remain a separate client-side layer. Group/town membership here
has nothing to do with land claims. Endpoint shapes, limits, privacy and failure semantics are documented in
[HOSTING.md](HOSTING.md#private-social-graph-groups-and-reports-host-local).

**Host-local gameplay rules.** The reference client sends input intents with a host-local `walk` command
(`{ moveX, moveZ, sprint?, jump? }`): the host runs the shared `CharacterController` over the world's XZ `collision`
layout/bounds, substeps at ≤1/60 s, accepts only a grounded `jump` and broadcasts accepted `x`/`z`/`yaw` plus `y` in
`world:interest`; input unrefreshed for more than four ticks clears and the controller decelerates. The legacy absolute
`move { x, z, yaw?, jump? }` command is disabled by default (`legacy_move_disabled`) and can be explicitly re-enabled with
the host's `allowLegacyMove: true` for old clients/tests; its clamp/step/collision/jump semantics are unchanged.
`world:interest` carries `y` for self and other players. The client predicts with the same `@creaton/game-play` rules
using the layout advertised in `GET /worlds` (`collision`, `boundsHalfExtent`, `playerRadius`, `interactionRange`).
Collision layout and interaction range are host config, not signed kernel data and not carried through portals;
`/worlds` is a reference-host HTTP extension, not a protocol requirement. With world tools it also carries
`toolMode: "stack" | "equip"` (unsigned convenience; absent when no tools are configured); the tool state itself is
host-local. It may also carry host-local decorative
`scene: { props: [{ asset, x, z, yaw, scale }] }` (supported assets `tree`, `cafe-set`, `well`, `bench`, `lantern`,
`fence`, validated by the host and rendered by the reference client): scene is unsigned presentation only, is not part
of `manifest.gameplay` or portal exports, and does not derive collision. A Garden `interact` command with optional
`{ plotId, crop? }` lets the host pick the nearest plot within range and advance the next valid gardening step (crop
selection at the plant step; default turnip; an active **crop pest** is cleared first, free, before water/harvest); direct
`harvest` is refused while a pest is active with `pests_present` ("Clear the pests first.") before energy or mutation.
Successful action commands broadcast a generic `player:action` event (`data: { from, action, plotId? }`), Garden events
also carry `data.from`, and `world:interest.self.inventory` carries the player's crop counts, so clients replay `Use` and
show pockets. Optional host-local **crop pests** are configured as `garden.pests: { afterSeconds? (1..86400, default 10),
weather?: [configured weather ids] }` (weather filter requires an environment weather cycle): the garden tick gives each
crop at most one pest once its planted age reaches `afterSeconds` (and the current weather matches when filtered),
records the crop's ready time, sets the pest timestamp and emits `world:event` `garden:pests`
(`{ plotId, crop, at }`). While a pest is active the crop's growth stages are frozen at the pest timestamp, `readyAt` is
unchanged, and `interact` clearing it shifts `readyAt` by the paused duration and emits `garden:pests-cleared`
(`{ plotId, crop, from }`); cleared crops never get a second pest. Pest config/timestamps are host state persisted only on
crop records; `/worlds`, manifests and exports gain nothing. A host with `garden.energy` enabled also exposes
`energy`/`energyMax` on `world:interest.self` (only when enabled) and the resolved energy config as `/worlds.energy`
(host-local convenience, null when disabled): plant/water/harvest are charged once (including through `interact`) and
an unaffordable action returns `not_enough_energy` without mutating crops, inventory, claims or energy; claims/roles are
free. Energy is per-player, regenerated on the tick, persisted only in the host save and never included in soft
exports/imports or portal transfers (each host keeps its own pool). Optional host-local **Garden seasons** derive from
the host wall clock (`index = floor(now / lengthSeconds) mod cycle.length`) and are advertised only when configured:
`/worlds.seasons` carries `{ lengthSeconds, cycle: [{ id, name, crop, growthMultiplier }] }` and `world:interest.season`
carries `{ index, id, name, crop, growthMultiplier, progress, remainingSeconds }` (the same value for every observer of
a tick). The season's `growthMultiplier` applies only to its favored `crop` at planting: the host stores the frozen
effective `growSeconds` on the crop, so growth stages/`readyAt`/`interact` keep that duration after the season turns;
harvesting the current season's favored crop yields one extra item in the existing `count` (result and event shapes are
unchanged), while out-of-season/non-favored harvests yield one. Seasons are host config/derived state, not signed
manifest data, saves or portal payloads. Optional host-local **environment** (`environment: { dayLengthSeconds?,
weather?: { lengthSeconds?, cycle: [{ id, name, energyRegenMultiplier?, cropGrowthMultiplier?, watersCrops? }] } }`) is likewise
derived from the host wall clock: `/worlds.environment` carries the resolved config (else null) and
`world:interest.environment` carries `{ timeOfDay: { hour, phase: "night"|"dawn"|"day"|"dusk", darkness }, weather?:
{ index, id, name, energyRegenMultiplier, cropGrowthMultiplier, watersCrops, progress, remainingSeconds, next: { index, id, name } } }`
only when configured (weather only when a cycle is configured; the same value for every observer of a tick; `next` is
the following cycle entry, wrapping). Weather has three host-side gameplay effects: it scales Garden energy regeneration
by `energyRegenMultiplier` (cap/rounding unchanged; `/worlds.energy.regenPerSecond` stays the base); a crop planted
during that weather freezes `base growSeconds / favored-season multiplier (if any) / cropGrowthMultiplier` (3 decimals)
on its crop record for its whole growth (weather at planting only, stacking with seasons; old crops fall back to the
base); and while `watersCrops` is true the Garden tick marks every dry crop `watered = true` for free (no water energy
charge, claim touch or `garden:watered` event; all plots/owners, online or offline), after which normal growth/harvest
rules apply. A rain-watered crop stays watered when the weather changes. Day/night and weather are otherwise presentation, not client-settable, saved, signed or exported: clients render the environment as HUD/overlays and (in the reference client) 3D sun/sky/ambient lighting with lantern glow, with no extra wire fields or gameplay effect. Optional host-local **tools**
(`tools: [{ id, name, effect, value, uses?, upgradeFrom?, upgradeCost? }]`, effects `plantEnergyDiscount`/`waterEnergyDiscount`/`harvestEnergyDiscount`/
`harvestBonus`; optional `toolMode: "stack" | "equip"`, default `"stack"`; optional `uses` integer 1..10000, omitted =
unlimited; optional `upgradeFrom` naming another configured tool together with `upgradeCost` integer 1..1e9, requiring
world `coins`, one upgrade per source and no cycles) are advertised in `/worlds.tools` and `/worlds.toolMode`; players
own none initially and unlock them through host-validated quest rewards `reward.tools`, barter trades or upgrades (ids
must name configured tools). Grants go to
`StoredPlayer.tools` (persisted host-locally, never exported/imported/portalled). In `stack` worlds (default, and what
the demo uses) owned tools still present in config and with charges remaining apply host-side to direct and `interact`
Garden actions cumulatively: matching energy discounts sum and reduce the charged cost (clamped at 0; the
`not_enough_energy` check uses the reduced cost), and `harvestBonus` values sum into the harvest `count` (stacking with
the seasonal +1). In `equip` worlds only one active tool applies: `StoredPlayer.equippedTool`
when it names an owned tool still in config, otherwise the first owned configured tool in world config order (or none);
only that tool's energy discount/harvest bonus is used (never a sum), with the same clamp/energy-disabled/season rules.
A host-local `equipTool { toolId }` command switches the active tool in equip worlds: the host checks payload shape
(`invalid_tool`), joined player (`not_joined`), configured tools (`tools_not_configured`), world mode
(`tool_mode_stacked`), the configured tool (`unknown_tool`) and ownership (`tool_not_owned`) in that order; failures
mutate nothing. Success sets `StoredPlayer.equippedTool` (host-local, persisted, never exported/imported/portalled),
returns `{ toolId, name, at }`, emits no world event and has no range/cooldown/mute gate. In equip worlds a quest/trade
tool grant auto-equips the first owned configured tool only when no valid active tool is recorded; a valid selection is
kept. **Durability:** for a tool with `uses`, remaining charges are per player in host-local `StoredPlayer.toolUses`
(`toolId → integer 0..10000`; optional, validated on load, persisted, never exported/imported/portalled); a configured
tool with no saved entry starts full, and an unlimited tool ignores stale entries. Quest/trade grants initialize or
refill charge-limited tools to full (a repeatable quest re-granting an owned tool refills it; trade ownership refusal is
unchanged). Only active tools with remaining > 0 contribute: successful plant/water/harvest with energy enabled consume
one charge from each contributing matching discount tool (even when the cost clamps to 0; energy-disabled worlds consume
no discount charges), and a successful harvest consumes one from each contributing `harvestBonus` tool with or without
energy. Refused actions consume nothing; `interact` consumes exactly once per action. Exhausted tools stay owned but
contribute nothing (an exhausted equipped tool in equip mode gives no effect from other owned tools). `world:interest.self.tools`
(present only when the world configures tools, `[]` until a tool is owned) lists owned tools in config order as
`{ id, name, effect, value }`, plus `uses` (configured max) and `usesLeft` (remaining, clamped 0..uses) only for
charge-limited tools. A host-local `upgradeTool { toolId }` command names the target tier and checks, in order: payload
(`invalid_tool_upgrade`), joined player (`not_joined`), configured target (`unknown_tool`), configured upgrade
(`tool_not_upgradable`), target not already owned (`tool_already_owned`), source owned (`tool_upgrade_needs_source`) and
affordable coins (`tool_not_enough_coins`); refusals mutate nothing and emit nothing. Success deducts `upgradeCost`,
removes the source tool and its charge entry, grants the target at full configured charges, switches an equip-mode
player whose active tool was the source, returns `{ toolId, toolName, fromToolId, cost }`, and broadcasts
`world:event` `tool:upgraded` (`{ from, name, toolId, toolName, fromToolId, fromToolName, cost, at }`) plus the generic
`player:action` `{ from, action:"upgradeTool" }`; there is no range/cooldown/mute gate. `world:interest.self.toolUpgrades`
lists `{ fromToolId, toToolId, name, cost }` in tool config order, present only in worlds that configure upgrades;
clients match `fromToolId` against owned tools and never compute costs or grants. `world:interest.self.equippedTool` is
present whenever tools are configured — the active tool id in
equip mode, or `null` in stack mode / when none is owned. Clients never choose or grant tools or compute the effects:
the reference client shows `Tools: <names>` as text in stack mode and as `equipTool` buttons when `equippedTool` is
non-null, labelling charge-limited tools as e.g. `Hoe (2/2)` (`Hoe (0/2)` when exhausted). A host-local `rest { spotId }` command targets one host-configured rest spot (bench):
the host re-checks the spot id, the authoritative player distance to the spot centre against its advertised `radius`,
a per-session/per-spot `cooldownSeconds`, and then energy fullness (`invalid_rest`, `not_joined`, `unknown_rest_spot`,
`too_far`, `rest_cooldown`, `energy_full`). With `garden.energy` enabled it restores the player's energy to `max` and
returns `{ spotId, name, at, energy, energyMax, restored }`; otherwise it is a flavor action
returning `{ spotId, name, at }`. Every success broadcasts `world:event` `rest`
(`{ from, name, spotId, spotName, at }`) to every client; cooldowns are ephemeral (per session, reset on reconnect,
never in saves/exports) and failures do not extend them. Rest spots are host config exposed in `/worlds.restSpots`
(always present, empty when none), not part of the signed manifest `gameplay` descriptor or portal exports.
A host-local `trade { npcId, tradeId }` command performs one barter offer configured on a talkable NPC (`trades`: `{ id,
label, give: { items?, coins? }, receive: { items?, tools?, coins? }, stock? }`; 1..8 per NPC, bounded ids/labels/items/
counts, receive tools must name configured world tools; optional per-player `stock` integer 1..1000, omitted = unlimited;
optional `give.coins`/`receive.coins` integers 1..1000000000 only when the world configures `coins`, with give requiring
items and/or coins and receive requiring items and/or tools and/or coins). `world:interest.npcs[].trades` entries are `{ id, label }` plus `remaining: max(0, stock - completedCount)`
**only** for stocked trades, computed per observer from host state; unlimited trades carry exactly `{ id, label }`.
Clients render a Trades row for the focused merchant (the reference client shows `N left`/`Sold out` chips and disables
a sold-out button). The host checks ids (`invalid_trade`), joined player (`not_joined`), NPC (`unknown_npc`), trade
(`unknown_trade`), the shared 2.5 m authoritative range (`too_far`), whether the player already owns a receive tool
(`trade_already_owned`), whether a stocked trade's count is already at its limit (`trade_out_of_stock`, "That trade is
sold out."), whether the inventory covers every give item (`trade_cannot_afford`) and then whether the balance covers
`give.coins` (`trade_not_enough_coins`, "You don't have enough coins."); failures mutate nothing, including balances,
items, tools, stock counts and events. There is no mute gate or extra cooldown. Success consumes the give items (zero
keys removed), subtracts `give.coins`, adds receive items, grants receive tools into `StoredPlayer.tools`, adds
`receive.coins` (clamped at 1e9), increments the player's per-trade count by 1 for stocked trades only (capped at
`stock`; unlimited trades write no count), returns `{ npcId, tradeId, label, at }`, broadcasts
`world:event` `trade` (`{ from, name, npcId, tradeId, label, at }`) plus the generic `player:action`
`{ from, action:"trade", npcId }`, and leaves dialogue nodes/cursors, talk cooldown, energy, claims and quests
untouched. Completed counts live in the host-local, per-player `StoredPlayer.tradeCounts` (`npcId → tradeId → 0..1000`,
optional so old saves load, persisted, validated on load, never carried or cleared by soft exports/imports or portals);
stale ids are ignored, removing `stock` makes the trade unlimited again, lowering it can sell the trade out immediately
and raising it adds remaining. Coin balances live per player in host-local `StoredPlayer.coins` (integer 0..1000000000,
optional so old saves load, validated on load, persisted, never carried or cleared by soft exports/imports or portals;
absent = configured `coins.starting`; additions clamp at 1e9; coin-free worlds ignore stale values). Results/events are
unchanged (no coin field); trades add no manifest fields and are host config only.
A host-local **camp-cooking** config (`garden.cooking.recipes`, 1..8 entries, optional in `/worlds.cooking` only when
configured) defines 1..4 ingredient stacks (counts 1..99), an optional result item (default recipe id; unique and
distinct from crop ids, seeds and harvest items), optional `energy` (1..10000; requires Garden energy) and optional
`sellPrice` (1..1e9; requires Garden shipping); every recipe needs at least one of the last two and cannot consume its
own result. `cook { recipeId }` checks the joined player, recipe (`invalid_recipe`/`unknown_recipe`) and every
ingredient stack (`missing_ingredients`, nothing consumed) before consuming the stacks and adding one dish; it returns
`{ recipeId, item, count }` and broadcasts `garden:cooked` (`{ from, name, recipeId, recipeName, item, count }`).
`eat { item }` requires an owned dish (`unknown_meal`/`meal_not_owned`), enabled Garden energy (`energy_not_configured`),
an edible recipe (`meal_no_energy`) and stamina below maximum (`energy_full`) before consuming one dish and restoring
`min(energy, max - current)`; it returns `{ item, energy, energyMax, restored }` and broadcasts `garden:ate`
(`{ from, name, recipeId, recipeName, item, energy, energyMax, restored }`). Dishes are ordinary host-local inventory
entries (no new save field or manifest/portal data); `ship { item, count? }` accepts a dish result at its recipe
`sellPrice` exactly like a harvested crop. Clients never set prices, stamina gains, ingredients or results; the
reference client uses `/worlds.cooking` and interest inventory/energy only for labels and readiness. Cooking config is
unsigned host config, not part of the signed manifest or portal exports.
A host-local `talk { npcId, choiceId? }` command targets one NPC:
the host requires the player to be within the shared `NPC_TALK_RANGE` (2.5 m) of the NPC's current pose, rejects silent
NPCs, muted players and same-session attempts within 250 ms (`invalid_talk`, `unknown_npc`, `too_far`,
`npc_no_dialogue`, `muted`, `talk_rate_limited`), and returns `{ npcId, name, kind, line, lineIndex, at }`. It broadcasts
`world:event` `npc:talk` (`{ from, name, npcId, kind, line, lineIndex, at }`) to every client and the generic
`player:action` `{ from, action:"talk", npcId }`. The host may select the line pool from host-local `dialogueRules`
evaluated against authoritative state (NPC activity, player inventory, player energy; first matching rule, else base
dialogue); `lineIndex` is the index within the chosen pool. Each session keeps a per-NPC cursor for the selected pool:
changing pool starts at index 0, repeated talks cycle/wrap, returning to an earlier pool restarts it. Cursors and the
250 ms cooldown are ephemeral (reset on reconnect, never in saves/exports). Client payload fields other than `npcId`
never affect selection. An NPC can instead be configured with a host-local `dialogueTree` (nodes of text plus up to
four choices whose `next` names another node; terminal nodes have no choices). For a tree NPC, `talk { npcId }` without
`choiceId` starts/restarts at the tree's `start`; `talk { npcId, choiceId }` must name a choice on the player's current
node for that NPC and advances to its `next`. Missing/empty/non-string/unknown `choiceId`, or any `choiceId` when no
node with choices is active, fails with `unknown_dialogue_choice` (`"That reply is not available."`); clients never
supply node ids. The 250 ms cooldown is checked before the active node changes, so rate-limited answers do not advance.
A choice may also carry a host-config quest effect: `acceptQuest` (activates when the player has no status for that
NPC/quest, or when the quest is host-configured `repeatable: true` and already `done` — the only added transition is
`done → active`; active accepts and done non-repeatable accepts stay idempotent no-ops with no event) or `completeQuest`
(requires an `active`
quest and every required inventory stack — a host-config `need` is either legacy `{ item, count }` or multi-objective
`{ items: { <item>: count, ... } }`, resolved internally to one or more stacks; completion is all-or-nothing, and failures
`quest_not_active` / `quest_expired` ("That errand has expired.") / `quest_not_ready` leave state, node and cooldown stamps
untouched). For a quest with ordered intermediate hand-ins, the requirement checked is the **current** one (the next
intermediate step while any remain, otherwise the final `need`); a short current step fails `quest_not_ready`. A quest
may declare optional host-config `steps` (1..7 ordered intermediate hand-ins, each `{ need, reward?, line? }`; `need`
uses the same single or multi-item need rules, optional `reward` uses the same validated reward rules as the final
`reward`, optional `line` is trimmed non-empty text ≤280 chars): every activating accept (first accept or repeatable
`done → active`) resets the player's host-local step counter (`StoredPlayer.questSteps`, `npcId → questId → integer
0..7`, optional/validated, never exported/imported/portalled). An intermediate hand-in consumes only the current step's
stacks, increments that counter, grants that step's configured `reward` (if any) with the same item/energy/tool/coin
handling as a completion reward (none when the step configures none), keeps the quest `active` with any timed deadline
unchanged, and broadcasts `quest` with `status: "progress"` plus `step` (1-based step just completed) and `stepCount`
(`steps.length + 1`); the talk result's `quest` object gains the same `step`/`stepCount` for progress only. When the
completed step configures `line`, that text is used as the `npc:talk` event `data.line` and the talk result `line`
instead of the destination node's text (for speaker and observers), while `nodeId`, the stored active node and the
offered/filtered choices still follow the configured destination node; steps without `line` keep the node text, and
`line` never applies to accept or final completion. The final hand-in consumes `need`, grants
rewards, marks the quest `done` and clears the timer and step counter; done rows expose the final `need` and no step
fields. A quest may declare optional host-config `timeLimitSeconds` (integer 1..86400): acceptance records a
per-player host-local timer (`StoredPlayer.questAcceptedAt`, `npcId → questId → epoch seconds`, optional/validated, never
exported/imported/portalled; repeatable re-accept overwrites it, completion clears it), completion before the deadline is
unchanged, and an overdue hand-in (`now >= acceptedAt + timeLimitSeconds`) fails `quest_expired` before the item check and
cooldown with no mutation/node advance/cooldown stamp. A quest may declare a host-config prerequisite `requires: { npcId, questId }` on another (or the same)
villager in the same world; the graph is validated acyclic at startup. When an accept would newly activate such a quest
(first accept, or re-accept of a done repeatable quest) and the prerequisite is not `done` for that player, the talk
fails with `quest_locked` (`"Finish the earlier errand first."`) before any mutation/node advance/event/cooldown stamp.
Already-active accepts and done non-repeatable accepts remain idempotent, and completion is unaffected; locked quests are
not exposed in interest until accepted. A repeatable quest stays `done` after completion until accepted again; handing
it in without that re-accept still fails "That errand is already complete.", and each completed cycle grants its
configured rewards again (items, clamped coins/energy, deduped tools); quest `reward.coins` is accepted only when the
world configures `coins` and appears in the interest `reward` object only then (coin-free reward shapes stay
`{ items, energy }`). A host may also set world-level
`filterDialogueChoices: true` (default false). When enabled, the host omits choices whose quest effect cannot currently
succeed for the speaking player from both the `talk` result and the `npc:talk` event `choices`: non-effect choices
always remain, an `acceptQuest` choice only when it would activate and its prerequisite (if any) is `done`, and a
`completeQuest` choice only when the quest is `active`, not past its deadline, and every stack of the current hand-in
(intermediate step or final `need`) is present. The stored active node is
unchanged (a node with all choices filtered returns `choices: []`); observers receive the speaker's list. Sending a
choice that exists on the active node but is filtered for that player fails with `unknown_dialogue_choice` before the
cooldown, effects, node advance or any mutation, so the legacy `quest_locked` / `quest_not_active` / `quest_not_ready`
codes only arise on hosts without filtering. Filtering is derived host-side from authoritative quest/inventory state
(never client input) and the wire shape is unchanged. Effects apply only to selected choices (never a bare restart talk), and the cooldown is checked after
eligibility but before mutation. On success the host consumes the current hand-in stacks (removing zero keys), then
grants the matching reward — reward items (so an item both required and rewarded nets out), the Garden-energy reward
clamped to max, reward tools in `StoredPlayer.tools` (deduped, uses refilled, equip selection updated) and, when
configured, clamped coins. For an intermediate hand-in this is the step's optional `reward` (nothing when omitted) and the
quest stays `active`; for the final hand-in it is the quest `reward` and the host marks the quest `done` (clearing its
timer and step counter). It broadcasts `npc:talk` then `world:event` `quest` (`{ from, name, npcId, questId, title,
status: "accepted" | "completed", at }` for accept/completion, and `status: "progress"` with `step`/`stepCount` for an
intermediate hand-in), and adds `quest: { npcId, questId, status }` (plus `step`/`stepCount` for progress) to the talk
result only when state changed. **Expiry:** on every host tick (before
interest snapshots), for every stored player (online or offline), each active timed quest with `now >= acceptedAt +
timeLimitSeconds` loses its status/timer and broadcasts `world:event` `{ type: "quest", data: { from, name, npcId,
questId, title, status: "expired", at } }` with no reward/inventory/energy/tool/claim/dialogue change (one event per
expired quest; idempotent); expiry also deletes any intermediate-step progress so a re-accept starts at step 1. Done
timed quests never expire; expired quests can be accepted again with a fresh timer;
expired prerequisites remove their status so new dependents are locked as usual; a missing timer on an active timed quest
is initialized to the tick's `now` (full timer, no instant expiry). Quest progress is per-player, persisted
host-locally in the world save (`StoredPlayer.quests`, `npcId → questId → "active" | "done"`, plus the host-local
`StoredPlayer.questSteps` counter for sequential quests), and never exported, imported or carried through portals. `world:interest.self.quests` (present only when any NPC configures quests) exposes
the player's stored-status quests for client trackers. Rows for quests with exactly one required stack keep the legacy
shape `{ npcId, npcName, questId, title, item, count, have, status, reward }`; rows for multi-objective quests (two or
more stacks) carry `items: [{ item, count, have }, ...]` in config order instead and omit the legacy `item`/`count`/`have`
keys. Each `have = min(inventory[item], count)` is live host-derived data. Rows for host-configured repeatable quests
(active or done, either shape) also carry `repeatable: true`; non-repeatable rows omit the field. Rows for active timed
quests (either shape) additionally carry `expiresAt` (`acceptedAt + timeLimitSeconds`, host epoch seconds) and
`remainingSeconds` (`max(0, expiresAt - now)`, fresh per snapshot); untimed/done/unaccepted rows omit both, and a
missing timer reports the full limit. Active rows of quests with `steps` show the **current** hand-in as their need
display (single-stack `item`/`count`/`have` or multi-stack `items[]`, live capped `have`; the shape can change between
steps) and carry `step` (1-based current hand-in) plus `stepCount` (`steps.length + 1`); done rows show the final `need`
and omit both step fields, and quests without `steps` keep their exact prior rows. Multi-objective, repeatable, timed
and sequential quests add no manifest or portal/export fields (progress stays in `StoredPlayer.quests`; timed quests add
the host-local per-player `questAcceptedAt` map, sequential quests the host-local `questSteps` map, never carried by
soft exports/imports or portals).
Tree success returns `{ npcId, name, kind, line, nodeId, choices: [{ id, label }], at }` (no `lineIndex`) and
broadcasts `npc:talk` with `{ from, name, npcId, kind, line, nodeId, choices, at }`; choice labels are host-configured
and sent to every observer, while only the speaking client renders the buttons. A terminal node clears the player's
active node so a later bare talk restarts at `start`; active nodes are per-player/per-NPC session state (never saved or
exported, reset on reconnect). Plain line/rule NPCs keep their exact cursor, result and event shapes and ignore
`choiceId`. `walk`, `interact`, `talk`, `rest`, `trade`, `cook`, `eat`, `ship`, `equipTool` and `upgradeTool` are reference-host commands, not kernel envelope changes.

Client note: every player-signed operation, including portal consent, is now a kind-27000 Nostr event, so NIP-07 and
passkey signers can handle the whole flow through ordinary Nostr event signing. The legacy raw BIP-340 consent path
remains accepted for existing clients/tests but is not required.

## Portal ticket

A portal ticket is a single-use, player-consented route from a trusted source host to a target world.

```ts
interface PortalTicket {
  protocolVersion: "creaton-game-world/0.1";
  rulesetHash: string;             // must match both source manifest and target
  playerPubkey: string;
  sourceServerId: string;
  targetWorldId: string;
  targetShardId?: string;
  nonce: string;                   // required, 1..256 chars, single-use
  exportId?: string;               // optional link to a soft export
  issuedAt: number;
  expiresAt: number;
  sourceServerPubkey: string;
  sourceSignature: string;         // DOMAINS.portal
  /** Event-based consent (preferred): kind 27000, purpose "portal-consent". */
  playerConsentEvent?: NostrEvent;
  /** Legacy raw consent: BIP-340 over DOMAINS.playerConsent; only used when no consent event is present. */
  playerConsentSignature?: string;
}
```

The **source signature** covers:

```
{ protocolVersion, rulesetHash, playerPubkey, sourceServerId, targetWorldId,
  targetShardId?, nonce, exportId?, issuedAt, expiresAt, sourceServerPubkey }
```

**Player consent (preferred — event-based):** the player signs an ephemeral kind-27000 event with purpose
`portal-consent`, `t=creaton-player-session`. Content:
`{ protocolVersion, purpose: "portal-consent", playerPubkey, rulesetHash, sourceServerId, targetWorldId,
targetShardId?, nonce, exportId?, issuedAt, expiresAt }`; tags mirror `t,purpose,player,ruleset,source,target,shard?,
nonce,export?,expiration,protocol`. The source host verifies the event against the exact journey
(`verifyPortalConsentEvent`) and embeds it in the ticket (`createPortalTicketWithConsentEvent`). The target verifies
the event again from the ticket. This is what makes NIP-07/passkey travel work.

**Legacy raw consent:** `playerConsentSignature` is BIP-340 over `DOMAINS.playerConsent` and the consent payload
(same object without `sourceServerPubkey`). Existing `createPortalTicket` / `signPortalConsent` /
`createPortalTicketWithConsent` remain for compatibility. If a ticket carries both, the consent event is authoritative
and the raw signature is ignored. A ticket with neither is refused (`portal_player_consent_missing`).

Target verification (`verifyPortalTicket`) requires:

1. protocol version and required string/time fields; ticket has **no** asset/payload fields (`assets`, `hardAssets`,
   `items`, `payload`, `valueClass` are rejected if present);
2. source manifest exists, is valid and unexpired (via `verifyManifest`);
3. `sourceServerId` / `sourceServerPubkey` / `rulesetHash` match that manifest;
4. `rulesetHash` equals the target's ruleset hash;
5. `targetWorldId` matches; if a `targetShardId` is supplied to the verifier and present on the ticket they match;
6. not expired and not >60s in the future;
7. `nonce` is not in the target's used-nonce ledger;
8. source signature by the source manifest key and player consent: a valid `portal-consent` event from `playerPubkey`
   (preferred) or a valid legacy raw signature from `playerPubkey`.

Tickets never carry hard assets. The target should consume the nonce atomically with successful verification
(`consumePortalTicket`); the reference host flushes the ledger before returning HTTP success so a crash cannot silently
forget it. Tickets are single-use even if they carry the same `exportId` as another ticket. A ticket is a route
authorisation, **not** a login credential: the target host's `/portals/accept` also requires a fresh kind-27000
`portal-accept` proof from the player (see above), and joining the target room requires its own `join` proof.

## Soft export and import

```ts
interface SoftExportEntry { key: string; valueClass: "soft"; kind: string; value: JsonValue }
interface SoftExportPayload { schema: string; schemaVersion: number; entries: SoftExportEntry[] }

interface ExportEnvelope {
  protocolVersion: "creaton-game-world/0.1";
  formatVersion: "1";
  exportId: string;
  playerPubkey: string;
  sourceServerId: string;
  sourceServerPubkey: string;
  rulesetHash: string;
  exportedAt: number;
  valueClass: "soft";
  payload: SoftExportPayload;
  payloadHash: string;             // domainHash(creaton-game-world-export-v1:payload, payload)
  signature: string;               // DOMAINS.export over all fields above except signature
}
```

Validation (`validateSoftPayload` / `verifyExportEnvelope`):

- payload has a non-empty `schema`, non-negative integer `schemaVersion`, and an array `entries` with unique non-empty
  keys and non-empty kinds;
- every entry has `valueClass === "soft"`;
- **recursively**, no nested object may have a `valueClass` other than `"soft"` (hard/IOU/reputation values are
  rejected inside `value`);
- canonical payload at most **256 KiB** (`MAX_EXPORT_BYTES`);
- all values must be valid JSON (JCS-valid);
- envelope `valueClass` is `"soft"`, `payloadHash` matches, signature verifies by `sourceServerPubkey`;
- optional checks: source manifest identity/ruleset, expected ruleset, expected player, `exportedAt` not >60s in the
  future, and `maxAgeSeconds` (host default 3600s).

The reference host builds entries as `displayName` (kind `profile-name`), `inventory.<crop>` (kind `inventory-count`)
and imported non-reserved profile keys (kind `profile`). Claims, plots and crops are not in the payload.

**Import modes** (SDK `SoftStateImporter`; host selects one explicitly):

| Mode | Semantics |
| --- | --- |
| `new-character` | Only allowed when the target soft map for that player is empty; otherwise `profile_exists`. Never overwrites. |
| `visitor-snapshot` | Never mutates local state; returns `visitor: { exportId, state }` for a temporary view. The export id is still consumed. |
| `merge` | Adds keys; if an existing key has a different JCS value the **whole** import is refused (`merge_conflict`), no partial write. Equal values are fine. |

A successful import consumes the `exportId` in the target's `TransferLedger`; replay returns `export_replayed`.
Claim/land keys (`claims`, `claim`, `land`, `deed`, `deeds` with separators; or kinds `claim`/`land`/`deed`) are always
refused (`claim_not_portable`). Soft state is copied, not moved: the source keeps its copy. Copying soft state is
acceptable only because it is non-transferable; claims/land are world-local.

The reference host additionally validates the resulting soft map (`displayName` ≤40 chars; `inventory.<crop>` finite
non-negative integers; profile keys ≤128 chars) **before** consuming the export id.

## Command envelope

```ts
interface CommandEnvelope<P = JsonValue> {
  protocolVersion: "creaton-game-world/0.1";
  commandId: string;               // 1..256 chars; unique per player for replay protection
  playerPubkey: string;
  worldId: string;
  shardId: string;
  rulesetHash: string;
  type: string;
  payload: P;                      // object/JSON, schema owned by the world/module
  issuedAt: number;
  expiresAt?: number;
}
```

`validateCommandEnvelope` checks protocol version, required strings, command id length, matching world/shard/ruleset,
timestamps (not expired, not >60s ahead), and a non-null object payload. There is **no per-command signature** in v0:
identity comes from the room connection, which now requires a signed kind-27000 `join` proof. The world SDK rejects a
command when its `playerPubkey` differs from the authenticated session's. Commands therefore inherit the session's
auth strength; add per-command signatures later if non-repudiation or offline command relays are needed.

The host executes commands in arrival order through one promise queue, so envelope validation, the identity check, the
per-player idempotency lookup, the handler/feature module and the cache write are a single ordered step; a duplicate
retry cannot race the original delivery, and two commands cannot interleave their mutations at an `await` point.
`CommandRouter` validates, checks identity, then the per-player idempotency cache; a cached successful command returns
the original result with `duplicate: true` and does **not** run the handler again. Failures are not cached. The default
cache is TTL 10 minutes with at most 256 entries per player and a global LRU cap of 1024 player buckets; the cache is
process-local (not in snapshots), so a retry after a restart re-executes. Handlers validate their own payloads and
mutate authoritative state; clients never send final state.

Reference-handler specifics (not kernel protocol): `move` clamps to `±boundsHalfExtent`, limits each accepted step to
`moveSpeed * dt + 0.75` units with `dt` clamped to 0.05..1s, and returns the accepted `{x,z,yaw}`. Chat strips control
characters and enforces length/rate rules from the ruleset. Garden actions check plot ownership, overlap and crop stage.

**Tick ordering.** The reference room advances a tick by exactly `1000 / tickRateHz` ms per callback (never the
measured wall-clock delta). One tick expires overdue timed quests, runs every synchronous feature `onTick` hook,
advances player movement/NPCs, writes interest snapshots, then marks the world dirty and may schedule an auto-save.
Feature hooks are synchronous so a module cannot finish after the snapshot it was meant to affect. Calendar dates,
environment weather and timed quests use the host's injected clock; a deterministic host run injects a clock advanced
in lockstep with ticks, while production uses wall time (ticks do not catch up after a pause).

## Interest

The kernel declares the contract; the world SDK owns the grid.

- Ground-plane 2D (`x`,`z`) grid; bucket size, `enterRadius` and `exitRadius` come from the ruleset's
  `interest` block (reference defaults: 12/16/8, hysteresis 16/12).
- An entity enters visibility inside `enterRadius` and remains until farther than `exitRadius`; this prevents edge
  flicker.
- Only players connected right now are interest-bearing. Disconnected players stay in the host snapshot but are not
  sent. Garden plots are static interest entities; crops/claims are views over authoritative state. Host NPCs are
  host-local visual actors sent to every observer (no distance filter); they are not kernel entities, have no session,
  and are not persisted. A world may configure host-local `npcSeparation`; it only nudges overlapping NPCs apart on the
  host, and clients receive the resulting authoritative x/z with no extra fields and cannot influence separation. A world
  may also configure host-local `npcPlayerAvoidance`: walking NPCs then A* detour around connected players near their
  current leg, or wait (`speed: 0`) when no detour exists, so only the authoritative x/z/speed they report changes — no
  extra fields, events, saves or client control.
- The reference host does **not** sync entities through Colyseus schema. Synced room state only carries tiny metadata
  (`worldId`, `shardId`, `rulesetHash`, `tick`, `time`, `playerCount`). Each client receives a grouped
  `world:interest` message per tick with only its visible entities:

```ts
interface InterestPayload {
  tick: number;
  worldTimeSeconds: number;
  serverTime: number;              // Unix seconds
  worldId: string;
  shardId: string;
  self: { pubkey: string; x: number; z: number;   // self is not repeated in players
          energy?: number; energyMax?: number;    // only when the Garden enables energy
          coins?: number;                         // only when the world configures coins (effective balance)
          inventory: Record<string, number>;
          quests?: Array<
            | { npcId: string; npcName: string; questId: string; title: string; item: string;
                count: number; have: number; repeatable?: true; expiresAt?: number; remainingSeconds?: number;
                step?: number; stepCount?: number;
                status: "active" | "done";
                reward: { items: Record<string, number>; energy: number | null; coins?: number } }
            | { npcId: string; npcName: string; questId: string; title: string;
                items: Array<{ item: string; count: number; have: number }>; repeatable?: true;
                expiresAt?: number; remainingSeconds?: number; step?: number; stepCount?: number;
                status: "active" | "done";
                reward: { items: Record<string, number>; energy: number | null; coins?: number } }>;
            // present (possibly []) only when at least one NPC configures quests; single-stack quests carry
            // item/count/have, multi-objective quests carry items and omit those three legacy fields;
            // expiresAt/remainingSeconds are present only for active timed quests; step/stepCount only for active
            // quests with steps, whose need display reflects the current step
          tools?: Array<{ id: string; name: string; effect: string; value: number;
                          uses?: number; usesLeft?: number }>;
            // present (possibly []) only when the world configures tools; owned tools only;
            // uses/usesLeft are present only for charge-limited tools (usesLeft is remaining 0..uses)
          toolUpgrades?: Array<{ fromToolId: string; toToolId: string; name: string; cost: number }>;
            // present only when the world configures at least one tool upgrade;
            // offers in tool config order; clients render only offers for owned source tools
          equippedTool?: string | null;
            // present whenever the world configures tools: active id in equip mode, else null
        };
  season?: { index: number; id: string; name: string; crop: string | null; growthMultiplier: number;
             progress: number; remainingSeconds: number };  // only when the Garden enables seasons
  environment?: { timeOfDay: { hour: number; phase: "night" | "dawn" | "day" | "dusk"; darkness: number };
                  weather?: { index: number; id: string; name: string; energyRegenMultiplier: number;
                              cropGrowthMultiplier: number; watersCrops: boolean; progress: number; remainingSeconds: number;
                              next: { index: number; id: string; name: string } } };
                  // only when the world configures an environment; weather only with a cycle
  players: Array<{ pubkey: string; name: string; x: number; z: number; yaw: number }>;
  plots: Array<{ plotId: string; x: number; z: number; width: number; depth: number; owner: string | null;
                 crop: { crop: string; plantedAt: number; watered: boolean; stage: 0|1|2|3; readyAt: number;
                         pest?: true } | null }>;
  npcs: Array<{ id: string; name: string; kind: string; avatar: string; x: number; z: number; yaw: number; speed: number;
                 talkable: boolean; activity: string | null;
                 trades?: Array<{ id: string; label: string; remaining?: number }>; // remaining only for stocked trades
                 needs?: Array<{ id: string; value: number; max: number }> }>;
}
```

`npcs` is a host-local extension for the reference world rooms (the kernel does not define NPCs); `speed` is the
current follower speed and `0` when the actor is stopped. `avatar` is a host-config presentation hint (`wren`,
`gardener`, `merchant`, `dog`, `hen`, `cow` or `sheep` in the reference host) naming which rig the client should use;
it is not gameplay state and clients fall back to Wren/sprout/boxes if that rig is unavailable. Animal rigs load only
Idle/Walk and map a missing Run to Walk. `talkable` is true when the NPC has base scripted dialogue, at least one contextual dialogue rule or a
dialogue tree; clients should prompt only those actors, while the host re-checks dialogue, range and session state on the
command. `activity`
is the active schedule segment's label, the current utility-AI activity label, or `null` when the NPC has neither; a host
with schedules picks the segment for `elapsedSeconds % cycleSeconds` using half-open `[from, to)` intervals and resets
the NPC to that segment's route start on a change. `needs` is present only for needs-driven utility NPCs (in config
order, with current raw need values and their max; absent for route/schedule NPCs) and is read-only HUD display data:
clients must not treat it as authoritative scoring input or assume it is signed. Clients receive every configured NPC on
every interest tick and must treat its transform and activity as authoritative. A host may instead configure **needs-driven utility AI** on an NPC (`needs` + `activities`, not combined with a schedule; see HOSTING), deterministic unless optional host-config `utilityRandomness` is set: needs grow per tick, each activity
scores `utility + satisfiedNeed × weight + weatherUtility[currentWeather] + timeOfDayUtility[currentPhase] +
playerPresenceBonus` (modifier maps are validated host config, missing entries/worlds without environment contribute 0;
the presence bonus is the activity's configured `near` or `alone` value depending on whether any connected player is
within its `playerUtility.radius` of that activity's snapped route start, derived from authoritative host positions; ties
keep config order). With `utilityRandomness: { jitter, seed }` and `jitter > 0` (requires needs+activities; jitter
0..1000 default 0, seed integer 0..2147483647 default 0), the host adds an independent seeded uniform offset in
`[-jitter, +jitter]` to every activity score at each decision and picks the highest resulting score; the seed, jitter and
per-NPC draw counter (`WorldSave.npcUtilityDraws`, host-local, validated, never exported) are never sent to clients, and
restarts continue the same draw sequence. Without randomness (or with jitter 0) choices are fully deterministic and no
draws are consumed. The chosen activity walks its route for a configured duration and applies relief to its need
at the end before the next choice. Scoring runs only at creation and activity boundaries with the clock at that instant,
so weather/phase changes and players joining, leaving or moving do not interrupt a running activity. The wire shape adds
only the optional read-only `needs` array described above: `activity` carries the current label and `x/z/yaw/speed` the
current pose. Need **values** persist host-locally in `WorldSave.npcNeeds` (validated on load, clamped to the current
max, mirrored after creation and every tick; this is the one part of utility NPC state that survives restart); the
active activity id, remaining timer and pose are ephemeral. On restart the host restores needs and any random draw
counter, re-scores the initial activity from them at the current clock (continuing the seeded sequence for random
utility NPCs) and re-enters that activity's route start with a full duration. `npcNeeds` and `npcUtilityDraws` are
host-local save state and are not in soft exports/imports, portal tickets, the signed manifest or `/worlds`. NPC routes, schedules, needs/activities,
dialogue lines and talk state are host config/session state and are not part of the signed manifest `gameplay`
descriptor or portal exports. The reference client renders host NPCs with
`/world-assets/villager/villager.glb` (five clips) and players with `/world-assets/spike/sprout.glb`; that avatar choice
is cosmetic client presentation, not protocol data.

The host sends `world:interest` and `world:event` to clients and receives `world:command`; results go back on
`world:command-result` with the originating `commandId`. Chat/emote, Garden, generic `player:action`, `npc:talk`,
`rest`, `tool:upgraded` and `quest` events are broadcast as `world:event { type, data }`. Colyseus schema is the room metadata channel; interest is the entity channel.

Confidence in an entity's position depends on the host and the room tick; this is a reference interest filter, not a
large-scale MMO interest architecture.

## Nostr world offer (kind 37025)

Distinct parameterized replaceable kind **37025** (not Play's host offer 37022). It is registered in `buzz-core` as
`KIND_WORLD_OFFER` (and in `ALL_KINDS`). Relay handling now mirrors host offers: kind 37025 is a global-only
MessagesWrite kind, and non-member hosts may publish it through the NIP-98 HTTP bridge; storage uses the standard
parameterized-replaceable d-tag path. The reference host can publish offers when `offerRelayUrls` is configured and
query relays for `/directory` when `directoryRelayUrls` is configured. **Production relays must be redeployed** with
this build for publication to work. `buildWorldOfferEvent` returns the complete signed NIP-01 event; `GET /offers`
still returns the local JSON directory view. Kind **27000** is registered as the ephemeral `KIND_PLAYER_SESSION_PROOF`;
session proofs and portal-consent events are local host-auth/player events and are never published or stored.

- `kind`: 37025; `created_at`: now; `pubkey`: server key (or bound operator key); content: JCS of the signed manifest.
- Tags: `["d", "worldId:shardId:serverId"]`, `["t","creaton-world-server"]`, `["world", worldId]`,
  `["shard", shardId]`, `["server", serverId]`, `["ruleset", rulesetHash]`, `["manifest", manifestHash]`,
  `["expiration", String(manifest.expiresAt)]`, `["protocol", protocolVersion]`.
- Verification (`parseWorldOfferEvent`): NIP-01 event signature via nostr-tools, kind, tag set, `d` consistency,
  manifest signature/expiry (unless disabled), event pubkey is server or operator pubkey, world/server/ruleset tags,
  live shard, manifest hash tag, expiration tag equal to manifest expiry. Expired/unparseable offers return
  `{ ok: false, reason: "stale_offer" }` etc.; directory clients hide them.
- **Directory only:** an offer is never a join credential. Joining still requires a signed `join` proof; cross-host
  travel requires a player-consented ticket plus a signed `portal-accept` proof.

Discovery/ranking/reputation and relay publication are the next layer, not v0.

## Compatibility and change policy

v0 is an experimental protocol with one reference implementation. Any change to canonicalization, signed fields,
domains, import semantics or the manifest preimage must bump `PROTOCOL_VERSION` and/or the relevant domain; existing
hashes change. Ruleset changes only create a new ruleset namespace. Tests are the executable reference for every
verification path listed above.
