import assert from "node:assert/strict";
import test from "node:test";

import { bytesOfHex } from "@creaton/core/storage/seal-lock.ts";
import { deriveBackupKey } from "./backup-key.ts";
import {
  FIRST_PERIOD,
  ItemKeyHeldError,
  KeysElsewhereError,
  KeysNotKeptError,
  KeysUnreadableError,
  planOfCreator,
  PrivateKeys,
} from "./private-keys.ts";

const PUBKEY = "ab".repeat(32);
const secretOf = (byte) => new Uint8Array(32).fill(byte);

/** A browser's one stored value; `failWrites` makes keeping it fail, as a full disk does. */
function storage(initial = null) {
  const state = { value: initial, writes: 0, failWrites: false };
  return {
    state,
    read: () => state.value,
    write(value) {
      if (state.failWrites) throw new Error("the disk is full");
      state.writes += 1;
      state.value = value;
    },
  };
}

test("the backup key is made from the account's secret: the same secret gives the same key, and nothing else does", async () => {
  const a = await deriveBackupKey(secretOf(1));
  assert.equal(a.length, 32);
  assert.deepEqual(a, await deriveBackupKey(secretOf(1)));
  assert.notDeepEqual(a, await deriveBackupKey(secretOf(2)));
  assert.notDeepEqual(a, secretOf(1), "the secret itself is never the lock");
  await assert.rejects(() => deriveBackupKey(new Uint8Array(31)), /32 bytes/);
});

test("a creator's plan is their own public key", () => {
  assert.equal(planOfCreator(PUBKEY.toUpperCase()), PUBKEY);
  assert.throws(() => planOfCreator("not a key!"), /names a plan/);
});

test("the first private video makes a key for the plan, and it is kept locked before it is handed out", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(store, backupKey);
  const given = await keys.currentFor(PUBKEY);
  assert.equal(given.period, FIRST_PERIOD);
  assert.equal(given.key.length, 32);
  assert.equal(store.state.writes, 1);
  // What is kept is the locked file: the key is nowhere in it in the clear.
  const kept = bytesOfHex(store.state.value);
  const hex = Buffer.from(given.key).toString("hex");
  assert.ok(!store.state.value.includes(hex));
  assert.ok(!Buffer.from(kept).includes(Buffer.from(given.key)));
  // The same key again, and nothing more is written.
  const again = await keys.currentFor(PUBKEY);
  assert.deepEqual(again.key, given.key);
  assert.equal(store.state.writes, 1);
  // Another plan has its own key.
  const other = await keys.currentFor("someone-else");
  assert.notDeepEqual(other.key, given.key);
});

test("a creator watches their own private posts: the hand desk answers for the plan and period, and only for them", async () => {
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(storage(), backupKey);
  const { period, key } = await keys.currentFor(PUBKEY);
  const own = await keys.desk.keyFor({ plan: PUBKEY, period });
  assert.deepEqual(own, { ok: true, key });
  for (const request of [
    { plan: PUBKEY, period: period + 1 },
    { plan: "someone-else", period },
  ]) {
    assert.deepEqual(await keys.desk.keyFor(request), {
      ok: false,
      reason: "not-held",
    });
  }
});

test("a key made earlier comes back after a reload, from the locked file and the same account", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  const first = await PrivateKeys.open(store, backupKey);
  const made = await first.currentFor(PUBKEY);
  const again = await PrivateKeys.open(store, backupKey);
  assert.deepEqual(await again.currentFor(PUBKEY), made);
  assert.equal(store.state.writes, 1, "the reload made no second key");
});

test("keys kept for another account are not opened and never written over", async () => {
  const store = storage();
  const mine = await PrivateKeys.open(
    store,
    await deriveBackupKey(secretOf(1)),
  );
  await mine.currentFor(PUBKEY);
  const kept = store.state.value;
  await assert.rejects(
    async () => PrivateKeys.open(store, await deriveBackupKey(secretOf(2))),
    KeysUnreadableError,
  );
  // A damaged value is the same: refused, not replaced by an empty set that would lose every key.
  const damaged = storage("00ff00");
  await assert.rejects(
    async () => PrivateKeys.open(damaged, await deriveBackupKey(secretOf(1))),
    KeysUnreadableError,
  );
  assert.equal(store.state.value, kept);
  assert.equal(damaged.state.writes, 0);
});

test("a key that cannot be kept is not handed out and not held: nothing is sealed under a key that could be lost", async () => {
  const store = storage();
  store.state.failWrites = true;
  const keys = await PrivateKeys.open(
    store,
    await deriveBackupKey(secretOf(1)),
  );
  await assert.rejects(() => keys.currentFor(PUBKEY), KeysNotKeptError);
  assert.equal(keys.keys().length, 0);
  assert.deepEqual(await keys.desk.keyFor({ plan: PUBKEY, period: 1 }), {
    ok: false,
    reason: "not-held",
  });
  // The disk comes back: the next try makes (and keeps) the key.
  store.state.failWrites = false;
  const made = await keys.currentFor(PUBKEY);
  assert.equal(made.period, FIRST_PERIOD);
  assert.equal(store.state.writes, 1);
});

test("two posts started together get one key", async () => {
  const store = storage();
  const keys = await PrivateKeys.open(
    store,
    await deriveBackupKey(secretOf(1)),
  );
  const [a, b] = await Promise.all([
    keys.currentFor(PUBKEY),
    keys.currentFor(PUBKEY),
  ]);
  assert.deepEqual(a, b);
  assert.equal(store.state.writes, 1);
});

test("a new period has its own fresh key, kept before it is given out, and new videos are sealed under it", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(store, backupKey);
  const first = await keys.currentFor(PUBKEY);
  const writes = store.state.writes;
  const next = await keys.startPeriod(PUBKEY);
  assert.equal(next.period, first.period + 1);
  assert.notDeepEqual(next.key, first.key);
  assert.equal(store.state.writes, writes + 1);
  // What new videos are sealed under, and what each period's videos are opened with.
  assert.deepEqual(await keys.currentFor(PUBKEY), next);
  assert.deepEqual(
    await keys.desk.keyFor({ plan: PUBKEY, period: first.period }),
    {
      ok: true,
      key: first.key,
    },
  );
  assert.deepEqual(
    await keys.desk.keyFor({ plan: PUBKEY, period: next.period }),
    {
      ok: true,
      key: next.key,
    },
  );
  // A new device opens the same keys again.
  const reopened = await PrivateKeys.open(store, backupKey);
  assert.deepEqual(await reopened.currentFor(PUBKEY), next);
});

test("a plan with no key starts with its first period; a key that cannot be kept starts nothing", async () => {
  const store = storage();
  const keys = await PrivateKeys.open(
    store,
    await deriveBackupKey(secretOf(1)),
  );
  assert.equal((await keys.startPeriod(PUBKEY)).period, FIRST_PERIOD);
  store.state.failWrites = true;
  await assert.rejects(() => keys.startPeriod(PUBKEY), KeysNotKeptError);
  assert.equal((await keys.currentFor(PUBKEY)).period, FIRST_PERIOD);
  assert.deepEqual(await keys.desk.keyFor({ plan: PUBKEY, period: 2 }), {
    ok: false,
    reason: "not-held",
  });
});

test("two periods started together are two periods, never one key given twice", async () => {
  const keys = await PrivateKeys.open(
    storage(),
    await deriveBackupKey(secretOf(1)),
  );
  await keys.currentFor(PUBKEY);
  const [a, b] = await Promise.all([
    keys.startPeriod(PUBKEY),
    keys.startPeriod(PUBKEY),
  ]);
  assert.deepEqual([a.period, b.period].sort(), [2, 3]);
});

test("a key a creator's box gave is kept locked, answered by the desk, and never replaces one already held", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(store, backupKey);
  const key = secretOf(42);
  await keys.remember("c".repeat(64), 4, key);
  assert.deepEqual(
    await keys.desk.keyFor({ plan: "c".repeat(64), period: 4 }),
    { ok: true, key },
  );
  assert.ok(!store.state.value.includes(Buffer.from(key).toString("hex")));
  const reopened = await PrivateKeys.open(store, backupKey);
  assert.deepEqual(
    await reopened.desk.keyFor({ plan: "c".repeat(64), period: 4 }),
    { ok: true, key },
  );
  // A second, different key for the same slot does not replace it.
  const writes = store.state.writes;
  await keys.remember("c".repeat(64), 4, secretOf(43));
  assert.equal(store.state.writes, writes);
  assert.deepEqual(
    await keys.desk.keyFor({ plan: "c".repeat(64), period: 4 }),
    { ok: true, key },
  );
});

test("a key that cannot be kept is not held, so it is asked for again next time", async () => {
  const store = storage();
  const keys = await PrivateKeys.open(
    store,
    await deriveBackupKey(secretOf(1)),
  );
  store.state.failWrites = true;
  await assert.rejects(
    () => keys.remember("c".repeat(64), 4, secretOf(42)),
    KeysNotKeptError,
  );
  assert.deepEqual(
    await keys.desk.keyFor({ plan: "c".repeat(64), period: 4 }),
    {
      ok: false,
      reason: "not-held",
    },
  );
});

const PLAN_C = "c".repeat(64);
const PLAN_D = "d".repeat(64);

test("two keys given by two boxes at nearly the same time are both kept", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(store, backupKey);
  await Promise.all([
    keys.remember(PLAN_C, 4, secretOf(42)),
    keys.remember(PLAN_D, 2, secretOf(43)),
  ]);
  const reopened = await PrivateKeys.open(store, backupKey);
  assert.equal(reopened.keys().length, 2);
  assert.deepEqual(await reopened.desk.keyFor({ plan: PLAN_C, period: 4 }), {
    ok: true,
    key: secretOf(42),
  });
  assert.deepEqual(await reopened.desk.keyFor({ plan: PLAN_D, period: 2 }), {
    ok: true,
    key: secretOf(43),
  });
});

test("a second tab's key is never written over: two tabs making a key for the same plan end with one", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  // Both tabs opened the (empty) keys before either made a key.
  const tabA = await PrivateKeys.open(store, backupKey);
  const tabB = await PrivateKeys.open(store, backupKey);
  const fromA = await tabA.currentFor(PUBKEY);
  const fromB = await tabB.currentFor(PUBKEY);
  assert.deepEqual(fromB, fromA, "the second tab takes the key already kept");
  const reopened = await PrivateKeys.open(store, backupKey);
  assert.deepEqual(await reopened.currentFor(PUBKEY), fromA);
});

test("a second tab's key for another plan survives too", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  const tabA = await PrivateKeys.open(store, backupKey);
  const tabB = await PrivateKeys.open(store, backupKey);
  const a = await tabA.currentFor(PLAN_C);
  const b = await tabB.currentFor(PLAN_D);
  const reopened = await PrivateKeys.open(store, backupKey);
  assert.deepEqual(await reopened.desk.keyFor({ plan: PLAN_C, period: 1 }), {
    ok: true,
    key: a.key,
  });
  assert.deepEqual(await reopened.desk.keyFor({ plan: PLAN_D, period: 1 }), {
    ok: true,
    key: b.key,
  });
  // The first tab, which has not changed anything since, now answers for the other's key as well.
  await tabA.remember(PLAN_C, 9, secretOf(5));
  assert.deepEqual(await tabA.desk.keyFor({ plan: PLAN_D, period: 1 }), {
    ok: true,
    key: b.key,
  });
});

test("a first key is not made when the server already names one for the account", async () => {
  const store = storage();
  const asked = [];
  const keys = await PrivateKeys.open(
    store,
    await deriveBackupKey(secretOf(1)),
    undefined,
    {
      firstKeyTaken: async (plan) => {
        asked.push(plan);
        return true;
      },
    },
  );
  await assert.rejects(() => keys.currentFor(PUBKEY), KeysElsewhereError);
  await assert.rejects(() => keys.startPeriod(PUBKEY), KeysElsewhereError);
  assert.deepEqual(asked, [PUBKEY, PUBKEY]);
  assert.equal(store.state.writes, 0, "nothing was made or kept");
  assert.equal(keys.keys().length, 0);
});

test("a first key waits for the server's answer: when it cannot be reached, nothing is made", async () => {
  const store = storage();
  const keys = await PrivateKeys.open(
    store,
    await deriveBackupKey(secretOf(1)),
    undefined,
    {
      firstKeyTaken: async () => {
        throw new Error("no connection");
      },
    },
  );
  await assert.rejects(() => keys.currentFor(PUBKEY), /no connection/);
  assert.equal(store.state.writes, 0);
});

test("the server is asked only before a first key: a key already held, or kept by another tab, is not asked about", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  let asked = 0;
  const options = {
    firstKeyTaken: async () => {
      asked += 1;
      return false;
    },
  };
  const tabA = await PrivateKeys.open(store, backupKey, undefined, options);
  const tabB = await PrivateKeys.open(store, backupKey, undefined, options);
  await tabA.currentFor(PUBKEY);
  await tabA.currentFor(PUBKEY);
  await tabB.currentFor(PUBKEY);
  await tabA.startPeriod(PUBKEY);
  assert.equal(asked, 1);
});

test("a key shown not to open a video is replaced by the one that did, and the replacement is kept", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(store, backupKey);
  await keys.remember(PLAN_C, 4, secretOf(42));
  await keys.remember(PLAN_C, 4, secretOf(43), { replace: true });
  assert.deepEqual(await keys.desk.keyFor({ plan: PLAN_C, period: 4 }), {
    ok: true,
    key: secretOf(43),
  });
  assert.equal(keys.keys().length, 1);
  const reopened = await PrivateKeys.open(store, backupKey);
  assert.deepEqual(await reopened.desk.keyFor({ plan: PLAN_C, period: 4 }), {
    ok: true,
    key: secretOf(43),
  });
  // Replacing with the key already held writes nothing.
  const writes = store.state.writes;
  await keys.remember(PLAN_C, 4, secretOf(43), { replace: true });
  assert.equal(store.state.writes, writes);
});

test("a replacement that cannot be kept leaves the held key as it was", async () => {
  const store = storage();
  const keys = await PrivateKeys.open(
    store,
    await deriveBackupKey(secretOf(1)),
  );
  await keys.remember(PLAN_C, 4, secretOf(42));
  store.state.failWrites = true;
  await assert.rejects(
    () => keys.remember(PLAN_C, 4, secretOf(43), { replace: true }),
    KeysNotKeptError,
  );
  assert.deepEqual(await keys.desk.keyFor({ plan: PLAN_C, period: 4 }), {
    ok: true,
    key: secretOf(42),
  });
});

test("every change runs inside the lock that holds other tabs back", async () => {
  const store = storage();
  let inside = 0;
  let entered = 0;
  const keys = await PrivateKeys.open(
    store,
    await deriveBackupKey(secretOf(1)),
    undefined,
    {
      exclusive: async (run) => {
        entered += 1;
        inside += 1;
        try {
          return await run();
        } finally {
          inside -= 1;
        }
      },
    },
  );
  await keys.currentFor(PUBKEY);
  await keys.startPeriod(PUBKEY);
  await keys.remember(PLAN_C, 4, secretOf(42));
  assert.equal(entered, 3);
  assert.equal(inside, 0);
});

test("an item's key is kept before it is used, and it is not a period: the period count and the current key ignore it", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(store, backupKey);
  const itemKey = secretOf(7);
  assert.equal(keys.recallItem(PUBKEY, 3), null);
  await keys.rememberItem(PUBKEY, 3, itemKey);
  assert.equal(store.state.writes, 1);
  assert.deepEqual(keys.recallItem(PUBKEY, 3), itemKey);
  // Asking again with the same key is safe and writes nothing; another key is refused, never silently dropped.
  await keys.rememberItem(PUBKEY, 3, itemKey);
  assert.equal(store.state.writes, 1);
  await assert.rejects(
    () => keys.rememberItem(PUBKEY, 3, secretOf(8)),
    ItemKeyHeldError,
  );
  assert.deepEqual(keys.recallItem(PUBKEY, 3), itemKey);
  assert.equal(store.state.writes, 1, "and nothing was written");
  // Locked at rest, and still there after a reopen.
  assert.ok(!store.state.value.includes(Buffer.from(itemKey).toString("hex")));
  const again = await PrivateKeys.open(store, backupKey);
  assert.deepEqual(again.recallItem(PUBKEY, 3), itemKey);
  // The periods are untouched by an item: the first period is still the first.
  assert.equal((await again.currentFor(PUBKEY)).period, FIRST_PERIOD);
  assert.equal((await again.startPeriod(PUBKEY)).period, FIRST_PERIOD + 1);
  assert.equal(again.recallItem(PUBKEY, -1), null);
});

test("an item's key is not a period: keys() and newestPeriod never show it, so no reader of the periods lands on it", async () => {
  const keys = await PrivateKeys.open(
    storage(),
    await deriveBackupKey(secretOf(1)),
  );
  await keys.rememberItem(PUBKEY, 3, secretOf(7));
  assert.deepEqual(
    keys.keys(),
    [],
    "a plan with only an item key holds no period",
  );
  assert.equal(keys.newestPeriod(PUBKEY), null);
  const made = await keys.currentFor(PUBKEY);
  assert.equal(made.period, FIRST_PERIOD);
  await keys.rememberItem(PUBKEY, 4, secretOf(9));
  assert.deepEqual(
    keys.keys().map((entry) => entry.period),
    [FIRST_PERIOD],
    "only the period key is listed",
  );
  assert.equal(keys.newestPeriod(PUBKEY), FIRST_PERIOD);
  assert.equal(keys.newestPeriod("cd".repeat(32)), null);
  assert.deepEqual(
    keys.recallItem(PUBKEY, 3),
    secretOf(7),
    "the item key is still there for its own reader",
  );
});

test("an item's key moves to the number that took its place in one write, and nothing is lost when that write fails", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(store, backupKey);
  const itemKey = secretOf(7);
  await keys.rememberItem(PUBKEY, 3, itemKey);
  const before = store.state.writes;
  await keys.moveItem(PUBKEY, 3, 4);
  assert.equal(store.state.writes, before + 1, "one write");
  assert.equal(keys.recallItem(PUBKEY, 3), null);
  assert.deepEqual(keys.recallItem(PUBKEY, 4), itemKey);
  // What was written is the moved set: a reopened file holds the key under the new number only.
  const reopened = await PrivateKeys.open(store, backupKey);
  assert.equal(reopened.recallItem(PUBKEY, 3), null);
  assert.deepEqual(reopened.recallItem(PUBKEY, 4), itemKey);
  // The creator's own desk answers for the new number only.
  assert.deepEqual(
    await keys.desk.keyFor({ plan: PUBKEY, period: 0x8000_0004 }),
    { ok: true, key: itemKey },
  );
  assert.equal(
    (await keys.desk.keyFor({ plan: PUBKEY, period: 0x8000_0003 })).ok,
    false,
  );
  // A write that fails changes nothing.
  store.state.failWrites = true;
  await assert.rejects(() => keys.moveItem(PUBKEY, 4, 5), KeysNotKeptError);
  assert.deepEqual(keys.recallItem(PUBKEY, 4), itemKey);
  assert.equal(keys.recallItem(PUBKEY, 5), null);
  store.state.failWrites = false;
  await assert.rejects(() => keys.moveItem(PUBKEY, 9, 10), /no key/);
});

test("a period's key is read as kept now: a key another tab kept is found, an item's key never is, and what is not held is null", async () => {
  const store = storage();
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(store, backupKey);
  assert.equal(await keys.periodKey(PUBKEY, 1), null, "nothing held yet");
  const first = await keys.currentFor(PUBKEY);
  assert.deepEqual(await keys.periodKey(PUBKEY, first.period), first.key);
  assert.equal(await keys.periodKey("cd".repeat(32), first.period), null);
  assert.equal(await keys.periodKey(PUBKEY, first.period + 1), null);
  // A copy: wiping it does not wipe what is held.
  (await keys.periodKey(PUBKEY, first.period))?.fill(0);
  assert.deepEqual(await keys.periodKey(PUBKEY, first.period), first.key);
  // An item's key sits at a number with the top bit set: it is not any period's.
  await keys.rememberItem(PUBKEY, 4, secretOf(7));
  assert.equal(await keys.periodKey(PUBKEY, 0x8000_0004), null);
  assert.equal(await keys.periodKey(PUBKEY, 4), null);
  assert.equal(await keys.periodKey(PUBKEY, -1), null);
  // Another tab kept a second period after this page opened: it is found without a reload.
  const other = await PrivateKeys.open(store, backupKey);
  const second = await other.startPeriod(PUBKEY);
  assert.deepEqual(await keys.periodKey(PUBKEY, second.period), second.key);
});

test("a period's key is not given when what is kept no longer opens", async () => {
  const store = storage();
  const keys = await PrivateKeys.open(
    store,
    await deriveBackupKey(secretOf(1)),
  );
  await keys.currentFor(PUBKEY);
  store.state.value = "00".repeat(40);
  await assert.rejects(() => keys.periodKey(PUBKEY, 1), KeysUnreadableError);
});
