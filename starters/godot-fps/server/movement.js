/**
 * Deterministic movement rules shared by the server and the Godot predictor (scripts/movement.gd).
 *
 * Keep these constants and the order of operations identical to the GDScript copy. The player is a circle in XZ; the
 * floor is flat at FLOOR_Y and four axis-aligned wall boxes approximate the level's main barriers. The vertical step
 * is simple jump/gravity on that floor (double jump), not a full 3D character controller.
 */
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const MOVE_SPEED = 5;
export const PLAYER_RADIUS = 0.42;
export const WORLD_HALF = 10;
export const FLOOR_Y = 0;
export const GRAVITY = 20;
export const JUMP_SPEED = 8;
export const MAX_JUMPS = 2;
/** Footprints of the main scene's low/high walls, in world XZ. */
export const OBSTACLES = [
  { x: -1.92, z: -6.9, hx: 1.25, hz: 0.45, top: 1.8 },
  { x: 6.08, z: 6.6, hx: 1.25, hz: 0.45, top: 1.8 },
  { x: -5.5, z: 4, hx: 1.25, hz: 0.45, top: 3.0 },
  { x: 11.5, z: -5.5, hx: 1.25, hz: 0.45, top: 3.0 },
];

/** Slab test: distance to the first entry into one wall AABB, or Infinity. */
function rayBoxDistance(ox, oy, oz, dx, dy, dz, box) {
  const min = [box.x - box.hx, FLOOR_Y, box.z - box.hz];
  const max = [box.x + box.hx, FLOOR_Y + (box.top ?? 3), box.z + box.hz];
  const o = [ox, oy, oz];
  const d = [dx, dy, dz];
  let near = 0;
  let far = Infinity;
  for (let axis = 0; axis < 3; axis += 1) {
    if (Math.abs(d[axis]) < 1e-9) {
      if (o[axis] < min[axis] || o[axis] > max[axis]) return Infinity;
      continue;
    }
    let t1 = (min[axis] - o[axis]) / d[axis];
    let t2 = (max[axis] - o[axis]) / d[axis];
    if (t1 > t2) [t1, t2] = [t2, t1];
    near = Math.max(near, t1);
    far = Math.min(far, t2);
    if (near > far) return Infinity;
  }
  return near;
}

/**
 * Nearest static world hit for an aim ray: the four wall boxes and the floor. Returns the distance from the origin
 * (Infinity when the ray escapes to the sky). This is shared with the Godot side's aim confirmation wording only;
 * the client draws the server's returned endpoint, so the actual hit test is always this one.
 */
export function rayWorldDistance(ox, oy, oz, dx, dy, dz, maxDistance = 60) {
  let hit = maxDistance;
  for (const box of OBSTACLES) {
    const distance = rayBoxDistance(ox, oy, oz, dx, dy, dz, box);
    if (distance >= 0 && distance < hit) hit = distance;
  }
  if (dy < -1e-9 && oy > FLOOR_Y) {
    const distance = (FLOOR_Y - oy) / dy;
    if (distance > 0 && distance < hit) hit = distance;
  }
  return hit;
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/** Push a player's circle out of every obstacle and keep it inside the arena. */
export function resolvePosition(x, z) {
  const limit = WORLD_HALF - PLAYER_RADIUS;
  let px = clamp(x, -limit, limit);
  let pz = clamp(z, -limit, limit);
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
    px = clamp(px, -limit, limit);
    pz = clamp(pz, -limit, limit);
  }
  return { x: px, z: pz };
}

/**
 * Apply one fixed-tick input to a player body: {x, y, z, yaw, vy, jumps}. `moveZ` is forward (negative),
 * `moveX` is right — the same values Godot's `Input.get_vector(...)` returns. Mutates and returns the player.
 */
export function applyMovement(player, command, dt = DT) {
  const yaw = Number.isFinite(command.yaw) ? command.yaw : player.yaw;
  player.yaw = yaw;
  let moveX = clamp(Number.isFinite(command.moveX) ? command.moveX : 0, -1, 1);
  let moveZ = clamp(Number.isFinite(command.moveZ) ? command.moveZ : 0, -1, 1);
  const length = Math.hypot(moveX, moveZ);
  if (length > 1) {
    moveX /= length;
    moveZ /= length;
  }
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const resolved = resolvePosition(
    player.x + (cos * moveX + sin * moveZ) * MOVE_SPEED * dt,
    player.z + (-sin * moveX + cos * moveZ) * MOVE_SPEED * dt,
  );
  player.x = resolved.x;
  player.z = resolved.z;

  let y = player.y;
  let vy = player.vy;
  let jumps = player.jumps;
  if (y <= FLOOR_Y + 0.0001 && vy <= 0) {
    y = FLOOR_Y;
    vy = 0;
    jumps = MAX_JUMPS;
  }
  if (command.jump === true && jumps > 0) {
    vy = JUMP_SPEED;
    jumps -= 1;
  }
  vy -= GRAVITY * dt;
  y += vy * dt;
  if (y <= FLOOR_Y) {
    y = FLOOR_Y;
    vy = 0;
    jumps = MAX_JUMPS;
  }
  player.y = y;
  player.vy = vy;
  player.jumps = jumps;
  return player;
}

/**
 * Sky Run movement: the same walk/jump constants, but only generated platform tops are ground. A landing raises
 * score the first time a higher platform is reached; falling respawns on the last platform reached.
 */
export function applySkyMovement(player, command, platforms, dt = DT) {
  const yaw = Number.isFinite(command.yaw) ? command.yaw : player.yaw;
  player.yaw = yaw;
  let moveX = clamp(Number.isFinite(command.moveX) ? command.moveX : 0, -1, 1);
  let moveZ = clamp(Number.isFinite(command.moveZ) ? command.moveZ : 0, -1, 1);
  const length = Math.hypot(moveX, moveZ);
  if (length > 1) {
    moveX /= length;
    moveZ /= length;
  }
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const x = clamp(
    player.x + (cos * moveX + sin * moveZ) * MOVE_SPEED * dt,
    -20,
    20,
  );
  const z = clamp(
    player.z + (-sin * moveX + cos * moveZ) * MOVE_SPEED * dt,
    -20,
    20,
  );
  const previousY = player.y;
  let y = player.y;
  let vy = player.vy;
  let jumps = player.jumps;
  if (command.jump === true && jumps > 0) {
    vy = JUMP_SPEED;
    jumps -= 1;
  }
  vy -= GRAVITY * dt;
  y += vy * dt;
  for (const platform of platforms) {
    const halfW = (platform.w ?? 3) * 0.5;
    const halfD = (platform.d ?? 3) * 0.5;
    if (Math.abs(x - platform.x) > halfW || Math.abs(z - platform.z) > halfD)
      continue;
    if (previousY >= platform.y - 0.2 && y <= platform.y && vy <= 0) {
      y = platform.y;
      vy = 0;
      jumps = MAX_JUMPS;
      player.platform = platform.id;
      if (platform.id > (player.maxPlatform ?? 0)) {
        player.maxPlatform = platform.id;
        player.score = (player.score ?? 0) + 1;
      }
      break;
    }
  }
  if (y < -10) {
    const platform =
      platforms.find((p) => p.id === (player.platform ?? 0)) ?? platforms[0];
    if (platform) {
      y = platform.y;
      vy = 0;
      jumps = MAX_JUMPS;
      return Object.assign(player, {
        x: platform.x,
        y,
        z: platform.z,
        vy,
        jumps,
      });
    }
  }
  player.x = x;
  player.y = y;
  player.z = z;
  player.vy = vy;
  player.jumps = jumps;
  return player;
}
