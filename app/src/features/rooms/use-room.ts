import { useCallback, useEffect, useRef, useState } from "react";
import { roomSocketUrl } from "./room-service";

export interface RoomPlayer {
  id: string;
  name: string | null;
}

export interface RoomMessage {
  key: number;
  from: string;
  text: string;
}

export type RoomStatus = "off" | "connecting" | "open" | "closed";

/** A message as the room service sends it. The fields are read defensively; nothing is trusted beyond its shape. */
export type RoomServerMessage = Record<string, unknown>;

function playersOf(value: unknown): RoomPlayer[] {
  if (!Array.isArray(value)) return [];
  const out: RoomPlayer[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const player = item as Record<string, unknown>;
    if (typeof player.id === "string") {
      out.push({
        id: player.id,
        name: typeof player.name === "string" ? player.name : null,
      });
    }
  }
  return out;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The text of the room's own chat messages; a game's messages carry other channels and are left to the game. */
function chatTextOf(value: unknown): string | null {
  if (!isObject(value) || value.channel !== "chat") return null;
  const text = value.text;
  return typeof text === "string" && text.trim() !== "" ? text : null;
}

/**
 * One live room connection for the room screen: welcome, presence, the shared document, and the small chat messages.
 * A closed socket is final for this screen; reloading joins again. It does not connect when the server has not
 * switched rooms on.
 *
 * `onServerMessage` sees every message from the server before this hook handles it. The room screen uses it to pass
 * the game's messages into the game's frame; a callback kept in a ref, so changing it never reconnects.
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
  const wsRef = useRef<WebSocket | null>(null);
  const youRef = useRef<string | null>(null);
  const nameRef = useRef<string | null>(name);
  const helloFor = useRef<string | null>(null);
  const nextKey = useRef(0);
  const onServerMessageRef = useRef(onServerMessage);

  useEffect(() => {
    nameRef.current = name;
  }, [name]);

  useEffect(() => {
    onServerMessageRef.current = onServerMessage;
  }, [onServerMessage]);

  const sendHello = useCallback(() => {
    const ws = wsRef.current;
    const myName = nameRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !myName) return;
    if (helloFor.current === myName) return;
    ws.send(JSON.stringify({ type: "hello", name: myName }));
    helloFor.current = myName;
  }, []);

  useEffect(() => {
    const url = roomSocketUrl(roomId);
    helloFor.current = null;
    if (!url) {
      setStatus("off");
      return;
    }
    setStatus("connecting");
    setYou(null);
    youRef.current = null;
    setHost(null);
    setPlayers([]);
    setDoc({});
    setSeq(0);
    setChat([]);
    setProblem(null);
    let welcomed = false;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      setStatus("closed");
      setProblem("The room could not be reached. Try again.");
      return;
    }
    wsRef.current = ws;
    ws.onmessage = (event) => {
      let message: RoomServerMessage;
      try {
        const parsed: unknown = JSON.parse(String(event.data));
        if (!isObject(parsed)) return;
        message = parsed;
      } catch {
        return;
      }
      onServerMessageRef.current?.(message);
      if (message.type === "welcome") {
        welcomed = true;
        if (typeof message.you === "string") {
          youRef.current = message.you;
          setYou(message.you);
        }
        setHost(typeof message.host === "string" ? message.host : null);
        setPlayers(playersOf(message.players));
        setDoc(isObject(message.doc) ? message.doc : {});
        setSeq(typeof message.seq === "number" ? message.seq : 0);
        setStatus("open");
        sendHello();
      } else if (message.type === "presence") {
        setHost(typeof message.host === "string" ? message.host : null);
        setPlayers(playersOf(message.players));
      } else if (message.type === "doc") {
        setDoc((current) => {
          const next = { ...current };
          if (isObject(message.values)) Object.assign(next, message.values);
          if (Array.isArray(message.deleted)) {
            for (const key of message.deleted) {
              if (typeof key === "string") delete next[key];
            }
          }
          return next;
        });
        if (typeof message.seq === "number") setSeq(message.seq);
      } else if (message.type === "msg") {
        const text = chatTextOf(message.data);
        if (text === null) return;
        const from = typeof message.from === "string" ? message.from : "";
        const key = nextKey.current++;
        setChat((current) => [...current, { key, from, text }]);
      }
    };
    ws.onclose = () => {
      if (wsRef.current === ws) wsRef.current = null;
      setStatus("closed");
      setProblem(
        welcomed
          ? "The room closed. Reload to join again."
          : "This room does not exist or has ended.",
      );
    };
    ws.onerror = () => {
      // The close that follows says what happened.
    };
    return () => {
      if (wsRef.current === ws) wsRef.current = null;
      ws.onclose = null;
      ws.close();
    };
  }, [roomId, sendHello]);

  useEffect(() => {
    if (status === "open" && name) sendHello();
  }, [status, name, sendHello]);

  /** Replace values in the shared document. The server echoes the new sequence to everybody. */
  const sendSet = useCallback(
    (values: Record<string, unknown>, deleted: string[] = []): boolean => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      try {
        ws.send(JSON.stringify({ type: "set", values, delete: deleted }));
        return true;
      } catch {
        return false;
      }
    },
    [],
  );

  /** Pass an arbitrary message to the room. The game uses its own channel; chat uses `sendChat`. */
  const sendGameMessage = useCallback((data: unknown): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify({ type: "msg", data }));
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
      setChat((current) => [
        ...current,
        { key, from: youRef.current ?? "", text },
      ]);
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
