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
  growthSeries,
  growthTags,
  parseGrowth,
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
