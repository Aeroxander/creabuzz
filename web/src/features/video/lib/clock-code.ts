/**
 * The clock burned into the test picture of a live, in a form a page can read back from a decoded frame.
 *
 * The test picture shows the time as digits for a person, and also as a row of black and white squares along its top
 * edge: four squares that tell where the row starts, then the time in milliseconds (the last 32 bits of it, so it
 * repeats every 49 days) as 32 squares, the largest bit first. A viewer's page draws the frame it is showing into a
 * canvas and reads the squares, so how late the picture is can be measured without a person reading digits: the time on
 * the screen against the time now, on one computer's one clock.
 *
 * Alias-free: `clock-code.test.mjs` drives it under `node --test`.
 */

const MARK = [1, 0, 1, 0] as const;
const VALUE_BITS = 32;
export const CODE_CELLS = MARK.length + VALUE_BITS;
const MODULUS = 2 ** VALUE_BITS;
/** The squares are as wide as this many to the picture's width: the row fills 36 of 40. */
const ACROSS = 40;
const LUMA_BRIGHT = 128;

/** The squares for a moment: 1 is white, 0 is black. */
export function codeCells(ms: number): number[] {
  const value = ((Math.floor(ms) % MODULUS) + MODULUS) % MODULUS;
  const cells: number[] = [...MARK];
  for (let bit = VALUE_BITS - 1; bit >= 0; bit--) {
    cells.push(Math.floor(value / 2 ** bit) % 2);
  }
  return cells;
}

/** The moment the squares say (the last 32 bits of it), or null when they do not start with the marker. */
export function cellsValue(cells: readonly number[]): number | null {
  if (cells.length !== CODE_CELLS) return null;
  for (let i = 0; i < MARK.length; i++) {
    if (cells[i] !== MARK[i]) return null;
  }
  let value = 0;
  for (let i = MARK.length; i < CODE_CELLS; i++) value = value * 2 + cells[i];
  return value;
}

/** Where the row sits in a picture of this width: the side of a square, and the top left of the first. */
export function codeLayout(width: number): {
  cell: number;
  x: number;
  y: number;
} {
  const cell = width / ACROSS;
  return { cell, x: cell * 2, y: cell * 0.5 };
}

/** How many milliseconds `thenMs` (read from a picture) is before `nowMs`, both known only modulo 2^32. */
export function lateByMs(thenMs: number, nowMs: number): number {
  const wrapped =
    (((Math.floor(nowMs) - thenMs) % MODULUS) + MODULUS) % MODULUS;
  // Anything more than half the cycle ahead is a picture from the future: read as no delay at all.
  return wrapped > MODULUS / 2 ? 0 : wrapped;
}

/** A decoded picture as the browser's canvas gives it: four bytes (red, green, blue, alpha) for each pixel. */
export interface PixelPicture {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** The time the squares in this picture say, or null when it shows none (no marker, a picture too small to read). */
export function readClock(picture: PixelPicture): number | null {
  const { cell, x, y } = codeLayout(picture.width);
  if (cell < 4 || y + cell > picture.height) return null;
  const cells: number[] = [];
  for (let i = 0; i < CODE_CELLS; i++) {
    // The middle half of the square, averaged: a picture that was squeezed and compressed keeps its middle.
    const from = Math.floor(x + i * cell + cell * 0.25);
    const to = Math.ceil(x + i * cell + cell * 0.75);
    const top = Math.floor(y + cell * 0.25);
    const bottom = Math.ceil(y + cell * 0.75);
    let sum = 0;
    let count = 0;
    for (let row = top; row < bottom; row++) {
      for (let column = from; column < to; column++) {
        const at = (row * picture.width + column) * 4;
        sum +=
          0.299 * picture.data[at] +
          0.587 * picture.data[at + 1] +
          0.114 * picture.data[at + 2];
        count += 1;
      }
    }
    cells.push(count > 0 && sum / count >= LUMA_BRIGHT ? 1 : 0);
  }
  return cellsValue(cells);
}
