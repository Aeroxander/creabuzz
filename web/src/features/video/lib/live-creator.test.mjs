// The creator's side of a live, with a made-up browser: what it says and when, above all that nothing is reported as ended
// that did not end. Run with: node --experimental-strip-types --test src/features/video/lib/live-creator.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { parseHead } from "@creaton/core/storage/live-head.ts";
import { MAX_SEGMENTS } from "@creaton/core/storage/video-list.ts";
import { LiveCreator } from "./live-creator.ts";
import { LIVE_COPY, liveFailureWords } from "./live-copy.ts";
import { PictureLost } from "./live-pace.ts";
import { VideoStop } from "./video-copy.ts";

const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};

const piece = (n, ms = 1000) => ({
  number: n,
  at: (n - 1) * 1000,
  ms,
  data: Uint8Array.from({ length: 800 + n }, (_, i) => (i * 7 + n) & 0xff),
  closedAtMs: Date.now(),
});

const OPTIONS = {
  helpers: ["http://h1"],
  source: "clock",
  pieceMs: 1000,
  lines: 720,
};

/**
 * A creator over a made-up browser: a source that counts its closing, an encoder the test drives (`encoder.input` has the
 * callbacks), and a network that answers as `answer(url, init)` says, after `hold(url, init)` (a promise) when given.
 */
function made(options = {}) {
  const log = { closed: 0, chosen: 0, encoders: 0, aborted: 0, requests: [] };
  const source = {
    kind: "clock",
    width: 1280,
    height: 720,
    frameRate: 30,
    paint() {},
    ended: () => false,
    close: () => {
      log.closed += 1;
    },
  };
  const encoder = { input: null };
  const parts = {
    supported: () => options.supported ?? true,
    openSource: options.openSource ?? (async () => source),
    chooseFamily: (...a) => {
      log.chosen += 1;
      return (options.chooseFamily ?? (async () => "vp9"))(...a);
    },
    startEncoder(input) {
      log.encoders += 1;
      encoder.input = input;
      options.onStart?.(input);
      return {
        numbers: {
          frames: 0,
          repeated: 0,
          mostQueued: 0,
          pieces: 0,
          biggestPieceBytes: 0,
          totalBytes: 0,
          totalMs: 0,
        },
        stop: async () => options.onStop?.(input),
        abort: () => {
          log.aborted += 1;
        },
      };
    },
    pause: async () => {},
    fetch: async (url, init) => {
      log.requests.push({
        url: String(url),
        method: init.method,
        body: init.body,
      });
      await options.hold?.(String(url), init);
      return new Response("", {
        status: options.answer?.(String(url), init) ?? 200,
      });
    },
  };
  const creator = new LiveCreator(parts);
  return { creator, log, source, encoder };
}

/** Parses the heads the creator posted. */
function postedHeads(creator, log) {
  const { key, session } = creator.snapshot();
  return log.requests
    .filter((r) => r.url.endsWith("/head"))
    .map((r) => parseHead(r.body, key, session));
}

const isEndedHead = (init) =>
  JSON.parse(JSON.parse(String(init.body)).content).ended === true;

const init = new Uint8Array(300).fill(5);

test("a live starts, sends the opening part, each piece and a head for it, and ends with a last head", async (t) => {
  const { creator, log, encoder } = made({
    onStop: (input) => input.onPiece(piece(2)),
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  assert.equal(creator.snapshot().phase, "live");
  encoder.input.onInit(init);
  await settle();
  encoder.input.onPiece(piece(1));
  await settle();
  await creator.end();
  const state = creator.snapshot();
  assert.equal(state.phase, "ended");
  assert.equal(state.message, null);
  const heads = postedHeads(creator, log);
  assert.ok(heads.every((h) => typeof h === "object"));
  assert.equal(heads.at(-1).ended, true);
  assert.deepEqual(
    heads.at(-1).pieces.map((p) => p.n),
    [1, 2],
  );
  assert.equal(log.closed, 0, "the encoder owns the source after the start");
});

test("a failure while the last note goes out is a failure, not an end", async (t) => {
  const { creator, encoder } = made({
    answer: (url, init) =>
      url.endsWith("/head") && isEndedHead(init) ? 503 : 200,
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  await settle();
  encoder.input.onPiece(piece(1));
  await settle();
  await creator.end();
  const state = creator.snapshot();
  assert.equal(state.phase, "failed");
  assert.equal(state.message, liveFailureWords("unreachable"));
});

test("a failure while the last piece goes out is a failure, not an end", async (t) => {
  const { creator, encoder } = made({
    onStop: (input) => input.onPiece(piece(2)),
    answer: (_url, init) => {
      // The last piece's trip fails: its bytes are refused.
      return init.method === "PUT" && init.body.length === 802 ? 413 : 200;
    },
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  await settle();
  encoder.input.onPiece(piece(1));
  await settle();
  await creator.end();
  const state = creator.snapshot();
  assert.equal(state.phase, "failed");
  assert.equal(state.message, liveFailureWords("refused"));
});

test("ending while the opening part is still on its way sends it, and the pieces that waited, before the end", async (t) => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const { creator, log, encoder } = made({
    hold: (_url, init) => (init.body.length === 300 ? gate : undefined),
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  encoder.input.onPiece(piece(1));
  await settle();
  const ending = creator.end();
  await settle();
  assert.equal(
    creator.snapshot().phase,
    "ending",
    "waiting for the opening part",
  );
  release();
  await ending;
  const state = creator.snapshot();
  assert.equal(state.phase, "ended");
  const heads = postedHeads(creator, log);
  assert.equal(heads.at(-1).ended, true);
  assert.deepEqual(
    heads.at(-1).pieces.map((p) => p.n),
    [1],
    "the piece that waited was sent, not lost",
  );
  const puts = log.requests.filter((r) => r.method === "PUT");
  assert.equal(puts.length, 2, "the opening part and the piece");
});

test("ending while the opening part cannot be sent is a failure in the helper's words, never an end", async (t) => {
  let fail;
  const gate = new Promise((resolve) => (fail = resolve));
  const { creator, encoder } = made({
    hold: (_url, init) => (init.body.length === 300 ? gate : undefined),
    answer: (_url, init) => (init.body.length === 300 ? 503 : 200),
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  encoder.input.onPiece(piece(1));
  await settle();
  const ending = creator.end();
  await settle();
  fail();
  await ending;
  const state = creator.snapshot();
  assert.equal(state.phase, "failed");
  assert.equal(state.message, liveFailureWords("helper"));
});

test("pieces that close before the opening part is out are kept up to the backlog, then the live ends as too far behind", async (t) => {
  const { creator, encoder } = made({ hold: () => new Promise(() => {}) });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  for (let n = 1; n <= 4; n++) encoder.input.onPiece(piece(n));
  assert.equal(creator.snapshot().phase, "live");
  encoder.input.onPiece(piece(5));
  assert.equal(creator.snapshot().phase, "failed");
  assert.equal(creator.snapshot().message, liveFailureWords("behind"));
});

test("what the encoder fails with is said in the right words: a lost camera, a stalled page, a slow encoder", async (t) => {
  const cases = [
    [new PictureLost(), "pictureLost"],
    [new VideoStop("cannot-read"), "stalled"],
    [new VideoStop("cannot-prepare"), "encoder"],
    [new Error("something else"), "encoder"],
  ];
  for (const [error, words] of cases) {
    const { creator, encoder, log } = made();
    t.after(() => creator.dispose());
    await creator.start(OPTIONS);
    encoder.input.onFail(error);
    assert.equal(creator.snapshot().phase, "failed");
    assert.equal(creator.snapshot().message, liveFailureWords(words));
    assert.equal(
      log.aborted,
      1,
      "the encoder, and with it the camera, is let go",
    );
  }
});

test("an encoder that fails while it is being started ends the live once, and it is not started over the failure", async (t) => {
  const { creator, log } = made({
    onStart: (input) => input.onFail(new PictureLost()),
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  assert.equal(creator.snapshot().phase, "failed");
  assert.equal(creator.snapshot().message, liveFailureWords("pictureLost"));
  assert.equal(log.aborted, 1);
});

test("a page that goes away while the picture family is being chosen leaves nothing running", async (t) => {
  const set = [];
  const cleared = [];
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  globalThis.setInterval = (...a) => {
    const id = realSet(...a);
    set.push(id);
    return id;
  };
  globalThis.clearInterval = (id) => {
    cleared.push(id);
    return realClear(id);
  };
  t.after(() => {
    globalThis.setInterval = realSet;
    globalThis.clearInterval = realClear;
  });
  let choose;
  const { creator, log } = made({
    chooseFamily: () => new Promise((resolve) => (choose = resolve)),
  });
  const starting = creator.start(OPTIONS);
  await settle();
  creator.dispose();
  choose("vp9");
  await starting;
  assert.equal(log.closed, 1, "the camera that was opened is closed");
  assert.equal(log.encoders, 0, "no encoder was started");
  assert.deepEqual(
    set.filter((id) => !cleared.includes(id)),
    [],
    "no timer is left running",
  );
  assert.equal(log.requests.length, 0);
});

test("a page that goes away while the camera is being asked for closes it when it comes", async (t) => {
  let give;
  const { creator, log, source } = made({
    openSource: () => new Promise((resolve) => (give = resolve)),
  });
  t.after(() => creator.dispose());
  const starting = creator.start(OPTIONS);
  await settle();
  creator.dispose();
  give(source);
  await starting;
  assert.equal(log.closed, 1);
  assert.equal(log.chosen, 0, "nothing more is asked of a source that is gone");
  assert.equal(log.encoders, 0);
});

test("a camera that fails to open after the page went away is not a failure to show, and the creator is idle and usable", async (t) => {
  let refuse;
  const { creator, log } = made({
    openSource: () => new Promise((_, reject) => (refuse = reject)),
  });
  t.after(() => creator.dispose());
  const starting = creator.start(OPTIONS);
  await settle();
  creator.dispose();
  refuse(new DOMException("aborted", "AbortError"));
  await starting;
  assert.equal(creator.snapshot().phase, "idle");
  assert.equal(creator.snapshot().message, null);
  assert.equal(log.encoders, 0);
});

test("a browser that cannot encode says so and starts nothing", async (t) => {
  const { creator, log } = made({ supported: false });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  assert.equal(creator.snapshot().phase, "failed");
  assert.equal(creator.snapshot().message, liveFailureWords("noEncoder"));
  assert.equal(log.encoders, 0);
});

test("a live near the most pieces a live can have ends by itself, cleanly, with its last piece and last note", async (t) => {
  const { creator, log, encoder } = made({
    onStop: (input) => input.onPiece(piece(MAX_SEGMENTS)),
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  await settle();
  // Plenty of room: the live goes on.
  encoder.input.onPiece(piece(MAX_SEGMENTS - 3));
  await settle();
  assert.equal(creator.snapshot().phase, "live");
  encoder.input.onPiece(piece(MAX_SEGMENTS - 2));
  await settle();
  assert.equal(creator.snapshot().phase, "live", "room for two more");
  // Two more pieces could not be named: end now, while the last note still can be.
  encoder.input.onPiece(piece(MAX_SEGMENTS - 1));
  await settle();
  await settle();
  const state = creator.snapshot();
  assert.equal(state.phase, "ended");
  assert.equal(state.message, LIVE_COPY.longest);
  const heads = postedHeads(creator, log);
  assert.ok(
    heads.every((h) => typeof h === "object"),
    "every note, the last included, is one the viewers accept",
  );
  assert.equal(heads.at(-1).ended, true);
});

test("a creator that was let go of and is used again (a page that mounts twice) starts a live", async (t) => {
  const { creator, log } = made();
  t.after(() => creator.dispose());
  creator.dispose();
  await creator.start(OPTIONS);
  assert.equal(creator.snapshot().phase, "live");
  assert.equal(log.encoders, 1);
});
