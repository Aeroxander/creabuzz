// How a browser prepares a video for posting: the rules, with no browser in them.
//
// The browser layer asks the browser what it can do (which encoders it has, which codecs its player takes, what rate
// the source plays at) and then follows these answers: which codec family to use, which sizes to make and at what
// frame rate each, what to tell each encoder, which source frames go where, and how much sound to keep. Keeping the
// rules here means they are tested without a browser, and the encoder, the upload and the player all agree.
//
// The design they serve: one pass over the source makes every size at once. One master grid of frames runs at the top
// size's rate, and each smaller size takes every k-th frame of it, so one `SegmentClock` at the master rate decides
// where every size is cut and they all cut at the same moments (video-build.ts checks this with `sameCuts`).

import {
  type LadderStep,
  ladderFor,
  type VideoSource,
} from "./video-ladder.ts";

/**
 * The longest video this app prepares, in milliseconds. The community's server refuses a video longer than 600
 * seconds (crates/buzz-media/src/validation.rs, `DurationTooLong`), so nothing longer is worth encoding.
 */
export const MAX_VIDEO_MS = 600_000;

/** The frame rates a source is snapped to: the ones cameras and screens actually use. */
const FRAME_RATES = [15, 24, 25, 30, 48, 50, 60] as const;

/**
 * The source's frame rate, from the media times (in seconds) of its first presented frames, as a browser's
 * per-frame callback reports them. The median gap between distinct times gives the rate, snapped to the nearest of
 * the usual rates (29.97 is 30, 23.976 is 24, anything above 60 is 60). With fewer than four usable times it is 30.
 */
export function snapFrameRate(mediaTimesSec: readonly number[]): number {
  const times = [
    ...new Set(mediaTimesSec.filter((t) => Number.isFinite(t) && t >= 0)),
  ].sort((a, b) => a - b);
  if (times.length < 4) return 30;
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  gaps.sort((a, b) => a - b);
  const middle = gaps.length >> 1;
  const gap =
    gaps.length % 2 === 1
      ? gaps[middle]
      : (gaps[middle - 1] + gaps[middle]) / 2;
  const rate = 1 / gap;
  let best: number = FRAME_RATES[0];
  for (const candidate of FRAME_RATES) {
    if (Math.abs(candidate - rate) < Math.abs(best - rate)) best = candidate;
  }
  return best;
}

/**
 * A size's frame rate on the master grid: the largest `master / k`, for a whole k, that is at most `cap`. The size then
 * takes every k-th master frame, so it is cut at the same moments as every other size (50 is 25 for a size capped at
 * 30, 60 is 30, 24 stays 24).
 */
export function stepRate(master: number, cap: number): number {
  if (!Number.isSafeInteger(master) || master < 1) {
    throw new Error("the master rate is a whole number of frames a second");
  }
  if (!Number.isFinite(cap) || cap <= 0) {
    throw new Error("a size's rate cap is above nothing");
  }
  return master / Math.max(1, Math.ceil(master / cap - 1e-9));
}

/** The picture codec families this app encodes. */
export type PictureFamily = "avc" | "vp9";

interface StepShape {
  width: number;
  height: number;
  framesPerSecond: number;
}

/** H.264 levels: the level's number as the codec name writes it, most macroblocks a frame, most a second. */
const AVC_LEVELS = [
  [0x1e, 1_620, 40_500],
  [0x1f, 3_600, 108_000],
  [0x20, 5_120, 216_000],
  [0x28, 8_192, 245_760],
  [0x2a, 8_704, 522_240],
  [0x33, 36_864, 983_040],
  [0x34, 36_864, 2_073_600],
] as const;

/** VP9 levels: the level as the codec name writes it, most luma samples a picture, most a second. */
const VP9_LEVELS = [
  ["21", 245_760, 9_216_000],
  ["30", 552_960, 20_736_000],
  ["31", 983_040, 36_864_000],
  ["40", 2_228_224, 83_558_400],
  ["41", 2_228_224, 160_432_128],
  ["50", 8_912_896, 311_951_360],
  ["51", 8_912_896, 588_251_136],
] as const;

/**
 * The codec name to give the encoder and the player for one size: H.264 High profile ("avc1.6400LL") or VP9 profile
 * 0 at 8 bits ("vp09.00.LL.08"), at the smallest level the size and rate fit in. Throws for a size or rate above the
 * highest level this app uses.
 */
export function codecStringFor(family: PictureFamily, step: StepShape): string {
  const { width, height, framesPerSecond } = step;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    !(framesPerSecond > 0)
  ) {
    throw new Error("a size has whole sides and a rate above nothing");
  }
  if (family === "avc") {
    const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
    const level = AVC_LEVELS.find(
      ([, frame, second]) =>
        blocks <= frame && blocks * framesPerSecond <= second,
    );
    if (!level) throw new Error("this size is too large for H.264");
    return `avc1.6400${level[0].toString(16).padStart(2, "0")}`;
  }
  const samples = width * height;
  const level = VP9_LEVELS.find(
    ([, picture, second]) =>
      samples <= picture && samples * framesPerSecond <= second,
  );
  if (!level) throw new Error("this size is too large for VP9");
  return `vp09.00.${level[0]}.08`;
}

/** What the browser answered for one family at one ladder step. */
export interface StepSupport {
  /** The browser can encode this size in this family. */
  encoderOk: boolean;
  /** The browser's player takes this family's codec name at this size. */
  playerOk: boolean;
}

/**
 * The codec family to make the whole video in, and which ladder steps it covers: the family whose encoder and player
 * both work for the most steps, the first listed on a tie, or null when none covers any step. One family per video,
 * so a player never has to change codec in the middle. The caller lists H.264 first (every phone plays it, iPhones
 * included) and VP9 second, for browsers that offer no H.264 encoder.
 */
export function chooseCodec(
  candidates: readonly {
    family: PictureFamily;
    steps: readonly StepSupport[];
  }[],
): { family: PictureFamily; keep: number[] } | null {
  let best: { family: PictureFamily; keep: number[] } | null = null;
  for (const candidate of candidates) {
    const keep: number[] = [];
    candidate.steps.forEach((step, i) => {
      if (step.encoderOk && step.playerOk) keep.push(i);
    });
    if (keep.length > 0 && (!best || keep.length > best.keep.length)) {
      best = { family: candidate.family, keep };
    }
  }
  return best;
}

/** The sound codecs this app encodes, with the names a browser knows them by. */
export const SOUND_CODEC_STRING = {
  aac: "mp4a.40.2",
  opus: "opus",
} as const;

export type SoundFamily = keyof typeof SOUND_CODEC_STRING;

/**
 * The sound codec to use: the first listed whose encoder and player both work, or null, in which case the video is
 * posted with no sound track. The caller lists AAC first (every phone plays it), then Opus.
 */
export function chooseSoundCodec<
  T extends { codec: SoundFamily } & StepSupport,
>(candidates: readonly T[]): T | null {
  return candidates.find((c) => c.encoderOk && c.playerOk) ?? null;
}

/** One size to encode, with everything its encoder and the pack writer need. */
export interface PlannedStep extends LadderStep {
  codecString: string;
  /** How long one of its frames lasts, in ticks of the shared clock. */
  frameTicks: number;
  /** It takes every this-many-th frame of the master grid. */
  takeEvery: number;
}

export interface EncoderPlan {
  /** The master grid's rate: the top size's frames a second. */
  masterRate: number;
  /** Ticks a second of the clock every size shares: the master rate times 1,000, so every frame is whole ticks. */
  timescale: number;
  /** Smallest first. */
  steps: PlannedStep[];
}

/** Why a source cannot be prepared: longer than the server takes, or under 16 pixels on a side. */
export type PlanRefusal = { refused: "too-long" | "too-small" };

/** How much bigger a pack comes out than its average rate says, allowed for when checking it against the upload limit. */
const PACK_MARGIN = 1.25;

/**
 * What to encode for a source: the ladder (video-ladder.ts) for `family`, only the steps in `keep` (from
 * `chooseCodec`), each at its rate on the master grid. A step whose pack is expected to be larger than the server
 * takes in one file (`uploadLimitBytes`) is dropped. Refuses a video longer than `MAX_VIDEO_MS` or with no step left
 * ("too-long"), and a source under 16 pixels on a side ("too-small").
 */
export function encoderPlan(input: {
  source: VideoSource;
  durationMs: number;
  family: PictureFamily;
  keep: readonly number[];
  uploadLimitBytes: number;
}): EncoderPlan | PlanRefusal {
  const { durationMs, uploadLimitBytes } = input;
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error("a video plays for some time");
  }
  if (!Number.isFinite(uploadLimitBytes) || uploadLimitBytes <= 0) {
    throw new Error("the upload limit is above nothing");
  }
  if (durationMs > MAX_VIDEO_MS) return { refused: "too-long" };
  let ladder: LadderStep[];
  try {
    ladder = ladderFor(input.source, input.family);
  } catch {
    return { refused: "too-small" };
  }
  for (const i of input.keep) {
    if (!Number.isInteger(i) || i < 0 || i >= ladder.length) {
      throw new Error(`the ladder has no step ${i}`);
    }
  }
  const kept = ladder.filter(
    (step, i) =>
      input.keep.includes(i) &&
      ((step.bitsPerSecond * durationMs) / 8000) * PACK_MARGIN <=
        uploadLimitBytes,
  );
  const top = kept[kept.length - 1];
  if (!top) return { refused: "too-long" };
  const masterRate = top.framesPerSecond;
  if (!Number.isSafeInteger(masterRate)) {
    throw new Error("the source's rate is a whole number: snap it first");
  }
  const timescale = masterRate * 1000;
  const steps = kept.map((step) => {
    const framesPerSecond = stepRate(masterRate, step.framesPerSecond);
    const shaped = { ...step, framesPerSecond };
    return {
      ...shaped,
      codecString: codecStringFor(input.family, shaped),
      frameTicks: timescale / framesPerSecond,
      takeEvery: masterRate / framesPerSecond,
    };
  });
  return { masterRate, timescale, steps };
}

/**
 * Which master-grid frames are due when a source frame is presented. The source is read by playing it, so its frames
 * arrive at their own moments and some may be dropped; the grid is fixed at `fps` frames a second. At a presented
 * frame with media time `mediaTimeSec`, grid frames `nextIndex` up to (not including) the number returned are due:
 * the first index i with i / fps > mediaTimeSec + 0.5 / fps, so the last of them is this frame's own slot. Any before
 * it belonged to frames that were dropped: fill them with the picture held from before, so a dropped frame repeats the
 * picture before it. The grid never goes back and never runs past the end (`durationSec`); call once more with
 * `mediaTimeSec` at the duration when playback ends, to fill the grid to the end.
 */
export function gridFramesUpTo(input: {
  mediaTimeSec: number;
  nextIndex: number;
  fps: number;
  durationSec: number;
}): number {
  const { mediaTimeSec, nextIndex, fps, durationSec } = input;
  if (!Number.isSafeInteger(nextIndex) || nextIndex < 0) {
    throw new Error("the next grid frame is a whole number");
  }
  if (!(fps > 0) || !(durationSec >= 0) || !Number.isFinite(mediaTimeSec)) {
    throw new Error("a grid has a rate, a length and a time");
  }
  // The first i with i / fps > t + 0.5 / fps.
  const reach = Math.floor(mediaTimeSec * fps + 0.5) + 1;
  const last = Math.ceil(durationSec * fps - 1e-9);
  return Math.max(nextIndex, Math.min(reach, last));
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/**
 * Where the master grid ends for a source of `durationSec`: the frames `gridFramesUpTo` fills by the end, rounded up to
 * a whole number of every size's frames (the least common multiple of their `takeEvery`). A size that takes every
 * k-th grid frame shows each of its frames for k grid frames, so a grid that ended between two of its frames would
 * make that size's last frame run past the others, its last segment longer, and the sizes no longer cut at the same
 * moments (`sameCuts`). The extra grid frames repeat the last picture; the sound is padded to the same length.
 */
export function gridEndFor(plan: EncoderPlan, durationSec: number): number {
  const raw = gridFramesUpTo({
    mediaTimeSec: durationSec,
    nextIndex: 0,
    fps: plan.masterRate,
    durationSec,
  });
  let whole = 1;
  for (const step of plan.steps) {
    if (!Number.isSafeInteger(step.takeEvery) || step.takeEvery < 1) {
      throw new Error("a size takes a whole number of grid frames");
    }
    whole = (whole / gcd(whole, step.takeEvery)) * step.takeEvery;
  }
  return Math.ceil(raw / whole) * whole;
}

/**
 * Sound captured while the source played is trimmed, or padded with silence, to the picture's length, so the sound
 * and the picture never differ by more than the list allows. `received` and the result count samples per channel.
 */
export function soundSamplesToKeep(
  received: number,
  pictureMs: number,
  sampleRate: number,
): { keep: number; padSilence: number } {
  if (!Number.isSafeInteger(received) || received < 0) {
    throw new Error("samples are counted in whole numbers");
  }
  if (
    !(pictureMs >= 0) ||
    !Number.isSafeInteger(sampleRate) ||
    sampleRate < 1
  ) {
    throw new Error("the picture has a length and the sound a rate");
  }
  const wanted = Math.round((pictureMs * sampleRate) / 1000);
  return {
    keep: Math.min(received, wanted),
    padSilence: Math.max(0, wanted - received),
  };
}
