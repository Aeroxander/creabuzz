/**
 * The games room service: an optional companion service that the server names in its information document
 * (`gameRooms`). The app opens a room with one POST and joins it over the socket at the same address.
 */
import { timedFetchBody } from "@creaton/core/client/timed-fetch.ts";
import { serverGameRooms } from "@creaton/core/client/server-settings.ts";

/** The room service's http(s) base, or null when this server does not offer rooms. */
export function roomServiceBase(): string | null {
  const base = serverGameRooms();
  return base === null ? null : base.replace(/\/+$/, "");
}

/** The socket for one room, or null when rooms are not switched on. */
export function roomSocketUrl(roomId: string): string | null {
  const base = roomServiceBase();
  if (!base) return null;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/rooms/${encodeURIComponent(roomId)}/ws`;
  return url.toString();
}

const ROOM_ID = /^[0-9a-f]{32}$/;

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
  if (typeof id !== "string" || !ROOM_ID.test(id)) {
    throw new Error("The room could not be opened. Try again.");
  }
  return id;
}
