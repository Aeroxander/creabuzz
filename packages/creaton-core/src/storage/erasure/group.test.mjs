// The group record: building it, reading it strictly, checking pieces against it, and rebuilding a file from pieces.
// Run with: node --experimental-strip-types --test src/storage/erasure/group.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { fileRoot } from "../chunk-tree.ts";
import {
  buildGroup,
  describePiece,
  GROUP_VERSION,
  groupId,
  groupText,
  makeGroup,
  MAX_GROUP_BYTES,
  parseGroup,
  pieceFits,
  pieceLengthFor,
  rangeParts,
  readPlan,
  recoverFile,
  splitFile,
} from "./group.ts";
import { encodeParity } from "./rs-code.ts";
import {
  between,
  codeOf,
  flipped,
  pick,
  randomBytes,
  rng,
} from "./erasure-testing.mjs";

const numbered = (pieces, indexes) =>
  indexes.map((index) => ({ index, bytes: pieces[index] }));

test("a file is cut into plain data pieces, the last padded with zeros", () => {
  const rand = rng(20);
  for (let k = 1; k <= 8; k++) {
    for (let size = k * k; size <= k * k + 20; size++) {
      const file = randomBytes(rand, size);
      const pieces = splitFile(file, k);
      const length = pieceLengthFor(size, k);
      assert.equal(length, Math.ceil(size / k));
      assert.equal(pieces.length, k);
      const joined = new Uint8Array(k * length);
      pieces.forEach((p, j) => {
        assert.equal(p.length, length);
        joined.set(p, j * length);
      });
      assert.deepEqual(
        joined.subarray(0, size),
        file,
        "the data pieces ARE the file's bytes in order",
      );
      assert.ok(
        joined.subarray(size).every((b) => b === 0),
        "only zeros after the file",
      );
      // Whole pieces are views of the file, not copies.
      if (size % k === 0) assert.equal(pieces[0].buffer, file.buffer);
    }
  }
});

test("a file too short for its k is refused, so no data piece is all padding", () => {
  assert.equal(
    codeOf(() => splitFile(new Uint8Array(5), 4)),
    "bad-shape",
  ); // would be 2, 2, 1, 0
  assert.equal(
    codeOf(() => splitFile(new Uint8Array(6), 4)),
    "bad-shape",
  ); // 2, 2, 2, 0
  assert.equal(
    codeOf(() => splitFile(new Uint8Array(3), 4)),
    "bad-shape",
  );
  assert.equal(splitFile(new Uint8Array(7), 4).length, 4); // 2, 2, 2, 1
  assert.equal(
    codeOf(() => splitFile(new Uint8Array(0), 1)),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => splitFile(new Uint8Array(10), 0)),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => splitFile(new Uint8Array(10), 256)),
    "bad-shape",
  );
  assert.equal(splitFile(new Uint8Array(1), 1)[0].length, 1);
});

test("buildGroup: the record names the file and every piece, and the pieces fit it", () => {
  const rand = rng(21);
  const file = randomBytes(rand, 1000);
  const { group, pieces } = buildGroup(file, 4, 2);
  assert.equal(group.version, GROUP_VERSION);
  assert.equal(group.size, 1000);
  assert.equal(group.pieceLength, 250);
  assert.equal(group.pieces.length, 6);
  assert.equal(group.root, fileRoot(file));
  pieces.forEach((piece, i) => {
    assert.equal(piece.length, 250);
    assert.deepEqual(group.pieces[i], describePiece(piece));
    assert.ok(pieceFits(group, i, piece));
  });
  assert.deepEqual(
    pieces.slice(0, 4).flatMap((p) => [...p]),
    [...file],
  );
});

test("the record round-trips through its canonical text, and its id changes with any field", () => {
  const rand = rng(22);
  const { group } = buildGroup(randomBytes(rand, 300), 3, 2);
  const text = groupText(group);
  assert.deepEqual(parseGroup(text), group);
  assert.deepEqual(parseGroup(JSON.parse(text)), group);
  assert.equal(groupText(parseGroup(text)), text);
  assert.match(groupId(group), /^0x[0-9a-f]{64}$/);
  assert.equal(groupId(parseGroup(text)), groupId(group));
  const ids = new Set([groupId(group)]);
  const changed = (edit) => {
    const copy = JSON.parse(text);
    edit(copy);
    return groupId(copy);
  };
  ids.add(changed((g) => (g.pieces[4].root = g.pieces[3].root)));
  ids.add(changed((g) => (g.pieces[0].file = g.pieces[1].file)));
  ids.add(changed((g) => (g.file = g.root)));
  ids.add(changed((g) => (g.size += 1)));
  assert.equal(ids.size, 5);
});

test("a record that is not exactly right is refused whole", () => {
  const rand = rng(23);
  const { group } = buildGroup(randomBytes(rand, 300), 3, 2);
  const text = groupText(group);
  const object = () => JSON.parse(text);
  const refuse = (what, input) =>
    assert.equal(
      codeOf(() => parseGroup(input)),
      "bad-group",
      what,
    );
  refuse("spaces", JSON.stringify(object(), null, 1));
  refuse("a repeated key", text.replace('"k":3', '"k":3,"k":3'));
  refuse("not json", "{nope");
  refuse("empty", "");
  refuse("null", null);
  refuse("an array", []);
  refuse("a number", 5);
  refuse(
    "the number written another way",
    text.replace('"size":300', '"size":3e2'),
  );
  refuse("version 2", { ...object(), version: 2 });
  refuse(
    "no version",
    (() => {
      const o = object();
      delete o.version;
      return o;
    })(),
  );
  refuse("an extra field", { ...object(), note: "x" });
  refuse(
    "a missing field",
    (() => {
      const o = object();
      delete o.root;
      return o;
    })(),
  );
  refuse("k as text", { ...object(), k: "3" });
  refuse("k zero", { ...object(), k: 0 });
  refuse("k fraction", { ...object(), k: 1.5 });
  refuse("negative m", { ...object(), m: -1 });
  refuse("too many pieces", { ...object(), m: 253 });
  refuse("size zero", { ...object(), size: 0 });
  refuse("size too big", { ...object(), size: 2 ** 40 + 1 });
  refuse("size not a number", { ...object(), size: "300" });
  refuse("size too short for k", { ...object(), size: 4 });
  refuse("piece length wrong", { ...object(), pieceLength: 99 });
  refuse("piece length as text", { ...object(), pieceLength: "100" });
  refuse("one piece too few", {
    ...object(),
    pieces: object().pieces.slice(1),
  });
  refuse("one piece too many", {
    ...object(),
    pieces: [...object().pieces, object().pieces[0]],
  });
  refuse("pieces not a list", { ...object(), pieces: {} });
  refuse("uppercase hash", {
    ...object(),
    file: object().file.toUpperCase().replace("0X", "0x"),
  });
  refuse("no 0x", { ...object(), root: object().root.slice(2) });
  refuse("short hash", { ...object(), root: object().root.slice(0, 20) });
  refuse(
    "a piece with an extra field",
    (() => {
      const o = object();
      o.pieces[1].x = 1;
      return o;
    })(),
  );
  refuse(
    "a piece that is text",
    (() => {
      const o = object();
      o.pieces[1] = "0x";
      return o;
    })(),
  );
  refuse(
    "a null piece",
    (() => {
      const o = object();
      o.pieces[1] = null;
      return o;
    })(),
  );
  refuse(
    "a bad piece hash",
    (() => {
      const o = object();
      o.pieces[2].file = "0xzz";
      return o;
    })(),
  );
  // A hash with anything before or after it is not a hash (the anchors of the shape).
  for (const [what, edit] of [
    ["file", (o, f) => (o.file = f(o.file))],
    ["root", (o, f) => (o.root = f(o.root))],
    ["piece file", (o, f) => (o.pieces[1].file = f(o.pieces[1].file))],
    ["piece root", (o, f) => (o.pieces[1].root = f(o.pieces[1].root))],
  ]) {
    for (const [how, wrap] of [
      ["a trailing letter", (h) => `${h}a`],
      ["a leading prefix", (h) => `zz${h}`],
    ]) {
      const o = object();
      edit(o, wrap);
      refuse(`${what} with ${how}`, o);
      refuse(`${what} with ${how}, as text`, JSON.stringify(o));
    }
  }
  refuse("too large", ` ${"x".repeat(MAX_GROUP_BYTES)}`);
  refuse("a file hash of numbers", { ...object(), file: 5 });
  // The strictness is not blanket: the good record is still read.
  assert.deepEqual(parseGroup(text), group);
});

test("names that are not text are refused as a record, never accepted and crashed on later", () => {
  const rand = rng(36);
  const { group, pieces } = buildGroup(randomBytes(rand, 300), 3, 2);
  // A list holding one hash reads as that hash to a pattern test, and writes back as the same JSON text.
  const wrapped = JSON.parse(groupText(group));
  wrapped.pieces = wrapped.pieces.map((p) => ({
    file: [p.file],
    root: [p.root],
  }));
  const numberNames = JSON.parse(groupText(group));
  numberNames.pieces[2] = { file: 5, root: 6 };
  const mixedNames = JSON.parse(groupText(group));
  mixedNames.pieces[3].root = [mixedNames.pieces[3].root];
  const topLevel = JSON.parse(groupText(group));
  topLevel.file = [topLevel.file];
  for (const [what, record] of [
    ["every piece wrapped", wrapped],
    ["numbers", numberNames],
    ["one root wrapped", mixedNames],
    ["the file wrapped", topLevel],
  ]) {
    assert.equal(
      codeOf(() => parseGroup(record)),
      "bad-group",
      `${what}: object`,
    );
    assert.equal(
      codeOf(() => parseGroup(JSON.stringify(record))),
      "bad-group",
      `${what}: text`,
    );
    assert.equal(
      codeOf(() => makeGroup({ ...record, pieces: record.pieces })),
      "bad-group",
      `${what}: makeGroup`,
    );
  }
  assert.ok(pieceFits(group, 0, pieces[0]), "the real record still works");
});

test("sizes that cannot be stored are refused by the record itself, not only by the splitter", () => {
  const rand = rng(37);
  const { group } = buildGroup(randomBytes(rand, 300), 3, 2);
  const names = group.pieces;
  // Straight into makeGroup: its own size rules.
  for (const [what, size] of [
    ["smaller than k", 2],
    ["above the deal limit", 2 ** 40 + 1],
    ["zero", 0],
    ["a fraction", 100.5],
    ["not a number", Number.NaN],
    ["text", "100"],
  ]) {
    const code = codeOf(() =>
      makeGroup({
        file: group.file,
        root: group.root,
        size,
        k: 3,
        m: 2,
        pieces: names,
      }),
    );
    assert.ok(code === "bad-shape" || code === "bad-group", `${what}: ${code}`);
  }
  // Through parseGroup with a piece length that matches the bad size, so only the size rules can refuse it.
  for (const [what, size, pieceLength] of [
    ["smaller than k", 2, 1],
    ["above the deal limit", 2 ** 40 + 1, Math.ceil((2 ** 40 + 1) / 3)],
    ["a fraction", 100.5, 33.5],
    ["not a number", Number.NaN, Number.NaN],
  ]) {
    const record = { ...JSON.parse(groupText(group)), size, pieceLength };
    assert.equal(
      codeOf(() => parseGroup(record)),
      "bad-group",
      what,
    );
  }
});

test("with one data piece every piece IS the file, and the record must say so", () => {
  const rand = rng(24);
  const file = randomBytes(rand, 77);
  const { group, pieces } = buildGroup(file, 1, 2);
  for (const piece of group.pieces)
    assert.deepEqual(piece, { file: group.file, root: group.root });
  assert.deepEqual(pieces[2], file);
  const liar = JSON.parse(groupText(group));
  liar.pieces[2].root = describePiece(randomBytes(rand, 77)).root;
  assert.equal(
    codeOf(() => parseGroup(liar)),
    "bad-group",
  );
  assert.equal(
    codeOf(() =>
      makeGroup({
        file: group.file,
        root: group.root,
        size: 77,
        k: 1,
        m: 1,
        pieces: [group.pieces[0], liar.pieces[2]],
      }),
    ),
    "bad-group",
  );
});

test("pieceFits: the right bytes fit; a flipped bit, another length, another place or another number do not", () => {
  const rand = rng(25);
  const { group, pieces } = buildGroup(randomBytes(rand, 900), 3, 2);
  pieces.forEach((piece, i) => {
    assert.ok(pieceFits(group, i, piece));
    assert.ok(!pieceFits(group, i, flipped(piece, 0)));
    assert.ok(!pieceFits(group, i, flipped(piece, piece.length - 1)));
    assert.ok(!pieceFits(group, i, piece.subarray(1)));
    assert.ok(!pieceFits(group, i, piece.subarray(0, piece.length - 1)));
    assert.ok(!pieceFits(group, i, new Uint8Array(0)));
    assert.ok(!pieceFits(group, i, new Uint8Array([...piece, 0])));
    assert.ok(
      !pieceFits(group, (i + 1) % 5, piece),
      "a good piece in the wrong place",
    );
  });
  assert.ok(!pieceFits(group, 5, pieces[0]));
  assert.ok(!pieceFits(group, -1, pieces[0]));
  assert.ok(!pieceFits(group, 1.5, pieces[0]));
});

test("readPlan: all data alive is a direct read; otherwise k pieces, data first; below k nothing", () => {
  const rand = rng(26);
  const { group } = buildGroup(randomBytes(rand, 500), 4, 3);
  assert.deepEqual(readPlan(group, [0, 1, 2, 3, 4, 5, 6]), {
    ok: true,
    read: [0, 1, 2, 3],
    direct: true,
    rebuild: [],
  });
  assert.deepEqual(readPlan(group, [6, 5, 3, 2, 1, 0]), {
    ok: true,
    read: [0, 1, 2, 3],
    direct: true,
    rebuild: [],
  });
  assert.deepEqual(readPlan(group, [5, 0, 2, 3, 6]), {
    ok: true,
    read: [0, 2, 3, 5],
    direct: false,
    rebuild: [1],
  });
  assert.deepEqual(readPlan(group, [4, 5, 6, 3]), {
    ok: true,
    read: [3, 4, 5, 6],
    direct: false,
    rebuild: [0, 1, 2],
  });
  assert.deepEqual(readPlan(group, [0, 0, 1, 1, 2, 2]), {
    ok: false,
    alive: 3,
    needed: 4,
  });
  assert.deepEqual(readPlan(group, []), { ok: false, alive: 0, needed: 4 });
  assert.equal(
    codeOf(() => readPlan(group, [7])),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => readPlan(group, [-1])),
    "bad-shape",
  );
});

test("rangeParts: reading the parts of a range gives the file's bytes, for many seeded ranges", () => {
  const rand = rng(27);
  for (let round = 0; round < 200; round++) {
    const k = between(rand, 1, 7);
    const size = between(rand, k * k, 200);
    const file = randomBytes(rand, size);
    const { group, pieces } = buildGroup(file, k, between(rand, 0, 3));
    const start = between(rand, 0, size - 1);
    const end = between(rand, start + 1, size);
    const parts = rangeParts(group, start, end);
    const got = parts.flatMap((p) => [
      ...pieces[p.piece].subarray(p.from, p.to),
    ]);
    assert.deepEqual(
      got,
      [...file.subarray(start, end)],
      `k=${k} size=${size} ${start}..${end}`,
    );
    for (const p of parts)
      assert.ok(p.piece < k && p.from < p.to, "only data pieces, never empty");
  }
  const { group } = buildGroup(new Uint8Array(100), 4, 1);
  assert.deepEqual(rangeParts(group, 0, 100).length, 4);
  assert.deepEqual(rangeParts(group, 25, 26), [{ piece: 1, from: 0, to: 1 }]);
  assert.deepEqual(rangeParts(group, 24, 26), [
    { piece: 0, from: 24, to: 25 },
    { piece: 1, from: 0, to: 1 },
  ]);
  for (const [a, b] of [
    [-1, 5],
    [5, 5],
    [5, 101],
    [0, 0],
    [1.5, 3],
    [10, 5],
  ]) {
    assert.equal(
      codeOf(() => rangeParts(group, a, b)),
      "bad-shape",
      `${a}..${b}`,
    );
  }
});

test("seeded property: lose any m pieces and the file comes back exactly", () => {
  const rand = rng(28);
  for (let round = 0; round < 120; round++) {
    const k = between(rand, 1, 12);
    const m = between(rand, 0, 8);
    const size = between(rand, k * k, 400);
    const file = randomBytes(rand, size);
    const { group, pieces } = buildGroup(file, k, m);
    const lost = pick(rand, k + m, m);
    const keep = pieces.map((_, i) => i).filter((i) => !lost.includes(i));
    const result = recoverFile(group, numbered(pieces, keep));
    assert.deepEqual(result.file, file, `k=${k} m=${m} size=${size}`);
    assert.equal(result.file.length, size, "padding is cut off");
    assert.deepEqual(result.rejected, []);
    assert.equal(result.used.length, k);
  }
});

test("odd lengths: files of every size from just enough for k up to a few pieces over", () => {
  const rand = rng(29);
  for (const k of [1, 2, 3, 5, 7, 16]) {
    for (
      let size = 2 * k - 1 > 0 ? Math.max(1, 2 * k - 1) : 1;
      size < 2 * k + 40;
      size++
    ) {
      if (codeOf(() => splitFile(new Uint8Array(size), k)) !== "no error")
        continue;
      const file = randomBytes(rand, size);
      const { group, pieces } = buildGroup(file, k, 2);
      const keep = pieces.map((_, i) => i).slice(2);
      assert.deepEqual(
        recoverFile(group, numbered(pieces, keep)).file,
        file,
        `k=${k} size=${size}`,
      );
    }
  }
});

test("a corrupted piece is detected by its root and never used", () => {
  const rand = rng(30);
  const file = randomBytes(rand, 640);
  const { group, pieces } = buildGroup(file, 4, 2);
  // Every piece in turn is corrupted, with all the others offered: the file is still right and the bad one is named.
  for (let bad = 0; bad < 6; bad++) {
    const offered = pieces.map((p, i) => ({
      index: i,
      bytes: i === bad ? flipped(p, 3) : p,
    }));
    const result = recoverFile(group, offered);
    assert.deepEqual(result.file, file, `piece ${bad} corrupted`);
    assert.deepEqual(result.rejected, [bad]);
    assert.ok(!result.used.includes(bad));
  }
  // With exactly k offered and one corrupted, there are too few good ones: an error, never wrong bytes.
  const exactly = [0, 1, 2, 4].map((i) => ({
    index: i,
    bytes: i === 1 ? flipped(pieces[1], 0) : pieces[i],
  }));
  assert.equal(
    codeOf(() => recoverFile(group, exactly)),
    "too-few-pieces",
  );
  assert.throws(
    () => recoverFile(group, exactly),
    /3 good pieces were found and 4 are needed \(1 did not match/,
  );
  // A corrupted piece of any length, and one placed under another number, are set aside too.
  const odd = pieces.map((p, i) => ({
    index: i,
    bytes: i === 2 ? p.subarray(1) : p,
  }));
  assert.deepEqual(recoverFile(group, odd).rejected, [2]);
  const swapped = pieces.map((_, i) => ({
    index: i,
    bytes: pieces[(i + 1) % 6],
  }));
  assert.equal(
    codeOf(() => recoverFile(group, swapped)),
    "too-few-pieces",
  );
  // A bad copy listed before a good one for the same number does not hide the good one.
  const both = [
    { index: 0, bytes: flipped(pieces[0], 1) },
    ...numbered(pieces, [0, 1, 2, 3]),
  ];
  const result = recoverFile(group, both);
  assert.deepEqual(result.file, file);
  assert.deepEqual(result.rejected, []);
});

test("too few good pieces, and pieces outside the group, are errors", () => {
  const rand = rng(31);
  const { group, pieces } = buildGroup(randomBytes(rand, 200), 3, 2);
  assert.equal(
    codeOf(() => recoverFile(group, numbered(pieces, [0, 4]))),
    "too-few-pieces",
  );
  assert.equal(
    codeOf(() => recoverFile(group, [])),
    "too-few-pieces",
  );
  assert.equal(
    codeOf(() => recoverFile(group, [{ index: 5, bytes: pieces[0] }])),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => recoverFile(group, [{ index: -1, bytes: pieces[0] }])),
    "bad-shape",
  );
  // The same piece twice is one piece.
  assert.equal(
    codeOf(() =>
      recoverFile(group, numbered(pieces, [0, 0, 1, 1, 2, 2]).slice(0, 4)),
    ),
    "too-few-pieces",
  );
});

test("m = 0 and k = 1: no spare piece, and plain copies", () => {
  const rand = rng(32);
  const file = randomBytes(rand, 90);
  const none = buildGroup(file, 3, 0);
  assert.deepEqual(
    recoverFile(none.group, numbered(none.pieces, [2, 0, 1])).file,
    file,
  );
  assert.equal(
    codeOf(() => recoverFile(none.group, numbered(none.pieces, [0, 1]))),
    "too-few-pieces",
  );
  const single = buildGroup(file, 1, 0);
  assert.deepEqual(single.pieces[0], file);
  assert.deepEqual(
    recoverFile(single.group, numbered(single.pieces, [0])).file,
    file,
  );
  const copies = buildGroup(file, 1, 3);
  for (let i = 0; i < 4; i++)
    assert.deepEqual(
      recoverFile(copies.group, numbered(copies.pieces, [i])).file,
      file,
    );
});

test("a record that lies is caught: pieces that are good but are not the file it names", () => {
  const rand = rng(33);
  const real = randomBytes(rand, 300);
  const other = randomBytes(rand, 300);
  const { group, pieces } = buildGroup(other, 3, 2);
  // The uploader names another file's hash and root over these pieces.
  const lying = makeGroup({
    file: `0x${"ab".repeat(32)}`,
    root: fileRoot(real),
    size: 300,
    k: 3,
    m: 2,
    pieces: group.pieces,
  });
  assert.equal(
    codeOf(() => recoverFile(lying, numbered(pieces, [0, 1, 2]))),
    "inconsistent-group",
  );
  // Parity made from other bytes than the data it is listed with: any k pieces that include it give another file.
  const { group: g, pieces: p } = buildGroup(real, 3, 2);
  const wrongParity = encodeParity(splitFile(other, 3), 2);
  const mixed = makeGroup({
    file: g.file,
    root: g.root,
    size: 300,
    k: 3,
    m: 2,
    pieces: [...g.pieces.slice(0, 3), ...wrongParity.map(describePiece)],
  });
  assert.deepEqual(
    recoverFile(mixed, numbered([...p.slice(0, 3), ...wrongParity], [0, 1, 2]))
      .file,
    real,
  );
  assert.equal(
    codeOf(() =>
      recoverFile(
        mixed,
        numbered([...p.slice(0, 3), ...wrongParity], [0, 3, 4]),
      ),
    ),
    "inconsistent-group",
  );
});

test("padding after the file's last byte must be zeros", () => {
  const rand = rng(34);
  const file = randomBytes(rand, 301); // 3 pieces of 101: two bytes of padding in the last
  const real = buildGroup(file, 3, 2).group;
  const data = splitFile(file, 3);
  data[2] = data[2].slice();
  data[2][100] = 7; // a byte of padding that is not zero
  const pieces = [...data, ...encodeParity(data, 2)];
  const group = makeGroup({
    file: real.file,
    root: real.root,
    size: 301,
    k: 3,
    m: 2,
    pieces: pieces.map(describePiece),
  });
  // Every piece fits its root, and the cut file is exactly right, yet the record is refused for its padding.
  assert.ok(pieces.every((p, i) => pieceFits(group, i, p)));
  assert.equal(
    codeOf(() => recoverFile(group, numbered(pieces, [0, 1, 2]))),
    "inconsistent-group",
  );
  assert.throws(
    () => recoverFile(group, numbered(pieces, [0, 1, 2])),
    /padding/,
  );
});

test("a larger file, as a few hundred KiB, round trips with the maximum loss", () => {
  const rand = rng(35);
  const file = randomBytes(rand, 300_001);
  const { group, pieces } = buildGroup(file, 10, 5);
  assert.equal(group.pieceLength, 30_001);
  const keep = pick(rand, 15, 10);
  assert.deepEqual(recoverFile(group, numbered(pieces, keep)).file, file);
});
