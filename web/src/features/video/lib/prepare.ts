/**
 * The whole of adding a video, loaded only once a video is picked: check the browser, open the file, plan the sizes,
 * prepare them, and upload every file. Or, when the browser cannot prepare it, post the original file as it is.
 */

import {
  PLAIN_VIDEO_TYPE,
  type PostVideo,
} from "@creaton/core/social/post-video.ts";
import { existingUserPubkey } from "@creaton/core/client/identity.ts";
import { MAX_VIDEO_MS } from "@creaton/core/storage/video-encode-plan.ts";
import { Sealing } from "@creaton/core/storage/video-sealing.ts";
import { hashFile } from "@/shared/lib/hash-file";
import { uploadKnownFile } from "@/shared/lib/upload-blob";
import { accountKeys } from "./account-keys";
import { type EncodedVideo, encodeVideo } from "./encode";
import { clearSegmentsFor, opensWithinVideo } from "./private-choice";
import { planOfCreator } from "./private-keys";
import type { SaleTerms } from "./item-publish";
import type { SaleRun } from "./sale-run";
import type { SaleSetup } from "./sale-wire";
import { sealablePacks, sealEncoded } from "./seal-encoded";
import { openSource } from "./source";
import { assertCanPrepare, chooseVideo } from "./support";
import { uploadVideo } from "./upload-video";
import { VideoStop } from "./video-copy";

export interface Report {
  preparing(percent: number): void;
  uploading(done: number, total: number): void;
}

export interface Prepared {
  video: PostVideo;
  /** The poster as it was made here, to show in the draft without asking the server. */
  poster: Blob | null;
}

/** A private video: how many seconds at the start everyone may watch free. */
export interface PrivateRequest {
  openingSeconds: number;
  /**
   * The video is to be put up for sale: its key is not locked under the account's period key but under the key of the item
   * the contract will give it, which is only known when it is sold (`prepareSale`). Left finished-not.
   */
  sale?: boolean;
}

/**
 * The account's key for new private videos, kept on this device first (`private-keys.ts`), and a new sealing under it.
 * Throws `VideoStop("private-unavailable")` for no account, or an account whose secret this page cannot read, and the key store's own
 * errors when a key cannot be kept or opened: nothing is sealed under a key that could be lost.
 */
async function startSealing(request: PrivateRequest) {
  const pubkey = existingUserPubkey();
  const keys = pubkey ? await accountKeys() : null;
  if (!pubkey || !keys) throw new VideoStop("private-unavailable");
  const sealing = new Sealing({
    clearSegments: clearSegmentsFor(request.openingSeconds),
  });
  // A video for sale is finished later, under its item's key: no period key is made or used for it.
  if (request.sale) return { sealing, setup: null };
  const plan = planOfCreator(pubkey);
  const { period, key } = await keys.currentFor(plan);
  return { sealing, setup: { plan, period, periodKey: key } };
}

/**
 * Prepares every size of the picked file in this browser. The result is held by the draft until it is uploaded (or
 * removed), so a failed upload can be sent again without preparing again. With `request`, the video is sealed as it is
 * prepared and the result carries its access block: the key lock is made once, here, and a second upload names the same.
 */
export async function prepareOnly(
  file: File,
  signal: AbortSignal,
  report: Report,
  request?: PrivateRequest,
): Promise<EncodedVideo> {
  assertCanPrepare();
  const started = request ? await startSealing(request) : null;
  signal.throwIfAborted();
  const source = await openSource(file, signal);
  let handedOver = false;
  try {
    if (source.durationMs > MAX_VIDEO_MS) throw new VideoStop("too-long");
    if (
      request &&
      !opensWithinVideo(source.durationMs, request.openingSeconds)
    ) {
      throw new VideoStop("opening-too-long");
    }
    const choice = await chooseVideo(source);
    signal.throwIfAborted();
    handedOver = true;
    const encoded = await encodeVideo({
      source,
      family: choice.family,
      plan: choice.plan,
      sound: choice.sound,
      signal,
      onProgress: (percent) => report.preparing(percent),
      sealing: started?.sealing,
    });
    signal.throwIfAborted();
    if (!started) return encoded;
    if (started.setup) return await sealEncoded(encoded, started.setup);
    // For sale: only checked here, so a video that could not be sold fails before anything is asked; finished at its number.
    sealablePacks(encoded);
    return encoded;
  } finally {
    // `encodeVideo` closes the source itself, on every way out.
    if (!handedOver) source.close();
  }
}

/**
 * Starts the sale of a video prepared for it: asks the key servers who they are (they must prove it), and opens the item keys
 * of this account. Nothing is made yet. Throws `VideoStop("private-unavailable")`, the key store's own errors, and
 * `SaleStop("servers")`. The module that does it is loaded only now.
 */
export async function startSale(input: {
  setup: SaleSetup;
  terms: SaleTerms;
  encoded: EncodedVideo;
  confirmed: Map<string, string>;
  signal: AbortSignal;
}): Promise<SaleRun> {
  const { startSale: start } = await import("./sale-wire");
  return start(input);
}

/**
 * Makes the video for the number the contract will give it: its key kept, locked and sealed to the servers, and the files
 * uploaded (the list last). Nothing is asked of the wallet. Run again after a failure it goes on from where it stopped.
 */
export async function prepareSale(
  run: SaleRun,
  encoded: EncodedVideo,
  signal: AbortSignal,
  report: Report,
): Promise<Prepared> {
  const built = await run.prepare({
    signal,
    onProgress: (done, total) => report.uploading(done, total),
  });
  return { video: built.video, poster: encoded.poster };
}

/**
 * Uploads a prepared video, skipping the files in `confirmed` (the server took them on an earlier try) and adding each
 * file the server takes now.
 */
export async function uploadPrepared(
  encoded: EncodedVideo,
  confirmed: Map<string, string>,
  signal: AbortSignal,
  report: Report,
): Promise<Prepared> {
  const ref = await uploadVideo({
    encoded,
    signal,
    onProgress: (done, total) => report.uploading(done, total),
    send: uploadKnownFile,
    confirmed,
  });
  return { video: { kind: "stored", ref }, poster: encoded.poster };
}

/** Uploads the picked MP4 as it is: hashed in slices, sent once, and checked against the server's answer. */
export async function postOriginal(
  file: File,
  signal: AbortSignal,
  report: Report,
): Promise<Prepared> {
  report.uploading(0, 1);
  const hash = await hashFile(file, signal);
  const descriptor = await uploadKnownFile({
    blob: file,
    part: { hash, bytes: file.size },
    type: PLAIN_VIDEO_TYPE,
    signal,
  });
  report.uploading(1, 1);
  return {
    video: {
      kind: "plain",
      ref: { url: descriptor.url, hash, bytes: file.size, posterUrl: null },
    },
    poster: null,
  };
}
