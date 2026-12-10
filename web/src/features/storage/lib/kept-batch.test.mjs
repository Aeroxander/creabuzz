// The asks of one page of posts, answered in batches: one chain read for the posts that ask within a moment of each other,
// never more than a batch's bound at once, and nothing hangs or says "kept" from a failed read.
import assert from "node:assert/strict";
import test from "node:test";

import { KeptBatcher } from "./kept-batch.ts";

const hex = (n) => n.toString(16).padStart(2, "0").repeat(32);
const LIST = (n) => ({
  sizes: [],
  audio: null,
  poster: null,
  note: n,
});
const ask = (n, readList) => ({
  listPart: { hash: hex(n), bytes: 100 },
  readList: readList ?? (async () => LIST(n)),
});
const STATUS = (n) => ({
  kind: "kept",
  until: n,
  held: 1,
  wanted: 1,
  lost: false,
});

/** A batcher whose wait is ended by hand, with every chain read it makes recorded. */
function rig(options = {}) {
  const calls = [];
  let fire = null;
  const batcher = new KeptBatcher({
    schedule: (run) => {
      fire = run;
    },
    readLines:
      options.readLines ??
      (async (videos) => {
        calls.push(videos.map((v) => v.listPart.hash));
        return videos.map((v) => ({
          ok: true,
          status: STATUS(Number.parseInt(v.listPart.hash.slice(0, 2), 16)),
        }));
      }),
    ...options.deps,
  });
  return { batcher, calls, go: () => fire?.() };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const never = new AbortController().signal;

test("asks that come within the wait are one chain read, each post answered with its own line", async () => {
  const { batcher, calls, go } = rig();
  const asks = [1, 2, 3].map((n) => batcher.request(ask(n), never));
  assert.equal(batcher.waiting, 3);
  go();
  const answers = await Promise.all(asks);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [hex(1), hex(2), hex(3)]);
  assert.deepEqual(answers, [STATUS(1), STATUS(2), STATUS(3)]);
  assert.equal(batcher.waiting, 0, "nothing is kept once answered");
});

test("a batch holds at most its bound of videos: more asks are answered in batches one after the other", async () => {
  const { batcher, calls, go } = rig({ deps: { maxVideos: 2 } });
  const asks = [1, 2, 3, 4, 5].map((n) => batcher.request(ask(n), never));
  go();
  await Promise.all(asks);
  assert.deepEqual(
    calls.map((c) => c.length),
    [2, 2, 1],
  );
});

test("lists are read a few at a time", async () => {
  let running = 0;
  let most = 0;
  const slow = (n) =>
    ask(n, async () => {
      running += 1;
      most = Math.max(most, running);
      await settle();
      running -= 1;
      return LIST(n);
    });
  const { batcher, go } = rig({ deps: { listsAtOnce: 2 } });
  const asks = [1, 2, 3, 4, 5, 6].map((n) => batcher.request(slow(n), never));
  go();
  await Promise.all(asks);
  assert.equal(most, 2);
});

test("a list that cannot be read fails its post only", async () => {
  const { batcher, calls, go } = rig();
  const broken = ask(2, async () => {
    throw new Error("the server is down");
  });
  const asks = [
    batcher.request(ask(1), never),
    batcher.request(broken, never),
    batcher.request(ask(3), never),
  ];
  go();
  const settled = await Promise.allSettled(asks);
  assert.equal(settled[0].status, "fulfilled");
  assert.equal(settled[1].status, "rejected");
  assert.match(String(settled[1].reason), /the server is down/);
  assert.equal(settled[2].status, "fulfilled");
  assert.deepEqual(
    calls[0],
    [hex(1), hex(3)],
    "the chain is asked about the others",
  );
});

test("a chain read that failed fails every post it was for, never an answer", async () => {
  const { batcher, go } = rig({
    readLines: async () => {
      throw new Error("node is down");
    },
  });
  const asks = [1, 2].map((n) => batcher.request(ask(n), never));
  go();
  for (const result of await Promise.allSettled(asks)) {
    assert.equal(result.status, "rejected");
    assert.match(String(result.reason), /node is down/);
  }
});

test("a read that gives fewer answers than posts leaves none hanging", async () => {
  const { batcher, go } = rig({
    readLines: async (videos) =>
      [{ ok: true, status: null }].slice(0, videos.length - 1),
  });
  const asks = [1, 2].map((n) => batcher.request(ask(n), never));
  go();
  const settled = await Promise.allSettled(asks);
  assert.deepEqual(
    settled.map((s) => s.status),
    ["fulfilled", "rejected"],
  );
});

test("a post that went off the page before its batch is not read, and the others are", async () => {
  const { batcher, calls, go } = rig();
  const gone = new AbortController();
  let listed = 0;
  const away = batcher.request(
    ask(1, async () => {
      listed += 1;
      return LIST(1);
    }),
    gone.signal,
  );
  const stays = batcher.request(ask(2), never);
  gone.abort();
  await assert.rejects(away, { name: "AbortError" });
  assert.equal(
    batcher.waiting,
    1,
    "a post that has gone does not hold a place",
  );
  go();
  assert.deepEqual(await stays, STATUS(2));
  assert.equal(listed, 0);
  assert.deepEqual(calls[0], [hex(2)]);
});

test("a batch whose posts have all gone stops before it asks the chain", async () => {
  const { batcher, calls, go } = rig();
  const a = new AbortController();
  const b = new AbortController();
  const listSignals = [];
  const asks = [
    batcher.request(
      ask(1, async (signal) => {
        listSignals.push(signal);
        await settle();
        return LIST(1);
      }),
      a.signal,
    ),
    batcher.request(
      ask(2, async (signal) => {
        listSignals.push(signal);
        await settle();
        return LIST(2);
      }),
      b.signal,
    ),
  ];
  go();
  await Promise.resolve();
  a.abort();
  b.abort();
  for (const result of await Promise.allSettled(asks))
    assert.equal(result.status, "rejected");
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(listSignals.length, 2);
  assert.equal(
    listSignals.every((signal) => signal.aborted),
    true,
    "the lists still being read are told to stop",
  );
});

test("an ask already stopped is refused at once", async () => {
  const { batcher } = rig();
  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(batcher.request(ask(1), stopped.signal), {
    name: "AbortError",
  });
  assert.equal(batcher.waiting, 0);
});

test("asks that come while a batch is read wait their turn, and are answered", async () => {
  const calls = [];
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { batcher, go } = rig({
    readLines: async (videos) => {
      calls.push(videos.length);
      if (calls.length === 1) await gate;
      return videos.map(() => ({ ok: true, status: null }));
    },
  });
  const first = batcher.request(ask(1), never);
  go();
  await settle();
  const second = batcher.request(ask(2), never);
  go();
  await settle();
  assert.deepEqual(calls, [1], "one batch at a time");
  release();
  assert.deepEqual(await Promise.all([first, second]), [null, null]);
  assert.deepEqual(calls, [1, 1]);
});

test("a batch that breaks fails its posts, and the batches after it still run", async () => {
  let calls = 0;
  const { batcher, go } = rig({
    // Not an array: the batch itself breaks while it is told the answers.
    readLines: async () => {
      calls += 1;
      return calls === 1 ? undefined : [{ ok: true, status: null }];
    },
  });
  const broken = batcher.request(ask(1), never);
  go();
  await assert.rejects(broken);
  const later = batcher.request(ask(2), never);
  go();
  assert.equal(await later, null);
});
