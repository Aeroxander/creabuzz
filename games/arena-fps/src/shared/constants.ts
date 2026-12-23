/** The one rulebook both the authoritative server and the predicting client read. */

export const TICK_RATE = 30;
export const MAX_PLAYERS = 8;
export const TEAM_COUNT = 2;

export const WORLD_HALF = 18;
export const PLAYER_RADIUS = 0.42;
export const EYE_HEIGHT = 1.62;
export const MOVE_SPEED = 5.2;

export const MAX_HEALTH = 100;
export const MAX_AMMO = 30;
export const DAMAGE = 25;
export const FIRE_INTERVAL = 0.2;
export const RELOAD_SECONDS = 1.25;
export const RESPAWN_SECONDS = 2.5;

export const ROUND_MS = 180_000;
export const INTERMISSION_MS = 6_000;
export const SCORE_LIMIT = 25;

export const SHOT_RANGE = 60;
export const HIT_RADIUS = 0.5;
export const HIT_MIN_Y = 0;
export const HIT_MAX_Y = 1.9;
export const PITCH_LIMIT = 1.45;
export const RECONNECT_SECONDS = 30;

/** Remote players are rendered this far in the past; the server rewinds shots to the same instant. */
export const LERP_DELAY_MS = 100;

export type TeamId = 0 | 1;

export interface Obstacle {
  x: number;
  z: number;
  hx: number;
  hz: number;
  height: number;
}

/** Axis-aligned cover, shared by collision, hitscan blocking and the Three.js scene. */
export const OBSTACLES: readonly Obstacle[] = [
  { x: 0, z: 0, hx: 1.8, hz: 1.8, height: 2.6 },
  { x: -7, z: -6, hx: 1.5, hz: 1.5, height: 1.8 },
  { x: 7, z: 6, hx: 1.5, hz: 1.5, height: 1.8 },
  { x: -8, z: 9, hx: 2.2, hz: 0.6, height: 2.4 },
  { x: 8, z: -9, hx: 2.2, hz: 0.6, height: 2.4 },
  { x: -12, z: -10, hx: 1, hz: 1, height: 1.6 },
  { x: 12, z: 10, hx: 1, hz: 1, height: 1.6 },
  // Boundary walls: also stop hitscan tracers, so the render never draws a shot through the arena shell.
  { x: 0, z: -WORLD_HALF - 0.25, hx: WORLD_HALF + 0.5, hz: 0.25, height: 4 },
  { x: 0, z: WORLD_HALF + 0.25, hx: WORLD_HALF + 0.5, hz: 0.25, height: 4 },
  { x: -WORLD_HALF - 0.25, z: 0, hx: 0.25, hz: WORLD_HALF + 0.5, height: 4 },
  { x: WORLD_HALF + 0.25, z: 0, hx: 0.25, hz: WORLD_HALF + 0.5, height: 4 },
];

export interface SpawnPoint {
  x: number;
  z: number;
  yaw: number;
}

/** Team 0 spawns on the +Z side looking down -Z; team 1 mirrors it. */
export const SPAWNS: readonly (readonly SpawnPoint[])[] = [
  [
    { x: -8, z: 15, yaw: 0 },
    { x: -3, z: 15, yaw: 0 },
    { x: 3, z: 15, yaw: 0 },
    { x: 8, z: 15, yaw: 0 },
  ],
  [
    { x: -8, z: -15, yaw: Math.PI },
    { x: -3, z: -15, yaw: Math.PI },
    { x: 3, z: -15, yaw: Math.PI },
    { x: 8, z: -15, yaw: Math.PI },
  ],
];

export const TEAM_NAMES = ["Cyan", "Orange"] as const;
export const TEAM_COLORS = ["#54e6ff", "#ff9a55"] as const;
