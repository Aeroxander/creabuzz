// The squares of the test picture's clock: written, and read back from a picture that was squeezed.
// Run with: node --experimental-strip-types --test src/features/video/lib/clock-code.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  CODE_CELLS,
  cellsValue,
  codeCells,
  codeLayout,
  lateByMs,
  readClock,
} from "./clock-code.ts";

/** A picture of the given width with the squares for `ms` painted in, as the test picture paints them. */
function paint(ms, width, height, noise = 0) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const level = 40 + ((i * 7) % 20);
    data.set([level, level, level, 255], i * 4);
  }
  const { cell, x, y } = codeLayout(width);
  const cells = codeCells(ms);
  for (let i = 0; i < CODE_CELLS; i++) {
    const level = cells[i] ? 235 : 15;
    for (let row = Math.round(y); row < Math.round(y + cell); row++) {
      for (
        let column = Math.round(x + i * cell);
        column < Math.round(x + (i + 1) * cell);
        column++
      ) {
        const jitter = noise
          ? ((column * 31 + row * 17) % noise) - noise / 2
          : 0;
        const v = Math.max(0, Math.min(255, level + jitter));
        data.set([v, v, v, 255], (row * width + column) * 4);
      }
    }
  }
  return { data, width, height };
}

test("the squares say the time and come back as the same time", () => {
  for (const ms of [0, 1, 1_700_000_123_456, 2 ** 32 - 1, 2 ** 32 + 5]) {
    const cells = codeCells(ms);
    assert.equal(cells.length, CODE_CELLS);
    assert.equal(cellsValue(cells), ms % 2 ** 32);
  }
});

test("squares that do not start with the marker say nothing", () => {
  const cells = codeCells(123456);
  cells[0] = 0;
  assert.equal(cellsValue(cells), null);
  assert.equal(cellsValue(cells.slice(1)), null);
});

test("a picture's squares are read back at the large and the small size", () => {
  const ms = 1_700_000_654_321;
  for (const [width, height] of [
    [1280, 720],
    [640, 360],
    [320, 180],
  ]) {
    assert.equal(
      readClock(paint(ms, width, height)),
      ms % 2 ** 32,
      `${width} wide`,
    );
  }
});

test("a noisy picture is still read, and a picture with no squares reads as none", () => {
  const ms = 1_699_999_999_999;
  assert.equal(readClock(paint(ms, 640, 360, 60)), ms % 2 ** 32);
  const blank = {
    data: new Uint8Array(640 * 360 * 4).fill(90),
    width: 640,
    height: 360,
  };
  assert.equal(readClock(blank), null);
  assert.equal(
    readClock({ data: new Uint8Array(40 * 20 * 4), width: 40, height: 20 }),
    null,
  );
});

test("how late is the time between then and now, across the wrap", () => {
  assert.equal(lateByMs(1000, 1450), 450);
  assert.equal(lateByMs(2 ** 32 - 100, 2 ** 32 + 300), 400);
  assert.equal(lateByMs(5000, 4000), 0, "a time from the future is no delay");
});
