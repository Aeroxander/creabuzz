// The upload side of a stored video: from what the encoders gave, to the files to store and the deals to open.
//
// An uploader encodes the picture once per size (video-ladder.ts says which sizes) and the sound once. This module
// takes those frames and makes everything a player reads (video-list.ts): one pack and one index per size, the same
// for the sound, and the list that names them all. It also says how to ask the encoders for frames so that every size
// is cut at the same moments, which is what lets a player change size between any two segments.
//
// What it promises: a video it builds is one the reading side accepts. The indexes are made by the function that
// lives beside the reader's rules (`buildPack`), the cuts and lengths are checked here against those rules, and
// before it returns the list is read back with the same strict reader a player uses. It throws, with the reason,
// instead of handing back a video nobody could play, so nobody pays to store one.
//
// It does no encoding, network or disk work, and never copies the frames' bytes more than once: a pack is handed
// back as its pieces (see file-pieces.ts).

import type { DealOpening } from "./deal.ts";
import { openingOfPieces } from "./file-pieces.ts";
import {
  buildPack,
  fileBytes,
  hashOf,
  LENGTH_SLACK_MS,
  MAX_SIZES,
  type Part,
  type Poster,
  parseVideoList,
  SEGMENT_MS,
  sameCuts,
  type Track,
  type VideoList,
  type VideoSize,
} from "./video-list.ts";
import {
  cutIntoSegments,
  type Frame,
  type PictureTrack,
  pictureInit,
  type SoundTrack,
  segmentOf,
  soundInit,
  ticksOf,
} from "./video-mux.ts";

/** How many ticks of a track's clock a segment aims for. */
export function segmentTicks(
  timescale: number,
  ms: number = SEGMENT_MS,
): number {
  if (!Number.isSafeInteger(timescale) || timescale < 1) {
    throw new Error("a clock ticks a whole number of times a second");
  }
  if (!Number.isSafeInteger(ms) || ms < 1) {
    throw new Error("a segment aims for a whole number of milliseconds");
  }
  return Math.max(1, Math.round((ms * timescale) / 1000));
}

/**
 * Tells an uploader which frames to ask its encoder to make decodable on their own, so that segments can be cut
 * there. Use one clock per video and ask every size's encoder for the same frames: the sizes are then cut at the
 * same moments whatever else each encoder decides.
 *
 * Call `next` once for every frame, in order, with how long the frame lasts.
 */
export class SegmentClock {
  private readonly target: number;
  private ticks = 0;
  private first = true;

  constructor(targetTicks: number) {
    if (!Number.isSafeInteger(targetTicks) || targetTicks < 1) {
      throw new Error("a segment aims for a whole number of ticks");
    }
    this.target = targetTicks;
  }

  /** True when this frame must need no earlier one: it is the first, or the segment before it has reached its length. */
  next(duration: number): boolean {
    if (!Number.isSafeInteger(duration) || duration < 1) {
      throw new Error("a frame lasts a whole number of ticks");
    }
    const starts = this.first || this.ticks >= this.target;
    if (starts) this.ticks = 0;
    this.first = false;
    this.ticks += duration;
    return starts;
  }
}

/** One size of the picture as its encoder gave it. */
export interface EncodedSize {
  track: PictureTrack;
  framesPerSecond: number;
  frames: readonly Frame[];
}

/** The sound as its encoder gave it. */
export interface EncodedSound {
  track: SoundTrack;
  packets: readonly Frame[];
  /** The codec as a browser names it, when it is not the usual one for `track.codec` ("opus", or "mp4a.40.2"). */
  codecString?: string;
}

/** A still picture shown before the video starts. */
export interface PosterFile {
  /** Its media type, for example "image/webp". */
  type: string;
  data: Uint8Array;
}

/** One file to store for a video. */
export interface StoredFile {
  what: "list" | "index" | "pack" | "poster";
  /** Which track it belongs to: a size's place in the list, "sound", or null for the list and the poster. */
  track: number | "sound" | null;
  /** The file's name (its sha256) and its length. */
  part: Part;
  /** The file's bytes, as pieces to write out in order. */
  pieces: Uint8Array[];
}

export interface BuiltVideo {
  list: VideoList;
  /** The list file's name and length: what the uploader's signed record names. */
  listPart: Part;
  /** Every file to store: the list first, then each size's index and pack, the sound's, and the poster. */
  files: StoredFile[];
}

export interface BuildInput {
  /** At least one size, in any order. */
  sizes: readonly EncodedSize[];
  sound?: EncodedSound | null;
  poster?: PosterFile | null;
  /** How long a segment aims to play. The uploader's `SegmentClock` must have been made for the same length. */
  segmentMs?: number;
}

interface Packed {
  init: Uint8Array;
  segments: { data: Uint8Array; ms: number }[];
  totalMs: number;
}

/**
 * Wrap a track's frames into segments. A segment's length in milliseconds is the difference between where it ends
 * and where it starts, each rounded on its own, so rounding never adds up over a long video.
 */
function packFrames(
  init: Uint8Array,
  frames: readonly Frame[],
  timescale: number,
  targetTicks: number,
  kind: "picture" | "sound",
): Packed {
  if (frames.length === 0) throw new Error("a track has at least one frame");
  // Sound packets all stand alone, whatever the encoder marked them as.
  const cuttable =
    kind === "sound"
      ? frames.map((frame) => (frame.key ? frame : { ...frame, key: true }))
      : frames;
  const toMs = (ticks: number) => Math.round((ticks * 1000) / timescale);
  let startsAt = 0;
  // One rule for where segments are cut, shared with `SegmentClock`: `cutIntoSegments`.
  const segments = cutIntoSegments(cuttable, targetTicks).map((run, i) => {
    const data = segmentOf(i + 1, startsAt, run, kind);
    const endsAt = startsAt + ticksOf(run);
    const ms = toMs(endsAt) - toMs(startsAt);
    startsAt = endsAt;
    return { data, ms };
  });
  return { init, segments, totalMs: toMs(startsAt) };
}

function soundCodecString(sound: EncodedSound): string {
  if (sound.codecString !== undefined) return sound.codecString;
  return sound.track.codec === "opus" ? "opus" : "mp4a.40.2";
}

/** Average bits a second over a whole pack. */
function averageBits(bytes: number, ms: number): number {
  return Math.max(1, Math.round((bytes * 8000) / ms));
}

function readBack(file: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(file));
}

/**
 * Everything to store for a video. Throws, with the reason, when the input cannot make a video a player would
 * accept: no size or too many, sizes cut at different moments, sound whose length is more than a second from the
 * picture's, the same pack twice, or a list the strict reader would refuse.
 */
export function buildVideo(input: BuildInput): BuiltVideo {
  if (input.sizes.length < 1 || input.sizes.length > MAX_SIZES) {
    throw new Error(`a video has between 1 and ${MAX_SIZES} sizes`);
  }
  const segmentMs = input.segmentMs ?? SEGMENT_MS;

  const pictures = input.sizes.map((size) => {
    const packed = packFrames(
      pictureInit(size.track),
      size.frames,
      size.track.timescale,
      segmentTicks(size.track.timescale, segmentMs),
      "picture",
    );
    return { size, packed, built: buildPack(packed) };
  });
  const first = pictures[0];
  for (const picture of pictures) {
    if (!sameCuts(picture.built.index, first.built.index)) {
      throw new Error("the sizes are not cut at the same moments");
    }
  }
  const durationMs = first.packed.totalMs;

  const sizes = pictures.map(({ size, packed, built }) => {
    const entry: VideoSize = {
      lines: Math.min(size.track.width, size.track.height),
      width: size.track.width,
      height: size.track.height,
      framesPerSecond: size.framesPerSecond,
      codec: size.track.codecString,
      bitsPerSecond: averageBits(built.pack.bytes, durationMs),
      pack: built.pack,
      index: built.indexPart,
    };
    return { entry, packed, built };
  });
  // The order a reader puts them in, so the list reads back exactly as written.
  sizes.sort(
    (a, b) =>
      a.entry.lines - b.entry.lines ||
      a.entry.bitsPerSecond - b.entry.bitsPerSecond ||
      (a.entry.pack.hash < b.entry.pack.hash ? -1 : 1),
  );

  let sound: {
    entry: Track;
    packed: Packed;
    built: ReturnType<typeof buildPack>;
  } | null = null;
  if (input.sound) {
    const rate = input.sound.track.sampleRate;
    const packed = packFrames(
      soundInit(input.sound.track),
      input.sound.packets,
      rate,
      segmentTicks(rate, segmentMs),
      "sound",
    );
    if (Math.abs(packed.totalMs - durationMs) > LENGTH_SLACK_MS) {
      throw new Error(
        "the sound and the picture differ in length by more than a second",
      );
    }
    const built = buildPack(packed);
    sound = {
      entry: {
        codec: soundCodecString(input.sound),
        bitsPerSecond: averageBits(built.pack.bytes, packed.totalMs),
        pack: built.pack,
        index: built.indexPart,
      },
      packed,
      built,
    };
  }

  const packs = new Set<string>();
  for (const { entry } of sound ? [...sizes, sound] : sizes) {
    if (packs.has(entry.pack.hash)) {
      throw new Error("the same pack is named twice");
    }
    packs.add(entry.pack.hash);
  }

  let poster: Poster | null = null;
  if (input.poster) {
    if (input.poster.data.length === 0) throw new Error("the poster is empty");
    poster = {
      hash: hashOf(input.poster.data),
      bytes: input.poster.data.length,
      type: input.poster.type,
    };
  }

  const list: VideoList = {
    version: 1,
    durationMs,
    sizes: sizes.map((size) => size.entry),
    audio: sound ? sound.entry : null,
    poster,
  };
  const listFile = fileBytes(list);
  const listPart: Part = { hash: hashOf(listFile), bytes: listFile.length };

  // Read everything back the way a player will.
  const read = parseVideoList(readBack(listFile));
  if (!read) throw new Error("a player would refuse this video's list");

  const files: StoredFile[] = [
    { what: "list", track: null, part: listPart, pieces: [listFile] },
  ];
  const add = (
    track: number | "sound",
    made: { packed: Packed; built: ReturnType<typeof buildPack> },
  ) => {
    files.push(
      {
        what: "index",
        track,
        part: made.built.indexPart,
        pieces: [made.built.indexFile],
      },
      {
        what: "pack",
        track,
        part: made.built.pack,
        pieces: [made.packed.init, ...made.packed.segments.map((s) => s.data)],
      },
    );
  };
  sizes.forEach((size, i) => {
    add(i, size);
  });
  if (sound) add("sound", sound);
  if (input.poster && poster) {
    files.push({
      what: "poster",
      track: null,
      part: { hash: poster.hash, bytes: poster.bytes },
      pieces: [input.poster.data],
    });
  }
  return { list, listPart, files };
}

/** What to open a deal with for one of a video's files. */
export function storedFileOpening(file: StoredFile): DealOpening {
  const opening = openingOfPieces(file.pieces, file.part.hash);
  if (opening.size !== file.part.bytes) {
    throw new Error(
      "the file's pieces are not the length its name was given for",
    );
  }
  return opening;
}
