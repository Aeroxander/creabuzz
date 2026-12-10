import { fromHex, hex, keccak } from "@creaton/core/pq/hex.ts";
import type { PinSet } from "@creaton/core/pq/pq-reads.ts";

/**
 * The code the agent wallet's stand-in network serves for its contracts (`fake-pq-chain.ts`), and the pins that describe it.
 *
 * A stand-in cannot hold the real contracts' code, so it serves one marker in its place, and the browser specs' copy of the
 * page checks it against `STAND_IN_PINS` (`pq-stand-in-checker.ts`, swapped in when that copy is built). The marker is not
 * any pinned code: the real check refuses it (`fake-pq-chain.test.mjs` runs the real check on it), so nothing here can make a
 * real build accept a look-alike.
 */

/** A short text that stands where a contract's code would be. It is not a contract. */
export const MARKER_CODE = hex(
  new TextEncoder().encode("creaton agent wallet stand-in: not a contract"),
);

/** The same marker with one byte changed: a look-alike the stand-in's own check must refuse. */
export const LOOK_ALIKE_CODE = hex(
  new TextEncoder().encode("creaton agent wallet stand-in: not a contracT"),
);

const bytes = fromHex(MARKER_CODE);
const hash = keccak(bytes);
const part = { maskedCodeHash: hash, bytes: bytes.length, immutables: [] };

/** What the stand-in's check holds the stand-in's contracts to: every contract is the marker. */
export const STAND_IN_PINS: PinSet = {
  f1600CodeHash: hash,
  implementation: part,
  factory: part,
  verifier: part,
  registry: part,
};
