// The player's side of a private video: from a key a desk gave to the bytes of each segment.
//
// Two steps, in this order, and neither is skipped:
// 1. `openVideoKey` turns the desk's answer into the video's key. The video's wrapped key carries its own tag, so a key
//    that is not the right one for this plan, period and video is refused here (`bad-answer`), before any segment is
//    touched. A player never plays noise because a desk lied.
// 2. `unsealerFor` gives the function the reading loop calls on every segment it has ALREADY checked against the
//    list's hash (video-read.ts). The hash is over the stored, scrambled bytes, so a changed byte is refused before
//    anything is unscrambled.
//
// Segments are numbered as they number themselves, from 1; the reading loop counts from 0, so it passes its number
// plus one. A segment that carries another number is refused (video-seal.ts).

import {
  isRefusal,
  type KeyDesk,
  type KeyRefusal,
  refusalMessage,
} from "./key-desk.ts";
import { kindOfTail } from "./access-ids.ts";
import {
  type Access,
  accessKind,
  accessTail,
  unwrapVideoKey,
} from "./video-access.ts";
import { SealError, SegmentCipher } from "./video-seal.ts";

/** What the reading loop calls on a checked segment of a track. Public segments are returned as they are. */
export interface Unsealer {
  /**
   * The segment, unscrambled. `packHash` names the track (the pack's hash in the list), `number` counts from 1.
   * Throws `SealError`.
   */
  unseal(
    packHash: string,
    number: number,
    segment: Uint8Array,
  ): Promise<Uint8Array>;
}

/** An unsealer for one video, given the key `openVideoKey` returned. */
export function unsealerFor(access: Access, videoKey: Uint8Array): Unsealer {
  const cipher = new SegmentCipher(videoKey);
  return {
    async unseal(packHash, number, segment) {
      // A name that is not one of the list's own packs ("constructor", "__proto__") finds no number here.
      const slot = access.slots[packHash];
      if (typeof slot !== "number") throw new SealError("unknown-track");
      // The free preview is stored as it is.
      if (number <= access.clearSegments) return segment;
      return cipher.open(slot, number, segment);
    },
  };
}

/**
 * An unsealer for a person who holds no key: it gives the free opening segments as they are stored and refuses every
 * later one (`past-preview`), so a scrambled segment can never be handed on as if it were video.
 */
export function previewUnsealerFor(access: Access): Unsealer {
  return {
    async unseal(packHash, number, segment) {
      const slot = access.slots[packHash];
      if (typeof slot !== "number") throw new SealError("unknown-track");
      if (number > access.clearSegments) throw new SealError("past-preview");
      return segment;
    },
  };
}

export type OpenedVideoKey =
  | { ok: true; videoKey: Uint8Array }
  | { ok: false; reason: KeyRefusal; message: string; price?: bigint };

/** How long the player waits for a key desk to answer before it says the desk is not answering. */
export const DESK_DEADLINE_MS = 20_000;

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * Asks `desk` for the key of the video's plan and period and opens the video's own key with it. Never throws: a desk
 * that fails, answers something that is not a key, or sends a key that does not open this video gives a refusal in
 * plain words.
 *
 * The wait is bounded whatever the desk does: the person's `signal` ends it at once (`stopped`) and so does a deadline
 * of `DESK_DEADLINE_MS` (`not-answering`), even for a desk that never looks at the signal. A desk left behind is told
 * to stop and may settle later; nothing waits for it. `wait` is the deadline's clock, passed in by tests.
 */
export async function openVideoKey(
  desk: KeyDesk,
  access: Access,
  signal?: AbortSignal,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = waitFor,
): Promise<OpenedVideoKey> {
  const refused = (reason: KeyRefusal): OpenedVideoKey => ({
    ok: false,
    reason,
    message: refusalMessage(reason),
  });
  if (signal?.aborted) return refused("stopped");
  // What is asked is the raw number of the block's id and what the block says it is; a block whose number names the
  // other kind (a "period" block carrying an item's number, found in a list made before the bit meant anything) is
  // never asked for.
  const kind = accessKind(access);
  let tail: number | null = null;
  try {
    tail = accessTail(access);
  } catch {
    // A block built by hand with an item that is no item: never asked for.
  }
  if (tail === null || kindOfTail(tail) !== kind) return refused("not-held");
  // `give` is what the desk was told to stop with; it ends when the person stops, when the wait is over or when the
  // desk has answered, so the deadline's timer never outlives this call.
  const give = new AbortController();
  const forward = () => give.abort();
  signal?.addEventListener("abort", forward, { once: true });
  let outcome: { answer: Awaited<ReturnType<KeyDesk["keyFor"]>> } | undefined;
  try {
    const asked = Promise.resolve()
      .then(() =>
        desk.keyFor({
          plan: access.plan,
          period: tail,
          kind,
          signal: give.signal,
        }),
      )
      .then(
        (answer) => {
          outcome = { answer };
        },
        () => {},
      );
    await Promise.race([asked, wait(DESK_DEADLINE_MS, give.signal)]);
  } catch {
    // A clock that fails counts as a desk that did not answer.
  } finally {
    signal?.removeEventListener("abort", forward);
    give.abort();
  }
  if (signal?.aborted) return refused("stopped");
  if (!outcome) return refused("not-answering");
  const answer = outcome.answer;
  if (!answer || typeof answer !== "object") return refused("bad-answer");
  if (!answer.ok) {
    const reason = isRefusal(answer.reason) ? answer.reason : "bad-answer";
    // A desk that says "needs a purchase" may say what it costs; nothing else carries a price.
    return reason === "needs-purchase" && typeof answer.price === "bigint"
      ? {
          ok: false,
          reason,
          message: refusalMessage(reason),
          price: answer.price,
        }
      : refused(reason);
  }
  if (!(answer.key instanceof Uint8Array)) return refused("bad-answer");
  const videoKey = await unwrapVideoKey(access, answer.key);
  return videoKey ? { ok: true, videoKey } : refused("bad-answer");
}
