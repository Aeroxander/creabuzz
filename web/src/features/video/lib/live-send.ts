/**
 * Sends a live out: each closed piece to the helper by its hash, then a signed head that names the newest pieces.
 *
 * It is the creator page's half of the first slice, talking to the stand-in server (`scripts/live-standin.mjs`) with
 * plain requests: `PUT /live/<name>/piece/<hash>` for the opening part and every piece, `POST /live/<name>/head` for the
 * head. A piece goes to every helper listed (the first slice's way to give a viewer a second server to fall back on; the
 * real design has servers pull, never the creator push). Heads go to the first helper, which carries them to viewers.
 *
 * One head per closed piece, signed with a key made for this live and kept only in this page's memory. A head's number
 * goes up by one each time and names the head before it, so a viewer can tell a head went missing.
 *
 * Bounded, with a terminal state in place of a queue that grows: at most `MAX_BACKLOG` pieces wait to be sent, each
 * request has a deadline and is repeated a few times, and when the sender cannot keep up or a request keeps failing
 * it stops, says why once (`onFail`), and sends nothing more. A piece is never dropped silently.
 */

import { hashOf } from "@creaton/core/storage/video-list.ts";
import {
  type LiveHeadContent,
  type LivePieceEntry,
  type LiveTrack,
  MAX_WINDOW,
  MIN_PIECE_MS,
  signHead,
} from "@creaton/core/storage/live-head.ts";
import { signRequest } from "@creaton/core/storage/live-auth.ts";
import {
  epochsForWindow,
  type LiveEpoch,
} from "@creaton/core/storage/live-access.ts";
import type { LivePiece } from "./live-encode";

/** Pieces waiting to be sent, besides the one being sent. A live whose uplink falls behind by more ends. */
export const MAX_BACKLOG = 4;
/** One request may take this long. */
const REQUEST_MS = 8_000;
/** A request is tried this many times in all, a short pause between. */
const ATTEMPTS = 3;
const PAUSE_MS = 250;

/** What went wrong, in the page's own words (`live-copy.ts` turns each into a sentence). */
export type SendFailure = "behind" | "refused" | "unreachable" | "ended";

/** What one piece's trip looked like, for the numbers the first slice measures. */
export interface SendTiming {
  number: number;
  bytes: number;
  /** The page's clock when the piece closed, when its upload ended and when its head was accepted. */
  closedAtMs: number;
  uploadedAtMs: number;
  headAtMs: number;
}

export interface LiveSendInput {
  /** The helper servers' addresses (`http://host:port`), the first carrying heads. */
  helpers: readonly string[];
  session: string;
  /** The key made for this live; its public half is in the link viewers are given. */
  secret: Uint8Array;
  /** The track as the encoder reported it, without its opening part (known at `begin`). */
  track: Omit<LiveTrack, "init">;
  pieceMs: number;
  /**
   * When set, the pieces and heads go to the relay's live route at this address (`http://host:port`, no slash at the
   * end) instead of the helpers: one server, every request signed by the live's own key. `helpers` is then ignored.
   */
  relay?: { base: string };
  /**
   * A backers-only live: the keys its pieces are sealed under so far (a piece is sealed before it is pushed here, so a
   * key is listed before the piece it governs). Every head carries the ones that govern its window. Left out for an
   * open live, whose heads carry nothing of the sort.
   */
  epochs?: () => readonly LiveEpoch[];
  onFail: (reason: SendFailure) => void;
  onChange: () => void;
  fetch?: typeof fetch;
  /** The wait between tries; tests pass their own. */
  pause?: (ms: number) => Promise<void>;
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class LiveSender {
  private readonly input: LiveSendInput;
  private readonly send: typeof fetch;
  private readonly pause: (ms: number) => Promise<void>;
  private readonly cancel = new AbortController();
  private queue: LivePiece[] = [];
  private window: LivePieceEntry[] = [];
  private running = false;
  private idle: Promise<void> = Promise.resolve();
  private seq = 0;
  private previous: string | null = null;
  private opening: LiveTrack["init"] | null = null;
  private failure: SendFailure | null = null;
  private ending = false;
  /** Pieces taken into the queue (those too short to name are not). */
  private taken = 0;
  private sentPieces = 0;
  private sentHeads = 0;
  private readonly timings: SendTiming[] = [];

  constructor(input: LiveSendInput) {
    this.input = input;
    this.send = input.fetch ?? ((url, init) => fetch(url, init));
    this.pause = input.pause ?? pause;
  }

  get failed(): SendFailure | null {
    return this.failure;
  }

  get counts() {
    return {
      pieces: this.sentPieces,
      heads: this.sentHeads,
      waiting: this.queue.length,
    };
  }

  /** The most recent trips, newest last. */
  get recent(): readonly SendTiming[] {
    return this.timings;
  }

  /** Sends the opening part everywhere. Resolves when every helper holds it; throws after the last try. */
  async begin(init: Uint8Array): Promise<void> {
    const part = { hash: hashOf(init), bytes: init.length };
    try {
      await this.putEverywhere(part.hash, init);
    } catch (error) {
      // A live the server ended is said so in its own words, not as "a helper that could not be reached".
      if (
        !this.cancel.signal.aborted &&
        error instanceof Refused &&
        error.reason === "ended"
      ) {
        this.fail("ended");
      }
      throw error;
    }
    this.opening = part;
  }

  /** Queues a closed piece. Past the backlog the live ends with `behind`: nothing is queued without limit. */
  push(piece: LivePiece): void {
    if (this.failure || this.ending) return;
    // The last piece of a live can be a fragment too short to name; it is left out (under a fifth of a second).
    if (piece.ms < MIN_PIECE_MS) return;
    if (this.queue.length >= MAX_BACKLOG) {
      this.fail("behind");
      return;
    }
    this.taken += 1;
    this.queue.push(piece);
    this.kick();
  }

  /**
   * Sends what is queued, then the last head (marked ended). Says how it went: "sent" (the last head is out),
   * "nothing" (no piece was ever taken, so there was nothing to end) or "failed" (the live failed: `onFail` said why).
   * A live that took pieces and has no opening part to name them by is a failure, not an end.
   */
  async finish(): Promise<"sent" | "nothing" | "failed"> {
    this.ending = true;
    await this.idle;
    if (this.failure) return "failed";
    if (this.taken === 0) return "nothing";
    if (!this.opening || this.window.length === 0) {
      this.fail("unreachable");
      return "failed";
    }
    try {
      await this.postHead(true);
    } catch (error) {
      if (!this.cancel.signal.aborted) {
        this.fail(failureOf(error));
      }
      return "failed";
    }
    return "sent";
  }

  /** Stops everything now: requests in flight are called off, queued pieces are dropped. */
  abort(): void {
    this.cancel.abort();
    this.queue = [];
  }

  private kick(): void {
    if (this.running) return;
    this.running = true;
    this.idle = this.drain().finally(() => {
      this.running = false;
    });
  }

  private async drain(): Promise<void> {
    while (
      this.queue.length > 0 &&
      !this.failure &&
      !this.cancel.signal.aborted
    ) {
      const piece = this.queue[0];
      try {
        await this.putEverywhere(hashOf(piece.data), piece.data);
        const uploadedAtMs = Date.now();
        this.sentPieces += 1;
        this.window.push({
          n: piece.number,
          at: piece.at,
          ms: piece.ms,
          parts: [{ hash: hashOf(piece.data), bytes: piece.data.length }],
        });
        if (this.window.length > MAX_WINDOW) this.window.shift();
        await this.postHead(false);
        this.timings.push({
          number: piece.number,
          bytes: piece.data.length,
          closedAtMs: piece.closedAtMs,
          uploadedAtMs,
          headAtMs: Date.now(),
        });
        if (this.timings.length > 60) this.timings.shift();
      } catch (error) {
        if (!this.cancel.signal.aborted) {
          this.fail(failureOf(error));
        }
        return;
      }
      this.queue.shift();
      this.input.onChange();
    }
  }

  private fail(reason: SendFailure): void {
    if (this.failure) return;
    this.failure = reason;
    this.queue = [];
    this.input.onFail(reason);
  }

  private async putEverywhere(hash: string, data: Uint8Array): Promise<void> {
    const { helpers, session, relay } = this.input;
    if (relay) {
      await this.request(
        `${relay.base}/api/live-up/${session}/piece/${hash}`,
        { method: "PUT", body: data as Uint8Array<ArrayBuffer> },
        hash,
      );
      return;
    }
    await Promise.all(
      helpers.map((helper) =>
        this.request(`${helper}/live/${session}/piece/${hash}`, {
          method: "PUT",
          body: data as Uint8Array<ArrayBuffer>,
        }),
      ),
    );
  }

  private async postHead(ended: boolean): Promise<void> {
    if (!this.opening) throw new Error("the live has no opening part yet");
    const content: LiveHeadContent = {
      session: this.input.session,
      seq: this.seq + 1,
      previous: this.previous,
      pieceMs: this.input.pieceMs,
      ended,
      tracks: [{ ...this.input.track, init: this.opening }],
      pieces: this.window,
      ...this.access(),
    };
    const text = signHead(
      this.input.secret,
      content,
      Math.floor(Date.now() / 1000),
    );
    const { relay, session, helpers } = this.input;
    await this.request(
      relay
        ? `${relay.base}/api/live-up/${session}/head`
        : `${helpers[0]}/live/${session}/head`,
      {
        method: "POST",
        body: text,
        headers: { "content-type": "application/json" },
      },
      relay ? hashOf(new TextEncoder().encode(text)) : undefined,
    );
    // Only now is the head sent: the next one names it. A head that failed is sent again as it was.
    this.seq = content.seq;
    this.previous = (JSON.parse(text) as { id: string }).id;
    this.sentHeads += 1;
  }

  /** The access block of the head about to be signed: the keys of the window, none that start after its newest piece. */
  private access(): { access?: { epochs: LiveEpoch[] } } {
    const keys = this.input.epochs;
    if (!keys) return {};
    const window = this.window;
    const newest = window[window.length - 1];
    const known = keys().filter((epoch) => epoch.from <= newest.n);
    return { access: { epochs: epochsForWindow(known, window[0].n) } };
  }

  /**
   * One request: a deadline, a few tries, and an answer that says yes. With `payloadHash` (the relay route) every try
   * is signed afresh by the live's own key: the relay refuses an authorization it has seen before.
   */
  private async request(
    url: string,
    init: RequestInit,
    payloadHash?: string,
  ): Promise<void> {
    let last: unknown = null;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (this.cancel.signal.aborted) throw new Error("called off");
      try {
        const headers: Record<string, string> = {
          ...(init.headers as Record<string, string> | undefined),
        };
        if (payloadHash !== undefined) {
          headers.authorization = signRequest(
            this.input.secret,
            url,
            String(init.method),
            payloadHash,
            Math.floor(Date.now() / 1000),
            crypto.randomUUID(),
          );
        }
        const response = await this.send(url, {
          ...init,
          headers,
          signal: AbortSignal.any([
            this.cancel.signal,
            AbortSignal.timeout(REQUEST_MS),
          ]),
        });
        await response.body?.cancel().catch(() => {});
        if (response.ok) return;
        // The server's own route speaks for itself: 410 says the live was ended (a moderator, a limit, a lost
        // permission: nothing more is accepted) and 429 says it is busy (asked again after a pause). A stand-in helper
        // has neither word, so for it every 4xx is a plain refusal, at once.
        const onServer = this.input.relay !== undefined;
        if (onServer && response.status === 410) throw new Refused("ended");
        // A refusal (too big, wrong hash, full) is not helped by trying again.
        if (
          response.status >= 400 &&
          response.status < 500 &&
          !(onServer && response.status === 429)
        ) {
          throw new Refused("refused");
        }
        last = new Error(`the helper answered ${response.status}`);
      } catch (error) {
        if (error instanceof Refused) throw error;
        last = error;
      }
      await this.pause(PAUSE_MS * (attempt + 1));
    }
    throw last instanceof Error ? last : new Error("the helper did not answer");
  }
}

class Refused extends Error {
  readonly reason: "refused" | "ended";

  constructor(reason: "refused" | "ended" = "refused") {
    super("the helper refused");
    this.name = "Refused";
    this.reason = reason;
  }
}

function failureOf(error: unknown): SendFailure {
  return error instanceof Refused ? error.reason : "unreachable";
}

/** Whether a failure of `begin` was the other side saying no (not a network that did not answer). */
export function wasRefused(error: unknown): boolean {
  return error instanceof Refused;
}
