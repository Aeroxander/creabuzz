// The rules for keeping a posted video stored: lengths and prices, which files a video is, which still need a deal, and
// what a post says about it. Run with: node --experimental-strip-types --test src/storage/keep-plan.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { dealCost, MAX_PERIODS } from "./deal.ts";
import {
  DEFAULT_KEEP_RATE,
  dealEnd,
  dealLive,
  filesToKeep,
  KEEP_COPIES,
  KEEP_MONTHS,
  keepQuote,
  keepStatus,
  MONTH_SECONDS,
  offeredChoices,
  periodsFor,
  seatPrice,
  videoFiles,
} from "./keep-plan.ts";

const DAY = 86_400;
const ZERO = `0x${"0".repeat(40)}`;
const OP = `0x${"a".repeat(40)}`;
const h = (c) => c.repeat(64);
const part = (c, bytes = 5000) => ({ hash: h(c), bytes });
const TERMS = { period: DAY, genesis: 1_700_000_000 };
const RATE = DEFAULT_KEEP_RATE;
const RULES = { rate: RATE };

/** A found deal for `p`, with `held` of its `replicas` seats taken. */
function found(
  p,
  {
    id = 1n,
    first = 10,
    price = 5n,
    periods = 30,
    replicas = 2,
    held = replicas,
    closed = false,
    stopped = false,
    file,
    size,
  } = {},
) {
  return {
    id,
    deal: {
      payer: OP,
      file: file ?? `0x${p.hash}`,
      root: `0x${"1".repeat(64)}`,
      size: size ?? p.bytes,
      first,
      periods,
      replicas,
      seen: 0,
      price,
      penalty: 10n,
      left: 100n,
      closed,
    },
    stopped,
    seats: Array.from({ length: replicas }, (_, i) => ({
      operator: i < held ? OP : ZERO,
      next: first,
      needs: 0n,
    })),
  };
}

test("the choices are the planned ones", () => {
  assert.deepEqual([...KEEP_MONTHS], [1, 3, 12]);
  assert.deepEqual([...KEEP_COPIES], [2, 3]);
  assert.equal(MONTH_SECONDS, 2_629_746);
  assert.equal(DEFAULT_KEEP_RATE, 50_000n);
});

test("periods round up, and a length a deal may not run is null", () => {
  assert.equal(periodsFor(1, DAY), 31); // 30.4369 days
  assert.equal(periodsFor(12, DAY), 366); // 365.2425 days
  assert.equal(periodsFor(1, MONTH_SECONDS), 1);
  assert.equal(periodsFor(3, MONTH_SECONDS), 3);
  assert.equal(periodsFor(1, MONTH_SECONDS + 1), 1);
  // a month of minutes is 43,829 periods: more than a deal may run
  assert.equal(periodsFor(1, 60), null);
  assert.equal(periodsFor(1, 2529), 1040); // 2,629,746 / 2,529 = 1039.8 -> 1040, the most
  assert.equal(periodsFor(1, 2528), null); // 1040.2 -> 1041
  assert.equal(periodsFor(12, 3600), null);
  assert.equal(periodsFor(0, DAY), null);
  assert.equal(periodsFor(1.5, DAY), null);
  assert.throws(() => periodsFor(1, 0), /period/);
});

test("the periods bound is MAX_PERIODS itself", () => {
  // a period that makes 12 months exactly MAX_PERIODS periods, and one a second shorter that makes one more
  const period = Math.ceil((12 * MONTH_SECONDS) / MAX_PERIODS);
  assert.ok(periodsFor(12, period) <= MAX_PERIODS);
  const over = Math.floor((12 * MONTH_SECONDS) / (MAX_PERIODS + 1));
  assert.equal(periodsFor(12, over), null);
});

test("a seat's price rounds up and is never below one unit", () => {
  // 1 GiB for a month at $0.05 is exactly 50,000 units
  assert.equal(seatPrice(2 ** 30, MONTH_SECONDS, 50_000n), 50_000n);
  // a day of a GiB: 50,000 * 86,400 / 2,629,746 = 1642.74... -> 1643
  assert.equal(seatPrice(2 ** 30, DAY, 50_000n), 1643n);
  // exact division is not rounded up
  assert.equal(seatPrice(2 ** 29, MONTH_SECONDS, 50_000n), 25_000n);
  // one more byte rounds up
  assert.equal(seatPrice(2 ** 29 + 1, MONTH_SECONDS, 50_000n), 25_001n);
  // a small file costs the least price, one unit
  assert.equal(seatPrice(1000, DAY, 50_000n), 1n);
  assert.equal(seatPrice(1, 1, 1n), 1n);
  // bigint all the way: a 1 TiB file for a long period does not lose precision
  assert.equal(
    seatPrice(2 ** 40, 7 * DAY, 123_457n),
    (123_457n * 2n ** 40n * 604_800n + 2n ** 30n * 2_629_746n - 1n) /
      (2n ** 30n * 2_629_746n),
  );
  assert.throws(() => seatPrice(0, DAY, 1n), /length/);
  assert.throws(() => seatPrice(10, DAY, 0n), /rate/);
});

test("a video's files: the list, every index and pack, the sound and the poster, each once, list first", () => {
  const list = {
    version: 1,
    durationMs: 8000,
    sizes: [
      {
        codec: "x",
        bitsPerSecond: 1,
        lines: 360,
        width: 640,
        height: 360,
        framesPerSecond: 30,
        index: part("1", 10),
        pack: part("2", 20),
      },
      {
        codec: "x",
        bitsPerSecond: 2,
        lines: 720,
        width: 1280,
        height: 720,
        framesPerSecond: 30,
        index: part("3", 30),
        pack: part("4", 40),
      },
    ],
    audio: {
      codec: "y",
      bitsPerSecond: 1,
      index: part("5", 50),
      pack: part("2", 20),
    },
    poster: { ...part("6", 60), type: "image/jpeg" },
  };
  assert.deepEqual(videoFiles(part("0", 1), list), [
    part("0", 1),
    part("1", 10),
    part("2", 20),
    part("3", 30),
    part("4", 40),
    part("5", 50),
    part("6", 60),
  ]);
  assert.deepEqual(
    videoFiles(part("0", 1), {
      ...list,
      sizes: list.sizes.slice(0, 1),
      audio: null,
      poster: null,
    }),
    [part("0", 1), part("1", 10), part("2", 20)],
  );
});

test("a quote sums each file's deal cost and ends after the periods from the next one", () => {
  const files = [part("1", 2 ** 30), part("2", 1000)];
  const quote = keepQuote({
    files,
    months: 1,
    copies: 3,
    terms: TERMS,
    periodNow: 100,
    rate: 50_000n,
  });
  assert.equal(quote.files.length, 2);
  assert.deepEqual(quote.files[0].terms, {
    seats: 3,
    periods: 31,
    price: 1643n,
  });
  assert.equal(
    quote.files[0].cost,
    dealCost({ seats: 3, periods: 31, price: 1643n }),
  );
  assert.equal(quote.files[0].cost, 1643n * 31n * 3n);
  assert.deepEqual(quote.files[1].terms, { seats: 3, periods: 31, price: 1n });
  assert.equal(quote.total, 1643n * 93n + 93n);
  assert.equal(quote.until, TERMS.genesis + (100 + 1 + 31) * DAY);
  assert.equal(quote.files[0].part, files[0]);
  assert.equal(
    keepQuote({
      files,
      months: 12,
      copies: 2,
      terms: { ...TERMS, period: 60 },
      periodNow: 0,
      rate: 1n,
    }),
    null,
  );
  assert.deepEqual(
    keepQuote({
      files: [],
      months: 1,
      copies: 2,
      terms: TERMS,
      periodNow: 0,
      rate: 1n,
    }),
    {
      files: [],
      total: 0n,
      until: TERMS.genesis + 32 * DAY,
    },
  );
  assert.throws(
    () =>
      keepQuote({
        files,
        months: 1,
        copies: 9,
        terms: TERMS,
        periodNow: 0,
        rate: 1n,
      }),
    /seats/,
  );
});

test("the choices offered are the lengths that fit", () => {
  assert.deepEqual(offeredChoices(DAY), [1, 3, 12]);
  assert.deepEqual(offeredChoices(3600), [1]); // 731 hours fit, 2,191 do not
  assert.deepEqual(offeredChoices(60), []);
});

test("a deal ends after its last period and is live until then, unless closed or stopped", () => {
  const { deal } = found(part("1"), { first: 10, periods: 30 });
  assert.equal(dealEnd(deal, TERMS), TERMS.genesis + 40 * DAY);
  assert.equal(dealLive(deal, false, 0), true);
  assert.equal(dealLive(deal, false, 39), true);
  assert.equal(dealLive(deal, false, 40), false);
  assert.equal(dealLive(deal, true, 20), false);
  assert.equal(dealLive({ ...deal, closed: true }, false, 20), false);
});

test("a file with a live deal from anyone is kept until its latest end; the rest are to open", () => {
  const a = part("1");
  const b = part("2");
  const c = part("3");
  const d = part("4");
  const e = part("5");
  const deals = new Map([
    [
      a.hash,
      [found(a, { id: 1n, periods: 30 }), found(a, { id: 2n, periods: 50 })],
    ],
    [b.hash, [found(b, { periods: 5 })]], // over at period 15
    [c.hash, [found(c, { stopped: true }), found(c, { closed: true })]],
    [d.hash, [found(d, { size: d.bytes + 1 })]], // names another length: cannot be proven
  ]);
  const plan = filesToKeep([a, b, c, d, e], deals, 20, TERMS, RULES);
  assert.deepEqual(plan.toOpen, [b, c, d, e]);
  assert.deepEqual(plan.kept, [{ part: a, until: TERMS.genesis + 60 * DAY }]);
  // the last period of a deal still keeps it
  assert.deepEqual(filesToKeep([b], deals, 14, TERMS, RULES).kept, [
    { part: b, until: TERMS.genesis + 15 * DAY },
  ]);
});

test("a deal for another file under a file's key does not keep it", () => {
  const a = part("1");
  const deals = new Map([[a.hash, [found(a, { file: `0x${h("9")}` })]]]);
  assert.deepEqual(filesToKeep([a], deals, 20, TERMS, RULES).toOpen, [a]);
});

test("the status: nothing, partly, kept with the earliest end and the fewest copies", () => {
  const a = part("1");
  const b = part("2");
  const lost = new Set();
  assert.equal(
    keepStatus({
      files: [a, b],
      deals: new Map(),
      periodNow: 20,
      terms: TERMS,
      rate: RATE,
      lost,
    }),
    null,
  );
  assert.equal(
    keepStatus({
      files: [],
      deals: new Map(),
      periodNow: 20,
      terms: TERMS,
      rate: RATE,
      lost,
    }),
    null,
  );
  const half = new Map([[a.hash, [found(a)]]]);
  assert.deepEqual(
    keepStatus({
      files: [a, b],
      deals: half,
      periodNow: 20,
      terms: TERMS,
      rate: RATE,
      lost,
    }),
    { kind: "partly" },
  );
  const both = new Map([
    [
      a.hash,
      [
        found(a, { id: 1n, periods: 30, replicas: 3, held: 3 }),
        found(a, { id: 2n, periods: 50, replicas: 3, held: 2 }),
      ],
    ],
    [b.hash, [found(b, { id: 3n, periods: 40, replicas: 2, held: 2 })]],
  ]);
  // a's chosen deal is the one ending last (id 2, 2 of 3 held); b's ends first
  assert.deepEqual(
    keepStatus({
      files: [a, b],
      deals: both,
      periodNow: 20,
      terms: TERMS,
      rate: RATE,
      lost,
    }),
    {
      kind: "kept",
      until: TERMS.genesis + 50 * DAY,
      held: 2,
      wanted: 3,
      lost: false,
    },
  );
  // all copies held of a 2-copy deal and a 3-copy deal: held 2, of the larger
  const full = new Map([
    [a.hash, [found(a, { replicas: 3, held: 3 })]],
    [b.hash, [found(b, { id: 3n, replicas: 2, held: 2 })]],
  ]);
  assert.deepEqual(
    keepStatus({
      files: [a, b],
      deals: full,
      periodNow: 20,
      terms: TERMS,
      rate: RATE,
      lost,
    }),
    {
      kind: "kept",
      until: TERMS.genesis + 40 * DAY,
      held: 2,
      wanted: 2,
      lost: false,
    },
  );
});

test("lost: only when a chosen deal has a free seat now and the network recorded a miss or eviction for it", () => {
  const a = part("1");
  const empty = new Map([[a.hash, [found(a, { id: 7n, held: 1 })]]]);
  const full = new Map([[a.hash, [found(a, { id: 7n, held: 2 })]]]);
  const say = (deals, lost) =>
    keepStatus({
      files: [a],
      deals,
      periodNow: 20,
      terms: TERMS,
      rate: RATE,
      lost,
    }).lost;
  assert.equal(say(empty, new Set(["7"])), true);
  assert.equal(say(empty, new Set()), false); // a seat nobody has taken yet is not a lost copy
  assert.equal(say(empty, new Set(["8"])), false);
  assert.equal(say(full, new Set(["7"])), false); // the copy was taken again
});

test("with the files' roots known, a deal naming another root keeps nothing", () => {
  const a = part("1");
  const right = `0x${"1".repeat(64)}`; // the root found() gives every deal
  const wrong = `0x${"2".repeat(64)}`;
  const deals = new Map([[a.hash, [found(a)]]]);
  const lost = new Set();
  assert.deepEqual(
    filesToKeep([a], deals, 20, TERMS, {
      rate: RATE,
      roots: new Map([[a.hash, wrong]]),
    }).toOpen,
    [a],
  );
  assert.deepEqual(
    filesToKeep([a], deals, 20, TERMS, {
      rate: RATE,
      roots: new Map([[a.hash, right.toUpperCase().replace("0X", "0x")]]),
    }).toOpen,
    [],
  );
  assert.deepEqual(
    filesToKeep([a], deals, 20, TERMS, { rate: RATE, roots: new Map() }).toOpen,
    [],
  );
  assert.equal(
    keepStatus({
      files: [a],
      deals,
      periodNow: 20,
      terms: TERMS,
      rate: RATE,
      lost,
      roots: new Map([[a.hash, wrong]]),
    }),
    null,
  );
  assert.equal(
    keepStatus({
      files: [a],
      deals,
      periodNow: 20,
      terms: TERMS,
      rate: RATE,
      lost,
      roots: new Map([[a.hash, right]]),
    }).kind,
    "kept",
  );
});

test("a deal priced below a seat's price at this build's rate, or with fewer seats than the fewest offered, keeps nothing", () => {
  const big = part("1", 2 ** 30); // one GiB: a seat for a day costs 1,643 units at the default rate
  const least = seatPrice(big.bytes, DAY, RATE);
  assert.equal(least, 1643n);
  const lost = new Set();
  const cheap = new Map([[big.hash, [found(big, { price: least - 1n })]]]);
  assert.deepEqual(filesToKeep([big], cheap, 20, TERMS, RULES).toOpen, [big]);
  assert.equal(
    keepStatus({
      files: [big],
      deals: cheap,
      periodNow: 20,
      terms: TERMS,
      rate: RATE,
      lost,
    }),
    null,
  );
  const fair = new Map([[big.hash, [found(big, { price: least })]]]);
  assert.deepEqual(filesToKeep([big], fair, 20, TERMS, RULES).toOpen, []);
  const one = new Map([
    [big.hash, [found(big, { price: least, replicas: 1 })]],
  ]);
  assert.equal(KEEP_COPIES[0], 2);
  assert.deepEqual(filesToKeep([big], one, 20, TERMS, RULES).toOpen, [big]);
});

test("a deal nobody holds a copy of does not hide one that is held, even if it ends later", () => {
  const a = part("1");
  const real = found(a, { id: 1n, periods: 30, held: 2 });
  const empty = found(a, { id: 2n, periods: 900, held: 0 });
  const deals = new Map([[a.hash, [empty, real]]]);
  const status = keepStatus({
    files: [a],
    deals,
    periodNow: 20,
    terms: TERMS,
    rate: RATE,
    lost: new Set(),
  });
  assert.equal(status.held, 2);
  assert.equal(status.until, dealEnd(real.deal, TERMS));
  // with no copy held anywhere, the deal that ends last is still the one named (held 0)
  const none = keepStatus({
    files: [a],
    deals: new Map([[a.hash, [empty]]]),
    periodNow: 20,
    terms: TERMS,
    rate: RATE,
    lost: new Set(),
  });
  assert.equal(none.held, 0);
});
