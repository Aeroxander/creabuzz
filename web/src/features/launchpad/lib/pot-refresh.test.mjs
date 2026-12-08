import assert from "node:assert/strict";
import test from "node:test";

import { lookAgainEvery, readAgainEvery } from "./pot-refresh.ts";

test("a record that is not there yet is looked for soon, then less often, then not at all", () => {
  assert.equal(lookAgainEvery(0), 5_000);
  assert.equal(lookAgainEvery(29_999), 5_000);
  assert.equal(lookAgainEvery(30_000), 15_000);
  assert.equal(lookAgainEvery(119_999), 15_000);
  assert.equal(lookAgainEvery(120_000), false);
});

test("a found record is read again as often as the server rebuilds it, within limits", () => {
  assert.equal(readAgainEvery(60), 60_000);
  assert.equal(readAgainEvery(5), 15_000);
  assert.equal(readAgainEvery(3600), 300_000);
  assert.equal(readAgainEvery(Number.NaN), 300_000);
});
