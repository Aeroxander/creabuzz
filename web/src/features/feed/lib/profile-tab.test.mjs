import assert from "node:assert/strict";
import test from "node:test";

import { defaultProfileTab, tabFromHash } from "./profile-tab.ts";

test("every profile opens on Posts, a founder's record included", () => {
  assert.equal(defaultProfileTab(), "posts");
});

test("an address that names a tab names it, and anything else names none", () => {
  assert.equal(tabFromHash("#record"), "record");
  assert.equal(tabFromHash("posts"), "posts");
  assert.equal(tabFromHash("#nonsense"), null);
  assert.equal(tabFromHash(""), null);
});
