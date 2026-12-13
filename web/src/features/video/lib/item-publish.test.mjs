// Putting a video up for sale: the order of the steps against a recording chain. The chain is the authority: a press that
// went through is never taken for success until the chain shows it, and a press is never repeated for what already landed.
// Run with: node --experimental-strip-types --test src/features/video/lib/item-publish.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { sealItemKey } from "@creaton/core/storage/seal-ibe.ts";
import { vectors } from "@creaton/core/storage/seal-testing.mjs";
import { unwrapVideoKey } from "@creaton/core/storage/video-access.ts";
import { segmentOf } from "@creaton/core/storage/video-mux.ts";
import { rewrapForItem, Sealing } from "@creaton/core/storage/video-sealing.ts";
import { bytesOf } from "@creaton/core/storage/video-testing.mjs";

import {
  proveOpens,
  SaleStop,
  MOST_PENDING,
  MOST_REMAKES,
  pendingOf,
  pendingSales,
  resumePending,
  sellItem,
  settle,
} from "./item-publish.ts";

const PLAN = "cd".repeat(32);
const TERMS = { plan: PLAN, price: 4_000_000n, flags: 0 };
const hex = (text) =>
  Buffer.from(text).toString("hex").padEnd(64, "0").slice(0, 64);

/**
 * A recording world: a chain with `count` items and the lock of each, an IO that makes the video for a number, and a wallet whose
 * answer each test chooses. `log` is every call in order.
 */
function world({ count = 0, press = "lands", reads } = {}) {
  const chain = { count, locks: new Map(), lazy: null };
  const log = [];
  let made = 0;
  let readsLeft = reads ?? Number.POSITIVE_INFINITY;
  const io = {
    async readCount() {
      log.push("readCount");
      if (readsLeft-- <= 0) throw new Error("node down");
      if (chain.lazy && chain.lazy.after-- <= 0) {
        chain.lazy.apply();
        chain.lazy = null;
      }
      return chain.count;
    },
    async readLock(n) {
      log.push(`readLock ${n}`);
      return chain.locks.get(n) ?? null;
    },
    async build(number, previous) {
      made += 1;
      log.push(`build ${number}${previous ? ` from ${previous.number}` : ""}`);
      if (io.buildFails) throw new Error("upload failed");
      return {
        number,
        listHash: hex(`list${made}`),
        lockHash: hex(`lock${made}`),
        video: { kind: "stored", ref: { n: made } },
      };
    },
    async uploadLock(built) {
      log.push(`uploadLock ${built.number}`);
      if (io.lockUploadFails) throw new Error("lock upload failed");
    },
    async prove(built) {
      log.push(`prove ${built.number}`);
      return io.proves !== false;
    },
    keep(built) {
      log.push(`keep ${built.number}`);
    },
    async press(built) {
      log.push(`press ${built.number}`);
      const apply = () => {
        // The contract's own rule: the number must be the count.
        if (chain.count !== built.number) return false;
        chain.locks.set(built.number, {
          lockHash: built.lockHash,
          listHash: built.listHash,
        });
        chain.count += 1;
        return true;
      };
      const mode = typeof press === "function" ? press(built, chain) : press;
      if (mode === "lands")
        return apply() ? { ok: true } : { ok: false, unsure: false };
      if (mode === "declined") return { ok: false, unsure: false };
      if (mode === "declined-with-words")
        return {
          ok: false,
          unsure: false,
          problem: "The wallet is on another network.",
        };
      if (mode === "unsure-with-words")
        return { ok: false, unsure: true, problem: "should never be said" };
      if (mode === "timeout-landed") {
        apply();
        return { ok: false, unsure: true };
      }
      if (mode === "timeout-late") {
        // It lands only after the page has stopped looking.
        chain.lazy = { after: 1, apply };
        return { ok: false, unsure: true };
      }
      if (mode === "ok-but-never") return { ok: true };
      throw new Error(`unknown mode ${mode}`);
    },
    async sleep(ms) {
      log.push(`sleep ${ms}`);
    },
    say(step) {
      log.push(`say ${step}`);
    },
    moved() {
      log.push("moved");
    },
  };
  return { io, chain, log };
}
const count = (log, prefix) =>
  log.filter((entry) => entry.startsWith(prefix)).length;
const quick = { waitMs: 100, gapMs: 50 };

test("a first press: made for the count, saved, checked, kept, one wallet confirm, and ok only once the chain shows it", async () => {
  const { io, chain, log } = world({ count: 3 });
  const out = await sellItem(null, io, quick);
  assert.equal(out.ok, true);
  assert.equal(out.built.number, 3);
  assert.equal(chain.count, 4);
  assert.deepEqual(chain.locks.get(3), {
    lockHash: out.built.lockHash,
    listHash: out.built.listHash,
  });
  const steps = log.filter((l) =>
    /^(build|uploadLock|prove|keep|press|say)/.test(l),
  );
  assert.deepEqual(steps, [
    "build 3",
    "say lock",
    "uploadLock 3",
    "say check",
    "prove 3",
    "keep 3",
    "say wallet",
    "press 3",
    "say network",
  ]);
  assert.equal(count(log, "press"), 1);
});

test("GUARD: a wallet that said ok while the chain does not show the item is not a success", async () => {
  const { io, chain } = world({ press: "ok-but-never" });
  const out = await sellItem(null, io, quick);
  assert.equal(out.ok, false);
  assert.equal(out.why, "unsure");
  assert.equal(chain.count, 0);
});

test("a video that does not open with its lock is stopped before the wallet is asked, and nothing is kept", async () => {
  const { io, log } = world();
  io.proves = false;
  const out = await sellItem(null, io, quick);
  assert.equal(out.ok, false);
  assert.equal(out.why, "does-not-open");
  assert.equal(count(log, "press"), 0);
  assert.equal(count(log, "keep"), 0);
});

test("an upload that fails stops with nothing asked of the wallet, and the next press reuses the same files", async () => {
  const { io, log, chain } = world();
  io.lockUploadFails = true;
  const first = await sellItem(null, io, quick);
  assert.equal(first.why, "upload");
  assert.equal(count(log, "press"), 0);
  assert.equal(chain.count, 0);
  io.lockUploadFails = false;
  const again = await sellItem(first.built, io, quick);
  assert.equal(again.ok, true);
  assert.equal(count(log, "build"), 1, "the video was made once");
});

test("a video that cannot be made at all is an upload failure with nothing sent", async () => {
  const { io, log } = world();
  io.buildFails = true;
  const out = await sellItem(null, io, quick);
  assert.equal(out.why, "upload");
  assert.equal(out.built, null);
  assert.equal(count(log, "press"), 0);
});

test("a wallet that says no leaves nothing changed, and the next press asks again with the same files", async () => {
  const answers = ["declined", "lands"];
  const { io, chain, log } = world({ press: () => answers.shift() });
  const first = await sellItem(null, io, quick);
  assert.deepEqual([first.ok, first.why], [false, "declined"]);
  assert.equal(chain.count, 0);
  const second = await sellItem(first.built, io, quick);
  assert.equal(second.ok, true);
  assert.equal(count(log, "build"), 1);
  assert.equal(count(log, "press"), 2);
});

test("GUARD: a timeout whose first transaction landed: the next press settles first, asks the wallet no second time and ends ok", async () => {
  const { io, chain, log } = world({ press: "timeout-late" });
  const first = await sellItem(null, io, quick);
  assert.deepEqual(
    [first.ok, first.why],
    [false, "unsure"],
    "nobody can tell yet",
  );
  assert.equal(chain.count, 0);
  // Now it shows up.
  chain.lazy.apply();
  chain.lazy = null;
  assert.equal(chain.count, 1);
  const pressesBefore = count(log, "press");
  const second = await sellItem(first.built, io, quick);
  assert.equal(second.ok, true);
  assert.equal(count(log, "press"), pressesBefore, "no second wallet confirm");
  assert.equal(count(log, "build"), 1, "no second seal");
  assert.equal(chain.count, 1, "no second item");
});

test("GUARD: a number refused on a second press, after our own first one landed, is ok: no new seal, no second item", async () => {
  // The first press landed but reported a failure; the second press finds the count moved (our own item) and is refused.
  const { io, chain, log } = world({ press: "timeout-landed" });
  const first = await sellItem(null, io, { waitMs: 0, gapMs: 1 });
  // The look after the press already found it landed, so this is ok straight away.
  assert.equal(first.ok, true);
  assert.equal(chain.count, 1);
  // The page, not knowing, sends the same built again: it settles and sends nothing.
  const second = await sellItem(first.built, io, quick);
  assert.equal(second.ok, true);
  assert.equal(count(log, "press"), 1);
  assert.equal(count(log, "build"), 1);
  assert.equal(chain.count, 1);
});

test("a rival post that took the number: the video is made again for the next one, said once, and goes through", async () => {
  const { io, chain, log } = world({ count: 2 });
  // The rival lands between our build and our press.
  const original = io.build;
  io.build = async (number, previous) => {
    const built = await original(number, previous);
    if (!previous) {
      chain.locks.set(number, {
        lockHash: hex("rival lock"),
        listHash: hex("rival list"),
      });
      chain.count += 1;
    }
    return built;
  };
  const out = await sellItem(null, io, quick);
  assert.equal(out.ok, true);
  assert.equal(out.built.number, 3);
  assert.deepEqual(
    log.filter((l) => l.startsWith("build")),
    ["build 2", "build 3 from 2"],
  );
  assert.equal(count(log, "moved"), 1, "said once");
  assert.equal(
    count(log, "press"),
    1,
    "one wallet confirm, for the number that was free",
  );
  assert.equal(chain.count, 4);
});

test("a rival that keeps taking the number stops the step after a few tries, with the video kept", async () => {
  const { io, chain, log } = world({ count: 0 });
  const original = io.build;
  io.build = async (number, previous) => {
    const built = await original(number, previous);
    chain.locks.set(number, {
      lockHash: hex(`rival ${number}`),
      listHash: hex("x"),
    });
    chain.count = number + 1;
    return built;
  };
  const out = await sellItem(null, io, quick);
  assert.deepEqual([out.ok, out.why], [false, "moved"]);
  assert.equal(count(log, "build"), 1 + MOST_REMAKES);
  assert.equal(count(log, "press"), 0);
  assert.notEqual(out.built, null);
});

test("a chain that cannot be read stops the step as 'could not check' before anything is saved or asked", async () => {
  const { io, log } = world({ reads: 0 });
  const out = await sellItem(null, io, quick);
  assert.deepEqual([out.ok, out.why], [false, "unreadable"]);
  assert.equal(count(log, "uploadLock"), 0);
  assert.equal(count(log, "press"), 0);
});

test("a read that fails after the wallet was asked says 'cannot tell', never that nothing happened", async () => {
  const { io } = world({ press: "lands" });
  // Reads: the count to build (1), the settle before pressing (2); the look after the press fails.
  let reads = 0;
  const original = io.readCount;
  io.readCount = async () => {
    reads += 1;
    if (reads > 2) throw new Error("node down");
    return original();
  };
  const out = await sellItem(null, io, quick);
  assert.deepEqual([out.ok, out.why], [false, "unsure"]);
  assert.doesNotMatch(
    out.words,
    /Nothing was charged/,
    "a confirm may be landing: no sentence may say nothing was charged",
  );
  assert.match(out.words, /cannot tell/);
});

test("GUARD: a read that throws while waiting for the confirmation after the press is 'unsure', not 'could not check'", async () => {
  // The wallet said ok; the first look after the press (inside the wait) throws.
  const { io, chain, log } = world({ press: "lands" });
  const original = io.readCount;
  let afterPress = false;
  const press = io.press;
  io.press = async (b) => {
    const answer = await press(b);
    afterPress = true;
    return answer;
  };
  io.readCount = async () => {
    if (afterPress) throw new Error("node blinked");
    return original();
  };
  const out = await sellItem(null, io, quick);
  assert.deepEqual([out.ok, out.why], [false, "unsure"]);
  assert.equal(chain.count, 1, "the confirm did land");
  assert.equal(count(log, "press"), 1);
  // Pressing again settles first, finds it landed, and asks the wallet no second time.
  afterPress = false;
  const again = await sellItem(out.built, io, quick);
  assert.equal(again.ok, true);
  assert.equal(count(log, "press"), 1);
});

test("GUARD: a video that cannot be made again after another post took the number (the wallet was asked) never says nothing was charged", async () => {
  // The first press does not land and another post takes the number; making the video again fails.
  const { io, chain } = world({
    count: 0,
    press: (_b, c) => {
      c.count = 1;
      c.locks.set(0, { lockHash: hex("rival"), listHash: hex("rival") });
      return "declined";
    },
  });
  const build = io.build;
  io.build = async (number, previous) => {
    if (previous) throw new Error("upload failed");
    return build(number, previous);
  };
  const out = await sellItem(null, io, quick);
  assert.equal(out.ok, false);
  assert.equal(out.why, "remake");
  assert.doesNotMatch(out.words, /Nothing was charged/);
  assert.equal(chain.count, 1);
  // A failure before the wallet is asked still says so.
  const early = world({ reads: 0 });
  const before = await sellItem(null, early.io, quick);
  assert.equal(before.why, "unreadable");
  assert.doesNotMatch(before.words, /Nothing was charged/);
  const up = world({ count: 0 });
  up.io.buildFails = true;
  assert.match(
    (await sellItem(null, up.io, quick)).words,
    /Nothing was charged/,
  );
});

test("settle: free below the count, landed for our own pair, taken for another's", async () => {
  const chain = { count: 3, lock: { lockHash: hex("a"), listHash: hex("b") } };
  const io = {
    readCount: async () => chain.count,
    readLock: async () => chain.lock,
  };
  const ours = { number: 2, lockHash: hex("a"), listHash: hex("b") };
  assert.equal(await settle(io, ours), "landed");
  assert.equal(
    await settle(io, { ...ours, lockHash: hex("z") }),
    "taken",
    "a different lock",
  );
  assert.equal(
    await settle(io, { ...ours, listHash: hex("z") }),
    "taken",
    "a different list",
  );
  assert.equal(await settle(io, { ...ours, number: 3 }), "free");
  assert.equal(
    await settle({ ...io, readLock: async () => null }, ours),
    "taken",
    "the count moved and no pair is ours",
  );
});

// --- the pending record ------------------------------------------------------------------------------------------------------

const memory = () => {
  let text = null;
  return { read: () => text, write: (v) => (text = v), peek: () => text };
};
const built = (n) => ({
  number: n,
  listHash: hex(`l${n}`),
  lockHash: hex(`k${n}`),
  video: { kind: "stored", ref: { list: { hash: hex(`l${n}`) } } },
});

test("the pending record: one per project and number, bounded, read back whole, and cleared by record", () => {
  const storage = memory();
  const pending = pendingSales(storage);
  assert.equal(pending.read(PLAN, 5), null);
  const record = pendingOf(TERMS, built(5));
  assert.equal(pending.write(record), true);
  assert.deepEqual(pending.read(PLAN, 5), record);
  assert.deepEqual(
    pending.read(PLAN.toUpperCase(), 5),
    record,
    "plans are looked up in lower case",
  );
  assert.equal(pending.read(PLAN, 6), null, "another number is another note");
  // The same number again (a try made again) replaces its own note.
  const again = pendingOf(TERMS, { ...built(5), lockHash: hex("again") });
  pending.write(again);
  assert.deepEqual(pending.read(PLAN, 5), again);
  assert.equal(pending.all().length, 1);
  for (let i = 0; i < MOST_PENDING + 3; i++)
    pending.write(pendingOf({ ...TERMS, plan: hex(`plan${i}`) }, built(i)));
  assert.ok(JSON.parse(storage.peek()).length <= MOST_PENDING);
  assert.equal(
    pending.clearIf(pendingOf({ ...TERMS, plan: hex("plan10") }, built(10))),
    true,
  );
  assert.equal(pending.read(hex("plan10"), 10), null);
});

test("GUARD: the next sale for a project does not replace the note of an earlier sale that landed and was never posted", () => {
  const pending = pendingSales(memory());
  const first = pendingOf(TERMS, built(1));
  const second = pendingOf(TERMS, built(2));
  pending.write(first);
  pending.write(second);
  assert.deepEqual(
    pending.all().map((p) => p.number),
    [1, 2],
    "both notes of one project survive",
  );
  assert.deepEqual(pending.read(PLAN, 1), first);
  assert.deepEqual(pending.read(PLAN, 2), second);
  // Posting the second drops only the second.
  assert.equal(pending.clearIf(second), true);
  assert.deepEqual(pending.read(PLAN, 1), first);
});

test("GUARD: clearIf drops a note only while every part of it is the same: project, number, lock and list", () => {
  const storage = memory();
  const pending = pendingSales(storage);
  const held = pendingOf(TERMS, built(3));
  pending.write(held);
  const other = (patch) => ({ ...held, ...patch });
  for (const [name, record] of [
    ["another project", other({ plan: hex("elsewhere") })],
    ["another number", other({ number: 4 })],
    ["another lock", other({ lockHash: hex("another-lock") })],
    ["another list", other({ listHash: hex("another-list") })],
  ]) {
    assert.equal(pending.clearIf(record), false, name);
    assert.deepEqual(pending.read(PLAN, 3), held, `${name}: the note stays`);
  }
  assert.equal(pending.clearIf(held), true);
  assert.deepEqual(pending.all(), []);
  assert.equal(pending.clearIf(held), false, "nothing left to drop");
});

test("a pending record that is not one, or storage that is not JSON, is no record; storage that refuses to write says so", () => {
  const storage = memory();
  storage.write(JSON.stringify([{ plan: PLAN, number: "5" }, "x", null]));
  assert.equal(pendingSales(storage).read(PLAN, 5), null);
  storage.write("not json");
  assert.equal(pendingSales(storage).read(PLAN, 5), null);
  const full = {
    read: () => null,
    write: () => {
      throw new Error("full");
    },
  };
  assert.equal(pendingSales(full).write(pendingOf(TERMS, built(1))), false);
});

test("a pending record found after a reload: landed means only the post is left; a number another post took is dead; one not on the chain yet is kept", async () => {
  const record = pendingOf(TERMS, built(2));
  const chain = {
    count: 3,
    lock: { lockHash: record.lockHash, listHash: record.listHash },
  };
  const io = {
    readCount: async () => chain.count,
    readLock: async () => chain.lock,
  };
  assert.equal(await resumePending(record, io), "landed");
  chain.count = 2;
  assert.equal(
    await resumePending(record, io),
    "free",
    "not on the chain yet: a confirmation sent before the page went may still land",
  );
  chain.count = 3;
  chain.lock = { lockHash: hex("other"), listHash: hex("other") };
  assert.equal(
    await resumePending(record, io),
    "taken",
    "another post took the number",
  );
  assert.equal(
    await resumePending(record, {
      ...io,
      readCount: async () => {
        throw new Error("down");
      },
    }),
    "unreadable",
  );
});

// --- proveOpens, with the real crypto ---------------------------------------------------------------------------------------

const bytes32 = (hexText) => Uint8Array.from(Buffer.from(hexText, "hex"));
const serverKeys = vectors.servers.map((x) => ({
  id: bytes32(x.id),
  publicKey: bytes32(x.public_key),
}));

/** A video of one scrambled segment sealed for item `item` under `itemKey`, and the lock sealed to the servers. */
async function madeItem(item, itemKey, { sealedKey = itemKey } = {}) {
  const sealing = new Sealing({ clearSegments: 0 });
  const track = sealing.track();
  const plain = segmentOf(1, 0, [
    { data: bytesOf(300, 7), duration: 1000, key: true },
  ]);
  const stored = await track.seal(plain, 1);
  const access = await sealing.finish({
    plan: PLAN,
    item,
    periodKey: itemKey,
    packHashes: ["a".repeat(64)],
  });
  const lock = await sealItemKey({
    chainId: vectors.chain_id,
    access: vectors.access,
    plan: bytes32(PLAN),
    item,
    servers: serverKeys,
    threshold: 2,
    periodKey: sealedKey,
  });
  return {
    sealing,
    access,
    proof: {
      header: lock.header,
      box: lock.box,
      shares: lock.shares,
      access,
      itemKey,
      probe: sealing.probeOf(0),
      stored,
    },
  };
}
const key = (n) => new Uint8Array(32).fill(n);

test("proveOpens: a video made for an item opens by the buyer's own path, fresh and after the key lock is made again for another number", async () => {
  const itemKey = key(9);
  const made = await madeItem(4, itemKey);
  assert.equal(await proveOpens(made.proof), true);
  const moved = await rewrapForItem({
    access: made.access,
    oldItemKey: itemKey,
    newNumber: 5,
  });
  // The lock must be sealed for the new number too, as the page does when it makes the lock again.
  const lock = await sealItemKey({
    chainId: vectors.chain_id,
    access: vectors.access,
    plan: bytes32(PLAN),
    item: 5,
    servers: serverKeys,
    threshold: 2,
    periodKey: itemKey,
  });
  assert.equal(
    await proveOpens({
      ...made.proof,
      access: moved,
      header: lock.header,
      box: lock.box,
      shares: lock.shares,
    }),
    true,
  );
});

test("GUARD: proveOpens refuses a key that is not the one the lock holds, a lock sealed under another key, a key lock that is another item's, and bytes that are not the segment", async () => {
  const itemKey = key(9);
  const made = await madeItem(4, itemKey);
  assert.equal(
    await proveOpens({ ...made.proof, itemKey: key(10) }),
    false,
    "the key the page holds is not the lock's",
  );
  const other = await madeItem(4, itemKey, { sealedKey: key(11) });
  assert.equal(
    await proveOpens({
      ...made.proof,
      header: other.proof.header,
      box: other.proof.box,
      shares: other.proof.shares,
    }),
    false,
    "the lock holds another key",
  );
  const another = await madeItem(4, key(12));
  assert.equal(
    await proveOpens({ ...made.proof, access: another.access }),
    false,
    "the video key is wrapped for another item key",
  );
  const changed = Uint8Array.from(made.proof.stored);
  changed[changed.length >> 1] ^= 0xff;
  assert.equal(
    await proveOpens({ ...made.proof, stored: changed }),
    false,
    "the stored segment is not what was made",
  );
});

test("GUARD: proveOpens wipes the video key it opened, on the way to true and on the way to false", async () => {
  const itemKey = key(9);
  const made = await madeItem(4, itemKey);
  const opened = [];
  const unwrap = async (access, k) => {
    const videoKey = await unwrapVideoKey(access, k);
    opened.push(videoKey);
    return videoKey;
  };
  assert.equal(await proveOpens({ ...made.proof, unwrap }), true);
  const changed = Uint8Array.from(made.proof.stored);
  changed[0] ^= 0xff;
  assert.equal(
    await proveOpens({ ...made.proof, stored: changed, unwrap }),
    false,
  );
  assert.equal(opened.length, 2);
  for (const videoKey of opened)
    assert.deepEqual([...videoKey], new Array(32).fill(0), "wiped");
});

test("a stop the video's maker names itself (a key that could not be kept) ends the sale with that stop, and nothing is sent to the wallet", async () => {
  const w = world({ count: 0 });
  w.io.build = async () => {
    throw new SaleStop("unreadable");
  };
  const out = await sellItem(null, w.io, { waitMs: 0, gapMs: 0 });
  assert.equal(out.ok, false);
  assert.equal(out.why, "unreadable");
  assert.ok(
    !w.log.some((entry) => String(entry).startsWith("press")),
    "no wallet press",
  );
});

test("a wallet that stopped for a reason of its own says that reason, not 'you did not confirm'; a call that may have landed never says it", async () => {
  const stopped = world({ press: "declined-with-words" });
  const out = await sellItem(null, stopped.io, quick);
  assert.deepEqual([out.ok, out.why], [false, "declined"]);
  assert.equal(out.words, "The wallet is on another network.");
  // Without a sentence of its own the stop keeps the words for a plain "no".
  const plain = await sellItem(null, world({ press: "declined" }).io, quick);
  assert.match(plain.words, /You did not confirm/);
  // A call that may have landed is "cannot tell yet", whatever else the press said.
  const unsure = await sellItem(
    null,
    world({ press: "unsure-with-words" }).io,
    quick,
  );
  assert.equal(unsure.why, "unsure");
  assert.match(unsure.words, /cannot tell yet/);
  assert.doesNotMatch(unsure.words, /should never/);
});

test("a key that could not be kept, servers that did not answer and a note that could not be kept each stop the sale in their own words, with nothing sent to the wallet", async () => {
  for (const [why, pattern] of [
    ["keys", /could not keep the key/],
    ["servers", /could not reach the services/],
    ["record", /could not keep a note/],
  ]) {
    const w = world();
    w.io.build = async () => {
      throw new SaleStop(why);
    };
    const out = await sellItem(null, w.io, quick);
    assert.equal(out.why, why);
    assert.match(out.words, pattern);
    assert.match(out.words, /Nothing was charged/);
    assert.equal(count(w.log, "press"), 0);
  }
  // The note refused after the video is made and checked: the wallet is not asked, and the video is kept for the next press.
  const w = world();
  w.io.keep = () => {
    throw new SaleStop("record");
  };
  const out = await sellItem(null, w.io, quick);
  assert.equal(out.why, "record");
  assert.ok(out.built, "the video is kept");
  assert.equal(count(w.log, "press"), 0);
});
