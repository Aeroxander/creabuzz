import { sha256Hex } from "@creaton/game-framework";
import {
  calendarCropProgress,
  calendarDayIndexAt,
  cropForHarvestItem,
  cropTotalDays,
  validateWorldSave,
  MAX_COINS,
  MAX_PLAYER_TOOLS,
  MAX_TOOL_USES,
  MAX_TRADE_STOCK,
  normalizeGardenEnergy,
  type WorldRuntime,
  type WorldSave,
} from "@creaton/game-mmorpg";

/** Recursively sort object keys so a state hash is independent of insertion order. */
function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const child = record[key];
      if (child !== undefined) sorted[key] = canonicalValue(child);
    }
    return sorted;
  }
  return value;
}

/** Canonical JSON: object keys sorted, arrays in order, `undefined` members omitted like JSON. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value));
}

/** Stable content hash of the authoritative world state used to compare replays and restarts. */
export function stateHash(state: unknown): string {
  return sha256Hex(canonicalJson(state));
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/**
 * Check durable, implementation-independent invariants of one live world.
 *
 * These are intentionally not a shadow model of the rules: they are properties
 * that must hold after every tick, command, crash/restart or replay. A failing
 * check returns a human-readable line; the simulator prints the seed, options
 * and event log so the exact run can be reproduced.
 */
export function checkWorldInvariants(runtime: WorldRuntime, nowSeconds?: number): string[] {
  const failures: string[] = [];
  const state: WorldSave = runtime.state;
  const world = runtime.world;
  const garden = world.garden;
  const coins = world.coins;
  const toolIds = new Set((world.tools ?? []).map((tool) => tool.id));
  const tradeById = new Map<string, ReadonlyMap<string, { stock: number | null }>>();
  for (const npc of world.npcs) {
    const trades = new Map<string, { stock: number | null }>();
    for (const trade of npc.trades ?? []) trades.set(trade.id, { stock: trade.stock });
    tradeById.set(npc.id, trades);
  }
  const plotIds = new Set((garden?.plots ?? []).map((plot) => plot.plotId));
  const claims = state.claims.claims;

  if (!validateWorldSave(state)) failures.push("state fails validateWorldSave");
  if (state.worldId !== world.worldId) failures.push(`state.worldId ${state.worldId} != ${world.worldId}`);
  if (state.shardId !== world.shardId) failures.push(`state.shardId ${state.shardId} != ${world.shardId}`);
  if (state.kind !== world.kind) failures.push(`state.kind ${state.kind} != ${world.kind}`);
  if (state.rulesetHash !== runtime.rulesetHash) failures.push("state.rulesetHash != runtime.rulesetHash");

  // Clock: persisted snapshot equals live clock, and tick comes from elapsed time.
  const clock = runtime.clock;
  if (state.clock.tick !== clock.tick) failures.push(`state.clock.tick ${state.clock.tick} != live ${clock.tick}`);
  if (state.clock.elapsedSeconds !== clock.elapsedSeconds) {
    failures.push(`state.clock.elapsedSeconds ${state.clock.elapsedSeconds} != live ${clock.elapsedSeconds}`);
  }
  if (state.clock.tickRateHz !== runtime.settings.tickRateHz) {
    failures.push(`state.clock.tickRateHz ${state.clock.tickRateHz} != settings ${runtime.settings.tickRateHz}`);
  }
  if (!isNonNegativeInteger(state.clock.tick)) failures.push("clock.tick is not a non-negative integer");
  if (!Number.isFinite(state.clock.elapsedSeconds) || state.clock.elapsedSeconds < 0) {
    failures.push("clock.elapsedSeconds is invalid");
  } else if (state.clock.tick !== Math.floor(state.clock.elapsedSeconds * state.clock.tickRateHz)) {
    failures.push("clock.tick does not equal floor(elapsedSeconds * tickRateHz)");
  }
  if (runtime.playerCount > world.playerCapacity) failures.push("connected players exceed playerCapacity");
  for (const pubkey of runtime.activePubkeys) {
    if (!Object.hasOwn(state.players, pubkey)) failures.push(`active session ${pubkey} has no stored player`);
  }

  // Ledger: runtime's in-memory view must be the snapshot view, with unique entries.
  const ledger = runtime.ledger.toJSON();
  if (canonicalJson(state.ledger) !== canonicalJson(ledger)) failures.push("state.ledger is stale versus runtime.ledger");
  if (new Set(ledger.portalNonces).size !== ledger.portalNonces.length) failures.push("ledger has duplicate portal nonces");
  if (new Set(ledger.usedExports).size !== ledger.usedExports.length) failures.push("ledger has duplicate export ids");
  const authProofs = ledger.usedAuthProofs ?? [];
  if (new Set(authProofs).size !== authProofs.length) failures.push("ledger has duplicate auth proof ids");

  const half = runtime.settings.boundsHalfExtent;
  for (const [key, player] of Object.entries(state.players)) {
    if (player.pubkey !== key) failures.push(`player key ${key} != stored pubkey ${player.pubkey}`);
    if (!Number.isFinite(player.x) || !Number.isFinite(player.z) || Math.abs(player.x) > half + 1e-9 || Math.abs(player.z) > half + 1e-9) {
      failures.push(`player ${key} has out-of-bounds position (${player.x}, ${player.z})`);
    }
    for (const [item, count] of Object.entries(player.inventory)) {
      if (!isNonNegativeInteger(count)) failures.push(`player ${key} inventory ${item} is not a non-negative integer`);
    }
    if (coins !== undefined) {
      const effective = player.coins ?? coins.starting;
      if (!Number.isInteger(effective) || effective < 0 || effective > MAX_COINS) {
        failures.push(`player ${key} has invalid coin balance ${effective}`);
      }
    }
    if (garden?.energy !== undefined) {
      const effective = normalizeGardenEnergy(player.energy ?? garden.energy.starting, garden.energy);
      if (!Number.isFinite(effective) || effective < 0 || effective > garden.energy.max) {
        failures.push(`player ${key} has invalid energy ${String(player.energy)}`);
      }
    }
    if (world.tools !== undefined) {
      const tools = player.tools ?? [];
      if (new Set(tools).size !== tools.length) failures.push(`player ${key} owns duplicate tools`);
      if (tools.length > MAX_PLAYER_TOOLS) failures.push(`player ${key} owns more than ${MAX_PLAYER_TOOLS} tools`);
      for (const toolId of tools) {
        if (!toolIds.has(toolId)) failures.push(`player ${key} owns unconfigured tool ${toolId}`);
      }
      for (const [toolId, uses] of Object.entries(player.toolUses ?? {})) {
        if (!toolIds.has(toolId)) failures.push(`player ${key} has uses for unconfigured tool ${toolId}`);
        if (!isNonNegativeInteger(uses) || uses > MAX_TOOL_USES) failures.push(`player ${key} tool ${toolId} has invalid uses ${uses}`);
      }
      if (world.toolMode === "equip" && player.equippedTool !== undefined && !tools.includes(player.equippedTool)) {
        failures.push(`player ${key} equips an unowned tool ${player.equippedTool}`);
      }
      if (world.toolMode !== "equip" && player.equippedTool !== undefined) {
        failures.push(`player ${key} has equippedTool in non-equip mode`);
      }
    }
    for (const [npcId, counts] of Object.entries(player.tradeCounts ?? {})) {
      const trades = tradeById.get(npcId);
      if (trades === undefined) {
        failures.push(`player ${key} has trade counts for unknown NPC ${npcId}`);
        continue;
      }
      for (const [tradeId, count] of Object.entries(counts)) {
        const trade = trades.get(tradeId);
        if (trade === undefined) {
          failures.push(`player ${key} has count for unknown trade ${npcId}/${tradeId}`);
          continue;
        }
        if (!isNonNegativeInteger(count) || count < 1) failures.push(`player ${key} trade ${npcId}/${tradeId} has invalid count ${count}`);
        if (trade.stock !== null && count > trade.stock) {
          failures.push(`player ${key} trade ${npcId}/${tradeId} count ${count} exceeds stock ${trade.stock}`);
        }
        if (count > MAX_TRADE_STOCK) failures.push(`player ${key} trade ${npcId}/${tradeId} count ${count} exceeds global cap`);
      }
    }
    for (const [npcId, quests] of Object.entries(player.quests ?? {})) {
      const npc = world.npcs.find((candidate) => candidate.id === npcId);
      if (npc?.quests === undefined) failures.push(`player ${key} has quest state for NPC ${npcId} without quests`);
      for (const [questId, status] of Object.entries(quests ?? {})) {
        if (npc !== undefined && !(npc.quests ?? []).some((quest) => quest.id === questId)) {
          failures.push(`player ${key} has state for unknown quest ${npcId}/${questId}`);
        }
        if (status !== "active" && status !== "done") failures.push(`player ${key} quest ${npcId}/${questId} has invalid status ${String(status)}`);
      }
    }
    if (player.shipment !== undefined) {
      if (garden?.shipping === undefined || garden.cropTable === undefined) {
        failures.push(`player ${key} has a shipment in a world without shipping`);
      } else {
        let expectedValue = 0;
        let consistent = true;
        for (const [item, count] of Object.entries(player.shipment.items)) {
          if (!isNonNegativeInteger(count) || count < 1) {
            failures.push(`player ${key} shipment item ${item} has invalid count ${count}`);
            consistent = false;
            continue;
          }
          const crop = cropForHarvestItem(garden.cropTable, item);
          const recipe = Object.values(garden.cooking?.recipes ?? {}).find((candidate) => candidate.resultItem === item);
          const unitPrice = crop?.sellPrice ?? recipe?.sellPrice;
          if (unitPrice === undefined) {
            failures.push(`player ${key} shipment contains unshippable item ${item}`);
            consistent = false;
            continue;
          }
          expectedValue += unitPrice * count;
        }
        if (!Number.isSafeInteger(player.shipment.value) || player.shipment.value < 0) {
          failures.push(`player ${key} shipment value is invalid ${player.shipment.value}`);
        } else if (consistent && player.shipment.value !== expectedValue) {
          failures.push(`player ${key} shipment value ${player.shipment.value} != item sum ${expectedValue}`);
        }
      }
    }
  }

  // Garden field state: claims and crops only on configured plots, with matching bounds.
  for (const [claimId, claim] of Object.entries(claims)) {
    const plot = garden?.plots.find((candidate) => candidate.plotId === claimId);
    if (plot === undefined) {
      failures.push(`claim ${claimId} does not name a configured plot`);
    } else if (
      claim.bounds.x !== plot.x ||
      claim.bounds.z !== plot.z ||
      claim.bounds.width !== plot.width ||
      claim.bounds.depth !== plot.depth
    ) {
      failures.push(`claim ${claimId} bounds do not match plot config`);
    }
    if (typeof claim.owner !== "string" || claim.owner.length === 0) failures.push(`claim ${claimId} has no owner`);
    if (!Object.hasOwn(state.players, claim.owner)) failures.push(`claim ${claimId} owner ${claim.owner} has no stored player`);
  }
  for (const plotId of Object.keys(state.tilled ?? {})) {
    if (!plotIds.has(plotId)) failures.push(`tilled plot ${plotId} is not configured`);
    if (claims[plotId] === undefined) failures.push(`tilled plot ${plotId} has no claim`);
  }
  for (const [plotId, crop] of Object.entries(state.crops)) {
    if (!plotIds.has(plotId)) failures.push(`crop ${plotId} is not on a configured plot`);
    if (claims[plotId] === undefined) failures.push(`crop ${plotId} has no claim`);
    if (garden?.cropTable === undefined) {
      failures.push(`crop ${plotId} exists without a crop table`);
      continue;
    }
    const definition = garden.cropTable[crop.crop];
    if (definition === undefined) {
      failures.push(`crop ${plotId} has unknown crop ${crop.crop}`);
      continue;
    }
    if (typeof crop.watered !== "boolean") failures.push(`crop ${plotId} watered is not a boolean`);
    if (garden.calendar !== undefined) {
      const totalDays = cropTotalDays(definition);
      if (!isNonNegativeInteger(crop.daysGrown ?? 0)) failures.push(`crop ${plotId} daysGrown is invalid ${String(crop.daysGrown)}`);
      else if ((crop.daysGrown ?? 0) > totalDays) failures.push(`crop ${plotId} daysGrown ${crop.daysGrown} exceeds ${totalDays}`);
      if (crop.harvests !== undefined && (!isNonNegativeInteger(crop.harvests) || crop.harvests > 1_000_000)) {
        failures.push(`crop ${plotId} harvests is invalid ${String(crop.harvests)}`);
      }
      const progress = calendarCropProgress(crop, definition);
      if (progress.stage < 0 || progress.stage > 3) failures.push(`crop ${plotId} stage out of range`);
    }
  }

  // Calendar: anchor exists, day index never runs ahead of the computed day.
  if (garden?.calendar !== undefined && garden.seasons !== undefined) {
    if (state.calendar === undefined) {
      failures.push("calendar garden has no calendar state");
    } else {
      // Simulators pass their injected clock time; when omitted, derive it from
      // the persisted anchor plus elapsed world time (exact when the world
      // started on a day boundary, which the simulator guarantees).
      const currentSeconds = nowSeconds ?? state.calendar.anchor + runtime.clock.elapsedSeconds;
      const expected = calendarDayIndexAt(garden.calendar, state.calendar, currentSeconds);
      if (state.calendar.anchor > currentSeconds + 1e-6) failures.push("calendar anchor is in the future");
      if (!isNonNegativeInteger(state.calendar.dayIndex)) failures.push("calendar dayIndex is not a non-negative integer");
      else if (state.calendar.dayIndex > expected) failures.push(`calendar dayIndex ${state.calendar.dayIndex} is ahead of ${expected}`);
      else if (expected - state.calendar.dayIndex > 1) failures.push(`calendar dayIndex lags ${expected} by more than one day`);
    }
  }

  // NPC persistent state: only utility NPCs may have needs/draw counters.
  const utilityNpcs = world.npcs.filter((npc) => npc.needs !== undefined);
  const randomUtilityNpcs = utilityNpcs.filter((npc) => (npc.utilityRandomness?.jitter ?? 0) > 0);
  for (const [npcId, needs] of Object.entries(state.npcNeeds ?? {})) {
    const npc = utilityNpcs.find((candidate) => candidate.id === npcId);
    if (npc === undefined) {
      failures.push(`npcNeeds has non-utility NPC ${npcId}`);
      continue;
    }
    for (const [needId, value] of Object.entries(needs ?? {})) {
      if (!npc.needs?.some((need) => need.id === needId)) failures.push(`npcNeeds has unknown need ${npcId}/${needId}`);
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) failures.push(`npc ${npcId} need ${needId} is invalid ${String(value)}`);
    }
  }
  for (const npcId of Object.keys(state.npcUtilityDraws ?? {})) {
    if (!randomUtilityNpcs.some((npc) => npc.id === npcId)) failures.push(`npcUtilityDraws has NPC ${npcId} without random utility`);
  }
  if (utilityNpcs.length === 0 && (state.npcNeeds !== undefined || state.npcUtilityDraws !== undefined)) {
    failures.push("world without utility NPCs persisted npcNeeds/npcUtilityDraws");
  }

  return failures;
}
