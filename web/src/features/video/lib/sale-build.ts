/**
 * Makes a private video for the item number the sales contract will give it (docs/next-version/LOCK-AND-KEEPER.md, A4 steps 2 to
 * 5), so the steps of `item-publish.ts` have a video to put up: the item's key is kept on this device BEFORE it seals anything,
 * the video's key is locked under it for that number, the key is sealed to the key servers for the same number, the list is
 * built and uploaded, and the lock file is made. When another post takes the number first, the same video is made again for the
 * next one: the key moves with it, the key lock is wrapped again (`rewrapForItem`), and only the list and the lock are new.
 *
 * The state of one video lives here, in memory: the item's key, the key lock of the newest number, and the servers' shares
 * the creator just made (kept only to check that the lock opens, never published, wiped by `dispose`). Every stage is done once
 * per number, so a retry after an upload that failed never finishes a sealing twice.
 *
 * Every outside thing is passed in (the key store, the encoded video, the upload of the lock file), so a test drives the same
 * code the page runs with the real crypto and no network: `sale-build.test.mjs` under `node --test`.
 */

import type { StoredVideoRef } from "@creaton/core/social/post-video.ts";
import {
  buildLockFile,
  checkLock,
  parseLockFile,
} from "@creaton/core/storage/lock-file.ts";
import {
  type KeyServerKey,
  sealItemKey,
  type SealedPeriodKey,
} from "@creaton/core/storage/seal-ibe.ts";
import {
  bytesFromHex,
  headerFromBase64,
  fromBase64,
  toBase64,
  toHex,
} from "@creaton/core/storage/seal-math.ts";
import {
  KEY_BYTES,
  platformRandom,
  type RandomBytes,
} from "@creaton/core/storage/seal-lock.ts";
import type { Access } from "@creaton/core/storage/video-access.ts";
import {
  rewrapForItem,
  type SealProbe,
} from "@creaton/core/storage/video-sealing.ts";

import { type Built, proveOpens, SaleStop } from "./item-publish.ts";
import { ItemKeyHeldError, KeysNotKeptError } from "./private-keys.ts";

/** The item keys of this browser, as `PrivateKeys` keeps them (a test passes a stand-in). */
interface SaleKeys {
  recallItem(plan: string, number: number): Uint8Array | null;
  rememberItem(plan: string, number: number, key: Uint8Array): Promise<void>;
  moveItem(plan: string, from: number, to: number): Promise<void>;
}

/** What the encoded video gives the builder: its key lock, the probe of its first scrambled piece, and its list uploaded. */
export interface SaleVideo {
  /**
   * Locks the video's key under `itemKey` for item `item` of `plan` and gives the access block. Once: a sealing is spent by it.
   * Throws `VideoStop` for a video that cannot be sold (no size fits, nothing would be private).
   */
  finish(input: {
    plan: string;
    item: number;
    itemKey: Uint8Array;
  }): Promise<Access>;
  /**
   * The first scrambled piece of the first size as it was before it was scrambled, and as it is stored, or null when there is none.
   */
  probe(): Promise<{ probe: SealProbe; stored: Uint8Array } | null>;
  /** Builds the list that names `access`, sends what the server does not have yet (the list last), and gives what the post carries. */
  upload(
    access: Access,
    options: SaleBuildOptions | undefined,
  ): Promise<StoredVideoRef>;
  /** Lets go of any key the video holds (the builder's `dispose` calls it). */
  dispose?(): void;
}

/** What stops and reports an upload. */
export interface SaleBuildOptions {
  signal: AbortSignal;
  onProgress: (done: number, total: number) => void;
}

/** What the builder needs from the page. */
export interface SaleBuildDeps {
  /** The project's key (64 lower-case hex characters). */
  plan: string;
  chainId: number;
  /** The sales contract's address. */
  sales: string;
  /** The key servers' verified keys, and how many of them open a lock. */
  servers: readonly KeyServerKey[];
  threshold: number;
  video: SaleVideo;
  keys: SaleKeys;
  /** Sends the lock file to the place buyers fetch it from (named by its hash). Throws when it cannot. */
  sendLock(bytes: Uint8Array, hash: string): Promise<void>;
  random?: RandomBytes;
}

/** What is kept for one made lock: its file, what opens it and the key lock it belongs to. */
interface MadeLock {
  number: number;
  bytes: Uint8Array;
  sealed: SealedPeriodKey;
  access: Access;
  listHash: string;
}

/**
 * One video made for sale. Not safe to share between videos: it holds this video's key. `dispose` wipes it.
 */
export class SaleBuilder {
  private readonly deps: SaleBuildDeps;
  private readonly random: RandomBytes;
  private itemKey: Uint8Array | null = null;
  /** The newest number the video was locked for, and its key lock. */
  private latest: { number: number; access: Access } | null = null;
  private readonly sealedAt = new Map<number, SealedPeriodKey>();
  private readonly locks = new Map<string, MadeLock>();

  constructor(deps: SaleBuildDeps) {
    this.deps = deps;
    this.random = deps.random ?? platformRandom;
  }

  /**
   * The video made for `number`, uploaded, with its lock file made. With `previous`, the same video again for the next number.
   * Idempotent for a number already made (a retry after an upload that failed reuses the key lock and the sealed key).
   * Throws `SaleStop("keys")` when the item's key could not be kept, `SaleStop("servers")` when the key could not be sealed to
   * the servers, and anything the upload throws.
   */
  async build(
    number: number,
    previous: Built | null,
    options?: SaleBuildOptions,
  ): Promise<Built> {
    const { deps } = this;
    const access = await this.accessFor(number, previous);
    let sealed = this.sealedAt.get(number);
    if (!sealed) {
      try {
        sealed = await sealItemKey({
          chainId: deps.chainId,
          access: deps.sales,
          plan: bytesFromHex(deps.plan) ?? new Uint8Array(0),
          item: number,
          servers: deps.servers,
          threshold: deps.threshold,
          periodKey: this.key(),
          random: this.random,
        });
      } catch {
        throw new SaleStop("servers");
      }
      this.sealedAt.set(number, sealed);
    }
    const ref = await deps.video.upload(access, options);
    const lock = buildLockFile({
      sealed: { header: sealed.headerBase64, box: toBase64(sealed.box) },
      list: ref.list.hash,
    });
    this.locks.set(lock.hash, {
      number,
      bytes: lock.bytes,
      sealed,
      access,
      listHash: ref.list.hash,
    });
    return {
      number,
      listHash: ref.list.hash,
      lockHash: lock.hash,
      video: { kind: "stored", ref },
    };
  }

  /** The key lock for `number`: made now (the first time), made again from the last (another number), or the one already made. */
  private async accessFor(
    number: number,
    previous: Built | null,
  ): Promise<Access> {
    const { deps } = this;
    if (this.latest?.number === number) return this.latest.access;
    const from = this.latest;
    const itemKey = this.key(number);
    await this.keepKeyAt(number, previous?.number ?? from?.number ?? null);
    const access = from
      ? await rewrapForItem({
          access: from.access,
          oldItemKey: itemKey,
          newNumber: number,
          random: this.random,
        })
      : await deps.video.finish({ plan: deps.plan, item: number, itemKey });
    this.latest = { number, access };
    return access;
  }

  /** The item's key: the one held for `number` (an earlier try of this item), else a new one. Made once per video. */
  private key(number?: number): Uint8Array {
    if (this.itemKey === null) {
      const held =
        number === undefined
          ? null
          : this.deps.keys.recallItem(this.deps.plan, number);
      this.itemKey = held ?? this.random(KEY_BYTES).slice();
    }
    return this.itemKey;
  }

  /**
   * Keeps the item's key for `number` on this device before anything is sealed under it: moved from the number it was kept at
   * when another post took that one, else kept new. A key already kept there that is another key is refused (the creator's own
   * desk would answer it), as is a key that cannot be kept.
   */
  private async keepKeyAt(number: number, from: number | null): Promise<void> {
    const { keys, plan } = this.deps;
    const key = this.key(number);
    try {
      if (keys.recallItem(plan, number) === null) {
        if (from !== null && keys.recallItem(plan, from) !== null)
          await keys.moveItem(plan, from, number);
        else await keys.rememberItem(plan, number, key);
      }
      const kept = keys.recallItem(plan, number);
      // What is kept must be the key the video is sealed under, or the creator's own desk would never open it.
      if (kept === null || !sameKey(kept, key)) throw new ItemKeyHeldError();
      kept.fill(0);
    } catch (error) {
      if (
        error instanceof KeysNotKeptError ||
        error instanceof ItemKeyHeldError
      )
        throw new SaleStop("keys");
      throw error;
    }
  }

  /** Sends the lock file of `built` to the place buyers fetch it from. Throws when it cannot. */
  async uploadLock(built: Built): Promise<void> {
    const made = this.locks.get(built.lockHash);
    if (!made) throw new Error("this lock was not made here");
    await this.deps.sendLock(made.bytes, built.lockHash);
  }

  /**
   * Whether the lock file just made opens the video the way a buyer's does: the file reads back as this item's and this list's
   * lock (`checkLock`), its box opens with the servers' shares to the item's key, that key opens the list's key lock, and the
   * video's key turns the first scrambled piece back into what it was. False for any step that does not hold.
   */
  async prove(built: Built): Promise<boolean> {
    const { deps } = this;
    const made = this.locks.get(built.lockHash);
    if (!made || this.itemKey === null) return false;
    const file = parseLockFile(made.bytes);
    if (file === null) return false;
    const verdict = checkLock(file, {
      chainId: deps.chainId,
      sales: deps.sales,
      plan: deps.plan,
      number: made.number,
      list: built.listHash,
      serverIds: deps.servers.map((s) => toHex(s.id)),
    });
    if (!verdict.ok) return false;
    const header = headerFromBase64(file.header);
    const box = fromBase64(file.box);
    const piece = await deps.video.probe();
    if (!header || !box || !piece) return false;
    return proveOpens({
      header,
      box,
      shares: made.sealed.shares,
      access: made.access,
      itemKey: this.itemKey,
      probe: piece.probe,
      stored: piece.stored,
    });
  }

  /** Wipes the item's key and the servers' shares from memory. The video cannot be sold after this. */
  dispose(): void {
    this.itemKey?.fill(0);
    this.itemKey = null;
    for (const sealed of this.sealedAt.values())
      for (const share of sealed.shares) share.share.fill(0);
    this.sealedAt.clear();
    this.locks.clear();
    this.latest = null;
    this.deps.video.dispose?.();
  }
}

function sameKey(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}
