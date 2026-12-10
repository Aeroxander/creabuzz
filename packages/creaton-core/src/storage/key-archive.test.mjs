// The "earlier months" file and a person's locked backup: small locked files of period keys, read strictly.
// Run with: node --experimental-strip-types --test src/storage/key-archive.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_BACKUP_KEYS,
  MAX_VAULT_PERIODS,
  openBackup,
  openVault,
  sealBackup,
  sealVault,
} from "./key-archive.ts";
import { HandDesk } from "./key-desk.ts";
import { aadOf, Locker, NONCE_BYTES, u32Bytes } from "./seal-lock.ts";
import { keyOf, PERIOD, PLAN } from "./video-seal-testing.mjs";

const key = keyOf(9);
const earlier = (n) =>
  Array.from({ length: n }, (_, i) => ({
    period: PERIOD - 1 - i,
    key: keyOf(20 + i),
  }));

test("an earlier-months file holds each earlier period's key, newest first, and opens under this period's key", async () => {
  const file = await sealVault({
    plan: PLAN,
    period: PERIOD,
    key,
    earlier: earlier(5),
  });
  assert.deepEqual(
    await openVault({ plan: PLAN, period: PERIOD, key, file }),
    earlier(5),
  );
  // Handed in any order, it is read back newest first.
  const mixed = [earlier(3)[1], earlier(3)[0], earlier(3)[2]];
  const again = await sealVault({
    plan: PLAN,
    period: PERIOD,
    key,
    earlier: mixed,
  });
  assert.deepEqual(
    await openVault({ plan: PLAN, period: PERIOD, key, file: again }),
    earlier(3),
  );
});

test("its size is the nonce, 36 bytes an earlier period and the tag: 460 bytes for twelve", async () => {
  assert.equal(
    (await sealVault({ plan: PLAN, period: PERIOD, key, earlier: earlier(0) }))
      .length,
    28,
  );
  assert.equal(
    (
      await sealVault({
        plan: PLAN,
        period: 40,
        key,
        earlier: Array.from({ length: 12 }, (_, i) => ({
          period: i,
          key: keyOf(1),
        })),
      })
    ).length,
    460,
  );
});

test("it does not open under another key, another plan or another period, or with a changed byte", async () => {
  const file = await sealVault({
    plan: PLAN,
    period: PERIOD,
    key,
    earlier: earlier(3),
  });
  const open = (change = {}) =>
    openVault({ plan: PLAN, period: PERIOD, key, file, ...change });
  assert.equal(await open({ key: keyOf(1) }), null);
  assert.equal(await open({ plan: "sam" }), null);
  assert.equal(await open({ period: PERIOD + 1 }), null);
  assert.equal(await open({ plan: "no good" }), null);
  for (const at of [0, NONCE_BYTES, file.length - 1]) {
    const copy = file.slice();
    copy[at] ^= 1;
    assert.equal(await open({ file: copy }), null, `byte ${at}`);
  }
  assert.equal(await open({ file: file.subarray(0, file.length - 1) }), null);
});

test("each save takes a new nonce, so the same keys never lock to the same bytes", async () => {
  const a = await sealVault({
    plan: PLAN,
    period: PERIOD,
    key,
    earlier: earlier(3),
  });
  const b = await sealVault({
    plan: PLAN,
    period: PERIOD,
    key,
    earlier: earlier(3),
  });
  assert.notDeepEqual(a.subarray(0, NONCE_BYTES), b.subarray(0, NONCE_BYTES));
  assert.notDeepEqual(a, b);
});

test("a file that opens but is not the layout is refused: a period at or after this one, out of order, repeated or cut short", async () => {
  const lock = (body) =>
    new Locker(key).lock(
      body,
      aadOf("creaton/earlier-months/v1", PLAN, PERIOD),
    );
  const entry = (period, k = keyOf(1)) =>
    Uint8Array.of(...u32Bytes(period), ...k);
  const joined = (...parts) => Uint8Array.of(...parts.flatMap((p) => [...p]));
  const open = async (body) =>
    openVault({ plan: PLAN, period: PERIOD, key, file: await lock(body) });
  assert.ok(await open(joined(entry(6), entry(5))));
  assert.equal(await open(joined(entry(PERIOD))), null);
  assert.equal(await open(joined(entry(PERIOD + 1))), null);
  assert.equal(await open(joined(entry(5), entry(6))), null);
  assert.equal(await open(joined(entry(5), entry(5))), null);
  assert.equal(await open(joined(entry(6)).subarray(0, 35)), null);
  assert.equal(await open(new Uint8Array(37)), null);
});

test("a file may not hold an earlier period at or after this one, a repeat, a bad key, or more than the limit", async () => {
  const send = (earlierKeys, period = PERIOD) =>
    sealVault({ plan: PLAN, period, key, earlier: earlierKeys });
  await assert.rejects(
    () => send([{ period: PERIOD, key: keyOf(1) }]),
    /comes before/,
  );
  await assert.rejects(
    () =>
      send([
        { period: 3, key: keyOf(1) },
        { period: 3, key: keyOf(2) },
      ]),
    /comes before/,
  );
  await assert.rejects(
    () => send([{ period: 3, key: new Uint8Array(5) }]),
    /32 bytes/,
  );
  await assert.rejects(
    () => send([{ period: -1, key: keyOf(1) }]),
    /comes before/,
  );
  await assert.rejects(
    () => sealVault({ plan: "no good", period: 5, key, earlier: [] }),
    /cannot have/,
  );
  const many = Array.from({ length: MAX_VAULT_PERIODS + 1 }, (_, i) => ({
    period: i,
    key: keyOf(1),
  }));
  await assert.rejects(() => send(many, MAX_VAULT_PERIODS + 5), /at most/);
  assert.ok(await send(many.slice(1), MAX_VAULT_PERIODS + 5));
});

test("a vault gives a desk the earlier months' keys: someone with this month's key reaches the months before", async () => {
  const file = await sealVault({
    plan: PLAN,
    period: PERIOD,
    key,
    earlier: earlier(3),
  });
  const desk = new HandDesk();
  for (const entry of await openVault({
    plan: PLAN,
    period: PERIOD,
    key,
    file,
  })) {
    desk.add(PLAN, entry.period, entry.key);
  }
  assert.deepEqual(
    (await desk.keyFor({ plan: PLAN, period: PERIOD - 2 })).key,
    keyOf(21),
  );
  assert.equal(
    (await desk.keyFor({ plan: PLAN, period: PERIOD + 1 })).ok,
    false,
  );
});

const backupKey = keyOf(40);
const held = [
  { plan: PLAN, period: PERIOD, key: keyOf(1) },
  { plan: PLAN, period: PERIOD - 1, key: keyOf(2) },
  { plan: "sam", period: 3, key: keyOf(3) },
];

test("a locked backup gives a new device every key the person held, with no desk", async () => {
  const file = await sealBackup({ backupKey, keys: held });
  assert.deepEqual(await openBackup(backupKey, file), held);
  assert.deepEqual(
    await openBackup(backupKey, await sealBackup({ backupKey, keys: [] })),
    [],
  );
  const desk = new HandDesk();
  for (const entry of await openBackup(backupKey, file))
    desk.add(entry.plan, entry.period, entry.key);
  assert.deepEqual(
    (await desk.keyFor({ plan: "sam", period: 3 })).key,
    keyOf(3),
  );
});

test("a backup does not open under another key, with a changed byte, or cut short; each save has a new nonce", async () => {
  const file = await sealBackup({ backupKey, keys: held });
  assert.equal(await openBackup(keyOf(41), file), null);
  assert.equal(await openBackup(new Uint8Array(5), file), null);
  for (const at of [0, 13, file.length - 1]) {
    const copy = file.slice();
    copy[at] ^= 1;
    assert.equal(await openBackup(backupKey, copy), null, `byte ${at}`);
  }
  assert.equal(
    await openBackup(backupKey, file.subarray(0, file.length - 3)),
    null,
  );
  const again = await sealBackup({ backupKey, keys: held });
  assert.notDeepEqual(
    file.subarray(0, NONCE_BYTES),
    again.subarray(0, NONCE_BYTES),
  );
  // A file locked for something else under the same key is not a backup.
  const other = await new Locker(backupKey).lock(
    new Uint8Array(4),
    aadOf("creaton/earlier-months/v1", "x", 1),
  );
  assert.equal(await openBackup(backupKey, other), null);
});

test("a backup refuses what cannot be kept: a repeat, a bad key, plan or period, or too many", async () => {
  const send = (keys) => sealBackup({ backupKey, keys });
  await assert.rejects(() => send([held[0], held[0]]), /once/);
  await assert.rejects(
    () => send([{ plan: "no good", period: 1, key: keyOf(1) }]),
    /cannot be kept/,
  );
  await assert.rejects(
    () => send([{ plan: PLAN, period: -1, key: keyOf(1) }]),
    /cannot be kept/,
  );
  await assert.rejects(
    () => send([{ plan: PLAN, period: 1, key: new Uint8Array(3) }]),
    /32 bytes/,
  );
  const many = Array.from({ length: MAX_BACKUP_KEYS + 1 }, (_, i) => ({
    plan: PLAN,
    period: i,
    key: keyOf(1),
  }));
  await assert.rejects(() => send(many), /at most/);
  assert.ok(await send(many.slice(1)));
});

test("a backup that opens but is not exactly the layout is refused: a repeat, a count that lies, trailing bytes", async () => {
  const lock = (body) =>
    new Locker(backupKey).lock(body, aadOf("creaton/key-backup/v1"));
  const one = (plan, period) =>
    Uint8Array.of(
      plan.length,
      ...new TextEncoder().encode(plan),
      ...u32Bytes(period),
      ...keyOf(1),
    );
  const make = (count, ...entries) =>
    Uint8Array.of(...u32Bytes(count), ...entries.flatMap((e) => [...e]));
  assert.ok(await openBackup(backupKey, await lock(make(1, one("mia", 1)))));
  assert.equal(
    await openBackup(
      backupKey,
      await lock(make(2, one("mia", 1), one("mia", 1))),
    ),
    null,
  );
  assert.equal(
    await openBackup(backupKey, await lock(make(2, one("mia", 1)))),
    null,
  );
  assert.equal(
    await openBackup(
      backupKey,
      await lock(make(1, one("mia", 1), one("mia", 2))),
    ),
    null,
  );
  assert.equal(
    await openBackup(backupKey, await lock(make(1, one("no good", 1)))),
    null,
  );
  assert.equal(
    await openBackup(backupKey, await lock(make(MAX_BACKUP_KEYS + 1))),
    null,
  );
  assert.equal(
    await openBackup(backupKey, await lock(new Uint8Array(2))),
    null,
  );
  assert.equal(
    await openBackup(backupKey, await lock(Uint8Array.of(...make(1), 0))),
    null,
  );
});

// Each call below builds its own Locker for one record, exactly as production does, so only a memory shared by every
// Locker can catch a stuck random source here.
test("a stuck random source cannot make two locked backups under one key: the second is refused", async () => {
  const stuck = () => new Uint8Array(NONCE_BYTES).fill(0x41);
  const input = (n) => ({
    backupKey: key,
    keys: [{ plan: PLAN, period: PERIOD, key: keyOf(n) }],
    random: stuck,
  });
  await sealBackup(input(30));
  await assert.rejects(() => sealBackup(input(31)), /repeated itself/);
});

test("a stuck random source cannot make two earlier-months files under one key: the second is refused", async () => {
  const stuck = () => new Uint8Array(NONCE_BYTES).fill(0x42);
  const input = (n) => ({
    plan: PLAN,
    period: PERIOD,
    key,
    earlier: earlier(n),
    random: stuck,
  });
  await sealVault(input(2));
  await assert.rejects(() => sealVault(input(3)), /repeated itself/);
});
