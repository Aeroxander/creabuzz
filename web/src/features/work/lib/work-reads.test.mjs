import assert from "node:assert/strict";
import test from "node:test";

import { laneReads } from "./work-reads.ts";

const ready = {
  signedIn: true,
  projectsFailed: false,
  projectsLoading: false,
  candidates: 2,
  openKnown: true,
  openFailed: false,
  openCut: false,
  tasksReady: true,
  tasksFailed: false,
};

test("every lane is ready when everything was read", () => {
  const reads = laneReads(ready);
  for (const lane of Object.values(reads))
    assert.deepEqual(lane, { kind: "ready" });
});

test("a failed or cut read is said by its own lane and never as ready, and the others carry on", () => {
  assert.deepEqual(laneReads({ ...ready, openFailed: true }).open, {
    kind: "failed",
    reason: "check",
  });
  assert.deepEqual(laneReads({ ...ready, projectsFailed: true }).open, {
    kind: "failed",
    reason: "projects",
  });
  assert.deepEqual(
    laneReads({ ...ready, openCut: true, openKnown: false }).open,
    {
      kind: "unknown",
    },
  );
  const tasksFailed = laneReads({ ...ready, tasksFailed: true });
  assert.equal(tasksFailed.open.kind, "ready");
  for (const id of ["accept", "doing", "review", "done"])
    assert.deepEqual(tasksFailed[id], { kind: "failed", reason: "tasks" });
});

test("a lane still being read is loading, and requests wait for which are open", () => {
  assert.equal(laneReads({ ...ready, openKnown: false }).open.kind, "loading");
  assert.equal(
    laneReads({ ...ready, projectsLoading: true }).open.kind,
    "loading",
  );
  assert.equal(
    laneReads({ ...ready, candidates: 0, openKnown: false }).open.kind,
    "ready",
    "nothing to check: nothing to wait for",
  );
  assert.equal(
    laneReads({ ...ready, tasksReady: false }).doing.kind,
    "loading",
  );
  assert.equal(
    laneReads({ ...ready, signedIn: false, tasksReady: false }).doing.kind,
    "ready",
  );
});
