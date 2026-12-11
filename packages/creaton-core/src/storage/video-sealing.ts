// The uploader's side of a private video: one video key, one slot per track, and the access block at the end.
//
// How an upload uses it:
// 1. `new Sealing()` makes the video's key (32 random bytes, never sent to anyone) and the video's id. A NEW one is
//    made for every encode; there is no way to give it a key. Two different videos under one key and one counter
//    block would let anyone XOR the two stored files and read the XOR of the videos.
// 2. `sealing.track()` once per pack (every size and the sound) gives a `TrackSealer` with its own slot. Pass it to the
//    `PackWriter` of that pack (video-build.ts): it seals each segment as the writer closes it, so the hash of the
//    stored bytes, the pack's hash and its index are all over the scrambled bytes and nothing downstream changes.
// 3. When every pack is written, `sealing.finish(...)` locks the video key under the period key (the one current when
//    the list is built, not when the encode began) and gives the access block for `buildList`. After that the sealing
//    is spent: it seals nothing more and its copy of the key is wiped.
//
// A (slot, number) pair is sealed at most once, and numbers only go up: the guard behind the counter-mode rule.

import {
  type Access,
  ACCESS_SCOPE,
  isPeriod,
  isPlanName,
  MAX_SLOTS,
  wrapVideoKey,
} from "./video-access.ts";
import { SegmentCipher } from "./video-seal.ts";
import {
  hexOf,
  KEY_BYTES,
  Locker,
  platformRandom,
  type RandomBytes,
} from "./seal-lock.ts";

/** Seals the segments of one pack. */
export interface TrackSealer {
  /** The slot this pack's counter blocks carry. */
  readonly slot: number;
  /**
   * The segment as it is to be stored. `number` counts from 1 and must be higher than the last this sealer was given.
   * The first `clearSegments` numbers come back as they are (the free preview). Resolves to a new array.
   */
  seal(segment: Uint8Array, number: number): Promise<Uint8Array>;
}

export class Sealing {
  /** The video's id, as hex: 32 characters. */
  readonly videoId: string;

  private videoKey: Uint8Array | null;
  private readonly cipher: SegmentCipher;
  private readonly random: RandomBytes;
  /** How many opening segments of every track are left readable. */
  readonly clearSegments: number;
  private readonly slots: number[] = [];
  private finished = false;

  /**
   * `clearSegments` is how many opening segments of every track are left readable for a free preview (0 for none).
   * `random` is for tests; the default is the platform's.
   */
  constructor(options: { clearSegments?: number; random?: RandomBytes } = {}) {
    this.random = options.random ?? platformRandom;
    this.clearSegments = options.clearSegments ?? 0;
    if (!Number.isSafeInteger(this.clearSegments) || this.clearSegments < 0) {
      throw new Error("the free preview is a whole number of segments");
    }
    this.videoKey = this.random(KEY_BYTES).slice();
    if (this.videoKey.length !== KEY_BYTES) {
      throw new Error("the random source gave the wrong number of bytes");
    }
    this.cipher = new SegmentCipher(this.videoKey);
    this.videoId = hexOf(this.random(16));
  }

  /** A sealer for the next pack. At most `MAX_SLOTS`. */
  track(): TrackSealer {
    if (this.finished) throw new Error("this video's sealing is finished");
    if (this.slots.length >= MAX_SLOTS) {
      throw new Error(`a video has at most ${MAX_SLOTS} tracks`);
    }
    const slot = this.slots.length;
    this.slots.push(slot);
    let last = 0;
    return {
      slot,
      seal: async (segment, number) => {
        if (this.finished) throw new Error("this video's sealing is finished");
        if (!Number.isSafeInteger(number) || number <= last) {
          throw new Error(
            "a segment of a track is sealed once, in order: it would reuse its counter",
          );
        }
        last = number;
        if (number <= this.clearSegments) return segment;
        return this.cipher.seal(slot, number, segment);
      },
    };
  }

  /**
   * The access block for the list, once every pack is written. `packHashes` gives each sealer's pack: its hash, in
   * the order the sealers were made. A track that ended up with no pack in the list (a size left out for being too
   * big to upload, a sound that turned out silent) is `null`: its slot is simply not named. The video key is locked
   * under `periodKey` for `plan` and `period`.
   */
  async finish(options: {
    plan: string;
    period: number;
    periodKey: Uint8Array;
    packHashes: readonly (string | null)[];
  }): Promise<Access> {
    if (this.finished || this.videoKey === null) {
      throw new Error("this video's sealing is finished");
    }
    const named = options.packHashes.filter(
      (hash): hash is string => hash !== null,
    );
    if (
      options.packHashes.length !== this.slots.length ||
      new Set(named).size !== named.length
    ) {
      throw new Error("every track needs its own pack named");
    }
    if (!isPlanName(options.plan) || !isPeriod(options.period)) {
      throw new Error("this plan or period cannot be put in a list");
    }
    const videoKey = this.videoKey;
    // Spent from here on, whatever happens next: the key is not kept for another try.
    this.finished = true;
    this.videoKey = null;
    try {
      const wrappedKey = await wrapVideoKey(
        new Locker(options.periodKey, this.random),
        videoKey,
        { plan: options.plan, period: options.period, videoId: this.videoId },
      );
      const slots: Record<string, number> = {};
      options.packHashes.forEach((hash, i) => {
        if (hash !== null) slots[hash] = this.slots[i];
      });
      return {
        scope: ACCESS_SCOPE,
        plan: options.plan,
        period: options.period,
        videoId: this.videoId,
        wrappedKey,
        clearSegments: this.clearSegments,
        slots,
      };
    } finally {
      videoKey.fill(0);
    }
  }
}
