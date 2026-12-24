import { Room } from "@colyseus/core";
import { schema, t } from "@colyseus/schema";
import { DT, FLOOR_Y, MAX_JUMPS, applyMovement } from "./movement.js";

/** One player's transform and authoritative combat state. */
const GodotFpsPlayer = schema(
  {
    name: t.string().default(""),
    x: t.float64().default(0),
    y: t.float64().default(0.5),
    z: t.float64().default(0),
    yaw: t.float64().default(0),
    health: t.int32().default(100),
    score: t.int32().default(0),
    alive: t.boolean().default(true),
    vy: t.float64().default(0),
    jumps: t.int32().default(2),
    lastProcessedSeq: t.int32().default(0),
  },
  "GodotFpsPlayer",
);

/** The room's public state: a map of session id → player. */
const GodotFpsState = schema(
  {
    players: t.map(GodotFpsPlayer),
  },
  "GodotFpsState",
);

function number(value, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/** Opposite sides of the main platform first, then around it; avoids spawning players on the same spot. */
const SPAWNS = [
  [-1.5, 0.5, 0],
  [1.5, 0.5, 0],
  [-1.5, 0.5, 2],
  [1.5, 0.5, 2],
  [-1.5, 0.5, -2],
  [1.5, 0.5, -2],
  [0, 0.5, 2.1],
  [0, 0.5, -2.1],
];

const MAX_HEALTH = 100;
const RESPAWN_MS = 2_000;
const EYE_HEIGHT = 1.55;
const HIT_CENTER = 0.9;
const HIT_RADIUS = 0.55;
/** Server-owned weapon table; the client sends only its weapon index. */
const WEAPONS = [
  { damage: 25, cooldownMs: 250 },
  { damage: 10, cooldownMs: 100 },
];

/**
 * Starter room: player positions are client-reported and clamped, while the
 * server owns firing, player-vs-player hit detection, health, score and
 * respawn. Enemies and the NPC remain local single-player targets.
 */
export class GodotFpsRoom extends Room {
  maxClients = 8;
  state = new GodotFpsState();

  onCreate() {
    // FPS state sync at 60 patches a second; the manifest tickRate is 60 too.
    this.patchRate = 1000 / 60;
    this.lastShotAt = new Map();
    this.spawnIndex = new Map();
    this.inputQueues = new Map();
    this.setSimulationInterval(() => this.stepMovement(), 1000 / 60);
    // Standalone dev-host: hold the room until the first player arrives; after that, empty rooms dispose.
    this.autoDispose = false;
    this.onMessage("fire", (client, message) => this.fire(client, message));
    this.onMessage("input", (client, message) =>
      this.enqueueInput(client, message),
    );
  }

  onJoin(client, options) {
    this.autoDispose = true;
    const player = new GodotFpsPlayer();
    const authName =
      client.auth &&
      typeof client.auth === "object" &&
      typeof client.auth.name === "string"
        ? client.auth.name
        : "";
    const optionName = typeof options?.name === "string" ? options.name : "";
    player.name = (authName || optionName).trim().slice(0, 40) || "Player";
    const index = this.state.players.size % SPAWNS.length;
    const spawn = SPAWNS[index];
    player.x = spawn[0];
    player.y = spawn[1];
    player.z = spawn[2];
    player.health = MAX_HEALTH;
    player.score = 0;
    player.alive = true;
    this.spawnIndex.set(client.sessionId, index);
    player.vy = 0;
    player.jumps = MAX_JUMPS;
    player.lastProcessedSeq = 0;
    this.inputQueues.set(client.sessionId, []);
    this.state.players.set(client.sessionId, player);
  }

  onLeave(client) {
    this.state.players.delete(client.sessionId);
    this.lastShotAt.delete(client.sessionId);
    this.spawnIndex.delete(client.sessionId);
    this.inputQueues.delete(client.sessionId);
  }

  /** Queue one unreliable input; the 60 Hz simulation consumes up to four per tick to catch up. */
  enqueueInput(client, message) {
    const player = this.state.players.get(client.sessionId);
    const queue = this.inputQueues.get(client.sessionId);
    if (
      !player ||
      !player.alive ||
      !queue ||
      !message ||
      typeof message !== "object"
    )
      return;
    const seq = Math.trunc(number(message.seq));
    if (seq <= 0 || seq <= player.lastProcessedSeq) return;
    if (queue.some((item) => item.seq === seq)) return;
    queue.push({
      seq,
      moveX: number(message.moveX),
      moveZ: number(message.moveZ),
      yaw: number(message.yaw),
      jump: message.jump === true,
    });
    if (queue.length > 32) queue.splice(0, queue.length - 32);
  }

  stepMovement() {
    for (const [sessionId, player] of this.state.players) {
      if (!player.alive) continue;
      const queue = this.inputQueues.get(sessionId);
      if (!queue || queue.length === 0) continue;
      const count = Math.min(queue.length, 4);
      for (let index = 0; index < count; index += 1) {
        const command = queue.shift();
        applyMovement(player, command, DT);
        player.lastProcessedSeq = command.seq;
      }
    }
  }

  /**
   * Server-authoritative shot. `message` is { x, y, z, weapon } where the vector is the client's aim direction.
   * Origin comes from the server's player position; the weapon index selects fixed server-side damage/cooldown.
   * A ray/sphere test picks the nearest living player; walls and the local NPC are not part of this starter slice.
   */
  fire(client, message) {
    const shooter = this.state.players.get(client.sessionId);
    if (!shooter || !shooter.alive || !message || typeof message !== "object")
      return;
    const dx = number(message.x);
    const dy = number(message.y);
    const dz = number(message.z);
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.001) return;
    const wx = dx / length;
    const wy = dy / length;
    const wz = dz / length;
    const weaponIndex = clamp(
      Math.trunc(number(message.weapon)),
      0,
      WEAPONS.length - 1,
    );
    const weapon = WEAPONS[weaponIndex];
    const now = Date.now();
    if (now - (this.lastShotAt.get(client.sessionId) ?? 0) < weapon.cooldownMs)
      return;
    this.lastShotAt.set(client.sessionId, now);
    const ox = shooter.x;
    const oy = shooter.y + EYE_HEIGHT;
    const oz = shooter.z;
    let hitId = null;
    let hitDistance = Infinity;
    for (const [sessionId, target] of this.state.players) {
      if (sessionId === client.sessionId || !target.alive) continue;
      const lx = target.x - ox;
      const ly = target.y + HIT_CENTER - oy;
      const lz = target.z - oz;
      const along = lx * wx + ly * wy + lz * wz;
      if (along <= 0) continue;
      const d2 = lx * lx + ly * ly + lz * lz - along * along;
      if (d2 <= HIT_RADIUS * HIT_RADIUS && along < hitDistance) {
        hitDistance = along;
        hitId = sessionId;
      }
    }
    if (hitId === null) return;
    const target = this.state.players.get(hitId);
    if (!target) return;
    target.health = Math.max(0, target.health - weapon.damage);
    if (target.health === 0) {
      target.alive = false;
      target.vy = 0;
      this.inputQueues.get(hitId)?.splice(0);
      shooter.score = (shooter.score ?? 0) + 1;
      this.broadcast("combat", {
        kind: "kill",
        by: client.sessionId,
        target: hitId,
        damage: weapon.damage,
        health: target.health,
      });
      this.clock.setTimeout(() => this.respawn(hitId), RESPAWN_MS);
    } else {
      this.broadcast("combat", {
        kind: "hit",
        by: client.sessionId,
        target: hitId,
        damage: weapon.damage,
        health: target.health,
      });
    }
  }

  respawn(sessionId) {
    const player = this.state.players.get(sessionId);
    if (!player || player.alive) return;
    const spawn = SPAWNS[(this.spawnIndex.get(sessionId) ?? 0) % SPAWNS.length];
    player.x = spawn[0];
    player.y = spawn[1];
    player.z = spawn[2];
    player.vy = 0;
    player.jumps = MAX_JUMPS;
    player.health = MAX_HEALTH;
    player.alive = true;
    this.broadcast("combat", { kind: "respawn", target: sessionId });
  }
}

export { GodotFpsRoom as room };
