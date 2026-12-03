/**
 * Which tab a profile opens on: always "Posts". The track record ("Record") is one tab among the others and is never
 * the first thing a visitor sees; a tab named in the address, or one the reader already pressed, still wins.
 *
 * Pure and alias-free: `profile-tab.test.mjs` drives it under `node --test`.
 */

export type ProfileTab =
  | "posts"
  | "replies"
  | "media"
  | "likes"
  | "launches"
  | "record";

const TABS: readonly ProfileTab[] = [
  "posts",
  "replies",
  "media",
  "likes",
  "launches",
  "record",
];

/** The tab an address names (`/u/<person>#record`), or null when it names none. */
export function tabFromHash(hash: string): ProfileTab | null {
  const name = hash.replace(/^#/, "");
  return (TABS as readonly string[]).includes(name)
    ? (name as ProfileTab)
    : null;
}

/** The tab a profile opens on when the reader has not picked one. */
export function defaultProfileTab(): ProfileTab {
  return "posts";
}
