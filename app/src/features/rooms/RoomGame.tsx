import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { Project } from "../project/project-record";
import {
  GAME_FRAME_ATTRIBUTES,
  frameSandbox,
  gameInRoom,
} from "../games/game-frame";
import { withItemFrameSettings } from "../games/item-frame";
import { useItemOwnerBridge } from "../games/use-item-owner";
import type { useGameRoom } from "./use-room";
import type { GameMatch } from "./use-game-match";

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

/**
 * The game inside a room. It is framed like any other game, and the Colyseus room is bridged to it over `postMessage`:
 * the app owns the one connection for this person, so they are one player, not two.
 *
 * The game's SDK says `ready`; the app replies with who everybody is and the shared document; an update to either
 * goes out again. The game's `set` and `msg` go back through the same bridge. Only the game's own origin is trusted
 * on either side.
 */
export function RoomGame({
  project,
  roomId,
  frameRef,
  room,
  match,
}: {
  project: Project;
  roomId: string;
  frameRef: RefObject<HTMLIFrameElement | null>;
  room: ReturnType<typeof useGameRoom>;
  match?: GameMatch;
}) {
  const gameUrl = project.game?.url ?? "";
  const sandbox = project.game ? frameSandbox(gameUrl) : null;
  const gameOrigin = originOf(gameUrl);
  useItemOwnerBridge(frameRef, gameOrigin, {
    ...(match?.matchKey ? { matchKey: match.matchKey } : {}),
    ...(project.game?.package ? { packageId: project.game.package } : {}),
  });
  const src = project.game
    ? withItemFrameSettings(
        gameInRoom(gameUrl, roomId, match),
        project.game.package,
      )
    : "";
  const latest = useRef({
    you: room.you,
    host: room.host,
    players: room.players,
    doc: room.doc,
    seq: room.seq,
  });

  const postState = useCallback(() => {
    const frame = frameRef.current;
    if (!frame?.contentWindow || !gameOrigin) return;
    frame.contentWindow.postMessage(
      {
        source: "creaton-room",
        type: "state",
        room: roomId,
        ...latest.current,
      },
      gameOrigin,
    );
  }, [frameRef, gameOrigin, roomId]);

  useEffect(() => {
    latest.current = {
      you: room.you,
      host: room.host,
      players: room.players,
      doc: room.doc,
      seq: room.seq,
    };
    postState();
  }, [room.you, room.host, room.players, room.doc, room.seq, postState]);

  useEffect(() => {
    if (!gameOrigin) return;
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      if (event.origin !== gameOrigin) return;
      const data: unknown = event.data;
      if (!isObject(data) || data.source !== "creaton-game") return;
      if (data.type === "ready") {
        postState();
      } else if (data.type === "set" && isObject(data.values)) {
        const deleted = Array.isArray(data.delete)
          ? data.delete.filter((key): key is string => typeof key === "string")
          : [];
        room.sendSet(data.values, deleted);
      } else if (data.type === "msg") {
        room.sendGameMessage(data.data);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [gameOrigin, frameRef, postState, room.sendSet, room.sendGameMessage]);

  if (!project.game) return null;
  if (!sandbox) {
    return (
      <p
        className="glass glass-text rounded-2xl p-4 text-sm text-muted"
        data-testid="room-game-refused"
      >
        This game's link is on this site, so it is not opened inside this page.
        You can open it in a new tab instead.
      </p>
    );
  }
  return (
    <div
      className="relative aspect-[4/3] w-full overflow-hidden rounded-3xl bg-black"
      data-testid="room-game"
    >
      <iframe
        {...GAME_FRAME_ATTRIBUTES}
        allow="autoplay; gamepad; cross-origin-isolated"
        allowFullScreen
        className="absolute inset-0 h-full w-full border-0 bg-black"
        data-testid="room-game-frame"
        onLoad={postState}
        ref={frameRef}
        referrerPolicy="no-referrer"
        sandbox={sandbox}
        src={src}
        title={`${project.name}, playable in this room`}
      />
    </div>
  );
}
