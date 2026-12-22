import { Client, ErrorCode, type Room as GameRoom } from "@colyseus/sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { isRoomId, roomServiceBase } from "./room-service";

export interface RoomPlayer {
  id: string;
  name: string | null;
}

export interface RoomMessage {
  key: number;
  from: string;
  text: string;
}

export type RoomStatus =
  | "off"
  | "connecting"
  | "open"
  | "reconnecting"
  | "closed";

/** A message as the room service sends it. The fields are read defensively; nothing is trusted beyond its shape. */
export type RoomServerMessage = Record<string, unknown>;

/** The PlayRoom schema as the client receives it. `doc` is a JSON string, because its keys belong to the game. */
interface PlayState {
  game: string;
  host: string;
  players: ArrayLike<{ id: string; name: string }>;
  doc: string;
  seq: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function playersOf(state: PlayState): RoomPlayer[] {
  const out: RoomPlayer[] = [];
  for (let index = 0; index < state.players.length; index += 1) {
    const player = state.players[index];
    if (player && typeof player.id === "string") {
      out.push({
        id: player.id,
        name:
          typeof player.name === "string" && player.name !== ""
            ? player.name
            : null,
      });
    }
  }
  return out;
}

function docOf(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The text of the room's own chat messages; a game's messages carry other channels and are left to the game. */
function chatTextOf(value: unknown): string | null {
  if (!isObject(value) || value.channel !== "chat") return null;
  const text = value.text;
  return typeof text === "string" && text.trim() !== "" ? text : null;
}

function joinProblem(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message.toLowerCase()
      : String(error).toLowerCase();
  if (message.includes("full")) return "This room is full.";
  const code =
    isObject(error) && typeof error.code === "number" ? error.code : undefined;
  if (
    code === ErrorCode.MATCHMAKE_INVALID_ROOM_ID ||
    code === ErrorCode.MATCHMAKE_EXPIRED ||
    message.includes("not found") ||
    message.includes("invalid room")
  ) {
    return "This room does not exist or has ended.";
  }
  return "The room could not be reached. Try again.";
}

/**
 * One live Colyseus connection for the room screen: who is here, the host, the shared document, and short chat messages.
 * The SDK retries a dropped connection by itself while the server holds the player's seat; the screen shows that as
 * "reconnecting" and keeps the game mounted. A closed room is final for this screen; reloading joins again. It does
 * not connect when the server has not switched rooms on.
 *
 * `onServerMessage` sees every game message from the server before this hook handles it. The room screen uses it to
 * pass the game's messages into the game's frame; a callback kept in a ref, so changing it never reconnects.
 */
export function useGameRoom(
  roomId: string,
  name: string | null,
  onServerMessage?: (message: RoomServerMessage) => void,
) {
  const [status, setStatus] = useState<RoomStatus>("connecting");
  const [you, setYou] = useState<string | null>(null);
  const [host, setHost] = useState<string | null>(null);
  const [players, setPlayers] = useState<RoomPlayer[]>([]);
  const [doc, setDoc] = useState<Record<string, unknown>>({});
  const [seq, setSeq] = useState(0);
  const [chat, setChat] = useState<RoomMessage[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const roomRef = useRef<GameRoom<unknown, PlayState> | null>(null);
  const openRef = useRef(false);
  const youRef = useRef<string | null>(null);
  const nameRef = useRef<string | null>(name);
  const helloName = useRef<string | null>(null);
  const nextKey = useRef(0);
  const onServerMessageRef = useRef(onServerMessage);

  useEffect(() => {
    nameRef.current = name;
  }, [name]);

  useEffect(() => {
    onServerMessageRef.current = onServerMessage;
  }, [onServerMessage]);

  useEffect(() => {
    const base = roomServiceBase();
    if (!base) {
      setStatus("off");
      return;
    }
    if (!isRoomId(roomId)) {
      setStatus("closed");
      setProblem("This room does not exist or has ended.");
      return;
    }

    let cancelled = false;
    let opened = false;
    openRef.current = false;
    setStatus("connecting");
    setYou(null);
    youRef.current = null;
    setHost(null);
    setPlayers([]);
    setDoc({});
    setSeq(0);
    setChat([]);
    setProblem(null);
    helloName.current = null;

    const sync = (state: PlayState) => {
      if (cancelled) return;
      setYou(youRef.current);
      setHost(state.host === "" ? null : state.host);
      setPlayers(playersOf(state));
      setDoc(docOf(state.doc));
      setSeq(typeof state.seq === "number" ? state.seq : 0);
      openRef.current = true;
      setStatus("open");
      setProblem(null);
    };

    void (async () => {
      try {
        const client = new Client(base);
        const room = await client.joinById<PlayState>(roomId, {
          name: nameRef.current ?? undefined,
        });
        if (cancelled) {
          void room.leave();
          return;
        }
        room.reconnection.minUptime = 0;
        roomRef.current = room;
        youRef.current = room.sessionId;
        setYou(room.sessionId);
        opened = true;
        helloName.current = nameRef.current;

        room.onStateChange((state) => sync(state));
        room.onMessage("msg", (payload: unknown) => {
          if (cancelled || !isObject(payload)) return;
          const from = typeof payload.from === "string" ? payload.from : "";
          const data = payload.data;
          onServerMessageRef.current?.({ type: "msg", from, data });
          const text = chatTextOf(data);
          if (text === null) return;
          const key = nextKey.current++;
          setChat((current) => [...current, { key, from, text }]);
        });
        room.onDrop(() => {
          if (cancelled) return;
          openRef.current = false;
          setStatus("reconnecting");
        });
        room.onReconnect(() => {
          if (cancelled) return;
          openRef.current = true;
          setStatus("open");
        });
        room.onLeave(() => {
          if (cancelled) return;
          openRef.current = false;
          setStatus("closed");
          setProblem(
            opened
              ? "The room closed. Reload to join again."
              : "This room does not exist or has ended.",
          );
        });
      } catch (error) {
        if (cancelled) return;
        openRef.current = false;
        setStatus("closed");
        setProblem(joinProblem(error));
      }
    })();

    return () => {
      cancelled = true;
      openRef.current = false;
      const room = roomRef.current;
      roomRef.current = null;
      if (room) void room.leave();
    };
  }, [roomId]);

  useEffect(() => {
    const room = roomRef.current;
    if (status !== "open" || !room || !name || name === helloName.current)
      return;
    try {
      room.send("hello", { name });
      helloName.current = name;
    } catch {
      // A dropped socket is handled by onDrop; the name goes out again when the room reopens.
    }
  }, [status, name]);

  /** Replace values in the shared document. The server echoes the new sequence to everybody. */
  const sendSet = useCallback(
    (values: Record<string, unknown>, deleted: string[] = []): boolean => {
      const room = roomRef.current;
      if (!room || !openRef.current) return false;
      try {
        room.send("set", { values, delete: deleted });
        return true;
      } catch {
        return false;
      }
    },
    [],
  );

  /** Pass an arbitrary message to the room. The game uses its own channel; chat uses `sendChat`. */
  const sendGameMessage = useCallback((data: unknown): boolean => {
    const room = roomRef.current;
    if (!room || !openRef.current) return false;
    try {
      room.send("msg", data);
      return true;
    } catch {
      return false;
    }
  }, []);

  const sendChat = useCallback(
    (raw: string) => {
      const text = raw.trim().slice(0, 500);
      if (text === "") return false;
      if (!sendGameMessage({ channel: "chat", text })) return false;
      const key = nextKey.current++;
      const from = youRef.current ?? "";
      setChat((current) => [...current, { key, from, text }]);
      return true;
    },
    [sendGameMessage],
  );

  return {
    status,
    you,
    host,
    players,
    doc,
    seq,
    chat,
    problem,
    sendChat,
    sendSet,
    sendGameMessage,
  };
}
