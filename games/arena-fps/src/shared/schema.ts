import { schema, t, type SchemaType } from "@colyseus/schema";
import { MAX_AMMO, MAX_HEALTH, ROUND_MS, TICK_RATE } from "./constants.js";

/**
 * One input frame. Flat primitives only, as Colyseus's input codec requires.
 * `moveZ` is forward; `yaw` and `pitch` are radians in the Three.js convention
 * used by `aimDirection`.
 */
export const ArenaInput = schema(
  {
    moveX: t.int8().default(0),
    moveZ: t.int8().default(0),
    yaw: t.float32().default(0),
    pitch: t.float32().default(0),
    fire: t.boolean().default(false),
  },
  "ArenaInput",
);
export type ArenaInput = SchemaType<typeof ArenaInput>;

export const ArenaPlayer = schema(
  {
    name: t.string().default(""),
    team: t.uint8().default(0),
    x: t.float64().default(0),
    z: t.float64().default(0),
    yaw: t.float64().default(0),
    pitch: t.float64().default(0),
    hp: t.uint16().default(MAX_HEALTH),
    ammo: t.uint8().default(MAX_AMMO),
    alive: t.boolean().default(true),
    kills: t.uint16().default(0),
    deaths: t.uint16().default(0),
    fireCooldown: t.float64().default(0),
    reloadTimer: t.float64().default(0),
    respawnTimer: t.float64().default(0),
  },
  "ArenaPlayer",
);
export type ArenaPlayer = SchemaType<typeof ArenaPlayer>;

export const ArenaState = schema(
  {
    players: t.map(ArenaPlayer),
    team0Score: t.uint16().default(0),
    team1Score: t.uint16().default(0),
    roundTimeMs: t.float64().default(ROUND_MS),
    phase: t.uint8().default(0),
    winner: t.int8().default(-1),
  },
  "ArenaState",
);
export type ArenaState = SchemaType<typeof ArenaState>;

export const ARENA_TICK_RATE = TICK_RATE;
