import assert from "node:assert/strict";
import test from "node:test";

import {
  buildKeyBox,
  openKeyBoxRecord,
  parseKeyBox,
  readingPublicKey,
} from "@creaton/core/storage/key-box.ts";
import { hexOf } from "@creaton/core/storage/seal-lock.ts";
import { hashOf } from "@creaton/core/storage/video-list.ts";
import { finalizeEvent, getPublicKey } from "nostr-tools/pure";
import { deriveBackupKey } from "./backup-key.ts";
import { boxPartFrom } from "./box-record.ts";
import { InviteList, MAX_INVITED } from "./invite-list.ts";
import { PrivateKeys } from "./private-keys.ts";
import {
  BoxCheckError,
  letWatch,
  removeWatcher,
  republish,
  TooManyPeopleError,
} from "./watch-actions.ts";

const secretOf = (byte) => new Uint8Array(32).fill(byte);
const NSEC = secretOf(5);
const CREATOR = getPublicKey(NSEC);
const CREATOR_READING = secretOf(40);

/** A reader: an account and the reading secret behind the key they published. */
function reader(n) {
  const secret = secretOf(100 + n);
  return {
    secret,
    invitee: {
      person: getPublicKey(secretOf(60 + n)),
      key: hexOf(readingPublicKey(secret)),
    },
  };
}

function storage() {
  const state = { value: null };
  return {
    state,
    read: () => state.value,
    write: (value) => {
      state.value = value;
    },
  };
}

/** The community server as a creator's changes meet it: files by hash, and the records published, in order. */
async function world(options = {}) {
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(storage(), backupKey);
  const invites = await InviteList.open(storage(), backupKey);
  const server = { files: new Map(), records: [], log: [] };
  let clock = 1_000;
  const deps = {
    creator: CREATOR,
    readingSecret: CREATOR_READING,
    keys,
    invites,
    signal: new AbortController().signal,
    now: () => clock,
    upload: async (bytes, part) => {
      server.log.push("upload");
      if (options.failUpload) throw new Error("the server did not answer");
      server.files.set(part.hash, bytes);
    },
    publish: async (template) => {
      server.log.push("publish");
      if (options.failPublish) throw new Error("the server refused");
      server.records.push(finalizeEvent(template, NSEC));
    },
    ...(options.build ? { build: options.build } : {}),
  };
  return { deps, server, keys, invites, tick: (s = 1) => (clock += s) };
}

/** The box the server holds for a period, as a viewer finds it: the creator's newest record, then the file it names. */
function boxOf(server, period) {
  const named = boxPartFrom(
    CREATOR,
    period,
    JSON.parse(JSON.stringify(server.records)),
  );
  if (!named) return null;
  const bytes = server.files.get(named.part.hash);
  assert.ok(bytes, "the record names a file the server holds");
  assert.equal(hashOf(bytes), named.part.hash);
  assert.equal(bytes.length, named.part.bytes);
  return parseKeyBox(bytes);
}

const opens = async (box, secret) =>
  (await openKeyBoxRecord(box, secret)).status;

test("letting someone watch publishes a box that opens for them, for the creator, and for no one else", async () => {
  const { deps, server, keys } = await world();
  const sam = reader(1);
  const { period, key } = await keys.currentFor(CREATOR);
  assert.equal(await letWatch(deps, sam.invitee), "added");
  const box = boxOf(server, period);
  assert.ok(box);
  assert.equal(box.plan, CREATOR);
  assert.equal(box.period, period);
  const given = await openKeyBoxRecord(box, sam.secret);
  assert.equal(given.status, "found");
  assert.deepEqual(given.key, key);
  assert.equal(await opens(box, CREATOR_READING), "found");
  assert.equal(await opens(box, reader(2).secret), "absent");
  // The list is kept and marked live.
  assert.equal(deps.invites.get(period).live, true);
  assert.deepEqual(deps.invites.get(period).people, [sam.invitee]);
});

test("each change adds to the same period's box: the earlier person is still in it", async () => {
  const { deps, server, keys } = await world();
  const [sam, mia] = [reader(1), reader(2)];
  const { period } = await keys.currentFor(CREATOR);
  await letWatch(deps, sam.invitee);
  await letWatch(deps, mia.invitee);
  const box = boxOf(server, period);
  assert.equal(await opens(box, sam.secret), "found");
  assert.equal(await opens(box, mia.secret), "found");
  assert.equal(server.records.length, 2);
});

test("someone already on the list is not added twice and nothing more is sent", async () => {
  const { deps, server } = await world();
  const sam = reader(1);
  await letWatch(deps, sam.invitee);
  const sent = server.log.length;
  assert.equal(await letWatch(deps, sam.invitee), "already");
  assert.equal(server.log.length, sent);
});

test("taking someone off starts a new period: its box leaves them out, the earlier box is untouched, and new posts are sealed under the new key", async () => {
  const { deps, server, keys } = await world();
  const [sam, mia] = [reader(1), reader(2)];
  const first = await keys.currentFor(CREATOR);
  await letWatch(deps, sam.invitee);
  await letWatch(deps, mia.invitee);
  const oldBytes = [...server.files.values()].length;
  const oldRecords = server.records.length;

  assert.equal(await removeWatcher(deps, sam.invitee.person), "removed");

  const next = await keys.currentFor(CREATOR);
  assert.equal(next.period, first.period + 1);
  assert.notDeepEqual(next.key, first.key);
  const newBox = boxOf(server, next.period);
  assert.equal(
    await opens(newBox, sam.secret),
    "absent",
    "the removed person is not in the next box",
  );
  const stillIn = await openKeyBoxRecord(newBox, mia.secret);
  assert.equal(stillIn.status, "found");
  assert.deepEqual(stillIn.key, next.key, "the next box gives the new key");
  assert.equal(await opens(newBox, CREATOR_READING), "found");
  // Nothing the removed person holds opens the new box: their key is the old one.
  const gotOld = await openKeyBoxRecord(
    boxOf(server, first.period),
    sam.secret,
  );
  assert.deepEqual(gotOld.key, first.key);
  assert.notDeepEqual(gotOld.key, next.key);
  // The earlier period's box was not rewritten: one new file and one new record, for the new period.
  assert.equal([...server.files.values()].length, oldBytes + 1);
  assert.equal(server.records.length, oldRecords + 1);
  assert.equal(await opens(boxOf(server, first.period), sam.secret), "found");
});

test("taking off someone who is not on the list does nothing", async () => {
  const { deps, server, keys } = await world();
  await letWatch(deps, reader(1).invitee);
  const before = server.records.length;
  assert.equal(
    await removeWatcher(deps, reader(2).invitee.person),
    "not-there",
  );
  assert.equal(server.records.length, before);
  assert.equal((await keys.currentFor(CREATOR)).period, 1);
});

test("a person added after someone was taken off is in the new period only", async () => {
  const { deps, server, keys } = await world();
  const [sam, mia, lee] = [reader(1), reader(2), reader(3)];
  await letWatch(deps, sam.invitee);
  await letWatch(deps, mia.invitee);
  await removeWatcher(deps, sam.invitee.person);
  await letWatch(deps, lee.invitee);
  const now = (await keys.currentFor(CREATOR)).period;
  assert.equal(await opens(boxOf(server, now), lee.secret), "found");
  assert.equal(await opens(boxOf(server, now - 1), lee.secret), "absent");
});

test("a change that fails to send is kept as not sent, nothing is named before the file is there, and sending again finishes it", async () => {
  const lost = await world({ failUpload: true });
  const sam = reader(1);
  await assert.rejects(
    () => letWatch(lost.deps, sam.invitee),
    /did not answer/,
  );
  assert.deepEqual(
    lost.server.records,
    [],
    "no record names a file that was not sent",
  );
  assert.deepEqual(
    lost.deps.invites.notLive().map((p) => p.period),
    [1],
  );
  // The server comes back: sending again names the file, and the list is live.
  lost.deps.upload = async (bytes, part) => {
    lost.server.files.set(part.hash, bytes);
  };
  assert.equal(await republish(lost.deps), 1);
  assert.equal(lost.deps.invites.notLive().length, 0);
  assert.equal(await opens(boxOf(lost.server, 1), sam.secret), "found");
});

test("someone already on a list whose box never went live is sent again, and the list becomes live", async () => {
  const lost = await world({ failUpload: true });
  const ana = reader(1);
  await assert.rejects(
    () => letWatch(lost.deps, ana.invitee),
    /did not answer/,
  );
  assert.equal(lost.deps.invites.notLive().length, 1);
  assert.equal(lost.server.records.length, 0);
  // The server comes back and the creator presses "Let in" for the same person again.
  lost.deps.upload = async (bytes, part) => {
    lost.server.files.set(part.hash, bytes);
  };
  assert.equal(await letWatch(lost.deps, ana.invitee), "already");
  assert.equal(lost.server.records.length, 1, "the box was sent and named");
  assert.equal(lost.deps.invites.notLive().length, 0);
  assert.equal(await opens(boxOf(lost.server, 1), ana.secret), "found");
});

test("a record the server refused leaves the list not sent, with the file already there", async () => {
  const { deps, server } = await world({ failPublish: true });
  await assert.rejects(() => letWatch(deps, reader(1).invitee), /refused/);
  assert.equal(server.files.size, 1);
  assert.equal(deps.invites.notLive().length, 1);
  assert.deepEqual(server.log, ["upload", "publish"]);
});

test("each record for a period is later than the one before, even within one second", async () => {
  const { deps, server } = await world();
  await letWatch(deps, reader(1).invitee);
  await letWatch(deps, reader(2).invitee);
  await letWatch(deps, reader(3).invitee);
  const times = server.records.map((r) => r.created_at);
  assert.deepEqual(
    times,
    [...times].sort((a, b) => a - b),
  );
  assert.equal(new Set(times).size, 3);
});

test("a box that does not open for the creator with the period's key is never sent", async () => {
  // A box builder that locks some other key: what a bug in the box's making would do.
  const wrong = (input) => buildKeyBox({ ...input, periodKey: secretOf(77) });
  const { deps, server } = await world({ build: wrong });
  await assert.rejects(() => letWatch(deps, reader(1).invitee), BoxCheckError);
  assert.deepEqual(server.log, []);
  assert.equal(
    deps.invites.notLive().length,
    1,
    "the change is kept to be sent again",
  );
});

test("a person whose reading key is the creator's own does not make the box fail", async () => {
  const { deps, server } = await world();
  const same = {
    person: getPublicKey(secretOf(66)),
    key: hexOf(readingPublicKey(CREATOR_READING)),
  };
  assert.equal(await letWatch(deps, same), "added");
  assert.equal(await opens(boxOf(server, 1), CREATOR_READING), "found");
});

test("the list is bounded", async () => {
  const { deps, invites } = await world();
  await invites.save({
    period: 1,
    people: Array.from({ length: MAX_INVITED }, (_, n) => ({
      person: n.toString(16).padStart(64, "a"),
      key: n.toString(16).padStart(64, "b"),
    })),
    live: true,
    at: 1,
  });
  await deps.keys.currentFor(CREATOR);
  await assert.rejects(
    () => letWatch(deps, reader(1).invitee),
    TooManyPeopleError,
  );
});

test("a change called off before it is sent sends nothing and is kept to send again", async () => {
  const { deps, server } = await world();
  const stop = new AbortController();
  deps.signal = stop.signal;
  deps.upload = async () => {
    stop.abort();
    server.log.push("upload");
  };
  await assert.rejects(() => letWatch(deps, reader(1).invitee));
  assert.ok(!server.log.includes("publish"));
  assert.equal(deps.invites.notLive().length, 1);
});

test("a change called off while the box is being made sends nothing at all", async () => {
  const { deps, server } = await world();
  const stop = new AbortController();
  deps.signal = stop.signal;
  deps.build = async (input) => {
    stop.abort();
    return buildKeyBox(input);
  };
  await assert.rejects(() => letWatch(deps, reader(1).invitee));
  assert.deepEqual(server.log, []);
  assert.equal(deps.invites.notLive().length, 1);
});

test("sending again skips a period whose key is not held here, and leaves it not sent", async () => {
  const { deps, server, invites } = await world();
  await deps.keys.currentFor(CREATOR);
  // A change kept for a period this browser holds no key for (the key store was lost or is another one's).
  await invites.save({
    period: 9,
    people: [reader(1).invitee],
    live: false,
    at: 5,
  });
  assert.equal(await republish(deps), 0);
  assert.deepEqual(server.log, []);
  assert.deepEqual(
    invites.notLive().map((p) => p.period),
    [9],
  );
});
