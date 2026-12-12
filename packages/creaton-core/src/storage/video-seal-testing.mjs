// A small private video for the sealing tests: INVENTED frames (not real video), built twice from the same frames, once
// public and once sealed, so a test can compare what a player opens with what the uploader had.
import { joinPieces } from "./file-pieces.ts";
import { buildSealedVideo } from "./video-build-sealed.ts";
import { buildVideo, SegmentClock, segmentTicks } from "./video-build.ts";
import { bytesOf } from "./video-testing.mjs";

export const CLOCK = 30_000;
export const PLAN = "mia";
export const PERIOD = 7;

/** A key of a single repeated byte: tests only. */
export const keyOf = (byte) => new Uint8Array(32).fill(byte);

/** Frames as an encoder gives them when asked for a standalone frame wherever a `SegmentClock` says. */
export function frames(durations, bytes, seed) {
  const clock = new SegmentClock(segmentTicks(CLOCK));
  return durations.map((duration, i) => ({
    data: bytesOf(bytes, seed + i),
    duration,
    key: clock.next(duration),
  }));
}

const picture = (width, height, list) => ({
  track: {
    codec: "vp9",
    codecString: "vp09.00.31.08",
    width,
    height,
    timescale: CLOCK,
  },
  framesPerSecond: 30,
  frames: list,
});

/** Ten seconds at 30 frames a second: three segments (4, 4 and 2 seconds), in two sizes, with sound. */
export function input() {
  const ten = Array.from({ length: 300 }, () => 1000);
  return {
    sizes: [
      picture(1280, 720, frames(ten, 900, 40)),
      picture(640, 360, frames(ten, 300, 1)),
    ],
    sound: {
      track: { codec: "opus", channels: 2, sampleRate: 48_000 },
      packets: Array.from({ length: 500 }, (_, i) => ({
        data: bytesOf(120, 200 + i),
        duration: 960,
        key: false,
      })),
    },
  };
}

/** The files of a built video by hash, each as one run of bytes. */
export const filesByHash = (built) =>
  new Map(built.files.map((file) => [file.part.hash, joinPieces(file.pieces)]));

/** The same frames, public and sealed under `periodKey`. */
export async function pair({
  periodKey = keyOf(9),
  plan = PLAN,
  period = PERIOD,
  item,
  clearSegments = 0,
  random,
} = {}) {
  const publicVideo = buildVideo(input());
  const sealedVideo = await buildSealedVideo({
    ...input(),
    seal: { plan, period, item, periodKey, clearSegments, random },
  });
  return { publicVideo, sealedVideo, periodKey };
}

/** The segments of a built video's track: its pack's pieces after the opening part. */
export function segmentsOf(built, track) {
  const pack = built.files.find(
    (file) => file.what === "pack" && file.track === track,
  );
  return pack.pieces.slice(1);
}
