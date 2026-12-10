// Seeded randomness and small helpers for the erasure tests. Nothing here is random in the sense of changing from run
// to run: the same seed gives the same bytes, so a failure can be repeated.

/** A small seeded generator (mulberry32): returns a function giving numbers in [0, 1). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole number from `lo` to `hi`, both included. */
export const between = (rand, lo, hi) =>
  lo + Math.floor(rand() * (hi - lo + 1));

/** `n` seeded bytes. */
export function randomBytes(rand, n) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.floor(rand() * 256);
  return out;
}

/** `count` different numbers from 0 up to, not including, `n`, in a seeded order. */
export function pick(rand, n, count) {
  const all = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all.slice(0, count);
}

/** The error's code, or "no error" when the function did not throw. */
export function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    return error.code ?? `other: ${error.message}`;
  }
  return "no error";
}

/** The same bytes with one bit flipped at `at`. */
export function flipped(bytes, at = 0) {
  const copy = bytes.slice();
  copy[at] ^= 1;
  return copy;
}
