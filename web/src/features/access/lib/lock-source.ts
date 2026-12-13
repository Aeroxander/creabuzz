/**
 * Where a first-time buyer finds the lock of an item for sale (docs/next-version/LOCK-AND-KEEPER.md, A3): the lock file the
 * creator put on the community's server, named by the hash the CHAIN holds for the item (`lockOf`), and accepted only when it is
 * the lock of this item and of the list the post names. Nothing is trusted from the server: the bytes are checked against the
 * chain's hash before they are read, and what they say is checked against the plan, the item, the list and the build's key
 * servers (`checkLock`).
 *
 * The steps, each with its own answer:
 * 1. a period is not published here (only items are): null;
 * 2. the chain holds no lock for the item: null (nothing was published); a chain read that fails throws `LockUnreachable`;
 * 3. the post names another list than the item was published with: null, so nobody can use a real item's Buy button on someone
 *    else's video;
 * 4. the file is fetched; a copy that is not there (the server answers 404) or whose hash is not the chain's is null; a network
 *    failure, a timeout or a server error throws `LockUnreachable`, which is not "no lock";
 * 5. the file is read and checked for this item; anything wrong is null.
 *
 * Pure and alias-free on purpose: `lock-source.test.mjs` drives it under `node --test`.
 */

import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import { kindOfTail } from "@creaton/core/storage/access-ids.ts";
import { readItemLock } from "@creaton/core/storage/access-read.ts";
import {
  checkLock,
  lockFileHash,
  MAX_LOCK_FILE_BYTES,
  parseLockFile,
} from "@creaton/core/storage/lock-file.ts";
import type { SealedKey } from "@creaton/core/storage/seal-unlock.ts";
import type { FetchBytes } from "@creaton/core/storage/video-read.ts";

import { LockUnreachable } from "./sold-desk.ts";

/** What finding a lock needs from the page. */
export interface LockSourceInput {
  read: ReadCall;
  /** The sales contract's address. */
  access: string;
  chainId: number;
  /** The ids (64 hex characters) of the key servers this build can ask. */
  serverIds: readonly string[];
  /**
   * The sha256 of the list file the post names (the hash of the bytes the player really opens), never taken from anywhere else.
   * Compared with the list hash the chain holds for the item.
   */
  list: string;
  /**
   * The lock file whose sha256 is `hash`: its bytes, null when the server does not have it, and a throw for any failure that
   * says nothing about whether it exists (the network, a timeout, a server error).
   */
  fetchLock: (hash: string, signal?: AbortSignal) => Promise<Uint8Array | null>;
}

/** The sealed lock of item `tail - 0x80000000` of `plan`, or null; throws `LockUnreachable` when the server could not be reached. */
export function lockPublished(
  input: LockSourceInput,
): (
  plan: string,
  tail: number,
  signal?: AbortSignal,
) => Promise<SealedKey | null> {
  return async (plan, tail, signal) => {
    if (kindOfTail(tail) !== "item") return null;
    const number = tail & 0x7fff_ffff;
    // A chain read that fails says nothing about whether a lock exists: it is "could not reach", never "no lock".
    let onChain: Awaited<ReturnType<typeof readItemLock>>;
    try {
      onChain = await readItemLock(input.read, {
        access: input.access,
        plan,
        number,
      });
    } catch {
      throw new LockUnreachable();
    }
    if (onChain === null) return null;
    if (input.list !== onChain.listHash) return null;
    let bytes: Uint8Array | null;
    try {
      bytes = await input.fetchLock(onChain.lockHash, signal);
    } catch {
      throw new LockUnreachable();
    }
    if (bytes === null || lockFileHash(bytes) !== onChain.lockHash) return null;
    const file = parseLockFile(bytes);
    if (file === null) return null;
    const verdict = checkLock(file, {
      chainId: input.chainId,
      sales: input.access,
      plan,
      number,
      list: onChain.listHash,
      serverIds: input.serverIds,
    });
    return verdict.ok ? verdict.sealed : null;
  };
}

/**
 * `fetchLock` over the community server's signed reads (`fetchBytes` of the video player): the whole file, at most
 * `MAX_LOCK_FILE_BYTES`. A server that says it does not have the file (404 or 410), or sends more than a lock file can be, gives
 * null; every other failure is thrown, so it becomes "could not reach" and never "no lock".
 */
export function lockFetcher(
  host: string,
  fetchBytes: FetchBytes,
): LockSourceInput["fetchLock"] {
  return async (hash, signal) => {
    try {
      return await fetchBytes({
        host,
        file: { hash, bytes: MAX_LOCK_FILE_BYTES },
        range: null,
        limit: MAX_LOCK_FILE_BYTES,
        signal: signal ?? new AbortController().signal,
      });
    } catch (error) {
      const text = error instanceof Error ? error.message : "";
      const name = error instanceof Error ? error.name : "";
      if (name === "FetchTooLong" || /answered (404|410)\b/.test(text))
        return null;
      throw error;
    }
  };
}
