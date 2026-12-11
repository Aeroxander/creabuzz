// Watching a SEALED live: a backer plays, someone without a key meets a calm lock and never a piece they cannot open, a
// tampered piece is refused before any key touches it, a person dropped at a period boundary stops there while a
// continuing backer goes on without a gap, a late joiner starts at the edge, and a key that arrives late for a place
// the viewer has left is dropped.
// Run with: node --experimental-strip-types --test src/storage/live-session-sealed.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { HandDesk } from "./key-desk.ts";
import { LiveKeyring, MAX_KEY_TRIES } from "./live-keyring.ts";
import { LiveSession } from "./live-session.ts";
import { madeUpClock, madeUpNetwork, noWait } from "./live-testing.mjs";
import { hashOf } from "./video-list.ts";
import {
  MadeUpKeys,
  neverWait,
  settle,
  SealedMadeUpLive,
} from "./live-sealed-testing.mjs";

/** A viewer whose opener is a real keyring over `desk`, with a spy on what reaches the opener. */
function watch(live, desk, { servers, opener = true, now } = {}) {
  const net = madeUpNetwork(live, servers);
  const clock = now ?? madeUpClock();
  const ring = new LiveKeyring(desk, { now: clock.now, wait: neverWait });
  const opened = [];
  const spy = {
    prepare: (access) => ring.prepare(access),
    open: (access, kinds, n, parts) => {
      opened.push({ n, hash: hashOf(parts[0]) });
      return ring.open(access, kinds, n, parts);
    },
    retry: () => ring.retry(),
    close: () => ring.close(),
  };
  const session = new LiveSession({
    session: live.session,
    key: live.key,
    hosts: Object.keys(net.servers),
    fetchBytes: net.fetchBytes,
    now: clock.now,
    wait: noWait,
    ...(opener ? { opener: spy } : {}),
  });
  return { session, net, clock, ring, opened };
}

function takeAll(session) {
  const taken = [];
  for (let piece = session.take(); piece; piece = session.take()) {
    taken.push(piece);
  }
  return taken;
}

/** The live closes `count` pieces; the viewer applies each head and takes what it can. */
async function follow(live, viewer, count, options = () => ({})) {
  const taken = [];
  for (let i = 0; i < count; i++) {
    viewer.session.applyHead(await live.nextSealed(options(i + 1)));
    await settle();
    taken.push(...takeAll(viewer.session));
  }
  await settle();
  taken.push(...takeAll(viewer.session));
  return taken;
}

test("a backer plays: every piece is the creator's clear piece, and the server only ever held scrambled ones", async () => {
  const live = await SealedMadeUpLive.begin();
  const viewer = watch(live, live.keys.desk([1]));
  const taken = await follow(live, viewer, 4);
  assert.deepEqual(
    taken.map((p) => p.number),
    [1, 2, 3, 4],
  );
  for (const piece of taken) {
    assert.deepEqual(piece.parts[0], live.clear.get(piece.number));
  }
  assert.equal(viewer.session.counts.opened, 4);
  assert.equal(viewer.session.status(), "live");
  assert.equal(viewer.session.lock, null);
  // What the server held is not what the creator made.
  for (const [n, plain] of live.clear) {
    const held = [...live.files.values()].find(
      (bytes) => bytes.length === plain.length,
    );
    assert.notDeepEqual(held, plain, `piece ${n} is not stored in the clear`);
  }
});

test("someone with no key meets a calm lock from the first piece: nothing is shown, nothing more is fetched, and it is not an error", async () => {
  const live = await SealedMadeUpLive.begin();
  const viewer = watch(live, new HandDesk());
  const taken = await follow(live, viewer, 5);
  assert.deepEqual(taken, []);
  assert.equal(viewer.session.status(), "locked");
  assert.equal(viewer.session.trouble, null);
  assert.equal(viewer.session.lock.reason, "not-held");
  assert.equal(viewer.session.lock.from, 1);
  assert.equal(viewer.session.counts.received, 0);
  // Piece 1 was read (and checked) to find the lock; the pieces after it were never asked for.
  const hashes = live.pieces.map((p) => p.parts[0].hash);
  const askedPieces = viewer.net.asked.filter((a) => hashes.includes(a.hash));
  assert.ok(askedPieces.length <= 2, `${askedPieces.length} pieces fetched`);
  assert.ok(
    !askedPieces.some((a) => a.hash === hashes[4]),
    "the newest piece was fetched for nothing",
  );
});

test("a sealed live and a viewer given no way to ask for keys is the same calm lock", async () => {
  const live = await SealedMadeUpLive.begin();
  const viewer = watch(live, new HandDesk(), { opener: false });
  const taken = await follow(live, viewer, 3);
  assert.deepEqual(taken, []);
  assert.equal(viewer.session.status(), "locked");
  assert.equal(viewer.session.lock.reason, "not-held");
  assert.equal(viewer.session.trouble, null);
});

test("a changed byte is refused before any key touches the piece: the opener only ever sees bytes a head named", async () => {
  const live = await SealedMadeUpLive.begin();
  let flips = 1;
  const servers = {
    liar: {
      lie: (bytes, file) => {
        if (flips > 0 && !live.tracks.some((t) => t.init.hash === file.hash)) {
          flips -= 1;
          bytes[Math.floor(bytes.length / 2)] ^= 0xff;
        }
        return bytes;
      },
    },
    honest: {},
  };
  const viewer = watch(live, live.keys.desk([1]), { servers });
  const taken = await follow(live, viewer, 4);
  assert.equal(
    viewer.session.counts.refused,
    1,
    "the changed byte was counted",
  );
  assert.deepEqual(
    taken.map((p) => p.number),
    [1, 2, 3, 4],
    "the picture still came, from the honest server",
  );
  const named = new Set(live.pieces.map((p) => p.parts[0].hash));
  for (const call of viewer.opened) {
    assert.ok(
      named.has(call.hash),
      `a piece nobody named reached a key (piece ${call.n})`,
    );
  }
  assert.equal(
    viewer.opened.length,
    4,
    "each good piece was opened once; the changed one never",
  );
  for (const piece of taken)
    assert.deepEqual(piece.parts[0], live.clear.get(piece.number));
});

test("a server that changes every copy of a piece gives the viewer nothing to open", async () => {
  const live = await SealedMadeUpLive.begin();
  const viewer = watch(live, live.keys.desk([1]), {
    servers: {
      only: {
        lie: (bytes, file) => {
          if (!live.tracks.some((t) => t.init.hash === file.hash))
            bytes[3] ^= 1;
          return bytes;
        },
      },
    },
  });
  const taken = await follow(live, viewer, 3);
  assert.deepEqual(taken, []);
  assert.deepEqual(viewer.opened, [], "no key touched a changed piece");
  assert.ok(viewer.session.counts.refused >= 1);
});

test("at a period boundary a dropped person plays to the boundary and stops; a continuing backer has no gap", async () => {
  const live = await SealedMadeUpLive.begin({ keys: new MadeUpKeys([1, 2]) });
  const dropped = watch(live, live.keys.desk([1]));
  const kept = watch(live, live.keys.desk([1, 2]));
  const droppedTaken = [];
  const keptTaken = [];
  for (let i = 1; i <= 8; i++) {
    const head = await live.nextSealed(i === 5 ? { rekeyTo: 2 } : {});
    for (const [viewer, into] of [
      [dropped, droppedTaken],
      [kept, keptTaken],
    ]) {
      viewer.session.applyHead(head);
      await settle();
      into.push(...takeAll(viewer.session));
    }
  }
  await settle();
  droppedTaken.push(...takeAll(dropped.session));
  keptTaken.push(...takeAll(kept.session));

  assert.deepEqual(
    keptTaken.map((p) => p.number),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  assert.equal(
    keptTaken.filter((p) => p.gapBefore).length,
    1,
    "only the first piece has a gap before it",
  );
  for (const piece of keptTaken)
    assert.deepEqual(piece.parts[0], live.clear.get(piece.number));

  assert.deepEqual(
    droppedTaken.map((p) => p.number),
    [1, 2, 3, 4],
    "everything before the boundary played",
  );
  for (const piece of droppedTaken)
    assert.deepEqual(piece.parts[0], live.clear.get(piece.number));
  assert.equal(dropped.session.status(), "locked");
  assert.equal(dropped.session.lock.period, 2);
  assert.equal(dropped.session.lock.from, 5);
  assert.equal(dropped.session.trouble, null);
  // Nothing from the new key's first piece on was handed over, and no piece past it was even fetched.
  const after = live.pieces.slice(5).map((p) => p.parts[0].hash);
  assert.ok(
    !dropped.net.asked.some((a) => after.includes(a.hash)),
    "pieces past the boundary were fetched for nothing",
  );
});

test("the key for a boundary is asked for when its head arrives, so a continuing backer meets it already in hand", async () => {
  const live = await SealedMadeUpLive.begin({ keys: new MadeUpKeys([1, 2]) });
  const kept = watch(live, live.keys.desk([1, 2]));
  kept.session.applyHead(await live.nextSealed());
  await settle();
  assert.equal(kept.ring.asked, 1);
  kept.session.applyHead(await live.nextSealed({ rekeyTo: 2 }));
  // Asked at the head, before a single piece of the new key was read or opened.
  assert.equal(kept.ring.asked, 2);
  assert.equal(
    kept.opened.some((c) => c.n === 2),
    false,
    "piece 2 is not even read yet",
  );
});

test("a person who joins mid-live starts at the edge with the keys the head carries, and does not go back", async () => {
  const live = await SealedMadeUpLive.begin({ keys: new MadeUpKeys([1, 2]) });
  let last;
  for (let i = 1; i <= 12; i++)
    last = await live.nextSealed(i === 9 ? { rekeyTo: 2 } : {});
  const late = watch(live, live.keys.desk([1, 2]));
  late.session.applyHead(last);
  await settle();
  const taken = takeAll(late.session);
  assert.deepEqual(
    taken.map((p) => p.number),
    [11, 12],
    "from the edge, two pieces held",
  );
  for (const piece of taken)
    assert.deepEqual(piece.parts[0], live.clear.get(piece.number));
  // A person with only the old key who joins after the boundary is locked at once and sees nothing.
  const old = watch(live, live.keys.desk([1]));
  old.session.applyHead(last);
  await settle();
  assert.deepEqual(takeAll(old.session), []);
  assert.equal(old.session.status(), "locked");
  assert.equal(old.session.lock.period, 2);
});

test("a key that arrives for a place the viewer has left is dropped: the fence holds across the wait for the desk", async () => {
  const live = await SealedMadeUpLive.begin();
  let release;
  let questions = 0;
  const desk = {
    keyFor: (request) => {
      questions += 1;
      return new Promise((resolve) => {
        release = () =>
          resolve({
            ok: true,
            key: live.keys.held.get(request.period).slice(),
          });
      });
    },
  };
  const viewer = watch(live, desk);
  viewer.session.applyHead(await live.nextSealed());
  viewer.session.applyHead(await live.nextSealed());
  const head = await live.nextSealed();
  viewer.session.applyHead(head);
  await settle();
  // The pieces are read and checked, and wait for the key.
  assert.equal(viewer.session.counts.received, 0);
  viewer.session.jumpToLive();
  await settle();
  release();
  await settle();
  const taken = takeAll(viewer.session);
  assert.deepEqual(
    taken.map((p) => p.number),
    [2, 3],
  );
  assert.equal(
    viewer.session.counts.received,
    2,
    "the reads of the place left were not counted",
  );
  assert.equal(
    viewer.session.counts.opened,
    4 - 2,
    "and not opened as arrivals of the new place",
  );
  assert.equal(questions, 1, "one question to the desk for one key");
});

test("a desk that did not answer is asked again by itself, a bounded number of times, and the live goes on from where it stopped", async () => {
  const live = await SealedMadeUpLive.begin();
  const clock = madeUpClock();
  let calls = 0;
  const desk = {
    keyFor: async (request) => {
      calls += 1;
      return calls <= 2
        ? { ok: false, reason: "not-answering" }
        : { ok: true, key: live.keys.held.get(request.period).slice() };
    },
  };
  const viewer = watch(live, desk, { now: clock });
  viewer.session.applyHead(await live.nextSealed());
  await settle();
  assert.deepEqual(takeAll(viewer.session), []);
  assert.equal(viewer.session.status(), "locked");
  assert.equal(viewer.session.lock.reason, "not-answering");
  // Not before the wait is over.
  clock.tick(500);
  viewer.session.applyHead(await live.nextSealed());
  await settle();
  assert.equal(calls, 1);
  clock.tick(60_000);
  viewer.session.applyHead(await live.nextSealed());
  await settle();
  clock.tick(60_000);
  viewer.session.applyHead(await live.nextSealed());
  await settle();
  const taken = takeAll(viewer.session);
  assert.ok(
    taken.length >= 2,
    `${taken.length} pieces after the desk came back`,
  );
  assert.equal(viewer.session.status(), "live");
  assert.equal(viewer.session.lock, null);
  for (const piece of taken)
    assert.deepEqual(piece.parts[0], live.clear.get(piece.number));
});

test("a desk that never answers is not asked for ever: the tries end, the lock stays, and Back to live asks again", async () => {
  const live = await SealedMadeUpLive.begin();
  const clock = madeUpClock();
  let calls = 0;
  let answering = false;
  const desk = {
    keyFor: async (request) => {
      calls += 1;
      return answering
        ? { ok: true, key: live.keys.held.get(request.period).slice() }
        : { ok: false, reason: "not-answering" };
    },
  };
  const viewer = watch(live, desk, { now: clock });
  for (let i = 0; i < MAX_KEY_TRIES + 6; i++) {
    clock.tick(20_000);
    viewer.session.applyHead(await live.nextSealed());
    await settle();
    takeAll(viewer.session);
  }
  assert.equal(calls, MAX_KEY_TRIES, "bounded");
  assert.equal(viewer.session.status(), "locked");
  assert.equal(viewer.session.lock.retry, true);
  answering = true;
  viewer.session.applyHead(await live.nextSealed());
  viewer.session.jumpToLive();
  await settle();
  const taken = takeAll(viewer.session);
  assert.ok(taken.length >= 1);
  assert.equal(viewer.session.status(), "live");
});

test("the free opening plays without a key, and the lock comes with the first scrambled piece", async () => {
  const live = await SealedMadeUpLive.begin({ clearSegments: 2 });
  const viewer = watch(live, new HandDesk());
  const taken = await follow(live, viewer, 5);
  assert.deepEqual(
    taken.map((p) => p.number),
    [1, 2],
  );
  for (const piece of taken)
    assert.deepEqual(piece.parts[0], live.clear.get(piece.number));
  assert.equal(viewer.session.status(), "locked");
  // The lock names the first piece that needs a key, not the first piece of the epoch.
  assert.equal(viewer.session.lock.from, 3);
});

test("a free opening is not called locked while its pieces are still to be played, and a later try never rewinds into it", async () => {
  const live = await SealedMadeUpLive.begin({ clearSegments: 3 });
  const clock = madeUpClock();
  const viewer = watch(live, new HandDesk(), { now: clock });
  // Five heads, nothing taken yet: the refusal at piece 4 is known, but three free pieces are queued and unplayed.
  for (let i = 0; i < 5; i++) {
    viewer.session.applyHead(await live.nextSealed());
    await settle();
  }
  assert.equal(viewer.session.lock, null);
  assert.notEqual(viewer.session.status(), "locked");
  assert.equal(viewer.session.counts.received, 3);
  const taken = takeAll(viewer.session);
  assert.deepEqual(
    taken.map((p) => p.number),
    [1, 2, 3],
  );
  assert.equal(viewer.session.status(), "locked");
  assert.equal(viewer.session.lock.from, 4);
});

test("a desk that comes back goes on from the first piece that needs a key, and the free opening is not read twice", async () => {
  const live = await SealedMadeUpLive.begin({ clearSegments: 2 });
  const clock = madeUpClock();
  let calls = 0;
  const desk = {
    keyFor: async (request) => {
      calls += 1;
      return calls <= 1
        ? { ok: false, reason: "not-answering" }
        : { ok: true, key: live.keys.held.get(request.period).slice() };
    },
  };
  const viewer = watch(live, desk, { now: clock });
  for (let i = 0; i < 3; i++) {
    viewer.session.applyHead(await live.nextSealed());
    await settle();
  }
  assert.deepEqual(
    takeAll(viewer.session).map((p) => p.number),
    [1, 2],
  );
  assert.equal(viewer.session.lock.reason, "not-answering");
  assert.equal(viewer.session.lock.from, 3);
  clock.tick(60_000);
  viewer.session.applyHead(await live.nextSealed());
  await settle();
  const later = takeAll(viewer.session);
  assert.deepEqual(
    later.map((p) => p.number),
    [3, 4],
  );
  // The free opening was read once, not again when the desk was asked again.
  for (const n of [1, 2]) {
    const hash = live.pieces[n - 1].parts[0].hash;
    assert.equal(
      viewer.net.asked.filter((a) => a.hash === hash).length,
      1,
      `piece ${n} was read again`,
    );
  }
});

test("a viewer given no way to ask for keys still plays the free opening, then meets the lock", async () => {
  const live = await SealedMadeUpLive.begin({ clearSegments: 2 });
  const viewer = watch(live, new HandDesk(), { opener: false });
  const taken = await follow(live, viewer, 4);
  assert.deepEqual(
    taken.map((p) => p.number),
    [1, 2],
  );
  assert.equal(viewer.session.status(), "locked");
  assert.equal(viewer.session.lock.from, 3);
});

test("an open live is untouched: no keys, no lock, no opener needed", async () => {
  const { MadeUpLive } = await import("./live-testing.mjs");
  const live = new MadeUpLive();
  const net = madeUpNetwork(live);
  const session = new LiveSession({
    session: live.session,
    key: live.key,
    hosts: Object.keys(net.servers),
    fetchBytes: net.fetchBytes,
    wait: noWait,
  });
  session.applyHead(live.next());
  await settle();
  assert.equal(takeAll(session).length, 1);
  assert.equal(session.counts.opened, 0);
  assert.equal(session.lock, null);
  assert.equal(session.status(), "live");
});

test("the lock shows only when the viewer reaches it: pieces before a boundary still play, however early the refusal came", async () => {
  const live = await SealedMadeUpLive.begin({ keys: new MadeUpKeys([1, 2]) });
  const viewer = watch(live, live.keys.desk([1]));
  for (let i = 1; i <= 8; i++) {
    viewer.session.applyHead(
      await live.nextSealed(i === 5 ? { rekeyTo: 2 } : {}),
    );
    await settle();
  }
  const played = [];
  for (let i = 0; i < 4; i++) {
    played.push(viewer.session.take().number);
    // Piece 5 is read and refused as soon as there is room, long before the viewer gets to it.
    await settle();
    if (i < 3)
      assert.equal(
        viewer.session.lock,
        null,
        `still playing, after piece ${i + 1}`,
      );
  }
  assert.deepEqual(played, [1, 2, 3, 4]);
  assert.equal(viewer.session.lock.from, 5, "reached it");
  assert.equal(viewer.session.status(), "locked");
});

test("when several later keys are refused, the earliest one is the lock, whichever refusal comes first", async () => {
  const live = await SealedMadeUpLive.begin({
    keys: new MadeUpKeys([1, 2, 3]),
  });
  let release;
  const desk = {
    keyFor: (request) => {
      if (request.period === 1) {
        return Promise.resolve({
          ok: true,
          key: live.keys.held.get(1).slice(),
        });
      }
      if (request.period === 2) {
        return Promise.resolve({ ok: false, reason: "not-held" });
      }
      return new Promise((resolve) => {
        release = () => resolve({ ok: false, reason: "not-held" });
      });
    },
  };
  const viewer = watch(live, desk);
  for (let i = 1; i <= 8; i++) {
    const rekey = i === 5 ? { rekeyTo: 2 } : i === 6 ? { rekeyTo: 3 } : {};
    viewer.session.applyHead(await live.nextSealed(rekey));
    await settle();
  }
  assert.deepEqual(
    takeAll(viewer.session).map((p) => p.number),
    [1, 2, 3, 4],
  );
  await settle();
  // Piece 5 is refused (period 2) while the period-3 key is still being waited for; then period 3 is refused too.
  assert.ok(release, "the later key was asked for");
  release();
  await settle();
  assert.equal(viewer.session.lock.from, 5, "not the later boundary");
  assert.equal(viewer.session.lock.period, 2);
  assert.equal(viewer.session.status(), "locked");
});

test("a refusal that comes after the viewer has gone leaves no lock behind, and closing the session closes its opener", async () => {
  const live = await SealedMadeUpLive.begin();
  let answer;
  const desk = {
    keyFor: () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  };
  const viewer = watch(live, desk);
  let closes = 0;
  const realClose = viewer.ring.close.bind(viewer.ring);
  viewer.ring.close = () => {
    closes += 1;
    realClose();
  };
  viewer.session.applyHead(await live.nextSealed());
  await settle();
  viewer.session.close();
  assert.equal(closes, 1, "the opener was closed with the session");
  answer({ ok: false, reason: "not-held" });
  await settle();
  assert.equal(viewer.session.lock, null);
  assert.notEqual(viewer.session.status(), "locked");
});
