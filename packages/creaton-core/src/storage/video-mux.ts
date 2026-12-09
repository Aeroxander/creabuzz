// Wrapping encoded video and sound into the parts of a pack.
//
// The browser's own encoder gives out bare frames. A player needs them wrapped in the MP4 form that every browser's
// video machinery accepts piece by piece: one opening part that says what the track is (its codec, picture size and
// clock), then one self-contained part per segment holding that segment's frames. This module writes those two
// kinds of part. It does nothing else: no encoding, no files, no network.
//
// A pack is one track. The picture and the sound are separate packs, so each size of the picture carries no sound of
// its own.
//
// Every segment starts with a frame that needs no earlier frame, so a player can start at any segment and change
// size between any two.

/** The codec families this wrapper knows how to describe. */
export type PictureCodec = "avc" | "vp9" | "av1";
export type SoundCodec = "opus" | "aac";

export interface PictureTrack {
  codec: PictureCodec;
  /** The codec as the browser names it, for example "vp09.00.31.08" or "avc1.640028". */
  codecString: string;
  width: number;
  height: number;
  /** How many ticks of this track's clock make a second. */
  timescale: number;
  /**
   * The decoder's setup bytes as the browser's encoder reports them. Needed for "avc"; for the others it is used
   * when present and worked out from `codecString` when not.
   */
  description?: Uint8Array;
}

export interface SoundTrack {
  codec: SoundCodec;
  channels: number;
  /** Samples a second; also this track's clock. */
  sampleRate: number;
  /** The decoder's setup bytes as the browser's encoder reports them. Needed for "aac". */
  description?: Uint8Array;
}

/** One encoded frame of picture, or one encoded packet of sound. */
export interface Frame {
  data: Uint8Array;
  /** How long it lasts, in ticks of its track's clock. */
  duration: number;
  /** True when it can be decoded with no earlier frame. Sound packets always can. */
  key: boolean;
}

// --- bytes ---------------------------------------------------------------------------------------------------------

function concat(parts: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function u8(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

function u16(value: number): Uint8Array {
  return u8((value >>> 8) & 0xff, value & 0xff);
}

function u32(value: number): Uint8Array {
  return u8(
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  );
}

function u64(value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("a time must be a whole number that is not negative");
  }
  return concat([u32(Math.floor(value / 2 ** 32)), u32(value % 2 ** 32)]);
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

function zeros(count: number): Uint8Array {
  return new Uint8Array(count);
}

/** A box: its length, its four-letter name, then what it holds. */
function box(name: string, ...content: Uint8Array[]): Uint8Array {
  const body = concat(content);
  return concat([u32(8 + body.length), ascii(name), body]);
}

/** A box that starts with a version and flags. */
function fullBox(
  name: string,
  version: number,
  flags: number,
  ...content: Uint8Array[]
): Uint8Array {
  return box(name, u8(version), u8(flags >> 16, flags >> 8, flags), ...content);
}

const IDENTITY_MATRIX = concat(
  [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map(u32),
);

// --- the opening part ----------------------------------------------------------------------------------------------

function whole(value: number, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

function ftyp(): Uint8Array {
  return box(
    "ftyp",
    ascii("iso6"),
    u32(1),
    ascii("iso6"),
    ascii("cmfc"),
    ascii("mp41"),
  );
}

function mvhd(timescale: number): Uint8Array {
  return fullBox(
    "mvhd",
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(0),
    u32(0x00010000),
    u16(0x0100),
    zeros(10),
    IDENTITY_MATRIX,
    zeros(24),
    u32(2),
  );
}

function tkhd(width: number, height: number, sound: boolean): Uint8Array {
  return fullBox(
    "tkhd",
    0,
    // Enabled, in the film, in the preview.
    0x000007,
    u32(0),
    u32(0),
    u32(1),
    u32(0),
    u32(0),
    zeros(8),
    u16(0),
    u16(0),
    u16(sound ? 0x0100 : 0),
    u16(0),
    IDENTITY_MATRIX,
    u32(width * 0x10000),
    u32(height * 0x10000),
  );
}

function mdhd(timescale: number): Uint8Array {
  // Language "und": three five-bit letters, each less 0x60.
  return fullBox(
    "mdhd",
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(0),
    u16(0x55c4),
    u16(0),
  );
}

function hdlr(sound: boolean): Uint8Array {
  return fullBox(
    "hdlr",
    0,
    0,
    u32(0),
    ascii(sound ? "soun" : "vide"),
    zeros(12),
    ascii(sound ? "Sound" : "Video"),
    u8(0),
  );
}

function emptyTables(): Uint8Array[] {
  return [
    fullBox("stts", 0, 0, u32(0)),
    fullBox("stsc", 0, 0, u32(0)),
    fullBox("stsz", 0, 0, u32(0), u32(0)),
    fullBox("stco", 0, 0, u32(0)),
  ];
}

function moov(
  timescale: number,
  width: number,
  height: number,
  sound: boolean,
  entry: Uint8Array,
): Uint8Array {
  const dinf = box(
    "dinf",
    fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1)),
  );
  const mediaHeader = sound
    ? fullBox("smhd", 0, 0, u16(0), u16(0))
    : fullBox("vmhd", 0, 1, u16(0), zeros(6));
  const stbl = box(
    "stbl",
    fullBox("stsd", 0, 0, u32(1), entry),
    ...emptyTables(),
  );
  const trak = box(
    "trak",
    tkhd(width, height, sound),
    box(
      "mdia",
      mdhd(timescale),
      hdlr(sound),
      box("minf", mediaHeader, dinf, stbl),
    ),
  );
  const mvex = box(
    "mvex",
    fullBox("trex", 0, 0, u32(1), u32(1), u32(0), u32(0), u32(0)),
  );
  return box("moov", mvhd(timescale), trak, mvex);
}

/** The numbers in a codec name after the first dot, as the browser writes them. */
function codecFields(codecString: string): string[] {
  return codecString.split(".").slice(1);
}

/** The setup box for VP9, from the codec's name: profile, level, bits a sample, and the usual colour settings. */
function vpcC(track: PictureTrack): Uint8Array {
  const fields = codecFields(track.codecString);
  const number = (i: number, fallback: number) => {
    const value = Number.parseInt(fields[i] ?? "", 10);
    return Number.isInteger(value) ? value : fallback;
  };
  const profile = whole(number(0, 0), "the VP9 profile", 0, 3);
  const level = whole(number(1, 10), "the VP9 level", 10, 62);
  const depth = number(2, 8);
  if (depth !== 8 && depth !== 10 && depth !== 12) {
    throw new Error("VP9 has 8, 10 or 12 bits a sample");
  }
  const chroma = whole(number(3, 1), "the VP9 chroma setting", 0, 3);
  const primaries = whole(number(4, 1), "the colour primaries", 0, 255);
  const transfer = whole(number(5, 1), "the colour transfer", 0, 255);
  const matrix = whole(number(6, 1), "the colour matrix", 0, 255);
  const fullRange = whole(number(7, 0), "the colour range", 0, 1);
  return fullBox(
    "vpcC",
    1,
    0,
    u8(profile, level, (depth << 4) | (chroma << 1) | fullRange),
    u8(primaries, transfer, matrix),
    u16(0),
  );
}

/** The setup box for AV1, from the encoder's own bytes when it gave them, else from the codec's name. */
function av1C(track: PictureTrack): Uint8Array {
  if (track.description && track.description.length >= 4) {
    return box("av1C", track.description);
  }
  // "av01.P.LLT.DD": profile, level and tier, bits a sample.
  const fields = codecFields(track.codecString);
  const profile = whole(
    Number.parseInt(fields[0] ?? "0", 10),
    "the AV1 profile",
    0,
    2,
  );
  const levelTier = fields[1] ?? "04M";
  const level = whole(
    Number.parseInt(levelTier.slice(0, 2), 10),
    "the AV1 level",
    0,
    31,
  );
  const tier = levelTier.endsWith("H") ? 1 : 0;
  const depth = Number.parseInt(fields[2] ?? "08", 10);
  if (depth !== 8 && depth !== 10 && depth !== 12) {
    throw new Error("AV1 has 8, 10 or 12 bits a sample");
  }
  const high = depth > 8 ? 1 : 0;
  const twelve = depth === 12 ? 1 : 0;
  // 4:2:0 colour, the encoder default: both chroma directions halved.
  return box(
    "av1C",
    u8(
      0x81,
      (profile << 5) | level,
      (tier << 7) | (high << 6) | (twelve << 5) | (1 << 3) | (1 << 2),
      0,
    ),
  );
}

function pictureEntry(track: PictureTrack): Uint8Array {
  let name: string;
  let setup: Uint8Array;
  if (track.codec === "avc") {
    if (!track.description || track.description.length < 7) {
      throw new Error("H.264 needs the encoder's setup bytes");
    }
    name = "avc1";
    setup = box("avcC", track.description);
  } else if (track.codec === "vp9") {
    name = "vp09";
    setup = vpcC(track);
  } else {
    name = "av01";
    setup = av1C(track);
  }
  return box(
    name,
    zeros(6),
    u16(1),
    zeros(16),
    u16(track.width),
    u16(track.height),
    u32(0x00480000),
    u32(0x00480000),
    u32(0),
    u16(1),
    zeros(32),
    u16(0x0018),
    u16(0xffff),
    setup,
  );
}

function soundEntry(track: SoundTrack): Uint8Array {
  const start = [
    zeros(6),
    u16(1),
    zeros(8),
    u16(track.channels),
    u16(16),
    u16(0),
    u16(0),
  ];
  if (track.codec === "opus") {
    // How many samples to drop at the start, and the gain: from the encoder's own header when it gave one (the
    // header is little-endian), else the usual values.
    const head = track.description;
    const given =
      head !== undefined &&
      head.length >= 19 &&
      String.fromCharCode(...head.subarray(0, 8)) === "OpusHead";
    const preSkip = given ? head[10] | (head[11] << 8) : 3840;
    const gain = given ? head[16] | (head[17] << 8) : 0;
    // Opus always decodes at 48,000 samples a second, whatever went in.
    const dOps = box(
      "dOps",
      u8(0, track.channels),
      u16(preSkip),
      u32(track.sampleRate),
      u16(gain),
      u8(0),
    );
    return box("Opus", ...start, u32(48_000 * 0x10000), dOps);
  }
  if (!track.description || track.description.length < 2) {
    throw new Error("AAC needs the encoder's setup bytes");
  }
  if (track.description.length > 64) {
    throw new Error("the AAC setup bytes are too long");
  }
  const config = track.description;
  // The descriptor chain every AAC-in-MP4 file carries: stream, decoder settings, the codec's own bytes, sync layer.
  const decoderSpecific = concat([u8(0x05, config.length), config]);
  const decoderConfig = concat([
    u8(0x04, 13 + decoderSpecific.length, 0x40, 0x15),
    zeros(3),
    u32(0),
    u32(0),
    decoderSpecific,
  ]);
  const syncLayer = u8(0x06, 1, 0x02);
  const stream = concat([
    u8(0x03, 3 + decoderConfig.length + syncLayer.length),
    u16(1),
    u8(0),
    decoderConfig,
    syncLayer,
  ]);
  const rate = track.sampleRate <= 0xffff ? track.sampleRate : 0;
  return box(
    "mp4a",
    ...start,
    u32(rate * 0x10000),
    fullBox("esds", 0, 0, stream),
  );
}

/** The opening part of a picture pack. */
export function pictureInit(track: PictureTrack): Uint8Array {
  whole(track.width, "the width", 16, 16_384);
  whole(track.height, "the height", 16, 16_384);
  whole(track.timescale, "the clock", 1, 0xffffffff);
  return concat([
    ftyp(),
    moov(
      track.timescale,
      track.width,
      track.height,
      false,
      pictureEntry(track),
    ),
  ]);
}

/** The opening part of a sound pack. */
export function soundInit(track: SoundTrack): Uint8Array {
  whole(track.channels, "the number of channels", 1, 8);
  whole(track.sampleRate, "the sample rate", 8_000, 192_000);
  return concat([
    ftyp(),
    moov(track.sampleRate, 0, 0, true, soundEntry(track)),
  ]);
}

// --- a segment -----------------------------------------------------------------------------------------------------

/** A frame that needs no other, and one that does, as the segment's table marks them. */
const KEY_FRAME = 0x02000000;
const DEPENDENT_FRAME = 0x01010000;

/**
 * One segment: its frames, wrapped so a player can take it on its own.
 *
 * `number` counts segments from 1. `startsAt` is where the segment begins on the track's clock: the sum of the
 * durations of every frame before it. A picture segment must start with a frame that needs no earlier one.
 */
export function segmentOf(
  number: number,
  startsAt: number,
  frames: readonly Frame[],
  kind: "picture" | "sound" = "picture",
): Uint8Array {
  whole(number, "the segment's number", 1, 0xffffffff);
  if (frames.length === 0) throw new Error("a segment has at least one frame");
  if (kind === "picture" && !frames[0].key) {
    throw new Error("a segment starts with a frame that needs no earlier one");
  }
  const rows: Uint8Array[] = [];
  for (const frame of frames) {
    whole(frame.duration, "a frame's length", 1, 0xffffffff);
    if (frame.data.length === 0) throw new Error("a frame is empty");
    rows.push(
      u32(frame.duration),
      u32(frame.data.length),
      u32(frame.key || kind === "sound" ? KEY_FRAME : DEPENDENT_FRAME),
    );
  }
  const mfhd = fullBox("mfhd", 0, 0, u32(number));
  // Offsets are counted from the start of this segment.
  const tfhd = fullBox("tfhd", 0, 0x020000, u32(1));
  const tfdt = fullBox("tfdt", 1, 0, u64(startsAt));
  // Each frame carries its length, its size and whether it stands alone; the first field says where the frames
  // start, counted from the start of the segment.
  const trunFlags = 0x000001 | 0x000100 | 0x000200 | 0x000400;
  const table = concat(rows);
  const trunLength = 12 + 4 + 4 + table.length;
  const moofLength =
    8 + mfhd.length + 8 + tfhd.length + tfdt.length + trunLength;
  const trun = fullBox(
    "trun",
    0,
    trunFlags,
    u32(frames.length),
    u32(moofLength + 8),
    table,
  );
  const moof = box("moof", mfhd, box("traf", tfhd, tfdt, trun));
  if (moof.length !== moofLength) {
    throw new Error("the segment's table does not add up");
  }
  return concat([moof, box("mdat", ...frames.map((frame) => frame.data))]);
}

/** How long a run of frames lasts, in ticks. */
export function ticksOf(frames: readonly Frame[]): number {
  let total = 0;
  for (const frame of frames) total += frame.duration;
  return total;
}

/**
 * The one rule for where segments are cut: a frame starts a new segment when it needs no earlier frame and the open
 * segment has already played for `targetTicks`. `cutIntoSegments`, the uploader's `SegmentClock` and its streaming
 * `PackWriter` (video-build.ts) all ask this, so every size of a video is cut by the same rule.
 */
export function startsSegment(
  key: boolean,
  openTicks: number,
  targetTicks: number,
): boolean {
  return key && openTicks >= targetTicks;
}

/**
 * Cut a run of picture frames into segments of about `targetTicks`: a new segment starts at the first frame that
 * needs no earlier one once the target has been reached (`startsSegment`). The encoder is asked for such a frame at each target, so in
 * practice every segment is the target's length; when it did not give one, the segment simply runs on to the next.
 */
export function cutIntoSegments(
  frames: readonly Frame[],
  targetTicks: number,
): Frame[][] {
  whole(targetTicks, "the segment length", 1, Number.MAX_SAFE_INTEGER);
  if (frames.length === 0) return [];
  if (!frames[0].key) {
    throw new Error("the first frame must need no earlier one");
  }
  const segments: Frame[][] = [];
  let current: Frame[] = [];
  let ticks = 0;
  for (const frame of frames) {
    if (current.length > 0 && startsSegment(frame.key, ticks, targetTicks)) {
      segments.push(current);
      current = [];
      ticks = 0;
    }
    current.push(frame);
    ticks += frame.duration;
  }
  segments.push(current);
  return segments;
}
