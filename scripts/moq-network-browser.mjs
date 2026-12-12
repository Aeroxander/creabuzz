// Browser side of the relay-network spike (docs/next-version/MOQ-NETWORK-SPIKE.md). NOT shipped: scripts only.
//
// Bundled with esbuild like `moq-spike-browser.mjs` (`buildBrowserBundle(dir, "moq-network-browser.mjs")`), which it builds on:
// the publisher, the plain viewer and the player are the earlier spike's. What is new here is `resilientViewer`: a viewer that
// knows more than one route to the same broadcast (a list of relays), notices that no new group has come for a while, and
// moves to the next relay in its list. With `reconnect: false` the same code does what the earlier plain viewer does: it
// stays where it is, and only writes down that the stream stopped. The two share every other line, so a difference between
// them is the reconnect list and nothing else.
import * as Moq from "@moq/net";
import { makePlayer, newState } from "./moq-spike-browser.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MEDIA_WINDOW_MS = 20_000;

/** Rejects after `ms` with `what`: a dial or a request that never answers must not hold the viewer for ever. */
function within(ms, what, promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${what}: no answer in ${ms} ms`)),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * A viewer with a list of routes: `routes` is `[{ url, cert, label }]`, tried in order, round and round.
 *
 *   stallMs      no new group for this long: the route is called dead (3 s is three one-second pieces of silence)
 *   reconnect    false: never move; the events say "stalled" and nothing else happens (the plain viewer)
 *   dialMs       the longest a dial, or a request for the broadcast, may take before the next route is tried
 *
 * `state.events` is the log (`{ at, e, route, ... }`, `at` in milliseconds since the epoch, one clock with the page's
 * readings); `state.readings` are the clock-in-the-picture readings the player takes, `[at, seconds late]`.
 */
export async function resilientViewer({
  routes,
  name,
  video,
  holdMs,
  readEveryMs = 250,
  stallMs = 3000,
  dialMs = 4000,
  reconnect = true,
}) {
  const state = newState({});
  state.events = [];
  state.switches = 0;
  state.route = null;
  const ev = (e, extra = {}) =>
    state.events.push({ at: Date.now(), e, ...extra });
  let player = null;
  let meta = null;
  let stopped = false;
  let live = null; // what the current session holds, so `stop` can close it

  async function session(route) {
    const origin = new Moq.Origin.Producer();
    const mine = {
      link: null,
      origin,
      request: null,
      media: null,
      ended: false,
    };
    live = mine;
    const close = () => {
      if (mine.ended) return;
      mine.ended = true;
      try {
        mine.media?.close();
        mine.request?.close();
        mine.link?.close();
        origin.close();
      } catch {}
    };
    try {
      ev("dial", { route: route.label });
      mine.link = await within(
        dialMs,
        `dial ${route.label}`,
        Moq.Connection.connect({
          url: new URL(route.url),
          webtransport: { serverCertificate: route.cert },
          websocket: { enabled: false },
          consume: origin,
        }),
      );
      mine.request = origin.request(Moq.Path.from(name));
      const broadcast = await within(
        dialMs,
        `broadcast on ${route.label}`,
        mine.request.broadcast(),
      );
      state.route = route.label;
      state.transport = String(mine.link.transport);
      state.version = mine.link.version;
      ev("connected", { route: route.label });
      if (!player) {
        const initSub = broadcast.track("init").subscribe();
        const g0 = await within(dialMs, "init group", initSub.recvGroup());
        const metaFrame = await g0.readFrame();
        const initFrame = await g0.readFrame();
        initSub.close();
        meta = JSON.parse(new TextDecoder().decode(metaFrame.payload));
        state.mode = meta.mode;
        state.codec = meta.codec;
        player = await makePlayer({
          video,
          codec: meta.codec,
          pieceMs: meta.pieceMs,
          holdMs,
          readEveryMs,
          state,
        });
        player.append(initFrame.payload);
      }
      mine.media = broadcast.track("media").subscribe({
        ranges: [
          {
            start: {
              live: {
                min: Moq.Clock.Duration.millis(0),
                max: Moq.Clock.Duration.millis(MEDIA_WINDOW_MS),
              },
            },
            order: "ascending",
          },
        ],
      });
      let lastGroupAt = Date.now();
      let stalled = false;
      const reading = (async () => {
        for (;;) {
          const group = await mine.media.recvGroup();
          if (!group) return "ended";
          lastGroupAt = Date.now();
          if (stalled) {
            stalled = false;
            ev("flowing-again", { route: route.label });
          }
          state.groups += 1;
          for (;;) {
            let frame;
            try {
              frame = await group.readFrame();
            } catch (error) {
              if (error instanceof Moq.Errors.Stream) break;
              throw error;
            }
            if (!frame) break;
            if (state.firstBytesMs === null)
              state.firstBytesMs = performance.now() - state.t0;
            state.frames += 1;
            state.bytes += frame.payload.length;
            player.append(frame.payload);
          }
        }
      })();
      const watchdog = new Promise((resolve) => {
        const timer = setInterval(() => {
          if (stopped || mine.ended) {
            clearInterval(timer);
            resolve("stopped");
            return;
          }
          if (Date.now() - lastGroupAt > stallMs && !stalled) {
            stalled = true;
            ev("stalled", {
              route: route.label,
              quietMs: Date.now() - lastGroupAt,
            });
            if (reconnect) {
              clearInterval(timer);
              resolve("stalled");
            }
          }
        }, 100);
      });
      return await Promise.race([reading, watchdog]);
    } finally {
      close();
    }
  }

  // A gap in the picture after a move: a buffered range that starts after the play head. The browser does not step over it
  // (a gap this size is not "small" to it), so the viewer does.
  const gapTimer = setInterval(() => {
    if (!player || video.readyState > 2 || video.buffered.length === 0) return;
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) > video.currentTime + 0.05) {
        video.currentTime = video.buffered.start(i) + 0.01;
        state.jumps += 1;
        ev("stepped-over-gap");
        return;
      }
    }
  }, 200);

  const done = (async () => {
    let i = 0;
    while (!stopped) {
      const route = routes[i % routes.length];
      let why;
      try {
        why = await session(route);
      } catch (error) {
        why = `error: ${String(error?.message ?? error)}`;
        ev("route-failed", { route: route.label, why });
      }
      if (stopped) break;
      if (!reconnect) {
        ev("stayed", { route: route.label, why });
        // The plain viewer does not move. If its session ended by itself, it simply has no more picture.
        break;
      }
      state.switches += 1;
      ev("switch", { from: route.label, why });
      i += 1;
      await sleep(150);
    }
  })();

  return {
    state,
    stop() {
      stopped = true;
      clearInterval(gapTimer);
      player?.stop();
      try {
        live?.media?.close();
        live?.request?.close();
        live?.link?.close();
        live?.origin.close();
      } catch {}
    },
    done,
  };
}

globalThis.moqNet = { resilientViewer };
