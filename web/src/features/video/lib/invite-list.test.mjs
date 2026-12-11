import assert from "node:assert/strict";
import test from "node:test";

import {
  aadOf,
  bytesOfHex,
  hexOf,
  Locker,
} from "@creaton/core/storage/seal-lock.ts";
import { deriveBackupKey } from "./backup-key.ts";
import {
  InviteList,
  InvitesNotKeptError,
  InvitesUnreadableError,
  MAX_INVITED,
} from "./invite-list.ts";

const secretOf = (byte) => new Uint8Array(32).fill(byte);
const person = (n) => ({
  person: n.toString(16).padStart(64, "a"),
  key: n.toString(16).padStart(64, "b"),
});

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

test("a list is kept locked: who was let in is nowhere in it in the clear, and it opens again under the same account", async () => {
  const store = storage();
  const key = await deriveBackupKey(secretOf(1));
  const list = await InviteList.open(store, key);
  assert.deepEqual(list.get(1), { period: 1, people: [], live: true, at: 0 });
  await list.save({
    period: 1,
    people: [person(1), person(2)],
    live: false,
    at: 10,
  });
  const text = store.state.value;
  assert.match(text, /^[0-9a-f]+$/);
  assert.ok(
    !Buffer.from(bytesOfHex(text)).includes(Buffer.from(person(1).person)),
  );
  const again = await InviteList.open(store, key);
  assert.deepEqual(again.get(1).people, [person(1), person(2)]);
  assert.equal(again.get(1).live, false);
  assert.equal(again.get(1).at, 10);
  assert.deepEqual(
    again.notLive().map((p) => p.period),
    [1],
  );
});

test("a list kept under another account, or damaged, is never written over", async () => {
  const store = storage();
  const list = await InviteList.open(store, await deriveBackupKey(secretOf(1)));
  await list.save({ period: 1, people: [person(1)], live: true, at: 1 });
  const before = store.state.value;
  await assert.rejects(
    async () => InviteList.open(store, await deriveBackupKey(secretOf(2))),
    InvitesUnreadableError,
  );
  const damaged = storage(`${before.slice(0, -2)}00`);
  await assert.rejects(
    async () => InviteList.open(damaged, await deriveBackupKey(secretOf(1))),
    InvitesUnreadableError,
  );
  assert.equal(store.state.value, before);
});

test("a change that cannot be kept changes nothing", async () => {
  const store = storage();
  const list = await InviteList.open(store, await deriveBackupKey(secretOf(1)));
  await list.save({ period: 1, people: [person(1)], live: true, at: 1 });
  store.state.failWrites = true;
  await assert.rejects(
    () =>
      list.save({
        period: 1,
        people: [person(1), person(2)],
        live: true,
        at: 2,
      }),
    InvitesNotKeptError,
  );
  assert.deepEqual(list.get(1).people, [person(1)]);
});

test("the list holds a bounded number of people", async () => {
  const list = await InviteList.open(
    storage(),
    await deriveBackupKey(secretOf(1)),
  );
  const many = Array.from({ length: MAX_INVITED + 1 }, (_, n) => person(n));
  await assert.rejects(
    () => list.save({ period: 1, people: many, live: true, at: 1 }),
    InvitesNotKeptError,
  );
  await list.save({ period: 1, people: many.slice(1), live: true, at: 1 });
  assert.equal(list.get(1).people.length, MAX_INVITED);
});

test("an earlier period that is live is dropped when a later one is kept, and one not live yet is kept", async () => {
  const list = await InviteList.open(
    storage(),
    await deriveBackupKey(secretOf(1)),
  );
  await list.save({ period: 1, people: [person(1)], live: true, at: 1 });
  await list.save({ period: 2, people: [person(2)], live: false, at: 2 });
  assert.deepEqual(list.get(1).people, [], "a finished period is not kept");
  await list.save({ period: 3, people: [person(3)], live: true, at: 3 });
  assert.deepEqual(
    list.notLive().map((p) => p.period),
    [2],
    "a period not sent is kept",
  );
});

test("a file with anything unexpected in it is refused whole", async () => {
  const key = await deriveBackupKey(secretOf(1));
  for (const bad of [
    { v: 2, periods: [] },
    {
      v: 1,
      periods: [
        { period: 1, people: [{ person: "x", key: "y" }], live: true, at: 1 },
      ],
    },
    { v: 1, periods: [{ period: 1, people: [], live: "yes", at: 1 }] },
    {
      v: 1,
      periods: [
        { period: 1, people: [], live: true, at: 1 },
        { period: 1, people: [], live: true, at: 2 },
      ],
    },
    {
      v: 1,
      periods: [
        {
          period: 1,
          people: Array.from({ length: MAX_INVITED + 1 }, (_, n) => person(n)),
          live: true,
          at: 1,
        },
      ],
    },
  ]) {
    const { Locker, aadOf, hexOf } = await import(
      "@creaton/core/storage/seal-lock.ts"
    );
    const file = await new Locker(key).lock(
      new TextEncoder().encode(JSON.stringify(bad)),
      aadOf("creaton/invite-list/v1"),
    );
    await assert.rejects(
      () => InviteList.open(storage(hexOf(file)), key),
      InvitesUnreadableError,
    );
  }
});

/** A kept file as the app writes it, for a body the app itself would never write. */
async function fileOf(key, body) {
  const locked = await new Locker(key).lock(
    new TextEncoder().encode(JSON.stringify(body)),
    aadOf("creaton/invite-list/v1"),
  );
  return hexOf(locked);
}

const periodsNotLive = (count) =>
  Array.from({ length: count }, (_, n) => ({
    period: n + 1,
    people: [],
    live: false,
    at: 1,
  }));

test("two changes pressed together both survive: each is built from what the one before kept", async () => {
  const store = storage();
  const key = await deriveBackupKey(secretOf(1));
  const list = await InviteList.open(store, key);
  await Promise.all([
    list.save({ period: 1, people: [person(1)], live: false, at: 1 }),
    list.save({ period: 2, people: [person(2)], live: false, at: 2 }),
  ]);
  const again = await InviteList.open(store, key);
  assert.deepEqual(
    again.notLive().map((p) => p.period),
    [1, 2],
  );
});

test("a list that has as many periods as it may hold takes no more, and nothing changes", async () => {
  const key = await deriveBackupKey(secretOf(1));
  const store = storage(
    await fileOf(key, { v: 1, periods: periodsNotLive(4096) }),
  );
  const list = await InviteList.open(store, key);
  await assert.rejects(
    () => list.save({ period: 5000, people: [person(1)], live: false, at: 1 }),
    InvitesNotKeptError,
  );
  assert.equal(store.state.writes, 0);
  assert.equal(list.notLive().length, 4096);
  assert.deepEqual(list.get(5000).people, []);
});

test("a file with more periods than may be kept, or a person who is not a public key, is refused whole", async () => {
  const key = await deriveBackupKey(secretOf(1));
  const tooMany = { v: 1, periods: periodsNotLive(4097) };
  const badPerson = {
    v: 1,
    periods: [
      {
        period: 1,
        people: [{ person: "not hex", key: person(1).key }],
        live: true,
        at: 1,
      },
    ],
  };
  for (const body of [tooMany, badPerson]) {
    const store = storage(await fileOf(key, body));
    await assert.rejects(
      () => InviteList.open(store, key),
      InvitesUnreadableError,
    );
    assert.equal(store.state.writes, 0);
  }
});
