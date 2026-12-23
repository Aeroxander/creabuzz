import { Room } from "@colyseus/core";
import { schema, t } from "@colyseus/schema";

/** One player's transform, relayed to every connected Godot client. */
const GodotFpsPlayer = schema(
  {
    name: t.string().default(""),
    x: t.float64().default(0),
    y: t.float64().default(0.5),
    z: t.float64().default(0),
    yaw: t.float64().default(0),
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

/**
 * A deliberately small starter room: it syncs player positions and yaw, not the FPS
 * simulation. Enemies, weapons and hits are local to the current single-player
 * starter; replace this room with authoritative gameplay when extending it.
 */
export class GodotFpsRoom extends Room {
  maxClients = 8;
  state = new GodotFpsState();

  onCreate() {
    // FPS state sync at 60 patches a second; the manifest tickRate is 60 too.
    this.patchRate = 1000 / 60;
    // Standalone dev-host: hold the room until the first player arrives; after that, empty rooms dispose.
    this.autoDispose = false;
    this.onMessage("move", (client, message) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !message || typeof message !== "object") return;
      player.x = clamp(number(message.x), -500, 500);
      player.y = clamp(number(message.y, 0.5), -100, 500);
      player.z = clamp(number(message.z), -500, 500);
      player.yaw = number(message.yaw);
    });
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
    const spawn = SPAWNS[this.state.players.size % SPAWNS.length];
    player.x = spawn[0];
    player.y = spawn[1];
    player.z = spawn[2];
    this.state.players.set(client.sessionId, player);
  }

  onLeave(client) {
    this.state.players.delete(client.sessionId);
  }
}

export { GodotFpsRoom as room, GodotFpsRoom as default };
