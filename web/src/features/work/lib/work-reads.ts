/**
 * What each lane may say about its own read. A lane that has not been read says so, and one whose read failed or hit its
 * limit says that: none of them is drawn as an empty lane, which would read as "there is nothing".
 *
 * Pure and alias-free: `work-reads.test.mjs` drives it under `node --test`.
 */

import type { LaneId } from "./work-board.ts";

export type LaneRead =
  | { kind: "loading" }
  | { kind: "ready" }
  /** The read failed: `reason` says which, so the lane can say it and offer a retry. */
  | { kind: "failed"; reason: "projects" | "check" | "tasks" }
  /** The read hit its limit: which requests are open cannot be said. */
  | { kind: "unknown" };

export function laneReads(input: {
  signedIn: boolean;
  /** The list of projects could not be read at all. */
  projectsFailed: boolean;
  projectsLoading: boolean;
  /** How many requests were found to check, and whether the check of which are open has answered. */
  candidates: number;
  openKnown: boolean;
  openFailed: boolean;
  openCut: boolean;
  /** The tasks of the chosen scope were read. */
  tasksReady: boolean;
  tasksFailed: boolean;
}): Record<LaneId, LaneRead> {
  const open: LaneRead = input.projectsFailed
    ? { kind: "failed", reason: "projects" }
    : input.openFailed
      ? { kind: "failed", reason: "check" }
      : input.openCut
        ? { kind: "unknown" }
        : input.projectsLoading || (input.candidates > 0 && !input.openKnown)
          ? { kind: "loading" }
          : { kind: "ready" };
  const tasks: LaneRead = !input.signedIn
    ? { kind: "ready" }
    : input.tasksFailed
      ? { kind: "failed", reason: "tasks" }
      : input.tasksReady
        ? { kind: "ready" }
        : { kind: "loading" };
  return { open, accept: tasks, doing: tasks, review: tasks, done: tasks };
}
