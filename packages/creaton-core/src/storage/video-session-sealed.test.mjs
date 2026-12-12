// A private video in the player's reading loop: the key comes first, each segment is checked against the list's hash
// and only then unscrambled, and a public video takes the path it always took.
// Run with: node --experimental-strip-types --test src/storage/video-session-sealed.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { HandDesk } from "./key-desk.ts";
import { fileBytes, hashOf } from "./video-list.ts";
import { VideoOpenError, VideoSession } from "./video-session.ts";
import {
  filesByHash,
  keyOf,
  pair,
  PERIOD,
  PLAN,
  segmentsOf,
} from "./video-seal-testing.mjs";
import { network } from "./video-testing.mjs";

const { publicVideo, sealedVideo, periodKey } = await pair();
const sealedFiles = filesByHash(sealedVideo);
const publicFiles = filesByHash(publicVideo);
const VIEW = { loadedMs: 30_000, viewLines: 360 };

function deskWith(key) {
  const desk = new HandDesk();
  desk.add(PLAN, PERIOD, key);
  return desk;
}

async function open(built, files, servers, extra = {}) {
  const net = network(files, servers);
  const session = await VideoSession.open({
    list: built.listPart,
    hosts: Object.keys(servers),
    fetchBytes: net.fetchBytes,
    canPlay: () => true,
    now: net.now,
    wait: net.wait,
    ...extra,
  });
  return { net, session };
}

/** Every picture piece and sound piece of a session, as hashes, so a failing test names the piece and not 100 KB. */
async function everything(session) {
  const out = [];
  for (let piece = await session.step(VIEW); piece !== "end"; ) {
    out.push([
      "picture",
      piece.number,
      piece.size,
      piece.init && hashOf(piece.init),
      hashOf(piece.data),
    ]);
    piece = await session.step(VIEW);
  }
  for (let piece = await session.stepSound(); piece !== "end"; ) {
    out.push([
      "sound",
      piece.number,
      piece.init && hashOf(piece.init),
      hashOf(piece.data),
    ]);
    piece = await session.stepSound();
  }
  return out;
}

test("a private video plays through the session: every piece is exactly the public video's piece", async () => {
  const plain = await open(publicVideo, publicFiles, { a: "good" });
  const sealed = await open(
    sealedVideo,
    sealedFiles,
    { a: "good" },
    {
      desk: deskWith(periodKey),
    },
  );
  const want = await everything(plain.session);
  assert.ok(want.length >= 6);
  assert.deepEqual(await everything(sealed.session), want);
  // The stored bytes are scrambled: what the server held is not what was handed over.
  const stored = segmentsOf(sealedVideo, 0);
  assert.notEqual(hashOf(stored[0]), want.find((p) => p[0] === "picture")[4]);
});

test("a private video also plays after a jump and when the size changes", async () => {
  const sealed = await open(
    sealedVideo,
    sealedFiles,
    { a: "good" },
    {
      desk: deskWith(periodKey),
    },
  );
  const plain = await open(publicVideo, publicFiles, { a: "good" });
  const small = { loadedMs: 0, viewLines: 360 };
  const large = { loadedMs: 30_000, viewLines: 2160 };
  for (const view of [small, large, large]) {
    const a = await sealed.session.step(view);
    const b = await plain.session.step(view);
    assert.deepEqual([a.number, a.size], [b.number, b.size]);
    assert.equal(hashOf(a.data), hashOf(b.data));
  }
  sealed.session.seek(9000);
  plain.session.seek(9000);
  const a = await sealed.session.step(large);
  const b = await plain.session.step(large);
  assert.equal(a.number, 2);
  assert.equal(hashOf(a.data), hashOf(b.data));
});

test("without a key desk, or with one that refuses, a private video does not open and only its list was fetched", async () => {
  const refusals = [
    [undefined, "not-held"],
    [new HandDesk(), "not-held"],
    [
      { keyFor: async () => ({ ok: false, reason: "not-paid-up" }) },
      "not-paid-up",
    ],
    [
      {
        keyFor: async () => {
          throw new Error("down");
        },
      },
      "not-answering",
    ],
    [{ keyFor: async () => ({ ok: true, key: "not bytes" }) }, "bad-answer"],
    [{ keyFor: async () => ({ ok: false, reason: "made-up" }) }, "bad-answer"],
  ];
  for (const [desk, refusal] of refusals) {
    const net = network(sealedFiles, { a: "good" });
    await assert.rejects(
      () =>
        VideoSession.open({
          list: sealedVideo.listPart,
          hosts: ["a"],
          fetchBytes: net.fetchBytes,
          canPlay: () => true,
          desk,
          now: net.now,
          wait: net.wait,
        }),
      (error) =>
        error instanceof VideoOpenError &&
        error.failure === "locked" &&
        error.refusal === refusal &&
        error.plan === PLAN &&
        error.message.length > 20 &&
        !/locked|key desk|bad-answer/i.test(error.message),
      refusal,
    );
    assert.deepEqual(
      net.state.asked.map((a) => a.file),
      [sealedVideo.listPart.hash],
    );
  }
});

test("a wrong key is refused at the door: another period's key and a made-up key never reach a segment", async () => {
  for (const key of [keyOf(1), new Uint8Array(32)]) {
    const net = network(sealedFiles, { a: "good" });
    await assert.rejects(
      () =>
        VideoSession.open({
          list: sealedVideo.listPart,
          hosts: ["a"],
          fetchBytes: net.fetchBytes,
          canPlay: () => true,
          desk: deskWith(key),
          now: net.now,
          wait: net.wait,
        }),
      (error) => error.failure === "locked" && error.refusal === "bad-answer",
    );
    assert.equal(net.state.asked.length, 1, "only the list was fetched");
  }
});

test("a stopped wait for the desk ends the open with 'stopped'", async () => {
  const stopper = new AbortController();
  const desk = {
    keyFor: ({ signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("x"))),
      ),
  };
  const net = network(sealedFiles, { a: "good" });
  const opening = VideoSession.open({
    list: sealedVideo.listPart,
    hosts: ["a"],
    fetchBytes: net.fetchBytes,
    canPlay: () => true,
    desk,
    signal: stopper.signal,
    now: net.now,
    wait: net.wait,
  });
  setTimeout(() => stopper.abort(), 20);
  await assert.rejects(
    () => opening,
    (error) => error.failure === "locked" && error.refusal === "stopped",
  );
});

test("a public video never asks the desk and is handed over byte for byte, with or without a desk", async () => {
  let asked = 0;
  const desk = {
    keyFor: async () => {
      asked += 1;
      return { ok: false, reason: "not-held" };
    },
  };
  const without = await open(publicVideo, publicFiles, { a: "good" });
  const withDesk = await open(
    publicVideo,
    publicFiles,
    { a: "good" },
    { desk },
  );
  const a = await without.session.step(VIEW);
  const b = await withDesk.session.step(VIEW);
  assert.equal(asked, 0);
  assert.equal(hashOf(a.data), hashOf(b.data));
  assert.equal(hashOf(a.data), hashOf(segmentsOf(publicVideo, 0)[0]));
  // A version 1 list with a stray 'access' field is still a public video: it is not unscrambled.
  const text = new TextDecoder().decode(
    publicFiles.get(publicVideo.listPart.hash),
  );
  const stray = fileBytes({
    ...JSON.parse(text),
    access: sealedVideo.list.access,
  });
  const files = new Map(publicFiles);
  const part = { hash: hashOf(stray), bytes: stray.length };
  files.set(part.hash, stray);
  const odd = await open({ listPart: part }, files, { a: "good" }, { desk });
  assert.equal(hashOf((await odd.session.step(VIEW)).data), hashOf(a.data));
  assert.equal(asked, 0);
});

test("a lying server: changed bytes are refused by the hash, before any unscrambling, and that server is not asked again", async () => {
  const net = network(sealedFiles, {
    liar: (request, slice) => {
      const data = slice(request).slice();
      if (request.range && request.range.from > 0)
        data[data.length - 20] ^= 0xff;
      return data;
    },
    honest: "good",
  });
  const session = await VideoSession.open({
    list: sealedVideo.listPart,
    hosts: ["liar", "honest"],
    fetchBytes: net.fetchBytes,
    canPlay: () => true,
    desk: deskWith(periodKey),
    now: net.now,
    wait: net.wait,
  });
  const plain = await open(publicVideo, publicFiles, { a: "good" });
  const got = await everything(session);
  assert.deepEqual(got, await everything(plain.session));
  const segmentAsks = net.state.asked.filter(
    (a) => a.range && a.range.from > 0,
  );
  assert.equal(segmentAsks.filter((a) => a.host === "liar").length, 1);
});

test("a segment replayed from another place is refused by the hash first (a server cannot make the unscrambler see it)", async () => {
  // Same length as segment 0, so only the hash can tell: it is segment 1's stored bytes.
  const stored = segmentsOf(sealedVideo, 0);
  assert.equal(stored[0].length, stored[1].length);
  const net = network(sealedFiles, {
    replayer: (request, slice) =>
      request.range &&
      request.range.from > 0 &&
      request.range.to - request.range.from + 1 === stored[0].length
        ? stored[
            request.range.from ===
            sealedVideo.files.find((f) => f.what === "pack" && f.track === 0)
              .pieces[0].length
              ? 1
              : 0
          ]
        : slice(request),
    honest: "good",
  });
  const session = await VideoSession.open({
    list: sealedVideo.listPart,
    hosts: ["replayer", "honest"],
    fetchBytes: net.fetchBytes,
    canPlay: () => true,
    desk: deskWith(periodKey),
    now: net.now,
    wait: net.wait,
  });
  const first = await session.step(VIEW);
  assert.equal(first.number, 0);
  assert.equal(hashOf(first.data), hashOf(segmentsOf(publicVideo, 0)[0]));
  const second = await session.step(VIEW);
  assert.equal(hashOf(second.data), hashOf(segmentsOf(publicVideo, 0)[1]));
  const asks = net.state.asked.filter((a) => a.range && a.range.from > 0);
  // The replayer was tried for the first segment only, and not again once its bytes failed the hash.
  assert.deepEqual(
    asks.map((a) => a.host),
    ["replayer", "honest", "honest"],
  );
});

/** A hostile uploader: stores segment 0 and 1 swapped, with an index and a list that honestly match what is stored. */
function swapped() {
  const track = sealedVideo.list.sizes[0];
  const index = JSON.parse(
    new TextDecoder().decode(sealedFiles.get(track.index.hash)),
  );
  const stored = segmentsOf(sealedVideo, 0);
  const pack = sealedVideo.files.find(
    (f) => f.what === "pack" && f.track === 0,
  );
  const parts = [pack.pieces[0], stored[1], stored[0], stored[2]];
  const newPack = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    newPack.set(p, at);
    at += p.length;
  }
  index.segments = [index.segments[1], index.segments[0], index.segments[2]];
  const indexBytes = fileBytes(index);
  const list = JSON.parse(
    new TextDecoder().decode(sealedFiles.get(sealedVideo.listPart.hash)),
  );
  const entry = list.sizes.find((s) => s.pack.hash === track.pack.hash);
  const slot = list.access.slots[track.pack.hash];
  delete list.access.slots[track.pack.hash];
  entry.pack = { hash: hashOf(newPack), bytes: newPack.length };
  entry.index = { hash: hashOf(indexBytes), bytes: indexBytes.length };
  list.access.slots[entry.pack.hash] = slot;
  const listBytes = fileBytes(list);
  const files = new Map(sealedFiles);
  files.set(entry.pack.hash, newPack);
  files.set(entry.index.hash, indexBytes);
  files.set(hashOf(listBytes), listBytes);
  return {
    files,
    listPart: { hash: hashOf(listBytes), bytes: listBytes.length },
  };
}

test("an uploader who stores segments out of order is caught by the segment's own number, and is not asked again", async () => {
  const bad = swapped();
  const net = network(bad.files, { a: "good", b: "good" });
  const session = await VideoSession.open({
    list: bad.listPart,
    hosts: ["a", "b"],
    fetchBytes: net.fetchBytes,
    canPlay: () => true,
    desk: deskWith(periodKey),
    now: net.now,
    wait: net.wait,
  });
  net.state.asked.length = 0;
  await assert.rejects(
    () => session.step({ loadedMs: 0, viewLines: 360 }),
    (error) =>
      error instanceof VideoOpenError && error.failure === "bad-segment",
  );
  // The bytes matched their hash, so nobody lied: the other server is not asked in the hope of a different answer.
  assert.equal(
    net.state.asked.filter((a) => a.range && a.range.from > 0).length,
    1,
  );
});

test("a session that fails to unscramble does not leave a fetch half-handed: the next call asks again", async () => {
  const bad = swapped();
  const net = network(bad.files, { a: "good" });
  const session = await VideoSession.open({
    list: bad.listPart,
    hosts: ["a"],
    fetchBytes: net.fetchBytes,
    canPlay: () => true,
    desk: deskWith(periodKey),
    now: net.now,
    wait: net.wait,
  });
  const view = { loadedMs: 0, viewLines: 360 };
  await assert.rejects(
    () => session.step(view),
    (e) => e.failure === "bad-segment",
  );
  await assert.rejects(
    () => session.step(view),
    (e) => e.failure === "bad-segment",
  );
});

test("the free preview needs no unscrambling: a viewer with a key gets the clear opening segments as they are", async () => {
  const { publicVideo: plain, sealedVideo: previewed } = await pair({
    clearSegments: 1,
  });
  const files = filesByHash(previewed);
  const { session } = await open(
    previewed,
    files,
    { a: "good" },
    { desk: deskWith(periodKey) },
  );
  const reference = await open(plain, filesByHash(plain), { a: "good" });
  const mine = await everything(session);
  const theirs = await everything(reference.session);
  assert.deepEqual(mine, theirs);
});

test("a read that is stopped is still a stop for a private video", async () => {
  const { session } = await open(
    sealedVideo,
    sealedFiles,
    { a: "good" },
    { desk: deskWith(periodKey) },
  );
  const pending = session.step(VIEW);
  session.close();
  assert.equal(await pending, null);
});

// A desk that never answers and never looks at the signal: only the session's own race can end the wait.
const SILENT = { keyFor: () => new Promise(() => {}) };

test("a desk that never answers does not hang open(): the person's stop ends it with 'stopped'", async () => {
  const stopper = new AbortController();
  const net = network(sealedFiles, { a: "good" });
  const opening = VideoSession.open({
    list: sealedVideo.listPart,
    hosts: ["a"],
    fetchBytes: net.fetchBytes,
    canPlay: () => true,
    desk: SILENT,
    signal: stopper.signal,
    now: net.now,
    wait: net.wait,
  });
  setTimeout(() => stopper.abort(), 20);
  await assert.rejects(
    () => opening,
    (error) => error.failure === "locked" && error.refusal === "stopped",
  );
});

test("a desk that never answers does not hang open(): the deadline ends it with 'not-answering', and only the list was fetched", async () => {
  const net = network(sealedFiles, { a: "good" });
  const deadlines = [];
  await assert.rejects(
    () =>
      VideoSession.open({
        list: sealedVideo.listPart,
        hosts: ["a"],
        fetchBytes: net.fetchBytes,
        canPlay: () => true,
        desk: SILENT,
        deskWait: async (ms) => {
          deadlines.push(ms);
        },
        now: net.now,
        wait: net.wait,
      }),
    (error) =>
      error.failure === "locked" &&
      error.refusal === "not-answering" &&
      error.message.length > 20,
  );
  assert.equal(deadlines.length, 1);
  assert.ok(deadlines[0] >= 5_000 && deadlines[0] <= 60_000);
  assert.equal(net.state.asked.length, 1);
});

/** The first `count` pieces of a track's reading, as hashes. */
async function firstPieces(session, count, sound = false) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const piece = sound ? await session.stepSound() : await session.step(VIEW);
    out.push([
      piece.number,
      piece.init && hashOf(piece.init),
      hashOf(piece.data),
    ]);
  }
  return out;
}

const NO_KEY = [
  ["no desk", undefined, "not-held"],
  ["an empty desk", new HandDesk(), "not-held"],
  [
    "a desk that says not paid",
    { keyFor: async () => ({ ok: false, reason: "not-paid-up" }) },
    "not-paid-up",
  ],
  ["a wrong key", deskWith(keyOf(1)), "bad-answer"],
];

test("the free preview opens for someone with no key: the clear opening plays, and the first scrambled segment is refused before it is fetched", async () => {
  const { publicVideo: plain, sealedVideo: previewed } = await pair({
    clearSegments: 2,
  });
  const files = filesByHash(previewed);
  for (const [name, desk, refusal] of NO_KEY) {
    for (const sound of [false, true]) {
      const { session, net } = await open(
        previewed,
        files,
        { a: "good" },
        { desk },
      );
      assert.equal(session.previewOnly, true, name);
      const reference = await open(plain, filesByHash(plain), { a: "good" });
      assert.deepEqual(
        await firstPieces(session, 2, sound),
        await firstPieces(reference.session, 2, sound),
        `${name}: the opening is the clear video's`,
      );
      const asked = net.state.asked.length;
      await assert.rejects(
        () => (sound ? session.stepSound() : session.step(VIEW)),
        (error) =>
          error instanceof VideoOpenError &&
          error.failure === "locked" &&
          error.refusal === refusal &&
          error.message.length > 20,
        name,
      );
      assert.equal(
        net.state.asked.length,
        asked,
        `${name}: nothing was fetched for the scrambled segment`,
      );
    }
  }
});

test("a person who stops the wait gets no preview, and a video with no free opening stays shut without a key", async () => {
  const { sealedVideo: previewed } = await pair({ clearSegments: 2 });
  const stopper = new AbortController();
  const desk = {
    keyFor: async () => {
      stopper.abort();
      return { ok: false, reason: "not-paid-up" };
    },
  };
  const net = network(filesByHash(previewed), { a: "good" });
  await assert.rejects(
    () =>
      VideoSession.open({
        list: previewed.listPart,
        hosts: ["a"],
        fetchBytes: net.fetchBytes,
        canPlay: () => true,
        desk,
        signal: stopper.signal,
        now: net.now,
        wait: net.wait,
      }),
    (error) => error.failure === "locked" && error.refusal === "stopped",
  );
  // clearSegments 0 (the shared sealedVideo): still refused at the door, as before.
  const shut = network(sealedFiles, { a: "good" });
  await assert.rejects(
    () =>
      VideoSession.open({
        list: sealedVideo.listPart,
        hosts: ["a"],
        fetchBytes: shut.fetchBytes,
        canPlay: () => true,
        now: shut.now,
        wait: shut.wait,
      }),
    (error) => error.failure === "locked" && error.refusal === "not-held",
  );
});

test("with the key, the same video is not preview-only and plays past the free opening", async () => {
  const { sealedVideo: previewed } = await pair({ clearSegments: 2 });
  const { session } = await open(
    previewed,
    filesByHash(previewed),
    { a: "good" },
    { desk: deskWith(periodKey) },
  );
  assert.equal(session.previewOnly, false);
  assert.ok(session.segmentCount > 2);
  const pieces = await firstPieces(session, session.segmentCount);
  assert.equal(pieces.length, session.segmentCount);
});

test("a private video: a size is chosen only among the sizes its key lock names", async () => {
  const sealed = await open(
    sealedVideo,
    sealedFiles,
    { a: "good" },
    { desk: deskWith(periodKey) },
  );
  const { session, net } = sealed;
  const small = { loadedMs: 30_000, viewLines: 360 };
  assert.deepEqual(
    session.qualitySizes.map((s) => s.lines),
    [360, 720],
  );
  // The larger size is chosen: it is played, unscrambled, as the public video's piece.
  const plain = await open(publicVideo, publicFiles, { a: "good" });
  const chosen = await session.step({ ...small, quality: 720 });
  const same = await plain.session.step({ ...small, quality: 720 });
  assert.equal(chosen.size, 1);
  assert.equal(hashOf(chosen.data), hashOf(same.data));
  // A size the lock leaves out (here: 720's slot is taken from the list the player holds) is not offered, and
  // choosing it plays as Auto: its pack is never asked for.
  const left = session.sizes[1].pack.hash;
  delete session.list.access.slots[left];
  assert.deepEqual(
    session.qualitySizes.map((s) => s.lines),
    [360],
  );
  net.state.asked.length = 0;
  const after = await session.step({ ...small, quality: 720 });
  assert.equal(after.size, 0);
  assert.ok(!net.state.asked.some((a) => a.file === left));
});

test("a desk that says what the video costs: the price rides on the refusal, for a shut video and for a preview-only one", async () => {
  const priced = {
    keyFor: async () => ({
      ok: false,
      reason: "needs-purchase",
      price: 4_000_000n,
    }),
  };
  const shut = network(sealedFiles, { a: "good" });
  await assert.rejects(
    () =>
      VideoSession.open({
        list: sealedVideo.listPart,
        hosts: ["a"],
        fetchBytes: shut.fetchBytes,
        canPlay: () => true,
        desk: priced,
        now: shut.now,
        wait: shut.wait,
      }),
    (error) =>
      error instanceof VideoOpenError &&
      error.refusal === "needs-purchase" &&
      error.price === 4_000_000n &&
      error.plan !== null &&
      error.item === null,
  );
  const { sealedVideo: previewed } = await pair({ clearSegments: 2 });
  const { session } = await open(
    previewed,
    filesByHash(previewed),
    { a: "good" },
    { desk: priced },
  );
  assert.equal(session.previewOnly, true);
  assert.equal(session.refusalPrice, 4_000_000n);
  await firstPieces(session, 2);
  await assert.rejects(
    () => session.step(VIEW),
    (error) =>
      error instanceof VideoOpenError &&
      error.refusal === "needs-purchase" &&
      error.price === 4_000_000n &&
      error.plan !== null,
  );
  // A post for sale names its number, so the buy sheet knows which post to sell.
  const { sealedVideo: forSale } = await pair({ item: 3 });
  const net = network(filesByHash(forSale), { a: "good" });
  await assert.rejects(
    () =>
      VideoSession.open({
        list: forSale.listPart,
        hosts: ["a"],
        fetchBytes: net.fetchBytes,
        canPlay: () => true,
        desk: priced,
        now: net.now,
        wait: net.wait,
      }),
    (error) => error.item === 3 && error.price === 4_000_000n,
  );
  // A desk with no price leaves it null, never zero.
  const quiet = await open(
    previewed,
    filesByHash(previewed),
    { a: "good" },
    { desk: { keyFor: async () => ({ ok: false, reason: "not-paid-up" }) } },
  );
  assert.equal(quiet.session.refusalPrice, null);
});
