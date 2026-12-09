/**
 * Blossom (BUD-11) blob upload to the community relay.
 *
 * PUT /upload with a NIP-98-style kind:24242 auth event (t=upload,
 * expiration, server tag) and the mandatory X-SHA-256 header.
 */

import { sha256 as sha256Bytes } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { assertMayAct } from "@/shared/lib/action-guard";
import { type KnownPart, sendKnownPart } from "@/shared/lib/descriptor-check";
import { signAsUser } from "@/shared/lib/identity";
import { relayHttpBaseUrl } from "@/shared/lib/relay-url";
import { uploadSizeError } from "@/shared/lib/upload-limits";

export interface BlobDescriptor {
  url: string;
  sha256: string;
  size: number;
  type: string;
  uploaded: number;
}

// Not crypto.subtle: a browser offers it only on https, and a phone on a test server over the home network
// (http://192.168.x.x) would then fail every photo.
async function sha256Hex(data: ArrayBuffer): Promise<string> {
  return bytesToHex(sha256Bytes(new Uint8Array(data)));
}

/**
 * Sign an upload for `sha256` and PUT `body` to the server. The auth event's `x` tag and the X-SHA-256 header both
 * name `sha256`; the body is sent as it is (a Blob is streamed by the browser, never read into the page here).
 * `signal` stops the request.
 */
async function putBlob({
  body,
  sha256,
  type,
  signal,
}: {
  body: Blob | ArrayBuffer;
  sha256: string;
  type: string;
  signal?: AbortSignal;
}): Promise<BlobDescriptor> {
  // Changed terms not yet agreed to: nothing goes out as the person (`action-guard.ts`).
  assertMayAct();
  const uploadUrl = `${relayHttpBaseUrl()}/upload`;
  const now = Math.floor(Date.now() / 1000);

  const signed = await signAsUser({
    kind: 24242,
    tags: [
      ["t", "upload"],
      ["expiration", String(now + 3600)],
      ["server", new URL(uploadUrl).host],
      ["x", sha256],
    ],
    content: "buzz web upload",
  });
  signal?.throwIfAborted();

  const response = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      Authorization: `Nostr ${btoa(JSON.stringify(signed))}`,
      "X-SHA-256": sha256,
      "Content-Type": type || "application/octet-stream",
    },
    body,
    signal,
  });

  if (!response.ok) {
    let detail = `upload failed (${response.status})`;
    try {
      const json = (await response.json()) as { error?: string };
      if (json.error) detail = json.error;
    } catch {
      // keep status detail
    }
    throw new Error(detail);
  }

  return (await response.json()) as BlobDescriptor;
}

export async function uploadBlob(file: File): Promise<BlobDescriptor> {
  // Refuse before reading the file: the body is buffered whole and hashed, so
  // an oversized upload would cost the tab that memory and a full read before
  // the relay rejected it anyway.
  const tooBig = uploadSizeError(file);
  if (tooBig) throw new Error(tooBig);
  const data = await file.arrayBuffer();
  const sha256 = await sha256Hex(data);
  return putBlob({ body: data, sha256, type: file.type });
}

/**
 * Upload a file whose name (hash) and length are already known, without reading it again: a video's pieces were
 * hashed as they were written, and a large original was hashed in slices. The server's answer must name exactly that
 * hash and length, or the upload counts as failed: whatever points at the file afterwards relies on it.
 */
export async function uploadKnownFile({
  blob,
  part,
  type,
  signal,
}: {
  blob: Blob;
  part: KnownPart;
  type: string;
  signal?: AbortSignal;
}): Promise<BlobDescriptor> {
  const tooBig = uploadSizeError({ size: blob.size, type });
  if (tooBig) throw new Error(tooBig);
  return sendKnownPart(blob.size, part, () =>
    putBlob({ body: blob, sha256: part.hash, type, signal }),
  );
}
