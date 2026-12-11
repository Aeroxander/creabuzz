// The pace of a live's picture: which frames are due, and when the live cannot go on, with which cause.
// Run with: node --experimental-strip-types --test src/features/video/lib/live-pace.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_LATE_FRAMES,
  MAX_STALL_MS,
  PictureLost,
  planTick,
} from "./live-pace.ts";

const plan = (change) =>
  planTick({
    due: 1,
    next: 0,
    framesPerSecond: 30,
    queued: 0,
    sourceEnded: false,
    ...change,
  });

test("a frame that is due is made, and nothing is made when none is", () => {
  assert.deepEqual(plan({}), { kind: "frames", count: 1 });
  assert.deepEqual(plan({ due: 5, next: 5 }), { kind: "idle" });
  assert.deepEqual(plan({ due: 4, next: 5 }), { kind: "idle" });
});

test("a tick a little late makes every frame that is due, repeating the picture", () => {
  assert.deepEqual(plan({ due: 11, next: 3 }), { kind: "frames", count: 8 });
});

test("a tick late by 45 frames (a second and a half) is caught up and not ended, and never as the encoder's fault", () => {
  const late = plan({ due: 46, next: 1 });
  assert.equal(late.kind, "frames");
  // The encoder's queue is not asked to hold more than fits: the rest is made as it drains.
  assert.equal(late.count, MAX_LATE_FRAMES);
  assert.deepEqual(plan({ due: 46, next: 1 + MAX_LATE_FRAMES, queued: 5 }), {
    kind: "frames",
    count: 15,
  });
});

test("the queue is not handed more than it holds, and a full queue is waited for", () => {
  assert.deepEqual(plan({ due: 10, next: 0, queued: 25 }), {
    kind: "frames",
    count: MAX_LATE_FRAMES - 25,
  });
  assert.deepEqual(plan({ due: 3, next: 0, queued: MAX_LATE_FRAMES }), {
    kind: "idle",
  });
});

test("more than two seconds behind ends the live: as the page's stall, unless the encoder's queue is full", () => {
  const stalledFrames = (30 * MAX_STALL_MS) / 1000;
  // Exactly the allowance is still caught up; one frame more is a stall.
  assert.equal(plan({ due: stalledFrames, next: 0 }).kind, "frames");
  assert.deepEqual(plan({ due: stalledFrames + 1, next: 0 }), {
    kind: "fail",
    why: "stalled",
  });
  assert.deepEqual(
    plan({ due: stalledFrames + 1, next: 0, queued: MAX_LATE_FRAMES }),
    { kind: "fail", why: "encoder" },
  );
  // Behind for the same time with a queue that has room is the page, whatever the queue holds below the limit.
  assert.deepEqual(
    plan({ due: stalledFrames + 1, next: 0, queued: MAX_LATE_FRAMES - 1 }),
    { kind: "fail", why: "stalled" },
  );
});

test("the stall allowance follows the frame rate", () => {
  assert.equal(plan({ due: 60, next: 0, framesPerSecond: 30 }).kind, "frames");
  assert.equal(plan({ due: 61, next: 0, framesPerSecond: 30 }).kind, "fail");
  assert.equal(plan({ due: 30, next: 0, framesPerSecond: 15 }).kind, "frames");
  assert.equal(plan({ due: 31, next: 0, framesPerSecond: 15 }).kind, "fail");
});

test("a picture source that ended ends the live, even when no frame is due", () => {
  assert.deepEqual(plan({ sourceEnded: true }), { kind: "fail", why: "lost" });
  assert.deepEqual(plan({ due: 3, next: 3, sourceEnded: true }), {
    kind: "fail",
    why: "lost",
  });
  assert.ok(new PictureLost() instanceof Error);
});
