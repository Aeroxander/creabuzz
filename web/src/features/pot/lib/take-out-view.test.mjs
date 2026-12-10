// What Your Shares and the Take out dialog show and send, from real `readHolding` / `readTakeOut` reads against a stand-in
// node. Run with: node --experimental-strip-types --test src/features/pot/lib/take-out-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { readHolding } from "@creaton/core/pot/holding/holding-read.ts";
import { TAKE_OUT_UNPARKS } from "@creaton/core/pot/holding/take-out-words.ts";
import { readTakeOut } from "@creaton/core/pot/holding/takeout-read.ts";
import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import {
  HOLDER_PAUSE_ABI,
  TREASURY_ABI,
} from "@creaton/core/pot/abis.generated.ts";
import { fakeChain } from "@creaton/core/pot/fake-chain.mjs";

import {
  CLAIM_ELSEWHERE,
  CLAIM_ON_PROJECT,
  HELD_CHANGED,
  HOLD_NONE,
  OPEN_TO_CLAIM,
  holdingView,
  PORTIONS,
  staleWords,
  TAKE_OUT_CONFIRM_BARE,
  takenOut,
  takeOutAction,
  takeOutLandedBy,
  takeOutPortionsShown,
  takeOutRecheck,
  takeOutView,
  TEAM_WORDS,
} from "./take-out-view.ts";

const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const SHARES = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const TEAM = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512";
const PAUSE = "0xdc64a140aa3e981100a9beca4e685f962f0cf6c9";
const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const ZERO = `0x${"0".repeat(40)}`;
const SHARE = 1_000_000_000_000_000_000n;

const TARGET = {
  chainId: 31337,
  key: "k",
  treasury: TREASURY,
  shares: SHARES,
  team: TEAM,
  vester: TREASURY,
  dollar: null,
  playMoney: true,
  pauseHint: null,
};

/**
 * A node holding `wallet` Shares in the wallet and `parked` in the pause (none when `gate` is zero). A Share takes out for
 * `pay` dollar units; `note` is owed for a task on top.
 */
function chain({
  wallet = 0n,
  parked = 0n,
  team = 0n,
  gate = PAUSE,
  pay = 2_000_000n,
  note = 0n,
} = {}) {
  let to = "";
  const state = { wallet, parked };
  const fake = fakeChain({
    balanceOf: () => [to === TEAM ? team : state.wallet],
    pauseGate: [gate],
    parkedOf: () => [state.parked],
    quoteTakeOut: (_holder, n) => [(n * pay) / SHARE, note, 0n],
  });
  const read = (target, data) => {
    to = target;
    return fake.read(target, data);
  };
  return { read, state };
}

const names = (calls) =>
  calls.map(
    (c) =>
      (decodeCall(TREASURY_ABI, c.data) ?? decodeCall(HOLDER_PAUSE_ABI, c.data))
        .name,
  );

const takeOut = async (
  node,
  portion = "all",
  dueSecs = null,
  claimsAt = "app",
  sender = "wallet",
) =>
  takeOutView({
    read: await readTakeOut(node.read, TARGET, "backer", portion, ME),
    error: null,
    dueSecs,
    claimsAt,
    sender,
  });

test("the parts on offer, and the step's name", () => {
  assert.deepEqual(PORTIONS, ["all", "half", "quarter"]);
  assert.equal(takeOutAction(31337, TREASURY), `take-out:31337:${TREASURY}`);
});

test("Your Shares: reading, failed, nothing held (no Take out), held (Take out), parked counted, Team Shares counted", async () => {
  assert.deepEqual(holdingView({ read: undefined, error: null }), {
    kind: "reading",
  });
  const failed = holdingView({ read: undefined, error: new Error("down") });
  assert.equal(failed.kind, "failed");
  assert.match(
    failed.text,
    /^What you hold could not be read from the network\. Your money is not affected\. /,
  );
  // Nothing was pressed: a failed read never says a step did not go through, and says only what to do next.
  for (const error of [new TypeError("Failed to fetch"), new Error("down")]) {
    const text = holdingView({ read: undefined, error }).text;
    assert.doesNotMatch(text, /did not go through/);
    assert.match(text, /Your money is not affected\. Try again in a moment\.$/);
  }

  const none = holdingView({
    read: await readHolding(chain().read, TARGET, ME),
    error: null,
  });
  assert.equal(none.kind, "held");
  assert.equal(none.takeOut, false);
  assert.equal(none.held, "0 Shares");
  assert.equal(none.cash, null);

  const held = holdingView({
    read: await readHolding(chain({ wallet: 10n * SHARE }).read, TARGET, ME),
    error: null,
  });
  assert.equal(held.takeOut, true);
  assert.equal(held.held, "10 Shares");
  assert.equal(held.cash, "20 dollars");

  // Only parked: still held, still offered.
  const parked = holdingView({
    read: await readHolding(
      chain({ wallet: 0n, parked: 4n * SHARE, team: 3n * SHARE }).read,
      TARGET,
      ME,
    ),
    error: null,
  });
  assert.equal(parked.takeOut, true);
  assert.equal(parked.held, "4 Shares (4 parked)");
  assert.equal(parked.team, "3");
  assert.match(TEAM_WORDS, /phone app/);
  assert.match(HOLD_NONE, /no Shares/);
});

test("Take out: none, tiny, nothing and a failed read are said, with the part choice only where something is held", async () => {
  const none = await takeOut(chain());
  assert.equal(none.kind, "refused");
  assert.equal(none.why, "none");
  assert.equal(none.portions, false);
  assert.equal(
    none.text,
    "You hold no Shares in this project, so there is nothing to take out.",
  );

  const tiny = await takeOut(chain({ wallet: 3n }), "quarter");
  assert.equal(tiny.why, "tiny");
  assert.equal(tiny.portions, true);

  const nothing = await takeOut(chain({ wallet: 10n * SHARE, pay: 0n }));
  assert.equal(nothing.why, "nothing");
  assert.equal(nothing.portions, true);
  assert.equal(
    nothing.text,
    "Taking these out would give nothing right now, so nothing was taken.",
  );

  const failed = takeOutView({
    read: undefined,
    error: new Error("down"),
    dueSecs: null,
    claimsAt: "here",
    sender: "wallet",
  });
  assert.equal(failed.kind, "failed");
  assert.match(failed.text, /^What taking out gives could not be read/);
  assert.doesNotMatch(failed.text, /did not go through/);
  assert.match(failed.text, /Nothing was taken\. Try again in a moment\.$/);
  assert.equal(
    takeOutView({
      read: undefined,
      error: null,
      dueSecs: null,
      claimsAt: "here",
      sender: "wallet",
    }).kind,
    "reading",
  );
});

test("Take out all: the lines, one leave call, the guard, and the press's words", async () => {
  const view = await takeOut(chain({ wallet: 10n * SHARE }));
  assert.equal(view.kind, "ready");
  assert.deepEqual(
    view.lines.map((l) => [l.label, l.value]),
    [
      ["You hold", "10 Shares"],
      ["You take out", "10 Shares"],
      ["Taking out now gives", "20 dollars"],
      ["You keep", "0 Shares"],
    ],
  );
  assert.deepEqual(names(view.calls), ["leave"]);
  assert.equal(view.unparks, null);
  assert.equal(view.note, null);
  assert.match(view.guard, /There is no fee for taking out\.$/);
  assert.equal(view.confirm, "Take out 10 Shares");
  assert.equal(view.held, 10n * SHARE);
  assert.equal(view.detail, `${10n * SHARE}:${10n * SHARE}`);
  assert.equal(TAKE_OUT_CONFIRM_BARE, "Take out");
  assert.equal(
    takenOut("your wallet"),
    "Taken out. The money is in your wallet.",
  );
  assert.equal(
    takenOut("your account"),
    "Taken out. The money is in your account.",
  );
});

test("two-call words only when parked Shares are needed", async () => {
  // Half of 10 in the wallet and 10 parked: the wallet covers it, one call.
  const half = await takeOut(
    chain({ wallet: 10n * SHARE, parked: 10n * SHARE }),
    "half",
  );
  assert.deepEqual(names(half.calls), ["leave"]);
  assert.equal(half.unparks, null);
  assert.equal(half.lines[0].value, "20 Shares (10 parked)");

  const all = await takeOut(
    chain({ wallet: 10n * SHARE, parked: 10n * SHARE }),
  );
  assert.deepEqual(names(all.calls), ["unpark", "leave"]);
  assert.equal(
    all.unparks,
    "Taking out takes your parked Shares back first, in the same press. Your wallet is asked twice.",
  );
  // A passkey account is asked once for both calls (the dialog's sender line says so): never a wallet asked twice.
  const passkey = await takeOut(
    chain({ wallet: 10n * SHARE, parked: 10n * SHARE }),
    "all",
    null,
    "app",
    "passkey",
  );
  assert.deepEqual(names(passkey.calls), ["unpark", "leave"]);
  assert.equal(passkey.unparks, TAKE_OUT_UNPARKS);
  assert.doesNotMatch(passkey.unparks, /wallet/i);
});

test("money owed for a task: said with and without the record's limit, then where it is claimed", async () => {
  // Where this page has the list, the dialog's "Where you claim it" goes to it: no other place is named.
  const here = await takeOut(
    chain({ wallet: 10n * SHARE, note: 3_000_000n }),
    "all",
    null,
    "here",
  );
  assert.equal(
    here.note,
    "Part of the project's money is set aside for a task. You get 20 dollars now, and up to 3 dollars more if the task is not paid in full.",
  );
  // Without the list (the server's record lists no tasks), the phone app is named.
  const node = chain({ wallet: 10n * SHARE, note: 3_000_000n });
  const without = await takeOut(node);
  assert.equal(
    without.note,
    `Part of the project's money is set aside for a task. You get 20 dollars now, and up to 3 dollars more if the task is not paid in full. ${CLAIM_ELSEWHERE}`,
  );
  const within = await takeOut(node, "all", 14 * 86_400);
  assert.match(
    within.note,
    /^Part of the project's money is set aside for a task, for up to 14 days\./,
  );
  assert.ok(within.note.endsWith(CLAIM_ELSEWHERE));
  assert.match(CLAIM_ELSEWHERE, /Creaton phone app/);
  // Away from the project (the portfolio), where its record lists the tasks: its page has the list, not the phone app.
  const away = await takeOut(node, "all", null, "project");
  assert.equal(
    away.note,
    `Part of the project's money is set aside for a task. You get 20 dollars now, and up to 3 dollars more if the task is not paid in full. ${CLAIM_ON_PROJECT}`,
  );
  assert.doesNotMatch(away.note, /phone app/);
  assert.notEqual(OPEN_TO_CLAIM, "Where you claim it");
});

test("the check before sending: nothing changed goes on; Shares moved (wallet or parked) stops with the sentence", async () => {
  const node = chain({ wallet: 6n * SHARE, parked: 4n * SHARE });
  const target = { ...TARGET, pauseHint: PAUSE };
  const check = takeOutRecheck(node.read, target, ME, 10n * SHARE);
  assert.equal(await check(), null);
  node.state.wallet = 5n * SHARE;
  assert.equal(await check(), HELD_CHANGED);
  node.state.wallet = 6n * SHARE;
  node.state.parked = 0n;
  assert.equal(await check(), HELD_CHANGED);
  assert.equal(
    HELD_CHANGED,
    "Your Shares changed since these numbers were read. Nothing was sent. Close this and open it again.",
  );
});

test("a check that cannot read throws, so the press sends nothing", async () => {
  const failing = async () => {
    throw new Error("down");
  };
  await assert.rejects(takeOutRecheck(failing, TARGET, ME, 1n)(), /down/);
});

test("an earlier take-out is found landed only when fewer Shares are held than then", async () => {
  const node = chain({ wallet: 10n * SHARE, gate: ZERO });
  const landed = takeOutLandedBy(node.read, TARGET);
  const earlier = { detail: `${10n * SHARE}:${10n * SHARE}` };
  assert.equal(await landed(null, ME, earlier), false);
  node.state.wallet = 0n;
  assert.equal(await landed(null, ME, earlier), true);
  assert.equal(await landed(null, ME, { detail: undefined }), false);
});

test("the stale card says 'below' only when this page offers Take out", () => {
  assert.equal(
    staleWords("1 March", true),
    "We have not been able to refresh this project's numbers since 1 March. Your money is not affected: you can take it out below any time.",
  );
  assert.equal(
    staleWords("1 March", false),
    "We have not been able to refresh this project's numbers since 1 March. Money already in the project is not affected.",
  );
});

test("the part choice stays while a chosen part is read, so the radio a keyboard is on is never removed", () => {
  const reading = { kind: "reading" };
  const failed = { kind: "failed", text: "x" };
  // Before any choice: shown only with the figures or a refusal while something is held.
  assert.equal(takeOutPortionsShown(reading, false), false);
  assert.equal(takeOutPortionsShown(failed, false), false);
  assert.equal(takeOutPortionsShown({ kind: "ready" }, false), true);
  assert.equal(
    takeOutPortionsShown(
      { kind: "refused", why: "tiny", portions: true },
      false,
    ),
    true,
  );
  // After a choice, the new part's read (or its failure) keeps the choice on screen.
  assert.equal(takeOutPortionsShown(reading, true), true);
  assert.equal(takeOutPortionsShown(failed, true), true);
  // Nothing held any more: there is nothing to choose, whatever was chosen.
  assert.equal(
    takeOutPortionsShown(
      { kind: "refused", why: "none", portions: false },
      true,
    ),
    false,
  );
});
