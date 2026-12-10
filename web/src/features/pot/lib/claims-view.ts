/**
 * What "Money you can claim" shows and sends on web, decided from what was read: the list of tasks a person took out of
 * while money was set aside for them (`readNotes`), the look back through the network's own logs that the person asks
 * for (`scanNotes`), and the Claim dialog's figures, its one call and the check right before it is sent (`readClaim`).
 * Every figure is read from the network for the connected account, never from the server's record: a person who took out
 * holds no Shares and is not in the record's list of holders. Copied from the phone app's list and sheet
 * (`app/src/features/tasks/chain/holder/NotesSection.tsx`, `ClaimSheet.tsx`); the reads and sentences are the shared ones
 * (`@creaton/core/pot/claims/`).
 *
 * Web v1 has no team words for a task (the app joins the team's task records): every task is "a task".
 *
 * Pure and alias-free on purpose: `claims-view.test.mjs` drives it under `node --test`; the screens only draw its answer.
 */

import {
  type ClaimRead,
  claimFigure,
  readClaim,
} from "@creaton/core/pot/claims/claim-read.ts";
import type {
  ClaimsReader,
  NotesRead,
} from "@creaton/core/pot/claims/notes-read.ts";
import {
  CLAIM_READ_FAILED,
  CLAIM_TO_YOU,
  CLAIMS_READ_FAILED,
  claimedWords,
  claimEndedWords,
  claimHeadline,
  claimLine,
  claimOverdueWords,
  claimsNoneWords,
  claimPress,
  claimsMoreWords,
  claimTitle,
  claimTitleOf,
  LOOK_FIRST,
  LOOK_FURTHER,
  LOOK_REFUSED,
  LOOKED_ALL_FOUND,
  LOOKED_ALL_NONE,
  LOOKING,
  lookedBackTo,
} from "@creaton/core/pot/claims/notes-words.ts";
import { claimableNow, phaseOf } from "@creaton/core/pot/claims/task-phase.ts";
import { changedWhileLooking } from "@creaton/core/pot/claims/task-words.ts";
import { claimNoteCall } from "@creaton/core/pot/pot-calls.ts";
import {
  type NoteLogSource,
  NoteScanRefused,
  type ReadCall,
  readNoteOf,
  scanNotes,
} from "@creaton/core/pot/pot-reads.ts";
import { timeText } from "@creaton/core/pot/record/numbers.ts";
import { dollarsPhrase } from "@creaton/core/pot/words/pot-copy-tasks.ts";
import type { MoneyCall } from "@creaton/core/pot/send/amount.ts";

// --- The list ------------------------------------------------------------------------------------------------------

/** The id of the list's heading: "Where you claim it" in the Take out dialog gives focus to it. */
export const CLAIMS_HEADING_ID = "pot-claims-heading";

/**
 * The list read's name: by project and account, then by the tasks it reads. Without `candidates` it names every list read
 * of the account in that project, to ask for them again after a claim landed or a Take out left a claim.
 */
export function claimsQueryKey(
  treasury: string,
  account: string,
  candidates?: readonly bigint[],
): readonly unknown[] {
  const base = ["pot", "notes", treasury.toLowerCase(), account.toLowerCase()];
  return candidates ? [...base, candidates.map(String).join(",")] : base;
}

/** One task on the list: which one, what was set aside, what a claim pays now, and the press when it pays something. */
interface ClaimRow {
  serial: bigint;
  /** Starts with which task it is (when it was taken), so two rows, and their presses, can be told apart. */
  headline: string;
  line: string;
  /** The press's label, or null when there is nothing to claim yet. */
  press: string | null;
}

export type ClaimsListView =
  | { kind: "reading" }
  | { kind: "failed"; text: string }
  | { kind: "none"; text: string }
  | {
      kind: "list";
      rows: ClaimRow[];
      /** Said under the rows when the list is known to be short (`cut` or `unsure`), or null. */
      more: string | null;
    };

/** How a row names its task on this page: by when it was taken. */
export function takenLabel(takenAt: number): string {
  return `The task taken on ${timeText(takenAt)}`;
}

/**
 * The list from the read. With no candidates at all nothing is read (there is nothing to ask the network about), and it
 * says what an empty read would say. `cut`: the server's list of tasks was cut, so an older claim may be missing from it.
 * `unsure`: a Take out from this browser left money owed that could not be found after it landed, and no look back has
 * covered it since; "nothing to claim" is then never said, and a list with rows says one is missing under them.
 */
export function claimsListView({
  read,
  error,
  candidates,
  cut,
  unsure = false,
  clock,
  windDownAt,
}: {
  read: NotesRead | undefined;
  /** What the read failed with; null when it did not fail. */
  error: unknown;
  candidates: number;
  cut: boolean;
  unsure?: boolean;
  /** This page's clock (never behind the record's); the network's own is used when it is later. */
  clock: number;
  windDownAt: number | null;
}): ClaimsListView {
  const none = { kind: "none", text: claimsNoneWords(cut, unsure) } as const;
  if (candidates === 0) return none;
  if (error !== null && error !== undefined)
    return { kind: "failed", text: CLAIMS_READ_FAILED };
  if (!read) return { kind: "reading" };
  if (read.notes.length === 0) return none;
  const now = Math.max(read.time, clock);
  return {
    kind: "list",
    more: claimsMoreWords(cut, unsure),
    rows: read.notes.map((note) => {
      const phase = phaseOf(note.task, now, windDownAt);
      // A task that ran out and nobody settled pays the whole claim (`claimableNow`'s own rule): a claim settles it first.
      const claimable = claimableNow(note.task, note.face, now);
      return {
        serial: note.serial,
        headline: claimHeadline({
          what: null,
          // This page has no team's words for the task: when it was taken tells it apart.
          ...(note.task.takenAt === null
            ? {}
            : { label: takenLabel(note.task.takenAt) }),
          setAside: note.task.setAside,
          running: phase === "working",
        }),
        line: claimLine({
          phase,
          face: note.face,
          claimable,
          paidInFull: note.task.state === "paid" && note.task.returned === 0n,
        }),
        press: claimable > 0n ? claimPress(claimable) : null,
      };
    }),
  };
}

// --- The look back ---------------------------------------------------------------------------------------------------

/** Where a look back stands: what it found, how far back it got, and what it last said. */
export interface Look {
  found: bigint[];
  /** The lowest block covered, when a look has run. */
  reached: number | null;
  done: boolean;
  status: "none" | "partial" | "all" | "refused";
  /** The date of the lowest block covered, when the network could say it. */
  at: number | null;
  /**
   * When (this page's clock, unix seconds) the look read the newest block it starts from: a look that reached the start
   * covers every Take out that landed before then (`settleNotes`), and none after.
   */
  from: number | null;
}

export const NO_LOOK: Look = {
  found: [],
  reached: null,
  done: false,
  status: "none",
  at: null,
  from: null,
};

/**
 * One press of the look: from where the last one stopped (or from the newest block after a look that reached the start),
 * at most the pages one press reads (`scanNotes`). A node that refused keeps what was found before it and says it could
 * not look; only a look that reached the start of the project's tasks may say nothing was found.
 */
export async function lookBack(
  source: NoteLogSource & { blockTime?: (block: number) => Promise<number> },
  queue: { book: string; bookBlock: number },
  account: string,
  look: Look,
  /** This page's clock now (unix seconds). */
  now: number = Math.floor(Date.now() / 1000),
): Promise<Look> {
  const fresh = look.reached === null || look.done;
  const from = fresh ? now : look.from;
  const next = (scan: {
    serials: bigint[];
    reachedBlock: number;
    done: boolean;
  }) => ({
    found: [...new Set([...look.found, ...scan.serials])],
    reached: scan.reachedBlock,
    done: scan.done,
    from,
  });
  let result: Look;
  try {
    const scan = await scanNotes(
      source,
      queue.book,
      queue.bookBlock,
      account,
      look.reached === null || look.done ? undefined : look.reached - 1,
    );
    result = { ...next(scan), status: scan.done ? "all" : "partial", at: null };
  } catch (error) {
    result =
      error instanceof NoteScanRefused
        ? { ...next(error.found), status: "refused", at: look.at }
        : { ...look, status: "refused" };
  }
  if (result.status === "partial" && result.reached !== null) {
    try {
      result.at = (await source.blockTime?.(result.reached)) ?? null;
    } catch {
      result.at = null;
    }
  }
  return result;
}

/** What the look says after a press (null before the first). */
export function lookWords(look: Look): string | null {
  if (look.status === "partial") return lookedBackTo(look.at);
  if (look.status === "all")
    return look.found.length === 0 ? LOOKED_ALL_NONE : LOOKED_ALL_FOUND;
  if (look.status === "refused") return LOOK_REFUSED;
  return null;
}

/** The look's press: what it does next, or that it is looking. */
export function lookLabel(look: Look, looking: boolean): string {
  if (looking) return LOOKING;
  return look.status === "partial" ? LOOK_FURTHER : LOOK_FIRST;
}

// --- The Claim dialog ------------------------------------------------------------------------------------------------

/** The step's name: one claim of this task by this account runs at a time, and a call that is out is remembered under it. */
export function claimAction(
  chainId: number,
  treasury: string,
  serial: bigint,
  account: string,
): string {
  return `claim-note:${chainId}:${treasury}:${serial}:${account.toLowerCase()}`;
}

/** The note once the claim landed, by where the money is now ("your wallet" or "your account"). */
export const claimed = (own: string): string => claimedWords(own);

/** One line of the dialog's figures. */
interface ClaimLine {
  key: "set-aside" | "returned" | "owed";
  label: string;
  value: string;
}

export type ClaimDialogView =
  | { kind: "reading"; title: string; confirm: string }
  | { kind: "failed"; text: string; title: string; confirm: string }
  | {
      kind: "ready";
      title: string;
      confirm: string;
      lines: ClaimLine[];
      /** What was set aside, what came back and what is owed, in a sentence; null when nothing is owed. */
      words: string | null;
      /** Why there is no press, or null. */
      blocked: string | null;
      /** The one call, to the connected account; null when the press must not send. */
      calls: readonly MoneyCall[] | null;
      /** Kept with a call that is out: the task and the claim's face, so a later look can tell it landed. */
      detail: string;
    };

/**
 * The dialog's answer to the read it made when it opened. `waiting`: a claim of this task sent earlier may have landed,
 * so a claim that reads zero now is that send having landed, not a reason to stop the look for it.
 */
export function claimDialogView({
  read,
  error,
  clock,
  waiting,
  treasury,
  serial,
  account,
}: {
  read: ClaimRead | undefined;
  error: unknown;
  clock: number;
  waiting: boolean;
  treasury: string;
  serial: bigint;
  account: string;
}): ClaimDialogView {
  const bare = { title: claimTitleOf(null), confirm: "Claim" };
  if (error !== null && error !== undefined)
    return { kind: "failed", text: CLAIM_READ_FAILED, ...bare };
  if (!read) return { kind: "reading", ...bare };
  const now = Math.max(read.time, clock);
  const figure = claimFigure(read, now);
  const landedAlready = waiting && read.face === 0n;
  const blocked = landedAlready ? null : figure.block;
  const pays = figure.claimable > 0n;
  const lines: ClaimLine[] = [
    {
      key: "set-aside",
      label: "Set aside when you took out",
      value: dollarsPhrase(read.task.setAside),
    },
    ...(figure.overdue
      ? []
      : [
          {
            key: "returned" as const,
            label: "Came back from it",
            value: dollarsPhrase(read.task.returned),
          },
        ]),
    {
      key: "owed",
      label: figure.overdue
        ? "You are owed now"
        : "Your part of what came back",
      value: dollarsPhrase(figure.claimable),
    },
  ];
  const said = figure.overdue
    ? claimOverdueWords({
        setAside: read.task.setAside,
        face: read.face,
        deadline: read.task.deadline ?? read.task.expiresAt,
      })
    : claimEndedWords({
        setAside: read.task.setAside,
        returned: read.task.returned,
        claimable: figure.claimable,
      });
  return {
    kind: "ready",
    title: pays ? claimTitle(figure.claimable, null) : claimTitleOf(null),
    confirm: pays ? claimPress(figure.claimable) : "Claim",
    lines,
    words: pays ? `${said} ${CLAIM_TO_YOU}` : null,
    blocked,
    // The holder is always the connected account: there is no way to name another from here.
    calls:
      blocked === null
        ? [claimNoteCall({ treasury, serial, holder: account })]
        : null,
    detail: `${serial}:${read.face}`,
  };
}

/** What the claim stood on moved between two reads: the task's result, or the claim itself. */
function moved(shown: ClaimRead, fresh: ClaimRead): boolean {
  const a = shown.task;
  const b = fresh.task;
  return (
    shown.face !== fresh.face ||
    a.state !== b.state ||
    a.setAside !== b.setAside ||
    a.returned !== b.returned ||
    a.deadline !== b.deadline
  );
}

/**
 * The check right before sending: the claim and the task are read again, and the press stops with a sentence when they are
 * no longer what the dialog showed. A claim that is gone while a send of this one waits is that send having landed: the
 * press then looks for it and sends nothing. A read that fails throws, which the press takes as "could not check".
 */
export function claimRecheck(input: {
  reader: ClaimsReader;
  treasury: string;
  serial: bigint;
  clock: number;
  windDownAt: number | null;
  shown: ClaimRead;
  /** Whether a send of this claim is out now. */
  waiting: () => boolean;
}): () => Promise<string | null> {
  return async () => {
    const again = await readClaim(
      input.reader,
      input.treasury,
      input.serial,
      input.clock,
    );
    if (input.waiting() && again.face === 0n) return null;
    return moved(input.shown, again)
      ? changedWhileLooking(
          phaseOf(
            again.task,
            Math.max(again.time, input.clock),
            input.windDownAt,
          ),
        )
      : null;
  };
}

/** Whether an earlier claim landed after all (the claim is gone), read from the pot's own node. */
export function claimLandedBy(
  read: ReadCall,
  book: string,
  serial: bigint,
): (wallet: unknown, from: string) => Promise<boolean> {
  return async (_wallet, from) =>
    (await readNoteOf(read, book, serial, from)) === 0n;
}
