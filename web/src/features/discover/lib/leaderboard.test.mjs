import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parseNumbers } from "@creaton/core/pot/record/numbers.ts";

import {
  boardOrder,
  boardTabs,
  isRealUpdate,
  keptWords,
  projectScore,
  streakWords,
  usersWords,
} from "./leaderboard.ts";

const DAY = 86_400;
const WEEK = 7 * DAY;
// A Wednesday noon (UTC), so "this week" and "last week" are whole weeks away from the edges.
const NOW = 1_800_000_000 - (1_800_000_000 % WEEK) + 6 * DAY + DAY / 2;
const F = "f".repeat(64);
const MATE = "a".repeat(64);
const STRANGER = "c".repeat(64);
const project = {
  coordinate: `37001:${F}:nebula`,
  founder: F,
  team: new Set([F, MATE]),
  startedAt: NOW - 20 * WEEK,
};
let n = 0;
const up = (author, at, over = {}) => {
  n += 1;
  return {
    id: `u${n}`.padEnd(64, "0"),
    author,
    createdAt: at,
    weekly: true,
    ...over,
  };
};
const score = (updates, found = new Set(), p = project) =>
  projectScore(p, updates, found, NOW);

test("a streak is weeks in a row with an update from the project's own people", () => {
  const three = [up(F, NOW - DAY), up(MATE, NOW - WEEK), up(F, NOW - 2 * WEEK)];
  assert.equal(score(three).streak, 3);
  // A gap ends it; ten updates in one week are one week.
  assert.equal(score([up(F, NOW - DAY), up(F, NOW - 3 * WEEK)]).streak, 1);
  assert.equal(
    score(Array.from({ length: 10 }, (_, i) => up(F, NOW - i * 60))).streak,
    1,
  );
  // A stranger's record about the project earns nothing.
  assert.equal(score([up(STRANGER, NOW - DAY)]).streak, 0);
  assert.equal(streakWords(3), "3 weeks in a row");
  assert.equal(streakWords(1), "Posted this week");
  assert.equal(streakWords(0), null);
});

test("a record dated ahead, or from before the project was first published, cannot earn a streak", () => {
  // Dated next week and the week after: not counted, however the founder signs them.
  assert.equal(score([up(F, NOW + WEEK), up(F, NOW + 2 * WEEK)]).streak, 0);
  assert.equal(score([up(F, NOW + 600)]).streak, 0);
  // A project first published three days ago with "updates" dated across the six weeks before it.
  const young = { ...project, startedAt: NOW - 3 * DAY };
  const backdated = [
    up(F, NOW - DAY),
    ...Array.from({ length: 6 }, (_, i) => up(F, NOW - (i + 1) * WEEK)),
  ];
  assert.equal(score(backdated, new Set(), young).streak, 1);
  assert.equal(score(backdated, new Set(), young).days, 1);
});

test("kept promises are the founder's answers, counted as kept of answered", () => {
  const first = up(F, NOW - 2 * WEEK, {
    promises: [
      { index: 0, text: "A" },
      { index: 1, text: "B" },
      { index: 2, text: "C" },
    ],
  });
  const second = up(F, NOW - WEEK, {
    marks: [
      { promiseId: `${first.id}:0`, state: "done", note: "" },
      { promiseId: `${first.id}:1`, state: "not-done", note: "" },
    ],
  });
  // A team member cannot answer the founder's promises.
  const mates = up(MATE, NOW - DAY, {
    marks: [{ promiseId: `${first.id}:2`, state: "done", note: "" }],
  });
  const got = score([first, second, mates]);
  assert.equal(got.kept, 1);
  assert.equal(got.answered, 2);
  assert.equal(keptWords(got), "1 of 2 promises kept");
  assert.equal(keptWords({ kept: 0, answered: 0 }), null);
  assert.equal(keptWords({ kept: 1, answered: 1 }), "1 of 1 promise kept");
});

test("open help is the requests the team has not marked as found", () => {
  const a = up(F, NOW - 2 * DAY, { asks: true });
  const b = up(MATE, NOW - DAY, { asks: true });
  assert.equal(score([a, b]).openHelp, 2);
  const closed = score([a, b], new Set([b.id]));
  assert.equal(closed.openHelp, 1);
  assert.equal(closed.askedAt, a.createdAt);
});

test("each tab lists and orders by its own measure, and saving a record again moves nothing", () => {
  const s = (coordinate, over) => ({
    coordinate,
    streak: 0,
    kept: 0,
    answered: 0,
    missed: 0,
    unanswered: 0,
    rankStreak: 0,
    lastRealAt: 0,
    line: "",
    openHelp: 0,
    askedAt: 0,
    days: 0,
    startedAt: 0,
    ...over,
  });
  const scores = [
    s("a", { days: 2, streak: 5, kept: 3, answered: 5, startedAt: 10 }),
    s("b", { days: 5, streak: 1, kept: 3, answered: 3, startedAt: 30 }),
    s("c", { openHelp: 1, askedAt: 50, startedAt: 20 }),
    s("d", { openHelp: 2, askedAt: 90, days: 2, streak: 6 }),
  ];
  const ids = (tab) => boardOrder(scores, tab).map((x) => x.coordinate);
  assert.deepEqual(ids("moving"), ["b", "d", "a"]);
  assert.deepEqual(ids("new"), ["b", "c", "a", "d"]);
  // Same number kept: the one with fewer misses first.
  assert.deepEqual(ids("kept"), ["b", "a"]);
  assert.deepEqual(ids("help"), ["d", "c"]);
});

test("a record dated ahead of now adds no day, no request and no kept promise", () => {
  const ahead = [
    up(F, NOW + DAY, { asks: true }),
    up(F, NOW + 2 * DAY, { asks: true }),
  ];
  const s = score(ahead);
  assert.equal(s.days, 0);
  assert.equal(s.openHelp, 0);
  assert.equal(s.streak, 0);
  assert.equal(boardOrder([s], "moving").length, 0);
});

// A project whose founder made three promises and, a week later, answered them as given, with a weekly update in each of
// the weeks around them.
function answered(states, extra = []) {
  const first = up(F, NOW - 3 * WEEK, {
    promises: states.map((_, index) => ({ index, text: `P${index}` })),
  });
  const second = up(F, NOW - 2 * WEEK, {
    marks: states.map((state, index) => ({
      promiseId: `${first.id}:${index}`,
      state,
      note: "",
    })),
  });
  return [
    first,
    second,
    up(F, NOW - WEEK, { line: "Shipped the signup page this week." }),
    up(F, NOW - DAY, { line: "Fixed the login bug and wrote it up." }),
    ...extra,
  ];
}

test("a run of weeks ranks only when it is paired with answered promises, kept at least as often as missed", () => {
  // Four weeks in a row, two answered and both kept: the run counts.
  const good = score(answered(["done", "done"]));
  assert.equal(good.streak, 4);
  assert.equal(good.rankStreak, 4);
  // The same four weeks with one promise answered: a run with almost no record behind it ranks as none.
  assert.equal(score(answered(["done"])).streak, 4);
  assert.equal(score(answered(["done"])).rankStreak, 0);
  // Posting every week and answering nothing.
  const quiet = Array.from({ length: 6 }, (_, i) =>
    up(F, NOW - i * WEEK - 60, { line: "Still working on it all." }),
  );
  assert.equal(score(quiet).streak, 6);
  assert.equal(score(quiet).rankStreak, 0);
  // More missed than kept: the run is real but does not rank.
  const bad = score(answered(["done", "not-done", "not-done"]));
  assert.equal(bad.streak, 4);
  assert.equal(bad.missed, 2);
  assert.equal(bad.rankStreak, 0);
  // Promises a later update left unanswered count against the run as well.
  const left = answered(["done", "done"]);
  left[0].promises.push({ index: 2, text: "P2" });
  assert.equal(score(left).unanswered, 1);
  assert.equal(score(left).rankStreak, 4);
  left[0].promises.push({ index: 3, text: "P3" }, { index: 4, text: "P4" });
  assert.equal(score(left).unanswered, 3);
  assert.equal(score(left).rankStreak, 0);
});

test("only a weekly update that says something is real, and a bare one cannot place a project", () => {
  assert.equal(isRealUpdate(up(F, NOW, { line: "Done." })), false);
  assert.equal(isRealUpdate(up(F, NOW, {})), false);
  assert.equal(
    isRealUpdate(up(F, NOW, { line: "Shipped the signup page this week." })),
    true,
  );
  assert.equal(
    isRealUpdate(up(F, NOW, { promises: [{ index: 0, text: "A" }] })),
    true,
  );
  assert.equal(
    isRealUpdate(
      up(F, NOW, {
        marks: [{ promiseId: `${"a".repeat(64)}:0`, state: "done" }],
      }),
    ),
    true,
  );
  // Not weekly: a help request or a free post is not a weekly update.
  assert.equal(
    isRealUpdate(
      up(F, NOW, { weekly: false, line: "Shipped the signup page this week." }),
    ),
    false,
  );
  const trivial = score([up(F, NOW - DAY, { line: "ok" })]);
  assert.equal(trivial.lastRealAt, 0);
  const said = up(F, NOW - 2 * DAY, { line: "Shipped the signup page today." });
  assert.equal(
    score([said, up(F, NOW - DAY, { line: "ok" })]).lastRealAt,
    said.createdAt,
  );
});

test("a card's line is the stored one line of the newest weekly update, and a stranger's never shows", () => {
  const older = up(F, NOW - 2 * DAY, { line: "Older words." });
  const newer = up(MATE, NOW - DAY, { line: "  Newer words from the team.  " });
  const stranger = up(STRANGER, NOW - 60, { line: "Buy my coin now." });
  const ahead = up(F, NOW + DAY, { line: "From the future." });
  const free = up(F, NOW - 30, { weekly: false, line: "A free post." });
  assert.equal(
    score([older, newer, stranger, ahead, free]).line,
    "Newer words from the team.",
  );
  assert.equal(score([up(F, NOW - DAY)]).line, "");
});

test("Most reliable: paired run first, then kept, then fewer misses, then the newest real update; money has no place in it", () => {
  const s = (coordinate, over) => ({
    coordinate,
    streak: 0,
    kept: 0,
    answered: 0,
    missed: 0,
    unanswered: 0,
    rankStreak: 0,
    lastRealAt: 100,
    line: "",
    openHelp: 0,
    askedAt: 0,
    days: 0,
    startedAt: 0,
    ...over,
  });
  const scores = [
    // Posts every week for ten weeks and answers nothing: ranks on recency alone.
    s("gamer", { streak: 10, lastRealAt: 900 }),
    s("long", {
      streak: 6,
      rankStreak: 6,
      kept: 4,
      answered: 5,
      missed: 1,
      lastRealAt: 200,
    }),
    s("longer", {
      streak: 6,
      rankStreak: 6,
      kept: 5,
      answered: 5,
      lastRealAt: 150,
    }),
    s("longest", {
      streak: 8,
      rankStreak: 8,
      kept: 2,
      answered: 2,
      lastRealAt: 120,
    }),
    // Same run and kept as "long", one fewer miss.
    s("tidy", {
      streak: 6,
      rankStreak: 6,
      kept: 4,
      answered: 4,
      lastRealAt: 100,
    }),
    // Same everything as "tidy", newer.
    s("tidy-new", {
      streak: 6,
      rankStreak: 6,
      kept: 4,
      answered: 4,
      lastRealAt: 300,
    }),
    s("new-real", { lastRealAt: 800 }),
    // No real update: not in the list at all.
    s("empty", { streak: 5, lastRealAt: 0 }),
  ];
  assert.deepEqual(
    boardOrder(scores, "reliable").map((x) => x.coordinate),
    ["longest", "longer", "tidy-new", "tidy", "long", "gamer", "new-real"],
  );
});

test("Growing: only a live project's own numbers, fastest weekly growth first, and a rate needs a fair base", () => {
  const live = (id) => ({
    ...project,
    coordinate: `37001:${F}:${id}`,
    live: true,
  });
  const users = (author, at, count) =>
    up(author, at, { weekly: false, growth: { users: count } });
  // 100 -> 121 over two weeks is 10% a week; 1,000 -> 1,040 over four weeks is about 1%.
  const fast = projectScore(
    live("fast"),
    [users(F, NOW - 15 * DAY, 100), users(MATE, NOW - DAY, 121)],
    new Set(),
    NOW,
  );
  const big = projectScore(
    live("big"),
    [users(F, NOW - 29 * DAY, 1000), users(F, NOW - DAY, 1040)],
    new Set(),
    NOW,
  );
  // One number, or a start from under ten users, gives a number and no rate.
  const single = projectScore(
    live("single"),
    [users(F, NOW - DAY, 5000)],
    new Set(),
    NOW,
  );
  const tiny = projectScore(
    live("tiny"),
    [users(F, NOW - 15 * DAY, 2), users(F, NOW - DAY, 40)],
    new Set(),
    NOW,
  );
  // A project still being built, and a stranger's number about a live one, show nothing.
  const building = projectScore(
    { ...project, coordinate: `37001:${F}:building` },
    [users(F, NOW - 15 * DAY, 100), users(F, NOW - DAY, 900)],
    new Set(),
    NOW,
  );
  const forged = projectScore(
    live("forged"),
    [users(STRANGER, NOW - 15 * DAY, 100), users(STRANGER, NOW - DAY, 900)],
    new Set(),
    NOW,
  );
  assert.ok(Math.abs(fast.usersRate - 0.1) < 1e-9);
  assert.equal(fast.users, 121);
  assert.ok(big.usersRate > 0.009 && big.usersRate < 0.011);
  assert.equal(single.users, 5000);
  assert.equal(single.usersRate, null);
  assert.equal(tiny.usersRate, null);
  assert.equal(building.users, null);
  assert.equal(forged.users, null);
  const all = [forged, building, tiny, single, big, fast];
  assert.deepEqual(
    boardOrder(all, "growing").map((s) => s.coordinate.split(":")[2]),
    ["fast", "big", "single", "tiny"],
  );
  // The order does not depend on the order the scores arrive in.
  assert.deepEqual(
    boardOrder([...all].reverse(), "growing").map((s) => s.coordinate),
    boardOrder(all, "growing").map((s) => s.coordinate),
  );
  // Numbers place a project nowhere else: "Most reliable" has none of these.
  assert.deepEqual(boardOrder(all, "reliable"), []);
  assert.equal(usersWords(1), "1 user");
  assert.equal(usersWords(1234), "1,234 users");
  assert.equal(usersWords(null), null);
});

test("Growing: growing projects first, then no rate or steady, then shrinking; nothing ranks past doubling a week", () => {
  const live = (id) => ({
    ...project,
    coordinate: `37001:${F}:${id}`,
    live: true,
  });
  const users = (at, count) =>
    up(F, at, { weekly: false, growth: { users: count } });
  const of = (id, numbers) => projectScore(live(id), numbers, new Set(), NOW);
  const shrinking = of("shrinking", [
    users(NOW - 15 * DAY, 1000),
    users(NOW - DAY, 400),
  ]);
  const fresh = of("fresh", [users(NOW - DAY, 5000)]);
  const steady = of("steady", [
    users(NOW - 15 * DAY, 9000),
    users(NOW - DAY, 9010),
  ]);
  const slow = of("slow", [users(NOW - 15 * DAY, 100), users(NOW - DAY, 104)]);
  // Two typed claims far past doubling a week: neither outranks the other by its rate, only by users.
  const wild = of("wild", [
    users(NOW - 8 * DAY, 10),
    users(NOW - DAY, 9_999_999_999),
  ]);
  const wilder = of("wilder", [
    users(NOW - 8 * DAY, 10),
    users(NOW - DAY, 50_000),
  ]);
  assert.ok(shrinking.usersRate < 0);
  assert.ok(wild.usersRate > wilder.usersRate && wilder.usersRate > 1);
  assert.deepEqual(
    boardOrder([shrinking, fresh, steady, slow, wilder, wild], "growing").map(
      (s) => s.coordinate.split(":")[2],
    ),
    ["wild", "wilder", "slow", "steady", "fresh", "shrinking"],
  );
});

test("Growing: a number older than seven weeks is not shown, and says nothing about now", () => {
  const p = { ...project, live: true };
  const old = up(F, NOW - 50 * DAY, { weekly: false, growth: { users: 5000 } });
  const s = projectScore(p, [old], new Set(), NOW);
  assert.equal(s.users, null);
  assert.deepEqual(boardOrder([s], "growing"), []);
  const kept = projectScore(
    p,
    [up(F, NOW - 48 * DAY, { weekly: false, growth: { users: 5000 } })],
    new Set(),
    NOW,
  );
  assert.equal(kept.users, 5000);
});

test("Growing: numbers come from their own read, and a read that is not whole gives numbers and no rate", () => {
  const p = { ...project, live: true };
  const users = (at, count) =>
    up(F, at, { weekly: false, growth: { users: count } });
  // The main read holds only the two newest numbers (100 -> 200); the numbers' read also holds the one from four
  // weeks ago (500), so the project is shrinking, not doubling.
  const main = [users(NOW - 8 * DAY, 100), users(NOW - DAY, 200)];
  const all = [users(NOW - 29 * DAY, 500), ...main];
  const fromMain = projectScore(p, main, new Set(), NOW);
  assert.ok(fromMain.usersRate > 0.9);
  const fromNumbers = projectScore(p, main, new Set(), NOW, {
    updates: all,
    whole: true,
  });
  assert.ok(fromNumbers.usersRate < 0);
  assert.equal(fromNumbers.users, 200);
  // The main read's own copies are not used once the numbers' read is given, even when it is empty.
  const none = projectScore(p, main, new Set(), NOW, {
    updates: [],
    whole: true,
  });
  assert.equal(none.users, null);
  const partial = projectScore(p, main, new Set(), NOW, {
    updates: all,
    whole: false,
  });
  assert.equal(partial.users, 200);
  assert.equal(partial.usersRate, null);
  // A stranger's number in the numbers' read counts for nothing.
  const forged = projectScore(p, [], new Set(), NOW, {
    updates: [
      up(STRANGER, NOW - DAY, { weekly: false, growth: { users: 900 } }),
    ],
    whole: true,
  });
  assert.equal(forged.users, null);
});

test("Growing: revenue is shown in the team's currency and never ranks", () => {
  const p = { ...project, live: true };
  const s = projectScore(
    p,
    [
      up(F, NOW - DAY, {
        growth: { users: 50, revenue: { amount: 900, currency: "EUR" } },
      }),
    ],
    new Set(),
    NOW,
  );
  assert.deepEqual(s.revenue, { amount: 900, currency: "EUR" });
  const rich = {
    ...s,
    coordinate: "37001:x:rich",
    users: 10,
    revenue: { amount: 9e9, currency: "USD" },
  };
  assert.equal(boardOrder([rich, s], "growing")[0].coordinate, s.coordinate);
});

// --- Most backed -------------------------------------------------------------------------------------------------

const EXAMPLE = JSON.parse(
  readFileSync(
    new URL(
      "../../../../../docs/next-version/record-v2-example.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const SERVER = "e2".repeat(32);
const RECORD_NOW = EXAMPLE.builtAt + 60;
const OUTSIDER = (i) => `0x${(0xa000 + i).toString(16).padStart(40, "0")}`;

/** A project's pot record, read by the production parser: the example under its own key, with these backers' Shares. */
const potRecord = (name, backerShares, patch = () => {}) => {
  const content = structuredClone(EXAMPLE);
  content.key = `0x${name.charCodeAt(0).toString(16).padStart(64, "0")}`;
  content.holders = backerShares.map((shares, i) => ({
    account: OUTSIDER(i),
    shares: shares.toString(),
    teamShares: "0",
  }));
  content.holderCount = backerShares.length;
  content.truncated = false;
  content.shares.backers = backerShares
    .reduce((sum, s) => sum + s, 0n)
    .toString();
  patch(content);
  const parsed = parseNumbers(
    {
      id: "0".repeat(64),
      pubkey: SERVER,
      kind: 39009,
      created_at: 1_000,
      tags: [["d", content.key]],
      content: JSON.stringify(content),
    },
    SERVER,
  );
  assert.ok(parsed && !parsed.removed, "the example parses");
  return parsed;
};

const blank = (coordinate) => ({
  coordinate,
  streak: 0,
  kept: 0,
  answered: 0,
  missed: 0,
  unanswered: 0,
  rankStreak: 0,
  lastRealAt: 0,
  line: "",
  openHelp: 0,
  askedAt: 0,
  days: 0,
  startedAt: 0,
  users: null,
  usersRate: null,
  revenue: null,
});

const SHARE = 10n ** 18n;

test("Most backed: different backers first, then money; a project with no pot is left out, not ranked last", () => {
  const records = new Map([
    // Five small backers.
    [
      "many",
      potRecord(
        "m",
        [1n, 1n, 1n, 1n, 1n].map((x) => x * SHARE),
      ),
    ],
    // One very big backer: never above many small ones.
    ["whale", potRecord("w", [1_000_000n * SHARE])],
    // Two backers holding more than the next two.
    ["twoBig", potRecord("t", [500n * SHARE, 500n * SHARE])],
    ["twoSmall", potRecord("s", [2n * SHARE, 2n * SHARE])],
  ]);
  const scores = ["none", "whale", "twoSmall", "many", "twoBig"].map(blank);
  const ids = boardOrder(scores, "backed", { records, now: RECORD_NOW }).map(
    (s) => s.coordinate,
  );
  assert.deepEqual(ids, ["many", "twoBig", "twoSmall", "whale"]);
  // Without the pots read, the tab lists nothing rather than a guess.
  assert.deepEqual(boardOrder(scores, "backed"), []);
});

test("Most backed leaves out a record older than a day, and does not count the project's own people", () => {
  const founder = EXAMPLE.founder;
  const records = new Map([
    // The founder holds three backer Shares of their own: they are not a backer.
    [
      "own",
      potRecord("o", [SHARE, SHARE], (c) => {
        c.holders.push({
          account: founder,
          shares: (3n * SHARE).toString(),
          teamShares: "0",
        });
        c.holderCount += 1;
        c.shares.backers = (5n * SHARE).toString();
      }),
    ],
    ["three", potRecord("h", [SHARE, SHARE, SHARE])],
    ["old", potRecord("d", [SHARE, SHARE, SHARE, SHARE])],
  ]);
  const scores = ["own", "three", "old"].map(blank);
  const later = RECORD_NOW;
  // "old" is the only one built two days before the others.
  const old = records.get("old");
  records.set("old", { ...old, builtAt: old.builtAt - 2 * DAY });
  assert.deepEqual(
    boardOrder(scores, "backed", { records, now: later }).map(
      (s) => s.coordinate,
    ),
    ["three", "own"],
  );
});

test("the Most backed tab is offered only where projects' money is shown", () => {
  assert.deepEqual(
    boardTabs(true).map((t) => t.id),
    ["reliable", "growing", "backed", "moving", "new", "kept", "help"],
  );
  assert.equal(
    boardTabs(false).some((t) => t.id === "backed"),
    false,
  );
  assert.equal(boardTabs(false)[0].id, "reliable");
});
