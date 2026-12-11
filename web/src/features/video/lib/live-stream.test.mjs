// The stream of heads and what it does when it breaks: reopen with a growing wait, stop asking after a while, and be
// started again on request. Run with: node --experimental-strip-types --test src/features/video/lib/live-stream.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  HeadStream,
  MAX_REOPENS,
  REOPEN_BASE_MS,
  REOPEN_MAX_MS,
  RESYNC_PAUSE_MS,
} from "./live-stream.ts";

/** An EventSource made of plain objects, and timers the test runs by hand. */
function made(extra = {}) {
  const streams = [];
  const timers = [];
  const events = { opened: 0, heads: [], changes: 0 };
  let resync = false;
  const stream = new HeadStream({
    url: "http://h/live/x/heads",
    onOpen: () => {
      events.opened += 1;
    },
    onHead: (text) => events.heads.push(text),
    wantsResync: () => resync,
    onChange: () => {
      events.changes += 1;
    },
    make: (url) => {
      const fake = {
        url,
        readyState: 0,
        closed: 0,
        heads: null,
        onopen: null,
        onerror: null,
        close() {
          this.closed += 1;
          this.readyState = 2;
        },
        addEventListener(_type, listener) {
          this.heads = listener;
        },
      };
      streams.push(fake);
      return fake;
    },
    schedule: (run, ms) => {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return timer;
    },
    cancel: (timer) => {
      timer.cancelled = true;
    },
    ...extra,
  });
  return {
    stream,
    streams,
    timers,
    events,
    setResync: (value) => (resync = value),
    /** The browser gave up on the newest stream (an error answer): closed, and the error event. */
    breaks() {
      const newest = streams.at(-1);
      newest.readyState = 2;
      newest.onerror({});
    },
    /** Runs the newest timer that has not run or been cancelled. */
    fire() {
      const timer = timers.filter((t) => !t.cancelled && !t.ran).at(-1);
      timer.ran = true;
      timer.run();
    },
    pending: () => timers.filter((t) => !t.cancelled && !t.ran),
  };
}

test("each head is passed on, and each opening is told", () => {
  const m = made();
  m.stream.start();
  m.streams[0].onopen({});
  m.streams[0].heads({ data: "one" });
  assert.equal(m.events.opened, 1);
  assert.deepEqual(m.events.heads, ["one"]);
});

test("a stream the browser gave up on is opened again after a wait that doubles to a cap", () => {
  const m = made();
  m.stream.start();
  const waits = [];
  for (let i = 0; i < 6; i++) {
    m.breaks();
    waits.push(m.pending().at(-1).ms);
    m.fire();
  }
  assert.deepEqual(waits, [
    1000,
    2000,
    4000,
    8000,
    REOPEN_MAX_MS,
    REOPEN_MAX_MS,
  ]);
  assert.equal(REOPEN_BASE_MS, 1000);
  assert.equal(m.streams.length, 7, "a new stream each time");
});

test("a stream that is only reconnecting is left to the browser", () => {
  const m = made();
  m.stream.start();
  m.streams[0].readyState = 0;
  m.streams[0].onerror({});
  assert.equal(m.pending().length, 0);
  assert.equal(m.streams.length, 1);
});

test("a stream that opens starts the waits again from the first", () => {
  const m = made();
  m.stream.start();
  m.breaks();
  m.fire();
  m.breaks();
  m.fire();
  assert.equal(m.timers.at(-1).ms, 2000);
  m.streams.at(-1).onopen({});
  m.breaks();
  assert.equal(m.pending().at(-1).ms, 1000);
});

test("after the most tries in a row it stops asking and says so, and 'back to live' starts it again", () => {
  const m = made();
  m.stream.start();
  for (let i = 0; i < MAX_REOPENS; i++) {
    m.breaks();
    m.fire();
  }
  assert.equal(m.stream.gaveUp, false);
  const changes = m.events.changes;
  m.breaks();
  assert.equal(m.stream.gaveUp, true);
  assert.equal(m.pending().length, 0, "nothing more is scheduled");
  assert.equal(m.events.changes, changes + 1);
  const opened = m.streams.length;
  m.stream.revive();
  assert.equal(m.stream.gaveUp, false);
  assert.equal(m.streams.length, opened + 1, "a stream is asked for again");
  // Revived, it has the full number of tries again.
  for (let i = 0; i < MAX_REOPENS; i++) {
    m.breaks();
    m.fire();
  }
  assert.equal(m.stream.gaveUp, false);
  // Reviving a stream that did not give up changes nothing.
  m.stream.revive();
  assert.equal(m.streams.length, opened + 1 + MAX_REOPENS);
});

test("a head that went missing closes the stream and opens it again after the pause, once", () => {
  const m = made();
  m.stream.start();
  m.setResync(true);
  m.streams[0].heads({ data: "skipped" });
  m.streams[0].heads({ data: "another" });
  assert.equal(m.streams[0].closed, 1);
  assert.equal(m.pending().length, 1, "one wait, not one for each head");
  assert.equal(m.pending()[0].ms, RESYNC_PAUSE_MS);
  m.setResync(false);
  m.fire();
  assert.equal(m.streams.length, 2);
});

test("a stopped stream asks for nothing: its timer is cancelled and later events are ignored", () => {
  const m = made();
  m.stream.start();
  m.breaks();
  const timer = m.pending()[0];
  m.stream.stop();
  assert.equal(timer.cancelled, true);
  const old = m.streams[0];
  old.onerror({});
  old.heads({ data: "late" });
  assert.deepEqual(m.events.heads, []);
  assert.equal(m.streams.length, 1);
  m.stream.revive();
  assert.equal(m.streams.length, 1);
});

test("an event from a stream already replaced is ignored", () => {
  const m = made();
  m.stream.start();
  m.setResync(true);
  m.streams[0].heads({ data: "skipped" });
  m.setResync(false);
  m.fire();
  m.streams[0].heads({ data: "from the old stream" });
  assert.deepEqual(m.events.heads, ["skipped"]);
});

test("an error that arrives while a reopening is already waiting does not stack another or use up a try", () => {
  const m = made();
  m.stream.start();
  m.breaks();
  assert.equal(m.pending().length, 1);
  const first = m.pending()[0];
  // The same stream complains again before the wait is over.
  m.streams[0].onerror({});
  assert.equal(m.pending().length, 1);
  m.fire();
  m.breaks();
  assert.equal(first.ms, 1000);
  assert.equal(m.pending().at(-1).ms, 2000, "the second try, not the third");
});

test("a wait that was already running when the stream was stopped opens nothing", () => {
  const m = made();
  m.stream.start();
  m.breaks();
  const late = m.pending()[0];
  m.stream.stop();
  late.run();
  assert.equal(m.streams.length, 1);
});
