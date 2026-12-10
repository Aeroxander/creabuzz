// Stand-ins the keep-send tests share (`keep-send.test.mjs`, `keep-deliver.test.mjs`, `keep-receivers.test.mjs`): signed
// announcements, deals with seats, and a file's bytes with the part that names it. Not a test itself.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  parseAnnouncement,
  signAnnouncement,
} from "@creaton/core/storage/receive-announcement.ts";

const ZERO = `0x${"0".repeat(40)}`;
export const NETWORK = `0x${"ab".repeat(20)}`;
export const CHAIN = 31337;
export const NOW = 1_800_000_000;
export const ACCOUNT = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
export const OTHER = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";

const keyOf = (n) =>
  Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? n : 0));

/** The signed text of operator `n`'s announcement. */
export const announcementText = (n, patch = {}, rules = {}) =>
  signAnnouncement(
    {
      network: NETWORK,
      chain: CHAIN,
      url: `https://op${n}.example.org`,
      maxBytes: 1_000_000,
      issued: NOW - 10,
      expires: NOW + 1000,
      ...patch,
    },
    keyOf(n),
    rules,
  );
/** Operator `n`'s parsed announcement. */
export const announce = (n, patch = {}) =>
  parseAnnouncement(announcementText(n, patch)).value;
export const announced = (count) =>
  Array.from({ length: count }, (_, i) => announce(i + 1));

/** The record the community's server holds for an announcement text. */
export const eventOf = (text) => ({
  kind: 10063,
  tags: [
    ["t", "creaton-storage"],
    ["creaton-receive", text],
  ],
});

/** A file of `length` made-up bytes, with the part that names it. */
export function madeUp(length, salt = 1) {
  const bytes = Uint8Array.from(
    { length },
    (_, i) => (i * 31 + salt * 7 + (i >> 8)) & 0xff,
  );
  return { bytes, part: { hash: bytesToHex(sha256(bytes)), bytes: length } };
}

/** A deal as the chain reads it, for `part`, opened by `payer`, with `held` operators in its first seats. */
export function dealFor(
  part,
  { id = 3n, payer = ACCOUNT, held = [], seats = 3, root, ...more } = {},
) {
  return {
    id,
    stopped: false,
    deal: {
      payer,
      file: `0x${part.hash}`,
      root: (root ?? `0x${"cd".repeat(32)}`).toLowerCase(),
      size: part.bytes,
      first: 10,
      periods: 30,
      replicas: seats,
      closed: false,
      ...more,
    },
    seats: Array.from({ length: seats }, (_, i) => ({
      operator: held[i] ?? ZERO,
      next: 0,
      needs: 0n,
    })),
  };
}
