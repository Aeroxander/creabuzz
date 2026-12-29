import type { JsonValue } from "@creaton/game-framework";
import type { ClaimStore } from "@creaton/game-claims";
import type { SoftState, TransferLedgerSnapshot } from "@creaton/game-world-sdk";
import {
  MAX_COINS,
  MAX_FRIENDSHIP_POINTS,
  MAX_NPC_NEED_VALUE,
  MAX_PLAYER_TOOLS,
  MAX_TOOL_ID_LENGTH,
  MAX_TOOL_USES,
  MAX_TRADE_STOCK,
  type ResolvedWorldCoins,
  type ResolvedToolDefinition,
  type WorldKind,
} from "./config.js";

/**
 * Snapshot format. Version 2 stores Garden claims as a `ClaimStore` from
 * `@creaton/game-claims`; version 1 snapshots used the old flat map and are
 * refused rather than migrated.
 */
export const SAVE_FORMAT_VERSION = 2;

/** Upper bound for a persisted quest acceptance host-clock timestamp (Unix seconds). */
export const MAX_QUEST_ACCEPTED_AT = 1e15;

/** Upper bound for a persisted count of completed intermediate quest steps. */
export const MAX_QUEST_STEP = 7;

/** Upper bound for a persisted count of random utility draws consumed by one NPC. */
export const MAX_NPC_UTILITY_DRAWS = 1_000_000_000;

/** Upper bound on a persisted friendship host-day key, in characters. */
export const MAX_FRIENDSHIP_DAY_KEY_LENGTH = 64;

/** Lifecycle of one player's NPC quest: accepted and hand-in pending, or completed. */
export type QuestStatus = "active" | "done";

/** Per-player quest statuses keyed by NPC id, then quest id. Host-local only. */
export type StoredPlayerQuests = Record<string, Record<string, QuestStatus>>;

/** Per-player timed quest acceptance times keyed by NPC id, then quest id. Host-local only. */
export type StoredPlayerQuestAcceptedAt = Record<string, Record<string, number>>;

/** Per-player intermediate quest step counts keyed by NPC id, then quest id. Host-local only. */
export type StoredPlayerQuestSteps = Record<string, Record<string, number>>;

/** Per-player completed trade counts keyed by NPC id, then trade id. Host-local only. */
export type StoredPlayerTradeCounts = Record<string, Record<string, number>>;

/** Per-player villager friendship points keyed by NPC id. Host-local only. */
export type StoredPlayerFriendship = Record<string, number>;

/** Per-player host-day key of the last friendship-awarding talk, keyed by NPC id. Host-local only. */
export type StoredPlayerFriendshipTalkDays = Record<string, string>;

export interface StoredPlayer {
  pubkey: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
  inventory: Record<string, number>;
  /** Non-reserved portable soft fields imported from another host. */
  profile: Record<string, JsonValue>;
  /**
   * Host-local gardening energy. Absent until an energy-enabled Garden
   * initializes it; never part of portable soft state or exports.
   */
  energy?: number;
  /**
   * Host-local NPC quest progress keyed by NPC id, then quest id. Absent until
   * the player first accepts a quest; never part of portable soft state, soft
   * exports/imports or portal payloads.
   */
  quests?: StoredPlayerQuests;
  /**
   * Host-local count of completed intermediate quest steps keyed by NPC id,
   * then quest id (0..MAX_QUEST_STEP). Absent until the player first completes
   * an intermediate step; never part of portable soft state, soft
   * exports/imports or portal payloads.
   */
  questSteps?: StoredPlayerQuestSteps;
  /**
   * Host-local host-clock epoch seconds when each active timed quest was
   * accepted, keyed by NPC id, then quest id. Absent until the player first
   * accepts a timed quest; never part of portable soft state, soft
   * exports/imports or portal payloads.
   */
  questAcceptedAt?: StoredPlayerQuestAcceptedAt;
  /**
   * Host-local completed barter trade counts keyed by NPC id, then trade id.
   * Absent until the player first completes a stocked trade; never part of
   * portable soft state, soft exports/imports, portal payloads or the
   * world-save top level.
   */
  tradeCounts?: StoredPlayerTradeCounts;
  /**
   * Host-local villager friendship points keyed by NPC id, capped at the
   * configured world maximum when awarded. Absent until the player first earns
   * points; never part of portable soft state, soft exports/imports, portal
   * payloads or the world-save top level.
   */
  friendship?: StoredPlayerFriendship;
  /**
   * Host-local host-day key of the last talk that granted friendship points,
   * keyed by NPC id. Keeps talk gains to one per NPC per host day. Absent until
   * the player first earns talk points; never part of portable soft state,
   * soft exports/imports, portal payloads or the world-save top level.
   */
  friendshipTalkDays?: StoredPlayerFriendshipTalkDays;
  /**
   * Host-local tool ids unlocked by NPC quest rewards or barter trades, in
   * grant order. Absent until the player first unlocks a tool; never part of
   * portable soft state, soft exports/imports or portal payloads.
   */
  tools?: string[];
  /**
   * Host-local remaining charges for tools that configure `uses`. Absent until
   * the player first consumes or is granted a charge-limited tool; never part
   * of portable soft state, soft exports/imports or portal payloads.
   */
  toolUses?: Record<string, number>;
  /**
   * Host-local id of the tool the player currently equips in an `equip`-mode
   * world. Trimmed tool id; absent until resolved (or in stack worlds, which
   * never set it). Never part of portable soft state, soft exports/imports,
   * portal payloads or the world-save top level.
   */
  equippedTool?: string;
  /**
   * Host-local coin balance. Absent until the player first receives or spends
   * coins; the effective balance then falls back to the world's configured
   * `coins.starting`. Never part of portable soft state, soft exports/imports,
   * portal payloads or the world-save top level. Ignored by coin-free worlds.
   */
  coins?: number;
  /**
   * Host-local shipping bin contents waiting for the next shared-day payday:
   * harvested item ids and counts plus their total sale value. Present only
   * after the player ships something in a calendar world with shipping; never
   * part of portable soft state, soft exports/imports, portal payloads, the
   * world-save top level, or `/worlds`.
   */
  shipment?: { items: Record<string, number>; value: number };
  updatedAt: number;
}

export interface CropRecord {
  crop: string;
  plantedAt: number;
  watered: boolean;
  /**
   * Effective growth duration frozen at planting while Garden seasons or a
   * weather cycle are enabled. Absent on crops planted before those features
   * (or while both are disabled), which fall back to the configured
   * `growSeconds`.
   */
  growSeconds?: number;
  /** Favored season id that shortened this crop's growth at planting time. */
  season?: string;
  /**
   * Unix seconds when pests appeared on this crop. Present only while pests
   * are active; growth is frozen at this time until a player clears them.
   * Absent on old saves and in pest-free worlds.
   */
  pest?: number;
  /**
   * Absolute Unix seconds when this crop becomes ready. Recorded when pests
   * first appear (so their pause can be added back on clearing) and kept
   * afterwards; its presence also marks that this crop has already had its
   * one pest, so clearing never respawns one. Absent on pest-free crops, which
   * keep deriving ready time from `plantedAt + growSeconds` exactly as before.
   */
  readyAt?: number;
  /**
   * Watered nights accumulated in a day-based calendar Garden. Absent on
   * legacy time-based crops and on old saves, which are treated as zero days
   * when a calendar is added to an existing world.
   */
  daysGrown?: number;
  /** Number of harvests already taken from a regrowing daily crop. */
  harvests?: number;
}

export interface WorldClockData {
  seed: string;
  tickRateHz: number;
  elapsedSeconds: number;
  tick: number;
}

/**
 * Everything persisted for one live shard. Plaza saves no claims/crops because
 * its optional feature module is absent; Garden uses the same save shape.
 * Garden claims use the `ClaimStore` shape owned by `@creaton/game-claims`,
 * keyed by plot id (= claim id).
 */
export interface WorldSave {
  formatVersion: typeof SAVE_FORMAT_VERSION;
  worldId: string;
  shardId: string;
  kind: WorldKind;
  rulesetHash: string;
  clock: WorldClockData;
  players: Record<string, StoredPlayer>;
  claims: ClaimStore;
  crops: Record<string, CropRecord>;
  ledger: TransferLedgerSnapshot;
  /**
   * Current utility-AI need values, keyed by NPC id then need id, as raw
   * (unrounded) numbers. Host-local simulation state; absent on old saves and
   * on worlds without utility NPCs so their save shape stays unchanged. Never
   * part of portable soft state, exports/imports, manifests, `/worlds` or
   * portal payloads. Active activity, remaining timer and pose are deliberately
   * not persisted; a restart re-derives them from these values.
   */
  npcNeeds?: Record<string, Record<string, number>>;
  /**
   * Number of host-owned random utility draws consumed per NPC id, as raw
   * integers. Host-local simulation state: the key is present only while at
   * least one utility NPC configured with `jitter > 0` has consumed draws, and
   * then carries one entry for every utility NPC configured with `jitter > 0`
   * (including any that has consumed zero draws). It is absent for deterministic
   * worlds and old saves so their exact shape stays unchanged. Never part of
   * portable soft state, exports/imports, manifests, `/worlds` or portal
   * payloads.
   */
  npcUtilityDraws?: Record<string, number>;
  /**
   * Shared day-calendar anchor and last applied day index. Host-local
   * simulation state, present only after a calendar Garden initializes it and
   * absent for legacy worlds so their save shape stays unchanged. Never part
   * of portable soft state, exports/imports, manifests, `/worlds` or portals.
   */
  calendar?: { anchor: number; dayIndex: number };
  /**
   * Tilled plot ids in a day-based calendar Garden. Host-local field state:
   * present only after the first till and absent for legacy worlds. Never
   * part of portable soft state, exports/imports, manifests, `/worlds` or
   * portals.
   */
  tilled?: Record<string, true>;
}

export function emptyWorldSave(worldId: string, shardId: string, kind: WorldKind, rulesetHash: string, seed: string, tickRateHz: number): WorldSave {
  return {
    formatVersion: SAVE_FORMAT_VERSION,
    worldId,
    shardId,
    kind,
    rulesetHash,
    clock: { seed, tickRateHz, elapsedSeconds: 0, tick: 0 },
    players: {},
    claims: { claims: {} },
    crops: {},
    ledger: { portalNonces: [], usedExports: [], usedAuthProofs: [] },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isUnixSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Whether a value is a valid host-clock quest acceptance timestamp. */
export function isValidQuestAcceptedAt(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_QUEST_ACCEPTED_AT;
}

/** Whether a value is a valid count of completed intermediate quest steps. */
function isValidQuestStep(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_QUEST_STEP;
}

function isJsonValue(value: unknown, ancestors: Set<object> = new Set()): value is JsonValue {
  if (value === null) return true;
  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object": {
      if (ancestors.has(value)) return false;
      ancestors.add(value);
      let valid = true;
      if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
          if (!(index in value) || !isJsonValue(value[index], ancestors)) {
            valid = false;
            break;
          }
        }
      } else if (isPlainObject(value)) {
        for (const child of Object.values(value)) {
          if (!isJsonValue(child, ancestors)) {
            valid = false;
            break;
          }
        }
      } else {
        valid = false;
      }
      ancestors.delete(value);
      return valid;
    }
    default:
      return false;
  }
}

function isValidClaimRecord(claimId: string, value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  if (value.claimId !== claimId || !isNonEmptyString(value.claimId)) return false;
  if (!isNonEmptyString(value.owner)) return false;
  const bounds = value.bounds;
  if (!isPlainObject(bounds)) return false;
  if (
    typeof bounds.x !== "number" ||
    typeof bounds.z !== "number" ||
    typeof bounds.width !== "number" ||
    typeof bounds.depth !== "number" ||
    !Number.isFinite(bounds.x) ||
    !Number.isFinite(bounds.z) ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.depth) ||
    bounds.width <= 0 ||
    bounds.depth <= 0
  ) {
    return false;
  }
  if (
    !Number.isFinite(bounds.x - bounds.width / 2) ||
    !Number.isFinite(bounds.x + bounds.width / 2) ||
    !Number.isFinite(bounds.z - bounds.depth / 2) ||
    !Number.isFinite(bounds.z + bounds.depth / 2)
  ) {
    return false;
  }
  if (!isPlainObject(value.members)) return false;
  for (const [pubkey, role] of Object.entries(value.members)) {
    if (!isNonEmptyString(pubkey)) return false;
    if (role !== "visitor" && role !== "trusted" && role !== "co-owner") return false;
    if (pubkey === value.owner) return false;
  }
  if (!isUnixSeconds(value.createdAt) || !isUnixSeconds(value.lastActiveAt)) return false;
  if (value.expiresAt !== undefined && !isUnixSeconds(value.expiresAt)) return false;
  if (value.label !== undefined && typeof value.label !== "string") return false;
  if (value.metadata !== undefined && !isJsonValue(value.metadata)) return false;
  return true;
}

function isValidClaimStore(value: unknown): value is ClaimStore {
  if (!isPlainObject(value) || !isPlainObject(value.claims)) return false;
  return Object.entries(value.claims).every(([claimId, claim]) => isValidClaimRecord(claimId, claim));
}

/** Structural validation for snapshots read from disk. Semantic checks happen in the runtime. */
export function validateWorldSave(value: unknown): value is WorldSave {
  if (!isRecord(value)) return false;
  if (value.formatVersion !== SAVE_FORMAT_VERSION) return false;
  if (typeof value.worldId !== "string" || typeof value.shardId !== "string") return false;
  if (value.kind !== "plaza" && value.kind !== "garden") return false;
  if (typeof value.rulesetHash !== "string") return false;
  if (!isRecord(value.clock) || typeof value.clock.seed !== "string") return false;
  if (!isRecord(value.players) || !isValidClaimStore(value.claims) || !isRecord(value.crops) || !isRecord(value.ledger)) return false;
  if (!Array.isArray(value.ledger.portalNonces) || !Array.isArray(value.ledger.usedExports)) return false;
  // `usedAuthProofs` is optional so snapshots written before session auth still load.
  if (
    value.ledger.usedAuthProofs !== undefined &&
    (!Array.isArray(value.ledger.usedAuthProofs) || value.ledger.usedAuthProofs.some((id) => typeof id !== "string"))
  ) {
    return false;
  }
  // Utility-AI need values are host-local and optional so old saves and worlds
  // without utility NPCs keep their exact shape. When present, the map must be
  // a plain npcId -> needId -> finite value map bounded by the configured need
  // maximum; empty maps are valid.
  if (value.npcNeeds !== undefined) {
    if (!isPlainObject(value.npcNeeds)) return false;
    for (const [npcId, npcNeeds] of Object.entries(value.npcNeeds)) {
      if (!isNonEmptyString(npcId) || !isPlainObject(npcNeeds)) return false;
      for (const [needId, needValue] of Object.entries(npcNeeds)) {
        if (!isNonEmptyString(needId)) return false;
        if (
          typeof needValue !== "number" ||
          !Number.isFinite(needValue) ||
          needValue < 0 ||
          needValue > MAX_NPC_NEED_VALUE
        ) {
          return false;
        }
      }
    }
  }
  // Random utility draw counts are host-local and optional so old saves and
  // deterministic worlds keep their exact shape. When present, the map must be
  // a plain npcId -> integer count map bounded by MAX_NPC_UTILITY_DRAWS; empty
  // maps are valid.
  if (value.npcUtilityDraws !== undefined) {
    if (!isPlainObject(value.npcUtilityDraws)) return false;
    for (const [npcId, draws] of Object.entries(value.npcUtilityDraws)) {
      if (!isNonEmptyString(npcId)) return false;
      if (
        typeof draws !== "number" ||
        !Number.isInteger(draws) ||
        draws < 0 ||
        draws > MAX_NPC_UTILITY_DRAWS
      ) {
        return false;
      }
    }
  }
  // Shared calendar state is host-local and optional so legacy saves keep
  // their exact shape; when present the anchor must be finite and the applied
  // day index a non-negative integer.
  if (value.calendar !== undefined) {
    if (!isPlainObject(value.calendar)) return false;
    const calendar = value.calendar;
    if (typeof calendar.anchor !== "number" || !Number.isFinite(calendar.anchor)) return false;
    if (
      typeof calendar.dayIndex !== "number" ||
      !Number.isInteger(calendar.dayIndex) ||
      calendar.dayIndex < 0
    ) {
      return false;
    }
  }
  // Tilled plots are host-local calendar state: optional, and when present a
  // plain map of non-empty plot ids to true.
  if (value.tilled !== undefined) {
    if (!isPlainObject(value.tilled)) return false;
    for (const [plotId, tilled] of Object.entries(value.tilled)) {
      if (!isNonEmptyString(plotId) || tilled !== true) return false;
    }
  }
  for (const player of Object.values(value.players)) {
    if (!isRecord(player)) return false;
    if (typeof player.pubkey !== "string" || typeof player.name !== "string") return false;
    if (typeof player.x !== "number" || !Number.isFinite(player.x) || typeof player.z !== "number" || !Number.isFinite(player.z)) {
      return false;
    }
    if (!isRecord(player.inventory) || !isRecord(player.profile)) return false;
    // Energy is host-local and optional: old saves without it still load, while
    // a present value must be a finite non-negative number.
    if (
      player.energy !== undefined &&
      (typeof player.energy !== "number" || !Number.isFinite(player.energy) || player.energy < 0)
    ) {
      return false;
    }
    // Quest progress is host-local and optional so old saves without it still
    // load; a present value must be a plain npcId -> questId -> status map.
    if (player.quests !== undefined) {
      if (!isPlainObject(player.quests)) return false;
      for (const [npcId, npcQuests] of Object.entries(player.quests)) {
        if (!isNonEmptyString(npcId) || !isPlainObject(npcQuests)) return false;
        for (const [questId, status] of Object.entries(npcQuests)) {
          if (!isNonEmptyString(questId)) return false;
          if (status !== "active" && status !== "done") return false;
        }
      }
    }
    // Timed quest acceptance times are host-local and optional so old saves
    // without them still load; a present value must be a plain npcId -> questId
    // -> finite, non-negative timestamp map bounded by MAX_QUEST_ACCEPTED_AT.
    if (player.questAcceptedAt !== undefined) {
      if (!isPlainObject(player.questAcceptedAt)) return false;
      for (const [npcId, npcTimers] of Object.entries(player.questAcceptedAt)) {
        if (!isNonEmptyString(npcId) || !isPlainObject(npcTimers)) return false;
        for (const [questId, acceptedAt] of Object.entries(npcTimers)) {
          if (!isNonEmptyString(questId)) return false;
          if (!isValidQuestAcceptedAt(acceptedAt)) return false;
        }
      }
    }
    // Completed intermediate quest steps are host-local and optional so old
    // saves without them still load; a present value must be a plain
    // npcId -> questId -> integer count map bounded by MAX_QUEST_STEP. Empty
    // maps are valid.
    if (player.questSteps !== undefined) {
      if (!isPlainObject(player.questSteps)) return false;
      for (const [npcId, npcSteps] of Object.entries(player.questSteps)) {
        if (!isNonEmptyString(npcId) || !isPlainObject(npcSteps)) return false;
        for (const [questId, step] of Object.entries(npcSteps)) {
          if (!isNonEmptyString(questId)) return false;
          if (!isValidQuestStep(step)) return false;
        }
      }
    }
    // Trade counts are host-local and optional so old saves without them still
    // load; a present value must be a plain npcId -> tradeId -> integer count
    // map bounded by the historical stock maximum (a count may exceed a stock
    // that was lowered later). Empty maps are valid.
    if (player.tradeCounts !== undefined) {
      if (!isPlainObject(player.tradeCounts)) return false;
      for (const [npcId, npcTrades] of Object.entries(player.tradeCounts)) {
        if (!isNonEmptyString(npcId) || !isPlainObject(npcTrades)) return false;
        for (const [tradeId, count] of Object.entries(npcTrades)) {
          if (!isNonEmptyString(tradeId)) return false;
          if (
            typeof count !== "number" ||
            !Number.isInteger(count) ||
            count < 0 ||
            count > MAX_TRADE_STOCK
          ) {
            return false;
          }
        }
      }
    }
    // Friendship points are host-local and optional so old saves and worlds
    // without friendship keep their exact shape; present values must be a
    // plain npcId -> non-negative integer map bounded by MAX_FRIENDSHIP_POINTS.
    // Empty maps are valid. A save may still name an NPC the current config
    // dropped; the runtime prunes those on open.
    if (player.friendship !== undefined) {
      if (!isPlainObject(player.friendship)) return false;
      for (const [npcId, points] of Object.entries(player.friendship)) {
        if (!isNonEmptyString(npcId)) return false;
        if (
          typeof points !== "number" ||
          !Number.isInteger(points) ||
          points < 0 ||
          points > MAX_FRIENDSHIP_POINTS
        ) {
          return false;
        }
      }
    }
    // Last talk-gain host-day keys are host-local and optional too; present
    // values must be a plain npcId -> bounded non-empty trimmed string map.
    if (player.friendshipTalkDays !== undefined) {
      if (!isPlainObject(player.friendshipTalkDays)) return false;
      for (const [npcId, dayKey] of Object.entries(player.friendshipTalkDays)) {
        if (!isNonEmptyString(npcId)) return false;
        if (
          typeof dayKey !== "string" ||
          dayKey.length === 0 ||
          dayKey.length > MAX_FRIENDSHIP_DAY_KEY_LENGTH ||
          dayKey !== dayKey.trim()
        ) {
          return false;
        }
      }
    }
    // Owned tools are host-local and optional so old saves without them load
    // unchanged; present values must be a bounded list of unique trimmed ids.
    if (player.tools !== undefined) {
      if (!Array.isArray(player.tools) || player.tools.length > MAX_PLAYER_TOOLS) return false;
      const seenTools = new Set<string>();
      for (const tool of player.tools) {
        if (typeof tool !== "string") return false;
        const id = tool.trim();
        if (id.length === 0 || id.length > MAX_TOOL_ID_LENGTH) return false;
        if (seenTools.has(id)) return false;
        seenTools.add(id);
      }
    }
    // The equipped tool is host-local and optional so old saves and stack
    // worlds keep their exact shape. When present it must be a string whose
    // trimmed value is a non-empty tool id of at most MAX_TOOL_ID_LENGTH.
    if (player.equippedTool !== undefined) {
      if (typeof player.equippedTool !== "string") return false;
      const equippedId = player.equippedTool.trim();
      if (equippedId.length === 0 || equippedId.length > MAX_TOOL_ID_LENGTH) return false;
    }
    // Remaining tool charges are host-local and optional so old saves without
    // them still load; a present value must be a plain toolId -> integer
    // 0..MAX_TOOL_USES map. Empty maps are valid.
    if (player.toolUses !== undefined) {
      if (!isPlainObject(player.toolUses)) return false;
      for (const [toolId, remaining] of Object.entries(player.toolUses)) {
        if (!isNonEmptyString(toolId)) return false;
        if (
          typeof remaining !== "number" ||
          !Number.isInteger(remaining) ||
          remaining < 0 ||
          remaining > MAX_TOOL_USES
        ) {
          return false;
        }
      }
    }
    // Coins are host-local and optional so old saves without them still load;
    // a present value must be an integer 0..MAX_COINS.
    if (
      player.coins !== undefined &&
      (typeof player.coins !== "number" ||
        !Number.isInteger(player.coins) ||
        player.coins < 0 ||
        player.coins > MAX_COINS)
    ) {
      return false;
    }
    // Pending shipments are host-local and optional; when present they carry
    // positive integer item counts and a non-negative integer sale value.
    if (player.shipment !== undefined) {
      if (!isPlainObject(player.shipment) || !isPlainObject(player.shipment.items)) return false;
      for (const [item, count] of Object.entries(player.shipment.items)) {
        if (!isNonEmptyString(item)) return false;
        if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 1000000000) {
          return false;
        }
      }
      const value = player.shipment.value;
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > 1000000000000000
      ) {
        return false;
      }
    }
  }
  for (const crop of Object.values(value.crops)) {
    if (!isRecord(crop) || typeof crop.crop !== "string" || typeof crop.plantedAt !== "number" || typeof crop.watered !== "boolean") {
      return false;
    }
    // Season fields are optional so old saves still load; present values must
    // be well formed.
    if (
      crop.growSeconds !== undefined &&
      (typeof crop.growSeconds !== "number" || !Number.isFinite(crop.growSeconds) || crop.growSeconds < 0)
    ) {
      return false;
    }
    if (crop.season !== undefined && typeof crop.season !== "string") return false;
    // Crop pests are optional so old saves and pest-free crop records load
    // unchanged; when present, both the pest time and the stored ready time
    // must be finite, non-negative Unix seconds.
    if (crop.pest !== undefined && !isUnixSeconds(crop.pest)) return false;
    if (crop.readyAt !== undefined && !isUnixSeconds(crop.readyAt)) return false;
    // Daily growth counters are optional so legacy crops load unchanged; when
    // present they are bounded non-negative integers.
    if (
      crop.daysGrown !== undefined &&
      (typeof crop.daysGrown !== "number" ||
        !Number.isInteger(crop.daysGrown) ||
        crop.daysGrown < 0 ||
        crop.daysGrown > 1000000)
    ) {
      return false;
    }
    if (
      crop.harvests !== undefined &&
      (typeof crop.harvests !== "number" ||
        !Number.isInteger(crop.harvests) ||
        crop.harvests < 0 ||
        crop.harvests > 1000000)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Get or create a stored player. Names and the spawn position are only applied
 * when storing a new player; an existing player's saved position is untouched.
 */
export function ensureStoredPlayer(
  save: WorldSave,
  pubkey: string,
  name: string,
  now: number,
  spawn: { x: number; z: number } = { x: 0, z: 0 },
): StoredPlayer {
  const existing = save.players[pubkey];
  if (existing) return existing;
  const player: StoredPlayer = {
    pubkey,
    name,
    x: spawn.x,
    z: spawn.z,
    yaw: 0,
    inventory: {},
    profile: {},
    updatedAt: now,
  };
  save.players[pubkey] = player;
  return player;
}

/**
 * Get the player's quest map, creating it lazily with null-prototype outer and
 * inner records so arbitrary NPC/quest ids cannot collide with object
 * prototype keys. Loaded saves keep their existing maps.
 */
export function ensureStoredQuests(player: StoredPlayer): StoredPlayerQuests {
  if (isPlainObject(player.quests)) return player.quests;
  const created = Object.create(null) as StoredPlayerQuests;
  player.quests = created;
  return created;
}

/** Define an own enumerable data property so arbitrary ids never hit object prototypes. */
function defineRecordValue<T>(record: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(record, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/** Read one player's quest status without creating any state. */
export function getStoredQuestStatus(
  player: StoredPlayer,
  npcId: string,
  questId: string,
): QuestStatus | undefined {
  const quests = player.quests;
  if (!isPlainObject(quests) || !Object.hasOwn(quests, npcId)) return undefined;
  const npcQuests = quests[npcId];
  if (!isPlainObject(npcQuests) || !Object.hasOwn(npcQuests, questId)) return undefined;
  const status = npcQuests[questId];
  return status === "active" || status === "done" ? status : undefined;
}

/**
 * Store one player's quest status, creating the NPC and player maps lazily as
 * null-prototype records. Used for both accepting (`active`) and completing
 * (`done`) a quest.
 */
export function setStoredQuestStatus(
  player: StoredPlayer,
  npcId: string,
  questId: string,
  status: QuestStatus,
): void {
  const quests = ensureStoredQuests(player);
  let npcQuests = Object.hasOwn(quests, npcId) ? quests[npcId] : undefined;
  if (!isPlainObject(npcQuests)) {
    npcQuests = Object.create(null) as Record<string, QuestStatus>;
    defineRecordValue(quests, npcId, npcQuests);
  }
  defineRecordValue(npcQuests, questId, status);
}

/**
 * Remove one player's quest status without touching any other quest. Empty
 * inner and outer maps are pruned, so an expired quest leaves no empty save
 * containers behind. Missing entries and malformed maps are no-ops.
 */
export function deleteStoredQuestStatus(player: StoredPlayer, npcId: string, questId: string): void {
  const quests = player.quests;
  if (!isPlainObject(quests) || !Object.hasOwn(quests, npcId)) return;
  const npcQuests = quests[npcId];
  if (!isPlainObject(npcQuests) || !Object.hasOwn(npcQuests, questId)) return;
  delete npcQuests[questId];
  if (Object.keys(npcQuests).length === 0) delete quests[npcId];
  if (Object.keys(quests).length === 0) delete player.quests;
}

/** Read one player's timed-quest acceptance time without creating any state. */
export function getStoredQuestAcceptedAt(
  player: StoredPlayer,
  npcId: string,
  questId: string,
): number | undefined {
  const timers = player.questAcceptedAt;
  if (!isPlainObject(timers) || !Object.hasOwn(timers, npcId)) return undefined;
  const npcTimers = timers[npcId];
  if (!isPlainObject(npcTimers) || !Object.hasOwn(npcTimers, questId)) return undefined;
  const acceptedAt = npcTimers[questId];
  return isValidQuestAcceptedAt(acceptedAt) ? acceptedAt : undefined;
}

/**
 * Store one player's timed-quest acceptance time, creating the outer and inner
 * maps lazily as null-prototype records. Properties are defined directly so
 * arbitrary ids such as "__proto__" stay data instead of hitting prototypes.
 */
export function setStoredQuestAcceptedAt(
  player: StoredPlayer,
  npcId: string,
  questId: string,
  acceptedAt: number,
): void {
  let timers = player.questAcceptedAt;
  if (!isPlainObject(timers)) {
    timers = Object.create(null) as StoredPlayerQuestAcceptedAt;
    player.questAcceptedAt = timers;
  }
  let npcTimers = Object.hasOwn(timers, npcId) ? timers[npcId] : undefined;
  if (!isPlainObject(npcTimers)) {
    npcTimers = Object.create(null) as Record<string, number>;
    defineRecordValue(timers, npcId, npcTimers);
  }
  defineRecordValue(npcTimers, questId, acceptedAt);
}

/**
 * Remove one player's timed-quest acceptance time. Empty inner and outer maps
 * are pruned, including the player field itself when no timers remain. Missing
 * entries and malformed maps are no-ops.
 */
export function deleteStoredQuestAcceptedAt(player: StoredPlayer, npcId: string, questId: string): void {
  const timers = player.questAcceptedAt;
  if (!isPlainObject(timers) || !Object.hasOwn(timers, npcId)) return;
  const npcTimers = timers[npcId];
  if (!isPlainObject(npcTimers) || !Object.hasOwn(npcTimers, questId)) return;
  delete npcTimers[questId];
  if (Object.keys(npcTimers).length === 0) delete timers[npcId];
  if (Object.keys(timers).length === 0) delete player.questAcceptedAt;
}

/** Read one player's completed intermediate quest-step count without creating any state. */
export function getStoredQuestStep(
  player: StoredPlayer,
  npcId: string,
  questId: string,
): number | undefined {
  const steps = player.questSteps;
  if (!isPlainObject(steps) || !Object.hasOwn(steps, npcId)) return undefined;
  const npcSteps = steps[npcId];
  if (!isPlainObject(npcSteps) || !Object.hasOwn(npcSteps, questId)) return undefined;
  const step = npcSteps[questId];
  return isValidQuestStep(step) ? step : undefined;
}

/**
 * Store one player's completed intermediate quest-step count, creating the
 * outer and inner maps lazily as null-prototype records. Properties are
 * defined directly so arbitrary ids such as "__proto__" stay data instead of
 * hitting prototypes.
 */
export function setStoredQuestStep(
  player: StoredPlayer,
  npcId: string,
  questId: string,
  step: number,
): void {
  let steps = player.questSteps;
  if (!isPlainObject(steps)) {
    steps = Object.create(null) as StoredPlayerQuestSteps;
    player.questSteps = steps;
  }
  let npcSteps = Object.hasOwn(steps, npcId) ? steps[npcId] : undefined;
  if (!isPlainObject(npcSteps)) {
    npcSteps = Object.create(null) as Record<string, number>;
    defineRecordValue(steps, npcId, npcSteps);
  }
  defineRecordValue(npcSteps, questId, step);
}

/**
 * Remove one player's completed intermediate quest-step count. Empty inner and
 * outer maps are pruned, including the player field itself when no steps
 * remain. Missing entries and malformed maps are no-ops.
 */
export function deleteStoredQuestStep(player: StoredPlayer, npcId: string, questId: string): void {
  const steps = player.questSteps;
  if (!isPlainObject(steps) || !Object.hasOwn(steps, npcId)) return;
  const npcSteps = steps[npcId];
  if (!isPlainObject(npcSteps) || !Object.hasOwn(npcSteps, questId)) return;
  delete npcSteps[questId];
  if (Object.keys(npcSteps).length === 0) delete steps[npcId];
  if (Object.keys(steps).length === 0) delete player.questSteps;
}

/**
 * Grant host-local tool ids to one player after a successful quest hand-in or
 * barter trade. The list is created lazily, keeps first-grant order and
 * ignores ids the player already owns. The state validator caps the list, so
 * grants stop at the bound rather than producing an unloadable save.
 */
export function grantStoredTools(player: StoredPlayer, toolIds: readonly string[]): void {
  if (toolIds.length === 0) return;
  const owned = player.tools ?? (player.tools = []);
  for (const toolId of toolIds) {
    if (owned.length >= MAX_PLAYER_TOOLS) break;
    if (!owned.includes(toolId)) owned.push(toolId);
  }
}

/**
 * Remove owned tools from one player and drop their remaining-charge entries.
 * Removing the last tool deletes `tools`, and removing the last charge entry
 * deletes `toolUses`, so an upgrade back to a tool-free state keeps the old
 * save shape. Unknown ids are ignored. Callers that track an active tool must
 * re-resolve `equippedTool` themselves.
 */
export function removeStoredTools(player: StoredPlayer, toolIds: readonly string[]): void {
  if (toolIds.length === 0) return;
  const removed = new Set(toolIds);
  if (player.tools !== undefined) {
    const remaining = player.tools.filter((toolId) => !removed.has(toolId));
    if (remaining.length === 0) {
      delete player.tools;
    } else {
      player.tools = remaining;
    }
  }
  if (player.toolUses !== undefined) {
    for (const toolId of removed) {
      if (Object.hasOwn(player.toolUses, toolId)) delete player.toolUses[toolId];
    }
    if (Object.keys(player.toolUses).length === 0) delete player.toolUses;
  }
}

/**
 * Remaining charges for one configured tool, or `undefined` when the tool is
 * unlimited. A configured tool starts full when the player has no saved entry;
 * a saved entry is read as an own property and clamped into 0..`uses` so
 * lowered or raised limits and stale values stay bounded.
 */
export function remainingToolUses(player: StoredPlayer, tool: ResolvedToolDefinition): number | undefined {
  if (tool.uses === undefined) return undefined;
  const saved = player.toolUses;
  if (saved !== undefined && Object.hasOwn(saved, tool.id)) {
    const value = saved[tool.id];
    if (typeof value === "number" && Number.isFinite(value)) {
      return Math.min(Math.max(value, 0), tool.uses);
    }
  }
  return tool.uses;
}

/**
 * Store one player's remaining charges for one tool, creating the map lazily
 * as a null-prototype record and defining the property directly so arbitrary
 * ids cannot hit object prototypes.
 */
export function setStoredToolUses(player: StoredPlayer, toolId: string, remaining: number): void {
  const toolUses = player.toolUses ?? (player.toolUses = Object.create(null) as Record<string, number>);
  Object.defineProperty(toolUses, toolId, {
    value: remaining,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/**
 * Initialize or refill stored charges after a tool grant. Only granted ids the
 * player owns and tools that configure `uses` are written; unlimited tools and
 * unowned ids stay untouched. Already-owned tools are refilled too, which is
 * how a repeatable quest re-grant restores a charge-limited tool to full.
 */
export function grantStoredToolUses(
  player: StoredPlayer,
  tools: readonly ResolvedToolDefinition[] | undefined,
  toolIds: readonly string[],
): void {
  if (tools === undefined || toolIds.length === 0) return;
  const owned = player.tools;
  if (owned === undefined) return;
  for (const toolId of toolIds) {
    if (!owned.includes(toolId)) continue;
    const tool = tools.find((candidate) => candidate.id === toolId);
    if (tool?.uses === undefined) continue;
    setStoredToolUses(player, toolId, tool.uses);
  }
}

/**
 * Effective coin balance for one player: the stored balance when the player has
 * one, otherwise the world's configured starting balance. A coin-free world
 * (`coins` undefined) always reports 0, ignoring any stale stored value.
 */
export function effectiveCoins(player: StoredPlayer, coins: ResolvedWorldCoins | undefined): number {
  if (coins === undefined) return 0;
  return player.coins ?? coins.starting;
}

/**
 * Store one player's coin balance, clamping it into 0..`MAX_COINS` so the save
 * can always be loaded again. Returns the stored value.
 */
export function setStoredCoins(player: StoredPlayer, coins: number): number {
  const clamped = Math.min(Math.max(Math.trunc(coins), 0), MAX_COINS);
  player.coins = clamped;
  return clamped;
}

/**
 * Add coins to one player's effective balance (stored value or the world's
 * starting balance), clamping the result at `MAX_COINS`. Returns the stored
 * balance. Never produces a negative value.
 */
export function addStoredCoins(player: StoredPlayer, coins: ResolvedWorldCoins, amount: number): number {
  return setStoredCoins(player, effectiveCoins(player, coins) + Math.trunc(amount));
}

/** Read one player's completed count for a trade without creating any state. */
export function getStoredTradeCount(player: StoredPlayer, npcId: string, tradeId: string): number {
  const counts = player.tradeCounts;
  if (counts === undefined || !Object.hasOwn(counts, npcId)) return 0;
  const npcTrades = counts[npcId];
  if (npcTrades === undefined || !Object.hasOwn(npcTrades, tradeId)) return 0;
  return npcTrades[tradeId] ?? 0;
}

/**
 * Increment one player's completed count for a stocked trade, creating the NPC
 * and player maps lazily as null-prototype records. The count never exceeds
 * `stock`; callers check availability before applying the trade.
 */
export function incrementStoredTradeCount(
  player: StoredPlayer,
  npcId: string,
  tradeId: string,
  stock: number,
): void {
  const counts =
    player.tradeCounts ?? (player.tradeCounts = Object.create(null) as StoredPlayerTradeCounts);
  let npcTrades = Object.hasOwn(counts, npcId) ? counts[npcId] : undefined;
  if (npcTrades === undefined) {
    npcTrades = Object.create(null) as Record<string, number>;
    counts[npcId] = npcTrades;
  }
  const current = Object.hasOwn(npcTrades, tradeId) ? npcTrades[tradeId] ?? 0 : 0;
  // Define the property directly so an arbitrary configured id such as
  // "__proto__" is stored as data instead of mutating the map prototype.
  Object.defineProperty(npcTrades, tradeId, {
    value: Math.min(stock, current + 1),
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/**
 * Get one player's friendship map, creating it lazily as a null-prototype
 * record so arbitrary NPC ids cannot collide with object prototype keys.
 * Loaded saves keep their existing maps.
 */
export function ensureStoredFriendship(player: StoredPlayer): StoredPlayerFriendship {
  if (isPlainObject(player.friendship)) return player.friendship;
  const created = Object.create(null) as StoredPlayerFriendship;
  player.friendship = created;
  return created;
}

/**
 * Read one player's friendship points for an NPC, clamped into 0..`max`.
 * Missing entries and malformed maps read as zero without creating any state.
 */
export function getStoredFriendship(player: StoredPlayer, npcId: string, max: number): number {
  const friendship = player.friendship;
  if (!isPlainObject(friendship) || !Object.hasOwn(friendship, npcId)) return 0;
  const points = friendship[npcId];
  if (typeof points !== "number" || !Number.isFinite(points)) return 0;
  return Math.min(Math.max(0, Math.trunc(points)), max);
}

/**
 * Set one player's friendship points for an NPC, clamping into 0..`max`.
 * A zero result removes the entry (and an empty player map), so the host only
 * stores rows that actually hold points.
 */
export function setStoredFriendship(player: StoredPlayer, npcId: string, points: number, max: number): void {
  const clamped = Math.min(Math.max(0, Math.trunc(points)), max);
  if (clamped === 0) {
    deleteStoredFriendship(player, npcId);
    return;
  }
  const friendship = ensureStoredFriendship(player);
  defineRecordValue(friendship, npcId, clamped);
}

/** Remove one player's friendship points for an NPC, pruning empty maps. */
export function deleteStoredFriendship(player: StoredPlayer, npcId: string): void {
  const friendship = player.friendship;
  if (!isPlainObject(friendship) || !Object.hasOwn(friendship, npcId)) return;
  delete friendship[npcId];
  if (Object.keys(friendship).length === 0) delete player.friendship;
}

/** Read one player's last friendship-awarding talk day key for an NPC without creating state. */
export function getStoredFriendshipTalkDay(player: StoredPlayer, npcId: string): string | undefined {
  const days = player.friendshipTalkDays;
  if (!isPlainObject(days) || !Object.hasOwn(days, npcId)) return undefined;
  const dayKey = days[npcId];
  return typeof dayKey === "string" ? dayKey : undefined;
}

/**
 * Record one player's host-day key for the talk that granted friendship
 * points, creating the map lazily as a null-prototype record.
 */
export function setStoredFriendshipTalkDay(player: StoredPlayer, npcId: string, dayKey: string): void {
  let days = player.friendshipTalkDays;
  if (!isPlainObject(days)) {
    days = player.friendshipTalkDays = Object.create(null) as StoredPlayerFriendshipTalkDays;
  }
  defineRecordValue(days, npcId, dayKey);
}

/**
 * Reconcile one player's friendship state with the current world config.
 * Unknown NPC ids, malformed entries, zero-point rows and points above the
 * configured maximum are removed or clamped, as are talk-day keys for unknown
 * NPCs. Returns true when anything changed so the caller can mark the save
 * dirty. An empty configured set (feature disabled or no NPCs) clears both
 * fields, keeping old saves and feature-off worlds free of friendship state.
 */
export function pruneStoredFriendship(
  player: StoredPlayer,
  configuredNpcIds: ReadonlySet<string>,
  max: number,
): boolean {
  let changed = false;
  const friendship = player.friendship;
  if (friendship !== undefined) {
    if (!isPlainObject(friendship)) {
      delete player.friendship;
      changed = true;
    } else {
      for (const [npcId, rawPoints] of Object.entries(friendship)) {
        const points =
          typeof rawPoints === "number" && Number.isFinite(rawPoints) ? Math.trunc(rawPoints) : 0;
        const clamped = Math.min(Math.max(0, points), max);
        if (!configuredNpcIds.has(npcId) || clamped === 0) {
          delete friendship[npcId];
          changed = true;
        } else if (clamped !== rawPoints) {
          friendship[npcId] = clamped;
          changed = true;
        }
      }
      if (Object.keys(friendship).length === 0) {
        delete player.friendship;
        changed = true;
      }
    }
  }
  const talkDays = player.friendshipTalkDays;
  if (talkDays !== undefined) {
    if (!isPlainObject(talkDays)) {
      delete player.friendshipTalkDays;
      changed = true;
    } else {
      for (const [npcId, dayKey] of Object.entries(talkDays)) {
        if (
          !configuredNpcIds.has(npcId) ||
          typeof dayKey !== "string" ||
          dayKey.length === 0 ||
          dayKey.length > MAX_FRIENDSHIP_DAY_KEY_LENGTH ||
          dayKey !== dayKey.trim()
        ) {
          delete talkDays[npcId];
          changed = true;
        }
      }
      if (Object.keys(talkDays).length === 0) {
        delete player.friendshipTalkDays;
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * Portable soft view of one player: display name, inventory counts and imported
 * profile fields. Claims, plots, crops, host-local gardening energy, NPC quest
 * progress, intermediate quest-step counts, timed quest acceptance times, trade
 * counts, friendship points and talk-day keys, owned tools, remaining tool
 * charges, the equipped tool and coins are deliberately absent.
 */
export function softStateOf(player: StoredPlayer | undefined): SoftState {
  if (!player) return {};
  const state: SoftState = {};
  if (player.name) state.displayName = player.name;
  for (const [crop, count] of Object.entries(player.inventory)) {
    if (count > 0) state[`inventory.${crop}`] = count;
  }
  for (const [key, value] of Object.entries(player.profile)) state[key] = value;
  return state;
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

export function cleanDisplayName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim().slice(0, 40);
}

/**
 * Validate a soft-state map before it is applied. Returns null when valid or a
 * machine-readable reason. The protocol guarantees soft classification; this
 * checks the reference host's profile schema.
 */
export function validateSoftStateMap(state: SoftState): string | null {
  try {
    for (const [key, value] of Object.entries(state)) {
      if (key === "displayName") {
        if (typeof value !== "string" || value.length > 40) return "invalid_display_name";
      } else if (key.startsWith("inventory.")) {
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
          return "invalid_inventory_count";
        }
        if (key.length <= "inventory.".length) return "invalid_inventory_key";
      } else if (key.length > 128) {
        return "profile_key_too_long";
      }
    }
    return null;
  } catch {
    return "invalid_soft_state";
  }
}

/** Apply a validated soft-state map onto a stored player. */
export function applySoftState(player: StoredPlayer, state: SoftState): void {
  for (const key of Object.keys(player.profile)) {
    if (!(key in state)) delete player.profile[key];
  }
  player.inventory = {};
  for (const [key, value] of Object.entries(state)) {
    if (key === "displayName") {
      player.name = cleanDisplayName(value);
    } else if (key.startsWith("inventory.")) {
      player.inventory[key.slice("inventory.".length)] = value as number;
    } else {
      player.profile[key] = value;
    }
  }
}
