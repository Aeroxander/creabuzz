// What the creator's page sends, in what order, and what it does when sending fails.
// Run with: node --experimental-strip-types --test src/features/video/lib/live-send.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

import {
  checkNext,
  newestOf,
  parseHead,
} from "@creaton/core/storage/live-head.ts";
import { LiveSealer } from "@creaton/core/storage/live-access.ts";
import {
  MadeUpKeys,
  PLAN,
} from "@creaton/core/storage/live-sealed-testing.mjs";
import { hashOf } from "@creaton/core/storage/video-list.ts";
import { LiveSender, MAX_BACKLOG, wasRefused } from "./live-send.ts";

const SESSION = "live-0123456789ab";
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};

const piece = (n, ms = 1000) => ({
  number: n,
  at: (n - 1) * 1000,
  ms,
  data: Uint8Array.from({ length: 800 + n }, (_, i) => (i * 7 + n) & 0xff),
  closedAtMs: Date.now(),
});

/** A sender over a fake network that records every request and answers as `answer` says. */
function sending(answer = () => 200, options = {}) {
  const secret = generateSecretKey();
  const requests = [];
  const failures = [];
  let held = null;
  const sender = new LiveSender({
    helpers: options.helpers ?? ["http://h1", "http://h2"],
    session: SESSION,
    secret,
    track: {
      kind: "picture",
      codec: "vp09.00.31.08",
      width: 1280,
      height: 720,
      bitsPerSecond: 2_500_000,
    },
    pieceMs: 1000,
    ...(options.epochs ? { epochs: options.epochs } : {}),
    onFail: (reason) => failures.push(reason),
    onChange: () => {},
    pause: options.pause ?? (async () => {}),
    fetch: async (url, init) => {
      requests.push({ url: String(url), method: init.method, body: init.body });
      if (held) await held;
      const status = answer(String(url), init, requests.length);
      return new Response("", { status });
    },
  });
  return {
    sender,
    requests,
    failures,
    key: getPublicKey(secret),
    hold: (promise) => (held = promise),
  };
}

const heads = (requests, key) =>
  requests
    .filter((r) => r.url.endsWith("/head"))
    .map((r) => parseHead(r.body, key, SESSION));

test("the opening part and each piece go to every helper, named by their hash; a head follows each piece", async () => {
  const { sender, requests, key } = sending();
  const init = new Uint8Array(300).fill(5);
  await sender.begin(init);
  assert.deepEqual(
    requests.map((r) => `${r.method} ${r.url}`),
    [
      `PUT http://h1/live/${SESSION}/piece/${hashOf(init)}`,
      `PUT http://h2/live/${SESSION}/piece/${hashOf(init)}`,
    ],
  );
  sender.push(piece(1));
  sender.push(piece(2));
  await sender.finish();
  const sent = requests.slice(2);
  assert.deepEqual(
    sent.map((r) =>
      `${r.method} ${new URL(r.url).host} ${r.url.split("/").slice(-2).join("/")}`.replace(
        /\/[0-9a-f]{64}$/,
        "/<hash>",
      ),
    ),
    [
      "PUT h1 piece/<hash>",
      "PUT h2 piece/<hash>",
      `POST h1 ${SESSION}/head`,
      "PUT h1 piece/<hash>",
      "PUT h2 piece/<hash>",
      `POST h1 ${SESSION}/head`,
      `POST h1 ${SESSION}/head`,
    ],
  );
  const got = heads(requests, key);
  assert.ok(
    got.every((h) => typeof h === "object"),
    "every head reads and is signed by the live's key",
  );
  assert.deepEqual(
    got.map((h) => h.seq),
    [1, 2, 3],
  );
  assert.deepEqual(
    got.map((h) => h.ended),
    [false, false, true],
  );
  assert.equal(got[1].previous, got[0].id);
  assert.deepEqual(
    got[1].pieces.map((p) => p.n),
    [1, 2],
  );
  assert.equal(got[1].pieces[1].parts[0].hash, hashOf(piece(2).data));
  // Each head follows the one before it, by the rule viewers use.
  assert.equal(checkNext(got[0], got[1], false), null);
  assert.equal(checkNext(got[1], got[2], false), null);
  assert.equal(newestOf(got[2]).n, 2);
});

test("a piece is sent before the head that names it, and heads are numbered one after another", async () => {
  const { sender, requests } = sending();
  await sender.begin(new Uint8Array(300).fill(5));
  for (let n = 1; n <= 5; n++) {
    sender.push(piece(n));
    await settle();
  }
  await sender.finish();
  const order = requests.slice(2).map((r) => r.method);
  // PUT, PUT, POST for each of five pieces, then the last head.
  assert.deepEqual(order, [
    ...Array(5).fill(["PUT", "PUT", "POST"]).flat(),
    "POST",
  ]);
});

test("a window of at most eight pieces is named", async () => {
  const { sender, requests, key } = sending(undefined, {
    helpers: ["http://h1"],
  });
  await sender.begin(new Uint8Array(300).fill(5));
  for (let n = 1; n <= 12; n++) {
    sender.push(piece(n));
    await settle();
  }
  await sender.finish();
  const last = heads(requests, key).at(-1);
  assert.equal(last.pieces.length, 8);
  assert.equal(last.pieces[0].n, 5);
});

test("more pieces than the backlog ends the live with 'behind', and nothing more is sent", async () => {
  const { sender, requests, failures, hold } = sending(undefined, {
    helpers: ["http://h1"],
  });
  await sender.begin(new Uint8Array(300).fill(5));
  let release;
  hold(new Promise((resolve) => (release = resolve)));
  // The piece being sent counts too: MAX_BACKLOG pieces fit, one more is too many.
  for (let n = 1; n <= MAX_BACKLOG; n++) sender.push(piece(n));
  await settle();
  assert.equal(failures.length, 0);
  sender.push(piece(MAX_BACKLOG + 1));
  assert.deepEqual(failures, ["behind"]);
  release();
  await settle();
  const asked = requests.length;
  sender.push(piece(99));
  await settle();
  assert.equal(requests.length, asked, "nothing is sent after the live failed");
  assert.equal(sender.failed, "behind");
});

test("a request that fails is tried again, a few times, then the live ends as unreachable", async () => {
  let calls = 0;
  const { sender, failures } = sending(() => {
    calls += 1;
    return 503;
  });
  await assert.rejects(sender.begin(new Uint8Array(300).fill(5)));
  assert.equal(calls, 6, "three tries at each of two helpers");
  const second = sending(() => 503, { helpers: ["http://h1"] });
  second.sender.push(piece(1));
  await settle();
  assert.deepEqual(second.failures, ["unreachable"]);
  assert.ok(failures.length === 0);
});

test("a request that works on the second try goes through", async () => {
  let calls = 0;
  const { sender, requests, failures } = sending(
    () => {
      calls += 1;
      return calls === 1 ? 502 : 200;
    },
    { helpers: ["http://h1"] },
  );
  await sender.begin(new Uint8Array(300).fill(5));
  assert.equal(requests.length, 2);
  assert.deepEqual(failures, []);
});

test("a refusal is not tried again and ends the live as refused", async () => {
  const { sender, requests, failures } = sending(() => 413, {
    helpers: ["http://h1"],
  });
  await sender.begin(new Uint8Array(300).fill(5)).catch(() => {});
  assert.equal(requests.length, 1);
  const again = sending((url) => (url.endsWith("/head") ? 400 : 200), {
    helpers: ["http://h1"],
  });
  await again.sender.begin(new Uint8Array(300).fill(5));
  again.sender.push(piece(1));
  await settle();
  assert.deepEqual(again.failures, ["refused"]);
  assert.ok(failures.length === 0);
});

test("a fragment too short to name is left out, and the last head still says the live ended", async () => {
  const { sender, requests, key } = sending(undefined, {
    helpers: ["http://h1"],
  });
  await sender.begin(new Uint8Array(300).fill(5));
  sender.push(piece(1));
  await settle();
  sender.push(piece(2, 120));
  await sender.finish();
  const got = heads(requests, key);
  assert.deepEqual(
    got.map((h) => h.ended),
    [false, true],
  );
  assert.equal(newestOf(got.at(-1)).n, 1);
});

test("a head that did not go out is sent again as it was, so the numbers stay one after another", async () => {
  let headCalls = 0;
  const { sender, requests, key } = sending(
    (url) => {
      if (!url.endsWith("/head")) return 200;
      headCalls += 1;
      return headCalls === 1 ? 500 : 200;
    },
    { helpers: ["http://h1"] },
  );
  await sender.begin(new Uint8Array(300).fill(5));
  sender.push(piece(1));
  sender.push(piece(2));
  await sender.finish();
  const got = heads(requests, key);
  assert.equal(got[0].id, got[1].id, "the same signed head is sent again");
  assert.deepEqual([...new Set(got.map((h) => h.seq))], [1, 2, 3]);
});

test("a live that is aborted sends nothing more", async () => {
  const { sender, requests } = sending(undefined, { helpers: ["http://h1"] });
  await sender.begin(new Uint8Array(300).fill(5));
  sender.abort();
  sender.push(piece(1));
  await settle();
  assert.equal(requests.length, 1);
});

test("a request that cannot reach the helper at all (the network threw) is tried again, and the live goes on", async () => {
  let calls = 0;
  const { sender, requests, failures } = sending(
    () => {
      calls += 1;
      if (calls <= 2) throw new TypeError("the network is down");
      return 200;
    },
    { helpers: ["http://h1"] },
  );
  await sender.begin(new Uint8Array(300).fill(5));
  assert.equal(requests.length, 3, "two that threw, and the one that worked");
  assert.deepEqual(failures, []);
  // Three throws in a row are the end of the tries.
  const down = sending(
    () => {
      throw new TypeError("the network is down");
    },
    { helpers: ["http://h1"] },
  );
  await assert.rejects(down.sender.begin(new Uint8Array(300).fill(5)));
  assert.equal(down.requests.length, 3);
});

test("the trips kept for the numbers are the newest sixty, no more however long the live", async () => {
  const { sender } = sending(undefined, { helpers: ["http://h1"] });
  await sender.begin(new Uint8Array(300).fill(5));
  for (let n = 1; n <= 70; n++) {
    sender.push(piece(n));
    await settle();
  }
  assert.equal(sender.recent.length, 60);
  assert.equal(sender.recent[0].number, 11);
  assert.equal(sender.recent.at(-1).number, 70);
});

test("a piece pushed after the live was ended, or after it failed, is not queued and not sent", async () => {
  const ended = sending(undefined, { helpers: ["http://h1"] });
  await ended.sender.begin(new Uint8Array(300).fill(5));
  ended.sender.push(piece(1));
  assert.equal(await ended.sender.finish(), "sent");
  const asked = ended.requests.length;
  ended.sender.push(piece(2));
  await settle();
  assert.equal(ended.requests.length, asked, "nothing goes out after the end");
  assert.equal(ended.sender.counts.waiting, 0);

  const failed = sending((url) => (url.endsWith("/head") ? 400 : 200), {
    helpers: ["http://h1"],
  });
  await failed.sender.begin(new Uint8Array(300).fill(5));
  failed.sender.push(piece(1));
  await settle();
  assert.equal(failed.sender.failed, "refused");
  failed.sender.push(piece(2));
  assert.equal(
    failed.sender.counts.waiting,
    0,
    "nothing queues after a failure",
  );
});

test("a live that is called off while it waits between tries sends nothing more", async () => {
  let wake;
  const { sender, requests } = sending(() => 503, {
    helpers: ["http://h1"],
    pause: () => new Promise((resolve) => (wake = resolve)),
  });
  const beginning = sender.begin(new Uint8Array(300).fill(5));
  const caught = beginning.catch(() => "stopped");
  await settle();
  assert.equal(requests.length, 1, "the first try failed and it is waiting");
  sender.abort();
  wake();
  assert.equal(await caught, "stopped");
  assert.equal(requests.length, 1, "no second try after it was called off");
});

test("ending says how it went: the last note is out, there was nothing to end, or it failed", async () => {
  const sent = sending(undefined, { helpers: ["http://h1"] });
  await sent.sender.begin(new Uint8Array(300).fill(5));
  sent.sender.push(piece(1));
  assert.equal(await sent.sender.finish(), "sent");

  const none = sending(undefined, { helpers: ["http://h1"] });
  await none.sender.begin(new Uint8Array(300).fill(5));
  assert.equal(await none.sender.finish(), "nothing");
  // A fragment too short to name leaves nothing to end.
  const short = sending(undefined, { helpers: ["http://h1"] });
  await short.sender.begin(new Uint8Array(300).fill(5));
  short.sender.push(piece(1, 120));
  assert.equal(await short.sender.finish(), "nothing");

  // The last note refused, then the last note not answered: each is a failure in its own words.
  let headCalls = 0;
  const lastFails = sending(
    (url) => {
      if (!url.endsWith("/head")) return 200;
      headCalls += 1;
      return headCalls === 1 ? 200 : 413;
    },
    { helpers: ["http://h1"] },
  );
  await lastFails.sender.begin(new Uint8Array(300).fill(5));
  lastFails.sender.push(piece(1));
  await settle();
  assert.equal(await lastFails.sender.finish(), "failed");
  assert.deepEqual(lastFails.failures, ["refused"]);
  let again = 0;
  const lastDown = sending(
    (url) => {
      if (!url.endsWith("/head")) return 200;
      again += 1;
      return again === 1 ? 200 : 503;
    },
    { helpers: ["http://h1"] },
  );
  await lastDown.sender.begin(new Uint8Array(300).fill(5));
  lastDown.sender.push(piece(1));
  await settle();
  assert.equal(await lastDown.sender.finish(), "failed");
  assert.deepEqual(lastDown.failures, ["unreachable"]);
});

test("ending a live that already failed sends nothing more and says it failed", async () => {
  const { sender, requests, failures } = sending(
    (url) => (url.endsWith("/head") ? 400 : 200),
    { helpers: ["http://h1"] },
  );
  await sender.begin(new Uint8Array(300).fill(5));
  sender.push(piece(1));
  await settle();
  assert.deepEqual(failures, ["refused"]);
  const asked = requests.length;
  assert.equal(await sender.finish(), "failed");
  assert.equal(requests.length, asked, "no closing note after a failure");
});

// ── the server's own route: one address, every request signed by the live's own key ───────────────────────────────

const readAuth = (init) =>
  JSON.parse(atob(String(init.headers.authorization).replace(/^Nostr /, "")));

/** A sender that goes to `http://relay` and records the requests with their signed authorization. */
function sendingToServer(answer = () => 200) {
  const secret = generateSecretKey();
  const requests = [];
  const failures = [];
  const sender = new LiveSender({
    helpers: [],
    relay: { base: "http://relay" },
    session: SESSION,
    secret,
    track: {
      kind: "picture",
      codec: "vp09.00.31.08",
      width: 1280,
      height: 720,
      bitsPerSecond: 2_500_000,
    },
    pieceMs: 1000,
    onFail: (reason) => failures.push(reason),
    onChange: () => {},
    pause: async () => {},
    fetch: async (url, init) => {
      requests.push({ url: String(url), init });
      return new Response("", {
        status: answer(String(url), init, requests.length),
      });
    },
  });
  return { sender, requests, failures, key: getPublicKey(secret) };
}

test("on the server's route a part and a head go to its own addresses, each signed by the live's key with the body's hash", async () => {
  const { sender, requests, key } = sendingToServer();
  const init = new Uint8Array(300).fill(5);
  await sender.begin(init);
  sender.push(piece(1));
  assert.equal(await sender.finish(), "sent");
  assert.deepEqual(
    requests.map((r) => `${r.init.method} ${r.url}`),
    [
      `PUT http://relay/api/live-up/${SESSION}/piece/${hashOf(init)}`,
      `PUT http://relay/api/live-up/${SESSION}/piece/${hashOf(piece(1).data)}`,
      `POST http://relay/api/live-up/${SESSION}/head`,
      `POST http://relay/api/live-up/${SESSION}/head`,
    ],
  );
  for (const r of requests) {
    const auth = readAuth(r.init);
    assert.equal(auth.pubkey, key, "signed by the live's own key");
    assert.equal(auth.kind, 27235);
    const tag = (name) => auth.tags.find((t) => t[0] === name)?.[1];
    assert.equal(tag("u"), r.url);
    assert.equal(tag("method"), r.init.method);
    const body =
      typeof r.init.body === "string"
        ? new TextEncoder().encode(r.init.body)
        : r.init.body;
    assert.equal(tag("payload"), hashOf(body), "the body's own hash");
  }
});

test("every try is signed afresh, so a repeated request is never a replay", async () => {
  const { sender, requests } = sendingToServer((_u, _i, n) =>
    n < 3 ? 503 : 200,
  );
  await sender.begin(new Uint8Array(300).fill(5));
  const ids = requests.map((r) => readAuth(r.init).id);
  assert.equal(requests.length, 3);
  assert.equal(new Set(ids).size, 3);
});

test("a server that says the live is over (410) ends the live at once, in its own words, without asking again", async () => {
  const { sender, requests, failures } = sendingToServer(() => 410);
  await assert.rejects(sender.begin(new Uint8Array(300).fill(5)));
  assert.deepEqual(failures, ["ended"]);
  assert.equal(requests.length, 1);
});

test("a refusal (403) is not asked again, and a busy answer (429) is", async () => {
  const refused = sendingToServer((url) => (url.endsWith("/head") ? 403 : 200));
  await refused.sender.begin(new Uint8Array(300).fill(5));
  refused.sender.push(piece(1));
  await settle();
  assert.deepEqual(refused.failures, ["refused"]);
  assert.equal(
    refused.requests.filter((r) => r.url.endsWith("/head")).length,
    1,
  );
  const busy = sendingToServer((_u, _i, n) => (n === 1 ? 429 : 200));
  await busy.sender.begin(new Uint8Array(300).fill(5));
  assert.equal(busy.requests.length, 2);
  assert.deepEqual(busy.failures, []);
});

// ── the stand-in helper keeps its first-slice words: no "busy, ask again" and no "the server ended it" ──────────────

test("a stand-in helper's 429 is a refusal at once, not asked again", async () => {
  const { sender, requests, failures } = sending(() => 429, {
    helpers: ["http://h1"],
  });
  await assert.rejects(sender.begin(new Uint8Array(300).fill(5)), (error) =>
    wasRefused(error),
  );
  assert.equal(requests.length, 1, "asked once");
  assert.deepEqual(failures, [], "begin reports by throwing");
  const later = sending((url) => (url.endsWith("/head") ? 429 : 200), {
    helpers: ["http://h1"],
  });
  await later.sender.begin(new Uint8Array(300).fill(5));
  later.sender.push(piece(1));
  await settle();
  assert.deepEqual(later.failures, ["refused"]);
  assert.equal(later.requests.filter((r) => r.url.endsWith("/head")).length, 1);
});

test("a stand-in helper's 410 is a refusal, not 'the server ended the live'", async () => {
  const { sender, failures } = sending(() => 410, { helpers: ["http://h1"] });
  await assert.rejects(sender.begin(new Uint8Array(300).fill(5)));
  assert.deepEqual(failures, [], "the opening part is reported by the creator");
  const later = sending((url) => (url.endsWith("/head") ? 410 : 200), {
    helpers: ["http://h1"],
  });
  await later.sender.begin(new Uint8Array(300).fill(5));
  later.sender.push(piece(1));
  await settle();
  assert.deepEqual(later.failures, ["refused"]);
});

// ── the server ends a live that is already running: the next piece or head is answered 410 ───────────────────────

test("a 410 to a piece after the opening part went out ends the live as ended, and nothing more is sent", async () => {
  // The first request is the opening part (answered); the next piece is the one the server refuses.
  const { sender, requests, failures } = sendingToServer((url, _init, n) =>
    url.includes("/piece/") && n > 1 ? 410 : 200,
  );
  await sender.begin(new Uint8Array(300).fill(5));
  sender.push(piece(1));
  await settle();
  assert.deepEqual(failures, ["ended"]);
  const asked = requests.length;
  sender.push(piece(2));
  await settle();
  assert.equal(requests.length, asked, "nothing more after the end");
});

test("a 410 to a head ends the live as ended, not as refused", async () => {
  const { sender, requests, failures } = sendingToServer((url) =>
    url.endsWith("/head") ? 410 : 200,
  );
  await sender.begin(new Uint8Array(300).fill(5));
  sender.push(piece(1));
  await settle();
  assert.deepEqual(failures, ["ended"]);
  const asked = requests.length;
  sender.push(piece(2));
  await settle();
  assert.equal(requests.length, asked);
});

test("a head names the keys of its window and none that start after its newest piece, even if the sealer already made them", async () => {
  const sealer = await LiveSealer.begin({
    plan: PLAN,
    period: 1,
    kinds: ["picture"],
    keys: new MadeUpKeys([1, 2]),
  });
  await sealer.rekey(3, 2);
  const { sender, requests, key } = sending(() => 200, {
    epochs: () => sealer.epochs,
  });
  await sender.begin(new Uint8Array(300).fill(5));
  sender.push(piece(1));
  sender.push(piece(2));
  sender.push(piece(3));
  await sender.finish();
  const got = heads(requests, key);
  assert.ok(
    got.every((h) => typeof h === "object"),
    "every head reads: a key that starts later would make the block refused",
  );
  assert.deepEqual(
    got.map((h) => h.access.epochs.map((e) => e.from)),
    [[1], [1], [1, 3], [1, 3]],
  );
  sealer.close();
});
