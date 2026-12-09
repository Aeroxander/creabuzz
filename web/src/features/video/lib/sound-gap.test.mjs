import assert from "node:assert/strict";
import test from "node:test";

import { GAP_LIMIT, HoldEdges } from "./sound-gap.ts";

/** A stereo block of `n` samples: `sound` gives each sample (the same on both channels). */
const block = (n, sound) => {
  const one = Float32Array.from({ length: n }, (_, i) => sound(i));
  return [one, one.slice()];
};
const tone = (i) => Math.sin(i / 7) * 0.3 + 0.001;
const quiet = () => 0;
/** The samples kept, as [from, to], or null for none. */
const kept = (keep) => (keep.to > keep.from ? [keep.from, keep.to] : null);

test("with no hold, every sample is kept", () => {
  const edges = new HoldEdges();
  assert.deepEqual(kept(edges.keep(block(2048, tone), 2048, 0)), [0, 2048]);
  // A real sample that is exactly zero in the middle of sound is sound.
  assert.deepEqual(kept(edges.keep(block(2048, quiet), 2048, 2048)), [0, 2048]);
});

test("a hold keeps the sound up to the pause, drops the paused silence, and starts again at the first real sample", () => {
  const edges = new HoldEdges();
  edges.held();
  // The block being filled when the video paused: 640 real samples, then the paused video's zeros.
  assert.deepEqual(
    kept(
      edges.keep(
        block(2048, (i) => (i < 640 ? tone(i) : 0)),
        2048,
        640,
      ),
    ),
    [0, 640],
  );
  // While paused: nothing.
  assert.deepEqual(kept(edges.keep(block(2048, quiet), 2048, 640)), null);
  edges.resumed(640);
  // Playing again: the zeros before the sound comes back are dropped, the rest kept.
  assert.deepEqual(
    kept(
      edges.keep(
        block(2048, (i) => (i < 768 ? 0 : tone(i))),
        2048,
        640,
      ),
    ),
    [768, 2048],
  );
  // And after that, everything again.
  assert.deepEqual(
    kept(
      edges.keep(
        block(2048, (i) => (i % 2 ? tone(i) : 0)),
        2048,
        2048,
      ),
    ),
    [0, 2048],
  );
});

test("a slow start after a hold drops all of the paused silence, however many zeros arrive before the sound", () => {
  const edges = new HoldEdges();
  edges.held();
  edges.resumed(48_000);
  // A busy page: the video has not moved yet, and far more than the limit of zeros comes first.
  let dropped = 0;
  for (let i = 0; i < 20; i++) {
    const keep = edges.keep(block(1024, quiet), 1024, 48_000);
    dropped += 1024 - (keep.to - keep.from);
  }
  assert.ok(20 * 1024 > GAP_LIMIT);
  assert.equal(dropped, 20 * 1024, "no paused silence was kept");
  assert.deepEqual(
    kept(edges.keep(block(1024, tone), 1024, 48_000)),
    [0, 1024],
  );
});

test("a source silent across a hold loses no more than the limit once the video plays on", () => {
  const edges = new HoldEdges();
  edges.held();
  edges.resumed(0);
  let dropped = 0;
  for (let i = 0; i < 10; i++) {
    const keep = edges.keep(block(1024, quiet), 1024, i * 1024);
    dropped += 1024 - (keep.to - keep.from);
  }
  assert.ok(dropped <= GAP_LIMIT + 1024, `${dropped}`);
  assert.ok(dropped > 0);
});
