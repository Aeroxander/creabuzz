// READING A FILE KEPT AS PIECES, from whatever operators hold them. The reader has the group record (group.ts) and a
// function that fetches one piece from anywhere; this file is the rest:
//
//   - at most `inFlight` fetches are live at once, and never more than are still needed to reach k good pieces, so a
//     healthy group reads its k data pieces and nothing else (the spare pieces are only fetched when a data piece is
//     missing). A fetch that ran out of time is told to stop and counted a failure, but it keeps its place among the
//     `inFlight` until it really ends: one that ignores its signal cannot make room for another by being slow;
//   - every piece is checked against the record's hash, length and root before it is used; one that is wrong is set
//     aside (named in `rejected`) and the next piece is tried, a piece that does not come (an error, nothing, too slow)
//     is named in `failed` (kind "absent": no one has it, or "unreachable": an error or too slow, so nothing is known);
//     neither is ever trusted or counted;
//   - it stops as soon as k good pieces are in hand, rebuilds, and checks the whole file against its own hash and root
//     (`recoverFile`), so what it returns is the file the record names, or it throws; there is no partial result;
//   - too few good pieces is the named error "too-few-pieces", running out of time is "read-timeout".
//
// Every piece, the number in flight and the time are bounded (MAX_IN_FLIGHT, MAX_PIECE_TIMEOUT_MS, MAX_READ_DEADLINE_MS).
// A fetch that ignores its abort signal and never answers cannot hold a read longer than its whole-read time: once
// `inFlight` such fetches are live the read starts no other and waits for one to end or for the time to run out
// ("read-timeout"). Pieces are tried data first, in order, so the order of work (not only the answer) is the same on every run.

import { type Group, pieceFits, type Recovered, recoverFile } from "./group.ts";
import { ErasureError, type NumberedPiece } from "./rs-code.ts";

/** Fetches at once, at most. */
export const MAX_IN_FLIGHT = 16;
/** Fetches at once unless told otherwise. */
export const DEFAULT_IN_FLIGHT = 4;
/** How long one piece may take unless told otherwise, and the most it may be given. */
export const DEFAULT_PIECE_TIMEOUT_MS = 30_000;
export const MAX_PIECE_TIMEOUT_MS = 10 * 60_000;
/** How long a whole read may take unless told otherwise, and the most it may be given. */
export const DEFAULT_READ_DEADLINE_MS = 120_000;
export const MAX_READ_DEADLINE_MS = 60 * 60_000;
/** The most of a fetch's own words kept in an answer. */
const REASON_CHARS = 200;

/**
 * Fetch piece `index` from wherever it is held and give its bytes, or null when no one has it. It may throw. `maxBytes` is
 * the piece's length (a longer answer is wrong) and `signal` is aborted when the answer is no longer wanted.
 */
export type PieceFetch = (
  index: number,
  context: { signal: AbortSignal; maxBytes: number },
) => Promise<Uint8Array | null | undefined>;

/** How a read or an audit is run; anything left out is the default. */
export type ReadOptions = {
  inFlight?: number;
  pieceTimeoutMs?: number;
  deadlineMs?: number;
  /** The numbers of the pieces to try, in order (each once): to prefer the ones held nearest. Default: data first. */
  order?: readonly number[];
};

/**
 * A piece that did not come, and why. `kind` "absent": the fetch answered that no one has it. "unreachable": it threw or
 * was too slow, so whether the piece exists is not known and it must not be treated as lost without a second look.
 */
export type PieceFailure = {
  index: number;
  reason: string;
  kind: "absent" | "unreachable";
};

/** What was found out about the pieces tried. */
export type Gathered = {
  /** The pieces that matched the record, by number. */
  good: NumberedPiece[];
  /** The pieces that did not come. */
  failed: PieceFailure[];
  /** The pieces that came and did not match the record: set aside. */
  rejected: number[];
  /** The pieces not tried (or left out of `order`), or not finished when the time ran out: their state is not known. */
  untried: number[];
  /** True when the whole-read time ran out. */
  timedOut: boolean;
};

function whole(
  value: number | undefined,
  fallback: number,
  least: number,
  most: number,
  what: string,
): number {
  const chosen = value ?? fallback;
  if (!Number.isInteger(chosen) || chosen < least || chosen > most) {
    throw new ErasureError(
      "bad-options",
      `${what} is a whole number from ${least} to ${most}`,
    );
  }
  return chosen;
}

function triedOrder(
  group: Group,
  order: readonly number[] | undefined,
): number[] {
  const all = group.k + group.m;
  if (order === undefined) return Array.from({ length: all }, (_, i) => i);
  const seen = new Set<number>();
  for (const index of order) {
    if (!Number.isInteger(index) || index < 0 || index >= all) {
      throw new ErasureError("bad-shape", `this group has no piece ${index}`);
    }
    if (seen.has(index)) {
      throw new ErasureError(
        "bad-options",
        `piece ${index} is in the order twice`,
      );
    }
    seen.add(index);
  }
  return [...order];
}

const sentence = (error: unknown): string =>
  String((error as { message?: unknown } | null)?.message ?? error).slice(
    0,
    REASON_CHARS,
  );

/** Fetch pieces until `want` of them are good (or none are left to try, or the time is up). Never throws for a bad piece. */
async function gather(
  group: Group,
  fetchPiece: PieceFetch,
  want: number,
  options: ReadOptions,
): Promise<Gathered> {
  const inFlight = whole(
    options.inFlight,
    DEFAULT_IN_FLIGHT,
    1,
    MAX_IN_FLIGHT,
    "inFlight",
  );
  const pieceTimeoutMs = whole(
    options.pieceTimeoutMs,
    DEFAULT_PIECE_TIMEOUT_MS,
    1,
    MAX_PIECE_TIMEOUT_MS,
    "pieceTimeoutMs",
  );
  const deadlineMs = whole(
    options.deadlineMs,
    DEFAULT_READ_DEADLINE_MS,
    1,
    MAX_READ_DEADLINE_MS,
    "deadlineMs",
  );
  const order = triedOrder(group, options.order);
  const good: NumberedPiece[] = [];
  const failed: PieceFailure[] = [];
  const rejected: number[] = [];
  const settled = new Set<number>();
  // the tasks the loop waits on (a piece still being waited for) ...
  const running = new Set<Promise<void>>();
  // ... and every fetch that has not ended, including those given up on: these are what `inFlight` bounds
  const live = new Set<Promise<void>>();
  let next = 0;
  let timedOut = false;
  const everything = new AbortController();

  async function one(index: number): Promise<void> {
    const mine = new AbortController();
    const stop = () => mine.abort();
    everything.signal.addEventListener("abort", stop, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooSlow = new Promise<"slow">((resolve) => {
      timer = setTimeout(() => resolve("slow"), pieceTimeoutMs);
    });
    const attempt = Promise.resolve().then(() =>
      fetchPiece(index, { signal: mine.signal, maxBytes: group.pieceLength }),
    );
    // a fetch that answers (or fails) after its time is up must not become an unhandled rejection, and holds its place
    // among the fetches in flight until it has ended
    const ended: Promise<void> = attempt.then(
      () => {
        live.delete(ended);
      },
      () => {
        live.delete(ended);
      },
    );
    live.add(ended);
    try {
      const got = await Promise.race([attempt, tooSlow]);
      settled.add(index);
      if (got === "slow") {
        mine.abort();
        failed.push({
          index,
          reason: "did not answer in time",
          kind: "unreachable",
        });
      } else if (got === null || got === undefined) {
        failed.push({ index, reason: "no one has it", kind: "absent" });
      } else if (
        !(got instanceof Uint8Array) ||
        !pieceFits(group, index, got)
      ) {
        rejected.push(index);
      } else {
        good.push({ index, bytes: got });
      }
    } catch (error) {
      settled.add(index);
      failed.push({ index, reason: sentence(error), kind: "unreachable" });
    } finally {
      clearTimeout(timer);
      everything.signal.removeEventListener("abort", stop);
    }
  }

  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"deadline">((resolve) => {
    deadlineTimer = setTimeout(() => resolve("deadline"), deadlineMs);
  });
  try {
    for (;;) {
      // never more fetches than are still needed: the pieces in hand and the pieces on their way make `want` at most;
      // and never more live than `inFlight`, counting the ones given up on that have not ended
      while (
        good.length + running.size < want &&
        live.size < inFlight &&
        next < order.length
      ) {
        const task: Promise<void> = one(order[next++] as number).then(() => {
          running.delete(task);
        });
        running.add(task);
      }
      if (good.length >= want || (running.size === 0 && next >= order.length)) {
        break;
      }
      // something is always to wait on here: a piece on its way, or (when `inFlight` are given up on) a fetch to end
      const waitOn = [deadline, ...running, ...live];
      if ((await Promise.race(waitOn)) === "deadline") {
        timedOut = true;
        break;
      }
    }
  } finally {
    everything.abort();
    clearTimeout(deadlineTimer);
  }
  // every piece of the group not answered for, including those the chosen order left out: their state is not known
  const untried = Array.from(
    { length: group.k + group.m },
    (_, index) => index,
  ).filter((index) => !settled.has(index));
  // copies: a fetch that answers after this point must not change what was returned
  return {
    good: [...good].sort((a, b) => a.index - b.index),
    failed: [...failed].sort((a, b) => a.index - b.index),
    rejected: [...rejected].sort((a, b) => a - b),
    untried: untried.sort((a, b) => a - b),
    timedOut,
  };
}

const list = (numbers: readonly number[]): string => numbers.join(", ");

/** What `readFromPieces` gives: the file, and what was learned of the pieces on the way. */
export type PieceRead = Recovered & Omit<Gathered, "timedOut">;

/**
 * Read the whole file the record names. Fetches pieces (data first) until k are good, then rebuilds and checks the
 * file against its hash and root. Throws "too-few-pieces" when the pieces that could be had are fewer than k, and
 * "read-timeout" when the time ran out first; never returns bytes that are not the file. `good` holds the pieces used,
 * which is what `repairPieces` needs. A piece that is `rejected`, or `failed` with kind "absent", is to be repaired; one that
 * `failed` as "unreachable" is not known to be lost.
 */
export async function readFromPieces(
  group: Group,
  fetchPiece: PieceFetch,
  options: ReadOptions = {},
): Promise<PieceRead> {
  const found = await gather(group, fetchPiece, group.k, options);
  if (found.good.length < group.k) {
    const parts = [
      `${found.good.length} of the ${group.k} pieces needed could be read`,
    ];
    if (found.failed.length > 0) {
      parts.push(`did not come: ${list(found.failed.map((f) => f.index))}`);
    }
    if (found.rejected.length > 0) {
      parts.push(`wrong bytes, set aside: ${list(found.rejected)}`);
    }
    if (found.untried.length > 0) {
      parts.push(`not tried: ${list(found.untried)}`);
    }
    throw new ErasureError(
      found.timedOut ? "read-timeout" : "too-few-pieces",
      `${parts.join("; ")}${found.timedOut ? " (the time ran out)" : ""}`,
    );
  }
  const rebuilt = recoverFile(group, found.good);
  const { timedOut: _, ...rest } = found;
  return { ...rebuilt, ...rest, rejected: found.rejected };
}

/** What `auditPieces` found. */
export type PieceAudit = Gathered & {
  /**
   * The pieces tried that are not there or not right, in order: the ones whose absence was established (the fetch said no
   * one has it, or the bytes did not match the record). These are the pieces to repair.
   */
  missing: number[];
  /**
   * The pieces tried whose state could not be found out (the fetch threw or was too slow), in order. They are NOT in
   * `missing`: "could not find out" is not "lost". Audit again (`piecesToRepair`) before repairing any of them.
   */
  unreachable: number[];
};

/**
 * Try every piece (not only k) and say which are good, which are missing or wrong, and which could not be reached. Holds
 * every good piece in memory at once. Pieces not tried before the time ran out are in `untried`, never counted as missing.
 */
export async function auditPieces(
  group: Group,
  fetchPiece: PieceFetch,
  options: ReadOptions = {},
): Promise<PieceAudit> {
  const found = await gather(group, fetchPiece, group.k + group.m, options);
  const absent = found.failed.filter((f) => f.kind === "absent");
  const missing = [...absent.map((f) => f.index), ...found.rejected].sort(
    (a, b) => a - b,
  );
  const unreachable = found.failed
    .filter((f) => f.kind === "unreachable")
    .map((f) => f.index)
    .sort((a, b) => a - b);
  return { ...found, missing, unreachable };
}

/**
 * The pieces to repair after two audits of the same group: the ones the latest audit found missing (absent or wrong), and
 * the ones neither audit could reach (so a single slow or failing moment is not taken for a loss). A piece the latest
 * audit found good, or did not try, is never in the list. Sorted.
 */
export function piecesToRepair(
  first: Pick<PieceAudit, "unreachable">,
  latest: Pick<PieceAudit, "missing" | "unreachable">,
): number[] {
  const before = new Set(first.unreachable);
  const both = latest.unreachable.filter((index) => before.has(index));
  return [...new Set([...latest.missing, ...both])].sort((a, b) => a - b);
}
