/**
 * The browser's parts of a live, handed to the creator (`live-creator.ts`): the camera or the test picture, the check of
 * which picture family this browser can encode and play, and the encoder. Kept apart so the creator's state machine, with
 * everything that can go wrong in it, is tested without a browser.
 */

import type { PictureFamily } from "@creaton/core/storage/video-encode-plan.ts";
import type { LiveParts } from "./live-creator";
import { LiveEncoder } from "./live-encode";
import {
  type LiveSource,
  openCameraSource,
  openClockSource,
} from "./live-source";
import { liveStep } from "./live-step";
import { playsType } from "./playback-source";
import { VideoStop } from "./video-copy";

/** The first picture family whose encoder and player both take the size: H.264 first, then VP9. */
async function chooseFamily(
  source: LiveSource,
  lines: number,
): Promise<PictureFamily> {
  for (const family of ["avc", "vp9"] as const) {
    const step = liveStep(source, family, lines);
    let encodes = false;
    try {
      encodes =
        (
          await VideoEncoder.isConfigSupported({
            codec: step.codecString,
            width: step.width,
            height: step.height,
            bitrate: step.bitsPerSecond,
            framerate: step.framesPerSecond,
            latencyMode: "realtime",
            ...(family === "avc" ? { avc: { format: "avc" as const } } : {}),
          })
        ).supported === true;
    } catch {
      encodes = false;
    }
    if (encodes && playsType(`video/mp4; codecs="${step.codecString}"`)) {
      return family;
    }
  }
  throw new VideoStop("cannot-prepare");
}

export const browserParts: LiveParts = {
  supported: () =>
    typeof VideoEncoder !== "undefined" &&
    typeof OffscreenCanvas !== "undefined",
  openSource: (kind, signal) =>
    kind === "camera"
      ? openCameraSource(signal)
      : Promise.resolve(openClockSource()),
  chooseFamily,
  startEncoder: (input) => LiveEncoder.start(input),
};
