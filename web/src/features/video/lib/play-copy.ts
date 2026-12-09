/**
 * Every sentence a person reads around a video in a post. Alias-free: `video-copy.test.mjs` checks none of them names
 * the machinery.
 */

export const PLAY_COPY = {
  play: "Play video",
  /** The player's name when the post has no words. */
  video: "Video",
  loading: "Loading the video…",
  unavailable: "This video can't be played right now. Try again later.",
  cannotPlay:
    "This device can't play this video. Try it in another browser or on another device.",
  tooLarge: "This video is too large to play here. Try it on a computer.",
} as const;

export type PlayProblem = "cannot-play" | "unavailable" | "too-large";

export function playProblemWords(problem: PlayProblem): string {
  return problem === "cannot-play"
    ? PLAY_COPY.cannotPlay
    : problem === "too-large"
      ? PLAY_COPY.tooLarge
      : PLAY_COPY.unavailable;
}

/** How far an original has loaded, in tenths, so a screen reader hears it now and then, not at every chunk. */
export function loadingWords(percent: number): string {
  const tenth = Math.min(100, Math.max(0, Math.floor(percent / 10) * 10));
  return `${PLAY_COPY.loading} ${tenth}%`;
}

/** The longest name a player is given from the post's words. */
const NAME_CHARS = 120;

/** The player's accessible name: the post's words on one line, shortened, or "Video" when there are none. */
export function playerName(words: string): string {
  const line = words.replace(/\s+/g, " ").trim();
  if (!line) return PLAY_COPY.video;
  return line.length > NAME_CHARS ? `${line.slice(0, NAME_CHARS - 1)}…` : line;
}
