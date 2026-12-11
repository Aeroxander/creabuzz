// A GROUP: one file stored as k + m pieces instead of whole copies, and the single small record that describes it.
//
// The file is cut into k data pieces of equal length, the plain bytes in order (the last one padded with zero bytes
// up to the piece length), and m parity pieces are computed from them (rs-code.ts). Each piece is a file of its own
// on the storage network, one deal with one copy, proven by the usual chunk-tree proofs. Any k pieces rebuild the
// file. The group record names the whole file and every piece, so whoever holds it can check every byte they are
// handed before using it.
//
// What the record holds (all hashes 0x-prefixed lowercase hex; the same shapes a deal uses):
//   file, root   the whole file's sha256 and its deal root (length and chunk-tree root hashed together);
//   size         the file's length in bytes. THIS is how the original length is recovered: the pieces together hold
//                k * pieceLength bytes, and the bytes after `size` are zeros that are cut off;
//   k, m         data and parity pieces; k + m is at most 255;
//   pieceLength  always ceil(size / k), and every data piece holds at least one real byte (a file too short for its k
//                is refused, not padded into empty pieces);
//   pieces       for piece 0 to k + m - 1 (data first): its sha256 and its deal root, each as a deal opens with them.
//
// The record is written in one canonical text form (fixed key order, no spaces), so its hash is its identity: an
// uploader signs `groupId`, and a record read back from anywhere is refused unless re-writing it gives the same
// text. A record that is not exactly right is refused whole; nothing is repaired or guessed. A group with k = 1 is
// plain copies (every piece IS the file), and the record must say so.
//
// Nothing here trusts a piece because of where it came from: `pieceFits` and `recoverFile` check each piece against
// its root first and set aside any that do not match.

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { fileRoot } from "../chunk-tree.ts";
import { fileFitsDeal, MAX_FILE_SIZE } from "../deal.ts";
import { hashOfPieces } from "../file-pieces.ts";
import {
  checkShape,
  ErasureError,
  encodeParity,
  type NumberedPiece,
  recoverPieces,
} from "./rs-code.ts";

export const GROUP_VERSION = 1;
/** The largest group record read: 255 pieces at about 170 bytes each, and room. A real one is a few KiB. */
export const MAX_GROUP_BYTES = 64 * 1024;

/** How one piece is named on the network: the sha256 of its bytes and the root of its deal. */
export type PieceName = { file: string; root: string };

/** The record of a file stored as pieces. */
export type Group = {
  version: 1;
  /** The whole file's sha256. */
  file: string;
  /** The whole file's deal root. */
  root: string;
  size: number;
  k: number;
  m: number;
  pieceLength: number;
  /** k data pieces then m parity pieces. */
  pieces: PieceName[];
};

const HASH = /^0x[0-9a-f]{64}$/;

/** Text in the one hash shape. RegExp.test turns anything into text, so a list holding one hash must be refused here. */
function isHash(value: unknown): value is string {
  return typeof value === "string" && HASH.test(value);
}

function bad(message: string): never {
  throw new ErasureError("bad-group", message);
}

/** The length of every piece of a file of `size` bytes cut into k data pieces. */
export function pieceLengthFor(size: number, k: number): number {
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_FILE_SIZE) {
    throw new ErasureError(
      "bad-shape",
      `a file has between 1 and ${MAX_FILE_SIZE} bytes`,
    );
  }
  checkShape(k, 0);
  const length = Math.ceil(size / k);
  if ((k - 1) * length >= size) {
    throw new ErasureError(
      "bad-shape",
      `a file of ${size} bytes is too short to cut into ${k} pieces; use fewer`,
    );
  }
  return length;
}

/**
 * The file as k data pieces of equal length: its bytes in order, the last piece padded with zero bytes. Every piece
 * but the padded one is a view of `file`, not a copy.
 */
export function splitFile(file: Uint8Array, k: number): Uint8Array[] {
  const length = pieceLengthFor(file.length, k);
  const pieces: Uint8Array[] = [];
  for (let j = 0; j < k; j++) {
    const part = file.subarray(j * length, (j + 1) * length);
    if (part.length === length) {
      pieces.push(part);
    } else {
      const padded = new Uint8Array(length);
      padded.set(part);
      pieces.push(padded);
    }
  }
  return pieces;
}

/** How a piece is named: its sha256 and its deal root. */
export function describePiece(bytes: Uint8Array): PieceName {
  return { file: `0x${hashOfPieces([bytes])}`, root: fileRoot(bytes) };
}

/** Check a group record's fields and make it. Throws "bad-group" (or "bad-shape") on anything not exactly right. */
export function makeGroup(input: {
  file: string;
  root: string;
  size: number;
  k: number;
  m: number;
  pieces: readonly PieceName[];
}): Group {
  const { file, root, size, k, m, pieces } = input;
  checkShape(k, m);
  const pieceLength = pieceLengthFor(size, k);
  if (!isHash(file) || !isHash(root)) {
    bad("the file's name and root are 0x and 64 lowercase hex characters");
  }
  if (!Array.isArray(pieces) || pieces.length !== k + m) {
    bad(`a group of ${k} + ${m} pieces names ${k + m} pieces`);
  }
  const named = pieces.map((piece, i) => {
    if (
      piece === null ||
      typeof piece !== "object" ||
      Object.keys(piece).sort().join() !== "file,root" ||
      !isHash(piece.file) ||
      !isHash(piece.root)
    ) {
      bad(
        `piece ${i} must be a name and a root, each 0x and 64 hex characters`,
      );
    }
    return { file: piece.file, root: piece.root };
  });
  if (k === 1) {
    for (const [i, piece] of named.entries()) {
      if (piece.file !== file || piece.root !== root) {
        bad(
          `with one data piece every piece is the file itself; piece ${i} is not`,
        );
      }
    }
  }
  return {
    version: GROUP_VERSION,
    file,
    root,
    size,
    k,
    m,
    pieceLength,
    pieces: named,
  };
}

/**
 * Split a file held in memory into a group: the record and the k + m pieces to store. Holds the file and the m parity
 * pieces; an uploader of a very large file feeds `ParityEncoder` and `describePiece` one piece at a time, then calls
 * `makeGroup`, and gets the same record.
 */
export function buildGroup(
  file: Uint8Array,
  k: number,
  m: number,
): { group: Group; pieces: Uint8Array[] } {
  checkShape(k, m);
  const data = splitFile(file, k);
  const pieces = [...data, ...encodeParity(data, m)];
  const group = makeGroup({
    file: `0x${bytesToHex(sha256(file))}`,
    root: fileRoot(file),
    size: file.length,
    k,
    m,
    pieces: pieces.map(describePiece),
  });
  return { group, pieces };
}

/** The record in its one canonical text form. */
export function groupText(group: Group): string {
  return JSON.stringify({
    version: group.version,
    file: group.file,
    root: group.root,
    size: group.size,
    k: group.k,
    m: group.m,
    pieceLength: group.pieceLength,
    pieces: group.pieces.map((p) => ({ file: p.file, root: p.root })),
  });
}

/** The group's identity: the sha256 of its canonical text, 0x-prefixed. This is what an uploader signs. */
export function groupId(group: Group): string {
  return `0x${bytesToHex(sha256(new TextEncoder().encode(groupText(group))))}`;
}

/**
 * Read a group record from its text, or from an already parsed object. Fails closed: text must be exactly the
 * canonical form (so no unknown keys, no repeated keys, no spaces), every field must be right and the whole must be at
 * most `MAX_GROUP_BYTES`.
 */
export function parseGroup(input: unknown): Group {
  let value: unknown = input;
  if (typeof input === "string") {
    if (new TextEncoder().encode(input).length > MAX_GROUP_BYTES) {
      bad("a group record is too large");
    }
    try {
      value = JSON.parse(input);
    } catch {
      return bad("a group record is not readable");
    }
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    bad("a group record is an object");
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join();
  if (keys !== "file,k,m,pieceLength,pieces,root,size,version") {
    bad("a group record has exactly its own fields");
  }
  if (record.version !== GROUP_VERSION)
    bad("this group record's version is not known");
  const { file, root, size, k, m, pieceLength, pieces } = record as {
    file: string;
    root: string;
    size: number;
    k: number;
    m: number;
    pieceLength: unknown;
    pieces: PieceName[];
  };
  if (typeof file !== "string" || typeof root !== "string")
    bad("the file's name and root are text");
  if (
    typeof size !== "number" ||
    typeof k !== "number" ||
    typeof m !== "number"
  ) {
    bad("size, k and m are numbers");
  }
  let group: Group;
  try {
    group = makeGroup({ file, root, size, k, m, pieces });
  } catch (error) {
    if (error instanceof ErasureError) bad(error.message);
    throw error;
  }
  if (pieceLength !== group.pieceLength) {
    bad(
      `a file of ${size} bytes in ${k} pieces has pieces of ${group.pieceLength} bytes, not ${String(pieceLength)}`,
    );
  }
  if (typeof input === "string" && groupText(group) !== input) {
    bad("a group record must be written in its canonical form");
  }
  return group;
}

/**
 * Whether `bytes` is piece `index` of the group: its sha256, its length and its deal root all match what the record
 * names (the length is compared first, so an oversized answer is refused without being hashed). A piece for which this is
 * false must not be used.
 */
export function pieceFits(
  group: Group,
  index: number,
  bytes: Uint8Array,
): boolean {
  const piece = group.pieces[index];
  if (piece === undefined) return false;
  // the length first: a longer answer is wrong, and is not worth hashing
  if (bytes.length !== group.pieceLength) return false;
  return (
    fileFitsDeal(bytes, {
      file: piece.file,
      root: piece.root,
      size: group.pieceLength,
    }) === "fits"
  );
}

/** What to fetch to read the file, given which pieces are alive. */
export type ReadPlan =
  | {
      ok: true;
      /** The pieces to fetch: all k data pieces when they are all alive, otherwise k pieces, data first. */
      read: number[];
      /** True when `read` is exactly the data pieces, so the file is just those bytes in order: nothing to compute. */
      direct: boolean;
      /** The data pieces that are not alive and must be computed from the others. */
      rebuild: number[];
    }
  | { ok: false; alive: number; needed: number };

function aliveSet(group: Group, alive: readonly number[]): number[] {
  const all = group.k + group.m;
  const set = new Set<number>();
  for (const index of alive) {
    if (!Number.isInteger(index) || index < 0 || index >= all) {
      throw new ErasureError("bad-shape", `this group has no piece ${index}`);
    }
    set.add(index);
  }
  return [...set].sort((a, b) => a - b);
}

/** Which pieces to fetch to read the whole file, given the numbers of the pieces that are alive. */
export function readPlan(group: Group, alive: readonly number[]): ReadPlan {
  const live = aliveSet(group, alive);
  if (live.length < group.k) {
    return { ok: false, alive: live.length, needed: group.k };
  }
  const read = live.slice(0, group.k);
  const rebuild: number[] = [];
  for (let j = 0; j < group.k; j++) if (!live.includes(j)) rebuild.push(j);
  return { ok: true, read, direct: rebuild.length === 0, rebuild };
}

/** A stretch of one data piece: bytes `from` up to `to` of piece `piece`. */
export type PiecePart = { piece: number; from: number; to: number };

/**
 * Which data pieces hold bytes `start` up to `end` of the file, and which stretch of each. Data pieces are the plain
 * bytes, so a range read of the file is a range read of one or two (or more) pieces.
 */
export function rangeParts(
  group: Group,
  start: number,
  end: number,
): PiecePart[] {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end > group.size
  ) {
    throw new ErasureError(
      "bad-shape",
      `a range is bytes from 0 up to ${group.size}, at least one long`,
    );
  }
  const parts: PiecePart[] = [];
  const length = group.pieceLength;
  for (let piece = Math.floor(start / length); piece * length < end; piece++) {
    parts.push({
      piece,
      from: Math.max(start, piece * length) - piece * length,
      to: Math.min(end, (piece + 1) * length) - piece * length,
    });
  }
  return parts;
}

/** What `recoverFile` found out about the pieces it was given. */
export type Recovered = {
  file: Uint8Array;
  /** The pieces whose bytes were used. */
  used: number[];
  /** The pieces handed over that did not match their roots, and were set aside. */
  rejected: number[];
};

/**
 * The whole file, from the pieces found. Each piece is checked against the group's root first; those that do not
 * match are set aside and named in `rejected`, never used. With k good pieces the file is rebuilt (the data pieces
 * that are missing are computed), cut to `size`, and checked against the file's own hash and root. Holds the file and
 * its pieces in memory: for files small enough for that. Throws "too-few-pieces" below k good pieces and
 * "inconsistent-group" when good pieces do not make the file the record names (the record lies).
 */
export function recoverFile(
  group: Group,
  found: readonly NumberedPiece[],
): Recovered {
  const good: NumberedPiece[] = [];
  const rejected: number[] = [];
  const taken = new Set<number>();
  for (const piece of found) {
    if (
      !Number.isInteger(piece.index) ||
      piece.index < 0 ||
      piece.index >= group.k + group.m
    ) {
      throw new ErasureError(
        "bad-shape",
        `this group has no piece ${piece.index}`,
      );
    }
    if (taken.has(piece.index)) continue;
    if (pieceFits(group, piece.index, piece.bytes)) {
      taken.add(piece.index);
      good.push(piece);
    } else if (!rejected.includes(piece.index)) {
      rejected.push(piece.index);
    }
  }
  rejected.splice(0, rejected.length, ...rejected.filter((i) => !taken.has(i)));
  if (good.length < group.k) {
    const set =
      rejected.length > 0
        ? ` (${rejected.length} did not match and were set aside)`
        : "";
    throw new ErasureError(
      "too-few-pieces",
      `${good.length} good pieces were found and ${group.k} are needed${set}`,
    );
  }
  const used = good
    .map((p) => p.index)
    .sort((a, b) => a - b)
    .slice(0, group.k);
  const data = recoverPieces(
    group.k,
    group.m,
    good.filter((p) => used.includes(p.index)),
    Array.from({ length: group.k }, (_, i) => i),
  );
  const joined = new Uint8Array(group.k * group.pieceLength);
  data.forEach((piece, j) => {
    joined.set(piece, j * group.pieceLength);
  });
  for (let i = group.size; i < joined.length; i++) {
    if (joined[i] !== 0) {
      throw new ErasureError(
        "inconsistent-group",
        "the padding after the file's last byte is not zero",
      );
    }
  }
  const file = joined.subarray(0, group.size);
  if (
    fileFitsDeal(file, {
      file: group.file,
      root: group.root,
      size: group.size,
    }) !== "fits"
  ) {
    throw new ErasureError(
      "inconsistent-group",
      "the pieces are all good but do not make the file the record names",
    );
  }
  return { file, used, rejected };
}
