// Arithmetic in GF(256), the field of 256 values whose elements are bytes: the ground the erasure code stands on.
//
// Adding two bytes is XOR. Multiplying is polynomial multiplication modulo x^8 + x^4 + x^3 + x^2 + 1 (0x11d), the
// polynomial most Reed-Solomon codes use; 2 generates every non-zero byte, so multiplying is a table walk through
// powers of 2: a * b = 2^(log a + log b). Division by zero and the inverse of zero do not exist and throw.
//
// The code's output is what piece roots commit to, so this field is part of the format: another implementation
// must use the same polynomial and the same generator to produce the same parity bytes.
//
// Every function checks that its arguments are whole numbers from 0 to 255 and throws a RangeError otherwise, so a
// stray 256 or 1.5 can never index past a table and quietly give a wrong byte.

/** The reducing polynomial x^8 + x^4 + x^3 + x^2 + 1. */
export const POLYNOMIAL = 0x11d;

// EXP has 510 entries so that EXP[log a + log b] needs no `% 255`; LOG[0] is never read.
const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= POLYNOMIAL;
  }
  for (let i = 255; i < 510; i++) EXP[i] = EXP[i - 255] as number;
}

function byte(a: number, what = "a field element"): number {
  if (!Number.isInteger(a) || a < 0 || a > 255) {
    throw new RangeError(`${what} is a whole number from 0 to 255`);
  }
  return a;
}

/** a + b, which is also a - b: XOR. */
export function add(a: number, b: number): number {
  return byte(a) ^ byte(b);
}

/** a * b. */
export function mul(a: number, b: number): number {
  byte(a);
  byte(b);
  if (a === 0 || b === 0) return 0;
  return EXP[(LOG[a] as number) + (LOG[b] as number)] as number;
}

/** 1 / a. Throws for 0, which has no inverse. */
export function inv(a: number): number {
  if (byte(a) === 0) throw new RangeError("0 has no inverse");
  return EXP[255 - (LOG[a] as number)] as number;
}

/** a / b. Throws when b is 0. */
export function div(a: number, b: number): number {
  byte(a);
  if (byte(b) === 0) throw new RangeError("cannot divide by 0");
  if (a === 0) return 0;
  return EXP[(LOG[a] as number) + 255 - (LOG[b] as number)] as number;
}

/** a to the power n, for a whole n of 0 or more. 0 to the power 0 is 1. */
export function pow(a: number, n: number): number {
  byte(a);
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError("a power is a whole number of 0 or more");
  }
  if (n === 0) return 1;
  if (a === 0) return 0;
  return EXP[((LOG[a] as number) * (n % 255)) % 255] as number;
}

// The full product table, 256 rows of 256 bytes: row c maps b to c * b. Built on first use (64 KiB).
let table: Uint8Array | undefined;

/** Row `c` of the product table: a 256-entry map from b to c * b. Shared: do not write to it. */
export function mulRow(c: number): Uint8Array {
  byte(c);
  if (table === undefined) {
    const built = new Uint8Array(65536);
    for (let a = 1; a < 256; a++) {
      for (let b = 1; b < 256; b++) {
        built[a * 256 + b] = EXP[
          (LOG[a] as number) + (LOG[b] as number)
        ] as number;
      }
    }
    table = built;
  }
  return table.subarray(c * 256, c * 256 + 256);
}

/**
 * dst[i] ^= c * src[i] for every i: the one step erasure coding is made of. The two arrays must be the same length.
 * `c` 0 changes nothing and `c` 1 is a plain XOR.
 */
export function mulAddInto(dst: Uint8Array, src: Uint8Array, c: number): void {
  byte(c);
  if (dst.length !== src.length) {
    throw new RangeError("both arrays must be the same length");
  }
  if (c === 0) return;
  const n = src.length;
  if (c === 1) {
    for (let i = 0; i < n; i++)
      dst[i] = (dst[i] as number) ^ (src[i] as number);
    return;
  }
  const row = mulRow(c);
  for (let i = 0; i < n; i++) {
    dst[i] = (dst[i] as number) ^ (row[src[i] as number] as number);
  }
}
