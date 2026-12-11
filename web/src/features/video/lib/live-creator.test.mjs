// The creator's side of a live, with a made-up browser: what it says and when, above all that nothing is reported as ended
// that did not end. Run with: node --experimental-strip-types --test src/features/video/lib/live-creator.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { parseHead } from "@creaton/core/storage/live-head.ts";
import { MAX_SEGMENTS } from "@creaton/core/storage/video-list.ts";
import { LiveCreator } from "./live-creator.ts";
import { LIVE_COPY, liveFailureWords } from "./live-copy.ts";
import { PictureLost } from "./live-pace.ts";
import { VideoStop } from "./video-copy.ts";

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

const OPTIONS = {
  helpers: ["http://h1"],
  source: "clock",
  pieceMs: 1000,
  lines: 720,
};

/**
 * A creator over a made-up browser: a source that counts its closing, an encoder the test drives (`encoder.input` has the
 * callbacks), and a network that answers as `answer(url, init)` says, after `hold(url, init)` (a promise) when given.
 */
function made(options = {}) {
  const log = { closed: 0, chosen: 0, encoders: 0, aborted: 0, requests: [] };
  const source = {
    kind: "clock",
    width: 1280,
    height: 720,
    frameRate: 30,
    paint() {},
    ended: () => false,
    close: () => {
      log.closed += 1;
    },
  };
  const encoder = { input: null };
  const parts = {
    supported: () => options.supported ?? true,
    openSource: options.openSource ?? (async () => source),
    chooseFamily: (...a) => {
      log.chosen += 1;
      return (options.chooseFamily ?? (async () => "vp9"))(...a);
    },
    startEncoder(input) {
      log.encoders += 1;
      encoder.input = input;
      options.onStart?.(input);
      return {
        numbers: {
          frames: 0,
          repeated: 0,
          mostQueued: 0,
          pieces: 0,
          biggestPieceBytes: 0,
          totalBytes: 0,
          totalMs: 0,
        },
        stop: async () => options.onStop?.(input),
        abort: () => {
          log.aborted += 1;
        },
      };
    },
    pause: async () => {},
    server: options.server,
    pending: options.pending,
    fetch: async (url, init) => {
      log.requests.push({
        url: String(url),
        method: init.method,
        body: init.body,
        keepalive: init.keepalive,
      });
      await options.hold?.(String(url), init);
      if (options.throwWhen?.(String(url), init)) {
        throw new TypeError("the network did not answer");
      }
      return new Response(options.answerBody?.(String(url), init) ?? "", {
        status: options.answer?.(String(url), init) ?? 200,
      });
    },
  };
  const creator = new LiveCreator(parts);
  return { creator, log, source, encoder };
}

/** Parses the heads the creator posted. */
function postedHeads(creator, log) {
  const { key, session } = creator.snapshot();
  return log.requests
    .filter((r) => r.url.endsWith("/head"))
    .map((r) => parseHead(r.body, key, session));
}

const isEndedHead = (init) =>
  JSON.parse(JSON.parse(String(init.body)).content).ended === true;

const init = new Uint8Array(300).fill(5);

test("a live starts, sends the opening part, each piece and a head for it, and ends with a last head", async (t) => {
  const { creator, log, encoder } = made({
    onStop: (input) => input.onPiece(piece(2)),
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  assert.equal(creator.snapshot().phase, "live");
  encoder.input.onInit(init);
  await settle();
  encoder.input.onPiece(piece(1));
  await settle();
  await creator.end();
  const state = creator.snapshot();
  assert.equal(state.phase, "ended");
  assert.equal(state.message, null);
  const heads = postedHeads(creator, log);
  assert.ok(heads.every((h) => typeof h === "object"));
  assert.equal(heads.at(-1).ended, true);
  assert.deepEqual(
    heads.at(-1).pieces.map((p) => p.n),
    [1, 2],
  );
  assert.equal(log.closed, 0, "the encoder owns the source after the start");
});

test("a failure while the last note goes out is a failure, not an end", async (t) => {
  const { creator, encoder } = made({
    answer: (url, init) =>
      url.endsWith("/head") && isEndedHead(init) ? 503 : 200,
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  await settle();
  encoder.input.onPiece(piece(1));
  await settle();
  await creator.end();
  const state = creator.snapshot();
  assert.equal(state.phase, "failed");
  assert.equal(state.message, liveFailureWords("unreachable"));
});

test("a failure while the last piece goes out is a failure, not an end", async (t) => {
  const { creator, encoder } = made({
    onStop: (input) => input.onPiece(piece(2)),
    answer: (_url, init) => {
      // The last piece's trip fails: its bytes are refused.
      return init.method === "PUT" && init.body.length === 802 ? 413 : 200;
    },
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  await settle();
  encoder.input.onPiece(piece(1));
  await settle();
  await creator.end();
  const state = creator.snapshot();
  assert.equal(state.phase, "failed");
  assert.equal(state.message, liveFailureWords("refused"));
});

test("ending while the opening part is still on its way sends it, and the pieces that waited, before the end", async (t) => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const { creator, log, encoder } = made({
    hold: (_url, init) => (init.body.length === 300 ? gate : undefined),
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  encoder.input.onPiece(piece(1));
  await settle();
  const ending = creator.end();
  await settle();
  assert.equal(
    creator.snapshot().phase,
    "ending",
    "waiting for the opening part",
  );
  release();
  await ending;
  const state = creator.snapshot();
  assert.equal(state.phase, "ended");
  const heads = postedHeads(creator, log);
  assert.equal(heads.at(-1).ended, true);
  assert.deepEqual(
    heads.at(-1).pieces.map((p) => p.n),
    [1],
    "the piece that waited was sent, not lost",
  );
  const puts = log.requests.filter((r) => r.method === "PUT");
  assert.equal(puts.length, 2, "the opening part and the piece");
});

test("ending while the opening part cannot be sent is a failure in the helper's words, never an end", async (t) => {
  let fail;
  const gate = new Promise((resolve) => (fail = resolve));
  const { creator, encoder } = made({
    hold: (_url, init) => (init.body.length === 300 ? gate : undefined),
    answer: (_url, init) => (init.body.length === 300 ? 503 : 200),
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  encoder.input.onPiece(piece(1));
  await settle();
  const ending = creator.end();
  await settle();
  fail();
  await ending;
  const state = creator.snapshot();
  assert.equal(state.phase, "failed");
  assert.equal(state.message, liveFailureWords("helper"));
});

test("pieces that close before the opening part is out are kept up to the backlog, then the live ends as too far behind", async (t) => {
  const { creator, encoder } = made({ hold: () => new Promise(() => {}) });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  for (let n = 1; n <= 4; n++) encoder.input.onPiece(piece(n));
  assert.equal(creator.snapshot().phase, "live");
  encoder.input.onPiece(piece(5));
  assert.equal(creator.snapshot().phase, "failed");
  assert.equal(creator.snapshot().message, liveFailureWords("behind"));
});

test("what the encoder fails with is said in the right words: a lost camera, a stalled page, a slow encoder", async (t) => {
  const cases = [
    [new PictureLost(), "pictureLost"],
    [new VideoStop("cannot-read"), "stalled"],
    [new VideoStop("cannot-prepare"), "encoder"],
    [new Error("something else"), "encoder"],
  ];
  for (const [error, words] of cases) {
    const { creator, encoder, log } = made();
    t.after(() => creator.dispose());
    await creator.start(OPTIONS);
    encoder.input.onFail(error);
    assert.equal(creator.snapshot().phase, "failed");
    assert.equal(creator.snapshot().message, liveFailureWords(words));
    assert.equal(
      log.aborted,
      1,
      "the encoder, and with it the camera, is let go",
    );
  }
});

test("an encoder that fails while it is being started ends the live once, and it is not started over the failure", async (t) => {
  const { creator, log } = made({
    onStart: (input) => input.onFail(new PictureLost()),
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  assert.equal(creator.snapshot().phase, "failed");
  assert.equal(creator.snapshot().message, liveFailureWords("pictureLost"));
  assert.equal(log.aborted, 1);
});

test("a page that goes away while the picture family is being chosen leaves nothing running", async (t) => {
  const set = [];
  const cleared = [];
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  globalThis.setInterval = (...a) => {
    const id = realSet(...a);
    set.push(id);
    return id;
  };
  globalThis.clearInterval = (id) => {
    cleared.push(id);
    return realClear(id);
  };
  t.after(() => {
    globalThis.setInterval = realSet;
    globalThis.clearInterval = realClear;
  });
  let choose;
  const { creator, log } = made({
    chooseFamily: () => new Promise((resolve) => (choose = resolve)),
  });
  const starting = creator.start(OPTIONS);
  await settle();
  creator.dispose();
  choose("vp9");
  await starting;
  assert.equal(log.closed, 1, "the camera that was opened is closed");
  assert.equal(log.encoders, 0, "no encoder was started");
  assert.deepEqual(
    set.filter((id) => !cleared.includes(id)),
    [],
    "no timer is left running",
  );
  assert.equal(log.requests.length, 0);
});

test("a page that goes away while the camera is being asked for closes it when it comes", async (t) => {
  let give;
  const { creator, log, source } = made({
    openSource: () => new Promise((resolve) => (give = resolve)),
  });
  t.after(() => creator.dispose());
  const starting = creator.start(OPTIONS);
  await settle();
  creator.dispose();
  give(source);
  await starting;
  assert.equal(log.closed, 1);
  assert.equal(log.chosen, 0, "nothing more is asked of a source that is gone");
  assert.equal(log.encoders, 0);
});

test("a camera that fails to open after the page went away is not a failure to show, and the creator is idle and usable", async (t) => {
  let refuse;
  const { creator, log } = made({
    openSource: () => new Promise((_, reject) => (refuse = reject)),
  });
  t.after(() => creator.dispose());
  const starting = creator.start(OPTIONS);
  await settle();
  creator.dispose();
  refuse(new DOMException("aborted", "AbortError"));
  await starting;
  assert.equal(creator.snapshot().phase, "idle");
  assert.equal(creator.snapshot().message, null);
  assert.equal(log.encoders, 0);
});

test("a browser that cannot encode says so and starts nothing", async (t) => {
  const { creator, log } = made({ supported: false });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  assert.equal(creator.snapshot().phase, "failed");
  assert.equal(creator.snapshot().message, liveFailureWords("noEncoder"));
  assert.equal(log.encoders, 0);
});

test("a live near the most pieces a live can have ends by itself, cleanly, with its last piece and last note", async (t) => {
  const { creator, log, encoder } = made({
    onStop: (input) => input.onPiece(piece(MAX_SEGMENTS)),
  });
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  await settle();
  // Plenty of room: the live goes on.
  encoder.input.onPiece(piece(MAX_SEGMENTS - 3));
  await settle();
  assert.equal(creator.snapshot().phase, "live");
  encoder.input.onPiece(piece(MAX_SEGMENTS - 2));
  await settle();
  assert.equal(creator.snapshot().phase, "live", "room for two more");
  // Two more pieces could not be named: end now, while the last note still can be.
  encoder.input.onPiece(piece(MAX_SEGMENTS - 1));
  await settle();
  await settle();
  const state = creator.snapshot();
  assert.equal(state.phase, "ended");
  assert.equal(state.message, LIVE_COPY.longest);
  const heads = postedHeads(creator, log);
  assert.ok(
    heads.every((h) => typeof h === "object"),
    "every note, the last included, is one the viewers accept",
  );
  assert.equal(heads.at(-1).ended, true);
});

test("a creator that was let go of and is used again (a page that mounts twice) starts a live", async (t) => {
  const { creator, log } = made();
  t.after(() => creator.dispose());
  creator.dispose();
  await creator.start(OPTIONS);
  assert.equal(creator.snapshot().phase, "live");
  assert.equal(log.encoders, 1);
});

// ── going live on the server ───────────────────────────────────────────────────────────────────────────────────────

const SERVER_OPTIONS = { ...OPTIONS, transport: "server", helpers: [] };

/** The page's server parts, made up: the permission is a fixed four strings, requests carry a recognisable header. */
function serverParts(extra = {}) {
  const permissions = [];
  return {
    parts: {
      base: "http://relay",
      permission: (key, now, seconds) => {
        permissions.push({ key, now, seconds });
        return [
          "auth",
          "a".repeat(64),
          `created_at>${now - 30}&created_at<${now + seconds}`,
          "b".repeat(128),
        ];
      },
      authorize: async (url, method, body) =>
        `Nostr account ${method} ${url} ${body === undefined ? "" : "with-body"}`,
      ...extra,
    },
    permissions,
  };
}

const accepted = (url) =>
  url === "http://relay/api/live"
    ? JSON.stringify({ expiresAt: Math.floor(Date.now() / 1000) + 3600 })
    : "";

test("on the server a live starts with one account-signed request that carries the permission, then sends signed parts to the server's own addresses", async (t) => {
  const { parts, permissions } = serverParts();
  const { creator, log, encoder } = made({
    server: parts,
    answerBody: accepted,
  });
  t.after(() => creator.dispose());
  await creator.start(SERVER_OPTIONS);
  assert.equal(creator.snapshot().phase, "live");
  assert.equal(permissions.length, 1, "the account signs the permission once");
  assert.equal(permissions[0].key, creator.snapshot().key);
  const start = log.requests[0];
  assert.equal(start.url, "http://relay/api/live");
  const body = JSON.parse(start.body);
  assert.deepEqual(Object.keys(body).sort(), [
    "auth",
    "bps",
    "key",
    "pieceMs",
    "session",
  ]);
  assert.equal(body.session, creator.snapshot().session);
  assert.equal(body.key, creator.snapshot().key);
  assert.equal(body.auth[0], "auth");
  encoder.input.onInit(init);
  await settle();
  encoder.input.onPiece(piece(1));
  await settle();
  const urls = log.requests.map((r) => `${r.method} ${r.url}`);
  assert.ok(
    urls.some((u) =>
      u.startsWith(`PUT http://relay/api/live-up/${body.session}/piece/`),
    ),
  );
  assert.ok(
    urls.includes(`POST http://relay/api/live-up/${body.session}/head`),
  );
  assert.ok(
    urls.every((u) => !u.includes("/live/")),
    "nothing goes to a helper",
  );
});

test("a live the server ends while it runs (a moderator) stops the creator in the server's own words, and nothing more is sent", async (t) => {
  const { parts } = serverParts();
  let over = false;
  const { creator, log, encoder } = made({
    server: parts,
    answerBody: accepted,
    answer: (url) => (over && url.includes("/api/live-up/") ? 410 : 200),
  });
  t.after(() => creator.dispose());
  await creator.start(SERVER_OPTIONS);
  encoder.input.onInit(init);
  await settle();
  over = true;
  encoder.input.onPiece(piece(1));
  await settle();
  const state = creator.snapshot();
  assert.equal(state.phase, "failed");
  assert.equal(state.message, liveFailureWords("serverEnded"));
  const before = log.requests.filter((r) =>
    r.url.includes("/api/live-up/"),
  ).length;
  encoder.input.onPiece(piece(2));
  await settle();
  assert.equal(
    log.requests.filter((r) => r.url.includes("/api/live-up/")).length,
    before,
  );
});

test("a live that failed on this page is ended on the server too, so it does not sit there until the quiet cutoff", async (t) => {
  const { parts } = serverParts();
  const { creator, log, encoder } = made({
    server: parts,
    answerBody: accepted,
  });
  t.after(() => creator.dispose());
  await creator.start(SERVER_OPTIONS);
  const { session } = creator.snapshot();
  encoder.input.onFail(new PictureLost());
  await settle();
  assert.equal(creator.snapshot().phase, "failed");
  assert.ok(
    log.requests.some(
      (r) =>
        r.url === `http://relay/api/live/${session}/end` && r.method === "POST",
    ),
  );
});

test("the permission is renewed with the same key before it runs out, and a renewal that keeps failing ends the live", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const { parts, permissions } = serverParts();
  let failing = false;
  const { creator, log, encoder } = made({
    server: parts,
    answerBody: accepted,
    answer: (url) => (failing && url === "http://relay/api/live" ? 503 : 200),
  });
  t.after(() => creator.dispose());
  await creator.start(SERVER_OPTIONS);
  encoder.input.onInit(init);
  const key = creator.snapshot().key;
  // Fifty-one minutes in: inside the last ten minutes of the hour the permission was given for.
  const minutes = async (n) => {
    for (let i = 0; i < n; i++) {
      t.mock.timers.tick(60 * 1000);
      await settle();
    }
  };
  await minutes(51);
  assert.equal(permissions.length >= 2, true, "signed again");
  assert.ok(
    permissions.every((p) => p.key === key),
    "the same key: the viewers' link stays good",
  );
  assert.ok(
    log.requests.filter((r) => r.url === "http://relay/api/live").length >= 2,
  );
  assert.equal(creator.snapshot().phase, "live");
  failing = true;
  const asked = permissions.length;
  // The renewed permission runs out an hour after the renewal: ten minutes before, each minute's try fails.
  await minutes(55);
  assert.equal(creator.snapshot().phase, "failed");
  assert.equal(creator.snapshot().message, liveFailureWords("serverEnded"));
  assert.ok(permissions.length > asked);
});

test("a refusal to start says what happened in plain words, and starts nothing", async (t) => {
  for (const [status, words] of [
    [403, "notAllowed"],
    [409, "alreadyLive"],
    [429, "serverBusy"],
    [404, "noLiveOnServer"],
    [400, "permissionRefused"],
  ]) {
    const { parts } = serverParts();
    const { creator, encoder } = made({ server: parts, answer: () => status });
    t.after(() => creator.dispose());
    await creator.start(SERVER_OPTIONS);
    assert.equal(creator.snapshot().phase, "failed");
    assert.equal(
      creator.snapshot().message,
      liveFailureWords(words),
      String(status),
    );
    assert.equal(encoder.input, null);
  }
});

test("a page that does not hold the account's key cannot go live on the server", async (t) => {
  const { parts } = serverParts({ permission: () => null });
  const { creator, log } = made({ server: parts });
  t.after(() => creator.dispose());
  await creator.start(SERVER_OPTIONS);
  assert.equal(creator.snapshot().message, liveFailureWords("noServerKey"));
  assert.equal(log.requests.length, 0, "nothing is sent");
  const none = made({});
  t.after(() => none.creator.dispose());
  await none.creator.start(SERVER_OPTIONS);
  assert.equal(
    none.creator.snapshot().message,
    liveFailureWords("noServerKey"),
  );
});

// ── what the server's failures say, and a live that cannot be ended is remembered ──────────────────────────────────

test("what goes wrong with the server is told as the server's, never as a helper's", async (t) => {
  // The pieces asked for so far: the first is the opening part, so a later one is a piece of the live.
  let pieceRequests = 0;
  const cases = [
    // The server does not answer the start.
    {
      name: "start unreachable",
      options: { throwWhen: (url) => url === "http://relay/api/live" },
      before: async () => {},
      words: "serverUnreachable",
    },
    // The server refuses the opening part.
    {
      name: "opening part refused",
      options: {
        answer: (url) => (url.includes("/api/live-up/") ? 403 : 200),
        answerBody: accepted,
      },
      before: async ({ encoder }) => {
        encoder.input.onInit(init);
        await settle();
      },
      words: "serverRefused",
    },
    // The server refuses a piece after the opening part went out.
    {
      name: "piece refused",
      options: {
        answer: (url) =>
          url.includes("/piece/") && ++pieceRequests > 1 ? 403 : 200,
        answerBody: accepted,
      },
      before: async ({ encoder }) => {
        encoder.input.onInit(init);
        await settle();
        encoder.input.onPiece(piece(1));
        await settle();
      },
      words: "serverRefused",
    },
    // The server stops answering while the live runs, after the opening part went out.
    {
      name: "piece unreachable",
      options: {
        throwWhen: (url) => url.includes("/piece/") && ++pieceRequests > 1,
        answerBody: accepted,
      },
      before: async ({ encoder }) => {
        encoder.input.onInit(init);
        await settle();
        encoder.input.onPiece(piece(1));
        await settle();
      },
      words: "serverUnreachable",
    },
    // The server stops answering at the opening part.
    {
      name: "opening part unreachable",
      options: {
        throwWhen: (url) => url.includes("/api/live-up/"),
        answerBody: accepted,
      },
      before: async ({ encoder }) => {
        encoder.input.onInit(init);
        await settle();
      },
      words: "serverUnreachable",
    },
  ];
  for (const { name, options, before, words } of cases) {
    pieceRequests = 0;
    const { parts } = serverParts();
    const made_ = made({ server: parts, ...options });
    t.after(() => made_.creator.dispose());
    await made_.creator.start(SERVER_OPTIONS);
    await before(made_);
    await settle();
    const state = made_.creator.snapshot();
    assert.equal(state.phase, "failed", name);
    assert.equal(state.message, liveFailureWords(words), name);
    assert.doesNotMatch(state.message, /helper/i, name);
  }
});

test("the permission is signed for a window that fits any limit of an hour, backdate included", async (t) => {
  const { parts, permissions } = serverParts();
  const { creator } = made({ server: parts, answerBody: accepted });
  t.after(() => creator.dispose());
  await creator.start(SERVER_OPTIONS);
  // The signer backdates a permission by 30 seconds: the whole window must stay inside an hour.
  assert.ok(
    permissions[0].seconds + 30 <= 3600,
    String(permissions[0].seconds),
  );
});

/** A list kept in memory, as the browser keeps the lives not yet confirmed ended. */
function memory() {
  const store = { list: [], saves: 0 };
  return {
    store,
    pending: {
      load: () => store.list.map((e) => ({ ...e })),
      save: (list) => {
        store.saves += 1;
        store.list = list.map((e) => ({ ...e }));
      },
    },
  };
}

test("the request that ends a live goes out with keepalive, so a closing page still sends it", async (t) => {
  const { parts } = serverParts();
  const { creator, log } = made({ server: parts, answerBody: accepted });
  t.after(() => creator.dispose());
  await creator.start(SERVER_OPTIONS);
  creator.dispose();
  await settle();
  const end = log.requests.find((r) => r.url.endsWith("/end"));
  assert.ok(end, "the end was sent when the page went");
  assert.equal(end.keepalive, true);
});

test("an end that was answered is forgotten, one that was not is asked for again and remembered", async (t) => {
  const { parts } = serverParts();
  const { store, pending } = memory();
  const done = made({ server: parts, answerBody: accepted, pending });
  t.after(() => done.creator.dispose());
  await done.creator.start(SERVER_OPTIONS);
  assert.equal(store.list.length, 1, "remembered from the start");
  done.encoder.input.onFail(new PictureLost());
  await settle();
  assert.deepEqual(store.list, [], "the server answered: nothing to remember");

  // Now a live whose end never gets through.
  const lost = made({
    server: parts,
    answerBody: accepted,
    pending,
    throwWhen: (url) => url.endsWith("/end"),
  });
  t.after(() => lost.creator.dispose());
  await lost.creator.start(SERVER_OPTIONS);
  const { session } = lost.creator.snapshot();
  lost.encoder.input.onFail(new PictureLost());
  await settle();
  const asked = lost.log.requests.filter((r) => r.url.endsWith("/end"));
  assert.equal(asked.length, 3, "asked a few times, not for ever");
  assert.deepEqual(store.list, [{ base: "http://relay", session }]);
});

test("the next start ends a live that could not be ended before it asks to start another", async (t) => {
  const { parts } = serverParts();
  const { store, pending } = memory();
  store.list = [
    { base: "http://relay", session: "live-0000000000aa" },
    { base: "http://other", session: "live-0000000000bb" },
  ];
  const { creator, log } = made({
    server: parts,
    answerBody: accepted,
    pending,
  });
  t.after(() => creator.dispose());
  await creator.start(SERVER_OPTIONS);
  assert.equal(creator.snapshot().phase, "live");
  const order = log.requests.map((r) => `${r.method} ${r.url}`);
  assert.deepEqual(order.slice(0, 2), [
    "POST http://relay/api/live/live-0000000000aa/end",
    "POST http://relay/api/live",
  ]);
  assert.deepEqual(
    store.list.map((e) => e.session),
    ["live-0000000000bb", creator.snapshot().session],
    "the one for another server is left alone, the ended one is gone, the new one is remembered",
  );
});

test("a start whose answer was lost asks for the live's end, and one the server refused does not", async (t) => {
  const { parts } = serverParts();
  const lostAnswer = memory();
  const a = made({
    server: parts,
    pending: lostAnswer.pending,
    throwWhen: (url) => url === "http://relay/api/live",
  });
  t.after(() => a.creator.dispose());
  await a.creator.start(SERVER_OPTIONS);
  await settle();
  const { session } = a.creator.snapshot();
  assert.ok(
    a.log.requests.some(
      (r) => r.url === `http://relay/api/live/${session}/end`,
    ),
    "the server may have started it",
  );
  assert.deepEqual(
    lostAnswer.store.list,
    [],
    "and once the server answered it, it is forgotten",
  );

  const refused = memory();
  const b = made({
    server: parts,
    pending: refused.pending,
    answer: () => 403,
  });
  t.after(() => b.creator.dispose());
  await b.creator.start(SERVER_OPTIONS);
  await settle();
  assert.deepEqual(refused.store.list, [], "nothing was made, nothing to end");
  assert.equal(b.log.requests.filter((r) => r.url.endsWith("/end")).length, 0);
});

test("the chat's clock for the creator is the edge: the end of the newest piece, growing by at most a piece until the next, frozen after the end", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const { creator, encoder } = made();
  t.after(() => creator.dispose());
  assert.deepEqual(creator.chatClock(), { playheadMs: null, edgeMs: null });
  await creator.start(OPTIONS);
  // Before the first piece closes, the edge is the time since the live began, up to one piece.
  assert.deepEqual(creator.chatClock(), { playheadMs: null, edgeMs: 0 });
  t.mock.timers.tick(400);
  assert.equal(creator.chatClock().edgeMs, 400);
  t.mock.timers.tick(5_000);
  assert.equal(
    creator.chatClock().edgeMs,
    1000,
    "no more than one piece past what has closed",
  );
  encoder.input.onInit(init);
  await settle();
  encoder.input.onPiece({ ...piece(1), closedAtMs: Date.now() });
  await settle();
  assert.equal(creator.chatClock().edgeMs, 1000);
  t.mock.timers.tick(300);
  assert.equal(creator.chatClock().edgeMs, 1300);
  encoder.input.onPiece({ ...piece(2), closedAtMs: Date.now() });
  await settle();
  assert.equal(creator.chatClock().edgeMs, 2000);
  t.mock.timers.tick(10_000);
  assert.equal(creator.chatClock().edgeMs, 3000);
  await creator.end();
  t.mock.timers.tick(10_000);
  assert.equal(creator.snapshot().phase, "ended");
  assert.equal(
    creator.chatClock().edgeMs,
    2000,
    "after the end it does not grow",
  );
  assert.equal(
    creator.chatClock().playheadMs,
    null,
    "the creator has no play head",
  );
});

test("the chat's clock for the creator: a piece stamped in the future does not push the edge back, and a new live starts from nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const { creator, encoder } = made();
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(init);
  await settle();
  // The page's clock stepped back: the piece closed "after" now.
  encoder.input.onPiece({ ...piece(1), closedAtMs: Date.now() + 5_000 });
  await settle();
  assert.equal(creator.chatClock().edgeMs, 1000);
  await creator.end();
  // The same page goes live again: the first live's edge is not the second's.
  await creator.start(OPTIONS);
  assert.equal(creator.chatClock().edgeMs, 0);
});
