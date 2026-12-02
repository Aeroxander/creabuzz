/**
 * The letter on a board's mark. A board has no picture, so its mark is the first letter or digit of its name, drawn on
 * a coloured square (`ui/BoardMark.tsx`). Pure: `board-mark.test.mjs` drives it under `node --test`.
 */

/** The first letter or digit of `name`, upper case, or "#" when it has none. */
export function boardMarkLetter(name: string): string {
  const first = Array.from(name).find((character) =>
    /[\p{L}\p{N}]/u.test(character),
  );
  return first ? first.toUpperCase() : "#";
}
