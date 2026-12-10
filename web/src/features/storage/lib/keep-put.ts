/**
 * One push of a whole file to one server that announced it takes files (docs/next-version/STORAGE-DELIVERY.md): a `PUT`
 * of the file's `Blob` to the server's address for this deal and file. The page carries no login and no cookies for it,
 * follows no redirect (the file goes only where the announcement said), and stops with its signal. The server's answer is
 * read by core's `classifyReceiveStatus`: kept, will not take it, or worth another try. A network failure is thrown, and
 * the push driver tries again with its waits.
 *
 * Alias-free on purpose: `keep-put.test.mjs` drives it under `node --test`.
 */

import {
  classifyReceiveStatus,
  type ReceiveTarget,
  receiveAddress,
  type SendOutcome,
} from "@creaton/core/storage/receive-choice.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";

export async function putFile(input: {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  target: ReceiveTarget;
  dealId: bigint;
  part: Part;
  blob: Blob;
  signal: AbortSignal;
}): Promise<SendOutcome> {
  const { part, blob } = input;
  // Never a different file than the one the address names.
  if (blob.size !== part.bytes)
    return { kind: "refused", reason: "the file in hand is not the file" };
  const response = await input.fetch(
    receiveAddress(input.target, input.dealId, part.hash),
    {
      method: "PUT",
      body: blob,
      headers: { "content-type": "application/octet-stream" },
      signal: input.signal,
      mode: "cors",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    },
  );
  await response.body?.cancel().catch(() => {});
  return classifyReceiveStatus(
    response.status,
    response.headers.get("retry-after"),
  );
}
