// A private video of nine seconds as `encodeVideo` hands it over (two sizes and a sound, sealed, the key lock not made yet), made
// of invented frames with the real packers and the real sealer: what the tests of finishing a video and of putting it up for
// sale start from. Not a test file.

import {
  PackWriter,
  SegmentClock,
  segmentTicks,
} from "@creaton/core/storage/video-build.ts";
import { pictureInit, soundInit } from "@creaton/core/storage/video-mux.ts";
import { Sealing } from "@creaton/core/storage/video-sealing.ts";
import { bytesOf } from "@creaton/core/storage/video-testing.mjs";

const TIMESCALE = 30_000;

/** What `encodeVideo` hands over for a private video of 9 seconds (three pieces), written the way it writes them. */
export async function sealedEncoded({
  clearSegments = 1,
  withSound = true,
  soundSlot = withSound,
} = {}) {
  const sealing = new Sealing({ clearSegments });
  const clock = new SegmentClock(segmentTicks(TIMESCALE));
  const shapes = [
    { width: 640, height: 360 },
    { width: 1280, height: 720 },
  ];
  const writers = shapes.map(
    (shape) =>
      new PackWriter({
        init: pictureInit({
          codec: "vp9",
          codecString: "vp09.00.31.08",
          ...shape,
          timescale: TIMESCALE,
        }),
        timescale: TIMESCALE,
        kind: "picture",
        sealer: sealing.track(),
      }),
  );
  const soundWriter = soundSlot
    ? new PackWriter({
        init: soundInit({ codec: "opus", channels: 2, sampleRate: 48_000 }),
        timescale: 48_000,
        kind: "sound",
        sealer: sealing.track(),
      })
    : null;
  const blobs = shapes.map(() => []);
  for (let i = 0; i < 270; i++) {
    const key = clock.next(1000);
    for (const [s, writer] of writers.entries()) {
      const segment = await writer.addSealed({
        data: bytesOf(40, i * 3 + s),
        duration: 1000,
        key,
      });
      if (segment) blobs[s].push(new Blob([segment.data]));
    }
  }
  const sizes = [];
  for (const [s, writer] of writers.entries()) {
    const { last, written } = await writer.finishSealed();
    blobs[s].push(new Blob([last.data]));
    sizes.push({
      codecString: "vp09.00.31.08",
      ...shapes[s],
      framesPerSecond: 30,
      written,
      blobs: blobs[s],
    });
  }
  let sound = null;
  if (soundWriter && withSound) {
    const soundBlobs = [];
    for (let i = 0; i < 450; i++) {
      const segment = await soundWriter.addSealed({
        data: bytesOf(30, 100 + i),
        duration: 960,
        key: true,
      });
      if (segment) soundBlobs.push(new Blob([segment.data]));
    }
    const { last, written } = await soundWriter.finishSealed();
    soundBlobs.push(new Blob([last.data]));
    sound = { codecString: "opus", written, blobs: soundBlobs };
  }
  return {
    sizes,
    sound,
    poster: new Blob([bytesOf(500, 9)], { type: "image/jpeg" }),
    sealing: { sealing, soundSlot },
  };
}
