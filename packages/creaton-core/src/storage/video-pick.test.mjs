// Which size a player asks for next.
// Run with: node --experimental-strip-types --test src/storage/video-pick.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  exceedsConnection,
  pickSize,
  playableSizes,
  throughputOf,
} from "./video-pick.ts";

const SIZES = [
  { lines: 360, bitsPerSecond: 1_000_000 },
  { lines: 720, bitsPerSecond: 2_700_000 },
  { lines: 1080, bitsPerSecond: 5_000_000 },
  { lines: 2160, bitsPerSecond: 14_000_000 },
];

const pick = (over) =>
  pickSize({
    sizes: SIZES,
    current: null,
    bitsPerSecond: null,
    loadedMs: 0,
    viewLines: 2160,
    ...over,
  });

test("the measure is the harmonic mean of the last five large downloads", () => {
  assert.equal(throughputOf([]), null);
  // 1,000,000 bytes in 1 second is 8 million bits a second.
  assert.equal(throughputOf([{ bytes: 1_000_000, ms: 1000 }]), 8_000_000);
  // One fast and one slow download: nearer the slow one than the plain average (which would be 8.8 million).
  const mixed = throughputOf([
    { bytes: 1_000_000, ms: 500 },
    { bytes: 1_000_000, ms: 5000 },
  ]);
  assert.ok(Math.abs(mixed - 2_909_090.9) < 1, String(mixed));
  // Only the last five count.
  const old = [{ bytes: 1_000_000, ms: 100_000 }];
  const recent = Array.from({ length: 5 }, () => ({
    bytes: 1_000_000,
    ms: 1000,
  }));
  assert.ok(Math.abs(throughputOf([...old, ...recent]) - 8_000_000) < 1);
  // A small download is left out when there are larger ones, and used when there is nothing else.
  assert.equal(
    throughputOf([
      { bytes: 2_000, ms: 400 },
      { bytes: 1_000_000, ms: 1000 },
    ]),
    8_000_000,
  );
  assert.equal(throughputOf([{ bytes: 2_000, ms: 400 }]), 40_000);
  // Nonsense is ignored.
  assert.equal(
    throughputOf([
      { bytes: 0, ms: 10 },
      { bytes: 10, ms: 0 },
      { bytes: Number.NaN, ms: 5 },
    ]),
    null,
  );
});

test("with nothing measured the first segment is the smallest size", () => {
  assert.equal(pick({}), 0);
  // And later, nothing measured means stay.
  assert.equal(pick({ current: 2 }), 2);
});

test("the first measured choice is the largest size that fits in four fifths of the connection", () => {
  assert.equal(
    pick({ bitsPerSecond: 500_000 }),
    0,
    "nothing fits: the smallest",
  );
  assert.equal(pick({ bitsPerSecond: 3_374_999 }), 0);
  assert.equal(
    pick({ bitsPerSecond: 3_375_000 }),
    1,
    "2.7 million is exactly four fifths",
  );
  assert.equal(pick({ bitsPerSecond: 6_300_000 }), 2);
  assert.equal(pick({ bitsPerSecond: 50_000_000 }), 3);
});

test("the screen is the ceiling: no size is fetched that the player cannot show", () => {
  assert.equal(pick({ bitsPerSecond: 50_000_000, viewLines: 720 }), 1);
  // Between two sizes, the one that fills the player.
  assert.equal(pick({ bitsPerSecond: 50_000_000, viewLines: 800 }), 2);
  assert.equal(pick({ bitsPerSecond: 50_000_000, viewLines: 9000 }), 3);
  // The player got smaller while 2160 was playing: down to what it can show, at once, even with a lot loaded.
  assert.equal(
    pick({
      bitsPerSecond: 50_000_000,
      viewLines: 720,
      current: 3,
      loadedMs: 60_000,
    }),
    1,
  );
});

test("a person saving data gets about 480 lines at most", () => {
  assert.equal(pick({ bitsPerSecond: 50_000_000, saveData: true }), 0);
  assert.equal(
    pick({ bitsPerSecond: 50_000_000, saveData: true, viewLines: 300 }),
    0,
  );
  const withA480 = [
    { lines: 360, bitsPerSecond: 1_000_000 },
    { lines: 480, bitsPerSecond: 1_500_000 },
    { lines: 720, bitsPerSecond: 2_700_000 },
  ];
  assert.equal(
    pickSize({
      sizes: withA480,
      current: null,
      bitsPerSecond: 50_000_000,
      loadedMs: 0,
      viewLines: 2160,
      saveData: true,
    }),
    1,
  );
});

test("going up needs eight seconds loaded and the next size to fit in seven tenths", () => {
  // 720 playing; 1080 fits in four fifths of 6.5 million (5.2) but not in seven tenths (4.55): stay.
  assert.equal(
    pick({ current: 1, bitsPerSecond: 6_500_000, loadedMs: 30_000 }),
    1,
  );
  // 7.2 million: seven tenths is 5.04 million. Up, with enough loaded.
  assert.equal(
    pick({ current: 1, bitsPerSecond: 7_200_000, loadedMs: 8_000 }),
    2,
  );
  assert.equal(
    pick({ current: 1, bitsPerSecond: 7_200_000, loadedMs: 7_999 }),
    1,
  );
  // A very fast connection goes straight to the top it can show.
  assert.equal(
    pick({ current: 0, bitsPerSecond: 80_000_000, loadedMs: 10_000 }),
    3,
  );
});

test("going down is at once when little is loaded, and waits when twenty seconds are", () => {
  assert.equal(
    pick({ current: 2, bitsPerSecond: 3_500_000, loadedMs: 19_999 }),
    1,
  );
  assert.equal(
    pick({ current: 2, bitsPerSecond: 3_500_000, loadedMs: 20_000 }),
    2,
  );
  assert.equal(
    pick({ current: 3, bitsPerSecond: 400_000, loadedMs: 1_000 }),
    0,
  );
});

test("a connection between two sizes does not flip back and forth", () => {
  // 6 million: 1080 (5 million) fits in four fifths (4.8)? No. So from 720 it stays at 720, and from 1080 it comes down.
  // 6.4 million: four fifths is 5.12, seven tenths is 4.48. From 720: stay. From 1080: stay. No flip either way.
  let at = 1;
  for (let i = 0; i < 6; i++)
    at = pick({ current: at, bitsPerSecond: 6_400_000, loadedMs: 12_000 });
  assert.equal(at, 1);
  at = 2;
  for (let i = 0; i < 6; i++)
    at = pick({ current: at, bitsPerSecond: 6_400_000, loadedMs: 12_000 });
  assert.equal(at, 2);
});

test("a place outside the list is brought inside it; an empty list is refused", () => {
  assert.equal(
    pick({ current: 99, bitsPerSecond: 80_000_000, loadedMs: 30_000 }),
    3,
  );
  assert.equal(pick({ current: -4, bitsPerSecond: 100_000, loadedMs: 0 }), 0);
  assert.throws(() =>
    pickSize({
      sizes: [],
      current: null,
      bitsPerSecond: null,
      loadedMs: 0,
      viewLines: 720,
    }),
  );
});

test("the playable sizes: one for each picture size, the one needing fewer bits, smallest first", () => {
  const listed = [
    { lines: 1080, bitsPerSecond: 5_000_000, codec: "avc1.640028" },
    { lines: 1080, bitsPerSecond: 2_750_000, codec: "av01.0.08M.08" },
    { lines: 360, bitsPerSecond: 1_000_000, codec: "avc1.64001e" },
    { lines: 2160, bitsPerSecond: 7_700_000, codec: "av01.0.12M.08" },
  ];
  const all = playableSizes(listed, () => true);
  assert.deepEqual(
    all.map((s) => `${s.lines}:${s.codec.slice(0, 4)}`),
    ["360:avc1", "1080:av01", "2160:av01"],
  );
  const oldPhone = playableSizes(listed, (codec) => codec.startsWith("avc1"));
  assert.deepEqual(
    oldPhone.map((s) => `${s.lines}:${s.codec.slice(0, 4)}`),
    ["360:avc1", "1080:avc1"],
  );
  assert.deepEqual(
    playableSizes(listed, () => false),
    [],
  );
});

test("a size the person chose is the one picked, whatever the screen, saved data or connection say", () => {
  // Auto first: a slow connection on a small player picks the smallest.
  assert.equal(pick({ bitsPerSecond: 500_000, viewLines: 360 }), 0);
  // The same with the 2160 size chosen: it is picked.
  assert.equal(pick({ bitsPerSecond: 500_000, viewLines: 360, fixed: 3 }), 3);
  assert.equal(pick({ fixed: 2 }), 2, "nothing measured yet");
  assert.equal(pick({ fixed: 1, saveData: true, viewLines: 240 }), 1);
  // Nothing loaded and a slow connection do not move it down; plenty loaded and a fast one do not move it up.
  for (const current of [0, 1, 2, 3]) {
    assert.equal(
      pick({ fixed: 1, current, bitsPerSecond: 400_000, loadedMs: 0 }),
      1,
    );
    assert.equal(
      pick({ fixed: 1, current, bitsPerSecond: 90_000_000, loadedMs: 60_000 }),
      1,
    );
  }
  // The smallest is a choice too (0 is not "no choice").
  assert.equal(pick({ fixed: 0, bitsPerSecond: 90_000_000, current: 3 }), 0);
});

test("no choice, or a choice that is no place in the list, is Auto", () => {
  const over = {
    bitsPerSecond: 50_000_000,
    viewLines: 720,
    current: 3,
    loadedMs: 0,
  };
  const auto = pick(over);
  assert.equal(auto, 1);
  for (const fixed of [null, undefined, -1, 4, 99, 1.5, Number.NaN]) {
    assert.equal(pick({ ...over, fixed }), auto, String(fixed));
  }
});

test("a size is over the connection when it does not fit in four fifths of what was measured", () => {
  const size = { lines: 720, bitsPerSecond: 2_700_000 };
  assert.equal(exceedsConnection(size, null), false, "nothing measured");
  assert.equal(exceedsConnection(size, 0), false);
  assert.equal(exceedsConnection(size, Number.NaN), false);
  assert.equal(exceedsConnection(size, 3_374_999), true);
  assert.equal(
    exceedsConnection(size, 3_375_000),
    false,
    "exactly four fifths",
  );
  assert.equal(exceedsConnection(size, 50_000_000), false);
  // The same test Auto keeps a size by.
  for (const bits of [500_000, 3_374_999, 3_375_000, 6_300_000]) {
    assert.equal(
      exceedsConnection(SIZES[1], bits),
      pick({ bitsPerSecond: bits, viewLines: 720 }) < 1,
      String(bits),
    );
  }
});
