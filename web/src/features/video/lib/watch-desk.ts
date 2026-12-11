/**
 * The key desk of a person who watches other people's private videos: it finds the box the creator named for the
 * video's plan and period, reads it (checked against the hash the creator's record names), and opens the person's own
 * record in it with their reading key. What it gives is only a key: the player still checks that it opens the video
 * (`openVideoKey` in core), so a box that holds a wrong key is refused there, before any picture is shown.
 *
 * What each answer means:
 * - no reading key on this device (the account is signed by an extension, or a passkey that is not signed in): "not
 *   held". Nothing here can fix it, and the page shows the calm private-video note.
 * - the creator has named no box for this period: "not paid up", which the page shows as the calm private-video note
 *   (the creator has not let anyone watch yet, or not this period).
 * - a box, but no record for this person: "not paid up" too.
 * - the server did not answer, or sent a box that is not the one the record names: "not answering".
 * - a record that does not open: "bad answer".
 *
 * A key the box gave is kept on this device (locked) so the video stays watchable here whatever a later box says, but
 * only once the player has shown that it opens a video (`confirm`): a key that does not open anything is never kept, so
 * a creator who fixes a wrong box is believed the next time. If it cannot be kept, this watching still works and the box
 * is asked again next time, which tries to keep it again.
 *
 * Alias-free: `watch-desk.test.mjs` drives it under `node --test`.
 */

import { boxDesk } from "@creaton/core/storage/key-box.ts";
import type {
  KeyAnswer,
  KeyDesk,
  KeyRequest,
} from "@creaton/core/storage/key-desk.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";

import { isAccountPlan } from "./box-record.ts";

export interface WatchDeskInput {
  /** The reader's reading secret, or null when this device cannot make one. */
  readingSecret: () => Promise<Uint8Array | null>;
  /** The box a plan's period is named to have, or null when none is; throws when the server cannot be reached. */
  findBox: (
    plan: string,
    period: number,
    signal: AbortSignal | undefined,
  ) => Promise<Part | null>;
  /** The box's bytes, checked against `part`; throws when no server gave exactly that file. */
  readBox: (part: Part, signal: AbortSignal | undefined) => Promise<Uint8Array>;
  /** Keeps a key for next time. May throw. */
  remember: (plan: string, period: number, key: Uint8Array) => Promise<void>;
}

/** A desk that reads boxes, and the means to keep a key once it has opened a video. */
export interface WatchDesk extends KeyDesk {
  /**
   * Keeps the key this desk last gave for `plan` and `period`, now that it has opened a video. Resolves true when it
   * is kept (or was already), false when there was nothing to keep or it could not be kept.
   */
  confirm(plan: string, period: number): Promise<boolean>;
}

/** The most keys given and not yet confirmed: one video asks for one, so this is never reached by a page. */
const MAX_GIVEN = 16;

export function watchDesk(input: WatchDeskInput): WatchDesk {
  const given = new Map<string, Uint8Array>();
  return {
    async confirm(plan, period) {
      const name = `${period}:${plan}`;
      const key = given.get(name);
      if (!key) return false;
      try {
        await input.remember(plan, period, key);
      } catch {
        return false;
      }
      given.delete(name);
      return true;
    },
    async keyFor(request: KeyRequest): Promise<KeyAnswer> {
      const { plan, period, signal } = request;
      if (signal?.aborted) return { ok: false, reason: "stopped" };
      // A plan this page keeps no box record for is not one it can answer.
      if (!isAccountPlan(plan)) return { ok: false, reason: "not-held" };
      const secret = await input.readingSecret();
      if (signal?.aborted) return { ok: false, reason: "stopped" };
      if (!secret) return { ok: false, reason: "not-held" };

      let part: Part | null;
      try {
        part = await input.findBox(plan, period, signal);
      } catch {
        return {
          ok: false,
          reason: signal?.aborted ? "stopped" : "not-answering",
        };
      }
      if (signal?.aborted) return { ok: false, reason: "stopped" };
      if (part === null) return { ok: false, reason: "not-paid-up" };

      const found = await boxDesk({
        readingSecret: secret,
        fetchBox: () => input.readBox(part, signal),
      }).keyFor(request);
      if (found.ok) {
        if (given.size >= MAX_GIVEN) given.clear();
        given.set(`${period}:${plan}`, found.key.slice());
      }
      return found;
    },
  };
}
