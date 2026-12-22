/**
 * How a game's link is put in a frame, and how a room is named to the game inside it.
 *
 * The play link is untrusted code. It is framed on its own origin with as few capabilities as it needs; a link on this
 * app's own origin is refused, because a same-origin document in a frame could read the app. (A frame from another
 * origin may keep its own storage through `allow-same-origin`; that still leaves it outside our origin.)
 */
/**
 * Attributes every game frame carries besides its sandbox. `credentialless` is a Chromium iframe attribute that lets
 * a cross-origin game load into a document this app serves with `Cross-Origin-Embedder-Policy: credentialless`
 * (which the relay sets for the app shell). Without it the browser refuses the frame with ERR_BLOCKED_BY_RESPONSE.
 * Browsers that do not know the attribute ignore it; they also do not enforce the embedder policy in question.
 * Spread because React's iframe type does not name the attribute yet.
 */
export const GAME_FRAME_ATTRIBUTES: Readonly<Record<string, string>> = {
  credentialless: "",
};

export function frameSandbox(url: string): string | null {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return null;
  }
  if (target.origin === window.location.origin) return null;
  return [
    "allow-scripts",
    "allow-same-origin",
    "allow-forms",
    "allow-popups",
    "allow-modals",
    "allow-pointer-lock",
  ].join(" ");
}

/**
 * The game's own address with the room's name added as `creatonRoom`. The game's SDK uses it to know it is inside a
 * room; the room's state still comes from the app over `postMessage`, never from this parameter.
 */
export function gameInRoom(url: string, roomId: string): string {
  try {
    const target = new URL(url);
    target.searchParams.set("creatonRoom", roomId);
    return target.toString();
  } catch {
    return url;
  }
}
