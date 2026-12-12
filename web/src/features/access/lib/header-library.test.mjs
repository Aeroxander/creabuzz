// The buyer's library of locks: kept per plan and period, replaced, bounded, and never a thrown error.
// Run with: node --experimental-strip-types --test src/features/access/lib/header-library.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  LONGEST_HEADER,
  MOST_HEADERS,
  saveHeader,
  savedCount,
  savedHeader,
} from "./header-library.ts";

const memory = (start = null) => {
  let text = start;
  return {
    read: () => text,
    write: (value) => {
      text = value;
    },
    get text() {
      return text;
    },
  };
};
const PLAN = "ab".repeat(32);
const sealed = (n = 1) => ({
  header: `aGVhZGVy${n}`.replace(/\d/g, "A"),
  box: "Ym94",
});

test("a lock is kept under its plan and period and found again, for the same plan in any letter case", () => {
  const store = memory();
  assert.equal(savedHeader(store, PLAN, 0x8000_0003), null);
  assert.equal(saveHeader(store, PLAN, 0x8000_0003, sealed()), true);
  assert.deepEqual(
    savedHeader(store, PLAN.toUpperCase(), 0x8000_0003),
    sealed(),
  );
  assert.equal(savedHeader(store, PLAN, 0x8000_0004), null);
});

test("a second lock for the same plan and period replaces the first and does not add one", () => {
  const store = memory();
  saveHeader(store, PLAN, 3, { header: "AAAA", box: "BBBB" });
  saveHeader(store, PLAN, 3, { header: "CCCC", box: "DDDD" });
  assert.equal(savedCount(store), 1);
  assert.equal(savedHeader(store, PLAN, 3).header, "CCCC");
});

test("the library is bounded: the oldest lock goes when it is full", () => {
  const store = memory();
  for (let i = 0; i < MOST_HEADERS + 3; i += 1)
    saveHeader(store, PLAN, i, { header: "AAAA", box: "BBBB" });
  assert.equal(savedCount(store), MOST_HEADERS);
  assert.equal(savedHeader(store, PLAN, 0), null);
  assert.notEqual(savedHeader(store, PLAN, MOST_HEADERS + 2), null);
});

test("what is not a header and a box is never kept, and a library that cannot be read is empty", () => {
  const store = memory();
  for (const bad of [
    { header: "", box: "Ym94" },
    { header: "not base64!", box: "Ym94" },
    { header: "A".repeat(LONGEST_HEADER + 1), box: "Ym94" },
    { header: "AAAA" },
    null,
  ])
    assert.equal(saveHeader(store, PLAN, 1, bad), false);
  assert.equal(store.text, null);
  for (const text of ["{", "42", '[["x",{"header":1,"box":2}]]'])
    assert.equal(savedHeader(memory(text), PLAN, 1), null);
});

test("storage that refuses to write is a false answer, never a throw", () => {
  const full = {
    read: () => null,
    write: () => {
      throw new Error("quota");
    },
  };
  assert.equal(
    saveHeader(full, PLAN, 1, { header: "AAAA", box: "BBBB" }),
    false,
  );
});
