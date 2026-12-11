// One person watching one stored video, over a made-up network.
// Run with: node --experimental-strip-types --test src/storage/video-session.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { fileBytes, MAX_LIST_BYTES } from "./video-list.ts";
import { VideoReadError } from "./video-read.ts";
import { VideoOpenError, VideoSession } from "./video-session.ts";
import { network, track, video } from "./video-testing.mjs";

const SLOW = 400_000;
const FAST = 80_000_000;
const VIEW = { loadedMs: 30_000, viewLines: 2160 };

async function opened(made, servers = { a: "good" }, options = {}) {
  const net = network(made.files, servers, { bitsPerSecond: SLOW, ...options });
  const session = await VideoSession.open({
    list: made.listPart,
    hosts: Object.keys(servers),
    fetchBytes: net.fetchBytes,
    canPlay: options.canPlay ?? (() => true),
    now: net.now,
    wait: net.wait,
  });
  return { net, session };
}

const same = (a, b) => assert.deepEqual([...a], [...b]);

test("opening reads the list and the smallest size's index, and nothing else", async () => {
  const made = video();
  const { net, session } = await opened(made);
  assert.deepEqual(
    session.sizes.map((s) => s.lines),
    [360, 720, 1080],
  );
  assert.equal(session.durationMs, 48_000);
  assert.equal(session.segmentCount, 12);
  assert.equal(session.hasSound, true);
  assert.deepEqual(
    net.state.asked.map((a) => a.file),
    [made.listPart.hash, made.tracks.s360.built.indexPart.hash],
  );
  assert.ok(session.bitsPerSecond > 0);
});

test("the first piece comes with the opening part; the next ones of the same size do not", async () => {
  const made = video();
  const { session } = await opened(made);
  const t = made.tracks.s360.encoded;
  const first = await session.step(VIEW);
  assert.equal(first.size, 0, "a slow start plays the smallest size");
  assert.equal(first.number, 0);
  assert.equal(first.startMs, 0);
  assert.equal(first.ms, 4000);
  same(first.init, t.init);
  same(first.data, t.segments[0].data);
  const second = await session.step(VIEW);
  assert.equal(second.number, 1);
  assert.equal(second.startMs, 4000);
  assert.equal(second.init, null);
  same(second.data, t.segments[1].data);
});

test("a connection that gets fast goes up once the slow download has passed out of the measure, and comes down when it gets slow", async () => {
  const made = video();
  const { net, session } = await opened(made);
  const sizes = [];
  const inits = [];
  const play = async (view = VIEW) => {
    const piece = await session.step(view);
    sizes.push(piece.size);
    inits.push(piece.init !== null);
    return piece;
  };
  await play();
  net.state.bitsPerSecond = FAST;
  for (let i = 0; i < 6; i++) await play();
  // One slow download, then five fast ones: the sixth choice after it sees only fast ones.
  assert.deepEqual(sizes, [0, 0, 0, 0, 0, 0, 2]);
  assert.deepEqual(inits, [true, false, false, false, false, false, true]);
  const large = made.tracks.s1080.encoded;
  net.state.bitsPerSecond = SLOW;
  // This one is chosen before the slow download is known, so it is still the large size, and it arrives slowly.
  const slowOne = await play({ loadedMs: 30_000, viewLines: 2160 });
  assert.equal(slowOne.size, 2);
  same(slowOne.data, large.segments[7].data);
  // With twenty seconds loaded the player rides it out.
  assert.equal((await play({ loadedMs: 20_000, viewLines: 2160 })).size, 2);
  // With little loaded it comes down at once, and the smaller size's opening part comes with it.
  const down = await play({ loadedMs: 1_000, viewLines: 2160 });
  assert.equal(down.size, 0);
  assert.equal(down.number, 9);
  same(down.init, made.tracks.s360.encoded.init);
  same(down.data, made.tracks.s360.encoded.segments[9].data);
  // The opening part of a size is fetched once, however often the player comes back to that size.
  const small = made.tracks.s360.built.pack.hash;
  assert.equal(
    net.state.asked.filter((a) => a.file === small && a.range.from === 0)
      .length,
    1,
  );
});

test("after the last segment the answer is the end", async () => {
  const made = video();
  const { net, session } = await opened(made);
  for (let i = 0; i < 12; i++)
    assert.equal((await session.step(VIEW)).number, i);
  net.askedHosts();
  assert.equal(await session.step(VIEW), "end");
  assert.equal(await session.step(VIEW), "end");
  assert.deepEqual(net.askedHosts(), [], "nothing is fetched past the end");
});

test("a jump: the next piece is the one playing there, and a piece in flight for the old place is dropped", async () => {
  const made = video();
  let jumpDuring = null;
  let calledOff = null;
  const servers = {
    a: (request, slice) => {
      if (jumpDuring !== null && request.range && request.range.from > 0) {
        const to = jumpDuring;
        jumpDuring = null;
        session.seek(to);
        calledOff = request.signal.aborted;
      }
      return slice(request);
    },
  };
  const { net, session } = await opened(made, servers);
  assert.equal((await session.step(VIEW)).number, 0);
  session.seek(17_000);
  const there = await session.step(VIEW);
  assert.equal(there.number, 4);
  assert.equal(there.startMs, 16_000);
  assert.equal(there.init, null, "the same size needs no opening part again");
  // A jump while segment 5 is arriving: that piece is not handed over, and the place is the jump's.
  jumpDuring = 41_000;
  assert.equal(await session.step(VIEW), null);
  assert.equal(calledOff, true, "the fetch for the old place was told to stop");
  const after = await session.step(VIEW);
  assert.equal(after.number, 10);
  same(after.data, made.tracks.s360.encoded.segments[10].data);
  // A jump past the end lands on the last segment; a jump before the start on the first.
  session.seek(999_999);
  assert.equal((await session.step(VIEW)).number, 11);
  session.seek(-5);
  assert.equal((await session.step(VIEW)).number, 0);
  assert.ok(net.state.asked.length > 0);
});

test("a jump that lands just as a piece has arrived still drops that piece, for the picture and for the sound", async () => {
  const made = video();
  const net = network(made.files, { a: "good" }, { bitsPerSecond: SLOW });
  // The clock is read once more when a download completes: a jump made at that instant comes after the bytes were
  // checked and before they are handed over.
  let jumpAtRead = null;
  let reads = 0;
  let session = null;
  const now = () => {
    reads += 1;
    if (jumpAtRead !== null && reads === jumpAtRead.at) {
      const to = jumpAtRead.to;
      jumpAtRead = null;
      session.seek(to);
    }
    return net.now();
  };
  session = await VideoSession.open({
    list: made.listPart,
    hosts: ["a"],
    fetchBytes: net.fetchBytes,
    canPlay: () => true,
    now,
    wait: net.wait,
  });
  assert.equal((await session.step(VIEW)).number, 0);
  // The next step reads one segment: the clock is read at its start and at its end. Jump at the end.
  jumpAtRead = { at: reads + 2, to: 33_000 };
  assert.equal(await session.step(VIEW), null);
  assert.equal(jumpAtRead, null, "the jump was made");
  const picture = await session.step(VIEW);
  assert.equal(
    picture.number,
    8,
    "the place is the jump's, not the dropped piece's",
  );
  // The same for the sound: its first step reads its index, its opening part and a segment.
  jumpAtRead = { at: reads + 6, to: 41_000 };
  assert.equal(await session.stepSound(), null);
  assert.equal(jumpAtRead, null, "the jump was made");
  const sound = await session.stepSound();
  assert.equal(sound.number, 5);
  same(sound.init, made.tracks.sound.encoded.init);
});

test("the player's size is the ceiling: a fast connection on a small player stops at the size that fills it", async () => {
  const made = video();
  const { net, session } = await opened(made);
  await session.step(VIEW);
  net.state.bitsPerSecond = FAST;
  const sizes = [];
  for (let i = 0; i < 8; i++)
    sizes.push((await session.step({ loadedMs: 30_000, viewLines: 700 })).size);
  assert.equal(sizes.at(-1), 1);
  assert.ok(!sizes.includes(2));
});

test("two fetches of the picture at once are refused; after a jump a new one may start while the old one unwinds", async () => {
  const made = video();
  const { session } = await opened(made);
  const one = session.step(VIEW);
  await assert.rejects(session.step(VIEW), /already being fetched/);
  assert.equal((await one).number, 0);
  const old = session.step(VIEW);
  session.seek(20_000);
  const fresh = session.step(VIEW);
  assert.equal(await old, null);
  assert.equal((await fresh).number, 5);
});

test("closing drops what is in flight and fetches nothing more for it", async () => {
  const made = video();
  const { session } = await opened(made);
  const flying = session.step(VIEW);
  session.close();
  assert.equal(await flying, null);
});

test("a server that changes a segment is caught: the piece handed over is the real one, from another server", async () => {
  const made = video();
  const servers = {
    evil: (request, slice) => {
      const data = slice(request);
      // Honest about the list, the index and the opening part; a changed picture in the segments.
      if (request.range === null || request.range.from === 0) return data;
      const changed = data.slice();
      changed[10] ^= 0xff;
      return changed;
    },
    good: "good",
  };
  const { net, session } = await opened(made, servers);
  net.askedHosts();
  const piece = await session.step(VIEW);
  same(piece.data, made.tracks.s360.encoded.segments[0].data);
  assert.deepEqual(net.askedHosts(), ["evil", "evil", "good"]);
  await session.step(VIEW);
  await session.step(VIEW);
  assert.deepEqual(
    net.askedHosts(),
    ["good", "good"],
    "the server that lied is not asked again",
  );
});

test("when no server gives a piece the step fails, the place is kept, and asking again works", async () => {
  const made = video();
  const servers = { a: "good" };
  const { session } = await opened(made, servers);
  assert.equal((await session.step(VIEW)).number, 0);
  servers.a = "down";
  await assert.rejects(session.step(VIEW), (error) => {
    assert.ok(error instanceof VideoReadError);
    assert.equal(error.failure, "not-served");
    return true;
  });
  servers.a = "good";
  assert.equal((await session.step(VIEW)).number, 1);
});

test("a size cut at different moments, or with an index that does not add up, is never played; the others are", async () => {
  const made = video(({ tracks, list, put }) => {
    // 720 lines is cut differently from the others (same total length).
    tracks.s720 = track(40, 60_000, [
      3000,
      5000,
      ...Array.from({ length: 10 }, () => 4000),
    ]);
    list.sizes[1].pack = tracks.s720.built.pack;
    list.sizes[1].index = tracks.s720.built.indexPart;
    // 1080 lines names an index file that is not an index.
    list.sizes[2].index = put(
      fileBytes({ version: 1, init: null, segments: [] }),
    );
  });
  const { net, session } = await opened(made);
  await session.step(VIEW);
  net.state.bitsPerSecond = FAST;
  const sizes = [];
  for (let i = 0; i < 9; i++) sizes.push((await session.step(VIEW)).size);
  assert.deepEqual(
    new Set(sizes),
    new Set([0]),
    "only the smallest size is usable",
  );
  // Each unusable index was read once, not once a segment.
  const asked = net.state.asked.map((a) => a.file);
  assert.equal(asked.filter((f) => f === list720(made)).length, 1);
  assert.equal(
    asked.filter((f) => f === made.list.sizes[2].index.hash).length,
    1,
  );
});
const list720 = (made) => made.tracks.s720.built.indexPart.hash;

test("a video whose smallest size is unusable opens on the next one", async () => {
  const made = video(({ list, put }) => {
    list.sizes[0].index = put(fileBytes({ nothing: true }));
  });
  const { session } = await opened(made);
  const first = await session.step({ loadedMs: 0, viewLines: 360 });
  assert.equal(first.size, 1);
  same(first.init, made.tracks.s720.encoded.init);
});

test("a video that cannot be opened says why", async () => {
  const made = video();
  await assert.rejects(
    opened(made, { a: "good" }, { canPlay: () => false }),
    (error) => {
      assert.ok(error instanceof VideoOpenError);
      assert.equal(error.failure, "cannot-play");
      return true;
    },
  );
  // A list that is not a list.
  const broken = video(({ list }) => {
    list.version = 9;
  });
  await assert.rejects(opened(broken), (error) => error.failure === "bad-list");
  // Not JSON at all.
  const noise = video();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const part = noise.listPart;
  noise.files.set(part.hash, bytes);
  await assert.rejects(
    opened(noise),
    (error) => error instanceof VideoReadError,
  );
  // Every index unusable.
  const hollow = video(({ list, put }) => {
    for (const [i, size] of list.sizes.entries())
      size.index = put(fileBytes({ n: i }));
  });
  await assert.rejects(
    opened(hollow),
    (error) => error.failure === "bad-index",
  );
  // Nobody serves the list.
  await assert.rejects(
    opened(made, { a: "down" }),
    (error) => error.failure === "not-served",
  );
});

test("only sizes the device can play are offered", async () => {
  const made = video(({ list }) => {
    list.sizes[2].codec = "av01.0.08M.08";
  });
  const { session } = await opened(
    made,
    { a: "good" },
    {
      canPlay: (codec) => codec.startsWith("avc1"),
    },
  );
  assert.deepEqual(
    session.sizes.map((s) => s.lines),
    [360, 720],
  );
});

test("the sound comes in its own pieces, cut at its own moments, and follows a jump", async () => {
  const made = video();
  const { net, session } = await opened(made);
  const t = made.tracks.sound.encoded;
  const first = await session.stepSound();
  assert.equal(first.number, 0);
  assert.equal(first.ms, 8000);
  same(first.init, t.init);
  same(first.data, t.segments[0].data);
  const second = await session.stepSound();
  assert.equal(second.number, 1);
  assert.equal(second.init, null);
  session.seek(17_000);
  const there = await session.stepSound();
  assert.equal(there.number, 2);
  assert.equal(there.startMs, 16_000);
  assert.equal(there.init, null);
  assert.equal((await session.step(VIEW)).number, 4);
  for (let i = 3; i < 6; i++)
    assert.equal((await session.stepSound()).number, i);
  assert.equal(await session.stepSound(), "end");
  // The picture and the sound may be fetched at the same time; two fetches of the sound may not.
  session.seek(0);
  const both = await Promise.all([session.step(VIEW), session.stepSound()]);
  assert.equal(both[0].number, 0);
  assert.equal(both[1].number, 0);
  const one = session.stepSound();
  await assert.rejects(session.stepSound(), /already being fetched/);
  await one;
  const soundIndex = made.tracks.sound.built.indexPart.hash;
  assert.equal(
    net.state.asked.filter((a) => a.file === soundIndex).length,
    1,
    "the sound's index is read once",
  );
});

test("a video with no sound of its own ends the sound at once", async () => {
  const made = video(({ list }) => {
    list.audio = null;
  });
  const { session } = await opened(made);
  assert.equal(session.hasSound, false);
  assert.equal(await session.stepSound(), "end");
});

test("nothing a list states is read past what a real video needs: lists, indexes, opening parts and segments", async () => {
  // A list larger than any real one is refused before anything is fetched.
  const made = video();
  const net = network(made.files, { a: "good" });
  await assert.rejects(
    VideoSession.open({
      list: { hash: made.listPart.hash, bytes: MAX_LIST_BYTES + 1 },
      hosts: ["a"],
      fetchBytes: net.fetchBytes,
      canPlay: () => true,
    }),
    (error) => error.failure === "bad-list",
  );
  assert.deepEqual(net.state.asked, []);

  // A list whose indexes are named as huge files (any blob on the server can be named): refused as a list, and no
  // index is read at all, let alone whole.
  const huge = video(({ list }) => {
    for (const size of list.sizes) size.index.bytes = 524_288_000;
  });
  const hugeNet = network(huge.files, { a: "good" });
  await assert.rejects(
    VideoSession.open({
      list: huge.listPart,
      hosts: ["a"],
      fetchBytes: hugeNet.fetchBytes,
      canPlay: () => true,
    }),
    (error) => error.failure === "bad-list",
  );
  assert.deepEqual(
    hugeNet.state.asked.map((a) => a.file),
    [huge.listPart.hash],
  );
  assert.ok(hugeNet.state.asked.every((a) => a.limit <= MAX_LIST_BYTES));

  // A list that says the video is far longer than its post does is refused.
  const longer = network(made.files, { a: "good" });
  await assert.rejects(
    VideoSession.open({
      list: made.listPart,
      hosts: ["a"],
      fetchBytes: longer.fetchBytes,
      canPlay: () => true,
      durationMs: 6_000,
    }),
    (error) => error.failure === "bad-list",
  );
  const { session } = await opened(made);
  assert.ok(session);
});

test("a restart for a new player begins again at the first piece, with its opening part", async () => {
  const made = video();
  const { session } = await opened(made);
  const first = await session.step(VIEW);
  assert.ok(first.init);
  const second = await session.step(VIEW);
  assert.equal(second.init, null);
  const sound = await session.stepSound();
  assert.ok(sound.init);
  session.restart();
  const again = await session.step(VIEW);
  assert.equal(again.number, 0);
  assert.ok(again.init, "a new player gets the opening part again");
  const soundAgain = await session.stepSound();
  assert.equal(soundAgain.number, 0);
  assert.ok(soundAgain.init);
});

test("a size the person chose is fetched for every piece, and a change takes effect at the next piece", async () => {
  const made = video();
  const { session } = await opened(made);
  const small = { loadedMs: 30_000, viewLines: 360 };
  // Auto on a small player and a slow start: the smallest size.
  const first = await session.step(small);
  assert.equal(first.size, 0);
  // The person chose 1080: the piece after the change is the new size, on a small player and a slow connection.
  const sizes = [];
  const inits = [];
  for (let i = 0; i < 4; i++) {
    const piece = await session.step({ ...small, quality: 1080 });
    sizes.push(piece.size);
    inits.push(piece.init !== null);
    // The size first: a wrong size would otherwise print two whole segments.
    assert.equal(piece.size, 2, `piece ${piece.number}`);
    same(piece.data, made.tracks.s1080.encoded.segments[piece.number].data);
  }
  assert.deepEqual(sizes, [2, 2, 2, 2]);
  assert.deepEqual(
    inits,
    [true, false, false, false],
    "the opening part comes once",
  );
  // Back to Auto: the player decides again, from where it is (little loaded, a slow connection: down at once).
  const back = await session.step({
    loadedMs: 1_000,
    viewLines: 360,
    quality: null,
  });
  assert.equal(back.size, 0);
  assert.equal(back.number, 5, "the video went on from where it was");
  same(back.init, made.tracks.s360.encoded.init);
});

test("a choice no size of the video matches is Auto, and so is one whose size cannot be used", async () => {
  const made = video();
  const { session } = await opened(made);
  const small = { loadedMs: 30_000, viewLines: 360 };
  assert.equal((await session.step({ ...small, quality: 2160 })).size, 0);
  assert.equal((await session.step({ ...small, quality: 719 })).size, 0);
  assert.equal((await session.step({ ...small, quality: Number.NaN })).size, 0);
  // The chosen size is cut at other moments than the rest: it is set aside, and the piece comes as Auto gives it.
  const broken = video(({ tracks, list }) => {
    tracks.s720 = track(40, 60_000, [
      3000,
      5000,
      ...Array.from({ length: 10 }, () => 4000),
    ]);
    list.sizes[1].pack = tracks.s720.built.pack;
    list.sizes[1].index = tracks.s720.built.indexPart;
  });
  const other = await opened(broken);
  const piece = await other.session.step({ ...small, quality: 720 });
  assert.equal(piece.size, 0);
  same(piece.data, broken.tracks.s360.encoded.segments[0].data);
});

test("the sizes a person may choose from are the sizes the device can play", async () => {
  const made = video(({ list }) => {
    list.sizes[2].codec = "av01.0.08M.08";
  });
  const { session } = await opened(
    made,
    { a: "good" },
    { canPlay: (codec) => codec.startsWith("avc1") },
  );
  assert.deepEqual(
    session.qualitySizes.map((s) => s.lines),
    [360, 720],
  );
  // A size the device cannot play is no choice: asking for it plays as Auto does.
  const piece = await session.step({
    loadedMs: 30_000,
    viewLines: 360,
    quality: 1080,
  });
  assert.equal(piece.size, 0);
});
