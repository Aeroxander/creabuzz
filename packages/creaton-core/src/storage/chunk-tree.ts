// The hash tree over a file's 1,024-byte chunks, exactly as the storage network's contract checks it
// (contracts/stake/src/StorageNetwork.sol, `_holds`). A deal is opened with this tree's root and the file's length,
// and keeps the two hashed together as its root; every period an operator shows one chunk and its path. Whoever opens
// a deal, and every operator before it takes a seat, builds the tree from the file's bytes with this module.
//
// The rule: a leaf is keccak256(0x00 ‖ chunk); a node is keccak256(0x01 ‖ left ‖ right); the leaves are padded with
// zero hashes up to the next power of two; the last chunk may be shorter than 1,024 bytes. A file of one chunk has a
// tree root equal to its only leaf and an empty path. A deal's root is keccak256(0x02 ‖ length as 8 bytes ‖ tree
// root), so a deal that names another length has another root.
//
// Before taking a seat: fetch the file, check its sha256 is the deal's file name, and check `fileRoot(file)` is the
// deal's root. Both must hold, or the seat cannot be proven and will be slashed.
//
// A large file never has to be in memory twice: hash it chunk by chunk with `chunkLeaf`, keep the leaves (32 bytes for
// every 1,024 of the file), and use `rootOfLeaves` and `pathOfLeaves`. An operator keeps the leaves beside the file so
// a proof reads one chunk from disk.

import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

/** Bytes in one chunk. The last chunk of a file may be shorter. */
export const CHUNK_BYTES = 1024;

const ZERO = new Uint8Array(32);

/** How many chunks a file of `size` bytes has. */
export function chunkCount(size: number): number {
  if (!Number.isSafeInteger(size) || size <= 0) {
    throw new Error("a file must have at least one byte");
  }
  return Math.ceil(size / CHUNK_BYTES);
}

/** Chunk `index` of a file held in memory. */
export function chunkAt(file: Uint8Array, index: number): Uint8Array {
  const count = chunkCount(file.length);
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new Error(`a file of ${count} chunks has no chunk ${index}`);
  }
  return file.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);
}

/** The leaf for one chunk. */
export function chunkLeaf(chunk: Uint8Array): Uint8Array {
  if (chunk.length === 0 || chunk.length > CHUNK_BYTES) {
    throw new Error("a chunk has between 1 and 1,024 bytes");
  }
  const input = new Uint8Array(1 + chunk.length);
  input.set(chunk, 1);
  return keccak_256(input);
}

/** The node over two children: keccak256(0x01 ‖ left ‖ right). */
export function treeNode(left: Uint8Array, right: Uint8Array): Uint8Array {
  const input = new Uint8Array(65);
  input[0] = 1;
  input.set(left, 1);
  input.set(right, 33);
  return keccak_256(input);
}

/** The leaves of a file held in memory, one per chunk. */
export function leavesOf(file: Uint8Array): Uint8Array[] {
  const count = chunkCount(file.length);
  const leaves: Uint8Array[] = [];
  for (let i = 0; i < count; i++) leaves.push(chunkLeaf(chunkAt(file, i)));
  return leaves;
}

function padded(leaves: readonly Uint8Array[]): Uint8Array[] {
  if (leaves.length === 0) throw new Error("a tree needs at least one leaf");
  let width = 1;
  while (width < leaves.length) width *= 2;
  const level = leaves.slice();
  while (level.length < width) level.push(ZERO);
  return level;
}

function up(level: readonly Uint8Array[]): Uint8Array[] {
  const next: Uint8Array[] = [];
  for (let i = 0; i < level.length; i += 2) {
    next.push(treeNode(level[i] as Uint8Array, level[i + 1] as Uint8Array));
  }
  return next;
}

/** The tree root over a file's leaves, as 0x-prefixed hex: what a deal is opened with, beside the file's length. */
export function rootOfLeaves(leaves: readonly Uint8Array[]): string {
  let level = padded(leaves);
  while (level.length > 1) level = up(level);
  return `0x${bytesToHex(level[0] as Uint8Array)}`;
}

/** The sibling hashes from leaf `index` up to the root, as 0x-prefixed hex: what a proof is sent with. */
export function pathOfLeaves(
  leaves: readonly Uint8Array[],
  index: number,
): string[] {
  if (!Number.isInteger(index) || index < 0 || index >= leaves.length) {
    throw new Error(`a file of ${leaves.length} chunks has no chunk ${index}`);
  }
  const path: string[] = [];
  let level = padded(leaves);
  let at = index;
  while (level.length > 1) {
    path.push(`0x${bytesToHex(level[at ^ 1] as Uint8Array)}`);
    level = up(level);
    at >>= 1;
  }
  return path;
}

/** The tree root of a file held in memory: what a deal is opened with, beside the file's length. */
export function chunkRoot(file: Uint8Array): string {
  return rootOfLeaves(leavesOf(file));
}

/**
 * The root a deal keeps for a file of `size` bytes whose tree root is `tree`: the contract's `rootFor`. Throws when
 * `tree` is not 32 bytes of hex or `size` is not a length a file can have.
 */
export function dealRoot(tree: string, size: number): string {
  chunkCount(size);
  const bare = tree.replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(bare)) {
    throw new Error("a tree root is 32 bytes of hex");
  }
  const input = new Uint8Array(41);
  input[0] = 2;
  new DataView(input.buffer).setBigUint64(1, BigInt(size));
  input.set(hexToBytes(bare), 9);
  return `0x${bytesToHex(keccak_256(input))}`;
}

/**
 * The root a deal for this file must show. An operator compares it with the deal's root before it takes a seat: a
 * deal that names another tree or another length has another root, and its seat could not be proven.
 */
export function fileRoot(file: Uint8Array): string {
  return dealRoot(chunkRoot(file), file.length);
}

/** The chunk a period drew and its path, for a file held in memory. */
export function chunkProof(
  file: Uint8Array,
  index: number,
): { chunk: Uint8Array; path: string[] } {
  return {
    chunk: chunkAt(file, index),
    path: pathOfLeaves(leavesOf(file), index),
  };
}

/**
 * Whether `chunk` is chunk `index` of the file a deal with this root and size names: the contract's own check, so a
 * proof can be tried before it is sent, and a file fetched from someone else can be checked chunk by chunk. `root` is
 * the deal's root (`fileRoot`), not the tree's.
 */
export function chunkProves(input: {
  root: string;
  size: number;
  index: number;
  chunk: Uint8Array;
  path: readonly string[];
}): boolean {
  const { root, size, index, chunk, path } = input;
  let count: number;
  try {
    count = chunkCount(size);
  } catch {
    return false;
  }
  if (!Number.isInteger(index) || index < 0 || index >= count) return false;
  const want = index + 1 === count ? size - index * CHUNK_BYTES : CHUNK_BYTES;
  if (chunk.length !== want) return false;
  let depth = 0;
  while (2 ** depth < count) depth++;
  if (path.length !== depth) return false;
  let hash = chunkLeaf(chunk);
  let at = index;
  for (const step of path) {
    let sibling: Uint8Array;
    try {
      sibling = hexToBytes(step.replace(/^0x/, ""));
    } catch {
      return false;
    }
    if (sibling.length !== 32) return false;
    hash = at % 2 === 0 ? treeNode(hash, sibling) : treeNode(sibling, hash);
    at = Math.floor(at / 2);
  }
  return dealRoot(`0x${bytesToHex(hash)}`, size) === root.toLowerCase();
}

function word(hex: string, what: string): Uint8Array {
  const bare = hex.replace(/^0x/, "");
  if (!/^[0-9a-fA-F]*$/.test(bare) || bare.length > 64) {
    throw new Error(`${what} is not a hex value of at most 32 bytes`);
  }
  return hexToBytes(bare.padStart(64, "0"));
}

/**
 * Which chunk a seat must show for a period: keccak256(abi.encode(seed, dealId, operator)) modulo the file's chunk
 * count, as the contract draws it (`_draw`). `seed` is the period's seed (`seedOf(period)`), `operator` the seat's
 * address.
 */
export function drawnChunk(input: {
  seed: string;
  dealId: bigint;
  operator: string;
  size: number;
}): number {
  const data = new Uint8Array(96);
  data.set(word(input.seed, "the seed"), 0);
  data.set(word(input.dealId.toString(16), "the deal"), 32);
  data.set(word(input.operator, "the operator"), 64);
  const drawn = BigInt(`0x${bytesToHex(keccak_256(data))}`);
  return Number(drawn % BigInt(chunkCount(input.size)));
}
