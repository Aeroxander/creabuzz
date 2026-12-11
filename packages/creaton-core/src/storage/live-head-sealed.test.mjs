// The head of a SEALED live: it carries the keys that govern its window, and an open live's head is written exactly as it
// always was.
// Run with: node --experimental-strip-types --test src/storage/live-head-sealed.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { checkNext, parseHead, signHead } from "./live-head.ts";
import { MadeUpLive } from "./live-testing.mjs";
import { MadeUpKeys, SealedMadeUpLive } from "./live-sealed-testing.mjs";

const read = (live, text) => {
  const head = parseHead(text, live.key, live.session);
  assert.equal(typeof head, "object", `the head should read: ${head}`);
  return head;
};

/** The content of the next head with `change` applied, signed by the live's key as it is (so only the content is bad). */
function changed(live, change) {
  const content = { v: 1, ...structuredClone(live.content()) };
  change(content);
  return parseHead(live.signRaw(content), live.key, live.session);
}

test("an open live's head is written exactly as before: the same fields in the same order, no access, and nothing about one", () => {
  const live = new MadeUpLive();
  live.closePiece();
  const content = live.content();
  const text = signHead(live.secret, content, 1_700_000_001);
  const note = JSON.parse(text);
  assert.equal(
    note.content,
    JSON.stringify({
      v: 1,
      session: content.session,
      seq: 1,
      previous: null,
      pieceMs: 1000,
      ended: false,
      tracks: content.tracks,
      pieces: content.pieces,
    }),
  );
  assert.equal(note.content.includes("access"), false);
  const head = read(live, text);
  assert.equal("access" in head, false);
});

test("a sealed head carries the keys of its window, read back whole", async () => {
  const live = await SealedMadeUpLive.begin({ keys: new MadeUpKeys([1, 2]) });
  const first = read(live, await live.nextSealed());
  assert.deepEqual(first.access, { epochs: live.sealer.epochs });
  assert.equal(first.access.epochs[0].from, 1);
  const note = JSON.parse(await live.nextSealed());
  assert.equal(Object.keys(JSON.parse(note.content)).at(-1), "access");
});

test("a sealed live's head with a field of the access block that is not right is refused whole", async () => {
  const live = await SealedMadeUpLive.begin();
  await live.closeSealed();
  assert.equal(
    changed(live, (c) => (c.access = null)),
    "unreadable",
  );
  assert.equal(
    changed(live, (c) => (c.access = {})),
    "unreadable",
  );
  assert.equal(
    changed(live, (c) => (c.access.epochs[0].from = 2)),
    "unreadable",
    "no key governs the window's first piece",
  );
  assert.equal(
    changed(live, (c) => (c.access.epochs[0].slots = { sound: 0 })),
    "unreadable",
    "a slot for a track the live does not have",
  );
  assert.equal(
    changed(live, (c) => (c.access.epochs[0].wrappedKey = "00")),
    "unreadable",
  );
  assert.equal(
    changed(live, (c) => (c.extra = 1)),
    "unreadable",
  );
  assert.equal(
    typeof changed(live, () => {}),
    "object",
    "the unchanged head is fine",
  );
});

test("a head cannot name a key for a piece past its newest, nor one for pieces its window has left", async () => {
  const live = await SealedMadeUpLive.begin({ keys: new MadeUpKeys([1, 2]) });
  await live.nextSealed();
  await live.closeSealed({ rekeyTo: 2 });
  // The key from piece 2 is named by a head whose newest piece is 1: refused.
  const early = structuredClone(live.content());
  early.pieces = early.pieces.slice(0, 1);
  assert.equal(
    parseHead(live.signRaw({ v: 1, ...early }), live.key, live.session),
    "unreadable",
  );
});

test("a head follows another only if it keeps every key it named: the live does not turn open, a key is not changed, a new key starts at a new piece", async () => {
  const live = await SealedMadeUpLive.begin({ keys: new MadeUpKeys([1, 2]) });
  const a = read(live, await live.nextSealed());
  const b = read(live, await live.nextSealed());
  assert.equal(checkNext(a, b, false), null);

  // The key at the boundary: piece 3 is the first under key 2.
  const c = read(live, await live.nextSealed({ rekeyTo: 2 }));
  assert.equal(c.access.epochs.length, 2);
  assert.equal(c.access.epochs[1].from, 3);
  assert.equal(
    checkNext(b, c, false),
    null,
    "a new key from the next piece is a fine next head",
  );

  // The same head with the key swapped for another live's: refused.
  const other = await SealedMadeUpLive.begin({ keys: new MadeUpKeys([1, 2]) });
  await other.nextSealed();
  const swapped = structuredClone(b);
  swapped.seq = 3;
  swapped.previous = b.id;
  swapped.pieces = c.pieces;
  swapped.access = { epochs: [other.sealer.epochs[0]] };
  assert.equal(
    checkNext(b, swapped, false),
    "changed",
    "a different key for pieces already named",
  );

  // A sealed live's next head with no keys at all, and the other way round.
  const open = structuredClone(b);
  delete open.access;
  open.seq = 3;
  open.previous = b.id;
  assert.equal(checkNext(b, open, false), "changed", "sealed turning open");
  const plain = new MadeUpLive();
  const o1 = read(plain, plain.next());
  const sealedNext = structuredClone(o1);
  sealedNext.access = a.access;
  sealedNext.seq = 2;
  sealedNext.previous = o1.id;
  assert.equal(
    checkNext(o1, sealedNext, false),
    "changed",
    "open turning sealed",
  );

  // A new key that starts at a piece the earlier head already named.
  const late = structuredClone(c);
  late.access = structuredClone(c.access);
  late.access.epochs[1].from = 2;
  assert.equal(
    checkNext(b, late, false),
    "changed",
    "a key over a piece already named",
  );
});
