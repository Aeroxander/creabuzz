import { Room } from "@colyseus/core";
import { schema, t } from "@colyseus/schema";
import {
  DT,
  FLOOR_Y,
  MAX_JUMPS,
  applyMovement,
  applySkyMovement,
  rayWorldDistance,
} from "./movement.js";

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
    platform: t.int32().default(0),
    maxPlatform: t.int32().default(0),
  },
  "GodotFpsPlayer",
);

const SkyPlatform = schema(
  {
    id: t.int32().default(0),
    x: t.float64().default(0),
    y: t.float64().default(0),
    z: t.float64().default(0),
    w: t.float64().default(3),
    d: t.float64().default(3),
  },
  "GodotSkyPlatform",
);

const SkyEnemy = schema(
  {
    id: t.string().default(""),
    x: t.float64().default(0),
    y: t.float64().default(1),
    z: t.float64().default(0),
    hp: t.int32().default(50),
    platformId: t.int32().default(0),
    yaw: t.float64().default(0),
  },
  "GodotSkyEnemy",
);

/** The room's public state: a map of session id → player. */
const GodotFpsState = schema(
  {
    players: t.map(GodotFpsPlayer),
    tick: t.uint32().default(0),
    mode: t.uint8().default(1),
    platforms: t.array(SkyPlatform),
    enemies: t.map(SkyEnemy),
  },
  "GodotFpsState",
);

function number(value, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/** Shortest signed angle from -π..π; used for slow enemy aim tracking. */
function wrapAngle(angle) {
  let a = (angle + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/** Opposite sides of the main platform first, then around it; avoids spawning players on the same spot. */
const SPAWNS = [
  [-1.5, 0, 0],
  [1.5, 0, 0],
  [-1.5, 0, 2],
  [1.5, 0, 2],
  [-1.5, 0, -2],
  [1.5, 0, -2],
  [0, 0, 2.1],
  [0, 0, -2.1],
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
const SKY_ENEMY_DAMAGE = 2;
const SKY_ENEMY_MISS_CHANCE = 0.25;
const SKY_ENEMY_TURN_RATE = 1.1;

/**
 * Starter room: the server owns movement (sequenced inputs), firing, hit detection,
 * health, score and respawn. Local Kenney enemies are not part of a Play match.
 */
export class GodotFpsRoom extends Room {
  maxClients = 8;
  state = new GodotFpsState();
  /** Subclasses set this; Arena = 0, Sky Run = 1. */
  defaultMode = 1;

  onCreate() {
    // FPS state sync at 60 patches a second; the manifest tickRate is 60 too.
    this.patchRate = 1000 / 60;
    this.lastShotAt = new Map();
    this.spawnIndex = new Map();
    this.inputQueues = new Map();
    this.history = new Map();
    this.tick = 0;
    this.skyNextPlatform = 0;
    this.skyNextEnemy = 0;
    this.skyRunId = 0;
    this.enemyNextShot = new Map();
    this.enemyMotion = new Map();
    this.skyLastActivity = 0;
    this.state.mode = this.defaultMode;
    if (this.defaultMode === 1) this.startSky();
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
    player.platform = 0;
    player.maxPlatform = 0;
    this.inputQueues.set(client.sessionId, []);
    this.history.set(client.sessionId, []);
    this.state.players.set(client.sessionId, player);
    if (this.state.mode === 1) {
      this.placeOnSkyPlatform(player);
      this.skyLastActivity = Date.now();
    }
  }

  onLeave(client) {
    this.state.players.delete(client.sessionId);
    this.lastShotAt.delete(client.sessionId);
    this.spawnIndex.delete(client.sessionId);
    this.inputQueues.delete(client.sessionId);
    this.history.delete(client.sessionId);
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
    const moveX = number(message.moveX);
    const moveZ = number(message.moveZ);
    if (
      this.state.mode === 1 &&
      (Math.abs(moveX) > 0.05 ||
        Math.abs(moveZ) > 0.05 ||
        message.jump === true)
    )
      this.skyLastActivity = Date.now();
    queue.push({
      seq,
      moveX,
      moveZ,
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
        if (this.state.mode === 1)
          applySkyMovement(player, command, this.state.platforms, DT);
        else applyMovement(player, command, DT);
        player.lastProcessedSeq = command.seq;
      }
    }
    if (this.state.mode === 1) {
      this.extendSky();
      this.stepSkyEnemies();
    }
    // Keep one second of authoritative bodies for lag-compensated aim. The client sends the state tick it saw.
    this.tick += 1;
    this.state.tick = this.tick;
    for (const [sessionId, player] of this.state.players) {
      let rows = this.history.get(sessionId);
      if (!rows) {
        rows = [];
        this.history.set(sessionId, rows);
      }
      rows.push({
        tick: this.tick,
        x: player.x,
        y: player.y,
        z: player.z,
        alive: player.alive,
      });
      if (rows.length > 90) rows.splice(0, rows.length - 90);
    }
  }

  setMode(mode) {
    this.state.mode = mode;
    this.state.tick = 0;
    this.tick = 0;
    this.history.clear();
    for (const queue of this.inputQueues.values()) queue.splice(0);
    if (mode === 1) this.startSky();
    for (const [sessionId, player] of this.state.players) {
      player.health = MAX_HEALTH;
      player.score = 0;
      player.alive = true;
      player.vy = 0;
      player.jumps = MAX_JUMPS;
      player.lastProcessedSeq = 0;
      player.platform = 0;
      player.maxPlatform = 0;
      if (mode === 1) this.placeOnSkyPlatform(player);
      else {
        const spawn =
          SPAWNS[(this.spawnIndex.get(sessionId) ?? 0) % SPAWNS.length];
        [player.x, player.y, player.z] = spawn;
      }
      this.history.set(sessionId, []);
    }
    this.broadcast("mode", { mode });
  }

  startSky() {
    while (this.state.platforms.length > 0) this.state.platforms.shift();
    for (const id of [...this.state.enemies.keys()])
      this.state.enemies.delete(id);
    this.enemyMotion.clear();
    this.enemyNextShot.clear();
    this.skyNextPlatform = 0;
    this.skyNextEnemy = 0;
    this.skyLastActivity = Date.now();
    let previous = this.addSkyPlatform(0, 0, 0);
    for (let index = 1; index < 4; index += 1) {
      previous = this.nextSkyPlatform(previous);
      this.addSkyEnemy(previous);
    }
  }

  /**
   * A reachable random next platform: any compass direction, sometimes higher, often a jump down. Reject candidates
   * that overlap an existing platform; the jump (double jump + 5 m/s) can reach every accepted delta.
   */
  nextSkyPlatform(previous) {
    const platforms = this.state.platforms;
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const angle = Math.random() * Math.PI * 2;
      const drop = Math.random() < 0.55;
      const dy = drop
        ? -(0.4 + Math.random() * 1.6)
        : 0.15 + Math.random() * 0.8;
      const distance = drop
        ? 3.3 + Math.random() * 1.9
        : 2.9 + Math.random() * 1.0;
      const x = previous.x + Math.sin(angle) * distance;
      const z = previous.z + Math.cos(angle) * distance;
      if (Math.abs(x) > 70 || Math.abs(z) > 70) continue;
      if (platforms.some((p) => Math.hypot(p.x - x, p.z - z) < 2.8)) continue;
      const w = 2.4 + Math.random() * 1.1;
      const d = 2.4 + Math.random() * 1.1;
      return this.addSkyPlatform(x, previous.y + dy, z, w, d);
    }
    // Vanishingly rare: a fixed reachable fallback to the next 4 compass points, still a jump-down.
    const fallbackAngle = (this.skyNextPlatform % 4) * (Math.PI / 2);
    return this.addSkyPlatform(
      previous.x + Math.sin(fallbackAngle) * 3.4,
      previous.y - 0.8,
      previous.z + Math.cos(fallbackAngle) * 3.4,
    );
  }

  addSkyPlatform(x, y, z, w = 3, d = 2.8) {
    const platform = new SkyPlatform();
    platform.id = this.skyNextPlatform++;
    platform.x = x;
    platform.y = y;
    platform.z = z;
    platform.w = w;
    platform.d = d;
    this.state.platforms.push(platform);
    return platform;
  }

  addSkyEnemy(platform) {
    const enemy = new SkyEnemy();
    enemy.id = `e${this.skyNextEnemy++}`;
    // Float off the side of the platform rather than on the player's landing surface.
    const side = this.skyNextEnemy % 2 === 0 ? -1 : 1;
    const originX = platform.x + side * (platform.w / 2 + 1.1);
    const originY = platform.y + 1.25;
    const originZ = platform.z;
    enemy.x = originX;
    enemy.y = originY;
    enemy.z = originZ;
    enemy.hp = 50;
    enemy.platformId = platform.id;
    this.state.enemies.set(enemy.id, enemy);
    this.enemyMotion.set(enemy.id, {
      x: originX,
      y: originY,
      z: originZ,
      phase: this.skyNextEnemy * 1.7,
    });
    this.enemyNextShot.set(enemy.id, Date.now() + 2_000);
  }

  scheduleSkyEnemyRespawn(platformId) {
    const runId = this.skyRunId;
    this.clock.setTimeout(() => {
      if (this.state.mode !== 1 || this.skyRunId !== runId) return;
      const platform = this.state.platforms.find((p) => p.id === platformId);
      if (platform) this.addSkyEnemy(platform);
    }, 2_500);
  }

  /** Sky enemies periodically shoot living players (rotating targets so both players get fire); damage is server-owned. */
  stepSkyEnemies() {
    if (this.state.mode !== 1) return;
    const now = Date.now();
    // Superhot pacing: enemies orbit, aim and shoot only while somebody has moved recently.
    if (now - this.skyLastActivity > 1_200) return;
    for (const [enemyId, enemy] of this.state.enemies) {
      const motion = this.enemyMotion.get(enemyId);
      if (motion) {
        motion.phase += DT * 0.85;
        const phase = motion.phase;
        enemy.x = motion.x + Math.cos(phase) * 0.75;
        enemy.z = motion.z + Math.sin(phase) * 1.05;
        enemy.y = motion.y + Math.sin(phase * 2) * 0.22;
      }
      const candidates = [];
      for (const [sessionId, player] of this.state.players) {
        if (!player.alive) continue;
        const distance = Math.hypot(
          player.x - enemy.x,
          player.y + 0.9 - enemy.y,
          player.z - enemy.z,
        );
        if (distance < 14) candidates.push({ sessionId, player });
      }
      if (candidates.length === 0) continue;
      const ordinal = Math.max(
        0,
        Number.parseInt(String(enemyId).replace(/\D/g, ""), 10) || 0,
      );
      const { sessionId: targetSession, player: target } =
        candidates[ordinal % candidates.length];
      const dx = target.x - enemy.x;
      const dz = target.z - enemy.z;
      const horizontal = Math.max(0.001, Math.hypot(dx, dz));
      // Kenney's enemy model has +Z as its front (look_at(..., true) in the original script).
      const desiredYaw = Math.atan2(dx, dz);
      const turn = clamp(
        wrapAngle(desiredYaw - enemy.yaw),
        -SKY_ENEMY_TURN_RATE * DT,
        SKY_ENEMY_TURN_RATE * DT,
      );
      enemy.yaw = wrapAngle(enemy.yaw + turn);
      if ((this.enemyNextShot.get(enemyId) ?? 0) > now) continue;
      this.enemyNextShot.set(enemyId, now + 2_000);
      // A slow turn can leave the enemy pointing beside the player. Shots follow the current facing and miss in that case.
      const offAim =
        Math.abs(wrapAngle(desiredYaw - enemy.yaw)) >
        Math.atan2(0.7, horizontal);
      const missed = offAim || Math.random() < SKY_ENEMY_MISS_CHANCE;
      const aimedX = enemy.x + Math.sin(enemy.yaw) * horizontal;
      const aimedZ = enemy.z + Math.cos(enemy.yaw) * horizontal;
      const endX = missed ? aimedX + (Math.random() * 2 - 1) * 1.1 : target.x;
      const endY = target.y + 1.0 + (missed ? Math.random() * 0.8 - 0.4 : 0);
      const endZ = missed ? aimedZ + (Math.random() * 2 - 1) * 1.1 : target.z;
      this.broadcast("shot", {
        by: enemyId,
        ox: enemy.x,
        oy: enemy.y,
        oz: enemy.z,
        ex: endX,
        ey: endY,
        ez: endZ,
        hit: missed ? null : targetSession,
        weapon: 1,
      });
      if (missed) continue;
      target.health = Math.max(0, target.health - SKY_ENEMY_DAMAGE);
      this.broadcast("combat", {
        kind: "enemy_hit",
        by: enemyId,
        target: targetSession,
        damage: SKY_ENEMY_DAMAGE,
        health: target.health,
      });
      if (target.health === 0) {
        target.alive = false;
        target.vy = 0;
        this.inputQueues.get(targetSession)?.splice(0);
        this.clock.setTimeout(() => this.respawn(targetSession), RESPAWN_MS);
      }
    }
  }

  extendSky() {
    const platforms = this.state.platforms;
    if (platforms.length === 0) return;
    const last = platforms[platforms.length - 1];
    let reached = false;
    for (const player of this.state.players.values()) {
      if (player.alive && player.platform === last.id) {
        reached = true;
        break;
      }
    }
    if (!reached) return;
    const platform = this.nextSkyPlatform(last);
    this.addSkyEnemy(platform);
  }

  placeOnSkyPlatform(player, platform = this.state.platforms[0]) {
    if (!platform) return;
    const index = this.state.players.size;
    player.x = platform.x + ((index % 3) - 1) * 0.45;
    player.y = platform.y;
    player.z = platform.z;
    player.vy = 0;
    player.jumps = MAX_JUMPS;
  }

  /**
   * Server-authoritative shot. `message` is { x, y, z, weapon, viewTick } where the vector is the client's aim
   * direction and viewTick is the state tick it was aiming at. The server rewinds targets up to one second, applies the
   * fixed weapon damage/cooldown, clips the trace against walls and reports every shot as a broadcast.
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
    const viewTick = clamp(
      Math.trunc(number(message.viewTick, this.tick)),
      this.tick - 90,
      this.tick,
    );
    let hitId = null;
    let hitDistance = Infinity;
    for (const [sessionId, target] of this.state.players) {
      if (sessionId === client.sessionId) continue;
      let body = target;
      const rows = this.history.get(sessionId);
      if (rows && rows.length > 0) {
        let snapshot = null;
        for (const row of rows) if (row.tick <= viewTick) snapshot = row;
        if (snapshot) body = snapshot;
      }
      if (!body.alive) continue;
      const lx = body.x - ox;
      const ly = body.y + HIT_CENTER - oy;
      const lz = body.z - oz;
      const along = lx * wx + ly * wy + lz * wz;
      if (along <= 0) continue;
      const d2 = lx * lx + ly * ly + lz * lz - along * along;
      if (d2 <= HIT_RADIUS * HIT_RADIUS && along < hitDistance) {
        hitDistance = along;
        hitId = sessionId;
      }
    }
    let hitEnemyId = null;
    if (this.state.mode === 1) {
      for (const [enemyId, enemy] of this.state.enemies) {
        const lx = enemy.x - ox;
        const ly = enemy.y - oy;
        const lz = enemy.z - oz;
        const along = lx * wx + ly * wy + lz * wz;
        if (along <= 0 || along >= hitDistance) continue;
        const d2 = lx * lx + ly * ly + lz * lz - along * along;
        if (d2 <= 0.6 * 0.6) {
          hitDistance = along;
          hitId = null;
          hitEnemyId = enemyId;
        }
      }
    }
    const wallDistance =
      this.state.mode === 1 ? 60 : rayWorldDistance(ox, oy, oz, wx, wy, wz, 60);
    if (hitId !== null && hitDistance >= wallDistance) hitId = null;
    if (hitEnemyId !== null && hitDistance >= wallDistance) hitEnemyId = null;
    const endDistance =
      hitEnemyId !== null || hitId !== null
        ? Math.min(hitDistance, wallDistance)
        : wallDistance;
    this.broadcast("shot", {
      by: client.sessionId,
      ox,
      oy,
      oz,
      ex: ox + wx * endDistance,
      ey: oy + wy * endDistance,
      ez: oz + wz * endDistance,
      hit: hitId ?? hitEnemyId,
      weapon: weaponIndex,
    });
    if (hitEnemyId !== null) {
      const enemy = this.state.enemies.get(hitEnemyId);
      if (!enemy) return;
      enemy.hp = Math.max(0, enemy.hp - weapon.damage);
      if (enemy.hp === 0) {
        this.state.enemies.delete(hitEnemyId);
        this.enemyMotion.delete(hitEnemyId);
        this.enemyNextShot.delete(hitEnemyId);
        this.scheduleSkyEnemyRespawn(enemy.platformId);
        shooter.score = (shooter.score ?? 0) + 1;
        this.broadcast("combat", {
          kind: "kill",
          by: client.sessionId,
          target: hitEnemyId,
          damage: weapon.damage,
          health: 0,
        });
      } else {
        this.broadcast("combat", {
          kind: "hit",
          by: client.sessionId,
          target: hitEnemyId,
          damage: weapon.damage,
          health: enemy.hp,
        });
      }
      return;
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
    if (this.state.mode === 1) {
      const lastReached =
        this.state.platforms.find(
          (platform) => platform.id === player.platform,
        ) ?? this.state.platforms[0];
      this.placeOnSkyPlatform(player, lastReached);
      player.health = MAX_HEALTH;
      player.alive = true;
      this.broadcast("combat", { kind: "respawn", target: sessionId });
      return;
    }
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

/** Creaton Arena: the flat PvP arena only. */
export class GodotArenaRoom extends GodotFpsRoom {
  defaultMode = 0;
}

/** Creaton Sky Run: the generated-platform climb mode only. */
export class GodotSkyRoom extends GodotFpsRoom {
  defaultMode = 1;
}

export { GodotFpsRoom as room };
