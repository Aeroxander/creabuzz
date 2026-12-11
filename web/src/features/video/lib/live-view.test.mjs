// The viewer's side of a live on the server: whose word ends a live, what the snapshot may and may not do, and how often
// it is asked for. The browser's player is made up; the server's socket and network are driven by the test.
// Run with: node --experimental-strip-types --test src/features/video/lib/live-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure";

import { MadeUpLive } from "@creaton/core/storage/live-testing.mjs";
import {
  LiveWatcher,
  playedOut,
  showsLockNote,
  watchBlocker,
} from "./live-view.ts";

const relaySecret = generateSecretKey();
const relayKey = getPublicKey(relaySecret);

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

// What the watcher needs of a browser, made up once.
globalThis.OffscreenCanvas = class {
  width = 1;
  height = 1;
  getContext() {
    return null;
  }
};
globalThis.MediaSource = class {
  static isTypeSupported() {
    return true;
  }
  readyState = "closed";
};
URL.createObjectURL = () => "blob:made-up";
URL.revokeObjectURL = () => {};

function fakeVideo() {
  const video = {
    paused: true,
    ended: false,
    readyState: 0,
    currentTime: 0,
    buffered: { length: 0 },
    pausedCalls: 0,
    muted: false,
    src: "",
    pause() {
      video.pausedCalls += 1;
    },
    removeAttribute() {},
    load() {},
    play: async () => {},
  };
  return video;
}

function endedNote(session, by, secret = relaySecret) {
  return finalizeEvent(
    {
      kind: 24400,
      created_at: 1_800_000_000,
      tags: [["d", session]],
      content: JSON.stringify({ v: 1, session, by }),
    },
    secret,
  );
}

/**
 * A watcher on the server over a made-up socket and network. `snapshot(init, n)` answers the snapshot request (the nth);
 * every other address is a piece, served from the made-up live.
 */
function watching(
  t,
  { snapshot = () => new Response("", { status: 304 }) } = {},
) {
  t.mock.timers.enable({
    apis: ["setInterval", "setTimeout", "Date"],
    now: 1_800_000_000_000,
  });
  const live = new MadeUpLive();
  const requests = [];
  const sockets = [];
  let closedSockets = 0;
  const server = {
    base: "http://relay",
    wsUrl: "ws://relay",
    relayKey,
    authorize: async () => "Nostr made-up",
    subscribe: (_url, filter, callbacks) => {
      sockets.push({ filter, ...callbacks });
      return () => {
        closedSockets += 1;
      };
    },
  };
  const snapshotUrl = `http://relay/api/live/${live.session}`;
  const fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    if (String(url) === snapshotUrl) {
      return snapshot(
        init,
        requests.filter((r) => r.url === snapshotUrl).length,
      );
    }
    const hash = String(url).split("/").pop();
    const held = live.files.get(hash);
    return held ? new Response(held) : new Response("", { status: 404 });
  };
  const video = fakeVideo();
  const watcher = new LiveWatcher({
    helpers: [],
    server,
    session: live.session,
    key: live.key,
    video,
    onChange: () => {},
    fetch,
  });
  watcher.start();
  t.after(() => watcher.stop());
  return {
    watcher,
    live,
    video,
    sockets,
    closedSockets: () => closedSockets,
    snapshots: () => requests.filter((r) => r.url === snapshotUrl),
    snapshotUrl,
  };
}

const tick = async (t, ms) => {
  // In steps of a second: a request that is being answered cannot finish inside one big step of the made-up clock.
  for (let left = ms; left > 0; left -= 1_000) {
    t.mock.timers.tick(Math.min(1_000, left));
    await settle();
  }
};

const json = (body, headers = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers });

test("a watch needs a server or a helper to take heads from", () => {
  assert.throws(
    () =>
      new LiveWatcher({
        helpers: [],
        session: "live-test-0001",
        key: "a".repeat(64),
        video: fakeVideo(),
        onChange: () => {},
      }),
    /server or a helper/,
  );
});

test("only a note signed by the server's own key ends a live, and only one for this live", async (t) => {
  const w = watching(t);
  const { session } = w.live;
  w.sockets[0].onEvent(endedNote(session, "moderator", generateSecretKey()));
  w.sockets[0].onEvent(endedNote("live-other-0001", "moderator"));
  await settle();
  assert.equal(w.watcher.view().endedBy, null);
  assert.notEqual(w.watcher.view().status, "ended");
  assert.equal(w.video.pausedCalls, 0);
  w.sockets[0].onEvent(endedNote(session, "moderator"));
  await settle();
  assert.equal(w.watcher.view().endedBy, "moderator");
  assert.equal(w.watcher.view().status, "ended");
  assert.ok(w.video.pausedCalls >= 1, "a withdrawn live pauses the picture");
});

test("a snapshot can end a live for the viewer but never keep one going, and the creator's own end is not taken on its word", async (t) => {
  let answer = { state: "ended", endedBy: "creator", head: null };
  const w = watching(t, { snapshot: () => json(answer, { etag: '"a"' }) });
  w.sockets[0].onStatus("open");
  await tick(t, 300);
  assert.equal(w.snapshots().length, 1);
  assert.notEqual(
    w.watcher.view().status,
    "ended",
    "the creator's end comes signed, in the last head",
  );
  assert.equal(w.watcher.view().endedBy, null);
  answer = { state: "ended", endedBy: "moderator", head: null };
  await tick(t, 1_200);
  assert.equal(w.watcher.view().status, "ended");
  assert.equal(w.watcher.view().endedBy, "moderator");
});

test("what the server says to a snapshot: gone ends it, not a member is refused, never heard of is missing", async (t) => {
  const cases = [
    [410, { endedBy: null, status: "ended", refused: false, missing: false }],
    [403, { endedBy: null, status: "waiting", refused: true, missing: false }],
    [404, { endedBy: null, status: "waiting", refused: false, missing: true }],
  ];
  for (const [code, want] of cases) {
    const w = watching(t, {
      snapshot: () => new Response("", { status: code }),
    });
    w.sockets[0].onStatus("open");
    await tick(t, 300);
    const view = w.watcher.view();
    assert.equal(view.status, want.status, String(code));
    assert.equal(view.endedBy, want.endedBy, String(code));
    assert.equal(view.refused, want.refused, String(code));
    assert.equal(view.missing, want.missing, String(code));
    w.watcher.stop();
    t.mock.timers.reset();
  }
});

test("a live this viewer was watching that the server has forgotten is over, not missing", async (t) => {
  const w = watching(t, { snapshot: () => new Response("", { status: 404 }) });
  w.sockets[0].onEvent(JSON.parse(w.live.next()));
  await settle();
  w.sockets[0].onStatus("open");
  await tick(t, 300);
  const view = w.watcher.view();
  assert.equal(view.status, "ended");
  assert.equal(view.missing, false);
  assert.equal(view.refused, false);
});

test("a socket the server refuses says so, and nothing more is asked of the server", async (t) => {
  const w = watching(t);
  w.sockets[0].onStatus("refused");
  assert.equal(w.watcher.view().refused, true);
  await tick(t, 120_000);
  assert.equal(w.snapshots().length, 0);
});

test("the snapshot is asked for after the socket opens, never before it", async (t) => {
  const before = watching(t);
  await tick(t, 20_000);
  assert.equal(
    before.snapshots().length,
    0,
    "nothing is asked before a socket",
  );
  before.watcher.stop();
  t.mock.timers.reset();

  const w = watching(t);
  w.sockets[0].onStatus("open");
  await tick(t, 299);
  assert.equal(w.snapshots().length, 0, "the subscription needs a moment");
  await tick(t, 1);
  assert.equal(w.snapshots().length, 1, "once it is in place");
  await tick(t, 1_200);
  assert.equal(w.snapshots().length, 2, "and once more, in case it was not");
});

test("a snapshot is asked for with what the last one carried, and a 'not changed' changes nothing", async (t) => {
  const w = watching(t, {
    snapshot: (_init, n) =>
      n === 1
        ? json({ state: "live", head: null }, { etag: '"first"' })
        : new Response("", { status: 304 }),
  });
  w.sockets[0].onStatus("open");
  await tick(t, 300);
  await tick(t, 1_200);
  const [first, second] = w.snapshots();
  assert.equal(first.init.headers["if-none-match"], undefined);
  assert.equal(second.init.headers["if-none-match"], '"first"');
  assert.equal(w.watcher.view().status, "waiting");
  assert.equal(w.watcher.view().endedBy, null);
});

test("once a live has ended no snapshot is asked for again", async (t) => {
  const w = watching(t);
  w.sockets[0].onStatus("open");
  await tick(t, 300);
  w.sockets[0].onEvent(endedNote(w.live.session, "quiet"));
  await settle();
  const asked = w.snapshots().length;
  await tick(t, 300_000);
  assert.equal(w.snapshots().length, asked, "no request follows the note");
});

test("a live that ended by its own last head is not asked about again either, even when a socket opens after it", async (t) => {
  const w = watching(t);
  w.live.closePiece();
  w.sockets[0].onEvent(JSON.parse(w.live.head({ ended: true })));
  await settle();
  assert.equal(w.watcher.view().status, "ended");
  w.sockets[0].onStatus("open");
  await tick(t, 300_000);
  assert.equal(w.snapshots().length, 0);
});

test("a quiet live is asked about less and less often, a few times a minute at most", async (t) => {
  const w = watching(t);
  w.sockets[0].onStatus("open");
  await tick(t, 300_000);
  // Every three seconds that would be a hundred; each fruitless ask doubles the wait, up to half a minute.
  assert.ok(w.snapshots().length <= 16, String(w.snapshots().length));
  assert.ok(w.snapshots().length >= 8, "but it does go on asking");
});

test("closing the watch calls off the snapshots and the ones waiting to be asked after a socket opened", async (t) => {
  const w = watching(t);
  w.sockets[0].onStatus("open");
  w.watcher.stop();
  assert.equal(w.closedSockets(), 1);
  await tick(t, 300_000);
  assert.equal(w.snapshots().length, 0);
});

test("a link to a live on the server is watched only where the key is held and the server's own key is known", () => {
  assert.equal(watchBlocker("server", true, relayKey), null);
  assert.equal(watchBlocker("server", false, relayKey), "key");
  assert.equal(
    watchBlocker("server", true, null),
    "server",
    "no key to check the server's notes with: say so, do not fall back to a helper that is not there",
  );
  // The stand-in helper's links need neither.
  assert.equal(watchBlocker("helper", false, null), null);
});

test("the chat's clock: the play head from the picture's own time, the edge from the newest piece the head names", async (t) => {
  const w = watching(t);
  assert.deepEqual(w.watcher.chatClock(), { playheadMs: null, edgeMs: null });
  w.live.closePiece();
  w.live.closePiece();
  w.sockets[0].onEvent(JSON.parse(w.live.head()));
  await settle();
  // A head is known, but no picture has started: there is an edge and no play head.
  assert.deepEqual(w.watcher.chatClock(), { playheadMs: null, edgeMs: 2000 });
  // The picture started (the browser's player is made up here, so its first piece is set by hand).
  w.watcher.firstPiece = 1;
  w.video.currentTime = 1.2349;
  assert.deepEqual(w.watcher.chatClock(), { playheadMs: 1234, edgeMs: 2000 });
});

const ranges = (...spans) => ({
  length: spans.length,
  start: (i) => spans[i][0],
  end: (i) => spans[i][1],
});

test("the picture has played out only when nothing is loaded after the play head: a lock does not cover seconds still to be shown", () => {
  const video = (currentTime, spans, ended = false) => ({
    currentTime,
    ended,
    buffered: ranges(...spans),
  });
  assert.equal(playedOut(video(0, [])), true, "nothing loaded at all");
  assert.equal(playedOut(video(5, [[0, 9]])), false, "four seconds ahead");
  assert.equal(playedOut(video(5, [[0, 5.1]])), true, "a moment ahead");
  assert.equal(
    playedOut(video(9, [[0, 9]])),
    true,
    "at the end of the loaded picture",
  );
  assert.equal(playedOut(video(5, [[0, 9]], true)), true, "the video ended");
  assert.equal(
    playedOut(
      video(5, [
        [0, 2],
        [7, 20],
      ]),
    ),
    true,
    "a range that does not hold the play head is not picture to come",
  );
  assert.equal(
    playedOut(
      video(5, [
        [0, 5],
        [5.03, 20],
      ]),
    ),
    false,
    "a piece boundary is not a hole",
  );
});

test("the watcher's view says whether the picture has played out, from the video it drives", async (t) => {
  const w = watching(t);
  w.video.buffered = ranges([0, 6]);
  w.video.currentTime = 2;
  assert.equal(w.watcher.view().playedOut, false);
  w.video.currentTime = 6;
  assert.equal(w.watcher.view().playedOut, true);
});

test("the lock's note covers the picture only when the viewer is locked out and the picture has played out", () => {
  const lock = {
    reason: "not-held",
    period: 1,
    from: 30,
    retry: false,
    again: null,
  };
  assert.equal(showsLockNote(null), false);
  assert.equal(
    showsLockNote({ lock: null, playedOut: true }),
    false,
    "not locked",
  );
  assert.equal(
    showsLockNote({ lock, playedOut: false }),
    false,
    "locked, but seconds are still to be shown",
  );
  assert.equal(showsLockNote({ lock, playedOut: true }), true);
});
