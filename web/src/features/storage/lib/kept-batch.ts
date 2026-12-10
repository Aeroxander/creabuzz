/**
 * The lines under a feed page's posts, read together. Each post asks for its video's line when it is near the screen; the
 * asks that come within a moment of each other (the posts of one page) are answered by one batch: the lists are read from
 * their servers a few at a time, and then the chain is read once for all of them (`readKeptLines`) instead of once per
 * post. A batch holds at most `KEPT_BATCH_VIDEOS` videos and batches go one after the other, so the node is never asked
 * for more than that at once, and nothing is kept between batches: the answer lives in the page's own query cache.
 *
 * A post that went off the page before its batch started is dropped from it; one that went off while it was read is
 * answered nowhere, and the batch stops when every post in it has gone. A list that cannot be read, or a chain read that
 * failed, fails only the posts it belongs to, each with its own error (never a "kept" from a half read).
 *
 * Alias-free on purpose: `kept-batch.test.mjs` drives it under `node --test`.
 */

import type { KeepStatus } from "@creaton/core/storage/keep-plan.ts";
import type { Part, VideoList } from "@creaton/core/storage/video-list.ts";

import type { KeptResult, KeptVideo } from "./keep-reads.ts";

/** The most videos in one batch. */
const KEPT_BATCH_VIDEOS = 12;
/** The most lists read from servers at once within a batch. */
const KEPT_LISTS_AT_ONCE = 4;
/** How long asks are gathered into one batch (ms). */
const KEPT_BATCH_WAIT_MS = 60;

/** One post's ask: where its video's list is, and how to read it (checked against the post's hash). */
export interface KeptAsk {
  listPart: Part;
  readList: (signal: AbortSignal) => Promise<VideoList>;
}

/** What a batch needs from outside: the chain read for many videos, handed in so a test can stand in for it. */
export interface KeptBatchDeps {
  readLines: (videos: readonly KeptVideo[]) => Promise<KeptResult[]>;
  /** Called when a batch starts, with the asks in it. */
  schedule?: (run: () => void, wait: number) => void;
  wait?: number;
  maxVideos?: number;
  listsAtOnce?: number;
}

interface Pending {
  ask: KeptAsk;
  signal: AbortSignal;
  resolve: (status: KeepStatus | null) => void;
  reject: (error: unknown) => void;
  done: boolean;
}

const NOT_ANSWERED = "The look at this video did not finish.";

/** An abort as a promise rejection. */
function aborted(): Error {
  const error = new Error("The read was stopped.");
  error.name = "AbortError";
  return error;
}

/** Gathers asks over a short wait and answers them in batches. */
export class KeptBatcher {
  private queue: Pending[] = [];
  private armed = false;
  private running: Promise<void> = Promise.resolve();
  private readonly deps: Required<KeptBatchDeps>;

  constructor(deps: KeptBatchDeps) {
    this.deps = {
      schedule: (run, wait) => void setTimeout(run, wait),
      wait: KEPT_BATCH_WAIT_MS,
      maxVideos: KEPT_BATCH_VIDEOS,
      listsAtOnce: KEPT_LISTS_AT_ONCE,
      ...deps,
    };
  }

  /** Posts waiting for a batch to start. */
  get waiting(): number {
    return this.queue.length;
  }

  /** The status for `ask`, or a rejection: the error of its list or of the chain read, or an abort. */
  request(ask: KeptAsk, signal: AbortSignal): Promise<KeepStatus | null> {
    if (signal.aborted) return Promise.reject(aborted());
    return new Promise((resolve, reject) => {
      const pending: Pending = { ask, signal, resolve, reject, done: false };
      signal.addEventListener(
        "abort",
        () => {
          if (pending.done) return;
          pending.done = true;
          this.queue = this.queue.filter((p) => p !== pending);
          reject(aborted());
        },
        { once: true },
      );
      this.queue.push(pending);
      this.arm();
    });
  }

  private arm() {
    if (this.armed) return;
    this.armed = true;
    this.deps.schedule(() => {
      this.armed = false;
      this.running = this.running.then(() => this.drain());
    }, this.deps.wait);
  }

  /** Batches until the queue is empty; asks that come in meanwhile wait their turn in the same loop. */
  private async drain() {
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, this.deps.maxVideos);
      await this.answer(batch.filter((p) => !p.done));
    }
  }

  private async answer(batch: Pending[]) {
    if (batch.length === 0) return;
    // The batch stops once every post in it has gone.
    const stop = new AbortController();
    const check = () => {
      if (batch.every((p) => p.done)) stop.abort();
    };
    for (const p of batch) p.signal.addEventListener("abort", check);
    try {
      const lists = await this.readLists(batch, stop.signal);
      const readable: { at: number; video: KeptVideo }[] = [];
      lists.forEach((list, at) => {
        const pending = batch[at] as Pending;
        if (pending.done) return;
        if (list instanceof Error) settle(pending, { ok: false, error: list });
        else
          readable.push({
            at,
            video: { listPart: pending.ask.listPart, list },
          });
      });
      if (readable.length === 0) return;
      const results = await this.deps
        .readLines(readable.map((r) => r.video))
        .catch((error: unknown) =>
          readable.map((): KeptResult => ({ ok: false, error })),
        );
      readable.forEach(({ at }, i) => {
        settle(
          batch[at] as Pending,
          results[i] ?? { ok: false, error: new Error(NOT_ANSWERED) },
        );
      });
    } catch (error) {
      // Whatever went wrong inside a batch fails the posts of that batch only; the batches after it still run.
      for (const p of batch) settle(p, { ok: false, error });
    } finally {
      for (const p of batch) p.signal.removeEventListener("abort", check);
      // Anything left unanswered must not hang its post.
      for (const p of batch)
        settle(p, { ok: false, error: new Error(NOT_ANSWERED) });
    }
  }

  /** The lists of `batch`, `listsAtOnce` at a time; a list that failed is its error. */
  private async readLists(
    batch: readonly Pending[],
    signal: AbortSignal,
  ): Promise<(VideoList | Error)[]> {
    const out: (VideoList | Error)[] = new Array(batch.length);
    let next = 0;
    const worker = async () => {
      while (next < batch.length && !signal.aborted) {
        const at = next;
        next += 1;
        const pending = batch[at] as Pending;
        if (pending.done) {
          out[at] = aborted();
          continue;
        }
        try {
          out[at] = await pending.ask.readList(signal);
        } catch (error) {
          out[at] = error instanceof Error ? error : new Error(String(error));
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(this.deps.listsAtOnce, batch.length) },
        worker,
      ),
    );
    for (let at = 0; at < batch.length; at += 1) out[at] ??= aborted();
    return out;
  }
}

/** Answer a post once. */
function settle(pending: Pending, result: KeptResult) {
  if (pending.done) return;
  pending.done = true;
  if (result.ok) pending.resolve(result.status);
  else pending.reject(result.error);
}
