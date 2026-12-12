// A private video, built from every frame at once: the sealed twin of `buildVideo` (video-build.ts).
//
// Right for tests and short clips. A browser preparing a long video does not hold every frame: it feeds one
// `PackWriter` per track with `addSealed`, frame by frame, stores each segment the writer hands back (already
// scrambled) and drops it, and calls `Sealing.finish` and `buildList` at the end. This function is exactly those
// parts in a row, so the two ways make the same bytes.
//
// What it promises, beyond `buildVideo`'s: every segment stored is scrambled except the free preview's, every hash in
// the list, the indexes and the deals is over the stored (scrambled) bytes, and the video's key is locked under the
// period key for the plan and period named, once, at the end.

import {
  type BuildInput,
  type BuiltVideo,
  buildList,
  type MadeTrack,
  PackWriter,
  soundCodecString,
  storedFiles,
} from "./video-build.ts";
import { hashOf } from "./video-list.ts";
import { type Frame, pictureInit, soundInit } from "./video-mux.ts";
import { Sealing } from "./video-sealing.ts";
import type { RandomBytes } from "./seal-lock.ts";

/** Where a private video's key comes from: the plan and period it is sold under, and that period's key. */
export interface SealPlan {
  plan: string;
  /** The period the key belongs to. Ignored when `item` is given. */
  period: number;
  /** A post for sale: its number. The key is then that item's key and the list's access block names the item, not a period. */
  item?: number;
  /** 32 bytes. The video's own key is locked under it. */
  periodKey: Uint8Array;
  /** How many opening segments of every track stay readable for a free preview. Default 0. */
  clearSegments?: number;
  /** Tests only: the random source. */
  random?: RandomBytes;
}

async function writeSealedTrack(
  sealing: Sealing,
  init: Uint8Array,
  frames: readonly Frame[],
  timescale: number,
  kind: "picture" | "sound",
  segmentMs: number | undefined,
): Promise<MadeTrack> {
  const writer = new PackWriter({
    init,
    timescale,
    kind,
    segmentMs,
    sealer: sealing.track(),
  });
  const pieces = [init];
  for (const frame of frames) {
    const segment = await writer.addSealed(frame);
    if (segment) pieces.push(segment.data);
  }
  const { last, written } = await writer.finishSealed();
  pieces.push(last.data);
  return { written, pieces };
}

/**
 * Everything to store for a private video. Throws, with the reason, when the input cannot make a video a player
 * would accept (see `buildVideo`), or when the plan, period or key cannot be put in a list.
 */
export async function buildSealedVideo(
  input: BuildInput & { seal: SealPlan },
): Promise<BuiltVideo> {
  const sealing = new Sealing({
    clearSegments: input.seal.clearSegments,
    random: input.seal.random,
  });
  const pictures: (MadeTrack & { size: BuildInput["sizes"][number] })[] = [];
  for (const size of input.sizes) {
    const made = await writeSealedTrack(
      sealing,
      pictureInit(size.track),
      size.frames,
      size.track.timescale,
      "picture",
      input.segmentMs,
    );
    pictures.push({ size, ...made });
  }
  let sound: (MadeTrack & { codecString: string }) | null = null;
  if (input.sound) {
    const made = await writeSealedTrack(
      sealing,
      soundInit(input.sound.track),
      input.sound.packets,
      input.sound.track.sampleRate,
      "sound",
      input.segmentMs,
    );
    sound = { codecString: soundCodecString(input.sound), ...made };
  }
  // The sealers were made in this order: the pictures, then the sound.
  const access = await sealing.finish({
    plan: input.seal.plan,
    ...(input.seal.item === undefined
      ? { period: input.seal.period }
      : { item: input.seal.item }),
    periodKey: input.seal.periodKey,
    packHashes: [...pictures, ...(sound ? [sound] : [])].map(
      (track) => track.written.pack.hash,
    ),
  });
  const poster = input.poster
    ? {
        type: input.poster.type,
        hash: hashOf(input.poster.data),
        bytes: input.poster.data.length,
      }
    : null;
  const { list, listFile, listPart } = buildList({
    sizes: pictures.map(({ size, written }) => ({
      codecString: size.track.codecString,
      width: size.track.width,
      height: size.track.height,
      framesPerSecond: size.framesPerSecond,
      written,
    })),
    sound,
    poster,
    access,
  });
  return {
    list,
    listPart,
    files: storedFiles({
      list,
      listFile,
      listPart,
      pictures,
      sound,
      poster: input.poster ?? null,
    }),
  };
}
