// One person watching one live: follow the head, fetch and check pieces, start at the edge, never show a changed byte.
// Run with: node --experimental-strip-types --test src/storage/live-session.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { LiveSession } from "./live-session.ts";
import {
  MadeUpLive,
  madeUpClock,
  madeUpNetwork,
  noWait,
  settle,
} from "./live-testing.mjs";

function watch(live, servers, extra = {}) {
  const net = madeUpNetwork(live, servers);
  const clock = madeUpClock();
  const session = new LiveSession({
    session: live.session,
    key: live.key,
    hosts: Object.keys(net.servers),
    fetchBytes: net.fetchBytes,
    now: clock.now,
    wait: noWait,
    ...extra,
  });
  return { session, net, clock };
}

/** Takes pieces as they become ready until nothing more comes. */
async function drain(session) {
  const taken = [];
  for (;;) {
    await settle();
    const more = takeAll(session);
    if (more.length === 0) return taken;
    taken.push(...more);
  }
}

/** Takes every piece the session has ready, in order. */
function takeAll(session) {
  const taken = [];
  for (let piece = session.take(); piece; piece = session.take()) {
    taken.push(piece);
  }
  return taken;
}

test("a viewer follows the head, fetches each piece by hash and hands them over in order", async () => {
  const live = new MadeUpLive();
  const { session, net } = watch(live);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    session.applyHead(live.next());
    await settle();
    seen.push(...takeAll(session));
  }
  // It joined at the first head, so it starts at piece 1 and follows.
  assert.deepEqual(
    seen.map((p) => p.number),
    [1, 2, 3, 4],
  );
  assert.deepEqual(
    seen.map((p) => p.at),
    [0, 1000, 2000, 3000],
  );
  assert.equal(seen[0].init?.length, 1);
  assert.equal(seen[1].init, null);
  assert.equal(seen[0].gapBefore, true);
  assert.equal(seen[1].gapBefore, false);
  assert.deepEqual(
    seen[2].parts[0],
    live.files.get(live.pieces[2].parts[0].hash),
  );
  assert.equal(session.counts.received, 4);
  assert.equal(session.counts.refused, 0);
  // The opening part was asked for once, every piece once.
  assert.equal(net.asked.length, 5);
  assert.equal(session.status(), "live");
});

test("a viewer who joins late starts near the newest piece, not at the start", async () => {
  const live = new MadeUpLive();
  for (let i = 0; i < 14; i++) live.next();
  const { session, net } = watch(live);
  session.applyHead(live.next());
  await settle();
  const seen = takeAll(session);
  // Fifteen pieces made; it holds the newest two.
  assert.deepEqual(
    seen.map((p) => p.number),
    [14, 15],
  );
  assert.equal(seen[0].at, 13_000);
  assert.ok(net.asked.length <= 3, `asked ${net.asked.length} times`);
  assert.equal(session.behindMs(13_000), 2000);
});

test("a changed byte is refused and counted, and the piece comes from the next server", async () => {
  const live = new MadeUpLive();
  // The liar changes pieces (big) and tells the truth about the small opening part.
  const flip = (data) => {
    if (data.length < 500) return data;
    data[data.length - 10] ^= 0xff;
    return data;
  };
  const { session, net } = watch(live, { liar: { lie: flip }, honest: {} });
  session.applyHead(live.next());
  await settle();
  const seen = takeAll(session);
  assert.equal(seen.length, 1);
  assert.deepEqual(
    seen[0].parts[0],
    live.files.get(live.pieces[0].parts[0].hash),
    "the real bytes were handed over",
  );
  // The liar changed the piece once, and was not asked for it again.
  assert.equal(session.counts.refused, 1);
  assert.equal(
    net.asked.filter((a) => a.host === "liar").length,
    2,
    "the opening part and the piece",
  );
  session.applyHead(live.next());
  await settle();
  assert.equal(takeAll(session).length, 1);
  assert.equal(
    net.asked.filter((a) => a.host === "liar").length,
    2,
    "a server that lied is not asked again",
  );
});

test("a changed length is refused too", async () => {
  const live = new MadeUpLive();
  const { session } = watch(live, {
    liar: { lie: (data) => (data.length < 500 ? data : data.slice(0, -1)) },
    honest: {},
  });
  session.applyHead(live.next());
  await settle();
  assert.equal(takeAll(session).length, 1);
  assert.equal(session.counts.refused, 1);
});

test("with one server and it lies, nothing it sent is shown and the live is in trouble", async () => {
  const live = new MadeUpLive();
  const { session, net, clock } = watch(live, {
    liar: {
      lie: (data) => {
        data[0] ^= 1;
        return data;
      },
    },
  });
  session.applyHead(live.next());
  await settle();
  assert.deepEqual(takeAll(session), []);
  assert.equal(session.status(), "trouble");
  assert.equal(session.trouble.kind, "no-server");
  assert.ok(session.counts.refused >= 1);
  // Every server proven a liar is final: more heads, time and "back to live" change nothing, and nothing is asked again.
  const asked = net.asked.length;
  session.applyHead(live.next());
  clock.tick(120_000);
  session.jumpToLive();
  assert.equal(session.take(), null);
  await settle();
  assert.equal(session.status(), "trouble");
  assert.equal(session.trouble.kind, "no-server");
  assert.equal(net.asked.length, asked);
});

test("a head that skips a number is refused, changes nothing, and asks for a fresh stream", async () => {
  const live = new MadeUpLive();
  const { session } = watch(live);
  session.applyHead(live.next());
  await settle();
  takeAll(session);
  live.next(); // a head nobody saw
  const skipped = live.next();
  const out = session.applyHead(skipped);
  assert.deepEqual(out, { accepted: false, reason: "skipped" });
  assert.equal(session.counts.headsRefused, 1);
  assert.equal(session.counts.headsAccepted, 1);
  assert.equal(session.wantsResync(), true);
  assert.equal(session.current.seq, 1, "the head it follows did not change");
  await settle();
  assert.equal(
    takeAll(session).length,
    0,
    "no piece was fetched for a refused head",
  );
  // The stream is reopened: the newest head is a fresh start and is accepted.
  session.beginStream();
  assert.equal(session.wantsResync(), false);
  assert.equal(session.applyHead(skipped).accepted, true);
  await settle();
  assert.deepEqual(
    takeAll(session).map((p) => p.number),
    [2, 3],
  );
});

test("a head that is not signed by the live's key is refused whatever it says", async () => {
  const live = new MadeUpLive();
  const stranger = new MadeUpLive({ session: live.session });
  const { session } = watch(live);
  const out = session.applyHead(stranger.next());
  assert.deepEqual(out, { accepted: false, reason: "not-signed" });
  assert.equal(session.status(), "waiting");
  assert.equal(session.lastHeadRefusal, "not-signed");
});

test("a stream that sends the head already held again is not a fault and not news", async () => {
  const live = new MadeUpLive();
  const { session, clock } = watch(live);
  const text = live.next();
  session.applyHead(text);
  clock.tick(20_000);
  session.beginStream();
  assert.deepEqual(session.applyHead(text), {
    accepted: true,
    duplicate: true,
  });
  assert.equal(session.counts.headsRefused, 0);
  assert.equal(
    session.status(),
    "may-stop",
    "a head sent again does not make a silent creator live",
  );
});

test("at most the set number of reads run at once, and pieces wait for the page", async () => {
  const live = new MadeUpLive();
  for (let i = 0; i < 20; i++) live.next();
  const { session, net } = watch(
    live,
    { a: {} },
    { options: { maxInFlight: 2, maxAhead: 3, edgeHold: 8 } },
  );
  net.manual = true;
  session.applyHead(live.head());
  await settle();
  assert.ok(net.running <= 2);
  for (let i = 0; i < 12; i++) {
    net.release();
    await settle();
    assert.ok(net.mostRunning <= 2, `${net.mostRunning} reads ran at once`);
    assert.ok(session.inFlight <= 2);
  }
  // Nothing was taken, so no more than three pieces were fetched (and the opening part).
  assert.ok(
    net.asked.length <= 4,
    `${net.asked.length} reads for a page that took nothing`,
  );
  assert.equal(takeAll(session).length, 3);
  // Taking made room: more are fetched.
  for (let i = 0; i < 6; i++) {
    net.release();
    await settle();
  }
  assert.ok(session.counts.received > 3);
});

test("falling out of the window sends the viewer to the live edge by itself", async () => {
  const live = new MadeUpLive();
  const { session } = watch(
    live,
    { a: {} },
    { options: { maxAhead: 1, edgeHold: 1 } },
  );
  session.applyHead(live.next());
  await settle();
  // The page took nothing for a long while: ten more heads, each adding a piece.
  for (let i = 0; i < 10; i++) {
    session.applyHead(live.next());
    await settle();
  }
  assert.ok(session.counts.jumps >= 1, "it jumped");
  const seen = await drain(session);
  assert.equal(seen.at(-1)?.number, 11);
  assert.equal(
    seen[0].gapBefore,
    true,
    "the picture has a gap where it jumped",
  );
});

test("'back to live' drops what was loaded and starts at the edge", async () => {
  const live = new MadeUpLive();
  const { session } = watch(live);
  for (let i = 0; i < 6; i++) {
    session.applyHead(live.next());
    await settle();
  }
  assert.equal(takeAll(session).length > 0, true);
  session.jumpToLive();
  await settle();
  const seen = takeAll(session);
  assert.deepEqual(
    seen.map((p) => p.number),
    [5, 6],
  );
  assert.ok(
    seen[0].init,
    "the opening parts come again with the first piece after a jump",
  );
  assert.equal(seen[0].gapBefore, true);
  assert.equal(session.counts.jumps, 1);
});

test("a read for a place the viewer has left is dropped and counts for nothing", async () => {
  const live = new MadeUpLive();
  for (let i = 0; i < 6; i++) live.next();
  const { session, net } = watch(live, { a: {} }, { options: { edgeHold: 3 } });
  net.manual = true;
  session.applyHead(live.next());
  await settle();
  // Reads are waiting for pieces 5, 6 and 7; the viewer jumps before they answer, and then the live moves on.
  session.jumpToLive();
  net.release();
  await settle();
  const stale = session.counts.received;
  assert.equal(stale <= 2, true);
  for (let i = 0; i < 3; i++) {
    net.release();
    await settle();
  }
  const seen = takeAll(session);
  assert.equal(
    new Set(seen.map((p) => p.number)).size,
    seen.length,
    "no piece twice",
  );
  assert.ok(seen.every((p) => p.number >= 5));
});

test("a piece no server gives is lost, marked, and jumped over; many lost in a row send the viewer to the edge", async () => {
  const live = new MadeUpLive();
  const { session, net } = watch(live, { a: {} });
  session.applyHead(live.next());
  await settle();
  takeAll(session);
  // Piece 2 is gone from the server; piece 3 is there.
  live.closePiece();
  live.files.delete(live.pieces[1].parts[0].hash);
  session.applyHead(live.head());
  session.applyHead(live.next());
  const seen = await drain(session);
  assert.deepEqual(
    seen.map((p) => p.number),
    [3],
  );
  assert.equal(seen[0].gapBefore, true);
  assert.equal(session.counts.lost, 1);
  assert.ok(net.asked.length > 0);
  // Three in a row.
  for (let i = 0; i < 3; i++) {
    live.closePiece();
    live.files.delete(live.pieces.at(-1).parts[0].hash);
    assert.equal(session.applyHead(live.head()).accepted, true);
    await settle();
  }
  assert.ok(session.counts.lost >= 3);
  assert.ok(session.counts.jumps >= 1);
});

test("lost pieces send the viewer to the edge only when they come in a row: one that arrives starts the count again", async () => {
  const live = new MadeUpLive();
  const { session } = watch(live, { a: {} });
  session.applyHead(live.next());
  await settle();
  takeAll(session);
  // Lost, lost, fine, lost, lost: four lost in all, never three in a row.
  for (const lost of [true, true, false, true, true]) {
    live.closePiece();
    if (lost) live.files.delete(live.pieces.at(-1).parts[0].hash);
    assert.equal(session.applyHead(live.head()).accepted, true);
    await settle();
    takeAll(session);
  }
  assert.equal(session.counts.lost, 4);
  assert.equal(session.counts.jumps, 0);
});

/** A viewer whose reads do not stop when called off, so an answer can arrive after the viewer has left that place. */
function watchDeaf(live, extra) {
  const made = watch(live, { a: {} }, extra);
  const asking = made.net.fetchBytes;
  made.net.fetchBytes = (ask) =>
    asking({ ...ask, signal: new AbortController().signal });
  made.net.manual = true;
  return made;
}

test("an answer that arrives after the viewer jumped away is not used and not counted", async () => {
  const live = new MadeUpLive();
  const { session, net } = watchDeaf(live, { options: { edgeHold: 3 } });
  for (let i = 0; i < 5; i++) live.closePiece();
  session.applyHead(live.next());
  await settle();
  // The opening part answers first; then reads for the pieces wait.
  net.release();
  await settle();
  const stale = net.pending.splice(0);
  assert.ok(stale.length > 0, "reads for pieces are waiting");
  for (let i = 0; i < 4; i++) session.applyHead(live.next());
  session.jumpToLive();
  await settle();
  const before = session.counts.received;
  for (const entry of stale) entry.resolve();
  await settle();
  assert.equal(session.counts.received, before, "nothing counted");
  net.manual = false;
  net.release();
  const seen = await drain(session);
  assert.ok(seen.length > 0);
  assert.ok(
    seen.every((p) => p.number >= 8),
    `only pieces at the edge: ${seen.map((p) => p.number)}`,
  );
});

test("a read that fails after the viewer jumped away is not counted as a lost piece", async () => {
  const live = new MadeUpLive();
  const { session, net } = watchDeaf(live, { options: { edgeHold: 3 } });
  for (let i = 0; i < 5; i++) live.closePiece();
  session.applyHead(live.next());
  await settle();
  net.release();
  await settle();
  const stale = net.pending.splice(0);
  assert.ok(stale.length > 0);
  for (let i = 0; i < 4; i++) session.applyHead(live.next());
  session.jumpToLive();
  await settle();
  for (const entry of stale) entry.reject(new Error("no answer"));
  await settle();
  assert.equal(session.counts.lost, 0);
  assert.equal(session.trouble, null);
});

test("no head for a while: 'may have stopped', then 'stopped'; the end is 'ended'", async () => {
  const live = new MadeUpLive();
  const { session, clock } = watch(live);
  assert.equal(session.status(), "waiting");
  session.applyHead(live.next());
  assert.equal(session.status(), "live");
  clock.tick(14_999);
  assert.equal(session.status(), "live");
  clock.tick(1);
  assert.equal(session.status(), "may-stop");
  clock.tick(44_999);
  assert.equal(session.status(), "may-stop");
  clock.tick(1);
  assert.equal(session.status(), "stopped");
  session.applyHead(live.next());
  assert.equal(session.status(), "live", "a head brings it back");
  session.applyHead(live.head({ ended: true }));
  assert.equal(session.status(), "ended");
  clock.tick(120_000);
  assert.equal(session.status(), "ended");
  // Nothing follows the end.
  live.closePiece();
  assert.deepEqual(session.applyHead(live.head()), {
    accepted: false,
    reason: "after-end",
  });
});

test("seconds behind is the end of the newest named piece less the play head", async () => {
  const live = new MadeUpLive();
  const { session } = watch(live);
  assert.equal(session.behindMs(0), null);
  for (let i = 0; i < 5; i++) session.applyHead(live.next());
  assert.equal(session.edgeEndMs, 5000);
  assert.equal(session.behindMs(2500), 2500);
  assert.equal(session.behindMs(9000), 0, "never negative");
});

test("pieces with a sound track are fetched and handed over together", async () => {
  const live = new MadeUpLive({ sound: true });
  const { session, net } = watch(live);
  session.applyHead(live.next());
  await settle();
  const [piece] = takeAll(session);
  assert.equal(piece.parts.length, 2);
  assert.equal(piece.init.length, 2);
  assert.equal(net.asked.length, 4);
});

test("closing calls off every read and refuses what follows", async () => {
  const live = new MadeUpLive();
  const { session, net } = watch(live);
  net.manual = true;
  session.applyHead(live.next());
  await settle();
  session.close();
  net.release();
  await settle();
  assert.equal(session.take(), null);
  assert.deepEqual(session.applyHead(live.next()), {
    accepted: false,
    reason: "closed",
  });
  assert.equal(session.counts.received, 0);
});

test("opening parts that no server gave are asked for again, later each time, and the picture starts when they come", async () => {
  const live = new MadeUpLive();
  const { session, net, clock } = watch(live, { a: {} });
  const initHash = live.tracks[0].init.hash;
  const initAsks = () => net.asked.filter((a) => a.hash === initHash).length;
  net.servers.a.down = true;
  session.applyHead(live.next());
  await settle();
  // One miss is not yet a trouble, and the live is not given up on.
  assert.equal(session.status(), "live");
  assert.equal(session.trouble, null);
  const first = initAsks();
  assert.ok(first > 0);
  // Not asked again before the wait (one second after the first miss) is over, however many heads come.
  session.applyHead(live.next());
  await settle();
  clock.tick(999);
  assert.equal(session.take(), null);
  await settle();
  assert.equal(initAsks(), first, "still waiting");
  clock.tick(1);
  assert.equal(session.take(), null);
  await settle();
  assert.ok(initAsks() > first, "asked again once the wait was over");
  // The second wait is two seconds, the third four: a third miss shows the trouble, which says what it is.
  clock.tick(2000);
  session.take();
  await settle();
  assert.equal(session.status(), "trouble");
  assert.equal(session.trouble.kind, "not-served");
  assert.equal(session.take(), null);
  // The helper comes back after the fourth second: the next try works, and the trouble is gone.
  net.servers.a.down = false;
  clock.tick(3999);
  session.take();
  await settle();
  assert.equal(session.status(), "trouble", "the wait is four seconds");
  clock.tick(1);
  session.take();
  await settle();
  assert.equal(session.status(), "live");
  assert.equal(session.trouble, null);
  const seen = await drain(session);
  assert.ok(seen.length >= 1, "pieces are handed over");
  assert.equal(seen[0].init?.length, 1, "with the opening parts");
  assert.equal(session.counts.received >= 1, true);
  assert.equal(
    session.counts.lost,
    0,
    "no piece was read (and lost) while the opening parts were missing",
  );
});

test("a viewer stops asking for the opening parts after many misses, and 'back to live' starts it again", async () => {
  const live = new MadeUpLive();
  const { session, net, clock } = watch(
    live,
    { a: {} },
    { options: { initGiveUp: 4 } },
  );
  const initHash = live.tracks[0].init.hash;
  const initAsks = () => net.asked.filter((a) => a.hash === initHash).length;
  net.servers.a.down = true;
  session.applyHead(live.next());
  await settle();
  for (let i = 0; i < 3; i++) {
    clock.tick(8000);
    session.take();
    await settle();
  }
  const spent = initAsks();
  // Four misses: no more asking, however long it waits and however many heads come.
  clock.tick(600_000);
  session.applyHead(live.next());
  session.take();
  await settle();
  assert.equal(initAsks(), spent, "it gave up asking by itself");
  assert.equal(session.status(), "trouble");
  // The way back is not a no-op: the helper is up again and the picture starts.
  net.servers.a.down = false;
  session.jumpToLive();
  await settle();
  assert.equal(session.status(), "live");
  assert.ok((await drain(session)).length >= 1);
});

test("the wait between tries of the opening parts doubles up to a cap and no further", async () => {
  const live = new MadeUpLive();
  const { session, net, clock } = watch(live, { a: {} });
  const initHash = live.tracks[0].init.hash;
  const initAsks = () => net.asked.filter((a) => a.hash === initHash).length;
  net.servers.a.down = true;
  session.applyHead(live.next());
  await settle();
  // Waits of 1, 2, 4 and 8 seconds, then 8 again (not 16).
  for (const wait of [1000, 2000, 4000, 8000]) {
    clock.tick(wait);
    session.take();
    await settle();
  }
  const before = initAsks();
  clock.tick(7999);
  session.take();
  await settle();
  assert.equal(initAsks(), before, "still inside the capped wait");
  clock.tick(1);
  session.take();
  await settle();
  assert.ok(initAsks() > before, "asked after eight seconds, not sixteen");
});

test("a live that sends no head is 'waiting', then 'may have stopped', then 'stopped': it does not wait for ever", async () => {
  const live = new MadeUpLive();
  const { session, clock } = watch(live);
  assert.equal(session.status(), "waiting");
  clock.tick(14_999);
  assert.equal(session.status(), "waiting");
  clock.tick(1);
  assert.equal(session.status(), "may-stop");
  clock.tick(44_999);
  assert.equal(session.status(), "may-stop");
  clock.tick(1);
  assert.equal(session.status(), "stopped");
  // A head that comes after all brings it to life.
  session.applyHead(live.next());
  assert.equal(session.status(), "live");
});

test("a fault in the page's own part is not hidden: the live is in trouble with its message", async () => {
  const live = new MadeUpLive();
  const clock = madeUpClock();
  const session = new LiveSession({
    session: live.session,
    key: live.key,
    hosts: ["a"],
    fetchBytes: async () => {
      throw new TypeError("page broke");
    },
    now: clock.now,
    wait: noWait,
  });
  session.applyHead(live.next());
  await settle();
  // Every server failing to answer is "not served", not a fault of ours: shown after three misses, and not final.
  for (let i = 0; i < 2; i++) {
    clock.tick(8000);
    session.take();
    await settle();
  }
  assert.equal(session.status(), "trouble");
  assert.equal(session.trouble.kind, "not-served");
});

test("the server's note that the live is over ends it at once, without waiting for the quiet clocks", async () => {
  const live = new MadeUpLive();
  const { session } = watch(live);
  session.applyHead(live.next());
  await settle();
  assert.equal(session.status(), "live");
  session.noteEnded(false);
  assert.equal(session.status(), "ended");
  assert.deepEqual(session.serverEnded, { withdrawn: false });
  // A creator's end keeps what was fetched: the pieces already held are still handed over.
  assert.ok(takeAll(session).length >= 1);
});

test("a withdrawn live hands nothing more over and fetches nothing more", async () => {
  const live = new MadeUpLive();
  const { session, net } = watch(live);
  session.applyHead(live.next());
  await settle();
  const before = net.asked.length;
  session.noteEnded(true);
  assert.equal(session.status(), "ended");
  assert.equal(
    session.take(),
    null,
    "nothing is handed over after a withdrawal",
  );
  session.applyHead(live.next());
  await settle();
  assert.equal(session.take(), null);
  assert.equal(net.asked.length, before, "no read starts after it");
});

test("a withdrawal after a plain end is still a withdrawal, and the other way round it is not undone", () => {
  const live = new MadeUpLive();
  const { session } = watch(live);
  session.applyHead(live.next());
  session.noteEnded(false);
  session.noteEnded(true);
  assert.deepEqual(session.serverEnded, { withdrawn: true });
  session.noteEnded(false);
  assert.deepEqual(session.serverEnded, { withdrawn: true });
});

test("a live withdrawn while a piece is being read calls that read off", async () => {
  const live = new MadeUpLive();
  const net = madeUpNetwork(live);
  const pieceHash = (() => {
    live.closePiece();
    return live.pieces[0].parts[0].hash;
  })();
  const signals = new Map();
  const session = new LiveSession({
    session: live.session,
    key: live.key,
    hosts: ["a"],
    fetchBytes: (input) => {
      signals.set(input.file.hash, input.signal);
      return net.fetchBytes(input);
    },
    now: madeUpClock().now,
    wait: noWait,
  });
  net.manual = true;
  session.applyHead(live.head());
  await settle();
  // The opening part first, then the piece: let the first through so the piece is being read.
  net.release();
  await settle();
  const reading = signals.get(pieceHash);
  assert.ok(reading, "the piece is being read");
  assert.equal(reading.aborted, false);
  session.noteEnded(true);
  assert.equal(reading.aborted, true, "the read running was called off");
  net.release();
  await settle();
  assert.equal(session.take(), null, "the late bytes are not handed over");
});

test("an end noted after the viewer closed changes nothing and calls nobody", async () => {
  const live = new MadeUpLive();
  let changes = 0;
  const { session } = watch(live, undefined, {
    onChange: () => (changes += 1),
  });
  session.applyHead(live.next());
  await settle();
  session.close();
  const after = changes;
  session.noteEnded(true);
  session.noteEnded(false);
  assert.equal(changes, after, "the torn-down page is not told");
  assert.equal(session.serverEnded, null);
});
