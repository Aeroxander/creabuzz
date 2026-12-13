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
  assert.deepEqual([out.ok, out.why], [false, "unreadable"]);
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

test("the pending record: one per plan, bounded, read back whole, and cleared", () => {
  const storage = memory();
  const pending = pendingSales(storage);
  assert.equal(pending.read(PLAN), null);
  const record = pendingOf(TERMS, built(5));
  assert.equal(pending.write(record), true);
  assert.deepEqual(pending.read(PLAN), record);
  assert.deepEqual(
    pending.read(PLAN.toUpperCase()),
    record,
    "plans are looked up in lower case",
  );
  pending.write(pendingOf(TERMS, built(6)));
  assert.equal(
    pending.read(PLAN).number,
    6,
    "a second record for the plan replaces the first",
  );
  for (let i = 0; i < MOST_PENDING + 3; i++)
    pending.write(pendingOf({ ...TERMS, plan: hex(`plan${i}`) }, built(i)));
  assert.ok(JSON.parse(storage.peek()).length <= MOST_PENDING);
  pending.clear(hex("plan10"));
  assert.equal(pending.read(hex("plan10")), null);
});

test("a pending record that is not one, or storage that is not JSON, is no record; storage that refuses to write says so", () => {
  const storage = memory();
  storage.write(JSON.stringify([{ plan: PLAN, number: "5" }, "x", null]));
  assert.equal(pendingSales(storage).read(PLAN), null);
  storage.write("not json");
  assert.equal(pendingSales(storage).read(PLAN), null);
  const full = {
    read: () => null,
    write: () => {
      throw new Error("full");
    },
  };
  assert.equal(pendingSales(full).write(pendingOf(TERMS, built(1))), false);
});

test("a pending record found after a reload: landed means only the post is left; anything else means it is gone", async () => {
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
    "gone",
    "never put up: the files that made it are gone with the page",
  );
  chain.count = 3;
  chain.lock = { lockHash: hex("other"), listHash: hex("other") };
  assert.equal(
    await resumePending(record, io),
    "gone",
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
