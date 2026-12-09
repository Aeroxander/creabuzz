/**
 * What this browser can make and play, asked once per video: for every size of the ladder, in each picture family,
 * whether its encoder can make it and its player can play it; and the same for the sound. The rules that turn the
 * answers into a plan live in core (`video-encode-plan.ts`); this only asks.
 */

import { UPLOAD_LIMITS } from "@creaton/core/client/upload-limits.ts";
import {
  chooseCodec,
  chooseSoundCodec,
  codecStringFor,
  type EncoderPlan,
  encoderPlan,
  MAX_VIDEO_MS,
  type PictureFamily,
  SOUND_CODEC_STRING,
  type SoundFamily,
  type StepSupport,
} from "@creaton/core/storage/video-encode-plan.ts";
import { ladderFor } from "@creaton/core/storage/video-ladder.ts";
import { playbackSource, playsType } from "./playback-source";
import { VideoStop } from "./video-copy";

/** The sound's fixed shape: what the capture gives and the encoder is asked for. */
export const SOUND_RATE = 48_000;
export const SOUND_CHANNELS = 2;
export const SOUND_BITS = 128_000;

export interface SoundChoice {
  codec: SoundFamily;
  codecString: string;
}

export interface VideoChoice {
  family: PictureFamily;
  plan: EncoderPlan;
  sound: SoundChoice | null;
}

/** Throws "cannot-prepare" when the browser has none of the tools a video is prepared with. */
export function assertCanPrepare(): void {
  if (
    typeof VideoEncoder === "undefined" ||
    typeof VideoFrame === "undefined" ||
    typeof OffscreenCanvas === "undefined" ||
    playbackSource() === null
  ) {
    throw new VideoStop("cannot-prepare");
  }
}

async function encoderTakes(config: VideoEncoderConfig): Promise<boolean> {
  try {
    return (await VideoEncoder.isConfigSupported(config)).supported === true;
  } catch {
    return false;
  }
}

async function soundEncoderTakes(config: AudioEncoderConfig): Promise<boolean> {
  if (typeof AudioEncoder === "undefined") return false;
  try {
    return (await AudioEncoder.isConfigSupported(config)).supported === true;
  } catch {
    return false;
  }
}

/** The same answer the player in a post gets: an iPhone's managed source counts. */
const playerTakes = (type: string): boolean => playsType(type);

/** The sound codec to use, or null: the video then has no sound. */
async function chooseSound(): Promise<SoundChoice | null> {
  const asked = await Promise.all(
    (["aac", "opus"] as const).map(async (codec) => {
      const codecString = SOUND_CODEC_STRING[codec];
      return {
        codec,
        codecString,
        encoderOk: await soundEncoderTakes({
          codec: codecString,
          sampleRate: SOUND_RATE,
          numberOfChannels: SOUND_CHANNELS,
          bitrate: SOUND_BITS,
        }),
        playerOk: playerTakes(`audio/mp4; codecs="${codecString}"`),
      };
    }),
  );
  const chosen = chooseSoundCodec(asked);
  return chosen
    ? { codec: chosen.codec, codecString: chosen.codecString }
    : null;
}

/**
 * The plan for this source in this browser. Throws "too-long" for a video longer than the server takes,
 * "cannot-read" for one too small to be a video, and "cannot-prepare" when no family can make any size.
 */
export async function chooseVideo(source: {
  width: number;
  height: number;
  frameRate: number;
  durationMs: number;
}): Promise<VideoChoice> {
  const shape = {
    width: source.width,
    height: source.height,
    framesPerSecond: source.frameRate,
  };
  let candidates: { family: PictureFamily; steps: StepSupport[] }[];
  try {
    candidates = await Promise.all(
      (["avc", "vp9"] as const).map(async (family) => ({
        family,
        steps: await Promise.all(
          ladderFor(shape, family).map(async (step) => {
            let codec: string;
            try {
              codec = codecStringFor(family, step);
            } catch {
              return { encoderOk: false, playerOk: false };
            }
            return {
              encoderOk: await encoderTakes({
                codec,
                width: step.width,
                height: step.height,
                bitrate: step.bitsPerSecond,
                framerate: step.framesPerSecond,
                ...(family === "avc" ? { avc: { format: "avc" } } : {}),
              }),
              playerOk: playerTakes(`video/mp4; codecs="${codec}"`),
            };
          }),
        ),
      })),
    );
  } catch {
    // The ladder refuses a source under 16 pixels on a side.
    throw new VideoStop("cannot-read");
  }
  const codec = chooseCodec(candidates);
  if (!codec) throw new VideoStop("cannot-prepare");
  const plan = encoderPlan({
    source: shape,
    durationMs: source.durationMs,
    family: codec.family,
    keep: codec.keep,
    uploadLimitBytes: UPLOAD_LIMITS.video,
  });
  if ("refused" in plan) {
    // "too-long" also stands for every size being over the server's file limit.
    throw new VideoStop(
      plan.refused === "too-small"
        ? "cannot-read"
        : source.durationMs > MAX_VIDEO_MS
          ? "too-long"
          : "too-big",
    );
  }
  return { family: codec.family, plan, sound: await chooseSound() };
}
