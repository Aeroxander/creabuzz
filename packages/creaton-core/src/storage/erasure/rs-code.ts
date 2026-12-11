// A systematic Reed-Solomon code over GF(256): k data pieces and m parity pieces, all of one length, any k of the
// k + m rebuild every other.
//
// "Systematic" means piece 0 to k-1 ARE the data, byte for byte (so a player's range reads of a stored file are
// unchanged) and pieces k to k+m-1 are the parity. Byte number t of every piece forms one small code word of its own:
// parity byte i is the sum over j of C[i][j] * (byte t of data piece j), so the code is the same for every byte
// position and a piece can be worked on in slices of any size, with the same result as in one go.
//
// The matrix C (m rows, k columns) is a Cauchy matrix, normalised:
//   C[i][j] = (g(0,0) * g(i,j)) / (g(0,j) * g(i,0))     where g(i,j) = 1 / ((k + i) XOR j).
// The points k+i and j are all different while k + m <= 256, which makes every square piece of [I; C] invertible
// (that is what "any k pieces are enough" means). The scaling makes the first parity row and the first column all
// ones: with m = 1 the parity piece is the XOR of the data (like RAID 5), and with k = 1 every parity piece is an
// exact copy of the data, so plain copies are the k = 1 case of this code. This matrix is part of the format: piece
// roots commit to the parity bytes it makes.
//
// Limits: k + m is at most 255 (`MAX_PIECES`; the field has 256 elements). Pieces are held as `Uint8Array`s, so
// encoding holds the m parity pieces and one data piece at a time (`ParityEncoder`), and recovering one piece holds
// that piece and, one at a time, its sources. A caller with pieces larger than it wants to hold cuts every piece into
// the same slices (say 1 MiB), runs each slice through here and joins the results: the answer is identical.
// Time is k * m * length for encoding and k cubed for working out a recipe (at most about 16 million steps).

import { div, inv, mul, mulAddInto } from "./gf256.ts";

/** The most pieces (data and parity together) one group may have. */
export const MAX_PIECES = 255;

/** Why an erasure operation failed, as a short stable code beside the sentence. */
export type ErasureCode =
  /** k, m or a piece number is out of range. */
  | "bad-shape"
  /** The pieces handed over are not usable as they are (different lengths, two for one place, an empty one). */
  | "bad-pieces"
  /** Fewer than k usable pieces: the file cannot be rebuilt. */
  | "too-few-pieces"
  /** A group description is not one this code accepts. */
  | "bad-group"
  /** Verified pieces do not agree with the group's roots: the group itself is wrong. */
  | "inconsistent-group"
  /** The settings of a plan or a read (shape, size, number in flight, time) are not ones this code accepts. */
  | "bad-options"
  /** A read ran out of time before k good pieces were in hand. */
  | "read-timeout"
  /** The file or the shape asked for is too small to be worth keeping as pieces (whole copies are the way for it). */
  | "too-small";

/** The one error type of this directory, so callers can tell a refusal from a bug. */
export class ErasureError extends Error {
  readonly code: ErasureCode;
  constructor(code: ErasureCode, message: string) {
    super(message);
    this.name = "ErasureError";
    this.code = code;
  }
}

/** Check k data pieces and m parity pieces are a shape this code makes. */
export function checkShape(k: number, m: number): void {
  if (!Number.isInteger(k) || k < 1) {
    throw new ErasureError("bad-shape", "a group has at least one data piece");
  }
  if (!Number.isInteger(m) || m < 0) {
    throw new ErasureError(
      "bad-shape",
      "a group has zero or more parity pieces",
    );
  }
  if (k + m > MAX_PIECES) {
    throw new ErasureError(
      "bad-shape",
      `a group has at most ${MAX_PIECES} pieces, data and parity together`,
    );
  }
}

function pieceNumber(k: number, m: number, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= k + m) {
    throw new ErasureError(
      "bad-shape",
      `a group of ${k + m} pieces has no piece ${index}`,
    );
  }
}

function cauchy(k: number, i: number, j: number): number {
  return inv((k + i) ^ j);
}

/** C[i][j]: how much of data piece j goes into parity piece i. Parity piece i is piece k + i. */
export function parityCoefficient(
  k: number,
  m: number,
  i: number,
  j: number,
): number {
  checkShape(k, m);
  if (!Number.isInteger(i) || i < 0 || i >= m) {
    throw new ErasureError("bad-shape", `there is no parity row ${i}`);
  }
  if (!Number.isInteger(j) || j < 0 || j >= k) {
    throw new ErasureError("bad-shape", `there is no data column ${j}`);
  }
  return div(
    mul(cauchy(k, 0, 0), cauchy(k, i, j)),
    mul(cauchy(k, 0, j), cauchy(k, i, 0)),
  );
}

/** Row `index` of the generator matrix: the k numbers that combine the data into piece `index`. */
function generatorRow(k: number, m: number, index: number): Uint8Array {
  const row = new Uint8Array(k);
  if (index < k) {
    row[index] = 1;
  } else {
    for (let j = 0; j < k; j++) {
      row[j] = parityCoefficient(k, m, index - k, j);
    }
  }
  return row;
}

/**
 * Makes the m parity pieces from the k data pieces, which arrive one at a time and in any order, so the memory held is
 * the m parity pieces and the one data piece being added, however large k is.
 */
export class ParityEncoder {
  readonly k: number;
  readonly m: number;
  readonly pieceLength: number;
  private readonly parity: Uint8Array[];
  private readonly seen: boolean[];

  constructor(k: number, m: number, pieceLength: number) {
    checkShape(k, m);
    if (!Number.isSafeInteger(pieceLength) || pieceLength < 1) {
      throw new ErasureError("bad-pieces", "a piece has at least one byte");
    }
    this.k = k;
    this.m = m;
    this.pieceLength = pieceLength;
    this.parity = Array.from({ length: m }, () => new Uint8Array(pieceLength));
    this.seen = new Array(k).fill(false);
  }

  /** Add data piece `index`. Each of the k data pieces is added exactly once. */
  add(index: number, piece: Uint8Array): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.k) {
      throw new ErasureError("bad-shape", `there is no data piece ${index}`);
    }
    if (piece.length !== this.pieceLength) {
      throw new ErasureError(
        "bad-pieces",
        `data piece ${index} has ${piece.length} bytes, not ${this.pieceLength}`,
      );
    }
    if (this.seen[index]) {
      throw new ErasureError(
        "bad-pieces",
        `data piece ${index} was added twice`,
      );
    }
    this.seen[index] = true;
    for (let i = 0; i < this.m; i++) {
      mulAddInto(
        this.parity[i] as Uint8Array,
        piece,
        parityCoefficient(this.k, this.m, i, index),
      );
    }
  }

  /** The m parity pieces, once every data piece has been added. */
  finish(): Uint8Array[] {
    const missing = this.seen.indexOf(false);
    if (missing !== -1) {
      throw new ErasureError(
        "bad-pieces",
        `data piece ${missing} was never added`,
      );
    }
    return this.parity;
  }
}

/** The m parity pieces of k data pieces held in memory, all of one length. */
export function encodeParity(
  data: readonly Uint8Array[],
  m: number,
): Uint8Array[] {
  const first = data[0];
  if (first === undefined) {
    throw new ErasureError("bad-shape", "a group has at least one data piece");
  }
  const encoder = new ParityEncoder(data.length, m, first.length);
  data.forEach((piece, index) => {
    encoder.add(index, piece);
  });
  return encoder.finish();
}

/**
 * How to make piece `want` from `k` pieces that are alive: read the pieces numbered `from`, in that order, multiply
 * each by the matching number in `coefficients` and add them up (`applyRecipe`). The recipe depends only on which
 * pieces are used, never on their bytes, so it is worked out once and applied slice by slice.
 */
export type Recipe = {
  k: number;
  m: number;
  /** The piece to make. */
  want: number;
  /** The k pieces to read, lowest numbers first, so data pieces are preferred over parity (or just `want`, if alive). */
  from: number[];
  /** One number per piece in `from`. */
  coefficients: Uint8Array;
};

/**
 * The recipe for piece `want` from the pieces numbered in `alive` (any order; a number listed twice counts once).
 * Throws "too-few-pieces" when fewer than k different pieces are alive. When `want` is itself alive the recipe is just
 * that piece, copied.
 */
export function recipeFor(
  k: number,
  m: number,
  alive: readonly number[],
  want: number,
): Recipe {
  checkShape(k, m);
  pieceNumber(k, m, want);
  const distinct = new Set<number>();
  for (const index of alive) {
    pieceNumber(k, m, index);
    distinct.add(index);
  }
  if (distinct.size < k) {
    throw new ErasureError(
      "too-few-pieces",
      `${distinct.size} pieces are alive and ${k} are needed to rebuild a piece`,
    );
  }
  if (distinct.has(want)) {
    return { k, m, want, from: [want], coefficients: Uint8Array.of(1) };
  }
  const from = [...distinct].sort((a, b) => a - b).slice(0, k);
  // Find c with sum_r c[r] * G[from[r]] = G[want], where G[i] is generator row i: a k by k system whose columns are the
  // rows of `from`. Gauss-Jordan on [A | g], A[row][r] = G[from[r]][row].
  const rows = from.map((index) => generatorRow(k, m, index));
  const goal = generatorRow(k, m, want);
  const a: Uint8Array[] = [];
  for (let row = 0; row < k; row++) {
    const line = new Uint8Array(k + 1);
    for (let r = 0; r < k; r++)
      line[r] = (rows[r] as Uint8Array)[row] as number;
    line[k] = goal[row] as number;
    a.push(line);
  }
  for (let col = 0; col < k; col++) {
    let pivot = col;
    while (pivot < k && (a[pivot] as Uint8Array)[col] === 0) pivot++;
    if (pivot === k) {
      // Cannot happen for this matrix; failing closed beats returning a wrong recipe.
      throw new ErasureError(
        "bad-shape",
        "the chosen pieces do not determine the wanted one",
      );
    }
    [a[col], a[pivot]] = [a[pivot] as Uint8Array, a[col] as Uint8Array];
    const line = a[col] as Uint8Array;
    const scale = inv(line[col] as number);
    for (let x = col; x <= k; x++) line[x] = mul(line[x] as number, scale);
    for (let row = 0; row < k; row++) {
      if (row === col) continue;
      const other = a[row] as Uint8Array;
      const factor = other[col] as number;
      if (factor === 0) continue;
      mulAddInto(other, line, factor);
    }
  }
  const coefficients = new Uint8Array(k);
  for (let r = 0; r < k; r++)
    coefficients[r] = (a[r] as Uint8Array)[k] as number;
  return { k, m, want, from, coefficients };
}

/**
 * Piece `recipe.want`, made from `sources` (the pieces named in `recipe.from`, in the same order, all one length).
 * `into` may be given to write the result into a buffer of that length instead of a new one; it is overwritten.
 */
export function applyRecipe(
  recipe: Recipe,
  sources: readonly Uint8Array[],
  into?: Uint8Array,
): Uint8Array {
  if (sources.length !== recipe.from.length) {
    throw new ErasureError(
      "bad-pieces",
      `the recipe reads ${recipe.from.length} pieces, ${sources.length} were given`,
    );
  }
  const length = (sources[0] as Uint8Array).length;
  for (const source of sources) {
    if (source.length !== length) {
      throw new ErasureError("bad-pieces", "pieces must all be one length");
    }
  }
  if (length < 1) {
    throw new ErasureError("bad-pieces", "a piece has at least one byte");
  }
  const out = into ?? new Uint8Array(length);
  if (out.length !== length) {
    throw new ErasureError("bad-pieces", "the buffer must be a piece long");
  }
  out.fill(0);
  sources.forEach((source, r) => {
    mulAddInto(out, source, recipe.coefficients[r] as number);
  });
  return out;
}

/** A piece and its number in the group. */
export type NumberedPiece = { index: number; bytes: Uint8Array };

/**
 * Pieces `want` (any numbers, data or parity) made from the pieces in `have`, which must be at least k with different
 * numbers and one length. A wanted piece that is in `have` is returned as it is (the same array). Two pieces under one
 * number are refused, even when equal: a caller that mixed up its sources should hear about it.
 */
export function recoverPieces(
  k: number,
  m: number,
  have: readonly NumberedPiece[],
  want: readonly number[],
): Uint8Array[] {
  checkShape(k, m);
  const byIndex = new Map<number, Uint8Array>();
  let length: number | undefined;
  for (const { index, bytes } of have) {
    pieceNumber(k, m, index);
    if (byIndex.has(index)) {
      throw new ErasureError(
        "bad-pieces",
        `two pieces were given as piece ${index}`,
      );
    }
    length ??= bytes.length;
    if (bytes.length !== length || length < 1) {
      throw new ErasureError(
        "bad-pieces",
        "pieces must all be one length of at least one byte",
      );
    }
    byIndex.set(index, bytes);
  }
  const alive = [...byIndex.keys()];
  return want.map((index) => {
    pieceNumber(k, m, index);
    const direct = byIndex.get(index);
    if (direct !== undefined) return direct;
    const recipe = recipeFor(k, m, alive, index);
    return applyRecipe(
      recipe,
      recipe.from.map((i) => byIndex.get(i) as Uint8Array),
    );
  });
}

/** The k data pieces, rebuilt from any k or more of the k + m pieces. */
export function decodeData(
  k: number,
  m: number,
  have: readonly NumberedPiece[],
): Uint8Array[] {
  return recoverPieces(
    k,
    m,
    have,
    Array.from({ length: k }, (_, i) => i),
  );
}
