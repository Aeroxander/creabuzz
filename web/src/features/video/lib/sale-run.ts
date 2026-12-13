/**
 * One video put up for sale, from the moment it is made to the moment it is posted: the pieces the page hands over (the
 * builder, the chain reads, the wallet press and the browser's note of what is pending) joined into the steps of
 * `item-publish.ts`. The page holds one of these for the video in its draft.
 *
 * - `prepare` reads the number the contract will give and makes the video for it (while the person is still writing the post;
 *   nothing is asked of the wallet);
 * - `sell` is the press of the Post button: it settles with the chain first, saves the lock, checks that the video opens,
 *   writes the pending note and asks the wallet once (`sellItem`). It can be pressed again after any stop;
 * - `posted` forgets the pending note once the post is out; `dispose` wipes the video's key from memory.
 *
 * Alias-free (every outside thing is passed in): `sale-run.test.mjs` drives it under `node --test`.
 */

import {
  type Built,
  type PendingSale,
  type PressAnswer,
  pendingOf,
  type pendingSales,
  type SaleIO,
  type SaleOutcome,
  SaleStop,
  type SaleTerms,
  sellItem,
} from "./item-publish.ts";
import type { SaleBuildOptions } from "./sale-build.ts";
import type { SaleStepName } from "./sale-copy.ts";

/** What the page gives a run. */
export interface SaleRunDeps {
  terms: SaleTerms;
  /** The builder's part of the steps (`SaleBuilder`). */
  builder: {
    build(
      number: number,
      previous: Built | null,
      options?: SaleBuildOptions,
    ): Promise<Built>;
    uploadLock(built: Built): Promise<void>;
    prove(built: Built): Promise<boolean>;
    dispose(): void;
  };
  /** The chain, as `itemCount` and `lockOf` say it now. */
  chain: Pick<SaleIO, "readCount" | "readLock">;
  /** One press of the wallet for a made video. */
  press: (built: Built) => Promise<PressAnswer>;
  /** The browser's pending notes. */
  pending: ReturnType<typeof pendingSales>;
  sleep: (ms: number) => Promise<void>;
}

/** What is told to the page while `sell` runs. */
export interface SaleTold {
  say(step: SaleStepName): void;
  /** Another post took the number first and the video was made again. */
  moved(): void;
}

export class SaleRun {
  private readonly deps: SaleRunDeps;
  private current: Built | null = null;

  constructor(deps: SaleRunDeps) {
    this.deps = deps;
  }

  /** The video as made now (the number it will ask for), or null before `prepare`. */
  get built(): Built | null {
    return this.current;
  }

  /**
   * Makes the video for the number the contract will give it, or for the next one when an earlier try's number is gone (the
   * video is made once; a retry after an upload that failed goes on from where it stopped). Throws what the builder throws, and
   * `SaleStop("unreadable")` when the network cannot be read.
   */
  async prepare(options?: SaleBuildOptions): Promise<Built> {
    // A chain that cannot be read says nothing about the number: it is a stop of its own, not an upload that failed.
    const count = await this.deps.chain.readCount().catch(() => {
      throw new SaleStop("unreadable");
    });
    this.current = await this.deps.builder.build(count, this.current, options);
    return this.current;
  }

  /**
   * Puts the video up for sale (or finds it is already, and spends no confirm): the whole of `sellItem`, with this run's parts.
   * Never throws. `built` of the answer is the video to post (it can differ from `prepare`'s when the number moved).
   */
  async sell(
    told: SaleTold,
    options?: { waitMs?: number; gapMs?: number },
  ): Promise<SaleOutcome> {
    const { deps } = this;
    const io: SaleIO = {
      readCount: () => deps.chain.readCount(),
      readLock: (number) => deps.chain.readLock(number),
      build: (number, previous) => deps.builder.build(number, previous),
      uploadLock: (built) => deps.builder.uploadLock(built),
      prove: (built) => deps.builder.prove(built),
      press: (built) => deps.press(built),
      keep: (built) => {
        // The note is what finishes the post after a reload: without it the wallet is not asked.
        if (!deps.pending.write(pendingOf(deps.terms, built)))
          throw new SaleStop("record");
      },
      sleep: deps.sleep,
      say: (step) => told.say(step),
      moved: () => told.moved(),
    };
    const outcome = await sellItem(this.current, io, options);
    if (outcome.built) this.current = outcome.built;
    return outcome;
  }

  /** The pending note of this run's video, as the browser holds it now (null once forgotten, or never written). */
  pendingNote(): PendingSale | null {
    const { current } = this;
    return current
      ? this.deps.pending.read(this.deps.terms.plan, current.number)
      : null;
  }

  /**
   * The post is out: the note of **this** video (its project, number, lock and list) is dropped. A note of another sale of the
   * same project, one that landed but was never posted, stays: it is still the way to post that video.
   */
  posted(): void {
    const { current } = this;
    if (!current) return;
    this.deps.pending.clearIf(pendingOf(this.deps.terms, current));
  }

  /** Wipes the video's key from memory. */
  dispose(): void {
    this.deps.builder.dispose();
  }
}
