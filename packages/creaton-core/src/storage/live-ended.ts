// The relay's own note that a live is over (docs/next-version/LIVE-VIDEO.md, 3.15).
//
// A creator who ends a live signs a last head. A live that a moderator ended, that ran into a limit, or whose key lost
// its permission has no such head: the relay says so itself, in a note signed with its own key (the one the page was
// told, `serverRelaySigner`). A viewer reads that note here and stops. The note is only what a viewer needs: why it
// ended, and from that whether the pieces were taken away too.

import { verifyEvent } from "nostr-tools/pure";

import { KIND_LIVE_ENDED } from "../kinds.generated.ts";

/** The most the note's text may be, in characters. */
export const MAX_ENDED_BYTES = 1024;

const SESSION = /^[a-z0-9-]{8,64}$/;
const KEY = /^[0-9a-f]{64}$/;

/** Who or what ended the live, as the relay says it. */
export type EndedBy =
  | "creator"
  | "moderator"
  | "restricted"
  | "length"
  | "key_window"
  | "quiet";

const REASONS: readonly EndedBy[] = [
  "creator",
  "moderator",
  "restricted",
  "length",
  "key_window",
  "quiet",
];

/** What a viewer learns from the note. */
export interface LiveEnded {
  session: string;
  by: EndedBy;
  /** True when the relay no longer hands out the pieces (a moderator or a restriction ended the live). */
  withdrawn: boolean;
}

/** The ended note's text, read strictly, or null: wrong kind, not signed by the relay, another live, or malformed. */
export function parseEnded(
  text: string,
  relayKey: string,
  session: string,
): LiveEnded | null {
  if (typeof text !== "string" || text.length > MAX_ENDED_BYTES) return null;
  if (!KEY.test(relayKey) || !SESSION.test(session)) return null;
  let event: unknown;
  try {
    event = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof event !== "object" || event === null || Array.isArray(event)) {
    return null;
  }
  const note = event as {
    kind?: unknown;
    pubkey?: unknown;
    content?: unknown;
    tags?: unknown;
  };
  if (note.kind !== KIND_LIVE_ENDED || note.pubkey !== relayKey) return null;
  if (typeof note.content !== "string") return null;
  const tags = note.tags;
  if (
    !Array.isArray(tags) ||
    tags.length !== 1 ||
    !Array.isArray(tags[0]) ||
    tags[0].length !== 2 ||
    tags[0][0] !== "d" ||
    tags[0][1] !== session
  ) {
    return null;
  }
  let body: unknown;
  try {
    body = JSON.parse(note.content);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return null;
  }
  const keys = Object.keys(body);
  const content = body as { v?: unknown; session?: unknown; by?: unknown };
  if (
    keys.length !== 3 ||
    content.v !== 1 ||
    content.session !== session ||
    typeof content.by !== "string" ||
    !REASONS.includes(content.by as EndedBy)
  ) {
    return null;
  }
  try {
    if (!verifyEvent(event as Parameters<typeof verifyEvent>[0])) return null;
  } catch {
    return null;
  }
  const by = content.by as EndedBy;
  return { session, by, withdrawn: by === "moderator" || by === "restricted" };
}
