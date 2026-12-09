/**
 * The sha256 of a file of any size, read 8 MiB at a time so a long video never sits in the page's memory whole.
 * `signal` stops the reading between slices.
 */

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

const SLICE_BYTES = 8 * 1024 * 1024;

export async function hashFile(
  file: Blob,
  signal?: AbortSignal,
): Promise<string> {
  const hasher = sha256.create();
  for (let at = 0; at < file.size; at += SLICE_BYTES) {
    signal?.throwIfAborted();
    const slice = await file.slice(at, at + SLICE_BYTES).arrayBuffer();
    hasher.update(new Uint8Array(slice));
  }
  signal?.throwIfAborted();
  return bytesToHex(hasher.digest());
}
