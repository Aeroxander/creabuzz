// The tree root of a file that arrives in pieces, with memory that does not grow with the file (`chunk-tree.ts` holds the
// rule and the one-shot form). A receiver feeds it each piece as it is written to disk, so the check that the file is
// the deal's costs a little time per piece and never one long stall at the end, and the file is never read back whole.
//
// Leaves are merged as they complete, like the digits of a binary counter, so at most one hash per tree level is held
// (about 40 for any file a deal can name). The leaves that pad the file up to a power of two are all zero, so the
// subtrees over them have one known hash per level and are never hashed one by one.

import { CHUNK_BYTES, chunkLeaf, dealRoot, treeNode } from "./chunk-tree.ts";
import { bytesToHex } from "@noble/hashes/utils.js";

const ZERO = new Uint8Array(32);

/** The same bytes as `fileRoot` over the whole file, fed in any pieces: `add(piece)` as they arrive, then `finish()`. */
export class StreamedRoot {
  /** A subtree's hash by its height, for the subtrees finished so far: at most one per height, tallest first. */
  private stack: { height: number; hash: Uint8Array }[] = [];
  private carry = new Uint8Array(CHUNK_BYTES);
  private carried = 0;
  private total = 0;

  /** Bytes fed so far. */
  get length(): number {
    return this.total;
  }

  private push(leaf: Uint8Array): void {
    let hash = leaf;
    let height = 0;
    for (;;) {
      const top = this.stack[this.stack.length - 1];
      if (top === undefined || top.height !== height) break;
      this.stack.pop();
      hash = treeNode(top.hash, hash);
      height += 1;
    }
    this.stack.push({ height, hash });
  }

  /** Take the next bytes of the file. */
  add(piece: Uint8Array): void {
    this.total += piece.length;
    let at = 0;
    if (this.carried > 0) {
      const take = Math.min(CHUNK_BYTES - this.carried, piece.length);
      this.carry.set(piece.subarray(0, take), this.carried);
      this.carried += take;
      at = take;
      if (this.carried < CHUNK_BYTES) return;
      this.push(chunkLeaf(this.carry));
      this.carried = 0;
    }
    while (piece.length - at >= CHUNK_BYTES) {
      this.push(chunkLeaf(piece.subarray(at, at + CHUNK_BYTES)));
      at += CHUNK_BYTES;
    }
    if (at < piece.length) {
      this.carry.set(piece.subarray(at), 0);
      this.carried = piece.length - at;
    }
  }

  /** The deal root for the bytes fed (`fileRoot`'s answer); throws for a file of no bytes. Ends the feeding. */
  finish(): string {
    if (this.total === 0) throw new Error("a file must have at least one byte");
    if (this.carried > 0) {
      this.push(chunkLeaf(this.carry.subarray(0, this.carried)));
      this.carried = 0;
    }
    // the hash of a subtree of 2^height padding leaves, built once per height as it is needed
    const empty: Uint8Array[] = [ZERO];
    const emptyOf = (height: number): Uint8Array => {
      while (empty.length <= height) {
        const last = empty[empty.length - 1] as Uint8Array;
        empty.push(treeNode(last, last));
      }
      return empty[height] as Uint8Array;
    };
    // the lowest subtree is padded up to the height of the one before it, merged with it, and so on up to one tree
    const stack = this.stack.slice();
    let acc = stack.pop() as { height: number; hash: Uint8Array };
    for (let prev = stack.pop(); prev !== undefined; prev = stack.pop()) {
      while (acc.height < prev.height)
        acc = {
          height: acc.height + 1,
          hash: treeNode(acc.hash, emptyOf(acc.height)),
        };
      acc = { height: prev.height + 1, hash: treeNode(prev.hash, acc.hash) };
    }
    return dealRoot(`0x${bytesToHex(acc.hash)}`, this.total);
  }
}
