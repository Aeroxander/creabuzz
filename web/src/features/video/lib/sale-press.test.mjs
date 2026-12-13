// The one press of the wallet that puts a made video up for sale: the call, the stops in plain words, and what may have landed.
// Run with: node --experimental-strip-types --test src/features/video/lib/sale-press.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { WalletStepError } from "@creaton/core/pot/send/wallet-types.ts";
import { publishItemCall } from "@creaton/core/storage/access-write.ts";

import { SALE_COPY } from "./sale-copy.ts";
import { explainPublish, pressSale } from "./sale-press.ts";

const PLAN = "ab".repeat(32);
const SALES = `0x${"5a".repeat(20)}`;
const built = {
  number: 6,
  lockHash: "11".repeat(32),
  listHash: "22".repeat(32),
  video: { kind: "stored", ref: {} },
};
const terms = { plan: PLAN, price: 4_000_000n, flags: 2 };

/** A press that records what it was given and answers as the test says. */
function world({ settled = "free", answer }) {
  const seen = [];
  const press = async (input) => {
    seen.push(input);
    return answer(input);
  };
  const run = pressSale({
    wallet: { stand: "in" },
    account: "0xabc",
    chainId: 31337,
    sales: SALES,
    terms,
    settle: async () => settled,
    press,
  });
  return { run, seen };
}

test("the press sends the one call that puts this video up for sale, named for this video, with the wallet it was given", async () => {
  const w = world({
    answer: async () => ({ ok: true, result: {}, detail: "" }),
  });
  assert.deepEqual(await w.run(built), { ok: true });
  assert.equal(w.seen.length, 1);
  const [input] = w.seen;
  assert.equal(input.account, "0xabc");
  assert.equal(input.chainId, 31337);
  assert.equal(input.problemAction, "sell");
  assert.equal(input.action, `sell:publish:${PLAN}`);
  assert.equal(input.detail, `publish:6:${built.lockHash}:${built.listHash}`);
  assert.deepEqual(input.calls, [
    publishItemCall({
      access: SALES,
      plan: PLAN,
      expectedNumber: 6,
      price: 4_000_000n,
      flags: 2,
      lockHash: built.lockHash,
      listHash: built.listHash,
    }),
  ]);
});

test("GUARD: a call still waiting, or one the wallet replaced, may have landed: it is not a 'no'", async () => {
  for (const reason of ["pending", "replaced"]) {
    const w = world({
      answer: async (input) => {
        input.explain(new WalletStepError(reason, 0));
        return { ok: false, problem: "later" };
      },
    });
    const answer = await w.run(built);
    assert.equal(answer.ok, false);
    assert.equal(answer.unsure, true, reason);
  }
});

test("a wallet that said no, a wrong network and a refusal of the shop are not unsure, and say their own reason", async () => {
  for (const [error, text] of [
    [new WalletStepError("failed", 0, { code: 4001 }), "You said no"],
    [new WalletStepError("wrong-network", 0), "network"],
    [
      new WalletStepError(
        "reverted",
        0,
        new Error("execution reverted: WrongNumber()"),
      ),
      "Another post",
    ],
  ]) {
    const w = world({
      answer: async (input) => {
        const words = input.explain(error);
        return { ok: false, problem: words ?? text };
      },
    });
    const answer = await w.run(built);
    assert.equal(answer.ok, false);
    assert.equal(answer.unsure, false);
    assert.match(answer.problem, new RegExp(text));
  }
  // A stop before anything was sent (the wallet shows another account) carries its sentence and is not unsure.
  const stopped = world({
    answer: async () => ({
      ok: false,
      problem: "Your wallet changed account.",
      accountChanged: true,
    }),
  });
  assert.deepEqual(await stopped.run(built), {
    ok: false,
    unsure: false,
    problem: "Your wallet changed account.",
  });
});

test("GUARD: a press that throws is unsure, never a clean 'nothing happened'", async () => {
  const w = world({
    answer: async () => {
      throw new Error("boom");
    },
  });
  assert.deepEqual(await w.run(built), { ok: false, unsure: true });
});

test("GUARD: a call the wallet replaced counts as landed only when the chain shows THIS video, and only for an earlier try of it", async () => {
  const landed = world({
    settled: "landed",
    answer: async () => ({ ok: true }),
  });
  await landed.run(built);
  const check = landed.seen[0].landed;
  const mine = { detail: landed.seen[0].detail };
  assert.equal(await check(null, "0x", mine), true);
  assert.equal(await check(null, "0x", { detail: "publish:5:x:y" }), false);
  const free = world({ settled: "free", answer: async () => ({ ok: true }) });
  await free.run(built);
  assert.equal(await free.seen[0].landed(null, "0x", mine), false);
  const taken = world({ settled: "taken", answer: async () => ({ ok: true }) });
  await taken.run(built);
  assert.equal(await taken.seen[0].landed(null, "0x", mine), false);
});

test("a refusal that means 'not you, not here' is said in the words of the composer, not the card's advice", () => {
  assert.equal(
    explainPublish(new Error("execution reverted: NeedsNotice()")),
    SALE_COPY.pairRuns,
  );
  assert.equal(
    explainPublish(new Error("execution reverted: NotSeller()")),
    SALE_COPY.notAllowed,
  );
  assert.match(
    explainPublish(new Error("execution reverted: WrongNumber()")),
    /Another post/,
  );
  assert.equal(explainPublish(new Error("nothing to do with the shop")), null);
});
