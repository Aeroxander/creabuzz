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
//
// Two ways in. `buildVideo` takes every frame of every size at once: simple, and right for tests and short clips. A
// browser preparing a long video uses the parts it is built from instead: one `PackWriter` per track, fed frame by
// frame, which hands out each segment as soon as it is closed (so the caller can keep it as a Blob and drop the
// frames) and keeps only the open segment; then `buildList` over what the writers wrote. `buildVideo` is exactly those
// two, so the two ways in make the same bytes.

import type { DealOpening } from "./deal.ts";
import { openingOfPieces } from "./file-pieces.ts";
import type { Access } from "./video-access.ts";
import type { TrackSealer } from "./video-sealing.ts";
import {
  hashOf,
  LENGTH_SLACK_MS,
  MAX_SIZES,
  PackIndexer,
  type Part,
  type Poster,
  parseVideoList,
  SEGMENT_MS,
  type SizeIndex,
  sameCuts,
  type Track,
  type VideoList,
  type VideoSize,
  fileBytes,
} from "./video-list.ts";
import {
  type Frame,
  type PictureTrack,
  pictureInit,
  type SoundTrack,
  segmentOf,
  soundInit,
  startsSegment,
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
    // The same rule the packs are cut by, for a frame the encoder is asked to make standalone.
    const starts = this.first || startsSegment(true, this.ticks, this.target);
    if (starts) this.ticks = 0;
    this.first = false;
    this.ticks += duration;
    return starts;
  }
}

/** One segment as a writer closed it: its bytes, ready to store, and how long it plays. */
export interface PackSegment {
  data: Uint8Array;
  ms: number;
}

/** What a writer leaves once its track is done: everything `buildList` and the upload need, without the segments. */
export interface WrittenPack {
  /** The opening part: the pack's first bytes. */
  init: Uint8Array;
  index: SizeIndex;
  indexFile: Uint8Array;
  indexPart: Part;
  /** The pack's name and length: the opening part, then every segment the writer handed out, end to end. */
  pack: Part;
  /** How long the track plays, in milliseconds. */
  totalMs: number;
}

/**
 * Writes one track's pack as its frames arrive. Feed it every frame in order with `add`: when a frame starts a new
 * segment, the one before it is closed and handed back (numbered from 1, with its start on the track's clock), and
 * the writer forgets its frames. `finish` closes the last one and gives the pack's name and index. The pack's bytes
 * are the opening part and then every segment handed out, in order; the caller stores them, the writer keeps none.
 *
 * Segments are cut by the one rule (`startsSegment`), and each segment's length in milliseconds is where it ends
 * less where it starts, each rounded on its own, so lengths never drift over a long video and every size of a video
 * fed from one `SegmentClock` is cut at the same moments. Sound packets all stand alone, whatever the encoder marked
 * them as.
 *
 * A private video's writer is given a `sealer` (video-sealing.ts). It then scrambles each segment as it closes it, before
 * the segment is hashed and indexed, so the pack, its index and the list's hashes are all over the stored bytes. Sealing
 * is asynchronous, so such a writer is fed with `addSealed` and `finishSealed` (one call at a time; each is awaited
 * before the next) and refuses `add` and `finish`. A writer with no sealer works the same either way.
 *
 * It throws, and is then of no further use, on a first frame that needs an earlier one, a frame of no length or a
 * length that is not a whole number of ticks, an empty frame, a segment that would play for under a millisecond or
 * over the most a segment may, more segments than an index may hold, `add` after `finish`, and `finish` with no frame.
 */
export class PackWriter {
  private readonly init: Uint8Array;
  private readonly kind: "picture" | "sound";
  private readonly timescale: number;
  private readonly target: number;
  private readonly indexer: PackIndexer;
  private open: Frame[] = [];
  private openTicks = 0;
  private startsAt = 0;
  private closed = 0;
  private stopped: string | null = null;
  private readonly sealer: TrackSealer | null;
  private busy = false;

  constructor(options: {
    init: Uint8Array;
    timescale: number;
    kind: "picture" | "sound";
    segmentMs?: number;
    sealer?: TrackSealer;
  }) {
    this.sealer = options.sealer ?? null;
    this.target = segmentTicks(options.timescale, options.segmentMs);
    this.timescale = options.timescale;
    this.kind = options.kind;
    this.init = options.init;
    this.indexer = new PackIndexer(options.init);
  }

  /** How many frames the open segment holds: all the writer keeps. */
  get heldFrames(): number {
    return this.open.length;
  }

  /** Adds the next frame. Returns the segment this frame closed, or null when the open segment goes on. */
  add(frame: Frame): PackSegment | null {
    this.usable();
    if (this.sealer) throw this.stop("this track is sealed: use addSealed");
    const key = this.admit(frame);
    const done =
      this.open.length > 0 && startsSegment(key, this.openTicks, this.target)
        ? this.commit(this.cut())
        : null;
    this.push(frame, key);
    return done;
  }

  /** `add` for a track with a sealer: the segment it returns is the scrambled one, as it is to be stored. */
  async addSealed(frame: Frame): Promise<PackSegment | null> {
    this.begin();
    try {
      const key = this.admit(frame);
      const done =
        this.open.length > 0 && startsSegment(key, this.openTicks, this.target)
          ? await this.closeSealed()
          : null;
      this.push(frame, key);
      return done;
    } finally {
      this.busy = false;
    }
  }

  /** Closes the last segment and gives the pack's name and index. */
  finish(): { last: PackSegment; written: WrittenPack } {
    this.usable();
    if (this.sealer) throw this.stop("this track is sealed: use finishSealed");
    if (this.open.length === 0) {
      throw this.stop("a track has at least one frame");
    }
    return this.finished(this.commit(this.cut()));
  }

  /** `finish` for a track with a sealer. */
  async finishSealed(): Promise<{ last: PackSegment; written: WrittenPack }> {
    this.begin();
    try {
      if (this.open.length === 0) {
        throw this.stop("a track has at least one frame");
      }
      return this.finished(await this.closeSealed());
    } finally {
      this.busy = false;
    }
  }

  private begin(): void {
    this.usable();
    if (this.busy) throw this.stop("the track is already being written");
    this.busy = true;
  }

  /** Checks a frame and says whether it can start a segment; nothing is changed. */
  private admit(frame: Frame): boolean {
    if (!Number.isSafeInteger(frame.duration) || frame.duration < 1) {
      throw this.stop("a frame lasts a whole number of ticks");
    }
    if (frame.data.length === 0) throw this.stop("a frame is empty");
    const key = this.kind === "sound" || frame.key;
    if (this.closed === 0 && this.open.length === 0 && !key) {
      throw this.stop("the first frame must need no earlier one");
    }
    return key;
  }

  private push(frame: Frame, key: boolean): void {
    this.open.push(key === frame.key ? frame : { ...frame, key });
    this.openTicks += frame.duration;
  }

  private finished(last: PackSegment): {
    last: PackSegment;
    written: WrittenPack;
  } {
    this.stopped = "the pack is already finished";
    const built = this.indexer.finish();
    return {
      last,
      written: { init: this.init, ...built, totalMs: this.toMs(this.startsAt) },
    };
  }

  private toMs(ticks: number): number {
    return Math.round((ticks * 1000) / this.timescale);
  }

  /** The open segment as bytes, and how long it plays; nothing else changes yet. */
  private cut(): { data: Uint8Array; ms: number; endsAt: number } {
    try {
      const data = segmentOf(
        this.closed + 1,
        this.startsAt,
        this.open,
        this.kind,
      );
      const endsAt = this.startsAt + this.openTicks;
      return { data, ms: this.toMs(endsAt) - this.toMs(this.startsAt), endsAt };
    } catch (error) {
      this.stopped = "the pack could not be written";
      throw error;
    }
  }

  /** Records a cut segment as the next one of the pack and forgets its frames. */
  private commit(cut: {
    data: Uint8Array;
    ms: number;
    endsAt: number;
  }): PackSegment {
    try {
      this.indexer.add({ data: cut.data, ms: cut.ms });
    } catch (error) {
      this.stopped = "the pack could not be written";
      throw error;
    }
    this.closed += 1;
    this.startsAt = cut.endsAt;
    this.open = [];
    this.openTicks = 0;
    return { data: cut.data, ms: cut.ms };
  }

  private async closeSealed(): Promise<PackSegment> {
    const sealer = this.sealer;
    if (!sealer) throw this.stop("this track has no sealer");
    const cut = this.cut();
    try {
      const data = await sealer.seal(cut.data, this.closed + 1);
      return this.commit({ ...cut, data });
    } catch (error) {
      this.stopped = "the pack could not be written";
      throw error;
    }
  }

  private usable(): void {
    if (this.stopped !== null) throw new Error(this.stopped);
  }

  private stop(reason: string): Error {
    this.stopped = "the pack could not be written";
    return new Error(reason);
  }
}

/** One size of the picture once its writer is done. */
export interface WrittenSize {
  /** The codec as the browser names it, for example "vp09.00.31.08". */
  codecString: string;
  width: number;
  height: number;
  framesPerSecond: number;
  written: WrittenPack;
}

/** The sound once its writer is done. */
export interface WrittenSound {
  /** The codec as the browser names it: "mp4a.40.2" or "opus". */
  codecString: string;
  written: WrittenPack;
}

/** A poster already named by its bytes. */
export interface PosterPart extends Part {
  /** Its media type, for example "image/jpeg". */
  type: string;
}

export interface BuiltList {
  list: VideoList;
  /** The list file's bytes, to store. */
  listFile: Uint8Array;
  /** Its name and length: what the post names. */
  listPart: Part;
}

/** Average bits a second over a whole pack. */
function averageBits(bytes: number, ms: number): number {
  return Math.max(1, Math.round((bytes * 8000) / ms));
}

function readBack(file: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(file));
}

/**
 * The list that names every written pack. Throws, with the reason, when the packs cannot make a video a player would
 * accept: no size or too many, sizes cut at different moments, sound whose length is more than a second from the
 * picture's, the same pack twice, an empty poster, or a list the strict reader would refuse (a poster of a kind a
 * player does not show, a field out of range, an access block that is not for exactly these packs). The sizes are listed in the order the reader puts them in.
 */
export function buildList(input: {
  sizes: readonly WrittenSize[];
  sound?: WrittenSound | null;
  poster?: PosterPart | null;
  /** For a private video: the access block `Sealing.finish` gave. The list is then version 2. */
  access?: Access | null;
}): BuiltList {
  if (input.sizes.length < 1 || input.sizes.length > MAX_SIZES) {
    throw new Error(`a video has between 1 and ${MAX_SIZES} sizes`);
  }
  const first = input.sizes[0].written;
  for (const size of input.sizes) {
    if (!sameCuts(size.written.index, first.index)) {
      throw new Error("the sizes are not cut at the same moments");
    }
  }
  const durationMs = first.totalMs;

  const sizes: VideoSize[] = input.sizes.map((size) => ({
    lines: Math.min(size.width, size.height),
    width: size.width,
    height: size.height,
    framesPerSecond: size.framesPerSecond,
    codec: size.codecString,
    bitsPerSecond: averageBits(size.written.pack.bytes, durationMs),
    pack: size.written.pack,
    index: size.written.indexPart,
  }));
  // The order a reader puts them in, so the list reads back exactly as written.
  sizes.sort(
    (a, b) =>
      a.lines - b.lines ||
      a.bitsPerSecond - b.bitsPerSecond ||
      (a.pack.hash < b.pack.hash ? -1 : 1),
  );

  let audio: Track | null = null;
  if (input.sound) {
    const sound = input.sound.written;
    if (Math.abs(sound.totalMs - durationMs) > LENGTH_SLACK_MS) {
      throw new Error(
        "the sound and the picture differ in length by more than a second",
      );
    }
    audio = {
      codec: input.sound.codecString,
      bitsPerSecond: averageBits(sound.pack.bytes, sound.totalMs),
      pack: sound.pack,
      index: sound.indexPart,
    };
  }

  const packs = new Set<string>();
  for (const track of audio ? [...sizes, audio] : sizes) {
    if (packs.has(track.pack.hash)) {
      throw new Error("the same pack is named twice");
    }
    packs.add(track.pack.hash);
  }

  let poster: Poster | null = null;
  if (input.poster) {
    if (input.poster.bytes < 1) throw new Error("the poster is empty");
    poster = {
      hash: input.poster.hash,
      bytes: input.poster.bytes,
      type: input.poster.type,
    };
  }

  const list: VideoList = input.access
    ? { version: 2, durationMs, sizes, audio, poster, access: input.access }
    : { version: 1, durationMs, sizes, audio, poster };
  const listFile = fileBytes(list);
  // Read it back the way a player will.
  if (!parseVideoList(readBack(listFile))) {
    throw new Error("a player would refuse this video's list");
  }
  return {
    list,
    listFile,
    listPart: { hash: hashOf(listFile), bytes: listFile.length },
  };
}

/**
 * The list of a video already stored, with another access block: the same sizes, sound, poster and length (so every pack, index
 * and the poster are the files already on the server) and a new key lock. Used to put an older private video up for sale: the
 * new list is the only file to store. Throws when a player would refuse the result (the block does not name exactly the list's
 * packs).
 */
export function listWithAccess(list: VideoList, access: Access): BuiltList {
  const next: VideoList = { ...list, version: 2, access };
  const listFile = fileBytes(next);
  if (!parseVideoList(readBack(listFile))) {
    throw new Error("a player would refuse this video's list");
  }
  return {
    list: next,
    listFile,
    listPart: { hash: hashOf(listFile), bytes: listFile.length },
  };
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

/** A whole track through one writer: what it wrote, and the pack's bytes as pieces. */
function writeTrack(
  init: Uint8Array,
  frames: readonly Frame[],
  timescale: number,
  kind: "picture" | "sound",
  segmentMs: number | undefined,
): { written: WrittenPack; pieces: Uint8Array[] } {
  const writer = new PackWriter({ init, timescale, kind, segmentMs });
  const pieces = [init];
  for (const frame of frames) {
    const segment = writer.add(frame);
    if (segment) pieces.push(segment.data);
  }
  const { last, written } = writer.finish();
  pieces.push(last.data);
  return { written, pieces };
}

/** The codec string a list names for a sound track. */
export function soundCodecString(sound: EncodedSound): string {
  if (sound.codecString !== undefined) return sound.codecString;
  return sound.track.codec === "opus" ? "opus" : "mp4a.40.2";
}

/**
 * Everything to store for a video, from every frame at once: each track through a `PackWriter`, then `buildList`.
 * Throws, with the reason, when the input cannot make a video a player would accept (see `PackWriter` and
 * `buildList`).
 */
export function buildVideo(input: BuildInput): BuiltVideo {
  const pictures = input.sizes.map((size) => ({
    size,
    ...writeTrack(
      pictureInit(size.track),
      size.frames,
      size.track.timescale,
      "picture",
      input.segmentMs,
    ),
  }));
  const sound = input.sound
    ? {
        codecString: soundCodecString(input.sound),
        ...writeTrack(
          soundInit(input.sound.track),
          input.sound.packets,
          input.sound.track.sampleRate,
          "sound",
          input.segmentMs,
        ),
      }
    : null;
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

/** A written track and its pack's bytes as pieces. */
export interface MadeTrack {
  written: WrittenPack;
  pieces: Uint8Array[];
}

/**
 * Every file to store for a built list: the list first, then each size's index and pack in the list's order, the
 * sound's, and the poster. Shared by `buildVideo` and `buildSealedVideo`, so a private video's files are laid out
 * exactly as a public one's.
 */
export function storedFiles(input: {
  list: VideoList;
  listFile: Uint8Array;
  listPart: Part;
  pictures: readonly MadeTrack[];
  sound: MadeTrack | null;
  poster: PosterFile | null;
}): StoredFile[] {
  const { list, listFile, listPart, pictures, sound, poster } = input;
  const files: StoredFile[] = [
    { what: "list", track: null, part: listPart, pieces: [listFile] },
  ];
  const add = (track: number | "sound", made: MadeTrack) => {
    files.push(
      {
        what: "index",
        track,
        part: made.written.indexPart,
        pieces: [made.written.indexFile],
      },
      { what: "pack", track, part: made.written.pack, pieces: made.pieces },
    );
  };
  list.sizes.forEach((entry, i) => {
    const made = pictures.find((p) => p.written.pack.hash === entry.pack.hash);
    if (!made) throw new Error("a listed size has no pack");
    add(i, made);
  });
  if (sound) add("sound", sound);
  if (poster) {
    files.push({
      what: "poster",
      track: null,
      part: { hash: hashOf(poster.data), bytes: poster.data.length },
      pieces: [poster.data],
    });
  }
  return files;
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
