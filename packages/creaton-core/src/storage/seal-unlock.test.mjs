import assert from "node:assert/strict";
import { test } from "node:test";

import { refusalMessage } from "./key-desk.ts";
import { sealPeriodKey } from "./seal-ibe.ts";
import { toBase64, toHex } from "./seal-math.ts";
import { keySigner } from "./seal-request.ts";
import { planIdFromName, SealDesk, unlockPeriodKey } from "./seal-unlock.ts";
import { fakeServers, vectors } from "./seal-testing.mjs";
import { wrapVideoKey } from "./video-access.ts";
import { Locker } from "./seal-lock.ts";
import { openVideoKey } from "./video-unseal.ts";

const bytes = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));
const plan = bytes(vectors.plan);
const PLAN = vectors.plan; // the plan name is the 64 hex characters of the plan id
const alice = keySigner(bytes("11".repeat(32)));
const bob = keySigner(bytes("22".repeat(32)));
const serverKeys = vectors.servers.map((s) => ({
  id: bytes(s.id),
  publicKey: bytes(s.public_key),
}));
const network = (servers) => ({
  chainId: vectors.chain_id,
  access: vectors.access,
  servers,
});

/** The chain's answer: Alice backs periods 3 and 4 of the plan, Bob nothing. */
const backs = (buyer, contentId) =>
  buyer === alice.address &&
  ["00000003", "00000004"].includes(contentId.slice(64));

const periodKeys = new Map();
async function published(
  period,
  periodKey = crypto.getRandomValues(new Uint8Array(32)),
) {
  const sealed = await sealPeriodKey({
    chainId: vectors.chain_id,
    access: vectors.access,
    plan,
    period,
    servers: serverKeys,
    threshold: 2,
    periodKey,
  });
  periodKeys.set(period, periodKey);
  return { header: sealed.headerBase64, box: toBase64(sealed.box) };
}
const store = new Map([
  [3, await published(3)],
  [4, await published(4)],
  [5, await published(5)],
]);

function desk(fake, signer = alice, extra = {}) {
  return new SealDesk({
    network: network(fake.servers),
    signer,
    fetch: fake.fetch,
    now: () => 1_765_000_000,
    serverTimeoutMs: 200,
    sealedKeyFor: async (_plan, period) => store.get(period) ?? null,
    ...extra,
  });
}

const refusal = async (d, period = 3) => {
  const answer = await d.keyFor({ plan: PLAN, period });
  assert.equal(answer.ok, false, "expected a refusal");
  return answer.reason;
};

test("a backer gets the period key from two servers and the player opens the video's key with it", async () => {
  const fake = fakeServers({ allowed: backs });
  const answer = await desk(fake).keyFor({ plan: PLAN, period: 3 });
  assert.equal(answer.ok, true);
  assert.equal(toHex(answer.key), toHex(periodKeys.get(3)));
  // Only the two servers needed were asked, each once, and the request is the one the servers check.
  assert.deepEqual(fake.log.map((l) => l.server).sort(), [0, 1]);
  const sent = fake.log[0].request;
  assert.equal(sent.buyer, alice.address);
  assert.equal(sent.content_id, `${PLAN}00000003`);
  assert.equal(sent.chain_id, vectors.chain_id);
  assert.equal(sent.paywall, vectors.access);
  assert.equal(sent.issued_at, 1_765_000_000);
  assert.equal(sent.header, store.get(3).header);
  assert.match(sent.reply_key, /^[0-9a-f]{64}$/);
  assert.notEqual(
    fake.log[0].request.reply_key,
    fake.log[1].request.reply_key,
    "one reply key for each request",
  );
});

test("a phone without AbortSignal.any or AbortSignal.timeout still unlocks, with a caller's signal too", async () => {
  const { any, timeout } = AbortSignal;
  delete AbortSignal.any;
  delete AbortSignal.timeout;
  try {
    const fake = fakeServers({ allowed: backs });
    const controller = new AbortController();
    const answer = await desk(fake).keyFor({
      plan: PLAN,
      period: 3,
      signal: controller.signal,
    });
    assert.equal(answer.ok, true);
    assert.equal(toHex(answer.key), toHex(periodKeys.get(3)));
    // The hand-made timeout still gives up on a server that never answers.
    const slow = fakeServers({
      allowed: backs,
      behave: { 0: "slow", 1: "slow", 2: "slow" },
    });
    assert.equal(await refusal(desk(slow)), "not-answering");
  } finally {
    AbortSignal.any = any;
    AbortSignal.timeout = timeout;
  }
});

test("the existing player door takes it: openVideoKey gives the video's key", async () => {
  const fake = fakeServers({ allowed: backs });
  const videoKey = crypto.getRandomValues(new Uint8Array(32));
  const videoId = "0123456789abcdef0123456789abcdef";
  const wrappedKey = await wrapVideoKey(
    new Locker(periodKeys.get(3)),
    videoKey,
    { plan: PLAN, period: 3, videoId },
  );
  const access = {
    scope: "period",
    plan: PLAN,
    period: 3,
    videoId,
    wrappedKey,
    clearSegments: 1,
    slots: {},
  };
  const opened = await openVideoKey(desk(fake), access);
  assert.equal(opened.ok, true);
  assert.equal(toHex(opened.videoKey), toHex(videoKey));
  // The same video claimed for a period the desk gives another key for: caught by the video's own tag.
  const other = await openVideoKey(desk(fake), { ...access, period: 4 });
  assert.equal(other.ok, false);
  assert.equal(other.reason, "bad-answer");
});

test("a person who backs nothing is refused by every server and sees the plain sentence", async () => {
  const fake = fakeServers({ allowed: backs });
  assert.equal(await refusal(desk(fake, bob)), "not-paid-up");
  assert.deepEqual(
    fake.log.map((l) => l.server).sort(),
    [0, 1, 2],
    "after two refusals the third is asked, then all have said no",
  );
  assert.match(refusalMessage("not-paid-up"), /paid/);
});

test("a person whose backing the servers cannot see yet is told to wait, not that they have not paid", async () => {
  let state = "confirming";
  const fake = fakeServers({ allowed: () => state });
  const d = desk(fake);
  assert.equal(await refusal(d), "confirming");
  const words = refusalMessage("confirming");
  assert.match(words, /not confirmed yet/);
  assert.doesNotMatch(words, /paid/);
  // The wait is a minute where the servers confirm by time and a few minutes where they read the safe block.
  assert.equal(
    words,
    "This is not confirmed yet. Try again in a minute; if it still has not opened, wait a few more minutes.",
  );
  // One server that sees nothing while another says "confirming": still wait, the person may well be a new backer.
  const mixed = fakeServers({
    allowed: () => state,
    behave: {},
  });
  const inner = mixed.fetch;
  mixed.fetch = async (url, init) =>
    String(url).startsWith(mixed.servers[0].url)
      ? Response.json(
          { error: "x", state: "no_access", content_ids: [] },
          { status: 403 },
        )
      : inner(url, init);
  assert.equal(await refusal(desk(mixed)), "confirming");
  // Once the servers see it, the key comes.
  state = true;
  assert.equal((await d.keyFor({ plan: PLAN, period: 3 })).ok, true);
  // A body that is not JSON, or has no state, is the plain refusal.
  const plain = fakeServers({ allowed: () => false });
  plain.fetch = async () => new Response("no", { status: 403 });
  assert.equal(await refusal(desk(plain)), "not-paid-up");
});

test("a period the person did not pay for stays closed, and an unpublished one is not ready", async () => {
  const fake = fakeServers({ allowed: backs });
  assert.equal(await refusal(desk(fake), 5), "not-paid-up");
  assert.equal(await refusal(desk(fake), 6), "not-ready");
});

test("one server down: the third answers instead. Two down: too few keepers. All down: not answering", async () => {
  const one = fakeServers({ allowed: backs, behave: { 0: "down" } });
  assert.equal((await desk(one).keyFor({ plan: PLAN, period: 3 })).ok, true);
  assert.deepEqual(
    one.log.map((l) => l.server),
    [0, 1, 2],
  );
  const two = fakeServers({ allowed: backs, behave: { 0: "down", 2: "busy" } });
  assert.equal(
    await refusal(desk(two)),
    "too-few-keepers",
    "one gave a share, two did not: more are needed",
  );
  const both = fakeServers({
    allowed: backs,
    behave: { 1: "down", 2: "busy" },
  });
  assert.equal(await refusal(desk(both)), "too-few-keepers");
  const none = fakeServers({
    allowed: backs,
    behave: { 0: "down", 1: "down", 2: "down" },
  });
  assert.equal(await refusal(desk(none)), "not-answering");
});

test("a server that never answers is given up on after its time, and the others carry on", async () => {
  const fake = fakeServers({ allowed: backs, behave: { 1: "slow" } });
  const answer = await desk(fake).keyFor({ plan: PLAN, period: 3 });
  assert.equal(answer.ok, true);
  assert.deepEqual(
    fake.log.map((l) => l.server),
    [0, 1, 2],
  );
});

test("a server that lies is caught: another server's id, another index, a share of noise, not JSON", async () => {
  for (const lie of ["wrong-id", "wrong-index", "bad-share", "garbage"]) {
    const fake = fakeServers({ allowed: backs, behave: { 0: lie } });
    const answer = await desk(fake).keyFor({ plan: PLAN, period: 3 });
    // The other two servers still give the key: a lying one costs a request, not the key.
    assert.equal(answer.ok, true, lie);
    assert.deepEqual(
      fake.log.map((l) => l.server),
      [0, 1, 2],
      lie,
    );
    assert.equal(toHex(answer.key), toHex(periodKeys.get(3)));
  }
  const two = fakeServers({
    allowed: backs,
    behave: { 0: "bad-share", 1: "bad-share" },
  });
  assert.equal(await refusal(desk(two)), "bad-answer");
  assert.deepEqual(
    two.log.map((l) => l.server),
    [0, 1, 2],
    "every server was asked before giving up",
  );
});

test("a share that is wrong opens nothing: the box's tag refuses it, and a third server's share finds the right pair", async () => {
  // Server 0 gives a share of noise that looks like a share; servers 0 and 1 are asked first and do not open the box.
  const options = (fake) => ({
    network: network(fake.servers),
    signer: alice,
    fetch: fake.fetch,
    now: () => 1_765_000_000,
  });
  const one = fakeServers({ allowed: backs, behave: { 0: "bad-share" } });
  const found = await unlockPeriodKey(store.get(3), options(one));
  assert.equal(found.ok, true);
  assert.equal(toHex(found.key), toHex(periodKeys.get(3)));
  // With only the two it needs to ask, noise from one of them leaves the box shut, and the reason says so.
  const few = fakeServers({
    allowed: backs,
    behave: { 0: "bad-share", 2: "down" },
  });
  const shut = await unlockPeriodKey(store.get(3), options(few));
  assert.equal(shut.ok, false);
  assert.equal(shut.reason, "bad-answer");
  assert.match(shut.detail.join(" "), /do not open the box/);
});

test("a header for another period, another contract or another chain is refused before any server is asked", async () => {
  const fake = fakeServers({ allowed: backs });
  const swapped = desk(fake, alice, { sealedKeyFor: async () => store.get(4) });
  assert.equal(await refusal(swapped, 3), "bad-answer");
  const otherContract = desk(fake, alice, {
    network: { ...network(fake.servers), access: `0x${"77".repeat(20)}` },
  });
  assert.equal(await refusal(otherContract, 3), "bad-answer");
  const otherChain = desk(fake, alice, {
    network: { ...network(fake.servers), chainId: 1 },
  });
  assert.equal(await refusal(otherChain, 3), "bad-answer");
  const broken = desk(fake, alice, {
    sealedKeyFor: async () => ({ header: "AAAA", box: "AAAA" }),
  });
  assert.equal(await refusal(broken, 3), "bad-answer");
  assert.equal(fake.log.length, 0, "no server was asked");
});

test("a plan name that is not a plan id is not held; a failed lookup is a refusal, not a crash", async () => {
  const fake = fakeServers({ allowed: backs });
  const d = desk(fake);
  assert.deepEqual(await d.keyFor({ plan: "my-plan", period: 3 }), {
    ok: false,
    reason: "not-held",
  });
  assert.deepEqual(await d.keyFor({ plan: PLAN, period: -1 }), {
    ok: false,
    reason: "not-held",
  });
  assert.equal(planIdFromName(PLAN).length, 32);
  assert.equal(
    planIdFromName("AB".repeat(32)),
    null,
    "upper case is not a plan name",
  );
  assert.equal(planIdFromName("ab".repeat(31)), null);
  const failing = desk(fake, alice, {
    sealedKeyFor: async () => {
      throw new Error("offline");
    },
  });
  await assert.rejects(failing.keyFor({ plan: PLAN, period: 3 }), /offline/);
});

test("the key is remembered for the life of the desk: the servers are asked once for a period", async () => {
  const fake = fakeServers({ allowed: backs });
  const d = desk(fake);
  const first = await d.keyFor({ plan: PLAN, period: 3 });
  const asked = fake.log.length;
  const second = await d.keyFor({ plan: PLAN, period: 3 });
  assert.equal(fake.log.length, asked);
  assert.equal(toHex(second.key), toHex(first.key));
  second.key.fill(0);
  assert.equal(
    toHex((await d.keyFor({ plan: PLAN, period: 3 })).key),
    toHex(periodKeys.get(3)),
    "a caller cannot change what the desk holds",
  );
  // A refusal is never remembered: when the person pays, the next ask goes to the servers.
  let paid = false;
  const later = fakeServers({
    allowed: (b, c) => paid && backs(alice.address, c) && b === alice.address,
  });
  const l = desk(later);
  assert.equal(await refusal(l), "not-paid-up");
  paid = true;
  assert.equal((await l.keyFor({ plan: PLAN, period: 3 })).ok, true);
});

test("a person who stops asking gets 'stopped', before and during", async () => {
  const fake = fakeServers({
    allowed: backs,
    behave: { 0: "slow", 1: "slow", 2: "slow" },
  });
  const gone = new AbortController();
  gone.abort();
  assert.equal(
    (await desk(fake).keyFor({ plan: PLAN, period: 3, signal: gone.signal }))
      .reason,
    "stopped",
  );
  const mid = new AbortController();
  const asking = desk(fake, alice, { serverTimeoutMs: 5000 }).keyFor({
    plan: PLAN,
    period: 3,
    signal: mid.signal,
  });
  setTimeout(() => mid.abort(), 20);
  assert.equal((await asking).reason, "stopped");
});

test("a clock far off is refused by the server and shows as not answering, with the reason kept for the log", async () => {
  const fake = fakeServers({ allowed: backs });
  // The fake checks the signature, not the time; stand in for the real server's time check with a 401 on every server.
  const strict = async () =>
    Response.json(
      { error: "unauthorized: issued_at outside allowed window" },
      { status: 401 },
    );
  const result = await unlockPeriodKey(store.get(3), {
    network: network(fake.servers),
    signer: alice,
    fetch: strict,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "not-answering");
  assert.match(result.detail.join(" "), /401/);
});
