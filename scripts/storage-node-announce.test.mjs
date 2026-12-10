// The operator's announcement: what it publishes, when it renews, and what a failure does. Run with:
// node --experimental-strip-types --no-warnings --test scripts/storage-node-announce.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import test from "node:test";

import { verifyEvent } from "../packages/creaton-core/node_modules/nostr-tools/lib/esm/pure.js";
import {
  announcementTextsFromEvents,
  DEFAULT_ANNOUNCE_LIFETIME,
  readAnnouncements,
  RECEIVER_EVENT_KIND,
} from "../packages/creaton-core/src/storage/receive-announcement.ts";
import {
  announceLoop,
  announceOnce,
  FIRST_RETRY_MS,
  MAX_RETRY_MS,
  newAnnouncerState,
} from "./storage-node-announce.mjs";
import { loadConfig } from "./storage-node-lib.mjs";

// anvil's public development account 1: never a real key
const KEY = "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const NOSTR_KEY = "11".repeat(32);
const NETWORK = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const URL_OK = "https://ops.example.org/receive";
const START = 1_800_000_000_000;

function config(extra = []) {
  return loadConfig(
    [
      "--rpc",
      "http://127.0.0.1:8545",
      "--network",
      NETWORK,
      "--media",
      "https://community.example.org",
      "--data-dir",
      "/tmp/x",
      "--receive-listen",
      "0",
      "--receive-url",
      URL_OK,
      "--max-file-bytes",
      "5000000",
      ...extra,
    ],
    { STORAGE_NODE_KEY: KEY, STORAGE_NODE_NOSTR_KEY: NOSTR_KEY },
    fs,
  );
}

/** A context whose server answers as `answer(call)` says; `calls` are what it was sent. */
function context(answer, extra = []) {
  const calls = [];
  const lines = [];
  let nowMs = START;
  const clock = { advance: (ms) => (nowMs += ms) };
  return {
    calls,
    lines,
    clock,
    ctx: {
      config: config(extra),
      rpc: async (method) => {
        if (method === "eth_chainId") return "0x7a69";
        throw new Error("no node here");
      },
      fetch: async (url, init) => {
        const call = { url, init };
        calls.push(call);
        return answer(call);
      },
      now: () => nowMs,
      report: (entry) => lines.push(entry),
      announcer: newAnnouncerState(),
    },
  };
}

const accepted = () =>
  new Response(JSON.stringify({ event_id: "x", accepted: true, message: "" }), {
    status: 200,
  });

test("the announcement is a signed event the browser's own reader accepts", async () => {
  const { ctx, calls, lines } = context(accepted);
  const got = await announceOnce(ctx);
  assert.equal(got.published, true);
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, "https://community.example.org/events");
  assert.equal(init.method, "POST");
  const event = JSON.parse(init.body);
  assert.equal(event.kind, RECEIVER_EVENT_KIND);
  assert.ok(verifyEvent(event), "the event's Nostr signature holds");
  const nowSec = START / 1000;
  const read = readAnnouncements(
    announcementTextsFromEvents([event]),
    { network: NETWORK, chain: 31337, now: nowSec },
    {},
  );
  assert.deepEqual(read.dropped, []);
  assert.equal(read.usable.length, 1);
  const [a] = read.usable;
  assert.equal(a.operator, ctx.config.address);
  assert.equal(a.url, URL_OK);
  assert.equal(a.maxBytes, 5_000_000);
  assert.equal(a.expires - a.issued, DEFAULT_ANNOUNCE_LIFETIME);
  assert.match(
    lines[0].reason,
    /published: this node receives files at https:\/\/ops.example.org\/receive/,
  );
});

test("the post is signed for exactly its address, method and body", async () => {
  const { ctx, calls } = context(accepted);
  await announceOnce(ctx);
  const { init } = calls[0];
  assert.match(init.headers.authorization, /^Nostr /);
  const proof = JSON.parse(
    Buffer.from(init.headers.authorization.slice(6), "base64").toString("utf8"),
  );
  assert.ok(verifyEvent(proof));
  assert.equal(proof.kind, 27235);
  const tag = (name) => proof.tags.find((t) => t[0] === name)?.[1];
  assert.equal(tag("u"), "https://community.example.org/events");
  assert.equal(tag("method"), "POST");
  assert.equal(
    tag("payload"),
    createHash("sha256").update(init.body).digest("hex"),
  );
  assert.ok(tag("nonce"));
});

test("nothing is posted again until the last quarter of its life, and then a fresh one is", async () => {
  const { ctx, calls, clock } = context(accepted, [
    "--announce-lifetime",
    "4000",
  ]);
  assert.equal((await announceOnce(ctx)).published, true);
  clock.advance(2_900_000);
  assert.equal((await announceOnce(ctx)).published, false);
  assert.equal(calls.length, 1);
  clock.advance(200_000);
  assert.equal((await announceOnce(ctx)).published, true);
  assert.equal(calls.length, 2);
  assert.ok(
    JSON.parse(calls[1].init.body).created_at >
      JSON.parse(calls[0].init.body).created_at,
  );
});

test("a server that refuses, or answers that it did not accept, is a failure said once, with a growing wait", async () => {
  let reply = () => new Response("no", { status: 500 });
  const { ctx, lines, calls } = context(() => reply());
  const waits = [];
  for (let i = 0; i < 3; i += 1) waits.push((await announceOnce(ctx)).nextMs);
  assert.deepEqual(waits, [
    FIRST_RETRY_MS,
    2 * FIRST_RETRY_MS,
    4 * FIRST_RETRY_MS,
  ]);
  assert.equal(lines.length, 1, "the same reason is said once");
  assert.match(
    lines[0].reason,
    /not published: the community server answered 500/,
  );
  assert.equal(ctx.announcer.current, null, "nothing is believed published");
  reply = () =>
    new Response(JSON.stringify({ accepted: false }), { status: 200 });
  const next = await announceOnce(ctx);
  assert.equal(next.published, false);
  assert.match(lines[1].reason, /did not accept the announcement/);
  assert.equal(calls.length, 4);
});

test("the wait after failures never passes ten minutes, and a success starts over", async () => {
  let ok = false;
  const { ctx } = context(() =>
    ok ? accepted() : new Response("", { status: 503 }),
  );
  let wait = 0;
  for (let i = 0; i < 12; i += 1) wait = (await announceOnce(ctx)).nextMs;
  assert.equal(wait, MAX_RETRY_MS);
  ok = true;
  const good = await announceOnce(ctx);
  assert.equal(good.published, true);
  assert.equal(ctx.announcer.failures, 0);
  assert.equal(good.nextMs, (DEFAULT_ANNOUNCE_LIFETIME * 1000) / 8);
});

test("a server that cannot be reached is a failure, never a throw", async () => {
  const { ctx, lines } = context(() => {
    throw new Error("connect refused");
  });
  const got = await announceOnce(ctx);
  assert.equal(got.published, false);
  assert.match(lines[0].reason, /not published: connect refused/);
});

test("the loop publishes, waits as told and ends when stopped", async () => {
  const { ctx, calls } = context(accepted);
  const slept = [];
  let stop = false;
  ctx.stopping = () => stop;
  ctx.sleep = async (ms) => {
    slept.push(ms);
    if (slept.length === 2) stop = true;
  };
  await announceLoop(ctx);
  assert.equal(calls.length, 1, "the second look found a fresh one");
  assert.equal(slept.length, 2);
});

test("a community server that takes the request and never answers is given up on, and the next try is later", async () => {
  const { ctx, lines } = context(
    ({ init }) =>
      // answers only when the request is called off: what the node's own limit on the request does
      new Promise((_, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(init.signal.reason),
        );
      }),
  );
  ctx.publishTimeoutMs = 50;
  // the request's timer does not keep a program alive by itself: the node's other work does, and here this does
  const alive = setTimeout(() => {}, 10_000);
  const started = Date.now();
  const got = await announceOnce(ctx).finally(() => clearTimeout(alive));
  assert.equal(got.published, false);
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
  assert.equal(got.nextMs, FIRST_RETRY_MS);
  assert.match(lines[0].reason, /^not published: /);
});
