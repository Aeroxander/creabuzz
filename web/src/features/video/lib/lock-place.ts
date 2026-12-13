/**
 * Where the lock of a post for sale is looked for, from the post's own video reference: the server its list is on, and the hash
 * of that list. The hash is the post's `video.list.hash`, the very value `VideoSession` fetches and verifies the list by, so the
 * lock is compared with the chain against the list the player really opens, never against a second reading of the address.
 *
 * Alias-free: `lock-place.test.mjs` drives it under `node --test`.
 */

/** The server a post's files are on and the hash of its list file. */
export interface PostLockPlace {
  host: string;
  list: string;
}

/**
 * The place for a post whose list is at `listUrl` and whose list file's hash is `listHash`. Null when either is missing or not
 * what it should be (an address that is not a web address, a hash that is not 64 hex characters): nothing is then looked for.
 */
export function lockPlaceOf(
  listUrl: string,
  listHash: string,
): PostLockPlace | null {
  if (typeof listHash !== "string" || !/^[0-9a-f]{64}$/.test(listHash))
    return null;
  try {
    return { host: new URL(listUrl).origin, list: listHash };
  } catch {
    return null;
  }
}
