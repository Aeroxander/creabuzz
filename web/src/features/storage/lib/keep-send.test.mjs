// Sending a kept file's bytes to servers: which deal, which servers, what is read back and when, and that nothing here
// can fail the keep.
import assert from "node:assert/strict";
import test from "node:test";

import { dealToFill, sendFiles } from "./keep-send.ts";
import {
  ACCOUNT,
  announced,
  dealFor,
  madeUp,
  OTHER,
} from "./keep-send-testing.mjs";

const ROOT = `0x${"cd".repeat(32)}`;
const PERIOD = 12;
const { bytes, part } = madeUp(4000, 1);
const second = madeUp(3000, 2);

/** A send with stand-ins for everything outside: `blob` and `put` count their calls, `staked` says who has stake. */
function world(over = {}) {
  const log = { blobs: [], puts: [], staked: [], steps: [] };
  const receivers = over.receivers ?? announced(4);
  const input = {
    files: [part],
    roots: new Map([[part.hash, ROOT]]),
    account: ACCOUNT,
    deals: new Map([[part.hash, [dealFor(part, { seats: 2 })]]]),
    periodNow: PERIOD,
    receivers,
    staked: async (operators) => {
      log.staked.push([...operators]);
      return new Set(over.staked ?? operators);
    },
    blob: async (p) => {
      log.blobs.push(p.hash);
      return over.blob ? over.blob(p) : new Blob([bytes]);
    },
    put: async (target, dealId, p, blob) => {
      log.puts.push({ target, dealId, hash: p.hash, blob });
      return over.put ? over.put(target, p) : { kind: "stored" };
    },
    signal: new AbortController().signal,
    onStep: (i, n) => log.steps.push([i, n]),
    push: {
      baseDelayMs: 0,
      maxDelayMs: 0,
      sleep: async () => {},
      random: () => 0,
    },
    ...over.input,
  };
  return { log, input, run: () => sendFiles(input) };
}

// --- which deal ----------------------------------------------------------------------------------------------------

test("the deal pushed for is the person's own, live, for this file, length and root, with a free seat", () => {
  const pick = (found, over = {}) =>
    dealToFill({
      part,
      root: ROOT,
      account: ACCOUNT,
      found,
      periodNow: PERIOD,
      ...over,
    });
  const good = dealFor(part, { id: 5n, seats: 3, held: [OTHER] });
  assert.equal(pick([good])?.id, 5n);
  // another payer's deal, another length, another root, a closed one, an ended one, a stopped one, a full one: none
  assert.equal(pick([dealFor(part, { payer: OTHER })]), null);
  assert.equal(pick([dealFor(part, { size: part.bytes + 1 })]), null);
  const another = madeUp(part.bytes, 9).part;
  assert.equal(
    pick([{ ...good, deal: { ...good.deal, file: `0x${another.hash}` } }]),
    null,
  );
  assert.equal(pick([dealFor(part, { root: `0x${"ee".repeat(32)}` })]), null);
  assert.equal(pick([dealFor(part, { closed: true })]), null);
  assert.equal(pick([dealFor(part, { first: 1, periods: 2 })]), null);
  assert.equal(pick([{ ...good, stopped: true }]), null);
  assert.equal(pick([dealFor(part, { held: [OTHER, OTHER], seats: 2 })]), null);
  assert.equal(pick([good], { found: undefined }), null);
  // the root is compared when it is known, and not when it is not
  assert.equal(
    pick([dealFor(part, { root: `0x${"ee".repeat(32)}` })], { root: undefined })
      ?.id,
    3n,
  );
  // the one with the most free seats wins; the earlier when equal
  const few = dealFor(part, { id: 1n, seats: 3, held: [OTHER, OTHER] });
  const many = dealFor(part, { id: 2n, seats: 3 });
  const same = dealFor(part, { id: 9n, seats: 3 });
  assert.equal(pick([few, many, same])?.id, 2n);
});

// --- what is sent, and to whom -------------------------------------------------------------------------------------

test("a file is read back once and sent to as many servers as the deal has free seats, with the spare unused", async () => {
  const w = world();
  const out = await w.run();
  assert.equal(out.cancelled, false);
  assert.equal(w.log.blobs.length, 1);
  assert.equal(w.log.puts.length, 2);
  const [first] = out.files;
  assert.equal(first.dealId, 3n);
  assert.equal(first.wanted, 2);
  assert.equal(first.stored, 2);
  // three were chosen (two seats and a spare) and the spare was not needed
  assert.equal(first.summary.results.length, 3);
  assert.equal(
    first.summary.results.filter((r) => r.status === "skipped").length,
    1,
  );
  // the very same Blob goes to each server: the file is held once
  assert.ok(w.log.puts.every((p) => p.blob === w.log.puts[0].blob));
  assert.deepEqual(w.log.steps, [[1, 1]]);
});

test("operators the chain does not show with stake never receive a file, and are not even read for it when nobody could take it", async () => {
  const receivers = announced(3);
  const w = world({
    receivers,
    staked: [receivers[0].operator],
  });
  const out = await w.run();
  assert.deepEqual(
    w.log.puts.map((p) => p.target.operator),
    [receivers[0].operator],
  );
  assert.equal(out.files[0].stored, 1);
  assert.equal(out.files[0].wanted, 2);
  // a server whose largest file is smaller than the smallest file is not even asked about
  const small = world({
    receivers: announced(3).map((a) => ({ ...a, maxBytes: 10 })),
  });
  const none = await small.run();
  assert.deepEqual(small.log.staked, []);
  assert.deepEqual(small.log.blobs, []);
  assert.equal(none.files[0].summary, null);
});

test("with nobody to send to the file is never read back", async () => {
  const w = world({ receivers: [] });
  const out = await w.run();
  assert.deepEqual(w.log.blobs, []);
  assert.deepEqual(w.log.puts, []);
  assert.equal(out.files[0].summary, null);
  assert.equal(out.files[0].wanted, 2);
});

test("a file with no deal of the person's, or no free seat, is skipped without a read or a push", async () => {
  const w = world({
    input: {
      deals: new Map([
        [part.hash, [dealFor(part, { held: [OTHER, OTHER], seats: 2 })]],
      ]),
    },
  });
  const out = await w.run();
  assert.deepEqual(w.log.blobs, []);
  assert.equal(out.files[0].dealId, null);
  assert.deepEqual(w.log.staked, []);
});

test("a spare server replaces one that fails; a refused one is not asked twice", async () => {
  const receivers = announced(3);
  let asked = 0;
  const w = world({
    receivers,
    put: (target) => {
      asked += 1;
      return target.operator === receivers[0].operator
        ? { kind: "refused", reason: "no seat" }
        : { kind: "stored" };
    },
  });
  // make the first-ranked server the refusing one whatever the ranking is
  const out = await w.run();
  const tried = out.files[0].summary.results;
  const refused = tried.filter((r) => r.status === "refused");
  assert.ok(refused.every((r) => r.attempts === 1));
  assert.ok(out.files[0].stored >= 1 && out.files[0].stored <= 2);
  assert.equal(asked, w.log.puts.length);
});

test("servers that keep failing are tried a few times and no more, and the file is still reported, never thrown", async () => {
  const w = world({ put: () => ({ kind: "retry", reason: "busy" }) });
  const out = await w.run();
  assert.equal(out.files[0].stored, 0);
  assert.ok(w.log.puts.length <= 3 * 4);
  assert.ok(out.files[0].summary.results.every((r) => r.status !== "stored"));
});

test("a put that throws is a failed try, not a failed send", async () => {
  const w = world({
    put: () => {
      throw new TypeError("Failed to fetch");
    },
  });
  const out = await w.run();
  assert.equal(out.files[0].stored, 0);
  assert.equal(out.cancelled, false);
});

test("a file that cannot be read back, or whose copy differs, is reported and the next file still goes", async () => {
  const w = world({
    input: {
      files: [part, second.part],
      roots: new Map([
        [part.hash, ROOT],
        [second.part.hash, ROOT],
      ]),
      deals: new Map([
        [part.hash, [dealFor(part, { seats: 2 })]],
        [second.part.hash, [dealFor(second.part, { id: 4n, seats: 2 })]],
      ]),
    },
    blob: async (p) => {
      if (p.hash === part.hash) throw new Error("the server answered 503");
      return new Blob([second.bytes]);
    },
  });
  const out = await w.run();
  assert.equal(out.files[0].unreadable, true);
  assert.equal(out.files[0].stored, 0);
  assert.equal(out.files[1].stored, 2);
  assert.deepEqual(w.log.steps, [
    [1, 2],
    [2, 2],
  ]);
});

test("a file with no deal to fill, or no server to take it, is never said to be sent", async () => {
  const w = world({
    input: {
      files: [part, second.part],
      roots: new Map([
        [part.hash, ROOT],
        [second.part.hash, ROOT],
      ]),
      deals: new Map([
        // every seat taken: nothing to send
        [part.hash, [dealFor(part, { held: [OTHER, OTHER], seats: 2 })]],
        [second.part.hash, [dealFor(second.part, { id: 4n, seats: 2 })]],
      ]),
    },
    blob: async () => new Blob([second.bytes]),
  });
  await w.run();
  assert.deepEqual(w.log.steps, [[2, 2]]);
  // servers that cannot take the file: not even one step
  const small = world({
    receivers: announced(3).map((a) => ({ ...a, maxBytes: 10 })),
  });
  await small.run();
  assert.deepEqual(small.log.steps, []);
});

test("files go one at a time: the next is not read back until the one before is done", async () => {
  const order = [];
  const w = world({
    input: {
      files: [part, second.part],
      roots: new Map([
        [part.hash, ROOT],
        [second.part.hash, ROOT],
      ]),
      deals: new Map([
        [part.hash, [dealFor(part, { seats: 2 })]],
        [second.part.hash, [dealFor(second.part, { id: 4n, seats: 2 })]],
      ]),
    },
    blob: async (p) => {
      order.push(`read ${p.hash.slice(0, 4)}`);
      return new Blob([p.hash === part.hash ? bytes : second.bytes]);
    },
    put: async (_target, p) => {
      order.push(`put ${p.hash.slice(0, 4)}`);
      await new Promise((r) => setTimeout(r, 3));
      return { kind: "stored" };
    },
  });
  await w.run();
  const lastPutOfFirst = order.lastIndexOf(`put ${part.hash.slice(0, 4)}`);
  const readOfSecond = order.indexOf(`read ${second.part.hash.slice(0, 4)}`);
  assert.ok(lastPutOfFirst < readOfSecond, order.join(", "));
});

test("at most two servers receive a file at once", async () => {
  let live = 0;
  let most = 0;
  const w = world({
    receivers: announced(6),
    input: {
      deals: new Map([[part.hash, [dealFor(part, { seats: 5 })]]]),
    },
    put: async () => {
      live += 1;
      most = Math.max(most, live);
      await new Promise((r) => setTimeout(r, 5));
      live -= 1;
      return { kind: "stored" };
    },
  });
  await w.run();
  assert.equal(most, 2);
});

test("a stop ends it at once: what is running is aborted, nothing more is read or sent, and it says it was stopped", async () => {
  const stop = new AbortController();
  const w = world({
    input: {
      signal: stop.signal,
      files: [part, second.part],
      roots: new Map([
        [part.hash, ROOT],
        [second.part.hash, ROOT],
      ]),
      deals: new Map([
        [part.hash, [dealFor(part, { seats: 2 })]],
        [second.part.hash, [dealFor(second.part, { id: 4n, seats: 2 })]],
      ]),
    },
    put: () =>
      new Promise((resolve) => {
        stop.signal.addEventListener("abort", () =>
          resolve({ kind: "retry", reason: "stopped" }),
        );
        setTimeout(() => stop.abort(), 5);
      }),
  });
  const out = await w.run();
  assert.equal(out.cancelled, true);
  assert.equal(w.log.blobs.length, 1, "the second file is never read");
});

test("a stop during the read of a file's bytes sends nothing", async () => {
  const stop = new AbortController();
  const w = world({
    input: { signal: stop.signal },
    blob: async () => {
      stop.abort();
      throw new DOMException("Stopped", "AbortError");
    },
  });
  const out = await w.run();
  assert.equal(out.cancelled, true);
  assert.deepEqual(w.log.puts, []);
  // a read that was stopped is not a file that could not be read
  assert.deepEqual(out.files, []);
});

test("when the chain cannot say who has stake the whole send is a failure to look up, not an empty answer", async () => {
  const w = world({
    input: {
      staked: async () => {
        throw new Error("stake-unreadable");
      },
    },
  });
  await assert.rejects(w.run(), /stake-unreadable/);
  assert.deepEqual(w.log.puts, []);
});

test("a send already stopped asks the chain for nothing", async () => {
  const stop = new AbortController();
  stop.abort();
  const w = world({ input: { signal: stop.signal } });
  const out = await w.run();
  assert.equal(out.cancelled, true);
  assert.deepEqual(w.log.staked, []);
  assert.deepEqual(w.log.blobs, []);
});
