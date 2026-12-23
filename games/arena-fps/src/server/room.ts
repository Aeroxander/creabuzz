import { type Client, Room, type StepContext } from "@colyseus/core";
import { ArenaPlayer, ArenaInput, ArenaState } from "../shared/schema.js";
import {
  DAMAGE,
  FIRE_INTERVAL,
  INTERMISSION_MS,
  MAX_AMMO,
  MAX_HEALTH,
  MAX_PLAYERS,
  PITCH_LIMIT,
  RECONNECT_SECONDS,
  RELOAD_SECONDS,
  RESPAWN_SECONDS,
  ROUND_MS,
  SCORE_LIMIT,
  SHOT_RANGE,
  TICK_RATE,
} from "../shared/constants.js";
import {
  aimDirection,
  pointAlong,
  rayHitsPlayer,
  rayObstacleDistance,
  type Vec3,
} from "../shared/combat.js";
import { applyMovement, eyePosition, spawnPoint } from "../shared/movement.js";

const NAME_MAX = 40;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  let cleaned = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x20 && code !== 0x7f) cleaned += char;
  }
  return cleaned.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
}

function nameFor(client: Client, options: unknown): string {
  const authName =
    isRecord(client.auth) && typeof client.auth.name === "string"
      ? client.auth.name
      : undefined;
  const optionName =
    isRecord(options) && typeof options.name === "string"
      ? options.name
      : undefined;
  return cleanName(authName) || cleanName(optionName) || "Player";
}

interface ShotHit {
  sessionId: string;
  distance: number;
}

/**
 * The authoritative arena room. The server owns movement, collision, health,
 * ammo, respawns, the round clock and every hit. It also records recent player
 * positions with Colyseus's Rewind so a shot is judged against where its shooter
 * actually saw the target.
 *
 * The host runtime adds join-ticket auth around this class and sets
 * `client.auth = { name, ... }`; standalone tests can pass `{ name }` in the
 * join options instead.
 */
export class ArenaRoom extends Room<{ state: ArenaState; input: ArenaInput }> {
  maxClients = MAX_PLAYERS;
  state = new ArenaState();

  inputs = this.defineInput(ArenaInput, {
    bufferMaxSize: 64,
    sanitize: {
      moveX: [-1, 1],
      moveZ: [-1, 1],
      yaw: [-Math.PI, Math.PI],
      pitch: [-PITCH_LIMIT, PITCH_LIMIT],
    },
  });

  rewind = this.allowRewindState({ maxRewindMs: 500 });

  private nextSpawn: [number, number] = [0, 0];

  onCreate() {
    this.patchRate = 1000 / TICK_RATE;
    this.state.team0Score = 0;
    this.state.team1Score = 0;
    this.state.roundTimeMs = ROUND_MS;
    this.state.phase = 0;
    this.state.winner = -1;
    this.rewind.attachAll(this.state.players, { fields: ["x", "z"] });
    this.setFixedTimestep((ctx) => this.step(ctx), TICK_RATE);
  }

  onJoin(client: Client, options: unknown) {
    let team0 = 0;
    let team1 = 0;
    for (const other of this.state.players.values()) {
      if (other.team === 0) team0 += 1;
      else team1 += 1;
    }
    const player = new ArenaPlayer();
    player.name = nameFor(client, options);
    player.team = team0 <= team1 ? 0 : 1;
    this.placePlayer(player);
    this.state.players.set(client.sessionId, player);
  }

  onDrop(client: Client) {
    // Keep the body, score and team in place while Colyseus's client retries.
    // A graceful room shutdown forcibly closes clients too; there is no seat to
    // hold once the room is disposing.
    try {
      this.allowReconnection(client, RECONNECT_SECONDS);
    } catch {
      // The room is shutting down.
    }
  }

  onLeave(client: Client) {
    this.state.players.delete(client.sessionId);
  }

  private step(ctx: StepContext) {
    if (this.state.phase === 0) {
      this.state.roundTimeMs = Math.max(0, this.state.roundTimeMs - ctx.dtMs);
      if (this.state.roundTimeMs <= 0) this.finishRound();
    } else {
      this.state.roundTimeMs = Math.max(0, this.state.roundTimeMs - ctx.dtMs);
      if (this.state.roundTimeMs <= 0) this.beginRound();
    }

    for (const [sessionId, player] of this.state.players) {
      player.fireCooldown = Math.max(0, player.fireCooldown - ctx.dt);
      if (player.reloadTimer > 0) {
        player.reloadTimer = Math.max(0, player.reloadTimer - ctx.dt);
        if (player.reloadTimer <= 0) player.ammo = MAX_AMMO;
      }
      if (!player.alive && this.state.phase === 0) {
        player.respawnTimer = Math.max(0, player.respawnTimer - ctx.dt);
        if (player.respawnTimer <= 0) this.placePlayer(player);
      }

      // One input frame per tick, in arrival order. Movement is simulated only
      // here, on the server, and replayed by the client's reconciler.
      const command = this.inputs.get(sessionId).next();
      if (!command) continue;
      applyMovement(player, command, ctx.dt);
      player.pitch = command.pitch;
      if (command.fire && this.state.phase === 0) {
        this.fire(sessionId, player, command);
      }
    }
  }

  private placePlayer(player: ArenaPlayer) {
    const spawn = spawnPoint(player.team, this.nextSpawn[player.team]);
    this.nextSpawn[player.team] += 1;
    player.x = spawn.x;
    player.z = spawn.z;
    player.yaw = spawn.yaw;
    player.pitch = 0;
    player.hp = MAX_HEALTH;
    player.ammo = MAX_AMMO;
    player.alive = true;
    player.fireCooldown = 0;
    player.reloadTimer = 0;
    player.respawnTimer = 0;
  }

  private fire(shooterId: string, shooter: ArenaPlayer, command: ArenaInput) {
    if (
      !shooter.alive ||
      shooter.fireCooldown > 0 ||
      shooter.reloadTimer > 0 ||
      shooter.ammo <= 0
    ) {
      return;
    }
    shooter.ammo -= 1;
    shooter.fireCooldown = FIRE_INTERVAL;
    if (shooter.ammo <= 0) shooter.reloadTimer = RELOAD_SECONDS;

    const origin: Vec3 = eyePosition(shooter);
    const direction = aimDirection(command.yaw, command.pitch);
    const blockedAt = rayObstacleDistance(origin, direction);

    // The world as this shooter last saw it: remote players are rendered with
    // Predict's interpolation delay, so the rewind instant is the same time.
    const seen = this.rewind.lastSeenBy(shooterId);
    let closest: ShotHit | null = null;
    for (const [targetId, target] of this.state.players) {
      if (
        targetId === shooterId ||
        target.team === shooter.team ||
        !target.alive
      ) {
        continue;
      }
      const hit = rayHitsPlayer(
        origin,
        direction,
        seen.value(target, "x"),
        seen.value(target, "z"),
      );
      if (!hit || hit.t >= blockedAt) continue;
      if (!closest || hit.t < closest.distance) {
        closest = { sessionId: targetId, distance: hit.t };
      }
    }

    const end = pointAlong(
      origin,
      direction,
      closest ? closest.distance : SHOT_RANGE,
    );
    this.broadcast("shot", {
      from: shooterId,
      x1: origin.x,
      y1: origin.y,
      z1: origin.z,
      x2: end.x,
      y2: end.y,
      z2: end.z,
      hit: closest ? closest.sessionId : "",
    });

    if (!closest) return;
    const target = this.state.players.get(closest.sessionId);
    if (!target?.alive) return;
    const damage = Math.min(DAMAGE, target.hp);
    target.hp -= damage;
    const killed = target.hp <= 0;
    if (killed) {
      target.hp = 0;
      target.alive = false;
      target.deaths += 1;
      target.respawnTimer = RESPAWN_SECONDS;
      shooter.kills += 1;
      if (shooter.team === 0) this.state.team0Score += 1;
      else this.state.team1Score += 1;
      this.broadcast("kill", {
        killer: shooterId,
        victim: closest.sessionId,
        killerName: shooter.name,
        victimName: target.name,
        killerTeam: shooter.team,
        victimTeam: target.team,
      });
      this.clients.get(shooterId)?.send("hit", {
        target: closest.sessionId,
        damage,
        killed: true,
      });
      if (
        this.state.team0Score >= SCORE_LIMIT ||
        this.state.team1Score >= SCORE_LIMIT
      ) {
        this.finishRound();
      }
      return;
    }
    this.clients.get(shooterId)?.send("hit", {
      target: closest.sessionId,
      damage,
      killed: false,
    });
    if (target.hp <= 0) target.hp = 0;
  }

  private finishRound() {
    if (this.state.phase !== 0) return;
    const winner =
      this.state.team0Score === this.state.team1Score
        ? -1
        : this.state.team0Score > this.state.team1Score
          ? 0
          : 1;
    this.state.phase = 1;
    this.state.winner = winner;
    this.state.roundTimeMs = INTERMISSION_MS;
    this.broadcast("round", {
      phase: 1,
      winner,
      team0Score: this.state.team0Score,
      team1Score: this.state.team1Score,
    });
  }

  private beginRound() {
    this.nextSpawn = [0, 0];
    this.state.phase = 0;
    this.state.winner = -1;
    this.state.team0Score = 0;
    this.state.team1Score = 0;
    this.state.roundTimeMs = ROUND_MS;
    for (const player of this.state.players.values()) this.placePlayer(player);
    this.broadcast("round", {
      phase: 0,
      winner: -1,
      team0Score: 0,
      team1Score: 0,
    });
  }
}
