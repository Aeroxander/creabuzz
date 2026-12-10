/**
 * The few sentences about a task that the claims list and its dialog share with the phone app's task screens: a task's own
 * words inside a sentence, a phase in a few plain words, and the line when a task moved while a dialog was open. Pure.
 * Moved from the phone app's `app/src/features/tasks/chain/words.ts` (which re-exports them).
 */
import type { Phase } from "./task-phase.ts";

/** The longest a task's own words are shown in a sentence about it. */
export const WORDS_MAX = 80;

/** Control and format characters (direction marks, zero-width marks and the like), which a sentence about a task never carries. */
const CONTROLS = /[\p{Cc}\p{Cf}]/gu;

/**
 * A task's own words inside a sentence: “…”, whitespace made plain, quotes and direction marks taken out, cut at
 * `WORDS_MAX` characters. Always a plain text node. With no words (the plan does not tie to a record here) it is "a task".
 */
export function quotedWhat(words: string | null | undefined): string {
  const plain = (words ?? "")
    .replace(CONTROLS, " ")
    .replace(/["“”]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (plain === "") return "a task";
  const cut =
    plain.length > WORDS_MAX ? `${plain.slice(0, WORDS_MAX - 1)}…` : plain;
  return `“${cut}”`;
}

const PHASE_WORD: Record<Phase, string> = {
  notice: "planned, and not open to be taken yet",
  open: "planned, and it can be taken",
  missed: "lapsed, because nobody took it in time",
  working: "taken",
  overdue: "past its deadline",
  paid: "already paid",
  "sent-back": "sent back",
  "ran-out": "ended past its deadline, with nothing paid",
  withdrawn: "withdrawn",
  lapsed: "lapsed",
  "wound-down": "closed when the project wound down",
};

/** A phase in a few plain words, for "it is now {…}". */
export function phaseWord(phase: Phase): string {
  return PHASE_WORD[phase];
}

/** After the press was read again: the task is not what the sheet showed. */
export function changedWhileLooking(phase: Phase): string {
  return `This task changed while you were looking: it is now ${phaseWord(phase)}. Nothing was sent. Close this and open it again.`;
}
