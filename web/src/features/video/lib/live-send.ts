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
import type { LivePiece } from "./live-encode";

/** Pieces waiting to be sent, besides the one being sent. A live whose uplink falls behind by more ends. */
export const MAX_BACKLOG = 4;
/** One request may take this long. */
const REQUEST_MS = 8_000;
/** A request is tried this many times in all, a short pause between. */
const ATTEMPTS = 3;
const PAUSE_MS = 250;

/** What went wrong, in the page's own words (`live-copy.ts` turns each into a sentence). */
export type SendFailure = "behind" | "refused" | "unreachable";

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
    await this.putEverywhere(part.hash, init);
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
        this.fail(error instanceof Refused ? "refused" : "unreachable");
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
          this.fail(error instanceof Refused ? "refused" : "unreachable");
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
    const { helpers, session } = this.input;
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
    };
    const text = signHead(
      this.input.secret,
      content,
      Math.floor(Date.now() / 1000),
    );
    await this.request(
      `${this.input.helpers[0]}/live/${this.input.session}/head`,
      {
        method: "POST",
        body: text,
        headers: { "content-type": "application/json" },
      },
    );
    // Only now is the head sent: the next one names it. A head that failed is sent again as it was.
    this.seq = content.seq;
    this.previous = (JSON.parse(text) as { id: string }).id;
    this.sentHeads += 1;
  }

  /** One request: a deadline, a few tries, and an answer that says yes. */
  private async request(url: string, init: RequestInit): Promise<void> {
    let last: unknown = null;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (this.cancel.signal.aborted) throw new Error("called off");
      try {
        const response = await this.send(url, {
          ...init,
          signal: AbortSignal.any([
            this.cancel.signal,
            AbortSignal.timeout(REQUEST_MS),
          ]),
        });
        await response.body?.cancel().catch(() => {});
        if (response.ok) return;
        // A refusal (too big, wrong hash, full) is not helped by trying again.
        if (response.status >= 400 && response.status < 500)
          throw new Refused();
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
  constructor() {
    super("the helper refused");
    this.name = "Refused";
  }
}
