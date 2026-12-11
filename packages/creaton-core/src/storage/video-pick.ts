// Which size a player asks for next.
//
// Before each segment the player decides which size to fetch. The aim is a picture that never stops to load, at the
// best size the connection can carry, without jumping back and forth. The rules, in the order they apply:
// 1. Never fetch more than the screen can show: the ceiling is the smallest size that fills the player. A person who
//    asked their device to save data gets a ceiling of about 480 lines.
// 2. Measure the connection from the last few downloads, in a way that one fast download cannot hide slow ones.
// 3. The size the connection can carry is the largest whose bits a second fit in four fifths of what was measured.
// 4. Going up needs more room than staying: the next size must fit in seven tenths of what was measured, and there
//    must be at least eight seconds already loaded. So a connection sitting between two sizes stays on the lower one.
// 5. Going down happens at once when little is loaded. With twenty seconds or more already loaded the player stays
//    where it is and looks again at the next segment: a short dip is absorbed by what is loaded.
// 6. With nothing measured yet, start at the smallest size: the first picture matters more than its sharpness.
// 7. A person who chose one size (`fixed`, from video-quality.ts) overrides all of the above: that size is fetched,
//    whatever the screen, the saved-data wish or the connection say. Without a choice (Auto) rules 1 to 6 apply.

/** One finished download: how many bytes arrived in how many milliseconds. */
export interface Download {
  bytes: number;
  ms: number;
}

/** How many of the latest downloads the measure looks at. */
export const MEASURE_LAST = 5;
/** Downloads smaller than this say more about the wait for the first byte than about the connection. */
const SMALL_DOWNLOAD_BYTES = 16_384;

/** The share of the measured connection a size may use to be kept, and to be gone up to. */
const KEEP_SHARE = 0.8;
const UP_SHARE = 0.7;
/** Loaded-ahead time: under the first nothing goes up; from the second on nothing goes down. */
const UP_NEEDS_MS = 8_000;
const HOLD_FROM_MS = 20_000;
/** The ceiling for a person who asked to save data. */
const SAVE_DATA_LINES = 480;

/**
 * The connection's speed in bits a second from the latest downloads, or null when there is nothing to measure.
 * The harmonic mean of the last few: a slow download pulls it down far more than a fast one pulls it up, which is the
 * safe way round for a player. Small downloads are left out unless there is nothing else.
 */
export function throughputOf(downloads: readonly Download[]): number | null {
  const usable = downloads.filter(
    (d) =>
      Number.isFinite(d.bytes) &&
      Number.isFinite(d.ms) &&
      d.bytes > 0 &&
      d.ms > 0,
  );
  const large = usable.filter((d) => d.bytes >= SMALL_DOWNLOAD_BYTES);
  const latest = (large.length > 0 ? large : usable).slice(-MEASURE_LAST);
  if (latest.length === 0) return null;
  let inverse = 0;
  for (const d of latest) inverse += d.ms / (d.bytes * 8 * 1000);
  return latest.length / inverse;
}

/**
 * Whether a size needs more than the connection can keep up with, going by what was measured: its bits a second do
 * not fit in four fifths of it (the same test that decides which size Auto keeps). False when nothing is measured yet.
 */
export function exceedsConnection(
  size: Choice,
  bitsPerSecond: number | null,
): boolean {
  if (bitsPerSecond === null || !(bitsPerSecond > 0)) return false;
  return size.bitsPerSecond > bitsPerSecond * KEEP_SHARE;
}

/** What the choice needs to know about one size. */
export interface Choice {
  lines: number;
  bitsPerSecond: number;
}

export interface PickInput {
  /** The sizes this device can play, smallest first. */
  sizes: readonly Choice[];
  /** The size playing now, as a place in `sizes`; null before the first segment. */
  current: number | null;
  /** From `throughputOf`. */
  bitsPerSecond: number | null;
  /** How much is loaded ahead of what is on screen, in milliseconds. */
  loadedMs: number;
  /** The player's shorter side in the screen's own pixels. */
  viewLines: number;
  /** The person asked their device to use less data. */
  saveData?: boolean;
  /**
   * The place in `sizes` of the size the person chose, or null/absent for Auto. A place outside `sizes` counts as
   * Auto, so a choice that no longer matches a size never stops the video.
   */
  fixed?: number | null;
}

/** The largest place in `sizes` the screen has use for. */
function ceilingOf(input: PickInput): number {
  const want = input.saveData
    ? Math.min(input.viewLines, SAVE_DATA_LINES)
    : input.viewLines;
  const fills = input.sizes.findIndex((size) => size.lines >= want);
  if (fills === -1) return input.sizes.length - 1;
  // Asked to save data: the largest size not above the limit, when there is one, instead of the first above it.
  if (input.saveData && input.sizes[fills].lines > want && fills > 0)
    return fills - 1;
  return fills;
}

/** The largest place up to `ceiling` whose bits fit in `share` of the connection; the smallest when none fits. */
function fitting(
  sizes: readonly Choice[],
  ceiling: number,
  bitsPerSecond: number,
  share: number,
): number {
  let place = 0;
  for (let i = 0; i <= ceiling; i++) {
    if (sizes[i].bitsPerSecond <= bitsPerSecond * share) place = i;
  }
  return place;
}

/** The place in `sizes` of the size to fetch next. */
export function pickSize(input: PickInput): number {
  if (input.sizes.length === 0) throw new Error("there is no size to pick");
  const fixed = input.fixed;
  if (
    typeof fixed === "number" &&
    Number.isInteger(fixed) &&
    fixed >= 0 &&
    fixed < input.sizes.length
  ) {
    return fixed;
  }
  const ceiling = ceilingOf(input);
  const current =
    input.current === null
      ? null
      : Math.min(Math.max(0, input.current), input.sizes.length - 1);
  if (input.bitsPerSecond === null || !(input.bitsPerSecond > 0)) {
    return current === null ? 0 : Math.min(current, ceiling);
  }
  const carried = fitting(
    input.sizes,
    ceiling,
    input.bitsPerSecond,
    KEEP_SHARE,
  );
  if (current === null) return carried;
  // A player that got smaller comes down to its ceiling first; the rules below then apply from there.
  const now = Math.min(current, ceiling);
  if (carried > now) {
    if (input.loadedMs < UP_NEEDS_MS) return now;
    const up = fitting(input.sizes, ceiling, input.bitsPerSecond, UP_SHARE);
    return Math.max(now, up);
  }
  if (carried < now) return input.loadedMs >= HOLD_FROM_MS ? now : carried;
  return now;
}

/**
 * The sizes of a list this device can play, smallest first, one for each picture size: where two sizes have the same
 * number of lines (two codecs), the one that needs fewer bits is kept.
 */
export function playableSizes<T extends Choice & { codec: string }>(
  sizes: readonly T[],
  canPlay: (codec: string) => boolean,
): T[] {
  const best = new Map<number, T>();
  for (const size of sizes) {
    if (!canPlay(size.codec)) continue;
    const kept = best.get(size.lines);
    if (!kept || size.bitsPerSecond < kept.bitsPerSecond)
      best.set(size.lines, size);
  }
  return [...best.values()].sort((a, b) => a.lines - b.lines);
}
