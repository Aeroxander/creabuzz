// Browser side of the Media over QUIC spike (docs/next-version/MOQ-SPIKE.md). NOT shipped: scripts only.
//
// It is bundled with esbuild into one script (`moq-spike-lib.mjs` `buildBrowserBundle`) and added to a headless page,
// which then has `window.moqSpike`. Two parts:
//   - `publisher`: carries live pieces (or one-frame chunks) as MoQ groups to a relay, over WebTransport only. The
//     pieces are the ones the creator page's own encoder makes (`live-encode.ts`); nothing here encodes.
//   - `viewer`: subscribes through the relay and plays the bytes through a media source, then reads the clock burned into
//     the picture on screen (the same `clock-code.ts` the HTTP viewer uses) to give paint-to-decode delay readings (the clock
//     is stamped when the test picture is painted and read from the decoded frame; no camera, no display).
//   - `httpViewer`: the CONTROL for the viewer above. It plays the same pieces fetched over HTTP from the stand-in (the shipped
//     transport) through the SAME player core (`makePlayer`: same buffer, hold and jump rules), so a difference between the
//     two is the transport and not the player. Like the MoQ viewer it checks nothing: no head signature, no chain, no hash.
//
// Wire layout (a track is a stream of groups; a group is a run of frames; one group is one QUIC stream):
//   broadcast "<name>"
//     track "init"   a new group at the start of every media group: frame 0 = JSON {codec, pieceMs, mode}, frame 1 = the
//                    opening part (the fMP4 init segment). A viewer that joins at any time reads the newest one.
//     track "media"  mode "pieces": one group per piece, one frame (the whole fMP4 piece, bytes unchanged).
//                    mode "frames": one group per piece-length run of frames (starts on a keyframe), one frame per
//                    video frame (a one-sample fMP4 fragment), written the moment the encoder hands it over.
import * as Moq from "@moq/net";
import {
  lateByMs,
  readClock,
} from "../web/src/features/video/lib/clock-code.ts";

const text = new TextEncoder();
const MEDIA_WINDOW_MS = 20_000;
const KEEP_HASHES = 200;

/** SHA-256 of some bytes, as hex (what a piece is named by on the HTTP path). */
async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function connection(url, cert, extra) {
  return Moq.Connection.connect({
    url: new URL(url),
    // Only QUIC: a spike that quietly fell back to a socket would measure the wrong thing.
    webtransport: { serverCertificate: cert },
    websocket: { enabled: false },
    ...extra,
  });
}

/** Opens a publishing session. `initFor` is what a late joiner needs first. */
export async function publisher({ url, cert, name }) {
  const origin = new Moq.Origin.Producer();
  const link = await connection(url, cert, { publish: origin.consume() });
  const route = origin.route(Moq.Path.from(name));
  const broadcast = route.broadcast;
  const initTrack = broadcast.createTrack("init", {
    timescale: Moq.Time.Timescale.MILLI,
  });
  const mediaTrack = broadcast.createTrack("media", {
    timescale: Moq.Time.Timescale.MILLI,
  });
  if (!initTrack || !mediaTrack) throw new Error("the tracks already exist");
  let opening = null;
  let group = null;
  const counts = { groups: 0, frames: 0, bytes: 0 };
  const hashes = [];
  const now = () => Moq.Time.Timestamp.now();

  function sayInit(meta, init) {
    const g = initTrack.appendGroup({
      payload: text.encode(JSON.stringify(meta)),
      timestamp: now(),
    });
    g.writeFrame({ payload: init, timestamp: now() });
    g.finish();
  }

  return {
    /** Says what the stream is: the codec, the opening part, the piece length and the delivery mode. */
    begin(meta, init) {
      opening = { meta, init };
      sayInit(meta, init);
    },
    /** Starts a new media group with its first frame (a piece, or a keyframe's chunk). The one before it is finished; `whole` finishes this one at once. */
    startGroup(payload, whole = false) {
      if (!opening) throw new Error("begin() first");
      group?.finish();
      group = mediaTrack.appendGroup({ payload, timestamp: now() });
      if (whole) {
        group.finish();
        group = null;
      }
      counts.groups += 1;
      counts.frames += 1;
      counts.bytes += payload.length;
      if (whole) {
        sha256(payload).then((h) => {
          hashes.push(h);
          if (hashes.length > KEEP_HASHES) hashes.shift();
        });
      }
      // The opening part again, so a viewer that joins now finds it with the newest group.
      sayInit(opening.meta, opening.init);
    },
    /** Another frame in the open group. */
    frame(payload) {
      if (!group) throw new Error("startGroup() first");
      group.writeFrame({ payload, timestamp: now() });
      counts.frames += 1;
      counts.bytes += payload.length;
    },
    get counts() {
      return { ...counts };
    },
    /** SHA-256 of the newest whole pieces sent (pieces mode only). */
    get hashes() {
      return [...hashes];
    },
    async close() {
      group?.finish();
      mediaTrack.finish();
      mediaTrack.close();
      initTrack.close();
      link.close();
      origin.close();
    },
  };
}

// --- one-frame fMP4 fragments (the opening part is the encoder's own; only the fragment is built here) -------------------

function concat(parts) {
  let length = 0;
  for (const p of parts) length += p.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const u32 = (v) =>
  Uint8Array.of((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
const u64 = (v) => concat([u32(Math.floor(v / 2 ** 32)), u32(v % 2 ** 32)]);
const box = (name, ...content) => {
  const body = concat(content);
  return concat([u32(8 + body.length), text.encode(name), body]);
};
const fullBox = (name, version, flags, ...content) =>
  box(
    name,
    Uint8Array.of(
      version,
      (flags >> 16) & 255,
      (flags >> 8) & 255,
      flags & 255,
    ),
    ...content,
  );

/**
 * One video frame as a one-sample fragment: the same boxes and flags `video-mux.ts` `segmentOf` writes for a segment,
 * for one frame of any kind (`segmentOf` itself insists on a keyframe first, so it cannot cut a delta frame alone).
 */
export function chunkOf(number, startsAt, data, duration, key) {
  const flags = key ? 0x02000000 : 0x01010000;
  const mfhd = fullBox("mfhd", 0, 0, u32(number));
  const tfhd = fullBox("tfhd", 0, 0x020000, u32(1));
  const tfdt = fullBox("tfdt", 1, 0, u64(startsAt));
  const row = concat([u32(duration), u32(data.length), u32(flags)]);
  const trunLength = 12 + 4 + 4 + row.length;
  const moofLength =
    8 + mfhd.length + 8 + tfhd.length + tfdt.length + trunLength;
  const trun = fullBox(
    "trun",
    0,
    0x000001 | 0x000100 | 0x000200 | 0x000400,
    u32(1),
    u32(moofLength + 8),
    row,
  );
  const moof = box("moof", mfhd, box("traf", tfhd, tfdt, trun));
  return concat([moof, box("mdat", data)]);
}

// --- the viewer -------------------------------------------------------------------------------------------------------

/**
 * The player both viewers share: a media source, a hold before play, a jump to keep the play head near the newest picture,
 * and the clock reading. `holdMs`: how much picture is loaded before it plays, and the most it is allowed to run ahead
 * before the play head jumps forward. Readings of the clock in the picture are kept in `state.readings` (seconds late).
 * Returns `{ state, append(bytes), ahead, stop }`.
 */
export async function makePlayer({
  video,
  codec,
  pieceMs,
  holdMs,
  readEveryMs,
  state,
}) {
  const source = new MediaSource();
  video.src = URL.createObjectURL(source);
  video.muted = true;
  await new Promise((resolve) =>
    source.addEventListener("sourceopen", resolve, { once: true }),
  );
  const buffer = source.addSourceBuffer(`video/mp4; codecs="${codec}"`);
  const queue = [];
  let busy = false;
  let started = false;
  const holdSec = holdMs / 1000;

  function ahead() {
    const r = video.buffered;
    if (r.length === 0) return 0;
    return r.end(r.length - 1) - video.currentTime;
  }
  function tryStart() {
    const r = buffer.buffered;
    if (started || r.length === 0) return;
    const loaded = r.end(r.length - 1) - r.start(0);
    if (loaded < holdSec - 0.001) return;
    started = true;
    video.currentTime = r.start(0);
    video.play().catch(() => {});
  }
  function pump() {
    if (busy || queue.length === 0 || source.readyState !== "open") return;
    busy = true;
    const bytes = queue.shift();
    try {
      buffer.appendBuffer(bytes);
    } catch (error) {
      state.error = String(error);
      busy = false;
    }
  }
  buffer.addEventListener("updateend", () => {
    busy = false;
    tryStart();
    // Keep the play head within `holdMs` (+ one piece of slack) of the newest picture: a live does not drift later.
    if (started && video.buffered.length > 0) {
      const slack = Math.max(holdSec, 0.2) + (pieceMs / 1000) * 1.5;
      if (ahead() > slack) {
        const end = video.buffered.end(video.buffered.length - 1);
        video.currentTime = end - holdSec;
        state.jumps += 1;
      }
      const r = buffer.buffered;
      if (video.currentTime - r.start(0) > 12 && !busy) {
        try {
          buffer.remove(r.start(0), video.currentTime - 8);
          busy = true;
        } catch {}
      }
    }
    pump();
  });
  buffer.addEventListener("error", () => {
    state.error = "source buffer error";
  });
  video.addEventListener("waiting", () => {
    if (started) state.stalls += 1;
  });

  // Read the clock in the picture.
  const probe = document.createElement("canvas");
  const timer = setInterval(() => {
    if (video.readyState < 2 || !video.videoWidth) return;
    try {
      if (probe.width !== video.videoWidth) {
        probe.width = video.videoWidth;
        probe.height = video.videoHeight;
      }
      const pen = probe.getContext("2d", { willReadFrequently: true });
      pen.drawImage(video, 0, 0);
      const shown = readClock(
        pen.getImageData(0, 0, probe.width, probe.height),
      );
      if (shown === null) return;
      const late = lateByMs(shown, Date.now()) / 1000;
      if (state.firstPictureMs === null) {
        state.firstPictureMs = performance.now() - state.t0;
      }
      state.readings.push([Date.now(), late]);
    } catch {}
  }, readEveryMs);

  return {
    ahead,
    append(bytes) {
      queue.push(bytes);
      pump();
    },
    stop() {
      clearInterval(timer);
    },
  };
}

export function newState(extra) {
  return {
    t0: performance.now(),
    connectedMs: null,
    firstBytesMs: null,
    firstPictureMs: null,
    readings: [],
    stalls: 0,
    jumps: 0,
    groups: 0,
    frames: 0,
    bytes: 0,
    hashes: [],
    mode: null,
    codec: null,
    error: null,
    transport: null,
    version: null,
    ...extra,
  };
}

/** Subscribes through the relay and plays. See `makePlayer` for `holdMs`. */
export async function viewer({
  url,
  cert,
  name,
  video,
  holdMs,
  readEveryMs = 250,
}) {
  const state = newState({});
  const origin = new Moq.Origin.Producer();
  const link = await connection(url, cert, { consume: origin });
  const request = origin.request(Moq.Path.from(name));
  const broadcast = await request.broadcast();
  state.connectedMs = performance.now() - state.t0;
  state.transport = String(link.transport);
  state.version = link.version;

  // 1. what the stream is
  const initSub = broadcast.track("init").subscribe();
  const g0 = await initSub.recvGroup();
  const metaFrame = await g0.readFrame();
  const initFrame = await g0.readFrame();
  initSub.close();
  const meta = JSON.parse(new TextDecoder().decode(metaFrame.payload));
  state.mode = meta.mode;
  state.codec = meta.codec;

  // 2. the player
  const player = await makePlayer({
    video,
    codec: meta.codec,
    pieceMs: meta.pieceMs,
    holdMs,
    readEveryMs,
    state,
  });
  player.append(initFrame.payload);

  // 3. the media: groups in order, frames as they arrive
  const media = broadcast.track("media").subscribe({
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
  let closed = false;
  const reading = (async () => {
    while (!closed) {
      const group = await media.recvGroup();
      if (!group) break;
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
        if (state.firstBytesMs === null) {
          state.firstBytesMs = performance.now() - state.t0;
        }
        state.frames += 1;
        state.bytes += frame.payload.length;
        if (meta.mode === "pieces") {
          const copy = frame.payload.slice();
          sha256(copy).then((h) => {
            state.hashes.push(h);
            if (state.hashes.length > KEEP_HASHES) state.hashes.shift();
          });
        }
        player.append(frame.payload);
      }
    }
  })().catch((error) => {
    state.error = String(error);
  });

  return {
    state,
    meta,
    ahead: player.ahead,
    stop() {
      closed = true;
      player.stop();
      media.close();
      request.close();
      link.close();
      origin.close();
    },
    done: reading,
  };
}

/**
 * The control viewer: the same pieces over HTTP from the stand-in (`base`, the live's name `session`), played by the same
 * player. It reads the head stream only for the number and the hash of the newest piece (the head's signature, its chain and
 * each piece's hash are NOT checked, as in the MoQ viewer), starts `holdPieces` pieces back from the newest, then fetches
 * every piece a head names, in order.
 */
export async function httpViewer({
  base,
  session,
  video,
  holdPieces,
  readEveryMs = 250,
}) {
  const state = newState({
    mode: "pieces",
    transport: "http",
    version: "stand-in",
  });
  const controller = new AbortController();
  let player = null;
  let next = null; // the number of the next piece to fetch
  let chain = Promise.resolve();
  let pieceMs = 1000;

  const get = async (hash) => {
    const response = await fetch(`${base}/live/${session}/piece/${hash}`, {
      signal: controller.signal,
    });
    if (!response.ok)
      throw new Error(`piece ${hash.slice(0, 8)}: ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };

  async function onHead(text) {
    const note = JSON.parse(text);
    const head = JSON.parse(note.content);
    const newest = head.pieces[head.pieces.length - 1].n;
    if (!player) {
      pieceMs = head.pieceMs;
      const track = head.tracks[0];
      state.codec = track.codec;
      next = Math.max(head.pieces[0].n, newest - holdPieces + 1);
      const init = await get(track.init.hash);
      player = await makePlayer({
        video,
        codec: track.codec,
        pieceMs,
        holdMs: holdPieces * pieceMs,
        readEveryMs,
        state,
      });
      player.append(init);
    }
    for (; next <= newest; next++) {
      const entry = head.pieces.find((piece) => piece.n === next);
      if (!entry) {
        // Fell out of the window: back to the edge (the loop's next step lands on the newest piece).
        next = newest - 1;
        continue;
      }
      const bytes = await get(entry.parts[0].hash);
      if (state.firstBytesMs === null) {
        state.firstBytesMs = performance.now() - state.t0;
      }
      state.groups += 1;
      state.frames += 1;
      state.bytes += bytes.length;
      player.append(bytes);
    }
  }

  // The head stream is server-sent events: the newest head at once, then each new one. Heads are handled one at a time so
  // pieces are appended in order.
  const response = await fetch(`${base}/live/${session}/heads`, {
    signal: controller.signal,
  });
  state.connectedMs = performance.now() - state.t0;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const done = (async () => {
    let buffered = "";
    for (;;) {
      const { value, done: ended } = await reader.read();
      if (ended) break;
      buffered += decoder.decode(value, { stream: true });
      for (
        let at = buffered.indexOf("\n\n");
        at >= 0;
        at = buffered.indexOf("\n\n")
      ) {
        const block = buffered.slice(0, at);
        buffered = buffered.slice(at + 2);
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("");
        if (!block.includes("event: head") || !data) continue;
        chain = chain.then(() => onHead(data));
        chain = chain.catch((error) => {
          state.error = String(error);
        });
      }
    }
  })().catch((error) => {
    if (!controller.signal.aborted) state.error = String(error);
  });

  return {
    state,
    ahead: () => (player ? player.ahead() : 0),
    stop() {
      controller.abort();
      player?.stop();
    },
    done,
  };
}

/** A viewer that only counts what it receives (no decoding): for many viewers on one page. Returns `{ state, stop }`. */
export async function counter({ url, cert, name }) {
  const origin = new Moq.Origin.Producer();
  const link = await connection(url, cert, { consume: origin });
  const request = origin.request(Moq.Path.from(name));
  const broadcast = await request.broadcast();
  const media = broadcast.track("media").subscribe();
  const state = { groups: 0, frames: 0, bytes: 0, error: null };
  let closed = false;
  const done = (async () => {
    while (!closed) {
      const group = await media.recvGroup();
      if (!group) break;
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
        state.frames += 1;
        state.bytes += frame.payload.length;
      }
    }
  })().catch((error) => {
    state.error = String(error);
  });
  return {
    state,
    done,
    stop() {
      closed = true;
      media.close();
      request.close();
      link.close();
      origin.close();
    },
  };
}

globalThis.moqSpike = { publisher, viewer, httpViewer, counter, chunkOf, Moq };
