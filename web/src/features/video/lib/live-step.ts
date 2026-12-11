/**
 * The size of a live's picture, from the source and the size asked for. Pure (no browser): the creator's state machine
 * and its tests use it without the encoder.
 */

import {
  codecStringFor,
  type PictureFamily,
  type PlannedStep,
} from "@creaton/core/storage/video-encode-plan.ts";
import { bitsFor } from "@creaton/core/storage/video-ladder.ts";

/** The size of a live's picture: `lines` on the shorter side, the source's shape, even sides. */
export function liveStep(
  source: { width: number; height: number; frameRate: number },
  family: PictureFamily,
  lines: number,
): PlannedStep {
  const short = Math.min(source.width, source.height);
  const scale = Math.min(1, lines / short);
  const even = (value: number) =>
    Math.max(16, Math.round((value * scale) / 2) * 2);
  const width = even(source.width);
  const height = even(source.height);
  const framesPerSecond = source.frameRate;
  return {
    lines: Math.min(width, height),
    width,
    height,
    framesPerSecond,
    bitsPerSecond: bitsFor(width, height, framesPerSecond, family),
    codecString: codecStringFor(family, { width, height, framesPerSecond }),
    // Ticks of the clock one frame lasts: the clock ticks 1000 times a frame, so every frame is whole ticks.
    frameTicks: 1000,
    takeEvery: 1,
  };
}
