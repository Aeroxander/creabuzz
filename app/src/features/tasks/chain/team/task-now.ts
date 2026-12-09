/**
 * What the sheets that act on a task already on the network read when they open, and again right before the press (plan
 * sections 5.0, 5.5, 5.6 and 5.7): the task as the chain has it this second and the chain's own clock. Nothing here sends.
 * A task the row of the signed record showed is never carried into a press: this read is what the press is built from.
 */
import type { ChainTaskNow } from "@creaton/core/pot/pot-reads.ts";
import {
  readTaskNow,
  type TaskNow,
} from "@creaton/core/pot/claims/claim-read.ts";
import { phaseOf } from "../state";
import { changedWhileLooking } from "../words";

// Moved to `@creaton/core/pot/claims/claim-read.ts` so the web app's claim reads the same; re-exported so the old imports
// compile.
export { readTaskNow, type TaskNow };

/** Whether the task moved between what a sheet showed and what the chain says now: anything a press depends on differs. */
function movedSince(shown: ChainTaskNow, fresh: ChainTaskNow): boolean {
  return (
    shown.state !== fresh.state ||
    shown.takenBy !== fresh.takenBy ||
    shown.setAside !== fresh.setAside ||
    shown.deadline !== fresh.deadline ||
    shown.expiresAt !== fresh.expiresAt ||
    shown.payee !== fresh.payee ||
    shown.what !== fresh.what
  );
}

/**
 * The last look before a press: the sentence when the task is no longer what the sheet showed (and nothing is sent), or null
 * to go on. When a send of this very step may have landed (`waiting`) and the task is now in the state that step makes
 * (`result`), that is the send having landed, not a change: null, and the sheet looks for it instead of sending anything.
 */
export function stillSo(input: {
  shown: ChainTaskNow;
  fresh: TaskNow;
  waiting: boolean;
  result: ChainTaskNow["state"];
  windDownAt?: number | null;
}): string | null {
  const { shown, fresh } = input;
  if (input.waiting && fresh.task.state === input.result) return null;
  if (!movedSince(shown, fresh.task)) return null;
  return changedWhileLooking(
    phaseOf(fresh.task, fresh.time, input.windDownAt ?? null),
  );
}
