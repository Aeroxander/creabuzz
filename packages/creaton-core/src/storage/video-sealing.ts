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

import { isItemNumber, isPeriodNumber } from "./access-ids.ts";
import {
  type Access,
  ACCESS_SCOPE,
  isPlanName,
  ITEM_SCOPE,
  type ItemAccess,
  MAX_SLOTS,
  unwrapVideoKey,
  wrapVideoKey,
} from "./video-access.ts";
import { hashOf } from "./video-list.ts";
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

/**
 * The first scrambled segment of a track as it was before it was scrambled: its number and the sha256 of its plain bytes. Kept
 * so that, once the key lock and the sealed key are made, the creator can open the stored segment by the whole chain a buyer
 * would use and compare (`proveOpens`, the creator's own check before anything is put up for sale). The hash alone says nothing
 * about the video.
 */
export interface SealProbe {
  slot: number;
  /** The segment's number (counted from 1): the first one past the free opening. */
  number: number;
  /** The sha256 of the segment before it was scrambled, 64 hex characters. */
  plainHash: string;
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
  private readonly probes = new Map<number, SealProbe>();
  private finished = false;
  /** A live locks its key at the start (`lockKey`) and goes on sealing: no track may be added after that. */
  private locked = false;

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

  /** What the first scrambled segment of the track in `slot` was before it was scrambled, or null when none was sealed yet. */
  probeOf(slot: number): SealProbe | null {
    return this.probes.get(slot) ?? null;
  }

  /** A sealer for the next pack. At most `MAX_SLOTS`. */
  track(): TrackSealer {
    if (this.finished) throw new Error("this video's sealing is finished");
    if (this.locked) throw new Error("this video's tracks are already named");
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
        // Numbers only go up, so the first scrambled one of the track is the first to get here.
        if (!this.probes.has(slot))
          this.probes.set(slot, { slot, number, plainHash: hashOf(segment) });
        return this.cipher.seal(slot, number, segment);
      },
    };
  }

  /**
   * The access block for the list, once every pack is written. `packHashes` gives each sealer's pack: its hash, in
   * the order the sealers were made. A track that ended up with no pack in the list (a size left out for being too
   * big to upload, a sound that turned out silent) is `null`: its slot is simply not named. The video key is locked
   * under `periodKey` for `plan` and `period`, or, when `item` is named instead of `period`, under that item's key
   * (`periodKey` is then the item's key) and the block's scope is "item". A period with the top bit set is refused: a
   * block made for it would name an item (access-ids.ts).
   */
  async finish(
    options: {
      plan: string;
      periodKey: Uint8Array;
      packHashes: readonly (string | null)[];
    } & (
      | { period: number; item?: undefined }
      | { item: number; period?: undefined }
    ),
  ): Promise<Access> {
    if (this.finished || this.videoKey === null || this.locked) {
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
    const numberOk =
      options.item === undefined
        ? isPeriodNumber(options.period)
        : isItemNumber(options.item);
    if (!isPlanName(options.plan) || !numberOk) {
      throw new Error("this plan, period or item cannot be put in a list");
    }
    const videoKey = this.videoKey;
    // Spent from here on, whatever happens next: the key is not kept for another try.
    this.finished = true;
    this.videoKey = null;
    try {
      const where =
        options.item === undefined
          ? { period: options.period }
          : { item: options.item };
      const wrappedKey = await wrapVideoKey(
        new Locker(options.periodKey, this.random),
        videoKey,
        { plan: options.plan, videoId: this.videoId, ...where },
      );
      const slots: Record<string, number> = {};
      options.packHashes.forEach((hash, i) => {
        if (hash !== null) slots[hash] = this.slots[i];
      });
      const common = {
        plan: options.plan,
        videoId: this.videoId,
        wrappedKey,
        clearSegments: this.clearSegments,
        slots,
      };
      return options.item === undefined
        ? { scope: ACCESS_SCOPE, period: options.period, ...common }
        : { scope: ITEM_SCOPE, item: options.item, ...common };
    } finally {
      videoKey.fill(0);
    }
  }

  /**
   * For a live, which has to say how it is locked BEFORE its first piece: locks the key under `periodKey` for `plan` and
   * `period` and gives what the live's access block names (the key's id, the lock, and the slot of each track in the
   * order the sealers were made), while the sealing goes on. Once, after every track is made and before any piece is
   * sealed; the tracks are then fixed. `retire` ends the sealing when the live moves on to another key.
   */
  async lockKey(options: {
    plan: string;
    period: number;
    periodKey: Uint8Array;
  }): Promise<{ videoId: string; wrappedKey: string; slots: number[] }> {
    if (this.finished || this.videoKey === null || this.locked) {
      throw new Error("this video's key is already locked");
    }
    if (this.slots.length === 0) throw new Error("a video needs a track");
    if (!isPlanName(options.plan) || !isPeriodNumber(options.period)) {
      throw new Error("this plan or period cannot be put in a list");
    }
    const wrappedKey = await wrapVideoKey(
      new Locker(options.periodKey, this.random),
      this.videoKey,
      { plan: options.plan, period: options.period, videoId: this.videoId },
    );
    this.locked = true;
    return { videoId: this.videoId, wrappedKey, slots: [...this.slots] };
  }

  /** Ends the sealing and wipes the key: nothing more is sealed. Safe to call twice. */
  retire(): void {
    this.finished = true;
    this.videoKey?.fill(0);
    this.videoKey = null;
  }
}

/**
 * The access block of an item video made again for another item number, without touching the video: its key is opened under
 * `oldItemKey` (the key it was locked under for the number it was made for), and locked again for `newNumber`, under
 * `newItemKey` (the same key unless a caller says otherwise: the item key moves with the post when another post took the number
 * first). The video key lives only in memory for this call and is wiped on every way out. The packs, the slots and the video's id
 * are the old block's own, so nothing is uploaded again but the list. Throws for a block that is not an item's, a number that is
 * no item, and an old key that does not open the old block (the old block is then not changed and nothing is made).
 */
export async function rewrapForItem(options: {
  access: Access;
  oldItemKey: Uint8Array;
  newNumber: number;
  newItemKey?: Uint8Array;
  random?: RandomBytes;
}): Promise<Access> {
  const { access } = options;
  if (access.scope !== ITEM_SCOPE)
    throw new Error("only an item's key lock can be made for another item");
  if (!isItemNumber(options.newNumber))
    throw new Error("this item cannot be put in a list");
  const videoKey = await unwrapVideoKey(access, options.oldItemKey);
  if (videoKey === null)
    throw new Error("the key lock does not open under this item key");
  try {
    const wrappedKey = await wrapVideoKey(
      new Locker(options.newItemKey ?? options.oldItemKey, options.random),
      videoKey,
      {
        plan: access.plan,
        videoId: access.videoId,
        item: options.newNumber,
      },
    );
    return { ...access, item: options.newNumber, wrappedKey };
  } finally {
    videoKey.fill(0);
  }
}

/**
 * The access block an older private video (locked under a creator's period key) gets when it is put up for sale as an item,
 * without touching the video: its key is opened under `periodKey` and locked again under `itemKey` for item `item` of `plan`
 * (the project's key, which is not the creator's own key the old block names). The packs, the slots, the free opening and the
 * video's id are the old block's own, so no file of the video is made again and nothing is scrambled twice: only a new list
 * (`listWithAccess`) names the new lock. The video key lives only in memory for this call and is wiped on every way out.
 * Throws for a block that is not a period's, a plan or item that cannot be put in a list, and a period key that does not open
 * the old block (nothing is then made).
 */
export async function itemAccessFromPeriod(options: {
  access: Access;
  periodKey: Uint8Array;
  plan: string;
  item: number;
  itemKey: Uint8Array;
  random?: RandomBytes;
}): Promise<ItemAccess> {
  const { access } = options;
  if (access.scope !== ACCESS_SCOPE)
    throw new Error("only a period's key lock can be moved to an item");
  if (!isPlanName(options.plan) || !isItemNumber(options.item))
    throw new Error("this plan or item cannot be put in a list");
  const videoKey = await unwrapVideoKey(access, options.periodKey);
  if (videoKey === null)
    throw new Error("the key lock does not open under this period key");
  try {
    const wrappedKey = await wrapVideoKey(
      new Locker(options.itemKey, options.random),
      videoKey,
      { plan: options.plan, videoId: access.videoId, item: options.item },
    );
    return {
      scope: ITEM_SCOPE,
      item: options.item,
      plan: options.plan,
      videoId: access.videoId,
      wrappedKey,
      clearSegments: access.clearSegments,
      slots: { ...access.slots },
    };
  } finally {
    videoKey.fill(0);
  }
}
