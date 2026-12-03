import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The Overview must not say "No work is under way yet" while the project's own tasks (the Tasks card on the same page)
 * are still being read or have failed. The rendered condition is pinned in the component's source: the node runner
 * cannot mount the card, and the mocked browser suite does not hold a slow task read for long enough to see it.
 */

const source = readFileSync(
  fileURLToPath(new URL("./ProjectDeliveryOverview.tsx", import.meta.url)),
  "utf8",
);

test("'No work is under way yet' waits for the project's own tasks to have loaded", () => {
  const from = source.indexOf("tasks.isSuccess &&");
  assert.notEqual(from, -1, "missing the team-work success check");
  const to = source.indexOf("No work is under way yet", from);
  assert.notEqual(to, -1, "missing the no-work line");
  const condition = source.slice(from, to);
  assert.match(condition, /ownTasks\.tasks !== null/);
  assert.match(condition, /ownOpen === 0/);
});
