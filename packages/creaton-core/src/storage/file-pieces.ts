// A file held as the pieces it was made from, in order, instead of as one run of bytes.
//
// A video's pack is its opening part and then every segment. An uploader already has those as separate arrays, and a
// long video at a large size is hundreds of megabytes, so joining them just to hash them would hold the video in
// memory twice. Everything a deal needs from a file (its sha256 name, its length, the root of its chunk tree) can be
// worked out by walking the pieces, and so can the bytes to send, one piece after another.
//
// The results are exactly those of the same functions over the joined file: chunks are 1,024 bytes counted from the
// start of the file, wherever the pieces happen to end.

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { CHUNK_BYTES, chunkLeaf, rootOfLeaves } from "./chunk-tree.ts";
import type { DealOpening } from "./deal.ts";

/** How many bytes the pieces hold together. */
export function piecesLength(pieces: readonly Uint8Array[]): number {
  let length = 0;
  for (const piece of pieces) length += piece.length;
  return length;
}

/** The pieces as one run of bytes. Only for files small enough to hold twice. */
export function joinPieces(pieces: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(piecesLength(pieces));
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}

/** The leaves of the file's chunk tree, one per 1,024 bytes of the file, as `leavesOf` gives them for the whole file. */
export function leavesOfPieces(pieces: readonly Uint8Array[]): Uint8Array[] {
  const leaves: Uint8Array[] = [];
  // A chunk that runs over the end of a piece is gathered here; one that lies inside a piece is hashed where it is.
  const carry = new Uint8Array(CHUNK_BYTES);
  let carried = 0;
  for (const piece of pieces) {
    let at = 0;
    if (carried > 0) {
      const take = Math.min(CHUNK_BYTES - carried, piece.length);
      carry.set(piece.subarray(0, take), carried);
      carried += take;
      at = take;
      if (carried < CHUNK_BYTES) continue;
      leaves.push(chunkLeaf(carry));
      carried = 0;
    }
    while (piece.length - at >= CHUNK_BYTES) {
      leaves.push(chunkLeaf(piece.subarray(at, at + CHUNK_BYTES)));
      at += CHUNK_BYTES;
    }
    if (at < piece.length) {
      carry.set(piece.subarray(at), 0);
      carried = piece.length - at;
    }
  }
  if (carried > 0) leaves.push(chunkLeaf(carry.subarray(0, carried)));
  if (leaves.length === 0)
    throw new Error("a file must have at least one byte");
  return leaves;
}

/** The file's name: its sha256 as 64 lowercase hex characters. */
export function hashOfPieces(pieces: readonly Uint8Array[]): string {
  const whole = sha256.create();
  for (const piece of pieces) whole.update(piece);
  return bytesToHex(whole.digest());
}

/**
 * What to open a deal with for a file held as pieces: the same three values `dealOpening` gives for the joined file.
 * Pass `hash` when the file's sha256 is already known (a pack's is worked out while it is built), to hash it once.
 */
export function openingOfPieces(
  pieces: readonly Uint8Array[],
  hash?: string,
): DealOpening {
  const tree = rootOfLeaves(leavesOfPieces(pieces));
  if (hash !== undefined && !/^[0-9a-f]{64}$/.test(hash)) {
    throw new Error("a file's name is 64 lowercase hex characters");
  }
  return {
    file: `0x${hash ?? hashOfPieces(pieces)}`,
    tree,
    size: piecesLength(pieces),
  };
}
