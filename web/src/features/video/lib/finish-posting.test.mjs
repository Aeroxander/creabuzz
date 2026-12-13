// "Finish posting": which pending sales are offered after a reload, and the post that finishes one.
// Run with: node --experimental-strip-types --test src/features/video/lib/finish-posting.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { videoOf } from "@creaton/core/social/post-video.ts";

import { finishingPost, findOffers, offerFor } from "./finish-posting.ts";
import { pendingOf, pendingSales } from "./item-publish.ts";

const hex = (text) =>
  Buffer.from(text).toString("hex").padEnd(64, "0").slice(0, 64);
const PLAN_A = hex("plan-a");
const PLAN_B = hex("plan-b");
const memory = () => {
  let text = null;
  return { read: () => text, write: (v) => (text = v) };
};
const sale = (plan, number) => ({
  plan,
  price: 4_000_000n,
  flags: 0,
  number,
  listHash: hex(`list${plan}${number}`),
  lockHash: hex(`lock${plan}${number}`),
  video: {
    kind: "stored",
    ref: {
      list: { hash: hex(`list${plan}${number}`), bytes: 400 },
      listUrl: `http://127.0.0.1:1/media/${hex(`list${plan}${number}`)}.json`,
      posterUrl: null,
      width: 1280,
      height: 720,
      durationMs: 6000,
    },
  },
});
const noteOf = (made) =>
  pendingOf(
    { plan: made.plan, price: made.price, flags: made.flags },
    {
      number: made.number,
      listHash: made.listHash,
      lockHash: made.lockHash,
      video: made.video,
    },
  );

/** A chain where each plan has `count` items and the stored pair of each number is what `locks` says. */
function chainWith(plans) {
  const reads = [];
  return {
    reads,
    chainOf: (plan) => ({
      readCount: async () => {
        reads.push(`count ${plan}`);
        const held = plans[plan];
        if (held === "down") throw new Error("node down");
        return held.count;
      },
      readLock: async (n) => plans[plan].locks.get(n) ?? null,
    }),
  };
}

function setup(notes, plans) {
  const storage = memory();
  const pending = pendingSales(storage);
  for (const made of notes) pending.write(noteOf(made));
  return { pending, ...chainWith(plans) };
}

test("a sale the network shows is offered; one that is not on the network yet is kept and not offered; one whose number another post took is dropped", async () => {
  const landed = sale(PLAN_A, 2);
  const waiting = sale(PLAN_B, 0);
  const world = setup([landed, waiting], {
    [PLAN_A]: {
      count: 3,
      locks: new Map([
        [2, { lockHash: landed.lockHash, listHash: landed.listHash }],
      ]),
    },
    [PLAN_B]: { count: 0, locks: new Map() },
  });
  const looked = await findOffers(world);
  assert.deepEqual(
    looked.offers.map((o) => o.plan),
    [PLAN_A],
  );
  assert.equal(
    looked.waiting,
    true,
    "the sale not on the network yet may still land",
  );
  assert.equal(
    world.pending.all().length,
    2,
    "the sale not on the network yet keeps its note",
  );

  const rival = {
    count: 1,
    locks: new Map([[0, { lockHash: hex("other"), listHash: hex("other") }]]),
  };
  const taken = setup([sale(PLAN_B, 0)], { [PLAN_B]: rival });
  assert.deepEqual(await findOffers(taken), { offers: [], waiting: false });
  assert.deepEqual(
    taken.pending.all(),
    [],
    "a number another post took is dead",
  );
});

test("a network that cannot be read offers nothing and drops nothing", async () => {
  const world = setup([sale(PLAN_A, 1)], { [PLAN_A]: "down" });
  assert.deepEqual(await findOffers(world), { offers: [], waiting: true });
  assert.equal(world.pending.all().length, 1);
});

test("a project whose reads throw before they answer is skipped, the others still offered", async () => {
  const good = sale(PLAN_B, 0);
  const world = setup([sale(PLAN_A, 0), good], {
    [PLAN_B]: {
      count: 1,
      locks: new Map([
        [0, { lockHash: good.lockHash, listHash: good.listHash }],
      ]),
    },
  });
  const { offers } = await findOffers({
    pending: world.pending,
    chainOf: (plan) => {
      if (plan === PLAN_A) throw new Error("no such project");
      return world.chainOf(plan);
    },
  });
  assert.deepEqual(
    offers.map((o) => o.plan),
    [PLAN_B],
  );
});

test("a sale the network shows whose note cannot make a post is not offered, and its note stays", async () => {
  const landed = sale(PLAN_A, 0);
  const broken = noteOf(landed);
  broken.video = { kind: "stored", ref: { list: { hash: "nope", bytes: 1 } } };
  const storage = memory();
  const pending = pendingSales(storage);
  pending.write(broken);
  const chain = chainWith({
    [PLAN_A]: {
      count: 1,
      locks: new Map([
        [0, { lockHash: landed.lockHash, listHash: landed.listHash }],
      ]),
    },
  });
  assert.deepEqual(await findOffers({ pending, chainOf: chain.chainOf }), {
    offers: [],
    waiting: false,
  });
  assert.equal(pending.all().length, 1);
});

test("a note is dropped only while it is still the same sale; another sale of the project keeps its own note", () => {
  const storage = memory();
  const pending = pendingSales(storage);
  const first = noteOf(sale(PLAN_A, 1));
  const second = noteOf(sale(PLAN_A, 2));
  pending.write(first);
  pending.write(second);
  assert.equal(pending.all().length, 2, "both notes of the project are kept");
  assert.equal(pending.clearIf(second), true);
  assert.deepEqual(pending.read(PLAN_A, 1), first);
  assert.equal(pending.read(PLAN_A, 2), null);
  assert.equal(pending.clearIf(second), false, "nothing left to drop");
  assert.equal(pending.clearIf(first), true);
});

test("two sales of one project that both landed are both offered", async () => {
  const one = sale(PLAN_A, 1);
  const two = sale(PLAN_A, 2);
  const world = setup([one, two], {
    [PLAN_A]: {
      count: 3,
      locks: new Map([
        [1, { lockHash: one.lockHash, listHash: one.listHash }],
        [2, { lockHash: two.lockHash, listHash: two.listHash }],
      ]),
    },
  });
  const { offers } = await findOffers(world);
  assert.deepEqual(
    offers.map((o) => o.number),
    [1, 2],
  );
});

test("the post that finishes a sale carries the video that was put up for sale, and the words, which may be empty", () => {
  const record = noteOf(sale(PLAN_A, 3));
  const withWords = finishingPost(record, "Here it is");
  assert.equal(withWords.content, "Here it is");
  const carried = videoOf(withWords, () => true);
  assert.equal(carried?.ref.list.hash, record.video.ref.list.hash);
  const silent = finishingPost(record, "");
  assert.equal(silent.content, "");
  assert.ok(videoOf(silent, () => true));
});

test("the sheet that has just sold a video is offered that sale and never an earlier one that also waits, whatever the order the notes were written in", async () => {
  const earlier = sale(PLAN_A, 1);
  const justNow = sale(PLAN_A, 2);
  const world = setup([earlier, justNow], {
    [PLAN_A]: {
      count: 3,
      locks: new Map([
        [1, { lockHash: earlier.lockHash, listHash: earlier.listHash }],
        [2, { lockHash: justNow.lockHash, listHash: justNow.listHash }],
      ]),
    },
  });
  const { offers } = await findOffers(world);
  // The home composer offers the oldest waiting sale: the order is write order, so the sale made just now comes last.
  assert.equal(offerFor(offers, null)?.number, 1);
  assert.equal(offerFor(offers, undefined)?.number, 1);
  // The sheet names its own sale.
  assert.equal(offerFor(offers, noteOf(justNow))?.number, 2);
  assert.equal(offerFor(offers, noteOf(earlier))?.number, 1);
});

test("a sale that is not among the offers (not shown by the network yet) is offered as nothing, not as another sale", () => {
  const waiting = noteOf(sale(PLAN_A, 1));
  assert.equal(offerFor([waiting], noteOf(sale(PLAN_A, 2))), null);
  // The same project and number with another lock or list is another sale.
  assert.equal(
    offerFor([waiting], { ...waiting, lockHash: hex("another lock") }),
    null,
  );
  assert.equal(offerFor([], null), null);
  assert.equal(offerFor([], noteOf(sale(PLAN_A, 2))), null);
});
