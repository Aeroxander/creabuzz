// KEEP A FILE AS PIECES: the plan that turns one file into the pieces to store and the record that names them, and the
// plan that rebuilds lost pieces. Nothing here touches the network or the chain: it says what to put in each deal
// (a piece is an ordinary one-copy deal on the existing storage network, nothing in the contract changes) and what to
// do when some of them are lost. Whole-copy deals are untouched and stay the way for small files.
//
// The default shape is the one STORAGE-ERASURE.md recommends: 10 data pieces and 5 spare ones, 1.5 times the file. A
// shape below 10 data pieces is not safer than copies (that note, section 1) and a piece under one chunk is mostly
// the cost of its own deal, so both are refused unless the caller says `allowSmall` (trying it out, tests).
//
// The record this makes is `Group` (group.ts): versioned, plain text in one canonical form (`groupText`), at most
// MAX_GROUP_BYTES (MAX_KEPT_PIECES pieces keep it far below), and read back strictly by `parseGroup`. Its `groupId` is
// what an uploader signs. Whoever holds the record can fetch the pieces from any operators and rebuild with
// `readFromPieces` (read-pieces.ts); `repairPieces` below recomputes the pieces that are gone and says which deals to open
// for them. It does not open them: who pays is not decided
// (STORAGE-ERASURE.md, section 4).

import { type DealOpening, dealOpening } from "../deal.ts";
import {
  buildGroup,
  type Group,
  groupId,
  groupText,
  pieceFits,
  pieceLengthFor,
} from "./group.ts";
import {
  checkShape,
  ErasureError,
  type NumberedPiece,
  recoverPieces,
} from "./rs-code.ts";

/** The shape the design note recommends: 10 data pieces and 5 spare ones (1.5 times the file). */
export const DEFAULT_PIECE_SHAPE = Object.freeze({ k: 10, m: 5 });
/** Fewer data pieces than this is not safer than whole copies (STORAGE-ERASURE.md, section 1). */
export const MIN_DATA_PIECES = 10;
/** A piece is at least one chunk (1,024 bytes): below that a piece is mostly the cost of its own deal. */
export const MIN_PIECE_BYTES = 1024;
/** The most pieces one file is kept as: each is a deal of its own, and the model is only worked out to this many. */
export const MAX_KEPT_PIECES = 64;
/** The largest file kept as pieces in memory: the file and its spare pieces are held at once (about 1.25 times it). */
export const MAX_PIECES_FILE_BYTES = 256 * 2 ** 20;

/** What a person or a caller chooses; anything left out is the recommended shape. */
export type PiecesOptions = {
  k?: number;
  m?: number;
  /** Allow a shape or a file too small to be worth it. For trying the mode out. */
  allowSmall?: boolean;
};

/** What keeping a file of this size as pieces comes to. */
export type PiecesPlan = {
  k: number;
  m: number;
  /** k + m: the number of deals, and of operators (one piece each). */
  n: number;
  size: number;
  pieceLength: number;
  /** All the bytes the network keeps for the file: n pieces. */
  storedBytes: number;
  /** storedBytes over size: 1.5 for 10 + 5, against 3 for three whole copies. */
  overhead: number;
};

function bad(code: "bad-options" | "too-small", message: string): never {
  throw new ErasureError(code, message);
}

/**
 * What keeping a file of `size` bytes as pieces would be, or an `ErasureError` saying why not: "bad-options" for a shape
 * that is not whole numbers or has no spare piece or too many pieces, "too-small" for a shape or a file below the floor
 * (unless `allowSmall`), "bad-shape" for a size no file has.
 */
export function planPieces(
  size: number,
  options: PiecesOptions = {},
): PiecesPlan {
  const k = options.k ?? DEFAULT_PIECE_SHAPE.k;
  const m = options.m ?? DEFAULT_PIECE_SHAPE.m;
  const allowSmall = options.allowSmall ?? false;
  if (typeof allowSmall !== "boolean") {
    bad("bad-options", "allowSmall is true or false");
  }
  if (!Number.isInteger(k) || !Number.isInteger(m)) {
    bad("bad-options", "k and m are whole numbers");
  }
  if (k < 2) {
    bad(
      "bad-options",
      "a file kept as pieces has at least 2 data pieces; whole copies are the way for less",
    );
  }
  if (m < 1) {
    bad(
      "bad-options",
      "at least one spare piece is needed, or nothing is safer",
    );
  }
  if (k + m > MAX_KEPT_PIECES) {
    bad(
      "bad-options",
      `a file is kept as at most ${MAX_KEPT_PIECES} pieces, data and spare together`,
    );
  }
  checkShape(k, m);
  if (size > MAX_PIECES_FILE_BYTES) {
    bad(
      "bad-options",
      `a file kept as pieces has at most ${MAX_PIECES_FILE_BYTES} bytes here`,
    );
  }
  const pieceLength = pieceLengthFor(size, k);
  if (!allowSmall && k < MIN_DATA_PIECES) {
    bad(
      "too-small",
      `${k} data pieces are not safer than whole copies; use at least ${MIN_DATA_PIECES}`,
    );
  }
  if (!allowSmall && pieceLength < MIN_PIECE_BYTES) {
    bad(
      "too-small",
      `a file of ${size} bytes in ${k} pieces has pieces under ${MIN_PIECE_BYTES} bytes; keep it as whole copies`,
    );
  }
  const n = k + m;
  return {
    k,
    m,
    n,
    size,
    pieceLength,
    storedBytes: n * pieceLength,
    overhead: (n * pieceLength) / size,
  };
}

/** One piece to put in a deal of its own (one seat, the ordinary deal of a whole file). */
export type PieceToPlace = {
  index: number;
  role: "data" | "spare";
  bytes: Uint8Array;
  /** What the deal is opened with: the piece's sha256, tree root and length. */
  opening: DealOpening;
};

function toPlace(group: Group, index: number, bytes: Uint8Array): PieceToPlace {
  return {
    index,
    role: index < group.k ? "data" : "spare",
    bytes,
    opening: dealOpening(bytes),
  };
}

/** A file kept as pieces: what to store and the record that names it. */
export type KeptAsPieces = {
  plan: PiecesPlan;
  group: Group;
  /** The record in its one canonical text form: what is stored and signed. */
  text: string;
  /** The record's identity (the sha256 of `text`): what an uploader signs. */
  id: string;
  /** All n pieces, data first, each with the opening for its deal. */
  pieces: PieceToPlace[];
};

/**
 * Cut `file` into pieces, compute the spare ones, and write the record in its one canonical form (`groupText`; the tests
 * read it back with `parseGroup`).
 */
export function keepAsPieces(
  file: Uint8Array,
  options: PiecesOptions = {},
): KeptAsPieces {
  const plan = planPieces(file.length, options);
  const { group, pieces } = buildGroup(file, plan.k, plan.m);
  const text = groupText(group);
  return {
    plan,
    group,
    text,
    id: groupId(group),
    pieces: pieces.map((bytes, index) => toPlace(group, index, bytes)),
  };
}

/** What `repairPieces` worked out. */
export type RepairResult = {
  /** The lost pieces, computed and checked against the record, each with the opening for a new deal. */
  place: PieceToPlace[];
  /** The sources used (all that matched). */
  used: number[];
  /** The sources handed over that did not match the record and were set aside. */
  rejected: number[];
};

/**
 * Recompute the pieces numbered in `missing` from `sources`, any pieces found (each is checked against the record first;
 * a source that does not match is set aside, never used). At least k good sources are needed ("too-few-pieces"). Each
 * result is checked against the root the record names, so a deal is only ever planned for bytes that can be proven; a
 * result that does not match means the record is wrong ("inconsistent-group"). Nothing is placed: the caller opens the
 * deals. The new deals name the same files and roots, so the record does not change.
 */
export function repairPieces(
  group: Group,
  sources: readonly NumberedPiece[],
  missing: readonly number[],
): RepairResult {
  const n = group.k + group.m;
  const wanted = new Set<number>();
  for (const index of missing) {
    if (!Number.isInteger(index) || index < 0 || index >= n) {
      throw new ErasureError("bad-shape", `this group has no piece ${index}`);
    }
    if (wanted.has(index)) {
      throw new ErasureError("bad-options", `piece ${index} is named twice`);
    }
    wanted.add(index);
  }
  const good: NumberedPiece[] = [];
  const rejected: number[] = [];
  const seen = new Set<number>();
  for (const source of sources) {
    if (
      !Number.isInteger(source.index) ||
      source.index < 0 ||
      source.index >= n
    ) {
      throw new ErasureError(
        "bad-shape",
        `this group has no piece ${source.index}`,
      );
    }
    if (seen.has(source.index)) continue;
    if (pieceFits(group, source.index, source.bytes)) {
      seen.add(source.index);
      good.push(source);
    } else if (!rejected.includes(source.index)) {
      rejected.push(source.index);
    }
  }
  const stillRejected = rejected
    .filter((i) => !seen.has(i))
    .sort((a, b) => a - b);
  if (good.length < group.k) {
    throw new ErasureError(
      "too-few-pieces",
      `${good.length} good pieces were found and ${group.k} are needed to repair (${stillRejected.length} did not match and were set aside)`,
    );
  }
  const order = [...wanted].sort((a, b) => a - b);
  const made = recoverPieces(group.k, group.m, good, order);
  const place = order.map((index, at) => {
    const bytes = made[at] as Uint8Array;
    if (!pieceFits(group, index, bytes)) {
      throw new ErasureError(
        "inconsistent-group",
        `piece ${index} computed from good pieces does not match its root: the group record is wrong`,
      );
    }
    return toPlace(group, index, bytes);
  });
  return {
    place,
    used: good.map((p) => p.index).sort((a, b) => a - b),
    rejected: stillRejected,
  };
}

/**
 * The holders (an operator's address, in any case) that hold more than one piece of a group, each once, in order of
 * first appearance. A group is only as safe as the model says when every operator holds at most one of its pieces
 * (STORAGE-ERASURE.md, section 6); an entry of `null` is a piece nobody holds and is not counted.
 */
export function holdersOfSeveral(
  holders: readonly (string | null)[],
): string[] {
  const count = new Map<string, number>();
  for (const holder of holders) {
    if (holder === null) continue;
    const key = holder.toLowerCase();
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return [...count].filter(([, c]) => c > 1).map(([who]) => who);
}
