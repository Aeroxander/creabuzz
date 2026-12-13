/**
 * The encoded video, as the sale builder (`sale-build.ts`) needs it: finished once under an item's key, probed at its first
 * scrambled piece, and uploaded (the list last, and only what the server lacks). The video is the one the browser just
 * prepared (`encode.ts`), still with its sealing unfinished.
 *
 * Alias-free (the sender is passed in): `sale-build.test.mjs` drives it under `node --test`.
 */

import type { Access } from "@creaton/core/storage/video-access.ts";

import type { EncodedVideo } from "./encode.ts";
import type { SaleBuildOptions, SaleVideo } from "./sale-build.ts";
import { sealablePacks } from "./seal-encoded.ts";
import { type SendFile, uploadVideo } from "./upload-video.ts";

/**
 * `encoded` as a `SaleVideo`. `confirmed` holds the files the server already took, by hash, and is filled in as more are sent, so
 * an upload that failed picks up from the first file the server has not taken, and a video made again for another number sends
 * only its new list.
 */
export function encodedSaleVideo(input: {
  encoded: EncodedVideo;
  send: SendFile;
  confirmed: Map<string, string>;
}): SaleVideo {
  const { encoded, send, confirmed } = input;
  const held = encoded.sealing;
  if (!held) throw new Error("this video was not prepared as a private one");
  /** The sizes the server takes, once the video was finished. */
  let kept: EncodedVideo["sizes"] | null = null;
  return {
    async finish({ plan, item, itemKey }) {
      if (kept !== null) throw new Error("this video's key is already locked");
      const { sizes, packHashes } = sealablePacks(encoded);
      const access = await held.sealing.finish({
        plan,
        item,
        periodKey: itemKey,
        packHashes,
      });
      kept = sizes;
      return access;
    },
    async probe() {
      const size = kept?.[0];
      if (!size) return null;
      const probe = held.sealing.probeOf(encoded.sizes.indexOf(size));
      const blob = probe ? size.blobs[probe.number - 1] : undefined;
      if (!probe || !blob) return null;
      return {
        probe,
        stored: new Uint8Array(await blob.arrayBuffer()),
      };
    },
    async upload(access: Access, options: SaleBuildOptions | undefined) {
      if (kept === null) throw new Error("this video's key is not locked yet");
      return uploadVideo({
        encoded: { ...encoded, sizes: kept, access },
        signal: options?.signal ?? new AbortController().signal,
        onProgress: options?.onProgress ?? (() => {}),
        send,
        confirmed,
      });
    },
  };
}
