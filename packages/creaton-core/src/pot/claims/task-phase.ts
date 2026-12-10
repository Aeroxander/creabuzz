/**
 * Where a task is, from the network's numbers: its phase at a moment, whether its end has passed, and what a claim on it
 * pays. Pure functions, no reads. Moved from the phone app's `app/src/features/tasks/chain/state.ts` (which re-exports
 * them) so the web app's "Money you can claim" list says the same.
 */
import type { ChainTaskNow } from "../pot-reads.ts";

/**
 * Where a task is, by the dates and the network's state (5.4):
 * a plan in its notice, open to be taken, missed (nobody took it in time), taken and working, taken and overdue (ran out,
 * not yet returned), or ended in one of five ways. `wound-down` is an ended row whose `resolvedAt` equals the record's
 * wind-down time: the sweep, not a decision about the task.
 */
export type Phase =
  | "notice" // announced, now < noticeEnd
  | "open" // announced, noticeEnd <= now < expiresAt
  | "missed" // announced, now >= expiresAt (nobody took it in time; it lapses)
  | "working" // taken, now < deadline
  | "overdue" // taken, now >= deadline (ran out, not yet returned)
  | "paid"
  | "sent-back"
  | "ran-out"
  | "withdrawn"
  | "lapsed"
  | "wound-down"; // ended by the project's wind-down sweep

/**
 * The phase of `task` at `now` (seconds): every state the app names, from the row and the clock. A taken task whose
 * deadline has passed is `overdue` here even though the network keeps it `taken` until someone settles; an announced one
 * whose time is up is `missed`. `windDownAt` is the record's wind-down time: an ended row that came to its end at that
 * second was swept by the wind-down, not decided on.
 */
export function phaseOf(
  task: ChainTaskNow & { resolvedAt?: number | null },
  now: number,
  windDownAt: number | null = null,
): Phase {
  switch (task.state) {
    case "announced":
      return now < task.noticeEnd
        ? "notice"
        : now < task.expiresAt
          ? "open"
          : "missed";
    case "taken":
      return now < (task.deadline ?? task.expiresAt) ? "working" : "overdue";
    case "paid":
      return "paid";
    case "rejected":
      return "sent-back";
    case "returned":
    case "cancelled": {
      const swept =
        windDownAt !== null &&
        task.resolvedAt !== null &&
        task.resolvedAt === windDownAt;
      if (swept) return "wound-down";
      return task.state === "returned" ? "ran-out" : "withdrawn";
    }
    case "lapsed":
      return "lapsed";
  }
}

/**
 * A task is open in the book until a call settles it, even after its time is up (the contract settles first in every call).
 * True for a row that is announced or taken and whose end has passed: the app counts it as ended wherever it matters.
 */
export function isPastEnd(task: ChainTaskNow, now: number): boolean {
  if (task.state === "announced") return now >= task.expiresAt;
  if (task.state === "taken") return now >= (task.deadline ?? task.expiresAt);
  return false;
}

/**
 * What a note of `face` pays on `task` at `now`: nothing while the task is running (or when it was paid in full or nothing
 * came back); `face x returned / setAside` once it ended (the contract's own rounding, down); the whole `face` for a taken
 * task past its deadline that nobody settled, because a claim settles first and returns all of it. A sheet checks this
 * against the chain's `claimableNote` when it opens.
 */
export function claimableNow(
  task: ChainTaskNow,
  face: bigint,
  now: number,
): bigint {
  if (face === 0n || task.state === "announced") return 0n;
  if (task.state === "taken")
    return now >= (task.deadline ?? task.expiresAt) ? face : 0n;
  // Ended: nothing came back (paid in full), or the task never held money.
  if (task.setAside === 0n || task.returned === 0n) return 0n;
  return (face * task.returned) / task.setAside;
}
