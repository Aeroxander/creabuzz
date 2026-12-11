import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import {
  encodeParameters,
  selectorOf,
} from "@creaton/core/launchpad/evmAbi.ts";
import { PLAN_ACCESS_ABI } from "@creaton/core/storage/plan-access-abi.generated.ts";

import {
  focusKept,
  keepAccessAction,
  keepAccessView,
} from "./keep-access-view.ts";
import {
  keepAccessCalls,
  keepAccessLanded,
  keepAccessRecheck,
  keepAccessStep,
  keepAccessVerify,
} from "./keep-access-send.ts";
import { planAccessNetwork } from "./plan-access-network.ts";
import {
  KEEP_BUTTON,
  KEEP_READ_FAILED,
  KEEP_NO_LONGER,
  KEEP_NOT_CONFIRMED,
  KEEP_NOT_WRITTEN,
  keepAlready,
  keepBody,
  keepNewPeriod,
  keptLine,
  keptNote,
  offerLine,
  periodUnit,
} from "./keep-access-words.ts";

const PLAN = `0x${"ab".repeat(32)}`;
const ACCESS = "0x00000000000000000000000000000000000000ac";
const ME = "0x00000000000000000000000000000000000000aa";
const MONTH = 30 * 86_400;
const read = (over = {}) => ({
  hasTerms: true,
  backs: true,
  period: 4,
  writtenDown: false,
  periodSeconds: MONTH,
  ...over,
});

test("the line is hidden for a person who does not back, and for a plan whose runner set no private-post settings", () => {
  assert.deepEqual(
    keepAccessView({ read: read({ backs: false }), error: null }),
    { kind: "hidden" },
  );
  assert.deepEqual(
    keepAccessView({ read: read({ hasTerms: false }), error: null }),
    { kind: "hidden" },
  );
  assert.deepEqual(keepAccessView({ read: undefined, error: null }), {
    kind: "hidden",
  });
});

test("a backer the chain has not written down for the period is offered one line and one button", () => {
  const view = keepAccessView({ read: read(), error: null });
  assert.deepEqual(view, {
    kind: "offer",
    line: "Keep your access to this month's private posts, even if you stop backing later.",
    button: "Keep my access",
    period: 4,
    unit: "month",
  });
});

test("once the chain has them written down the line says it is kept, and offers nothing", () => {
  assert.deepEqual(
    keepAccessView({ read: read({ writtenDown: true }), error: null }),
    {
      kind: "kept",
      line: "Your access to this month's private posts is kept.",
    },
  );
});

test("a read that failed says so with what to do; it is never the same as 'no'", () => {
  const view = keepAccessView({
    read: undefined,
    error: new Error("node down"),
  });
  assert.deepEqual(view, { kind: "failed", text: KEEP_READ_FAILED });
  assert.match(view.text, /Try again/);
  // A failure wins over a stale answer kept beside it.
  assert.equal(
    keepAccessView({ read: read(), error: new Error("x") }).kind,
    "failed",
  );
});

test("a period is named in plain words: month, week, day, else period", () => {
  assert.equal(periodUnit(86_400), "day");
  assert.equal(periodUnit(7 * 86_400), "week");
  for (const days of [28, 30, 31])
    assert.equal(periodUnit(days * 86_400), "month");
  for (const seconds of [1, 3_600, 86_401, 14 * 86_400, 45 * 86_400])
    assert.equal(periodUnit(seconds), "period");
});

test("no sentence uses the words of the contract or the chain", () => {
  const all = [
    offerLine("month"),
    keptLine("week"),
    keepBody("day"),
    keptNote("period"),
    KEEP_BUTTON,
    KEEP_READ_FAILED,
    KEEP_NO_LONGER,
    KEEP_NOT_CONFIRMED,
    KEEP_NOT_WRITTEN,
    keepAlready("month"),
    keepNewPeriod("week"),
  ].join(" ");
  assert.doesNotMatch(
    all,
    /checkIn|check-in|contract|calldata|nonce|gas|hash|period 3|period [0-9]|0x|kind/i,
  );
});

test("the press sends one check-in naming only the person's own account", () => {
  const [call] = keepAccessCalls({ access: ACCESS, plan: PLAN, user: ME });
  assert.equal(
    keepAccessCalls({ access: ACCESS, plan: PLAN, user: ME }).length,
    1,
  );
  assert.equal(call.to, ACCESS);
  assert.equal(call.value, "0x0");
  const back = decodeCall(PLAN_ACCESS_ABI, call.data);
  assert.equal(back.signature, "checkIn(bytes32,address[])");
  assert.deepEqual(back.args, [PLAN, [ME]]);
});

test("a step is named per project and period, so an old period's call never holds up this one", () => {
  const a = keepAccessAction({
    chainId: 31337,
    access: ACCESS,
    plan: PLAN,
    period: 4,
  });
  const b = keepAccessAction({
    chainId: 31337,
    access: ACCESS,
    plan: PLAN,
    period: 5,
  });
  assert.notEqual(a, b);
  assert.equal(
    a,
    keepAccessAction({
      chainId: 31337,
      access: ACCESS.toUpperCase().replace("0X", "0x"),
      plan: PLAN,
      period: 4,
    }),
  );
});

test("an earlier try counts as landed only when the chain has the account written down for its period", async () => {
  const asked = [];
  const answer = (yes) => async (to, data) => {
    asked.push({ to, data });
    return encodeParameters(["bool"], [yes]);
  };
  const landed = keepAccessLanded(answer(true), { access: ACCESS, plan: PLAN });
  assert.equal(await landed(null, ME, { detail: "4" }), true);
  assert.ok(
    asked[0].data.endsWith("04"),
    "the earlier try's period is the one asked about",
  );
  assert.equal(
    await keepAccessLanded(answer(false), { access: ACCESS, plan: PLAN })(
      null,
      ME,
      { detail: "4" },
    ),
    false,
  );
  // A detail that is not a period is never taken as landed, and nothing is asked.
  asked.length = 0;
  for (const detail of [undefined, "", "x", "-1", "12345678901"])
    assert.equal(await landed(null, ME, { detail }), false);
  assert.equal(asked.length, 0);
  // A read that fails is thrown, not turned into "landed" or "not landed".
  await assert.rejects(
    keepAccessLanded(
      async () => {
        throw new Error("down");
      },
      { access: ACCESS, plan: PLAN },
    )(null, ME, { detail: "4" }),
  );
});

test("the build names the adapter only beside the pot's network, on the pot's chain", () => {
  const env = {
    VITE_CREATON_CHAIN_ID: "31337",
    VITE_CREATON_LAUNCHER: "0x000000000000000000000000000000000000001a",
    VITE_CREATON_PLAN_ACCESS: ACCESS,
    VITE_CREATON_PLAN_ACCESS_FROM_BLOCK: "12",
  };
  assert.deepEqual(planAccessNetwork(env), {
    chainId: 31337,
    access: ACCESS,
    fromBlock: 12,
  });
  assert.equal(
    planAccessNetwork({ ...env, VITE_CREATON_PLAN_ACCESS: undefined }),
    null,
  );
  assert.equal(
    planAccessNetwork({ ...env, VITE_CREATON_LAUNCHER: undefined }),
    null,
    "no pot network, no adapter",
  );
  assert.equal(
    planAccessNetwork(env, { chainId: 11155111 }),
    null,
    "another chain than the pot's",
  );
});

/** A chain for the press's reads: what the person holds, the period it is in, and whether they are written down. */
function chainReads({
  held = 50n,
  minShares = 7n,
  period = 4,
  written = () => false,
} = {}) {
  const asked = [];
  const reads = async (to, data) => {
    asked.push(data.slice(0, 10));
    const sel = (sig) => selectorOf(sig);
    const is = (sig) => data.startsWith(sel(sig));
    if (is("projectByKey(bytes32)"))
      return encodeParameters(
        [
          {
            tuple: [
              "address",
              "address",
              "address",
              "address",
              "address",
              "uint64",
            ],
          },
        ],
        [[LAUNCHER, SHARES, LAUNCHER, LAUNCHER, LAUNCHER, 1_700_000_000n]],
      );
    if (is("periodSeconds()"))
      return encodeParameters(["uint64"], [BigInt(MONTH)]);
    if (is("termsOf(bytes32)"))
      return encodeParameters(["uint128", "uint32"], [minShares, 1n]);
    if (is("balanceOf(address)")) return encodeParameters(["uint256"], [held]);
    if (is("currentPeriod(bytes32)"))
      return encodeParameters(["uint32"], [BigInt(period)]);
    if (is("checkedIn(bytes32,address,uint32)"))
      return encodeParameters(["bool"], [written(asked.length)]);
    throw new Error(`unexpected read ${to} ${data.slice(0, 10)}`);
  };
  return { reads, asked };
}
const LAUNCHER = "0x000000000000000000000000000000000000001a";
const SHARES = "0x000000000000000000000000000000000000005a";
const same = {
  launcher: LAUNCHER,
  access: ACCESS,
  plan: PLAN,
  user: ME,
  period: 4,
};

test("right before sending, a person who no longer holds enough, a period that moved, or a record already there stops the press", async () => {
  const run = (over, args = {}) =>
    keepAccessRecheck(chainReads(over).reads, {
      ...same,
      unit: "month",
      ...args,
    })();
  assert.equal(await run({}), null);
  assert.equal(await run({ held: 3n }), KEEP_NO_LONGER);
  assert.equal(await run({ held: 0n, minShares: 0n }), KEEP_NO_LONGER);
  assert.equal(await run({ period: 5 }), keepNewPeriod("month"));
  assert.equal(await run({ written: () => true }), keepAlready("month"));
  // A read that fails is thrown (the press turns it into a stop with nothing sent), not read as "fine".
  await assert.rejects(
    keepAccessRecheck(
      async () => {
        throw new Error("down");
      },
      { ...same, unit: "month" },
    )(),
    /down/,
  );
});

test("success is only said when the chain shows the account written down: a person the contract skipped is told so, not 'kept'", async () => {
  const sleeps = [];
  const options = { looks: 3, gapMs: 10, sleep: async (ms) => sleeps.push(ms) };
  // Written at once.
  assert.equal(
    await keepAccessVerify(
      chainReads({ written: () => true }).reads,
      same,
      options,
    )(),
    null,
  );
  assert.deepEqual(sleeps, []);
  // A node that trails: written by the third look.
  let looks = 0;
  const trailing = chainReads({
    written: () => {
      looks += 1;
      return looks >= 3;
    },
  });
  assert.equal(await keepAccessVerify(trailing.reads, same, options)(), null);
  assert.deepEqual(sleeps, [10, 10]);
  // Skipped: they sold their Shares, so the receipt was good and the record is not there.
  assert.equal(
    await keepAccessVerify(chainReads({ held: 0n }).reads, same, options)(),
    KEEP_NOT_WRITTEN,
  );
  // Still holding but not written after every look: not confirmed, which is not "kept" either.
  assert.equal(
    await keepAccessVerify(chainReads({}).reads, same, options)(),
    KEEP_NOT_CONFIRMED,
  );
  await assert.rejects(
    keepAccessVerify(
      async () => {
        throw new Error("down");
      },
      same,
      options,
    )(),
    /down/,
  );
});

test("focus goes to the kept line only when it turned kept after the person's own press and focus was lost", () => {
  assert.equal(focusKept({ kind: "kept", pressed: true, lost: true }), true);
  assert.equal(focusKept({ kind: "kept", pressed: false, lost: true }), false);
  assert.equal(focusKept({ kind: "kept", pressed: true, lost: false }), false);
  assert.equal(focusKept({ kind: "offer", pressed: true, lost: true }), false);
});

test("the dialog's step carries the calls, the look-up, the check before and the read after: leaving one off is a failure", async () => {
  const step = keepAccessStep(chainReads({ held: 0n }).reads, {
    ...same,
    unit: "month",
  });
  assert.deepEqual(Object.keys(step).sort(), [
    "calls",
    "landed",
    "recheck",
    "verify",
  ]);
  assert.equal(step.calls.length, 1);
  for (const part of [step.landed, step.recheck, step.verify])
    assert.equal(typeof part, "function");
  assert.equal(await step.recheck(), KEEP_NO_LONGER);
});
