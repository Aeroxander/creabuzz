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

function textOf(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const text = (value as Record<string, unknown>).text;
  return typeof text === "string" && text.trim() !== "" ? text : null;
}

/**
 * One live room connection for the room screen: welcome, presence, and the small chat messages. A closed socket is
 * final for this screen; reloading joins again. It does not connect when the server has not switched rooms on.
 */
export function useGameRoom(roomId: string, name: string | null) {
  const [status, setStatus] = useState<RoomStatus>("connecting");
  const [you, setYou] = useState<string | null>(null);
  const [host, setHost] = useState<string | null>(null);
  const [players, setPlayers] = useState<RoomPlayer[]>([]);
  const [chat, setChat] = useState<RoomMessage[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const youRef = useRef<string | null>(null);
  const nameRef = useRef<string | null>(name);
  const helloFor = useRef<string | null>(null);
  const nextKey = useRef(0);

  useEffect(() => {
    nameRef.current = name;
  }, [name]);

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
      let message: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(String(event.data));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
          return;
        message = parsed as Record<string, unknown>;
      } catch {
        return;
      }
      if (message.type === "welcome") {
        welcomed = true;
        if (typeof message.you === "string") {
          youRef.current = message.you;
          setYou(message.you);
        }
        setHost(typeof message.host === "string" ? message.host : null);
        setPlayers(playersOf(message.players));
        setStatus("open");
        sendHello();
      } else if (message.type === "presence") {
        setHost(typeof message.host === "string" ? message.host : null);
        setPlayers(playersOf(message.players));
      } else if (message.type === "msg") {
        const text = textOf(message.data);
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

  const sendChat = useCallback((raw: string) => {
    const text = raw.trim().slice(0, 500);
    const ws = wsRef.current;
    if (text === "" || !ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify({ type: "msg", data: { text } }));
    } catch {
      return false;
    }
    const key = nextKey.current++;
    setChat((current) => [
      ...current,
      { key, from: youRef.current ?? "", text },
    ]);
    return true;
  }, []);

  return { status, you, host, players, chat, problem, sendChat };
}
