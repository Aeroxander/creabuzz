import assert from "node:assert/strict";
import test from "node:test";

import {
  draftReducer,
  IDLE_DRAFT,
  originalOffered,
  videoToPost,
  videoWorking,
} from "./draft-state.ts";

const VIDEO = {
  kind: "stored",
  ref: {
    list: { hash: "ab".repeat(32), bytes: 300 },
    listUrl: `http://example.test/media/${"ab".repeat(32)}`,
    posterUrl: null,
    width: 1280,
    height: 720,
    durationMs: 6000,
  },
};
const PROBLEM = { text: "It went wrong. Try again.", detail: null };

const run = (actions, from = IDLE_DRAFT) => actions.reduce(draftReducer, from);

test("a pick prepares, uploads and ends ready", () => {
  const draft = run([
    { type: "pick", gen: 1 },
    { type: "progress", gen: 1, percent: 40.7 },
  ]);
  assert.deepEqual(draft, { step: "preparing", gen: 1, percent: 40 });
  const uploading = run(
    [{ type: "uploading", gen: 1, done: 2, total: 7 }],
    draft,
  );
  assert.deepEqual(uploading, { step: "uploading", gen: 1, done: 2, total: 7 });
  const ready = run([{ type: "ready", gen: 1, video: VIDEO }], uploading);
  assert.equal(ready.step, "ready");
  assert.equal(videoToPost(ready), VIDEO);
});

test("a result that arrives after Cancel is dropped", () => {
  const cancelled = run([
    { type: "pick", gen: 1 },
    { type: "uploading", gen: 1, done: 3, total: 7 },
    { type: "clear", gen: 2 },
  ]);
  assert.deepEqual(cancelled, { step: "idle", gen: 2 });
  for (const late of [
    { type: "ready", gen: 1, video: VIDEO },
    { type: "failed", gen: 1, problem: PROBLEM, canPostOriginal: true },
    { type: "progress", gen: 1, percent: 90 },
    { type: "uploading", gen: 1, done: 4, total: 7 },
  ]) {
    assert.deepEqual(draftReducer(cancelled, late), cancelled);
  }
  assert.equal(
    videoToPost(run([{ type: "ready", gen: 1, video: VIDEO }], cancelled)),
    null,
  );
});

test("a result for an older pick does not land on a newer one", () => {
  const second = run([
    { type: "pick", gen: 1 },
    { type: "pick", gen: 2 },
    { type: "progress", gen: 2, percent: 10 },
  ]);
  assert.deepEqual(
    draftReducer(second, { type: "ready", gen: 1, video: VIDEO }),
    second,
  );
  assert.deepEqual(
    draftReducer(second, { type: "progress", gen: 1, percent: 80 }),
    second,
  );
  // An older pick or clear arriving late never goes back.
  assert.deepEqual(draftReducer(second, { type: "pick", gen: 1 }), second);
  assert.deepEqual(draftReducer(second, { type: "clear", gen: 2 }), second);
});

test("a ready or idle draft is not moved by results", () => {
  const ready = run([
    { type: "pick", gen: 1 },
    { type: "ready", gen: 1, video: VIDEO },
  ]);
  assert.deepEqual(
    draftReducer(ready, {
      type: "failed",
      gen: 1,
      problem: PROBLEM,
      canPostOriginal: false,
    }),
    ready,
  );
  assert.deepEqual(
    draftReducer(IDLE_DRAFT, { type: "ready", gen: 0, video: VIDEO }),
    IDLE_DRAFT,
  );
});

test("posting the original is possible only when it was offered", () => {
  const offered = run([
    { type: "pick", gen: 1 },
    { type: "failed", gen: 1, problem: PROBLEM, canPostOriginal: true },
    { type: "postOriginal", gen: 1 },
  ]);
  assert.deepEqual(offered, {
    step: "postingOriginal",
    gen: 1,
    done: 0,
    total: 1,
  });
  assert.equal(videoWorking(offered), true);
  const notOffered = run([
    { type: "pick", gen: 1 },
    { type: "failed", gen: 1, problem: PROBLEM, canPostOriginal: false },
  ]);
  assert.deepEqual(
    draftReducer(notOffered, { type: "postOriginal", gen: 1 }),
    notOffered,
  );
});

test("the post waits while the video is worked on, and carries it only when ready", () => {
  const states = [
    IDLE_DRAFT,
    { step: "preparing", gen: 1, percent: 3 },
    { step: "uploading", gen: 1, done: 0, total: 5 },
    { step: "postingOriginal", gen: 1, done: 0, total: 1 },
    {
      step: "failed",
      gen: 1,
      problem: PROBLEM,
      canPostOriginal: false,
      retryUpload: false,
    },
    { step: "ready", gen: 1, video: VIDEO },
  ];
  assert.deepEqual(states.map(videoWorking), [
    false,
    true,
    true,
    true,
    false,
    false,
  ]);
  assert.deepEqual(
    states.map((s) => videoToPost(s) !== null),
    [false, false, false, false, false, true],
  );
});

test("the original is offered only for an MP4 within the server's video limit", () => {
  assert.equal(originalOffered({ type: "video/mp4", size: 1000 }), true);
  assert.equal(
    originalOffered({ type: "video/mp4", size: 500 * 1024 * 1024 }),
    true,
  );
  assert.equal(
    originalOffered({ type: "video/mp4", size: 500 * 1024 * 1024 + 1 }),
    false,
  );
  assert.equal(originalOffered({ type: "video/webm", size: 1000 }), false);
  assert.equal(originalOffered({ type: "video/quicktime", size: 1000 }), false);
  assert.equal(originalOffered({ type: "", size: 1000 }), false);
});

test("an upload that failed may be sent again, without preparing again; a failed preparation may not", () => {
  const uploadFailed = run([
    { type: "pick", gen: 1 },
    { type: "uploading", gen: 1, done: 3, total: 9 },
    {
      type: "failed",
      gen: 1,
      problem: PROBLEM,
      canPostOriginal: false,
      retryUpload: true,
    },
  ]);
  assert.equal(uploadFailed.retryUpload, true);
  assert.deepEqual(
    draftReducer(uploadFailed, { type: "retryUpload", gen: 1 }),
    {
      step: "uploading",
      gen: 1,
      done: 0,
      total: 1,
    },
  );
  // A stale generation changes nothing.
  assert.equal(
    draftReducer(uploadFailed, { type: "retryUpload", gen: 0 }),
    uploadFailed,
  );
  // A failure while preparing has nothing prepared to send, whatever the failure says.
  const prepareFailed = run([
    { type: "pick", gen: 1 },
    {
      type: "failed",
      gen: 1,
      problem: PROBLEM,
      canPostOriginal: false,
      retryUpload: true,
    },
  ]);
  assert.equal(prepareFailed.retryUpload, false);
  assert.equal(
    draftReducer(prepareFailed, { type: "retryUpload", gen: 1 }),
    prepareFailed,
  );
});
