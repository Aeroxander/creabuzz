// One video put up for sale from the page's side: made while the post is written, put up when Post is pressed, forgotten once
// posted. Run with: node --experimental-strip-types --test src/features/video/lib/sale-run.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { pendingSales, SaleStop } from "./item-publish.ts";
import { SaleRun } from "./sale-run.ts";

const PLAN = "cd".repeat(32);
const TERMS = { plan: PLAN, price: 4_000_000n, flags: 0 };
const hex = (text) =>
  Buffer.from(text).toString("hex").padEnd(64, "0").slice(0, 64);

function world({
  count = 0,
  storageRefuses = false,
  press = "lands",
  memory = { text: null },
  chain = { count, locks: new Map() },
} = {}) {
  const log = [];
  let made = 0;
  const storage = {
    read: () => memory.text,
    write: (value) => {
      if (storageRefuses) throw new Error("full");
      memory.text = value;
    },
  };
  const run = new SaleRun({
    terms: TERMS,
    builder: {
      async build(number, previous) {
        made += 1;
        log.push(
          `build ${number}${previous ? ` from ${previous.number}` : ""}`,
        );
        return {
          number,
          listHash: hex(`list${made}`),
          lockHash: hex(`lock${made}`),
          video: { kind: "stored", ref: { n: made } },
        };
      },
      async uploadLock(built) {
        log.push(`uploadLock ${built.number}`);
      },
      async prove(built) {
        log.push(`prove ${built.number}`);
        return true;
      },
      dispose() {
        log.push("dispose");
      },
    },
    chain: {
      async readCount() {
        return chain.count;
      },
      async readLock(n) {
        return chain.locks.get(n) ?? null;
      },
    },
    press: async (built) => {
      log.push(`press ${built.number}`);
      if (press === "lands") {
        chain.locks.set(built.number, {
          lockHash: built.lockHash,
          listHash: built.listHash,
        });
        chain.count += 1;
        return { ok: true };
      }
      return {
        ok: false,
        unsure: false,
        problem: "You said no in your wallet. Nothing was sent.",
      };
    },
    pending: pendingSales(storage),
    sleep: async () => {},
  });
  const told = { said: [], moved: 0, say: (s) => told.said.push(s), moved_: 0 };
  told.moved = () => {
    told.moved_ += 1;
  };
  return { run, log, chain, memory, told };
}

const fast = { waitMs: 0, gapMs: 0 };

test("prepare makes the video for the number the contract will give, before the wallet is anywhere near", async () => {
  const w = world({ count: 5 });
  const built = await w.run.prepare();
  assert.equal(built.number, 5);
  assert.equal(w.run.built, built);
  assert.deepEqual(w.log, ["build 5"]);
});

test("GUARD: a network that cannot be read is a stop of its own, with nothing made", async () => {
  const w = world({ count: 5 });
  const failing = new SaleRun({
    terms: TERMS,
    builder: {
      async build() {
        w.log.push("build");
        throw new Error("must not be made");
      },
      async uploadLock() {},
      async prove() {
        return true;
      },
      dispose() {},
    },
    chain: {
      async readCount() {
        throw new Error("node down");
      },
      async readLock() {
        return null;
      },
    },
    press: async () => ({ ok: true }),
    pending: pendingSales({ read: () => null, write: () => {} }),
    sleep: async () => {},
  });
  await assert.rejects(
    () => failing.prepare(),
    (error) => error instanceof SaleStop && error.why === "unreadable",
  );
  assert.deepEqual(w.log, []);
});

test("sell: the pending note is written BEFORE the wallet is asked, the wallet once, and the answer carries the video to post", async () => {
  const w = world({ count: 2 });
  await w.run.prepare();
  const out = await w.run.sell(w.told, fast);
  assert.equal(out.ok, true);
  assert.equal(out.built.video.ref.n, 1);
  const order = w.log.filter((l) => /^(prove|press)/.test(l));
  assert.deepEqual(order, ["prove 2", "press 2"]);
  const note = w.run.pendingNote();
  assert.equal(note.plan, PLAN);
  assert.equal(note.number, 2);
  assert.equal(note.price, "4000000");
  assert.deepEqual(w.told.said, ["lock", "check", "wallet", "network"]);
});

test("GUARD: a browser that refuses to keep the note is told so and the wallet is not asked: the note is what finishes the post", async () => {
  const w = world({ storageRefuses: true });
  await w.run.prepare();
  const out = await w.run.sell(w.told, fast);
  assert.equal(out.ok, false);
  assert.equal(out.why, "record");
  assert.match(out.words, /note of this sale/);
  assert.ok(!w.log.some((l) => l.startsWith("press")), "no wallet press");
});

test("a wallet that said no says why in its own words, and the next press asks again with the same video", async () => {
  const w = world({ press: "declined" });
  await w.run.prepare();
  const first = await w.run.sell(w.told, fast);
  assert.equal(first.ok, false);
  assert.equal(first.why, "declined");
  assert.equal(first.words, "You said no in your wallet. Nothing was sent.");
  assert.equal(w.log.filter((l) => l.startsWith("build")).length, 1);
});

test("a press found the sale already on the network asks nothing: the second press after a landed one is ok with no second confirm", async () => {
  const w = world();
  await w.run.prepare();
  await w.run.sell(w.told, fast);
  const again = await w.run.sell(w.told, fast);
  assert.equal(again.ok, true);
  assert.equal(w.log.filter((l) => l.startsWith("press")).length, 1);
});

test("a rival post that took the number: the video is made again for the next one and the run keeps that video", async () => {
  const w = world({ count: 1 });
  await w.run.prepare();
  // Another post takes number 1 first.
  w.chain.locks.set(1, { lockHash: hex("rival"), listHash: hex("rival") });
  w.chain.count = 2;
  const out = await w.run.sell(w.told, fast);
  assert.equal(out.ok, true);
  assert.equal(out.built.number, 2);
  assert.equal(w.run.built.number, 2);
  assert.equal(w.told.moved_, 1);
  assert.ok(w.log.includes("build 2 from 1"));
});

test("posted drops the note that would have offered to finish the post; dispose wipes the builder", async () => {
  const w = world();
  await w.run.prepare();
  await w.run.sell(w.told, fast);
  assert.ok(w.run.pendingNote());
  w.run.posted();
  assert.equal(w.run.pendingNote(), null);
  w.run.dispose();
  assert.ok(w.log.includes("dispose"));
});

test("GUARD: posting one video drops only its own note: an earlier sale that landed and was never posted keeps its note, even for the same project", async () => {
  // One browser, one project, one network: sale 1 lands and its post never goes out; sale 2 is made and posted.
  const memory = { text: null };
  const chain = { count: 0, locks: new Map() };
  const first = world({ memory, chain });
  await first.run.prepare();
  const sold = await first.run.sell(first.told, fast);
  assert.equal(sold.ok, true);
  const second = world({ memory, chain });
  await second.run.prepare();
  const next = await second.run.sell(second.told, fast);
  assert.equal(next.ok, true);
  assert.equal(next.built.number, 1);
  const notes = () => JSON.parse(memory.text).map((n) => n.number);
  assert.deepEqual(notes(), [0, 1], "writing the second note kept the first");
  second.run.posted();
  assert.deepEqual(notes(), [0], "posting the second dropped only the second");
  assert.ok(first.run.pendingNote(), "the first sale can still be finished");
  first.run.posted();
  assert.deepEqual(notes(), []);
});
