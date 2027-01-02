import { type Client, Room, type StepContext } from "@colyseus/core";
import { schema, t, type SchemaType } from "@colyseus/schema";
import { type GameSpec, gameKeyOf } from "./spec.js";

/**
 * The trusted generic forge room. Every generated game runs this same code with different spec parameters;
 * prompts never produce server code. The schema is fixed, so one room class serves every spec (the forge
 * service registers it once and filters rooms by `gameKey`; a generated package embeds its spec and exports
 * the room class for game-host).
 *
 * Rules (both archetypes are timed, score-based rounds):
 * - `collect`: touch glowing orbs to score; the orb respawns elsewhere.
 * - `tag`: one player is "it"; touching another player passes "it" and awards the tagger a point, and orbs
 *   still score. After the round ends the winner is shown and a fresh round starts a few seconds later.
 */

export interface ForgeRoomOptions {
  /** Fixed spec for a generated package's own `server/index.js`. */
  spec?: GameSpec;
  /** Forge service: resolve the spec from the join options (`gameKey`); throw for unknown games. */
  resolveSpec?: (options: Record<string, unknown>) => GameSpec;
}

const NAME_MAX = 24;
const ORB_PICKUP_RADIUS = 1.0;
const TAG_RADIUS = 1.15;
const TAG_COOLDOWN_MS = 1_500;
const ROUND_RESTART_MS = 5_000;
const PLAYER_MARGIN = 0.6;
const ORB_INSET = 1.2;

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

function seedFromSpec(spec: GameSpec): number {
  return Number.parseInt(gameKeyOf(spec).slice(0, 8), 16) >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Build the generic Colyseus room class bound to one spec (or to a spec resolver for the forge service). */
export function createForgeRoom(options: ForgeRoomOptions) {
  const suffix = options.spec ? `_${gameKeyOf(options.spec).slice(0, 8)}` : "";

  const ForgePlayer = schema(
    {
      name: t.string().default("Player"),
      x: t.float32().default(0),
      z: t.float32().default(0),
      score: t.uint16().default(0),
      color: t.uint8().default(0),
      it: t.boolean().default(false),
    },
    `ForgePlayer${suffix}`,
  );
  type ForgePlayerValue = SchemaType<typeof ForgePlayer>;

  const ForgeOrb = schema(
    {
      id: t.string().default(""),
      x: t.float32().default(0),
      z: t.float32().default(0),
      hue: t.uint8().default(0),
    },
    `ForgeOrb${suffix}`,
  );
  type ForgeOrbValue = SchemaType<typeof ForgeOrb>;

  const ForgeState = schema(
    {
      players: t.map(ForgePlayer),
      orbs: t.array(ForgeOrb),
      timeLeft: t.float32().default(0),
      phase: t.uint8().default(0),
      winner: t.string().default(""),
    },
    `ForgeState${suffix}`,
  );
  type ForgeStateValue = SchemaType<typeof ForgeState>;

  return class ForgeRoom extends Room<{ state: ForgeStateValue }> {
    maxClients = 2;
    state = new ForgeState();

    private spec!: GameSpec;
    private rng: () => number = Math.random;
    private readonly intents = new Map<string, { x: number; z: number }>();
    private nextOrbId = 0;
    private endedMs = 0;
    private tagCooldownMs = 0;

    onCreate(createOptions: unknown): void {
      const spec = this.resolveSpec(createOptions);
      this.spec = spec;
      this.rng = mulberry32(seedFromSpec(spec));
      this.maxClients = spec.maxPlayers;
      this.patchRate = 1000 / spec.tickRate;
      // Hold the new room until the first player arrives; after that, empty rooms dispose (starter pattern).
      this.autoDispose = false;
      this.state.timeLeft = spec.duration;
      this.state.phase = 0;
      this.state.winner = "";
      this.spawnOrbs();
      this.setFixedTimestep((ctx) => this.step(ctx), spec.tickRate);
      this.onMessage("move", (client, message: unknown) => {
        if (!isRecord(message)) return;
        const x =
          typeof message.x === "number" && Number.isFinite(message.x)
            ? message.x
            : 0;
        const z =
          typeof message.z === "number" && Number.isFinite(message.z)
            ? message.z
            : 0;
        const length = Math.hypot(x, z);
        const scale = length > 1 ? 1 / length : 1;
        this.intents.set(client.sessionId, { x: x * scale, z: z * scale });
      });
    }

    onJoin(client: Client, joinOptions: unknown): void {
      this.autoDispose = true;
      const index = this.state.players.size;
      const half = this.spec.arenaSize / 2;
      const spot = this.spawnPoint(index, half);
      const player = new ForgePlayer();
      player.name = nameFor(client, joinOptions);
      player.x = spot.x;
      player.z = spot.z;
      player.score = 0;
      player.it = false;
      player.color = this.nextColor(index);
      this.state.players.set(client.sessionId, player);
      this.intents.set(client.sessionId, { x: 0, z: 0 });
      this.assignItIfNeeded();
    }

    onLeave(client: Client): void {
      this.state.players.delete(client.sessionId);
      this.intents.delete(client.sessionId);
      if (this.spec.archetype === "tag") {
        this.tagCooldownMs = 0;
        this.assignItIfNeeded();
      }
    }

    onDispose(): void {
      this.intents.clear();
    }

    private resolveSpec(createOptions: unknown): GameSpec {
      if (options.spec) return options.spec;
      if (!options.resolveSpec) throw new Error("forge room has no spec");
      if (!isRecord(createOptions)) throw new Error("unknown_game");
      return options.resolveSpec(createOptions);
    }

    private nextColor(index: number): number {
      const palette = this.spec.colors.objects.length;
      const used = new Set<number>();
      for (const player of this.state.players.values()) used.add(player.color);
      let color = 0;
      while (color < palette && used.has(color)) color += 1;
      return color < palette ? color : index % palette;
    }

    private spawnPoint(index: number, half: number): { x: number; z: number } {
      const angle = (Math.PI * 2 * index) / this.spec.maxPlayers - Math.PI / 2;
      const radius = index % 2 === 0 ? 3.2 : 5.2;
      const limit = Math.max(0.5, half - PLAYER_MARGIN);
      return {
        x: clamp(Math.cos(angle) * radius, -limit, limit),
        z: clamp(Math.sin(angle) * radius, -limit, limit),
      };
    }

    private placeOrb(orb: ForgeOrbValue, avoidPlayers: boolean): void {
      const half = this.spec.arenaSize / 2;
      const inset = Math.min(ORB_INSET, half * 0.25);
      const range = Math.max(0, half - inset);
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const x = (this.rng() * 2 - 1) * range;
        const z = (this.rng() * 2 - 1) * range;
        if (avoidPlayers) {
          let tooClose = false;
          for (const player of this.state.players.values()) {
            if (Math.hypot(player.x - x, player.z - z) < 2.2) {
              tooClose = true;
              break;
            }
          }
          if (tooClose) continue;
        }
        orb.x = x;
        orb.z = z;
        return;
      }
      orb.x = 0;
      orb.z = 0;
    }

    private spawnOrbs(): void {
      this.nextOrbId = 0;
      this.state.orbs.splice(0, this.state.orbs.length);
      const palette = this.spec.colors.objects.length;
      for (let index = 0; index < this.spec.objectCount; index += 1) {
        const orb = new ForgeOrb();
        orb.id = `orb-${this.nextOrbId}`;
        this.nextOrbId += 1;
        orb.hue = index % palette;
        this.placeOrb(orb, false);
        this.state.orbs.push(orb);
      }
    }

    private assignItIfNeeded(): void {
      if (this.spec.archetype !== "tag") return;
      for (const player of this.state.players.values()) {
        if (player.it) return;
      }
      const first = this.state.players.values().next().value as
        | ForgePlayerValue
        | undefined;
      if (first) first.it = true;
    }

    private finishRound(): void {
      this.state.phase = 1;
      this.endedMs = 0;
      let winner = "";
      let best = -1;
      for (const player of this.state.players.values()) {
        if (
          player.score > best ||
          (player.score === best && player.name.localeCompare(winner) < 0)
        ) {
          best = player.score;
          winner = player.name;
        }
      }
      this.state.winner = winner;
    }

    private startRound(): void {
      this.state.phase = 0;
      this.state.timeLeft = this.spec.duration;
      this.state.winner = "";
      this.endedMs = 0;
      this.tagCooldownMs = 0;
      for (const player of this.state.players.values()) {
        player.score = 0;
        player.it = false;
      }
      this.spawnOrbs();
      this.assignItIfNeeded();
    }

    private step(ctx: StepContext): void {
      const dt = Math.min(Math.max(ctx.dt, 0), 0.1);
      if (dt <= 0) return;
      if (this.state.phase === 0) {
        this.state.timeLeft = Math.max(0, this.state.timeLeft - dt);
        if (this.state.timeLeft <= 0) this.finishRound();
      } else {
        this.endedMs += ctx.dtMs;
        if (this.endedMs >= ROUND_RESTART_MS) this.startRound();
      }

      const half = this.spec.arenaSize / 2;
      const limit = Math.max(0.5, half - PLAYER_MARGIN);
      for (const [sessionId, player] of this.state.players) {
        const intent = this.intents.get(sessionId) ?? { x: 0, z: 0 };
        player.x = clamp(
          player.x + intent.x * this.spec.speed * dt,
          -limit,
          limit,
        );
        player.z = clamp(
          player.z + intent.z * this.spec.speed * dt,
          -limit,
          limit,
        );
      }
      if (this.state.phase !== 0) return;

      const palette = this.spec.colors.objects.length;
      for (let index = 0; index < this.state.orbs.length; index += 1) {
        const orb = this.state.orbs[index];
        if (!orb) continue;
        for (const player of this.state.players.values()) {
          if (
            Math.hypot(player.x - orb.x, player.z - orb.z) > ORB_PICKUP_RADIUS
          )
            continue;
          player.score += 1;
          orb.hue = (orb.hue + 1) % palette;
          this.placeOrb(orb, true);
          break;
        }
      }

      if (this.spec.archetype === "tag") {
        this.tagCooldownMs = Math.max(0, this.tagCooldownMs - ctx.dtMs);
        if (this.tagCooldownMs <= 0) {
          for (const [itId, itPlayer] of this.state.players) {
            if (!itPlayer.it) continue;
            let tagged = false;
            for (const [otherId, other] of this.state.players) {
              if (otherId === itId || other.it) continue;
              if (
                Math.hypot(itPlayer.x - other.x, itPlayer.z - other.z) >
                TAG_RADIUS
              )
                continue;
              itPlayer.it = false;
              other.it = true;
              itPlayer.score += 1;
              this.tagCooldownMs = TAG_COOLDOWN_MS;
              tagged = true;
              break;
            }
            if (tagged) break;
          }
        }
      }
    }
  };
}
