/**
 * The whole of adding a video, loaded only once a video is picked: check the browser, open the file, plan the sizes,
 * prepare them, and upload every file. Or, when the browser cannot prepare it, post the original file as it is.
 */

import {
  PLAIN_VIDEO_TYPE,
  type PostVideo,
} from "@creaton/core/social/post-video.ts";
import { MAX_VIDEO_MS } from "@creaton/core/storage/video-encode-plan.ts";
import { hashFile } from "@/shared/lib/hash-file";
import { uploadKnownFile } from "@/shared/lib/upload-blob";
import { type EncodedVideo, encodeVideo } from "./encode";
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

/**
 * Prepares every size of the picked file in this browser. The result is held by the draft until it is uploaded (or
 * removed), so a failed upload can be sent again without preparing again.
 */
export async function prepareOnly(
  file: File,
  signal: AbortSignal,
  report: Report,
): Promise<EncodedVideo> {
  assertCanPrepare();
  const source = await openSource(file, signal);
  let handedOver = false;
  try {
    if (source.durationMs > MAX_VIDEO_MS) throw new VideoStop("too-long");
    const choice = await chooseVideo(source);
    signal.throwIfAborted();
    handedOver = true;
    return await encodeVideo({
      source,
      family: choice.family,
      plan: choice.plan,
      sound: choice.sound,
      signal,
      onProgress: (percent) => report.preparing(percent),
    });
  } finally {
    // `encodeVideo` closes the source itself, on every way out.
    if (!handedOver) source.close();
  }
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
