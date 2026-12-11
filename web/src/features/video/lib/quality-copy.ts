/**
 * Every word of the player's quality choice. Alias-free: `quality-copy.test.mjs` checks none of them names the
 * machinery and that the size words come from the sizes the video has.
 */

export const QUALITY_COPY = {
  /** The control's name, and the menu's. */
  name: "Quality",
  auto: "Auto",
  /** One calm line under the menu, only for a chosen size above what the connection was measured to carry. */
  mayPause: "This size may pause now and then on your connection.",
} as const;

/** A size by its lines: 360p, 720p, 1080p, 2160p. */
export function sizeWords(lines: number): string {
  return `${lines}p`;
}

/** What the control shows for Auto: "Auto", or "Auto (720p)" once the size on screen is known. */
export function autoWords(playing: number | null): string {
  return playing === null
    ? QUALITY_COPY.auto
    : `${QUALITY_COPY.auto} (${sizeWords(playing)})`;
}

/** What the control shows now: the size chosen, or Auto with the size playing. */
export function qualityShown(
  choice: number | null,
  playing: number | null,
): string {
  return choice === null ? autoWords(playing) : sizeWords(choice);
}

/** The control's one accessible name: its own name and what it shows. */
export function qualityName(shown: string): string {
  return `${QUALITY_COPY.name}: ${shown}`;
}
