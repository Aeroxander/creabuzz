import assert from "node:assert/strict";
import { test } from "node:test";

import {
  NUMBERS_PAGE,
  NUMBERS_PAGES,
  readBoardNumbers,
} from "./board-numbers.ts";

const DAY = 86_400;
const NOW = 1_800_000_000;
const TEAM = "a".repeat(64);
const input = {
  kind: 47003,
  authors: [TEAM],
  coordinates: ["37001:f:one"],
  now: NOW,
};

/** A server holding `count` records one second apart, newest first, that answers a filter the way the real one does. */
function server(count, { author = TEAM } = {}) {
  const all = Array.from({ length: count }, (_, i) => ({
    id: `e${i}`,
    pubkey: author,
    created_at: NOW - i,
  }));
  const asked = [];
  const query = async (filter) => {
    asked.push(filter);
    return all
      .filter(
        (e) =>
          e.created_at >= filter.since &&
          (filter.until === undefined || e.created_at <= filter.until),
      )
      .slice(0, filter.limit);
  };
  return { query, asked };
}

test("a short record is read whole in one page, over the seven weeks a rate can use", async () => {
  const { query, asked } = server(12);
  const read = await readBoardNumbers(query, input);
  assert.equal(read.whole, true);
  assert.equal(read.events.length, 12);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].since, NOW - 49 * DAY);
  assert.equal(asked[0].limit, NUMBERS_PAGE);
  assert.deepEqual(asked[0].kinds, [47003]);
  assert.deepEqual(asked[0]["#a"], ["37001:f:one"]);
});

test("a record longer than a page is read page by page until the server has no more, each record once", async () => {
  const { query, asked } = server(NUMBERS_PAGE + 300);
  const read = await readBoardNumbers(query, input);
  assert.equal(read.whole, true);
  assert.equal(read.events.length, NUMBERS_PAGE + 300);
  assert.equal(new Set(read.events.map((e) => e.id)).size, NUMBERS_PAGE + 300);
  assert.equal(asked.length, 2);
  // The second page starts at the oldest record of the first.
  assert.equal(asked[1].until, NOW - (NUMBERS_PAGE - 1));
});

test("a record too long for the pages allowed stops and says it is not whole", async () => {
  const { query, asked } = server(NUMBERS_PAGE * NUMBERS_PAGES + 50);
  const read = await readBoardNumbers(query, input);
  assert.equal(read.whole, false);
  assert.equal(asked.length, NUMBERS_PAGES);
  // Exactly the pages allowed, and the server still had one more page: also not whole.
  const exact = await readBoardNumbers(
    server(NUMBERS_PAGE * NUMBERS_PAGES).query,
    input,
  );
  assert.equal(exact.whole, false);
});

test("a full page of records from the same second cannot be read past, and says so", async () => {
  const same = Array.from({ length: NUMBERS_PAGE + 10 }, (_, i) => ({
    id: `s${i}`,
    pubkey: TEAM,
    created_at: NOW,
  }));
  let calls = 0;
  const read = await readBoardNumbers(async (filter) => {
    calls += 1;
    return same.slice(0, filter.limit);
  }, input);
  assert.equal(read.whole, false);
  assert.equal(calls, 2);
  assert.equal(read.events.length, NUMBERS_PAGE);
});

test("a record signed by an account that was not asked for is dropped", async () => {
  const { query } = server(5, { author: "c".repeat(64) });
  const read = await readBoardNumbers(query, input);
  assert.deepEqual(read.events, []);
  assert.equal(read.whole, true);
});
