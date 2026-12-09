import assert from "node:assert/strict";
import test from "node:test";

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
    endOfStream() {}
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
function fakeSession() {
  const state = { steps: 0, restarts: 0, next: 0 };
  return {
    state,
    sizes: [{ codec: "avc1.640028" }],
    list: { audio: null },
    hasSound: false,
    durationMs: 600_000,
    restart() {
      state.restarts += 1;
      state.next = 0;
    },
    seek() {},
    close() {},
    async step() {
      state.steps += 1;
      const number = state.next++;
      const data = new Uint8Array(8);
      data.span = [number * 4, number * 4 + 4];
      return {
        number,
        startMs: number * 4000,
        ms: 4000,
        size: 0,
        init: number === 0 ? new Uint8Array(4) : null,
        data,
      };
    },
    async stepSound() {
      return "end";
    },
  };
}

const view = () => ({ viewLines: 360, saveData: false });
/** Every player made, stopped after each test even when it fails, so nothing keeps running. */
const players = [];
test.afterEach(() => {
  for (const player of players.splice(0)) player.stop();
});
const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

async function played({ paused, muted, managed = false }) {
  const session = fakeSession();
  const video = new FakeVideo({ paused, muted });
  const player = new MsePlayer(
    video,
    session,
    view,
    (kind) => {
      throw new Error(`the player failed: ${kind}`);
    },
    { make: sourceKind(), managed },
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
