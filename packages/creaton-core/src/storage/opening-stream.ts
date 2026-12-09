// What to open a deal with for a file that arrives a piece at a time (read back from a server, for example), worked out
// without ever holding the file: the same three values `dealOpening` gives for the whole file in memory.
//
// It keeps a running sha256, one chunk of at most 1,024 bytes still filling, and at most one finished subtree per height
// of the chunk tree (a binary carry: adding a leaf joins equal-height subtrees as a counter carries a digit). That is
// O(log n) hashes for a file of n chunks, so a long 4K pack costs a few kilobytes. At the end the tree is padded with
// zero leaves (32 zero bytes, as `chunk-tree.ts` pads it) by joining with precomputed all-zero subtrees, never by
// adding zero leaves one at a time.

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { CHUNK_BYTES, chunkLeaf, treeNode } from "./chunk-tree.ts";
import type { DealOpening } from "./deal.ts";

/** The bytes that arrived are not the file that was expected: more bytes, another length or another hash. */
export class OpeningMismatch extends Error {}

/** The root of an all-zero subtree of each height: height 0 is the zero leaf itself. */
const ZEROS: Uint8Array[] = [new Uint8Array(32)];
function zeroAt(height: number): Uint8Array {
  while (ZEROS.length <= height) {
    const below = ZEROS[ZEROS.length - 1] as Uint8Array;
    ZEROS.push(treeNode(below, below));
  }
  return ZEROS[height] as Uint8Array;
}

/**
 * Works out a file's deal opening from its bytes as they arrive, in any split. `expected` names the file the bytes must
 * be (its sha256 and length): more bytes than that throw as soon as they arrive, and another hash or length throws at
 * `finish`. A stream that threw, or finished, takes nothing more.
 */
export class OpeningStream {
  private readonly hash = sha256.create();
  private readonly chunk = new Uint8Array(CHUNK_BYTES);
  private filled = 0;
  /** `subtrees[h]` is a finished subtree of 2^h leaves waiting for its right sibling, or null. */
  private readonly subtrees: (Uint8Array | null)[] = [];
  private leaves = 0;
  private length = 0;
  private done = false;
  private readonly expected: { hash: string; bytes: number } | null;

  constructor(expected?: { hash: string; bytes: number }) {
    this.expected = expected
      ? {
          hash: expected.hash.replace(/^0x/, "").toLowerCase(),
          bytes: expected.bytes,
        }
      : null;
  }

  /** Take the next bytes of the file. */
  push(bytes: Uint8Array): void {
    if (this.done) throw new Error("this opening is finished");
    if (this.expected && this.length + bytes.length > this.expected.bytes) {
      this.done = true;
      throw new OpeningMismatch(
        `the file is longer than the ${this.expected.bytes} bytes expected`,
      );
    }
    this.hash.update(bytes);
    this.length += bytes.length;
    let at = 0;
    while (at < bytes.length) {
      const take = Math.min(CHUNK_BYTES - this.filled, bytes.length - at);
      this.chunk.set(bytes.subarray(at, at + take), this.filled);
      this.filled += take;
      at += take;
      if (this.filled === CHUNK_BYTES) this.addLeaf(chunkLeaf(this.chunk));
    }
  }

  private addLeaf(leaf: Uint8Array): void {
    this.filled = 0;
    this.leaves += 1;
    let carry = leaf;
    let height = 0;
    for (;;) {
      const left = this.subtrees[height];
      if (!left) break;
      carry = treeNode(left, carry);
      this.subtrees[height] = null;
      height += 1;
    }
    this.subtrees[height] = carry;
  }

  /** The file's opening: its 0x sha256, its tree root and its length. Throws when nothing arrived or it is not the expected file. */
  finish(): DealOpening {
    if (this.done) throw new Error("this opening is finished");
    this.done = true;
    if (this.filled > 0)
      this.addLeaf(chunkLeaf(this.chunk.subarray(0, this.filled)));
    if (this.length === 0)
      throw new Error("a file must have at least one byte");
    const file = bytesToHex(this.hash.digest());
    if (this.expected && this.length !== this.expected.bytes)
      throw new OpeningMismatch(
        `the file has ${this.length} bytes, not the ${this.expected.bytes} expected`,
      );
    if (this.expected && file !== this.expected.hash)
      throw new OpeningMismatch("the file is not the one expected");
    let depth = 0;
    while (2 ** depth < this.leaves) depth += 1;
    // Join every waiting subtree, lowest first, with what lies to its right: the part already joined, or zero padding.
    let right: Uint8Array | null = null;
    for (let height = 0; height < depth; height += 1) {
      const left = this.subtrees[height];
      if (left) right = treeNode(left, right ?? zeroAt(height));
      else if (right) right = treeNode(right, zeroAt(height));
    }
    const root = right ?? (this.subtrees[depth] as Uint8Array);
    return {
      file: `0x${file}`,
      tree: `0x${bytesToHex(root)}`,
      size: this.length,
    };
  }
}
