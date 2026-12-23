import { useCallback, useEffect, type RefObject } from "react";
import { useSender } from "../money/sender";

/**
 * Tell a game frame which account owns its items. The game's item SDK asks with `{source:"creaton-items", type:"ready"}`
 * and receives `{source:"creaton-room", type:"item-owner", owner}`. Nothing is asked until a game asks, so games without
 * items do not make the wallet/passkey lookup. The owner is a public address, not a credential; it goes only to the
 * frame's own origin and never reloads the game.
 */
export function useItemOwnerBridge(
  frameRef: RefObject<HTMLIFrameElement | null>,
  gameOrigin: string,
): void {
  const sender = useSender();
  const send = useCallback(async () => {
    if (!gameOrigin) return;
    let owner: string | null = null;
    try {
      owner = await sender.connectedAddress();
    } catch {
      owner = null;
    }
    const frame = frameRef.current;
    if (!frame?.contentWindow) return;
    frame.contentWindow.postMessage(
      { source: "creaton-room", type: "item-owner", owner },
      gameOrigin,
    );
  }, [frameRef, gameOrigin, sender]);
  useEffect(() => {
    if (!gameOrigin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.origin !== gameOrigin) return;
      const data: unknown = event.data;
      if (!data || typeof data !== "object") return;
      const message = data as { source?: unknown; type?: unknown };
      if (message.source === "creaton-items" && message.type === "ready") {
        void send();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frameRef, gameOrigin, send]);
}
