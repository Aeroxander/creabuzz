/**
 * Did the server keep the file that was sent? A file named by its hash is uploaded, and the server answers with what
 * it stored. Anything that will point at the file (a video's list, a post) is written only when that answer names the
 * same hash and the same length.
 *
 * Alias-free: `descriptor-check.test.mjs` drives it under `node --test`.
 */

/** A file's name (its sha256, 64 lowercase hex) and its length in bytes. */
export interface KnownPart {
  hash: string;
  bytes: number;
}

/** Thrown when the server's answer names a different file. The words people see live in the video copy. */
export const DESCRIPTOR_MISMATCH = "the server kept a different file";

/** True only when the server's answer names exactly this hash and this length. */
export function descriptorMatches(
  descriptor: { sha256?: unknown; size?: unknown } | null | undefined,
  part: KnownPart,
): boolean {
  if (!descriptor) return false;
  return (
    typeof descriptor.sha256 === "string" &&
    descriptor.sha256.toLowerCase() === part.hash &&
    descriptor.size === part.bytes
  );
}

/**
 * Sends a file of `size` bytes as `part` and returns the server's answer, but only once that answer names exactly
 * `part`: a body of another length is never sent, and an answer naming another hash or length throws
 * `DESCRIPTOR_MISMATCH`. Every upload whose address something will point at goes through this.
 */
export async function sendKnownPart<
  D extends { sha256?: unknown; size?: unknown },
>(size: number, part: KnownPart, send: () => Promise<D>): Promise<D> {
  if (size !== part.bytes) throw new Error(DESCRIPTOR_MISMATCH);
  const descriptor = await send();
  if (!descriptorMatches(descriptor, part))
    throw new Error(DESCRIPTOR_MISMATCH);
  return descriptor;
}
