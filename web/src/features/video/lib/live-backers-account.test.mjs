// The account's own keys for a backers-only live, and the order a viewer's desks are asked in. The browser's storage is
// replaced by a plain object that only reads: the point is that a live never MAKES a key. Run with:
// node --experimental-strip-types --test src/features/video/lib/live-backers-account.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { HandDesk } from "@creaton/core/storage/key-desk.ts";
import {
  accountBackersFrom,
  backersMode,
  heldKeys,
  viewerDesk,
} from "./live-backers-account.ts";
import { BackersRefused, beginBackers } from "./live-backers.ts";
import { PasteDesk, TEST_PLAN } from "./live-backers-keys.ts";
import { deriveBackupKey } from "./backup-key.ts";
import { PrivateKeys } from "./private-keys.ts";

const PUBKEY = "cd".repeat(32);
const OTHER = "ef".repeat(32);
const keyOf = (byte) => new Uint8Array(32).fill(byte);

/** Keys that can only be read: asking them to make one is a test failure. */
function readOnly(entries) {
  const kept = { reads: 0 };
  return {
    kept,
    keys() {
      kept.reads += 1;
      return entries;
    },
    currentFor() {
      throw new Error("a live must never make a key");
    },
  };
}

const refusedWith = (words) => (error) =>
  error instanceof BackersRefused && error.words === words;

test("a held key is found: the live is sealed under the newest period held, and the keys handed out are copies", async () => {
  const held = readOnly([
    { plan: PUBKEY, period: 1, key: keyOf(1) },
    { plan: PUBKEY, period: 3, key: keyOf(3) },
    { plan: PUBKEY, period: 2, key: keyOf(2) },
    { plan: OTHER, period: 9, key: keyOf(9) },
  ]);
  const setup = await accountBackersFrom({
    pubkey: PUBKEY,
    open: async () => held,
  });
  assert.equal(setup.plan, PUBKEY);
  assert.equal(setup.schedule.at(0).period, 3);
  // A live from this setup is sealed under the held key of that period.
  const sealer = await beginBackers(setup, ["picture"]);
  assert.equal(sealer.period, 3);
  sealer.close();
  // What was handed out was a copy: wiping it leaves the held key whole.
  const copy = await setup.keys.keyFor(PUBKEY, 3);
  copy.fill(0);
  assert.deepEqual([...(await setup.keys.keyFor(PUBKEY, 3))], [...keyOf(3)]);
  assert.equal(await setup.keys.keyFor(PUBKEY, 4), null);
  assert.equal(await setup.keys.keyFor(OTHER, 3), null);
});

test("no key held for the plan is refused with its own sentence, and nothing is made: not even a key for another plan is used", async () => {
  const held = readOnly([{ plan: OTHER, period: 5, key: keyOf(5) }]);
  await assert.rejects(
    accountBackersFrom({ pubkey: PUBKEY, open: async () => held }),
    refusedWith("noKeyYet"),
  );
  const empty = readOnly([]);
  await assert.rejects(
    accountBackersFrom({ pubkey: PUBKEY, open: async () => empty }),
    refusedWith("noKeyYet"),
  );
});

test("keys that cannot be read, and an account that is not signed in, are refused in their own words", async () => {
  await assert.rejects(
    accountBackersFrom({
      pubkey: PUBKEY,
      open: async () => {
        throw new Error("does not open");
      },
    }),
    refusedWith("noKeyForLive"),
  );
  await assert.rejects(
    accountBackersFrom({ pubkey: PUBKEY, open: async () => null }),
    refusedWith("needSignIn"),
  );
  let opened = false;
  await assert.rejects(
    accountBackersFrom({
      pubkey: null,
      open: async () => {
        opened = true;
        return readOnly([]);
      },
    }),
    refusedWith("needSignIn"),
  );
  assert.equal(opened, false, "keys are not opened for nobody");
  await assert.rejects(
    accountBackersFrom({ pubkey: "not a key", open: async () => readOnly([]) }),
    refusedWith("needSignIn"),
  );
});

test("heldKeys only reads", async () => {
  const held = readOnly([{ plan: PUBKEY, period: 1, key: keyOf(1) }]);
  const keys = heldKeys(held);
  assert.notEqual(await keys.keyFor(PUBKEY, 1), null);
  assert.equal(await keys.keyFor(PUBKEY, 2), null);
});

test("a viewer's desks are asked in order: the pasted keys first, then the account's, and the second is not asked when the first gives a key", async () => {
  const asked = [];
  const spy = (name, desk) => ({
    keyFor: async (request) => {
      asked.push(name);
      return desk.keyFor(request);
    },
  });
  const pasted = new PasteDesk();
  const account = new HandDesk();
  account.add(PUBKEY, 1, keyOf(7));
  const desk = viewerDesk(spy("pasted", pasted), spy("account", account));
  // The account's key opens when nothing was pasted for the plan.
  const fromAccount = await desk.keyFor({ plan: PUBKEY, period: 1 });
  assert.equal(fromAccount.ok, true);
  assert.deepEqual(asked, ["pasted", "account"]);
  // A pasted key wins and the account's desk is never asked.
  asked.length = 0;
  pasted.paste(`1:${"11".repeat(32)}`);
  const fromPaste = await desk.keyFor({ plan: TEST_PLAN, period: 1 });
  assert.deepEqual(asked, ["pasted"], "the account desk was asked after a key");
  assert.equal(fromPaste.ok, true);
  assert.deepEqual([...fromPaste.key], [...keyOf(0x11)]);
});

test("the test boxes: empty seconds is the account's own key and a stray made-for number is not read; a filled one is a test with numbers in range", () => {
  assert.deepEqual(backersMode({ seconds: "", madeFor: "" }), {
    kind: "account",
  });
  assert.deepEqual(backersMode({ seconds: " ", madeFor: "999" }), {
    kind: "account",
  });
  assert.deepEqual(backersMode({ seconds: "30", madeFor: "" }), {
    kind: "test",
    seconds: 30,
    madeFor: 64,
  });
  assert.deepEqual(backersMode({ seconds: "30", madeFor: "2" }), {
    kind: "test",
    seconds: 30,
    madeFor: 2,
  });
  assert.deepEqual(backersMode({ seconds: "30", madeFor: "0" }), {
    kind: "test",
    seconds: 30,
    madeFor: 0,
  });
  for (const [seconds, madeFor] of [
    ["4", ""],
    ["3601", ""],
    ["1.5", ""],
    ["abc", ""],
    ["30", "65"],
    ["30", "-1"],
    ["30", "x"],
  ]) {
    assert.deepEqual(backersMode({ seconds, madeFor }), { kind: "bad" });
  }
});

test("a live is sealed under the newest period key, never under an item's key held in the same file", async () => {
  let kept = null;
  const keys = await PrivateKeys.open(
    {
      read: () => kept,
      write: (value) => {
        kept = value;
      },
    },
    await deriveBackupKey(keyOf(1)),
  );
  const first = await keys.currentFor(PUBKEY);
  await keys.rememberItem(PUBKEY, 0, keyOf(7));
  const setup = await accountBackersFrom({
    pubkey: PUBKEY,
    open: async () => keys,
  });
  assert.equal(
    setup.schedule.at(0).period,
    first.period,
    "the period, not 0x80000000 + the item",
  );
  assert.deepEqual(
    [...(await setup.keys.keyFor(PUBKEY, first.period))],
    [...first.key],
  );
  // a plan whose only key is an item's has no period key to seal a live under
  const onlyItem = await PrivateKeys.open(
    { read: () => null, write: () => {} },
    await deriveBackupKey(keyOf(1)),
  );
  await onlyItem.rememberItem(PUBKEY, 0, keyOf(7));
  await assert.rejects(
    accountBackersFrom({ pubkey: PUBKEY, open: async () => onlyItem }),
    refusedWith("noKeyYet"),
  );
});
