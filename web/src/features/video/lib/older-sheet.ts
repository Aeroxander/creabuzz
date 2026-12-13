/**
 * The two small decisions of the sheet that sells an older post (`ui/SellOlderPost.tsx`), kept apart from the screen so
 * `older-sheet.test.mjs` can drive them under `node --test`.
 */

/**
 * Whether Escape closes the sheet. Not when something inside already used the key (the composer closes its list of people with
 * it), not while the wallet is open (the close buttons are inert then too), and not when the new post holds words the person
 * wrote and has not sent: closing would throw them away, so that takes a press on Close.
 */
export function escapeCloses(input: {
  defaultPrevented: boolean;
  pressing: boolean;
  edited: boolean;
}): boolean {
  return !input.defaultPrevented && !input.pressing && !input.edited;
}

/** Whether the person has changed the words the new post started with (an emptied box holds nothing to lose). */
export function wordsEdited(current: string, started: string): boolean {
  return current.trim() !== "" && current !== started;
}
