import {
  type SpawnPoint,
  EYE_HEIGHT,
  MOVE_SPEED,
  OBSTACLES,
  PLAYER_RADIUS,
  SPAWNS,
  WORLD_HALF,
} from "./constants.js";

/** The part of a player the deterministic movement step reads and writes. */
export interface PlayerBody {
  x: number;
  z: number;
  yaw: number;
}

export interface MoveCommand {
  moveX: number;
  moveZ: number;
  yaw: number;
}

const LIMIT = WORLD_HALF - PLAYER_RADIUS;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * Push a player's circle out of every obstacle and keep it inside the arena walls.
 * Iterating resolves the corner where two boxes meet; the order is fixed, so the
 * server and the predicting client land on the same point.
 */
export function resolvePosition(
  x: number,
  z: number,
): { x: number; z: number } {
  let px = clamp(x, -LIMIT, LIMIT);
  let pz = clamp(z, -LIMIT, LIMIT);
  for (let pass = 0; pass < 3; pass += 1) {
    for (const box of OBSTACLES) {
      const minX = box.x - box.hx;
      const maxX = box.x + box.hx;
      const minZ = box.z - box.hz;
      const maxZ = box.z + box.hz;
      const nearestX = clamp(px, minX, maxX);
      const nearestZ = clamp(pz, minZ, maxZ);
      const dx = px - nearestX;
      const dz = pz - nearestZ;
      const d2 = dx * dx + dz * dz;
      if (d2 >= PLAYER_RADIUS * PLAYER_RADIUS) continue;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2);
        px = nearestX + (dx / d) * PLAYER_RADIUS;
        pz = nearestZ + (dz / d) * PLAYER_RADIUS;
      } else {
        // The centre ended up inside the box: leave by the shortest side.
        const left = px - minX;
        const right = maxX - px;
        const top = pz - minZ;
        const bottom = maxZ - pz;
        const side = Math.min(left, right, top, bottom);
        if (side === left) px = minX - PLAYER_RADIUS;
        else if (side === right) px = maxX + PLAYER_RADIUS;
        else if (side === top) pz = minZ - PLAYER_RADIUS;
        else pz = maxZ + PLAYER_RADIUS;
      }
    }
    px = clamp(px, -LIMIT, LIMIT);
    pz = clamp(pz, -LIMIT, LIMIT);
  }
  return { x: px, z: pz };
}

/**
 * The shared prediction step. The server runs this once per consumed input tick;
 * the client reconciler runs the very same function when it predicts and when it
 * replays unacknowledged inputs. It uses only values carried by the input and the
 * player, so replay is deterministic.
 *
 * `moveZ` is forward and `moveX` is right in the player's yaw frame.
 */
export function applyMovement(
  player: PlayerBody,
  command: MoveCommand,
  dt: number,
): void {
  const yaw = Number.isFinite(command.yaw) ? command.yaw : player.yaw;
  player.yaw = yaw;
  const right = clamp(
    Number.isFinite(command.moveX) ? command.moveX : 0,
    -1,
    1,
  );
  const forward = clamp(
    Number.isFinite(command.moveZ) ? command.moveZ : 0,
    -1,
    1,
  );
  let localX = right;
  let localZ = forward;
  const length = Math.hypot(localX, localZ);
  if (length > 1) {
    localX /= length;
    localZ /= length;
  }
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  // Three.js camera convention: yaw=0 looks down -Z; +yaw turns left.
  const dx = (cos * localX - sin * localZ) * MOVE_SPEED;
  const dz = (-sin * localX - cos * localZ) * MOVE_SPEED;
  const resolved = resolvePosition(player.x + dx * dt, player.z + dz * dt);
  player.x = resolved.x;
  player.z = resolved.z;
}

export function spawnPoint(team: number, index: number): SpawnPoint {
  const points = SPAWNS[team % SPAWNS.length] ?? SPAWNS[0];
  if (!points || points.length === 0) {
    return { x: 0, z: 0, yaw: 0 };
  }
  const point =
    points[((index % points.length) + points.length) % points.length];
  return point ?? { x: 0, z: 0, yaw: 0 };
}

/** Eye position for a player body: used by hitscan and the first-person camera. */
export function eyePosition(player: { x: number; z: number }): {
  x: number;
  y: number;
  z: number;
} {
  return { x: player.x, y: EYE_HEIGHT, z: player.z };
}
