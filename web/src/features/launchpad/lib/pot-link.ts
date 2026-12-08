/**
 * Keeping a project's link to its money across saves.
 *
 * The link (the `chain-key` tag on the project record) is written once, by whichever client opened the project to
 * backers. Every later save publishes the whole record again, and a save that leaves the link out unlinks the money on
 * every screen. Forms that build the record from their own fields do not know the link, and a page that has been open
 * for a while may hold a copy from before the link was made. So the save itself decides, here: the link a save names
 * wins; otherwise the one on the server's copy read just now; otherwise the newest copy this browser already holds.
 * Nothing in the web app removes a link, so "not named" never means "remove".
 *
 * Alias-free: `pot-link.test.mjs` drives it under `node --test`.
 */

/** A copy of the record: when it was signed and the link it carries, or null for none. */
export interface LinkedCopy {
  signedAt: number;
  chainKey: string | null;
}

export function potLinkToWrite(
  named: string | undefined,
  /** The server's copy read for this save: null when it has none, undefined when it could not be read. */
  server: LinkedCopy | null | undefined,
  held: readonly LinkedCopy[],
): string | undefined {
  if (named) return named;
  if (server?.chainKey) return server.chainKey;
  // The server answered and its copy has no link: an older copy held here must not bring one back from nowhere,
  // unless that copy is newer than what the server showed (a save of this browser's that the read has not caught).
  const newest = [...held].sort((a, b) => b.signedAt - a.signedAt)[0];
  if (!newest?.chainKey) return undefined;
  if (server && server.signedAt >= newest.signedAt) return undefined;
  return newest.chainKey;
}
