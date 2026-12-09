// Which sizes a video is kept at, and how many bits a second each gets.
//
// An upload is encoded at a short ladder of sizes so that a player on a slow connection and one on a fast connection
// both get a picture that plays without stopping. The rules:
// - The standard steps are 360, 720, 1080 and 2160 lines (the shorter side, so an upright phone video counts the same
//   way as a wide one).
// - A video is never made larger than it was filmed. A source between two steps also keeps its own size as the top
//   step when it is clearly above the step below; a source above 2160 lines is brought down to 2160.
// - The smallest step plays at no more than 30 frames a second; the others keep the source's rate up to 60.
// - Bits a second grow more slowly than the number of pixels (a picture four times as large needs under three times
//   the bits), a higher frame rate gets half as much again, and a newer codec needs fewer bits for the same picture.
//
// This is only the plan. The encoding itself happens in the uploader's browser, and an operator may add a size later.

/** The standard steps, by the shorter side in pixels. */
export const LADDER_LINES = [360, 720, 1080, 2160] as const;

/** How a source's own size earns a step of its own: it must be this much above the standard step below it. */
const OWN_STEP_MARGIN = 1.1;

/** The codec families a ladder can be planned for, with the bits each needs next to H.264 for the same picture. */
export const CODEC_BITS = {
  avc: 1,
  vp9: 0.7,
  hevc: 0.65,
  av1: 0.55,
} as const;

export type CodecFamily = keyof typeof CODEC_BITS;

export interface VideoSource {
  width: number;
  height: number;
  framesPerSecond: number;
}

export interface LadderStep {
  /** The shorter side. */
  lines: number;
  width: number;
  height: number;
  framesPerSecond: number;
  bitsPerSecond: number;
}

/** The even number at or just under a value, never under 2: encoders want even sides, and a step is never larger than its source. */
function even(value: number): number {
  return Math.max(2, Math.floor((value + 1e-9) / 2) * 2);
}

/**
 * The bits a second for a picture of this size and rate. Tuned so that H.264 at 30 frames a second gets about
 * 1 million for 360 lines, 2.7 million for 720, 5 million for 1080 and 14 million for 2160, rounded to the nearest
 * 50,000.
 */
export function bitsFor(
  width: number,
  height: number,
  framesPerSecond: number,
  codec: CodecFamily = "avc",
): number {
  const at1080 = 5_000_000 / (1920 * 1080) ** 0.75;
  const rate = framesPerSecond > 30 ? 1.5 : 1;
  const bits = at1080 * (width * height) ** 0.75 * rate * CODEC_BITS[codec];
  return Math.max(50_000, Math.round(bits / 50_000) * 50_000);
}

/** The sizes to encode for a source, smallest first. Never empty; never larger than the source. */
export function ladderFor(
  source: VideoSource,
  codec: CodecFamily = "avc",
): LadderStep[] {
  const { width, height } = source;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 16 ||
    height < 16
  ) {
    throw new Error("a video is at least 16 pixels on each side");
  }
  const sourceRate =
    Number.isFinite(source.framesPerSecond) && source.framesPerSecond > 0
      ? source.framesPerSecond
      : 30;
  const short = Math.min(width, height);
  const top = LADDER_LINES[LADDER_LINES.length - 1];
  const reach = Math.min(short, top);
  const lines: number[] = LADDER_LINES.filter((step) => step <= reach);
  const below = lines[lines.length - 1] ?? 0;
  // The source's own size, when it is not a standard step and is clearly above the one below it (or below them all).
  if (reach !== below && reach >= below * OWN_STEP_MARGIN) lines.push(reach);
  return lines.map((step) => {
    const scale = step / short;
    const stepWidth = width <= height ? even(step) : even(width * scale);
    const stepHeight = width <= height ? even(height * scale) : even(step);
    const framesPerSecond = Math.min(sourceRate, step <= 360 ? 30 : 60);
    return {
      lines: Math.min(stepWidth, stepHeight),
      width: stepWidth,
      height: stepHeight,
      framesPerSecond,
      bitsPerSecond: bitsFor(stepWidth, stepHeight, framesPerSecond, codec),
    };
  });
}
