// The creator's side of a backers-only live: the start check, sealing in order before anything is sent, the key that
// changes at the boundary, and the live that refuses to go on without the next key. Run with:
// node --experimental-strip-types --test src/features/video/lib/live-backers.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { parseHead } from "@creaton/core/storage/live-head.ts";
import { fixedPeriods, onePeriod } from "@creaton/core/storage/live-access.ts";
import { Sealing } from "@creaton/core/storage/video-sealing.ts";
import { clearPiece } from "@creaton/core/storage/live-sealed-testing.mjs";
import { hashOf } from "@creaton/core/storage/video-list.ts";
import { LiveCreator } from "./live-creator.ts";
import {
  BackersRefused,
  beginBackers,
  keyWords,
  MAX_SEALING,
  PieceSealing,
} from "./live-backers.ts";
import {
  MAX_TEST_PERIODS,
  PasteDesk,
  parseKeyLines,
  TEST_PLAN,
  TestKeys,
} from "./live-backers-keys.ts";
import { BACKERS_COPY, backersLockWords } from "./live-backers-copy.ts";
import { liveFailureWords } from "./live-copy.ts";

const HOUR = 60 * 60 * 1000;
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 2));
};
const equalBytes = (a, b) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** A closed piece as the encoder hands it over: a real segment, closed at `closedAtMs` on the page's clock. */
function piece(n, closedAtMs) {
  return {
    number: n,
    at: (n - 1) * 1000,
    ms: 1000,
    data: clearPiece(n),
    closedAtMs,
  };
}

function sealingOver(setup, sealer, out) {
  return new PieceSealing({
    sealer,
    setup,
    deliver: (p) => out.delivered.push(p),
    fail: (words) => out.failed.push(words),
  });
}

/** Takes the pieces one after another, each sealed before the next closes (as a live makes them). */
async function feed(sealing, pieces) {
  for (const one of pieces) {
    sealing.take(one);
    await sealing.settled();
  }
}

async function started(setup) {
  const sealer = await beginBackers(setup, ["picture"]);
  const out = { delivered: [], failed: [] };
  return { sealer, out, sealing: sealingOver(setup, sealer, out) };
}

test("a live in the last hours of a period does not start without the next key, and does with it", async () => {
  const end = 100 * HOUR;
  const schedule = fixedPeriods({
    firstPeriod: 1,
    startMs: end - 10 * HOUR,
    lengthMs: 10 * HOUR,
  });
  const late = { plan: TEST_PLAN, schedule, now: () => end - HOUR };
  await assert.rejects(
    beginBackers({ ...late, keys: new TestKeys(1) }, ["picture"]),
    (error) =>
      error instanceof BackersRefused && error.words === "nextKeyMissing",
  );
  const sealer = await beginBackers({ ...late, keys: new TestKeys(2) }, [
    "picture",
  ]);
  assert.equal(sealer.period, 1);
  sealer.close();
  // Early in the period the next key is not needed yet.
  const early = await beginBackers(
    {
      plan: TEST_PLAN,
      schedule,
      keys: new TestKeys(1),
      now: () => end - 9 * HOUR,
    },
    ["picture"],
  );
  early.close();
});

test("a live with no key of its own for this period does not start", async () => {
  await assert.rejects(
    beginBackers(
      { plan: TEST_PLAN, schedule: onePeriod(1), keys: new TestKeys(0) },
      ["picture"],
    ),
    (error) =>
      error instanceof BackersRefused && error.words === "noKeyForLive",
  );
});

test("each piece is sealed before it is handed on: its picture bytes change and its numbering does not", async () => {
  const setup = {
    plan: TEST_PLAN,
    schedule: onePeriod(1),
    keys: new TestKeys(),
  };
  const { sealer, out, sealing } = await started(setup);
  const clear = [1, 2, 3].map((n) => piece(n, 1000 * n));
  for (const one of clear) sealing.take(one);
  await sealing.settled();
  assert.deepEqual(
    out.delivered.map((p) => p.number),
    [1, 2, 3],
  );
  for (const [i, sent] of out.delivered.entries()) {
    assert.equal(sent.data.length, clear[i].data.length);
    assert.ok(!equalBytes(sent.data, clear[i].data), "the bytes are scrambled");
    // The piece's own header (the segment's `moof`) is not scrambled: only the `mdat` payload is.
    assert.ok(
      equalBytes(sent.data.subarray(0, 40), clear[i].data.subarray(0, 40)),
    );
  }
  assert.equal(sealing.counts.sealed, 3);
  assert.equal(sealing.counts.keys, 1);
  assert.ok(sealing.counts.totalMs >= 0);
  assert.equal(sealer.epochs.length, 1);
  sealing.close();
});

test("a piece that closes in a later period changes the key before it is sealed, and the heads name both", async () => {
  const setup = {
    plan: TEST_PLAN,
    schedule: fixedPeriods({ firstPeriod: 1, startMs: 0, lengthMs: 5000 }),
    keys: new TestKeys(),
    now: () => 0,
  };
  const { sealer, out, sealing } = await started(setup);
  // Piece 5 closes at 5 s: the second period.
  await feed(
    sealing,
    [1, 2, 3, 4].map((n) => piece(n, 1000 * n)),
  );
  await feed(sealing, [piece(5, 5000), piece(6, 6000)]);
  assert.deepEqual(
    out.delivered.map((p) => p.number),
    [1, 2, 3, 4, 5, 6],
  );
  assert.deepEqual(
    sealer.epochs.map((e) => [e.from, e.period]),
    [
      [1, 1],
      [5, 2],
    ],
  );
  assert.equal(sealing.counts.period, 2);
  assert.equal(out.failed.length, 0);
  sealing.close();
});

test("a live that reaches a period whose key is not made ends, and neither the piece that crosses nor any after it is sent", async () => {
  const setup = {
    plan: TEST_PLAN,
    schedule: fixedPeriods({ firstPeriod: 1, startMs: 0, lengthMs: 5000 }),
    // Keys exist for periods 1 and 2 only: the live starts, crosses once, and cannot cross again.
    keys: new TestKeys(2),
    now: () => 0,
  };
  const { sealer, out, sealing } = await started(setup);
  await feed(
    sealing,
    [1, 2, 3, 4].map((n) => piece(n, 1000 * n)),
  );
  await feed(sealing, [piece(5, 5000), piece(6, 10_000), piece(7, 11_000)]);
  assert.deepEqual(
    out.delivered.map((p) => p.number),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    out.failed,
    ["nextKeyNotReady"],
    "told once, in the right words",
  );
  assert.equal(sealer.epochs.length, 2, "no third key was made");
  assert.match(liveFailureWords("nextKeyNotReady"), /never went on without/);
  sealing.close();
});

test("a live that starts in the last hours of a period without the next key is refused before anyone watches", async () => {
  await assert.rejects(
    beginBackers(
      {
        plan: TEST_PLAN,
        schedule: fixedPeriods({ firstPeriod: 1, startMs: 0, lengthMs: 5000 }),
        keys: new TestKeys(1),
        now: () => 0,
      },
      ["picture"],
    ),
    (error) =>
      error instanceof BackersRefused && error.words === "nextKeyMissing",
  );
});

test("a live that has changed its key as often as it may ends in the words for that", async () => {
  const setup = {
    plan: TEST_PLAN,
    schedule: fixedPeriods({ firstPeriod: 1, startMs: 0, lengthMs: 1000 }),
    keys: new TestKeys(),
    now: () => 0,
  };
  const { sealer, out, sealing } = await started(setup);
  // A piece every second, one period each: the 65th key is one too many.
  const limit = MAX_TEST_PERIODS + 3;
  for (let n = 1; n <= limit; n++) {
    sealing.take(piece(n, 1000 * n));
    await sealing.settled();
    if (out.failed.length > 0) break;
  }
  assert.equal(sealer.epochs.length, 64);
  assert.equal(keyWords(new Error("anything else")), "sealFailed");
  assert.ok(out.failed.length === 1);
  assert.ok(["tooManyKeys", "nextKeyNotReady"].includes(out.failed[0]));
  sealing.close();
});

test("a sealing that falls behind ends the live instead of queuing without limit", async () => {
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const inner = new TestKeys();
  let slow = false;
  const keys = {
    async keyFor(plan, period) {
      // Once the live is going, the key of the second period is slow: pieces pile up behind the one that needs it.
      if (slow && period > 1) await gate;
      return inner.keyFor(plan, period);
    },
  };
  const setup = {
    plan: TEST_PLAN,
    schedule: fixedPeriods({ firstPeriod: 1, startMs: 0, lengthMs: 5000 }),
    keys,
    now: () => 0,
  };
  const { out, sealing } = await started(setup);
  slow = true;
  sealing.take(piece(1, 5000));
  for (let n = 2; n <= MAX_SEALING + 3; n++) sealing.take(piece(n, 5000 + n));
  assert.deepEqual(out.failed, ["behind"]);
  release();
  await sealing.settled();
  assert.equal(out.failed.length, 1, "said once");
  assert.ok(out.delivered.length <= MAX_SEALING);
  sealing.close();
});

test("the test hook sees each piece clear, just before it is sealed", async () => {
  const seen = [];
  const setup = {
    plan: TEST_PLAN,
    schedule: onePeriod(1),
    keys: new TestKeys(),
    observe: (n, clear) => seen.push([n, clear.length]),
  };
  const { out, sealing } = await started(setup);
  sealing.take(piece(1, 1000));
  await sealing.settled();
  assert.deepEqual(seen, [[1, out.delivered[0].data.length]]);
  sealing.close();
});

// ── the creator page's side ─────────────────────────────────────────────────────────────────────────────────────

function creatorOver(options = {}) {
  const log = { puts: [], heads: [] };
  const source = {
    kind: "clock",
    width: 1280,
    height: 720,
    frameRate: 30,
    paint() {},
    ended: () => false,
    close() {},
  };
  const encoder = { input: null };
  const parts = {
    supported: () => true,
    openSource: async () => source,
    chooseFamily: async () => "vp9",
    startEncoder(input) {
      encoder.input = input;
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
        abort() {},
      };
    },
    pause: async () => {},
    fetch: async (url, init) => {
      const text = String(url);
      if (text.includes("/piece/")) {
        log.puts.push({ hash: text.split("/").pop(), body: init.body });
      } else if (text.endsWith("/head")) {
        log.heads.push(init.body);
      }
      return new Response("", { status: 200 });
    },
  };
  return { creator: new LiveCreator(parts), log, encoder };
}

const OPTIONS = {
  helpers: ["http://h1"],
  source: "clock",
  pieceMs: 1000,
  lines: 720,
};
const opening = new Uint8Array(300).fill(5);

test("the page seals every piece before it is sent: what is stored is never the clear piece, and every head carries the key", async (t) => {
  const keys = new TestKeys();
  const { creator, log, encoder } = creatorOver({
    onStop: (input) => input.onPiece(piece(3, Date.now())),
  });
  t.after(() => creator.dispose());
  const clear = [1, 2, 3].map((n) => clearPiece(n));
  await creator.start({
    ...OPTIONS,
    backers: async () => ({
      plan: TEST_PLAN,
      keys,
      schedule: onePeriod(1),
    }),
  });
  assert.equal(creator.snapshot().phase, "live");
  encoder.input.onInit(opening);
  await settle();
  encoder.input.onPiece(piece(1, Date.now()));
  encoder.input.onPiece(piece(2, Date.now()));
  await settle();
  await creator.end();
  assert.equal(creator.snapshot().phase, "ended");
  // The opening part and three pieces were stored; none of the pieces is the clear one.
  const stored = new Map(log.puts.map((p) => [p.hash, p.body]));
  assert.equal(stored.size, 4);
  for (const one of clear) {
    assert.equal(stored.has(hashOf(one)), false, "a clear piece was sent");
  }
  const { key, session } = creator.snapshot();
  const heads = log.heads.map((body) => parseHead(body, key, session));
  assert.ok(heads.length >= 3);
  for (const head of heads) {
    assert.equal(typeof head, "object");
    assert.equal(head.access.epochs.length, 1);
    assert.equal(head.access.epochs[0].from, 1);
    for (const one of head.pieces) {
      assert.ok(stored.has(one.parts[0].hash), "the head names a stored piece");
    }
  }
  assert.ok(
    creator.snapshot().sealing === null ||
      creator.snapshot().sealing.sealed >= 3,
  );
});

test("an open live sends exactly what it always did: the clear pieces and heads with no access block", async (t) => {
  const { creator, log, encoder } = creatorOver();
  t.after(() => creator.dispose());
  await creator.start(OPTIONS);
  encoder.input.onInit(opening);
  await settle();
  const one = piece(1, Date.now());
  encoder.input.onPiece(one);
  await settle();
  assert.ok(log.puts.some((p) => p.hash === hashOf(one.data)));
  const { key, session } = creator.snapshot();
  for (const body of log.heads) {
    const head = parseHead(body, key, session);
    assert.equal("access" in head, false);
    assert.equal(JSON.parse(JSON.parse(body).content).access, undefined);
  }
  assert.equal(creator.snapshot().sealing, null);
});

test("a backers-only live that cannot start says why in plain words and starts nothing", async (t) => {
  const { creator, log } = creatorOver();
  t.after(() => creator.dispose());
  await creator.start({
    ...OPTIONS,
    backers: async () => {
      throw new BackersRefused("needSignIn");
    },
  });
  const state = creator.snapshot();
  assert.equal(state.phase, "failed");
  assert.equal(state.message, liveFailureWords("needSignIn"));
  assert.equal(log.puts.length, 0);
});

test("a live that crosses a period boundary changes its key, and one whose next key is missing stops there without sending the clear piece", async (t) => {
  // Keys for periods 1 and 2 only: the live starts, crosses into the second period, and cannot cross into the third.
  const keys = new TestKeys(2);
  const { creator, log, encoder } = creatorOver();
  t.after(() => creator.dispose());
  const start = Date.now();
  await creator.start({
    ...OPTIONS,
    backers: async () => ({
      plan: TEST_PLAN,
      keys,
      schedule: fixedPeriods({
        firstPeriod: 1,
        startMs: start,
        lengthMs: 5000,
      }),
    }),
  });
  encoder.input.onInit(opening);
  await settle();
  encoder.input.onPiece(piece(1, start + 1000));
  await settle();
  const second = piece(2, start + 6000);
  encoder.input.onPiece(second);
  await settle();
  assert.equal(creator.snapshot().phase, "live", "the first crossing is fine");
  const crossing = piece(3, start + 11_000);
  encoder.input.onPiece(crossing);
  await settle();
  const state = creator.snapshot();
  assert.equal(state.phase, "failed");
  assert.equal(state.message, liveFailureWords("nextKeyNotReady"));
  const sent = new Set(log.puts.map((p) => p.hash));
  assert.equal(sent.has(hashOf(crossing.data)), false);
  assert.equal(sent.has(hashOf(clearPiece(1))), false);
  assert.equal(sent.has(hashOf(second.data)), false);
  // Pieces 1 and 2 went out (sealed); the third did not go out in any form.
  assert.equal(log.puts.length, 3, "the opening part and two sealed pieces");
});

// ── the stand-in keys and the words ─────────────────────────────────────────────────────────────────────────────

test("the test keys are made once, kept in memory, copied as lines and read back by a paste desk", async () => {
  const keys = new TestKeys(3);
  await keys.makeAhead(10);
  const text = keys.lines();
  assert.equal(text.split("\n").length, 3);
  assert.equal(await keys.keyFor(TEST_PLAN, 4), null);
  assert.equal(await keys.keyFor("another-plan", 1), null);
  const first = await keys.keyFor(TEST_PLAN, 1);
  assert.ok(equalBytes(first, await keys.keyFor(TEST_PLAN, 1)));
  const desk = new PasteDesk();
  assert.deepEqual(desk.paste(`${text}\nnot a key\n7:zz`), {
    added: 3,
    skipped: 2,
  });
  const answer = await desk.keyFor({ plan: TEST_PLAN, period: 2 });
  assert.equal(answer.ok, true);
  assert.deepEqual(await desk.keyFor({ plan: TEST_PLAN, period: 4 }), {
    ok: false,
    reason: "not-held",
  });
  assert.deepEqual(await desk.keyFor({ plan: "ab".repeat(32), period: 1 }), {
    ok: false,
    reason: "not-held",
  });
});

test("a paste is bounded and read strictly", () => {
  assert.deepEqual(parseKeyLines(`0:${"a".repeat(64)}`).keys, []);
  assert.deepEqual(parseKeyLines(`1:${"A".repeat(64)}`).keys, []);
  assert.deepEqual(parseKeyLines(`1:${"a".repeat(62)}`).keys, []);
  const many = Array.from(
    { length: 400 },
    (_, i) => `${i + 1}:${"a".repeat(64)}`,
  );
  const read = parseKeyLines(many.join("\n"));
  assert.equal(read.keys.length, 256);
  assert.equal(read.skipped, 144);
  const desk = new PasteDesk();
  assert.equal(desk.paste(many.join("\n")).added, MAX_TEST_PERIODS);
  assert.equal(desk.size, MAX_TEST_PERIODS);
});

test("the words for a person who cannot open a live are calm, offer Try again only where asking again may help, and name no machinery", () => {
  for (const reason of ["not-held", "not-paid-up", "stopped"]) {
    const words = backersLockWords(reason, false);
    assert.equal(words.text, BACKERS_COPY.locked);
    assert.equal(words.retry, false);
  }
  assert.equal(
    backersLockWords("not-held", true).text,
    BACKERS_COPY.lockedLater,
  );
  for (const reason of [
    "not-answering",
    "too-few-keepers",
    "not-ready",
    "confirming",
    "bad-answer",
  ]) {
    assert.equal(backersLockWords(reason, false).retry, true);
  }
  const all = JSON.stringify([
    BACKERS_COPY.choiceHint,
    BACKERS_COPY.locked,
    BACKERS_COPY.lockedLater,
    BACKERS_COPY.chatHint,
  ]);
  assert.doesNotMatch(
    all,
    /nostr|relay|nsec|kind|NIP|AES|sealed|epoch|\bhash\b/i,
  );
  // The honest limit is said: a backer could record it or pass the key on.
  assert.match(BACKERS_COPY.choiceHint, /record/);
  assert.match(BACKERS_COPY.choiceHint, /pass the key on/);
});

test("a sealing stopped while a piece is being sealed sends nothing of it", async () => {
  const setup = {
    plan: TEST_PLAN,
    schedule: onePeriod(1),
    keys: new TestKeys(),
    now: () => 0,
  };
  const sealer = await beginBackers(setup, ["picture"]);
  const out = { delivered: [], failed: [] };
  let sealing;
  sealing = sealingOver(
    { ...setup, observe: () => sealing.stop() },
    sealer,
    out,
  );
  sealing.take(piece(1, 1));
  await sealing.settled();
  assert.deepEqual(out.delivered, [], "the stopped piece was not sent");
  assert.deepEqual(out.failed, []);
  sealing.close();
});

test("the keys are wiped when a live ends, however it ends", async (t) => {
  const retired = [];
  const real = Sealing.prototype.retire;
  Sealing.prototype.retire = function spy() {
    retired.push(this);
    return real.call(this);
  };
  t.after(() => {
    Sealing.prototype.retire = real;
  });
  const { creator, encoder } = creatorOver();
  t.after(() => creator.dispose());
  await creator.start({
    ...OPTIONS,
    backers: async () => ({
      plan: TEST_PLAN,
      keys: new TestKeys(),
      schedule: onePeriod(1),
    }),
  });
  assert.equal(creator.snapshot().phase, "live");
  encoder.input.onInit(opening);
  encoder.input.onPiece(piece(1, Date.now()));
  await settle();
  assert.equal(retired.length, 0, "the key is held while the live goes on");
  await creator.end();
  assert.ok(retired.length >= 1, "the key was wiped when the live ended");
});
