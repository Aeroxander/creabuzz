// What a signed, hash-named live looks like over MoQ, for the relay-network proofs (docs/next-version/MOQ-NETWORK-SPIKE.md).
// Scripts only; nothing here is shipped. It runs in Node over the relay's WebSocket door (Node has no WebTransport); the
// relays talk QUIC to each other as always.
//
// The layout is the smallest one that keeps the HTTP path's trust model: the same signed head, the same pieces named by
// their hash, so the viewer's own checks (`LiveSession` in packages/creaton-core/src/storage/live-session.ts) apply unchanged.
//   broadcast "<name>"
//     track "head"  one group per head: frame 0 = the signed note's text, exactly as the creator sent it to the live route
//     track "file"  one group per piece: frame 0 = its name (the hash a head gives it), frame 1 = its bytes. The name is a
//                   claim: a viewer takes the bytes and checks them against the hash the head names
//     track "init"  the opening part, in the same two-frame form, sent again with every piece (a track delivers the newest
//                   groups first and may skip an older one a viewer has not read yet, so the opening part gets a track of its own,
//                   as the earlier spike's did)
//
// The viewer side is `LiveSession` itself. Its `fetchBytes` answers "the bytes for this hash" from what arrived on the `file`
// track, which is what an HTTP GET of `/piece/<hash>` answers on the shipped path. Everything after that (the check against the
// head's hash, the refusal, the move to another server) is the shipped code.
import { nodeMoq } from "./moq-network-lib.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const WINDOW_MS = 20_000;

function dial(Moq, url, extra) {
  return Moq.Connection.connect({
    url: new URL(url),
    webtransport: { enabled: false },
    ...extra,
  });
}

/** Opens a publisher on `url` (a relay's WebSocket door; add `?jwt=` for a token) for the broadcast `name`. */
export async function openPublisher(url, name) {
  const Moq = await nodeMoq();
  const origin = new Moq.Origin.Producer();
  const link = await dial(Moq, url, { publish: origin.consume() });
  const broadcast = origin.route(Moq.Path.from(name)).broadcast;
  const tracks = {
    head: broadcast.createTrack("head", {
      timescale: Moq.Time.Timescale.MILLI,
    }),
    file: broadcast.createTrack("file", {
      timescale: Moq.Time.Timescale.MILLI,
    }),
    init: broadcast.createTrack("init", {
      timescale: Moq.Time.Timescale.MILLI,
    }),
  };
  const send = (track, frames) => {
    const now = Moq.Time.Timestamp.now();
    const group = tracks[track].appendGroup({
      payload: frames[0],
      timestamp: now,
    });
    for (const frame of frames.slice(1))
      group.writeFrame({ payload: frame, timestamp: now });
    group.finish();
  };
  return {
    link,
    head: (text) => send("head", [enc.encode(text)]),
    file: (hash, bytes) => send("file", [enc.encode(hash), bytes]),
    init: (hash, bytes) => send("init", [enc.encode(hash), bytes]),
    close() {
      try {
        link.close();
        origin.close();
      } catch {}
    },
  };
}

/**
 * Reads a broadcast from `url`, calling `onGroup(trackName, frames)` for every group of the two tracks. Resolves once the
 * broadcast is found. `close()` ends it.
 */
export async function openReader(url, name, onGroup, { findMs = 8000 } = {}) {
  const Moq = await nodeMoq();
  const origin = new Moq.Origin.Producer();
  const link = await dial(Moq, url, { consume: origin });
  // A relay answers "unroutable" while the broadcast has not reached it yet (a leaf learns it from its upstream): ask again.
  let request = null;
  let broadcast = null;
  const until = Date.now() + findMs;
  while (!broadcast) {
    request = origin.request(Moq.Path.from(name));
    broadcast = await request.broadcast().catch(() => null);
    if (broadcast) break;
    request.close();
    if (Date.now() > until) {
      link.close();
      throw new Error(`broadcast ${name} not found on ${url} in ${findMs} ms`);
    }
    await sleep(200);
  }
  let closed = false;
  const TRACKS = ["head", "init", "file"];
  const subs = TRACKS.map((track) =>
    broadcast.track(track).subscribe({
      ranges: [
        {
          start: {
            live: {
              min: Moq.Clock.Duration.millis(0),
              max: Moq.Clock.Duration.millis(WINDOW_MS),
            },
          },
          order: "ascending",
        },
      ],
    }),
  );
  const loops = TRACKS.map(async (track, i) => {
    while (!closed) {
      const group = await subs[i].recvGroup();
      if (!group) return;
      const frames = [];
      for (;;) {
        const frame = await group.readFrame();
        if (!frame) break;
        frames.push(frame.payload);
      }
      onGroup(track, frames);
    }
  });
  const failed = [];
  for (const l of loops) l.catch((error) => failed.push(error));
  return {
    link,
    failed,
    close() {
      closed = true;
      try {
        for (const s of subs) s.close();
        request.close();
        link.close();
        origin.close();
      } catch {}
    },
  };
}

/**
 * A viewer of a live over MoQ: `LiveSession` fed from the two tracks. `hosts` lists where bytes may come from, in order:
 * "moq" is what arrived on the `file` track; "http" is a stand-in for the HTTP path (`httpFiles`, a Map hash -> bytes), the
 * fallback a shipped viewer would also hold. Returns `{ session, reader, taken, outcomes, close }`; `taken` is every piece handed on,
 * `outcomes` what the session answered to each head (accepted, or the reason it refused, and the head it held afterwards).
 */
export async function watchOverMoq({
  url,
  name,
  live,
  hosts = ["moq"],
  httpFiles = null,
  opener,
  moqWaitMs = 1500,
  LiveSession,
}) {
  const arrived = new Map(); // claimed name -> bytes (the newest sent under that name)
  const heads = [];
  const waiting = new Set();
  const notify = () => {
    for (const fn of [...waiting]) fn();
  };
  const reader = await openReader(url, name, (track, frames) => {
    if (track === "head") {
      heads.push(dec.decode(frames[0]));
    } else if (frames.length >= 2) {
      arrived.set(dec.decode(frames[0]), frames[1].slice());
    }
    notify();
  });
  const fetchBytes = async ({ host, file, signal }) => {
    if (host === "http") {
      const held = httpFiles?.get(file.hash);
      if (!held) throw new Error("not found");
      return held.slice();
    }
    const end = Date.now() + moqWaitMs;
    for (;;) {
      const got = arrived.get(file.hash);
      if (got) {
        return got.slice();
      }
      if (signal?.aborted || Date.now() > end)
        throw new Error("not on the stream");
      await new Promise((resolve) => {
        const fn = () => {
          waiting.delete(fn);
          resolve();
        };
        waiting.add(fn);
        setTimeout(fn, 50);
      });
    }
  };
  const session = new LiveSession({
    session: live.session,
    key: live.key,
    hosts,
    fetchBytes,
    ...(opener ? { opener } : {}),
    wait: (ms) => sleep(Math.min(ms, 40)),
  });
  let used = 0;
  let resyncs = 0;
  const taken = [];
  /** What the session said to every head, in order: `{ id, seq, accepted, reason?, headAfter }` (`headAfter`: the id it holds now). */
  const outcomes = [];
  const headIdOf = (text) => {
    try {
      return JSON.parse(text).id;
    } catch {
      return null;
    }
  };
  const headSeqOf = (text) => {
    try {
      return JSON.parse(JSON.parse(text).content).seq;
    } catch {
      return null;
    }
  };
  /** Hands every head that has arrived to the session, then collects what it gives. */
  const pump = () => {
    while (used < heads.length) {
      const text = heads[used++];
      const outcome = session.applyHead(text);
      outcomes.push({
        id: headIdOf(text),
        seq: headSeqOf(text),
        accepted: outcome.accepted,
        reason: outcome.accepted ? undefined : outcome.reason,
        headAfter: session.head?.id ?? null,
      });
      // A head that skipped a number: the viewer cannot tell a dropped head from a hidden one, so it asks for the stream again.
      // Over MoQ that is a new subscription to the head track; here the newest head is already coming, so it is taken as fresh.
      if (session.wantsResync()) {
        session.beginStream();
        resyncs += 1;
      }
    }
    for (let piece = session.take(); piece; piece = session.take())
      taken.push(piece);
  };
  return {
    session,
    reader,
    taken,
    heads,
    outcomes,
    arrived,
    get resyncs() {
      return resyncs;
    },
    pump,
    close() {
      reader.close();
      session.close?.();
    },
  };
}

/**
 * The creator side of a live over MoQ: opens a publisher on `url` and, on `play()`, closes `pieces` pieces of `live` (a
 * `MadeUpLive`, or a `SealedMadeUpLive` with `sealed: true`) one every `gapMs`, sending each piece's file (and the opening part
 * again, for a viewer that joins later) and then its signed head, as the creator's page does. Returns `{ pub, play }`.
 */
export async function createLive({
  url,
  name,
  live,
  pieces = 8,
  gapMs = 250,
  sealed = false,
}) {
  const pub = await openPublisher(url, name);
  const initHash = live.tracks[0].init.hash;
  return {
    pub,
    async play() {
      for (let n = 1; n <= pieces; n++) {
        pub.init(initHash, live.files.get(initHash));
        let headText;
        if (sealed) {
          headText = await live.nextSealed();
        } else {
          live.closePiece();
          headText = live.head();
        }
        const hash = live.pieces.at(-1).parts[0].hash;
        pub.file(hash, live.files.get(hash));
        pub.head(headText);
        await sleep(gapMs);
      }
    },
  };
}

/** Waits `ms` while pumping the viewer every 40 ms. */
export async function run(viewer, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    viewer.pump();
    await sleep(40);
  }
  viewer.pump();
}

export { sleep };
