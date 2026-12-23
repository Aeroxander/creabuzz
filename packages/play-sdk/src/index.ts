/**
 * Creaton Play's builder SDK for authoritative matches.
 *
 * The app starts a match for a lobby and puts three query parameters in the game frame:
 * `creatonMatchEndpoint`, `creatonMatchRoom`, `creatonMatchTicket`. This module turns those into a connected Colyseus
 * room, handling the signed ticket header and exposing a small connection object a game can use for state, messages and
 * sending input. It is the only ticket/Colyseus setup a game needs; a builder can replace the server room by following
 * `docs/play-sdk.md`.
 */
import { ColyseusSDK, type Room as MatchRoom } from "@colyseus/sdk";

export const PLAY_SDK_VERSION = "1.0.0";

export interface MatchParams {
  endpoint: string;
  roomId: string;
  ticket: string;
}

export interface ConnectMatchOptions extends Partial<MatchParams> {
  /** Override where query parameters are read from; defaults to `window.location.search`. */
  search?: string;
}

const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

function validEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function paramValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** Read and validate the match parameters from a query string; null when any of the three is missing or unsafe. */
export function matchParamsFromSearch(search: string): MatchParams | null {
  const params = new URLSearchParams(search);
  const endpoint = paramValue(params.get("creatonMatchEndpoint"));
  const roomId = paramValue(params.get("creatonMatchRoom"));
  const ticket = paramValue(params.get("creatonMatchTicket"));
  if (!endpoint || !roomId || !ticket) return null;
  if (
    !validEndpoint(endpoint) ||
    !ROOM_ID.test(roomId) ||
    ticket.length > 4096
  ) {
    return null;
  }
  return { endpoint: endpoint.replace(/\/+$/, ""), roomId, ticket };
}

/** The match parameters of the current game frame, or null when this is not an authoritative match. */
export function readMatchParams(search?: string): MatchParams | null {
  const where =
    search ?? (typeof window !== "undefined" ? window.location.search : "");
  return matchParamsFromSearch(where);
}

export interface MatchConnection {
  /** The underlying Colyseus room, for state, callbacks and input helpers beyond this wrapper. */
  room: MatchRoom<unknown, unknown>;
  /** This player's Colyseus session id. */
  sessionId: string;
  /** The last received room state. */
  readonly state: unknown;
  /** Subscribe to state snapshots. The listener receives the current state on the next sync. */
  onStateChange(listener: (state: unknown) => void): void;
  /** Subscribe to a server message type. */
  onMessage(type: string, listener: (message: unknown) => void): void;
  /** Send an input/chat/command message; false when the socket is not open. */
  send(type: string, data?: unknown): boolean;
  /** Leave the match on purpose. */
  leave(): Promise<number>;
}

/**
 * Connect to the match described by the game frame's query parameters (or by explicit options for local development).
 * Throws a readable error when the link is missing its details or the host refuses the join.
 */
export async function connectMatch(
  options: ConnectMatchOptions = {},
): Promise<MatchConnection> {
  const fromUrl = readMatchParams(options.search);
  const endpoint = paramValue(options.endpoint) ?? fromUrl?.endpoint ?? null;
  const roomId = paramValue(options.roomId) ?? fromUrl?.roomId ?? null;
  const ticket = paramValue(options.ticket) ?? fromUrl?.ticket ?? null;
  if (!endpoint || !roomId || !ticket) {
    throw new Error(
      "This match link is missing its connection details. Start a match from a Play room.",
    );
  }
  if (!validEndpoint(endpoint) || !ROOM_ID.test(roomId)) {
    throw new Error("This match link has invalid connection details.");
  }

  const client = new ColyseusSDK(endpoint.replace(/\/+$/, ""));
  // The host verifies this short-lived signed ticket in Colyseus's onAuth; it is sent as Authorization: Bearer.
  client.http.authToken = ticket;
  let room: MatchRoom<unknown, unknown>;
  try {
    room = await client.joinById<unknown>(roomId);
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? `Could not join the match: ${error.message}`
        : "Could not join the match.",
    );
  }

  const connection: MatchConnection = {
    room,
    sessionId: room.sessionId,
    get state() {
      return room.state;
    },
    onStateChange(listener) {
      room.onStateChange((state) => listener(state));
    },
    onMessage(type, listener) {
      room.onMessage(type, (message: unknown) => listener(message));
    },
    send(type, data) {
      try {
        room.send(type, data);
        return true;
      } catch {
        return false;
      }
    },
    leave() {
      return room.leave();
    },
  };
  return connection;
}
