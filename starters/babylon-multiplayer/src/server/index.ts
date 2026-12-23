import { type Client, Room } from "@colyseus/core";
import {
  ARENA_HALF,
  COLORS,
  MAX_PLAYERS,
  MOVE_SPEED,
  ORB_COUNT,
  ORB_RADIUS,
  START_SCORE,
  TICK_RATE,
} from "../shared/constants.js";
import { Orb, OrbPlayer, OrbState } from "../shared/schema.js";

const NAME_MAX = 24;
const PICKUP_RADIUS = ORB_RADIUS + 0.25;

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
    client.auth && typeof client.auth === "object"
      ? (client.auth as { name?: unknown }).name
      : undefined;
  const optionName =
    options && typeof options === "object"
      ? (options as { name?: unknown }).name
      : undefined;
  return cleanName(authName) || cleanName(optionName) || "Player";
}

function clampAxis(value: number): number {
  return Math.max(-ARENA_HALF + 0.6, Math.min(ARENA_HALF - 0.6, value));
}

function spawnPoint(index: number): { x: number; z: number } {
  const angle = (Math.PI * 2 * index) / MAX_PLAYERS - Math.PI / 2;
  const radius = index % 2 === 0 ? 3.2 : 5.2;
  return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
}

function randomOrb(used: Set<number> = new Set()): { x: number; z: number } {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const x = (Math.random() * 2 - 1) * (ARENA_HALF - 1.2);
    const z = (Math.random() * 2 - 1) * (ARENA_HALF - 1.2);
    // Keep pickups away from other orbs so a single walk does not vacuously sweep several at once.
    const key = Math.round(x * 10) * 1000 + Math.round(z * 10);
    if (!used.has(key)) {
      used.add(key);
      return { x, z };
    }
  }
  return { x: 0, z: 0 };
}

/**
 * Orb Collect's authoritative room: the server owns player positions, pickups and scores. The client only sends a
 * desired direction (`move` message) and renders the state it receives. This is the simplest multiplayer shape and the
 * right starting point for casual games; see the Arena FPS in `games/arena-fps` for prediction and lag compensation.
 */
export class OrbsRoom extends Room<{ state: OrbState }> {
  maxClients = MAX_PLAYERS;
  state = new OrbState();
  private readonly intents = new Map<string, { x: number; z: number }>();
  private nextOrbId = 0;

  onCreate(): void {
    this.patchRate = 1000 / TICK_RATE;
    // Standalone dev-host use: hold the new room until the first player arrives; after that, empty rooms dispose.
    this.autoDispose = false;
    const used = new Set<number>();
    for (let index = 0; index < ORB_COUNT; index += 1) {
      const spot = randomOrb(used);
      const orb = new Orb();
      orb.id = `orb-${this.nextOrbId++}`;
      orb.x = spot.x;
      orb.z = spot.z;
      orb.hue = index % COLORS.length;
      this.state.orbs.push(orb);
    }
    this.setTimestep((deltaMs) => this.step(deltaMs), 1000 / TICK_RATE);
    this.onMessage("move", (client, message: unknown) => {
      if (!message || typeof message !== "object") return;
      const raw = message as { x?: unknown; z?: unknown };
      const x = typeof raw.x === "number" && Number.isFinite(raw.x) ? raw.x : 0;
      const z = typeof raw.z === "number" && Number.isFinite(raw.z) ? raw.z : 0;
      const length = Math.hypot(x, z);
      const scale = length > 1 ? 1 / length : 1;
      this.intents.set(client.sessionId, { x: x * scale, z: z * scale });
    });
  }

  onJoin(client: Client, options: unknown): void {
    this.autoDispose = true;
    const index = this.state.players.size;
    const spot = spawnPoint(index);
    const player = new OrbPlayer();
    player.name = nameFor(client, options);
    player.x = spot.x;
    player.z = spot.z;
    player.score = START_SCORE;
    player.color = index % COLORS.length;
    this.state.players.set(client.sessionId, player);
    this.intents.set(client.sessionId, { x: 0, z: 0 });
  }

  onLeave(client: Client): void {
    this.state.players.delete(client.sessionId);
    this.intents.delete(client.sessionId);
  }

  onDispose(): void {
    this.intents.clear();
  }

  /** One authoritative tick: move avatars, clamp them to the arena and award any orb they touch. */
  private step(deltaMs: number): void {
    const dt = Math.min(Math.max(deltaMs, 0), 100) / 1000;
    if (dt <= 0) return;
    for (const [sessionId, player] of this.state.players) {
      const intent = this.intents.get(sessionId) ?? { x: 0, z: 0 };
      player.x = clampAxis(player.x + intent.x * MOVE_SPEED * dt);
      player.z = clampAxis(player.z + intent.z * MOVE_SPEED * dt);
    }
    for (let index = this.state.orbs.length - 1; index >= 0; index -= 1) {
      const orb = this.state.orbs[index];
      if (!orb) continue;
      for (const player of this.state.players.values()) {
        if (Math.hypot(player.x - orb.x, player.z - orb.z) > PICKUP_RADIUS)
          continue;
        player.score += 1;
        const hue = orb.hue;
        this.state.orbs.splice(index, 1);
        const spot = randomOrb(
          new Set(
            this.state.orbs.map(
              (o) => Math.round(o.x * 10) * 1000 + Math.round(o.z * 10),
            ),
          ),
        );
        const fresh = new Orb();
        fresh.id = `orb-${this.nextOrbId++}`;
        fresh.x = spot.x;
        fresh.z = spot.z;
        fresh.hue = (hue + 1 + index) % COLORS.length;
        this.state.orbs.push(fresh);
        break;
      }
    }
  }
}

export const room = OrbsRoom;
export default OrbsRoom;
