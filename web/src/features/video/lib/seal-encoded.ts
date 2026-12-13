/**
 * Finishes a private video once every pack is written: leaves out the sizes the server would not take, checks that
 * something is still private, and locks the video's key under the period key (core `Sealing.finish`), which gives the
 * access block the list needs. The result is held (with its access block) until it is uploaded, so a failed upload
 * sent again names the same key lock.
 *
 * Done once per encode: the sealing is spent by it, so a second call is refused (`Sealing` says "finished").
 *
 * Alias-free: `seal-encoded.test.mjs` drives it under `node --test`.
 */

import type { WrittenPack } from "@creaton/core/storage/video-build.ts";
import type { EncodedVideo } from "./encode.ts";
import { uploadableSizes } from "./upload-video.ts";
import { VideoStop } from "./video-copy.ts";

/** What a private video is sealed under. */
export interface SealSetup {
  plan: string;
  period: number;
  /** 32 bytes. */
  periodKey: Uint8Array;
}

function segmentsOf(written: WrittenPack): number {
  return written.index.segments.length;
}

/** What a private video is finished with: the sizes the server takes, and each slot's pack (`null` for a track left out). */
export interface SealablePacks {
  sizes: EncodedVideo["sizes"];
  /** One entry for every slot, in the order the sealers were made: the sizes, then the sound. */
  packHashes: (string | null)[];
}

/**
 * The sizes a private video keeps and the pack of each slot, checked: throws `VideoStop("too-big")` when no size fits, and
 * `VideoStop("opening-too-long")` when the free opening covers a whole track (nothing would be private). Shared by the period
 * path (`sealEncoded`) and the sale path, which finishes the same video under an item's key instead.
 */
export function sealablePacks(encoded: EncodedVideo): SealablePacks {
  const held = encoded.sealing;
  if (!held) throw new Error("this video was not prepared as a private one");
  const kept = uploadableSizes(encoded.sizes);
  if (kept.length === 0) throw new VideoStop("too-big");
  const tracks = [...kept.map((size) => size.written)];
  if (encoded.sound) tracks.push(encoded.sound.written);
  // The opening is counted in segments of each track: it must leave something behind a key in every one.
  const clear = held.sealing.clearSegments;
  if (tracks.some((written) => segmentsOf(written) <= clear)) {
    throw new VideoStop("opening-too-long");
  }
  // One entry for every slot, in the order the sealers were made: the sizes, then the sound. A track the list does
  // not carry is null.
  const packHashes: (string | null)[] = encoded.sizes.map((size) =>
    kept.includes(size) ? size.written.pack.hash : null,
  );
  if (held.soundSlot) {
    packHashes.push(encoded.sound ? encoded.sound.written.pack.hash : null);
  }
  return { sizes: kept, packHashes };
}

/**
 * The encoded video with its access block, and only the sizes the server takes. Throws `VideoStop("too-big")` when no
 * size fits, and `VideoStop("opening-too-long")` when the free opening covers a whole track (nothing would be private).
 */
export async function sealEncoded(
  encoded: EncodedVideo,
  setup: SealSetup,
): Promise<EncodedVideo> {
  const held = encoded.sealing;
  if (!held) throw new Error("this video was not prepared as a private one");
  if (encoded.access) throw new Error("this video's key is already locked");
  const { sizes, packHashes } = sealablePacks(encoded);
  const access = await held.sealing.finish({ ...setup, packHashes });
  return { ...encoded, sizes, access };
}
