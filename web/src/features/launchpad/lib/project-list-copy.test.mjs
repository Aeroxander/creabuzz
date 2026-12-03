import assert from "node:assert/strict";
import { test } from "node:test";

import {
  listingToggleLabel,
  listLink,
  openCardLabel,
} from "./project-list-copy.ts";

test("every project's back link goes to Projects, as the top bar calls it, in every build", () => {
  assert.deepEqual(listLink(), { to: "/discover", label: "Projects" });
});

test("a card opens a project, and says View launch only for a sale", () => {
  assert.equal(
    openCardLabel({ contributor: false, raises: false }),
    "Open project",
  );
  assert.equal(
    openCardLabel({ contributor: true, raises: true }),
    "Open project",
  );
  assert.equal(
    openCardLabel({ contributor: false, raises: true }),
    "View launch",
  );
});

test("the listing button names the action, not the state the line above it already says", () => {
  assert.equal(listingToggleLabel(false), "Take it off the lists");
  assert.equal(listingToggleLabel(true), "List this project");
});
