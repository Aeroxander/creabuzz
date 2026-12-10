// The whole send with stand-ins for the community's server, the chain and the receiving servers: what is asked for, in
// which order, and that every sent byte is the file.
import assert from "node:assert/strict";
import test from "node:test";

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { deliverKept } from "./keep-deliver.ts";
import {
  ACCOUNT,
  announcementText,
  CHAIN,
  dealFor,
  eventOf,
  madeUp,
  NETWORK,
  NOW,
} from "./keep-send-testing.mjs";

const ROOT = `0x${"cd".repeat(32)}`;
const { bytes, part } = madeUp(6000, 3);

function world(over = {}) {
  const log = { queries: 0, deals: 0, streams: 0, requests: [] };
  const events =
    over.events ?? [1, 2, 3].map((n) => eventOf(announcementText(n)));
  const input = {
    files: [part],
    roots: new Map([[part.hash, ROOT]]),
    account: ACCOUNT,
    host: "https://community.example.org",
    network: NETWORK,
    chain: CHAIN,
    rules: {},
    query: async () => {
      log.queries += 1;
      if (over.queryFails) throw new Error("did not answer");
      return events;
    },
    readDeals: async () => {
      log.deals += 1;
      return {
        deals: new Map([[part.hash, [dealFor(part, { seats: 2 })]]]),
        periodNow: 12,
        stake: `0x${"57".repeat(20)}`,
      };
    },
    staked: async (operators) => new Set(over.staked ?? operators),
    stream: async ({ onChunk }) => {
      log.streams += 1;
      for (let at = 0; at < bytes.length; at += 1500)
        onChunk(bytes.slice(at, at + 1500));
    },
    fetch: async (url, init) => {
      const body = new Uint8Array(await init.body.arrayBuffer());
      log.requests.push({ url, init, body });
      return new Response(null, { status: over.status ?? 200 });
    },
    now: () => NOW,
    signal: new AbortController().signal,
    push: {
      baseDelayMs: 0,
      maxDelayMs: 0,
      sleep: async () => {},
      random: () => 0,
    },
    ...over.input,
  };
  return { log, input, run: () => deliverKept(input) };
}

test("announced, staked servers receive exactly the file, once each, at their own addresses", async () => {
  const w = world();
  const out = await w.run();
  assert.equal(out.files[0].stored, 2);
  assert.equal(w.log.streams, 1);
  assert.equal(w.log.requests.length, 2);
  for (const { url, init, body } of w.log.requests) {
    assert.match(
      url,
      new RegExp(`^https://op[123]\\.example\\.org/deals/3/${part.hash}$`),
    );
    assert.equal(init.method, "PUT");
    assert.equal(bytesToHex(sha256(body)), part.hash);
    assert.equal(body.length, part.bytes);
  }
  assert.equal(new Set(w.log.requests.map((r) => r.url)).size, 2);
});

test("no announcement, no chain read and no file read", async () => {
  const w = world({ events: [] });
  const out = await w.run();
  assert.equal(w.log.deals, 0);
  assert.equal(w.log.streams, 0);
  assert.equal(out.files[0].summary, null);
});

test("a server list that cannot be read rejects, for the page to say so", async () => {
  await assert.rejects(world({ queryFails: true }).run(), /did not answer/);
});

test("a file whose copy on the community server is not the file is never sent", async () => {
  const wrong = bytes.slice();
  wrong[5] ^= 1;
  const w = world({
    input: {
      stream: async ({ onChunk }) => onChunk(wrong),
    },
  });
  const out = await w.run();
  assert.equal(w.log.requests.length, 0);
  assert.equal(out.files[0].unreadable, true);
});

test("a server that answers 'no seat' is not tried again and the keep's own result is untouched", async () => {
  const w = world({ status: 409 });
  const out = await w.run();
  assert.equal(out.files[0].stored, 0);
  // each of the three chosen servers is asked once
  assert.equal(w.log.requests.length, 3);
});

test("a stop before the lists are read sends nothing", async () => {
  const stop = new AbortController();
  stop.abort();
  const w = world({ input: { signal: stop.signal } });
  const out = await w.run();
  assert.equal(out.cancelled, true);
  assert.equal(w.log.requests.length, 0);
});

test("a stop while the servers are being looked up leaves the chain unread and sends nothing", async () => {
  const stop = new AbortController();
  const w = world({
    input: {
      signal: stop.signal,
      query: async () => {
        stop.abort();
        return [1, 2].map((n) => eventOf(announcementText(n)));
      },
    },
  });
  const out = await w.run();
  assert.equal(out.cancelled, true);
  assert.equal(w.log.deals, 0);
  assert.equal(w.log.requests.length, 0);
});

test("a stop while the deals are being read asks the chain for no stake and sends nothing", async () => {
  const stop = new AbortController();
  let staked = 0;
  const w = world({
    input: {
      signal: stop.signal,
      readDeals: async () => {
        stop.abort();
        return {
          deals: new Map([[part.hash, [dealFor(part, { seats: 2 })]]]),
          periodNow: 12,
          stake: `0x${"57".repeat(20)}`,
        };
      },
      staked: async () => {
        staked += 1;
        return new Set();
      },
    },
  });
  const out = await w.run();
  assert.equal(out.cancelled, true);
  assert.equal(staked, 0);
  assert.equal(w.log.requests.length, 0);
});
