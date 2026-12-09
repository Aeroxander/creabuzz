// The storage network's hash tree, pinned to the same values the contract's own test pins
// (contracts/stake/test/StorageNetwork.t.sol, `test_chunkTree_matchesTheClientLibrary`), so the client and the
// contract cannot drift apart unnoticed. Files are INVENTED: byte i is (i * 31 + floor(i / 256) * 17 + 7) mod 256, so no
// two chunks of a file are alike.
// Run with: node --experimental-strip-types --test src/storage/chunk-tree.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  CHUNK_BYTES,
  chunkAt,
  chunkCount,
  chunkLeaf,
  chunkProof,
  chunkProves,
  chunkRoot,
  dealRoot,
  drawnChunk,
  fileRoot,
  leavesOf,
  pathOfLeaves,
  rootOfLeaves,
} from "./chunk-tree.ts";

const fileOf = (n) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + (i >> 8) * 17 + 7) & 0xff);

const ROOTS = [
  [1, "0x536de30aa2aad680c7e3512b12387344f306b6a0405517401959f8ff4a5e8cf7"],
  [1024, "0xdb832278aa1f9b7fab443453f095aa476124a1d7e69db0d736b9f275f7d610f8"],
  [1025, "0xfe50297859cbd8e08c127d7f785f31bdbca63704d9979170b1ef0c13f515704a"],
  [3149, "0x09dc4caa0a042279aa06b293353401cb2cd355839c276a678e6b3b2bea80ad2e"],
  [4096, "0x273f21515a4d9d2ea9f1e7cfa9bb2de2a3068bf31693d87ccea0f71e006f319d"],
  [5000, "0xd47e54293d40d161a35b3342f7c9244c25dc048666eba6548b321b8cfc04a3f8"],
];

test("roots match the contract's for one chunk, whole chunks, a short last chunk and padded trees", () => {
  for (const [size, root] of ROOTS) {
    assert.equal(chunkRoot(fileOf(size)), root, `${size} bytes`);
  }
});

// What `StorageNetwork.rootFor` gives for the same files (pinned in the contract's test too).
const DEAL_ROOTS = [
  [1, "0x96a39b81216fece5a3c569cd502e1b0bf6617a52518e6a55ff71ca0efb5a0540"],
  [1024, "0xc8cd2048e7f9c2dc805892ab6211656a918e5cd836dc09229ab771ded37fd9ca"],
  [4096, "0xf099664ac459aa19b49dfec262428bf87738097a2c5e65f63070ea41912c37a5"],
  [5000, "0xb05e68c9f4d7a03a572812e1f7677437157f5e338676f8b87444242d061df624"],
];

test("the root a deal keeps matches the contract's, and names the file's length", () => {
  for (const [size, root] of DEAL_ROOTS) {
    assert.equal(fileRoot(fileOf(size)), root, `${size} bytes`);
    assert.equal(dealRoot(chunkRoot(fileOf(size)), size), root);
  }
  // four whole chunks named one byte short: the same tree, another root, so an operator's check catches it
  const whole = fileOf(4096);
  assert.notEqual(dealRoot(chunkRoot(whole), 4095), fileRoot(whole));
  // a length that crosses 2^32 keeps all eight bytes
  const tree = chunkRoot(whole);
  assert.notEqual(dealRoot(tree, 2 ** 32 + 4096), dealRoot(tree, 4096));
  assert.equal(
    dealRoot(tree.toUpperCase().replace("0X", "0x"), 4096),
    DEAL_ROOTS[2][1],
  );
  assert.throws(() => dealRoot(tree, 0));
  assert.throws(() => dealRoot(tree.slice(0, 40), 4096));
  assert.throws(() => dealRoot("0xzz", 4096));
});

test("a path matches the contract's, zero padding included", () => {
  assert.deepEqual(chunkProof(fileOf(5000), 4).path, [
    "0x0000000000000000000000000000000000000000000000000000000000000000",
    "0xc07a1e8b7e0057673fdc2affe190d8a960c5fe615663f27b7ce84f3d93ef92a6",
    "0x273f21515a4d9d2ea9f1e7cfa9bb2de2a3068bf31693d87ccea0f71e006f319d",
  ]);
  assert.deepEqual(chunkProof(fileOf(3149), 2).path, [
    "0x5dbb2444cfb2c944ba41ae4052eaeb6904d529057c2afc14e9ede6aa97942642",
    "0xc9e8f42c21fa97892bbc5637b8b9588e36131e0216893b1d16cfcc543f48963e",
  ]);
  // a file of one chunk: the root is its leaf and the path is empty
  assert.deepEqual(chunkProof(fileOf(700), 0).path, []);
});

test("every chunk of a file proves, and the leaves alone give the same root and paths", () => {
  for (const size of [1, 1023, 1024, 1025, 2048, 3149, 9 * 1024 + 5]) {
    const file = fileOf(size);
    const root = fileRoot(file);
    const leaves = leavesOf(file);
    assert.equal(rootOfLeaves(leaves), chunkRoot(file));
    for (let index = 0; index < chunkCount(size); index++) {
      const { chunk, path } = chunkProof(file, index);
      assert.deepEqual(pathOfLeaves(leaves, index), path);
      assert.equal(chunkProves({ root, size, index, chunk, path }), true);
    }
  }
});

test("nothing but the right chunk at the right place proves", () => {
  const size = 3149;
  const file = fileOf(size);
  const root = fileRoot(file);
  const { chunk, path } = chunkProof(file, 1);
  const good = { root, size, index: 1, chunk, path };
  assert.equal(chunkProves(good), true);
  const changed = chunk.slice();
  changed[10] ^= 1;
  assert.equal(chunkProves({ ...good, chunk: changed }), false);
  assert.equal(chunkProves({ ...good, index: 0 }), false);
  assert.equal(chunkProves({ ...good, index: 4 }), false);
  assert.equal(chunkProves({ ...good, chunk: chunk.subarray(0, 1000) }), false);
  assert.equal(chunkProves({ ...good, path: path.slice(0, 1) }), false);
  assert.equal(chunkProves({ ...good, path: [...path, path[0]] }), false);
  assert.equal(chunkProves({ ...good, path: ["0xzz", path[1]] }), false);
  // another length is another root, for every chunk and not only the last
  assert.equal(chunkProves({ ...good, size: size + 1 }), false);
  const last = chunkProof(file, 3);
  assert.equal(chunkProves({ root, size, index: 3, ...last }), true);
  assert.equal(chunkProves({ root, size: size + 1, index: 3, ...last }), false);
  // the tree's own root is not a deal's root
  assert.equal(chunkProves({ ...good, root: chunkRoot(file) }), false);
  // the last chunk with a byte too many: the right path, the wrong length
  assert.equal(
    chunkProves({
      root,
      size,
      index: 3,
      chunk: Uint8Array.from([...last.chunk, 0]),
      path: last.path,
    }),
    false,
  );
  assert.equal(chunkProves({ ...good, size: 0 }), false);
  // an index past the last chunk, with the chunk and path of index 1: index 5 takes the same turns up a tree of four
  // leaves as index 1, so only the bound on the index refuses it
  assert.equal(chunkProves({ ...good, index: 5 }), false);
  // a deal that names 4,095 bytes over the tree of a 4,096-byte file: the full last chunk hashes up to the tree, and
  // only its length refuses it, as the contract refuses it (`test_prove_theLastChunkMustHaveTheLengthTheDealNamed`)
  const full = fileOf(4096);
  const lying = chunkProof(full, 3);
  assert.equal(lying.chunk.length, CHUNK_BYTES);
  assert.equal(
    chunkProves({
      root: dealRoot(chunkRoot(full), 4095),
      size: 4095,
      index: 3,
      ...lying,
    }),
    false,
  );
  assert.equal(
    chunkProves({
      root: dealRoot(chunkRoot(full), 4096),
      size: 4096,
      index: 3,
      ...lying,
    }),
    true,
  );
  // an inner node of the tree cannot be passed off as a chunk: leaves and nodes are hashed differently
  assert.equal(chunkLeaf(fileOf(64)).length, 32);
  assert.notEqual(
    chunkRoot(fileOf(2048)),
    `0x${Buffer.from(chunkLeaf(Uint8Array.from([...leavesOf(fileOf(2048))[0], ...leavesOf(fileOf(2048))[1]]))).toString("hex")}`,
  );
});

test("the chunk a period draws matches the contract's, pinned against cast", () => {
  // cast keccak $(cast abi-encode "f(bytes32,uint256,address)" 0x11…11 7 0x7099…79C8)
  //   = 0xa571196ead748cc03fa2c35228184ba0684ef9ce7988e1857c0f6a18454a6b63
  const base = {
    seed: `0x${"11".repeat(32)}`,
    dealId: 7n,
    operator: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  };
  assert.equal(drawnChunk({ ...base, size: 977 * CHUNK_BYTES }), 115);
  assert.equal(drawnChunk({ ...base, size: 5000 }), 0);
  assert.equal(drawnChunk({ ...base, size: 12 }), 0);
  assert.notEqual(
    drawnChunk({ ...base, dealId: 8n, size: 977 * CHUNK_BYTES }),
    115,
  );
});

test("bad input is refused in words", () => {
  assert.throws(() => chunkCount(0), /at least one byte/);
  assert.throws(() => chunkAt(fileOf(10), 1), /no chunk 1/);
  assert.throws(() => chunkLeaf(new Uint8Array(1025)), /between 1 and 1,024/);
  assert.throws(() => pathOfLeaves(leavesOf(fileOf(10)), 2), /no chunk 2/);
});
