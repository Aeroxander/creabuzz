/**
 * What the server says about itself in its public information document (`GET /info`), read once before the app draws.
 *
 * Today that is one setting and one key. The setting is `investing`, whether the investing and trading screens are on. The operator sets it on the
 * server (`BUZZ_INVESTING`) and the app follows it with no rebuild. A value the server gives wins; when it gives none
 * (an older server, a server whose operator set nothing, a document that could not be read) the answer is `null` and the
 * build's own switches decide, which are off unless a build turned them on (`features/launchpad/lib/investing-offered.ts`,
 * `trading-offered.ts`).
 *
 * The key is `self`, the key the server signs its own records with (the project numbers), read by `serverRelaySigner()`.
 *
 * The second setting is `trading`: whether buying and selling Shares in a project's pool is offered. No server sends it
 * yet (an operator switch is server work), so it stays off; it counts only where `investing` is on too.
 *
 * Only a plain `true` or `false` counts: anything else (a string, a number, a null) is "says nothing", so a
 * malformed document can never switch money screens on.
 *
 * Alias-free on purpose: `server-settings.test.mjs` drives it under `node --test`.
 */

export interface ServerSettings {
  /** True or false when the server said so; null when it said nothing. */
  investing: boolean | null;
  /** Whether trading in a project's pool is offered; null when the server said nothing (then it is off). */
  trading: boolean | null;
}

const NOTHING: ServerSettings = { investing: null, trading: null };

let current: ServerSettings = NOTHING;

/** The server's own signing key from the same document (its `self` field), or null. */
let currentSigner: string | null = null;

/** What the document said about checking a phone account's wallet link (`smartAccountLinks`), or null. */
let currentSmartLinks: boolean | null = null;

/** The operator's web push public key from the same document (`webPush.publicKey`), or null when push is not switched on. */
let currentWebPush: string | null = null;

/** The Play game server's address (`gameRooms`), an http(s) base URL, or null when rooms are not switched on here. */
let currentGameRooms: string | null = null;

/** The Play game content host's address (`gameContent`), an http(s) base URL, or null when uploads are off. */
let currentGameContent: string | null = null;

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * The key the server signs its own records with (the information document's `self` field): the only key whose project
 * numbers the apps believe. Only 64 lower-case hex characters count; anything else is "says nothing".
 */
export function relaySignerFromInfo(info: unknown): string | null {
  if (!info || typeof info !== "object" || Array.isArray(info)) return null;
  const self = (info as { self?: unknown }).self;
  return typeof self === "string" && HEX64.test(self) ? self : null;
}

/**
 * Whether the server says it can check a phone (passkey) account's wallet link on the network (`smartAccountLinks`): a plain
 * boolean, or null when it said nothing. Only `false` changes what the app offers (a room cannot be written from a phone account).
 */
export function smartAccountLinksFromInfo(info: unknown): boolean | null {
  if (!info || typeof info !== "object" || Array.isArray(info)) return null;
  const says = (info as { smartAccountLinks?: unknown }).smartAccountLinks;
  return typeof says === "boolean" ? says : null;
}

/** What the server said about checking phone accounts' wallet links, or null when it said nothing. */
export function serverSmartAccountLinks(): boolean | null {
  return currentSmartLinks;
}

/**
 * The operator's web push public key from the information document (`webPush.publicKey`): an uncompressed P-256 point, 65
 * bytes starting `0x04`, written in base64url with no padding (87 characters), exactly as a browser's push manager wants it.
 * Anything else is "says nothing": the app never draws the alerts card for a key it cannot use.
 */
export function webPushKeyFromInfo(info: unknown): string | null {
  if (!info || typeof info !== "object" || Array.isArray(info)) return null;
  const push = (info as { webPush?: unknown }).webPush;
  if (!push || typeof push !== "object" || Array.isArray(push)) return null;
  const key = (push as { publicKey?: unknown }).publicKey;
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(key)) return null;
  try {
    const bytes = atob(`${key.replace(/-/g, "+").replace(/_/g, "/")}=`);
    return bytes.length === 65 && bytes.charCodeAt(0) === 4 ? key : null;
  } catch {
    return null;
  }
}

/** The web push public key the server said, or null when it said none (push is off, or the key could not be used). */
export function serverWebPushKey(): string | null {
  return currentWebPush;
}

function httpBaseFromInfo(info: unknown, key: string): string | null {
  if (!info || typeof info !== "object" || Array.isArray(info)) return null;
  const raw = (info as Record<string, unknown>)[key];
  if (typeof raw !== "string") return null;
  const text = raw.trim().replace(/\/+$/, "");
  if (text === "" || text.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    return null;
  }
  return text;
}

/**
 * The Play game server's address from the information document (`gameRooms`): an http or https address with no
 * name, password, query or fragment. Anything else says nothing — a malformed value never makes the room button show.
 */
export function gameRoomsUrlFromInfo(info: unknown): string | null {
  return httpBaseFromInfo(info, "gameRooms");
}

/** The Play game content host's address from the same document (`gameContent`), or null when it says nothing. */
export function gameContentUrlFromInfo(info: unknown): string | null {
  return httpBaseFromInfo(info, "gameContent");
}

/** The games room service's address, or null when this server did not name one (rooms are off). */
export function serverGameRooms(): string | null {
  return currentGameRooms;
}

/** The game content host's address, or null when this server did not name one (uploads are off). */
export function serverGameContent(): string | null {
  return currentGameContent;
}

/** The server's own signing key, or null when it said none (or has not been asked yet). */
export function serverRelaySigner(): string | null {
  return currentSigner;
}

/** The settings in a server's information document; "says nothing" for anything that is not one. */
export function parseServerSettings(info: unknown): ServerSettings {
  if (!info || typeof info !== "object" || Array.isArray(info)) return NOTHING;
  const { investing, trading } = info as {
    investing?: unknown;
    trading?: unknown;
  };
  return {
    investing: typeof investing === "boolean" ? investing : null,
    trading: typeof trading === "boolean" ? trading : null,
  };
}

/** What the server said about investing, or null when it said nothing (or has not been asked yet). */
export function serverInvesting(): boolean | null {
  return current.investing;
}

/** What the server said about trading in the pool, or null when it said nothing (or has not been asked yet). */
export function serverTrading(): boolean | null {
  return current.trading;
}

/** Keep what the server said (or nothing, for a document that could not be read). */
export function applyServerSettings(info: unknown): void {
  current = parseServerSettings(info);
  currentSigner = relaySignerFromInfo(info);
  currentSmartLinks = smartAccountLinksFromInfo(info);
  currentWebPush = webPushKeyFromInfo(info);
  currentGameRooms = gameRoomsUrlFromInfo(info);
  currentGameContent = gameContentUrlFromInfo(info);
}

/**
 * Ask for the settings once, before the app draws. Never throws and never waits past `fetchInfo`'s own deadline: a server
 * that does not answer leaves the settings as "says nothing", so the app opens with the build's own switches.
 */
export async function loadServerSettings(
  fetchInfo: () => Promise<unknown>,
): Promise<void> {
  try {
    applyServerSettings(await fetchInfo());
  } catch {
    applyServerSettings(null);
  }
}
