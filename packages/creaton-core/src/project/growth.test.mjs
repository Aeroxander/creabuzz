// Growth numbers on update records: what a draft may hold, the tags it writes, how strictly they are read back, and
// which records count. Run with: node --experimental-strip-types --test src/project/growth.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  EMPTY_GROWTH,
  formatRevenue,
  growthBody,
  growthChangeLine,
  growthFromDraft,
  growthProblem,
  growthRateLine,
  growthSeries,
  rankedGrowthRate,
  growthTags,
  parseGrowth,
  weeklyGrowth,
} from "./growth.ts";

const FOUNDER = "f".repeat(64);
const MEMBER = "a".repeat(64);
const STRANGER = "b".repeat(64);
const DAY = 86_400;

test("a draft with empty boxes is fine and holds no numbers", () => {
  assert.equal(growthProblem(EMPTY_GROWTH), null);
  assert.deepEqual(growthFromDraft(EMPTY_GROWTH), {});
});

test("users take whole numbers with spaces or commas; anything else is refused", () => {
  const ok = { ...EMPTY_GROWTH, users: " 1,250 " };
  assert.equal(growthProblem(ok), null);
  assert.deepEqual(growthFromDraft(ok), { users: 1250 });
  for (const users of ["12.5", "-3", "lots", "1e5", "999999999999"])
    assert.equal(growthProblem({ ...EMPTY_GROWTH, users })?.field, "users");
});

test("revenue takes an amount with at most two decimals, in the chosen currency", () => {
  const draft = { users: "", revenue: "420.50", currency: "EUR" };
  assert.deepEqual(growthFromDraft(draft), {
    revenue: { amount: 420.5, currency: "EUR" },
  });
  assert.equal(growthProblem({ ...draft, revenue: "4.505" })?.field, "revenue");
  assert.deepEqual(growthFromDraft({ ...draft, revenue: "4.505" }), {});
});

test("tags round-trip, and the body says the same in words", () => {
  const numbers = { users: 310, revenue: { amount: 420, currency: "EUR" } };
  const tags = growthTags(numbers);
  assert.deepEqual(tags, [
    ["growth", "users", "310"],
    ["growth", "revenue", "420", "EUR"],
  ]);
  assert.deepEqual(parseGrowth(tags), numbers);
  assert.equal(growthBody(numbers), "Users: 310\nRevenue last month: €420");
});

test("parsing is strict: bad numbers and unknown currencies are skipped, the first tag of each kind wins", () => {
  assert.equal(parseGrowth([["growth", "users", "lots"]]), null);
  assert.equal(parseGrowth([["growth", "revenue", "5", "BTC"]]), null);
  assert.equal(parseGrowth([["growth", "users", "1e9"]]), null);
  assert.deepEqual(
    parseGrowth([
      ["growth", "users", "10"],
      ["growth", "users", "999"],
    ]),
    { users: 10 },
  );
  assert.equal(parseGrowth([["update-part", "done", "x"]]), null);
});

test("only the team's records count, one point a day, revenue in the newest currency", () => {
  const team = new Set([FOUNDER, MEMBER]);
  const series = growthSeries(
    [
      { author: FOUNDER, createdAt: 10 * DAY, growth: { users: 100 } },
      // A second number the same day replaces the first.
      { author: FOUNDER, createdAt: 10 * DAY + 60, growth: { users: 120 } },
      { author: MEMBER, createdAt: 17 * DAY, growth: { users: 150 } },
      // Someone outside the team: never counted, whatever it says.
      { author: STRANGER, createdAt: 18 * DAY, growth: { users: 99_999 } },
      {
        author: FOUNDER,
        createdAt: 11 * DAY,
        growth: { revenue: { amount: 50, currency: "USD" } },
      },
      {
        author: FOUNDER,
        createdAt: 20 * DAY,
        growth: { revenue: { amount: 80, currency: "EUR" } },
      },
      { author: FOUNDER, createdAt: 21 * DAY },
    ],
    team,
  );
  assert.deepEqual(
    series.users.map((p) => p.value),
    [120, 150],
  );
  assert.ok(series.users.every((p) => p.source === "team"));
  assert.equal(series.currency, "EUR");
  assert.deepEqual(
    series.revenue.map((p) => p.value),
    [80],
  );
});

test("the change is always against the first number", () => {
  const at = (day) => Date.UTC(2026, 10, day) / 1000;
  const points = [
    { at: at(3), value: 240, source: "team" },
    { at: at(10), value: 400, source: "team" },
    { at: at(17), value: 310, source: "team" },
  ];
  assert.equal(
    growthChangeLine(points, String, "en-GB"),
    "Up from 240 on 3 Nov",
  );
  assert.equal(
    growthChangeLine(
      [points[1], points[2]],
      (v) => formatRevenue(v, "USD"),
      "en-GB",
    ),
    "Down from $400 on 10 Nov",
  );
  assert.equal(growthChangeLine([points[0]], String), null);
});

const point = (daysAgo, value, now = 100 * DAY) => ({
  at: now - daysAgo * DAY,
  value,
  source: "team",
});

test("the weekly rate is the newest number against the oldest in about a month, per week", () => {
  const now = 100 * DAY;
  // 100 -> 121 over two weeks is 10% a week, compounded.
  const two = weeklyGrowth([point(14, 100), point(0, 121)], now);
  assert.ok(Math.abs(two.rate - 0.1) < 1e-9);
  assert.equal(two.from.value, 100);
  // The oldest number inside the window is the base, not the one before the newest.
  const four = weeklyGrowth(
    [point(60, 1), point(28, 100), point(7, 300), point(0, 146.41)],
    now,
  );
  assert.equal(four.from.value, 100);
  assert.ok(Math.abs(four.rate - 0.1) < 1e-9);
  assert.equal(growthRateLine(four.rate), "Up 10% a week");
});

test("no weekly rate from a small base, a short gap, a stale number or a number dated ahead", () => {
  const now = 100 * DAY;
  assert.equal(weeklyGrowth([], now), null);
  assert.equal(weeklyGrowth([point(0, 500)], now), null);
  // 2 users growing to 10 is not a headline.
  assert.equal(weeklyGrowth([point(14, 9), point(0, 500)], now), null);
  assert.ok(weeklyGrowth([point(14, 10), point(0, 500)], now));
  // Less than a week apart.
  assert.equal(weeklyGrowth([point(6, 100), point(0, 500)], now), null);
  // The only earlier number is older than the window.
  assert.equal(weeklyGrowth([point(36, 100), point(0, 500)], now), null);
  // The newest number is more than two weeks old.
  assert.equal(weeklyGrowth([point(30, 100), point(15, 500)], now), null);
  // A number dated ahead of now is ignored, so it cannot be the newest.
  assert.equal(weeklyGrowth([point(6, 100), point(-1, 900)], now), null);
});

test("a week apart is seven calendar days, whatever the hour each number was posted", () => {
  const now = 100 * DAY + 12 * 3600;
  const at = (daysAgo, hour) => ({
    at: (100 - daysAgo) * DAY + hour * 3600,
    value: daysAgo === 0 ? 121 : 110,
    source: "team",
  });
  // Monday 10:00 and the next Monday 09:40: twenty minutes short of seven times 24 hours, and still a week.
  const week = weeklyGrowth(
    [at(7, 10), { ...at(0, 9), at: 100 * DAY + 9 * 3600 + 40 * 60 }],
    now,
  );
  assert.ok(week);
  assert.ok(Math.abs(week.rate - 0.1) < 1e-9);
  // Six calendar days is not a week, even at 23:59 against 00:01.
  assert.equal(
    weeklyGrowth(
      [
        { at: 94 * DAY + 60, value: 110, source: "team" },
        { at: 100 * DAY + 60, value: 121, source: "team" },
      ],
      now,
    ),
    null,
  );
});

test("the edges of the window: 7 and 35 days count, 36 does not; 14 days old is fresh, 15 is not", () => {
  const now = 100 * DAY;
  assert.ok(weeklyGrowth([point(7, 100), point(0, 200)], now));
  assert.ok(weeklyGrowth([point(35, 100), point(0, 200)], now));
  assert.equal(weeklyGrowth([point(36, 100), point(0, 200)], now), null);
  assert.ok(weeklyGrowth([point(28, 100), point(14, 200)], now));
  assert.equal(weeklyGrowth([point(29, 100), point(15, 200)], now), null);
});

test("a first number too small to start from does not hide a fair rate from a later one", () => {
  const now = 100 * DAY;
  // 8, 40, 90, 150 over four weekly updates: 40 three weeks ago is the base, not the 8.
  const grown = weeklyGrowth(
    [point(28, 8), point(21, 40), point(14, 90), point(0, 150)],
    now,
  );
  assert.equal(grown.from.value, 40);
  assert.ok(Math.abs(grown.rate - ((150 / 40) ** (1 / 3) - 1)) < 1e-9);
  // Nothing big enough a week or more back: still no rate.
  assert.equal(
    weeklyGrowth([point(28, 8), point(3, 40), point(0, 150)], now),
    null,
  );
});

test("a rate past doubling a week is not told apart: it says more than 100% and ranks as 100%", () => {
  const now = 100 * DAY;
  const wild = weeklyGrowth([point(7, 10), point(0, 9_999_999_999)], now);
  assert.equal(growthRateLine(wild.rate), "Up more than 100% a week");
  assert.equal(rankedGrowthRate(wild.rate), 1);
  assert.equal(growthRateLine(1), "Up 100% a week");
  assert.equal(rankedGrowthRate(0.4), 0.4);
  assert.equal(rankedGrowthRate(-0.4), -0.4);
});

test("the rate line says up, down or steady in whole percents", () => {
  assert.equal(growthRateLine(0.074), "Up 7% a week");
  assert.equal(growthRateLine(-0.031), "Down 3% a week");
  assert.equal(growthRateLine(0.004), "Steady");
  assert.equal(growthRateLine(-0.004), "Steady");
});
