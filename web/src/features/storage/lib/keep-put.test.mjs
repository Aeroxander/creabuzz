// One push of a file to one server: where it goes, what the page sends with it (no login, no redirect), and how the
// answer is read.
import assert from "node:assert/strict";
import test from "node:test";

import { putFile } from "./keep-put.ts";
import { madeUp } from "./keep-send-testing.mjs";

const TARGET = {
  operator: `0x${"11".repeat(20)}`,
  url: "https://op1.example.org",
};
const { bytes, part } = madeUp(3000, 1);
const blob = new Blob([bytes]);
const signal = new AbortController().signal;
const answering = (status, headers = {}) => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status, headers });
  };
  return { calls, fetch };
};
const push = (fetch, over = {}) =>
  putFile({ fetch, target: TARGET, dealId: 7n, part, blob, signal, ...over });

test("the file goes by PUT to the server's address for this deal and file, with nothing that identifies the person", async () => {
  const world = answering(200);
  assert.deepEqual(await push(world.fetch), { kind: "stored" });
  const [{ url, init }] = world.calls;
  assert.equal(url, `https://op1.example.org/deals/7/${part.hash}`);
  assert.equal(init.method, "PUT");
  assert.equal(init.body, blob);
  assert.equal(init.credentials, "omit");
  assert.equal(init.referrerPolicy, "no-referrer");
  assert.equal(init.redirect, "error");
  assert.equal(init.signal, signal);
  assert.equal(init.headers.authorization, undefined);
});

test("a server's answers are read as core reads them: kept, worth another try, or final", async () => {
  assert.equal((await push(answering(200).fetch)).kind, "stored");
  const busy = await push(answering(503, { "retry-after": "7" }).fetch);
  assert.equal(busy.kind, "retry");
  assert.equal(busy.afterMs, 7000);
  for (const status of [400, 404, 409, 413])
    assert.equal((await push(answering(status).fetch)).kind, "refused");
});

test("a body that is not the file is never sent", async () => {
  const world = answering(200);
  const out = await push(world.fetch, { blob: new Blob([bytes.slice(1)]) });
  assert.equal(out.kind, "refused");
  assert.deepEqual(world.calls, []);
});

test("a failure of the network is thrown, for the push to try again", async () => {
  await assert.rejects(
    push(async () => {
      throw new TypeError("Failed to fetch");
    }),
    /Failed to fetch/,
  );
});
