/**
 * Puts a prepared video on the community's server, one file at a time (the server takes two uploads at once from a
 * person, and thirty a minute): the poster, then each size's index and pack, then the sound's, and the list last.
 * Every upload names the hash it was written with, and the server's answer must name the same hash and length.
 *
 * The list goes last so that a list on the server only ever names files that are already there and checked. A
 * cancelled or failed upload leaves files nothing points at (as a picture dropped from a draft does) and no post.
 *
 * Sending again after a failure: `confirmed` holds every file the server has already answered for in this draft, by
 * hash, and those are not sent again. The list is still sent only once every other file is confirmed.
 *
 * Alias-free (the sender is passed in): `upload-video.test.mjs` drives it under `node --test`.
 */

import { UPLOAD_LIMITS } from "@creaton/core/client/upload-limits.ts";
import type { StoredVideoRef } from "@creaton/core/social/post-video.ts";
import {
  buildList,
  type WrittenPack,
} from "@creaton/core/storage/video-build.ts";
import { hashOf, VIDEO_LIST_TYPE } from "@creaton/core/storage/video-list.ts";
import type { KnownPart } from "../../../shared/lib/descriptor-check.ts";
import { blobOf } from "./bytes.ts";
import type { EncodedVideo } from "./encode.ts";
import { VideoStop } from "./video-copy.ts";

/** Sends one file; resolves only once the server's answer names exactly `part` (as `uploadKnownFile` does). */
export type SendFile = (file: {
  blob: Blob;
  part: KnownPart;
  type: string;
  signal: AbortSignal;
}) => Promise<{ url: string }>;

const PICTURE_PACK_TYPE = "video/mp4";
const SOUND_PACK_TYPE = "audio/mp4";
const INDEX_TYPE = "application/json";
const POSTER_TYPE = "image/jpeg";

/** One file to send: its body, its name and length, and its media type. */
interface Upload {
  body: Blob;
  hash: string;
  bytes: number;
  type: string;
}

/** A size whose pack came out over the server's limit is left out, when a smaller one is there to play instead. */
export function uploadableSizes<T extends { written: WrittenPack }>(
  sizes: readonly T[],
): T[] {
  return sizes.filter((size) => size.written.pack.bytes <= UPLOAD_LIMITS.video);
}

export async function uploadVideo(input: {
  encoded: EncodedVideo;
  signal: AbortSignal;
  onProgress: (done: number, total: number) => void;
  send: SendFile;
  /** Files the server already took for this video, by hash; filled in as each one is confirmed. */
  confirmed?: Map<string, string>;
}): Promise<StoredVideoRef> {
  const { encoded, signal, onProgress, send } = input;
  const urls = input.confirmed ?? new Map<string, string>();
  const sizes = uploadableSizes(encoded.sizes);
  if (sizes.length === 0) throw new VideoStop("too-big");
  // A private video's key lock names exactly the packs it was finished with: a size left out now would leave the list
  // naming more or fewer than the lock does, and no player could open it.
  if (encoded.sealing && !encoded.access) {
    throw new Error("a private video is uploaded only once its key is locked");
  }
  if (encoded.access && sizes.length !== encoded.sizes.length) {
    throw new Error("the sizes changed after the key was locked");
  }

  let poster: Upload | null = null;
  if (encoded.poster && encoded.poster.size > 0) {
    const data = new Uint8Array(await encoded.poster.arrayBuffer());
    poster = {
      body: encoded.poster,
      hash: hashOf(data),
      bytes: data.length,
      type: POSTER_TYPE,
    };
  }

  // Made, and checked the way a player reads it, before anything is sent.
  const built = buildList({
    sizes,
    sound: encoded.sound,
    poster: poster
      ? { hash: poster.hash, bytes: poster.bytes, type: POSTER_TYPE }
      : null,
    access: encoded.access ?? null,
  });

  const tracks: { written: WrittenPack; blobs: Blob[]; type: string }[] = [
    ...sizes.map((size) => ({ ...size, type: PICTURE_PACK_TYPE })),
    ...(encoded.sound ? [{ ...encoded.sound, type: SOUND_PACK_TYPE }] : []),
  ];
  const files: Upload[] = [];
  if (poster) files.push(poster);
  for (const track of tracks) {
    const { written } = track;
    files.push(
      {
        body: blobOf(written.indexFile),
        hash: written.indexPart.hash,
        bytes: written.indexPart.bytes,
        type: INDEX_TYPE,
      },
      {
        body: new Blob([blobOf(written.init), ...track.blobs]),
        hash: written.pack.hash,
        bytes: written.pack.bytes,
        type: track.type,
      },
    );
  }
  const list: Upload = {
    body: blobOf(built.listFile),
    hash: built.listPart.hash,
    bytes: built.listPart.bytes,
    type: VIDEO_LIST_TYPE,
  };
  // The list is always the last file sent.
  files.push(list);

  for (const [done, file] of files.entries()) {
    signal.throwIfAborted();
    if (urls.has(file.hash)) continue;
    onProgress(done, files.length);
    const descriptor = await send({
      blob: file.body,
      part: { hash: file.hash, bytes: file.bytes },
      type: file.type,
      signal,
    });
    urls.set(file.hash, descriptor.url);
  }
  onProgress(files.length, files.length);

  const top = built.list.sizes.reduce((a, b) => (b.lines > a.lines ? b : a));
  const listUrl = urls.get(list.hash);
  if (!listUrl) throw new Error("the list was not uploaded");
  return {
    list: built.listPart,
    listUrl,
    posterUrl: poster ? (urls.get(poster.hash) ?? null) : null,
    width: top.width,
    height: top.height,
    durationMs: built.list.durationMs,
  };
}
