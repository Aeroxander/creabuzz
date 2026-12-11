import assert from "node:assert/strict";
import test from "node:test";

import { VideoOpenError } from "@creaton/core/storage/video-session.ts";
import { MsePlayer } from "./mse-player.ts";
import { playbackSource, playsType } from "./playback-source.ts";

/** Time ranges as a browser lists them. */
class Ranges {
  constructor(spans) {
    this.spans = spans;
  }
  get length() {
    return this.spans.length;
  }
  start(i) {
    return this.spans[i][0];
  }
  end(i) {
    return this.spans[i][1];
  }
}

/** A source buffer that takes each piece as loaded time: the piece carries its own span (`data.span`). */
class FakeBuffer extends EventTarget {
  updating = false;
  spans = [];
  get buffered() {
    return new Ranges(this.spans);
  }
  appendBuffer(bytes) {
    this.updating = true;
    setTimeout(() => {
      if (bytes.span) {
        const [from, to] = bytes.span;
        const last = this.spans.at(-1);
        if (last && last[1] === from) last[1] = to;
        else this.spans.push([from, to]);
      }
      this.updating = false;
      this.dispatchEvent(new Event("updateend"));
    }, 0);
  }
  remove() {
    setTimeout(() => this.dispatchEvent(new Event("updateend")), 0);
  }
}

const made = [];
function sourceKind() {
  return class FakeSource extends EventTarget {
    static isTypeSupported = () => true;
    readyState = "closed";
    duration = 0;
    buffers = [];
    constructor() {
      super();
      made.push(this);
    }
    addSourceBuffer() {
      const buffer = new FakeBuffer();
      this.buffers.push(buffer);
      return buffer;
    }
    endOfStream() {
      this.ends = (this.ends ?? 0) + 1;
      this.readyState = "ended";
    }
  };
}

/** A video element: playing or paused, muted or not, at time 0. Setting `src` opens the source. */
class FakeVideo extends EventTarget {
  currentTime = 0;
  ended = false;
  disableRemotePlayback = false;
  remoteOffAtAttach = null;
  constructor({ paused, muted }) {
    super();
    this.paused = paused;
    this.muted = muted;
  }
  set src(url) {
    this.remoteOffAtAttach = this.disableRemotePlayback;
    const source = urls.get(url);
    setTimeout(() => {
      source.readyState = "open";
      source.dispatchEvent(new Event("sourceopen"));
    }, 0);
  }
  pause() {
    this.paused = true;
  }
  removeAttribute() {}
  load() {}
}

const urls = new Map();
URL.createObjectURL = (thing) => {
  const url = `blob:fake/${urls.size}`;
  urls.set(url, thing);
  return url;
};
URL.revokeObjectURL = (url) => urls.delete(url);

/** A ten-minute video with no sound, in four-second pieces; counts the pieces fetched. */
function fakeSession({
  clearPieces = Infinity,
  because = "not-held",
  /** The size (a place in `sizes`) of each piece, by its number. */
  sizeOf = () => 0,
} = {}) {
  const state = {
    steps: 0,
    restarts: 0,
    next: 0,
    seeks: 0,
    served: 0,
    views: [],
    /** The connection's measured speed: it changes with every piece, as a real measure does. */
    speed: null,
  };
  return {
    state,
    sizes: [
      { codec: "avc1.640028", lines: 360 },
      { codec: "avc1.640028", lines: 720 },
    ],
    timeline: { startMs: Array.from({ length: 150 }, (_, i) => i * 4000) },
    list: { audio: null },
    get bitsPerSecond() {
      return state.speed;
    },
    hasSound: false,
    durationMs: 600_000,
    restart() {
      state.restarts += 1;
      state.next = 0;
    },
    seek(ms) {
      state.seeks += 1;
      state.next = Math.floor(ms / 4000);
    },
    close() {},
    async step(piece) {
      state.steps += 1;
      state.views.push(piece);
      state.speed = (state.speed ?? 0) + 1000;
      // A private video with no key: the session refuses a piece past the free opening, before fetching it.
      if (state.next >= clearPieces)
        throw new VideoOpenError("locked", because);
      const number = state.next++;
      state.served += 1;
      const data = new Uint8Array(8);
      data.span = [number * 4, number * 4 + 4];
      return {
        number,
        startMs: number * 4000,
        ms: 4000,
        size: sizeOf(number),
        init: number === 0 ? new Uint8Array(4) : null,
        data,
      };
    },
    async stepSound() {
      return "end";
    },
  };
}

const view = () => ({ viewLines: 360, saveData: false, quality: null });
/** Every player made, stopped after each test even when it fails, so nothing keeps running. */
const players = [];
test.afterEach(() => {
  for (const player of players.splice(0)) player.stop();
});
const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

async function played({
  paused,
  muted,
  managed = false,
  session = fakeSession(),
  onLocked = null,
}) {
  const video = new FakeVideo({ paused, muted });
  const player = new MsePlayer(
    video,
    session,
    view,
    (kind) => {
      throw new Error(`the player failed: ${kind}`);
    },
    { make: sourceKind(), managed },
    onLocked,
  );
  players.push(player);
  player.start();
  await settle();
  return { session, video, player, source: made.at(-1) };
}

test("a paused video (scrolled away, or never started) fetches only the picture at its play head", async () => {
  const { session, player } = await played({ paused: true, muted: true });
  assert.equal(session.state.steps, 1);
  await settle(150);
  assert.equal(session.state.steps, 1);
  player.stop();
});

test("a muted video playing by itself keeps a few seconds ahead; with sound, half a minute", async () => {
  const auto = await played({ paused: false, muted: true });
  assert.equal(auto.session.state.steps, 2);
  auto.player.stop();
  const watched = await played({ paused: false, muted: false });
  assert.equal(watched.session.state.steps, 8);
  watched.player.stop();
});

test("pressing play with sound wakes the player for the larger target", async () => {
  const { session, video, player } = await played({
    paused: true,
    muted: true,
  });
  assert.equal(session.state.steps, 1);
  video.paused = false;
  video.muted = false;
  video.dispatchEvent(new Event("play"));
  await settle();
  assert.equal(session.state.steps, 8);
  player.stop();
});

test("each new player starts the session again, so its first piece comes with the opening part", async () => {
  const { session, player } = await played({ paused: true, muted: true });
  assert.equal(session.state.restarts, 1);
  player.stop();
});

test("a managed source: AirPlay of it is off before it is attached, and pieces are fetched only while it streams", async () => {
  const { session, video, player, source } = await played({
    paused: false,
    muted: false,
    managed: true,
  });
  assert.equal(video.remoteOffAtAttach, true);
  assert.equal(session.state.steps, 0);
  source.dispatchEvent(new Event("startstreaming"));
  await settle();
  assert.equal(session.state.steps, 8);
  source.dispatchEvent(new Event("endstreaming"));
  // Playback moves on: a classic source would fetch more now.
  video.currentTime = 20;
  video.dispatchEvent(new Event("timeupdate"));
  await settle();
  assert.equal(session.state.steps, 8);
  source.dispatchEvent(new Event("startstreaming"));
  await settle();
  assert.ok(session.state.steps > 8);
  player.stop();
});

test("the player plays through whichever source the device has, and through none when it has neither", () => {
  const classic = { isTypeSupported: (t) => t.includes("avc1") };
  const managed = { isTypeSupported: () => true };
  assert.deepEqual(playbackSource({ MediaSource: classic }), {
    make: classic,
    managed: false,
  });
  // An iPhone: only the managed one.
  assert.deepEqual(playbackSource({ ManagedMediaSource: managed }), {
    make: managed,
    managed: true,
  });
  assert.equal(
    playsType('video/mp4; codecs="avc1.640028"', {
      ManagedMediaSource: managed,
    }),
    true,
  );
  assert.equal(playbackSource({}), null);
  assert.equal(playsType('video/mp4; codecs="avc1.640028"', {}), false);
  assert.equal(
    playsType('video/mp4; codecs="vp09.00.31.08"', { MediaSource: classic }),
    false,
  );
});

test("a private video with no key plays its free opening, then stops asking and ends the stream; it is not a failure", async () => {
  const told = [];
  const session = fakeSession({ clearPieces: 2 });
  const { video, player, source } = await played({
    paused: false,
    muted: false,
    session,
    onLocked: (reason) => told.push(reason),
  });
  // Two clear pieces were loaded, the third was refused (and counted), and nothing more was asked for.
  assert.deepEqual(told, ["not-held"]);
  assert.equal(session.state.served, 2);
  const asked = session.state.steps;
  assert.equal(asked, 3);
  assert.equal(
    source.ends,
    1,
    "the stream ends so the opening plays to its end",
  );
  assert.deepEqual(source.buffers[0].spans, [[0, 8]]);
  await settle(150);
  assert.equal(session.state.steps, asked);
  // A jump to the opening and a jump past it: asked again, refused again, and the reason is said only once.
  for (const second of [1, 40]) {
    video.currentTime = second;
    video.dispatchEvent(new Event("seeking"));
    await settle();
  }
  assert.deepEqual(told, ["not-held"]);
  assert.equal(session.state.served, 2, "no piece past the opening was loaded");
  player.stop();
});

test("a key that does not open the video says why, so the page can tell the person what to do", async () => {
  const told = [];
  const { player } = await played({
    paused: false,
    muted: false,
    session: fakeSession({ clearPieces: 1, because: "not-answering" }),
    onLocked: (reason) => told.push(reason),
  });
  assert.deepEqual(told, ["not-answering"]);
  player.stop();
});

/** A player whose failures and lock notices are recorded, not thrown. */
function recordedPlayer(session) {
  const failed = [];
  const locked = [];
  const video = new FakeVideo({ paused: false, muted: false });
  const player = new MsePlayer(
    video,
    session,
    view,
    (kind) => failed.push(kind),
    { make: sourceKind(), managed: false },
    (reason) => locked.push(reason),
  );
  players.push(player);
  return { player, failed, locked };
}

test("a sealed piece that will not open, or an index that cannot be used, is a failure with its own words, never the calm private-video note", async () => {
  for (const failure of ["bad-segment", "bad-index"]) {
    const session = fakeSession();
    session.step = async () => {
      throw new VideoOpenError(failure);
    };
    const { player, failed, locked } = recordedPlayer(session);
    player.start();
    await settle();
    assert.deepEqual(failed, ["unavailable"], failure);
    assert.deepEqual(locked, [], failure);
  }
});

test("a refusal that arrives after the player was stopped is told to nobody", async () => {
  const session = fakeSession();
  let refuse = () => {};
  session.step = () =>
    new Promise((_, reject) => {
      refuse = () => reject(new VideoOpenError("locked", "not-held"));
    });
  const { player, failed, locked } = recordedPlayer(session);
  player.start();
  await settle();
  player.stop();
  refuse();
  await settle();
  assert.deepEqual(locked, []);
  assert.deepEqual(failed, []);
});

test("the person's choice is read before every piece, so a change shows up in the next one and nothing restarts", async () => {
  let quality = null;
  const session = fakeSession();
  const video = new FakeVideo({ paused: false, muted: false });
  const player = new MsePlayer(
    video,
    session,
    () => ({ viewLines: 360, saveData: false, quality }),
    (kind) => {
      throw new Error(`the player failed: ${kind}`);
    },
    { make: sourceKind(), managed: false },
  );
  players.push(player);
  player.start();
  await settle();
  const before = session.state.views.length;
  assert.ok(before >= 2);
  assert.ok(session.state.views.every((v) => v.quality === null));
  quality = 720;
  // Playback moves, so the player asks for more.
  video.currentTime = 20;
  video.dispatchEvent(new Event("timeupdate"));
  await settle();
  const later = session.state.views.slice(before);
  assert.ok(later.length > 0);
  assert.ok(later.every((v) => v.quality === 720));
  assert.equal(session.state.restarts, 1, "only the start, not the change");
  player.stop();
});

test("the size on screen is told once for each change: the size of the piece at the play head", async () => {
  // Pieces 0 and 1 are the small size, piece 2 and on the large one.
  const session = fakeSession({ sizeOf: (number) => (number >= 2 ? 1 : 0) });
  const video = new FakeVideo({ paused: false, muted: false });
  const told = [];
  const player = new MsePlayer(
    video,
    session,
    view,
    (kind) => {
      throw new Error(`the player failed: ${kind}`);
    },
    { make: sourceKind(), managed: false },
    null,
    (lines) => told.push(lines),
  );
  players.push(player);
  player.start();
  await settle();
  // Everything up to the target is loaded, the large size past 8 seconds, but the play head is at the start.
  assert.deepEqual(told, [360]);
  const at = (seconds) => {
    video.currentTime = seconds;
    video.dispatchEvent(new Event("timeupdate"));
  };
  at(3.9);
  at(4.2);
  assert.deepEqual(told, [360], "still the small size, and not told again");
  at(8.5);
  assert.deepEqual(told, [360, 720]);
  at(8.9);
  assert.deepEqual(told, [360, 720]);
  at(1);
  assert.deepEqual(told, [360, 720, 360]);
  player.stop();
  at(9);
  assert.deepEqual(told, [360, 720, 360], "nothing after the player stopped");
});

test("a piece that is not appended yet says nothing about the size on screen", async () => {
  const session = fakeSession();
  const video = new FakeVideo({ paused: true, muted: true });
  const told = [];
  const player = new MsePlayer(
    video,
    session,
    view,
    () => {},
    { make: sourceKind(), managed: false },
    null,
    (lines) => told.push(lines),
  );
  players.push(player);
  player.start();
  await settle();
  video.currentTime = 400;
  video.dispatchEvent(new Event("timeupdate"));
  assert.deepEqual(
    told,
    [360],
    "the play head is far past anything loaded: nothing new is told",
  );
  player.stop();
});

test("the measured speed is told after every piece, as it stands then, and nothing after the player stopped", async () => {
  const session = fakeSession();
  const video = new FakeVideo({ paused: false, muted: false });
  const told = [];
  const player = new MsePlayer(
    video,
    session,
    view,
    (kind) => {
      throw new Error(`the player failed: ${kind}`);
    },
    { make: sourceKind(), managed: false },
    null,
    null,
    (bitsPerSecond) => told.push(bitsPerSecond),
  );
  players.push(player);
  player.start();
  await settle();
  const pieces = session.state.steps;
  assert.ok(pieces >= 2, "a few pieces were fetched");
  // One report for each piece, each the speed after that piece: the speed changes, so every one is told.
  assert.deepEqual(
    told,
    Array.from({ length: pieces }, (_, i) => (i + 1) * 1000),
  );
  player.stop();
  video.currentTime = 30;
  video.dispatchEvent(new Event("timeupdate"));
  await settle();
  assert.equal(told.length, pieces, "nothing after the player stopped");
});
