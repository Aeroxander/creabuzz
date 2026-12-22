/**
 * The Play game server: the optional Colyseus service the server names in its information document (`gameRooms`).
 * The app opens an empty room with one POST, then joins its Colyseus room over the SDK.
 */
import { timedFetchBody } from "@creaton/core/client/timed-fetch.ts";
import { serverGameRooms } from "@creaton/core/client/server-settings.ts";

/** The game server's http(s) base, or null when this server does not offer rooms. */
export function roomServiceBase(): string | null {
  const base = serverGameRooms();
  return base === null ? null : base.replace(/\/+$/, "");
}

/** Colyseus generates short URL-safe room ids. Keep the same shape when reading one from a link or a reply. */
export function isRoomId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

/** Open a room for one game: its id, which is also the invite. Throws the words the person is shown on failure. */
export async function createGameRoom(game: string): Promise<string> {
  const base = roomServiceBase();
  if (!base) {
    throw new Error("Rooms are not switched on for this server yet.");
  }
  const reply = await timedFetchBody(`${base}/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ game }),
    timeoutMs: 10_000,
  }).catch(() => null);
  if (!reply) {
    throw new Error("The room could not be opened. Try again.");
  }
  if (!reply.response.ok) {
    throw new Error(
      reply.response.status === 503
        ? "Rooms are busy. Try again in a moment."
        : "The room could not be opened. Try again.",
    );
  }
  const id = (reply.json as { id?: unknown } | undefined)?.id;
  if (typeof id !== "string" || !isRoomId(id)) {
    throw new Error("The room could not be opened. Try again.");
  }
  return id;
}
