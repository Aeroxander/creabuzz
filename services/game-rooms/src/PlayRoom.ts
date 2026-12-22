import { type Client, Room } from "@colyseus/core";
import { PlayRoomState, RoomPlayer } from "./schema.js";

/**
 * The casual Play room: a shared JSON document, a roster and a host, plus ephemeral chat and game messages.
 *
 * This is the Colyseus replacement for the old Rust `buzz-game-rooms` service. It keeps the old user-visible
 * behaviour: at most eight people, a 64 KiB document whose writes are ordered by the server, 4 KiB messages that go
 * to the other people in the room, a 40-character name, and the longest-present person as host.
 *
 * The room is still a shared-state room, not the netcode for an action game. Colyseus is also the base for those
 * rooms (fixed timestep, prediction, reconciliation, lag compensation), but a fast game needs its own server-side
 * simulation; this generic room does not pretend to be one.
 */

export const MAX_PLAYERS = 8;
export const MAX_ROOMS = 1_000;
export const MAX_DOC_BYTES = 64 * 1024;
export const MAX_MESSAGE_BYTES = 4 * 1024;
const MAX_NAME_CHARS = 40;
const MAX_UPDATE_KEYS = 128;
const MAX_GAME_CHARS = 300;
/** A message frame is bounded before Colyseus even decodes it; the document check below is still the effective cap. */
export const MAX_INCOMING_BYTES = 128 * 1024;
/** A dropped player keeps their seat, and the host stays host, for this long. */
const RECONNECT_SECONDS = 30;

const MAX_MESSAGES_PER_SECOND = 60;
const RATE_WINDOW_MS = 1_000;
export interface GameOptions {
  game?: unknown;
}

type SetPayload = {
  values?: unknown;
  delete?: unknown;
};

type HelloPayload = {
  name?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasControl(value: string): boolean {
  return [...value].some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f;
  });
}

/** The project coordinate a room was created for, or why it is not usable. */
export function normalizeGame(
  value: unknown,
): { ok: true; game: string } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, game: "" };
  if (typeof value !== "string") return { ok: false };
  if (value.length > MAX_GAME_CHARS || hasControl(value)) return { ok: false };
  return { ok: true, game: value };
}

function cleanName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .split("")
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f;
    })
    .join("")
    .slice(0, MAX_NAME_CHARS)
    .trim();
  return cleaned;
}

function validKey(key: string): boolean {
  return key !== "" && key.length <= 128 && !hasControl(key);
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

export class PlayRoom extends Room<{ state: PlayRoomState }> {
  maxClients = MAX_PLAYERS;
  state = new PlayRoomState();

  /** Timestamps of the last second's messages, per connection. */
  private readonly rateWindows = new Map<string, number[]>();

  messages = {
    hello: (client: Client, payload: unknown) => {
      if (!this.allow(client.sessionId)) return;
      if (
        !isRecord(payload) ||
        typeof (payload as HelloPayload).name !== "string"
      ) {
        this.sendError(client, "bad_message");
        return;
      }
      const player = this.playerOf(client.sessionId);
      if (player) player.name = cleanName((payload as HelloPayload).name);
    },
    set: (client: Client, payload: unknown) => {
      if (!this.allow(client.sessionId)) return;
      if (!isRecord(payload)) {
        this.sendError(client, "bad_update");
        return;
      }
      this.applySet(client, payload as SetPayload);
    },
    msg: (client: Client, data: unknown) => {
      if (!this.allow(client.sessionId)) return;
      if (data === undefined) {
        this.sendError(client, "bad_message");
        return;
      }
      let size: number;
      try {
        size = byteLength(JSON.stringify(data));
      } catch {
        this.sendError(client, "bad_message");
        return;
      }
      if (size > MAX_MESSAGE_BYTES) {
        this.sendError(client, "message_too_large");
        return;
      }
      this.broadcast(
        "msg",
        { from: client.sessionId, data },
        { except: client },
      );
    },
  };

  onCreate(options: GameOptions | undefined) {
    const game = normalizeGame(options?.game);
    if (!game.ok) throw new Error("invalid game");
    this.state.game = game.game;
    this.state.host = "";
    this.state.doc = "{}";
    this.state.seq = 0;
  }

  onJoin(client: Client, options: { name?: unknown } | undefined) {
    const player = new RoomPlayer();
    player.id = client.sessionId;
    player.name = cleanName(options?.name);
    this.state.players.push(player);
    if (this.state.host === "") this.state.host = client.sessionId;
  }

  /**
   * A dropped connection keeps its seat for a little while. Colyseus's client retries by itself; if it does not make
   * it back, onLeave runs and the roster (and host, when it was the host) moves on.
   */
  onDrop(client: Client) {
    this.allowReconnection(client, RECONNECT_SECONDS);
  }

  onLeave(client: Client) {
    const players = this.state.players;
    for (let index = players.length - 1; index >= 0; index -= 1) {
      if (players[index]?.id === client.sessionId) players.splice(index, 1);
    }
    this.state.host = players[0]?.id ?? "";
    this.rateWindows.delete(client.sessionId);
  }

  private playerOf(sessionId: string): RoomPlayer | undefined {
    for (const player of this.state.players) {
      if (player.id === sessionId) return player;
    }
    return undefined;
  }

  private allow(clientId: string): boolean {
    const now = Date.now();
    const cutoff = now - RATE_WINDOW_MS;
    const recent = (this.rateWindows.get(clientId) ?? []).filter(
      (at) => at > cutoff,
    );
    if (recent.length >= MAX_MESSAGES_PER_SECOND) {
      this.rateWindows.set(clientId, recent);
      return false;
    }
    recent.push(now);
    this.rateWindows.set(clientId, recent);
    return true;
  }

  private applySet(client: Client, payload: SetPayload) {
    const values = payload.values ?? {};
    const deletions = payload.delete ?? [];
    if (!isRecord(values) || !Array.isArray(deletions)) {
      this.sendError(client, "bad_update");
      return;
    }
    if (!deletions.every((key): key is string => typeof key === "string")) {
      this.sendError(client, "bad_update");
      return;
    }
    const entries = Object.entries(values);
    if (entries.length + deletions.length > MAX_UPDATE_KEYS) {
      this.sendError(client, "bad_update");
      return;
    }
    if (
      entries.some(([key]) => !validKey(key)) ||
      deletions.some((key) => !validKey(key))
    ) {
      this.sendError(client, "bad_update");
      return;
    }

    let current: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(this.state.doc);
      current = isRecord(parsed) ? parsed : {};
    } catch {
      current = {};
    }

    // A null-prototype copy keeps a key called "__proto__" an ordinary key rather than the object's prototype.
    const next: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >;
    for (const [key, value] of Object.entries(current)) next[key] = value;
    for (const key of deletions) delete next[key];
    for (const [key, value] of entries) next[key] = value;

    let encoded: string;
    try {
      encoded = JSON.stringify(next);
    } catch {
      this.sendError(client, "bad_update");
      return;
    }
    if (byteLength(encoded) > MAX_DOC_BYTES) {
      this.sendError(client, "doc_too_large");
      return;
    }
    this.state.doc = encoded;
    this.state.seq += 1;
  }

  private sendError(client: Client, code: string) {
    client.send("error", { code });
  }
}
