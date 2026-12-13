/**
 * An older private video put up for sale (docs/next-version/LOCK-AND-KEEPER.md, A8). The post it was made for stays as it is, for
 * the people who back the creator: a post cannot be changed. What is new is one list that names the same pictures, sound and poster
 * with a key lock for an item (`listWithAccess`), and a new post that names it. Nothing of the video is scrambled or sent again.
 *
 * `olderSaleVideo` is the stored video as the sale builder (`sale-build.ts`) needs it, so the steps of `item-publish.ts` run
 * unchanged: the video's key is opened with the period key this browser holds and locked again under the item's key
 * (`itemAccessFromPeriod`), the first scrambled piece is read from the server and opened by that same key (so the lock proof
 * compares the item's way in with the old one, piece for piece), and only the new list is sent.
 *
 * Every outside thing is passed in (the reads of the server, the sender), so `older-sale.test.mjs` drives this with the real
 * crypto and no network.
 */

import { listWithAccess } from "@creaton/core/storage/video-build.ts";
import {
  type Access,
  type PeriodAccess,
  unwrapVideoKey,
} from "@creaton/core/storage/video-access.ts";
import {
  type ByteRange,
  cutsOf,
  hashOf,
  type Part,
  parseSizeIndex,
  segmentRange,
  VIDEO_LIST_TYPE,
} from "@creaton/core/storage/video-list.ts";
import { SegmentCipher } from "@creaton/core/storage/video-seal.ts";
import { itemAccessFromPeriod } from "@creaton/core/storage/video-sealing.ts";

import { blobOf } from "./bytes.ts";
import { SaleStop } from "./item-publish.ts";
import { type OlderPost, sellableAccess } from "./older-post.ts";
import type { SaleBuildOptions, SaleVideo } from "./sale-build.ts";
import type { SendFile } from "./upload-video.ts";

/**
 * Reads one stored file, or `range` of it, from the server that holds the video, checked against `expect` (the hash of the bytes
 * wanted). Throws when no server gives the right bytes.
 */
export type ReadStored = (input: {
  file: Part;
  range: ByteRange | null;
  expect: Part;
  signal?: AbortSignal;
}) => Promise<Uint8Array>;

/** The bytes of the text of a stored JSON file. */
function jsonOf(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(bytes));
}

/**
 * The first scrambled piece of the smallest size as the server stores it (its number counted from 1, as the pieces count), or null
 * when the video has none (the free opening covers it). Throws what the read throws.
 */
async function firstScrambled(
  post: OlderPost,
  access: PeriodAccess,
  read: ReadStored,
  signal: AbortSignal | undefined,
): Promise<{ slot: number; number: number; stored: Uint8Array } | null> {
  const size = post.list.sizes[0];
  const slot = size ? access.slots[size.pack.hash] : undefined;
  if (!size || slot === undefined) return null;
  const number = access.clearSegments + 1;
  const file = await read({
    file: size.index,
    range: null,
    expect: size.index,
    signal,
  });
  const index = parseSizeIndex(jsonOf(file), size, post.list.durationMs);
  const piece = index?.segments[number - 1];
  if (!index || !piece) return null;
  const stored = await read({
    file: size.pack,
    range: segmentRange(cutsOf(index), number - 1),
    expect: piece,
    signal,
  });
  return { slot, number, stored };
}

/**
 * The older post's video as a `SaleVideo`. `periodKey` is the key this browser holds for the post's period (a copy, wiped by
 * `dispose`). `finish` moves the key lock to the item (`SaleStop("older-key")` when the period key does not open it); `probe`
 * reads the first scrambled piece and records what it opens to by the OLD way in (`SaleStop("older-read")` when the server
 * does not give it); `upload` makes the one new list and sends it, naming the old post's poster, size and length.
 */
export function olderSaleVideo(input: {
  post: OlderPost;
  periodKey: Uint8Array;
  read: ReadStored;
  send: SendFile;
}): SaleVideo & { dispose(): void } {
  const { post, read, send } = input;
  const periodKey = input.periodKey.slice();
  const old = sellableAccess(post.list);
  if (!old) throw new Error("this video is not an older private video");
  let finished = false;
  const sent = new Map<string, string>();
  return {
    async finish({ plan, item, itemKey }) {
      if (finished) throw new Error("this video's key is already locked");
      try {
        const moved = await itemAccessFromPeriod({
          access: old,
          periodKey,
          plan,
          item,
          itemKey,
        });
        finished = true;
        return moved;
      } catch {
        throw new SaleStop("older-key");
      }
    },
    async probe() {
      if (!finished) return null;
      let first: Awaited<ReturnType<typeof firstScrambled>>;
      try {
        first = await firstScrambled(post, old, read, undefined);
      } catch {
        throw new SaleStop("older-read");
      }
      if (!first) return null;
      const videoKey = await unwrapVideoKey(old, periodKey);
      if (!videoKey) return null;
      try {
        const plain = await new SegmentCipher(videoKey).open(
          first.slot,
          first.number,
          first.stored,
        );
        return {
          probe: {
            slot: first.slot,
            number: first.number,
            plainHash: hashOf(plain),
          },
          stored: first.stored,
        };
      } catch {
        return null;
      } finally {
        videoKey.fill(0);
      }
    },
    async upload(access: Access, options: SaleBuildOptions | undefined) {
      if (!finished) throw new Error("this video's key is not locked yet");
      const built = listWithAccess(post.list, access);
      let url = sent.get(built.listPart.hash);
      if (url === undefined) {
        const descriptor = await send({
          blob: blobOf(built.listFile),
          part: built.listPart,
          type: VIDEO_LIST_TYPE,
          signal: options?.signal ?? new AbortController().signal,
        });
        url = descriptor.url;
        sent.set(built.listPart.hash, url);
      }
      return {
        list: built.listPart,
        listUrl: url,
        posterUrl: post.video.posterUrl,
        width: post.video.width,
        height: post.video.height,
        durationMs: post.video.durationMs,
      };
    },
    dispose() {
      periodKey.fill(0);
    },
  };
}
