import assert from "node:assert/strict";
import test from "node:test";

import { failureShown, focusLost } from "./read-failure.ts";

const DOWN = new Error("header not found");
const read = (patch = {}) => ({
  key: '["pot","holding","0xt","0xa"]',
  isError: false,
  error: null,
  isFetching: false,
  ...patch,
});

test("a failed read is shown", () => {
  assert.deepEqual(failureShown(null, read({ isError: true, error: DOWN })), {
    key: read().key,
    error: DOWN,
  });
});

test("asked again after it failed: the failure stays on screen while the read runs", () => {
  const shown = failureShown(null, read({ isError: true, error: DOWN }));
  // React Query has dropped the error: no answer, no error, fetching.
  assert.equal(failureShown(shown, read({ isFetching: true })), shown);
});

test("the read asked again failed again: the new failure is shown", () => {
  const shown = failureShown(null, read({ isError: true, error: DOWN }));
  const again = new Error("still down");
  assert.deepEqual(failureShown(shown, read({ isError: true, error: again })), {
    key: read().key,
    error: again,
  });
});

test("the read asked again answered: the failure goes", () => {
  const shown = failureShown(null, read({ isError: true, error: DOWN }));
  assert.equal(failureShown(shown, read()), null);
});

test("a read for another key starts afresh: an old account's failure is not kept while the new one is read", () => {
  const shown = failureShown(null, read({ isError: true, error: DOWN }));
  assert.equal(
    failureShown(
      shown,
      read({ key: '["pot","holding","0xt","0xb"]', isFetching: true }),
    ),
    null,
  );
});

test("a first read that is running shows no failure", () => {
  assert.equal(failureShown(null, read({ isFetching: true })), null);
});

test("focus is lost when it is on nothing, the page or a dialog itself, not on a control", () => {
  const body = { getAttribute: () => null };
  const dialog = { getAttribute: (n) => (n === "role" ? "alertdialog" : null) };
  const button = { getAttribute: () => null };
  assert.equal(focusLost(null, body), true);
  assert.equal(focusLost(body, body), true);
  assert.equal(focusLost(dialog, body), true);
  assert.equal(focusLost(button, body), false);
});
