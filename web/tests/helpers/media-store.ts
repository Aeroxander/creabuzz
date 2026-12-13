/**
 * A stand-in for the community server's media store, for specs that upload and read files.
 *
 * Uploads (`PUT …/upload`): the body's sha256 must equal both the X-SHA-256 header and the `x` tag of the signed
 * upload permission in the Authorization header, as the real server requires, and a JPEG or PNG must carry no hidden
 * detail (a colour profile, a location, a comment), as the real server requires. An upload that breaks this is refused
 * and recorded in `failures`, which a spec asserts is empty. A good one is kept by its hash and answered with the
 * server's descriptor.
 *
 * Reads (`GET …/media/<hash>[.ext]`): served by hash, with or without an extension, honouring Range (206 and
 * Content-Range; 200 without Range). Every read is recorded in order. A spec can make chosen files answer 404, or be
 * served with one byte changed (in the middle, or at offsets it names), and can make the nth upload fail.
 *
 * Install it after the mock relay (`relay.install(page)`), so its routes are the ones used.
 */

import { createHash } from "node:crypto";
import { assertMetadataFree } from "@creaton/core/social/picture-bytes.ts";
import type { Page, Route } from "@playwright/test";

export interface StoredMedia {
  hash: string;
  type: string;
  body: Buffer;
}

export interface UploadRecord {
  hash: string;
  type: string;
  size: number;
}

export interface ReadRecord {
  hash: string;
  range: string | null;
  status: number;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "video/mp4": "mp4",
  "audio/mp4": "m4a",
  "video/webm": "webm",
};

export function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** The `x` tag of the signed upload permission sent as `Authorization: Nostr <base64 event>`. */
function authorizedHash(header: string | undefined): string | null {
  if (!header?.startsWith("Nostr ")) return null;
  try {
    const event = JSON.parse(
      Buffer.from(header.slice("Nostr ".length), "base64").toString("utf8"),
    ) as { tags?: string[][] };
    return event.tags?.find((tag) => tag[0] === "x")?.[1] ?? null;
  } catch {
    return null;
  }
}

export function createMediaStore(origin: string) {
  const files = new Map<string, StoredMedia>();
  const uploads: UploadRecord[] = [];
  const reads: ReadRecord[] = [];
  const failures: string[] = [];
  const missing = new Set<string>();
  const broken = new Set<string>();
  /** What each read of a file is answered, in order; the last answer stays once the others are used. */
  const scripted = new Map<string, ("ok" | "broken" | "missing")[]>();
  const changed = new Set<string>();
  const changedAt = new Map<string, number[]>();
  let uploadDelayMs = 0;
  let onUpload: ((record: UploadRecord) => void) | null = null;
  let goodUploads = 0;
  const failing = new Map<number, number>();

  async function upload(route: Route) {
    const request = route.request();
    if (request.method() !== "PUT") return route.fallback();
    const body = request.postDataBuffer() ?? Buffer.alloc(0);
    const hash = sha256Hex(body);
    const headers = request.headers();
    const named = headers["x-sha-256"];
    const authorized = authorizedHash(headers.authorization);
    if (named !== hash || authorized !== hash) {
      failures.push(
        `upload of ${body.length} bytes hashing to ${hash} named ${named} and was authorized for ${authorized}`,
      );
      return route.fulfill({ status: 400, json: { error: "hash mismatch" } });
    }
    // The real server takes a picture only when nothing is hidden in it (no colour profile, location or comment): the same
    // rule, so a picture the page sends as the browser's encoder made it fails here as it would there.
    const pictureType = headers["content-type"];
    if (pictureType === "image/jpeg" || pictureType === "image/png") {
      try {
        assertMetadataFree(body, pictureType);
      } catch {
        failures.push(
          `a ${pictureType} of ${body.length} bytes (${hash}) carries a hidden detail, which the server refuses`,
        );
        return route.fulfill({
          status: 422,
          json: {
            error:
              "media contains metadata or a non-canonical metadata channel",
          },
        });
      }
    }
    if (uploadDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, uploadDelayMs));
    }
    goodUploads += 1;
    const failStatus = failing.get(goodUploads);
    if (failStatus !== undefined) {
      // Refused as a server in trouble would: nothing kept.
      try {
        await route.fulfill({
          status: failStatus,
          json: { error: `upload failed (${failStatus})` },
        });
      } catch {
        // The page gave up on it.
      }
      return;
    }
    const type = headers["content-type"] ?? "application/octet-stream";
    files.set(hash, { hash, type, body });
    const record = { hash, type, size: body.length };
    uploads.push(record);
    onUpload?.(record);
    const ext = EXTENSIONS[type] ?? "bin";
    try {
      await route.fulfill({
        json: {
          url: `${origin}/media/${hash}.${ext}`,
          sha256: hash,
          size: body.length,
          type,
          uploaded: Math.floor(Date.now() / 1000),
        },
      });
    } catch {
      // The page gave up on this upload (Cancel): the file stays, as on the real server.
    }
  }

  async function read(route: Route) {
    const url = new URL(route.request().url());
    const last = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
    const hash = last.split(".")[0];
    const range = route.request().headers().range ?? null;
    const file = files.get(hash);
    const turns = scripted.get(hash);
    const turn = turns && turns.length > 1 ? turns.shift() : turns?.[0];
    if (turn === "broken" || (turn !== "ok" && broken.has(hash))) {
      reads.push({ hash, range, status: 503 });
      return route.fulfill({ status: 503, json: { error: "unavailable" } });
    }
    if (!file || turn === "missing" || (turn !== "ok" && missing.has(hash))) {
      reads.push({ hash, range, status: 404 });
      return route.fulfill({ status: 404, json: { error: "not found" } });
    }
    let body = file.body;
    if (changed.has(hash) || changedAt.has(hash)) {
      body = Buffer.from(body);
      if (changed.has(hash)) body[body.length >> 1] ^= 0xff;
      for (const at of changedAt.get(hash) ?? []) body[at] ^= 0xff;
    }
    const match = range ? /^bytes=(\d+)-(\d*)$/.exec(range) : null;
    if (match) {
      const start = Number(match[1]);
      const end = match[2] === "" ? body.length - 1 : Number(match[2]);
      if (start >= body.length || end < start) {
        reads.push({ hash, range, status: 416 });
        return route.fulfill({
          status: 416,
          headers: { "Content-Range": `bytes */${body.length}` },
        });
      }
      const last = Math.min(end, body.length - 1);
      reads.push({ hash, range, status: 206 });
      return route.fulfill({
        status: 206,
        headers: {
          "Content-Type": file.type,
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${start}-${last}/${body.length}`,
        },
        body: body.subarray(start, last + 1),
      });
    }
    reads.push({ hash, range, status: 200 });
    return route.fulfill({
      status: 200,
      headers: { "Content-Type": file.type, "Accept-Ranges": "bytes" },
      body,
    });
  }

  return {
    async install(page: Page) {
      await page.route("**/upload", upload);
      await page.route("**/media/**", read);
    },
    files,
    uploads,
    reads,
    failures,
    /** Answer the reads of this file in turn: "ok" serves it, "broken" is a 503, "missing" a 404; the last one repeats. */
    answerInTurn(hash: string, answers: ("ok" | "broken" | "missing")[]) {
      scripted.set(hash, [...answers]);
    },
    /** Answer 503 (the server is in trouble) for this file. */
    answerBroken(hash: string) {
      broken.add(hash);
    },
    /** Answer 404 for these files. */
    answerMissing(hash: string) {
      missing.add(hash);
    },
    /** Serve these files with one byte changed. */
    changeOneByte(hash: string) {
      changed.add(hash);
    },
    /** Serve this file as it was stored again. */
    unchange(hash: string) {
      changed.delete(hash);
      changedAt.delete(hash);
    },
    /** Answer the nth good upload (counted from 1, from now on as from the start) with this status, keeping nothing. */
    failUpload(nth: number, status = 502) {
      failing.set(nth, status);
    },
    /** Serve this file with the byte at each of these offsets changed. */
    changeBytesAt(hash: string, offsets: number[]) {
      changedAt.set(hash, offsets);
    },
    /** Wait this long before answering each upload. */
    slowUploads(ms: number) {
      uploadDelayMs = ms;
    },
    /** Called as each good upload is kept, before it is answered. */
    whenUploaded(callback: ((record: UploadRecord) => void) | null) {
      onUpload = callback;
    },
  };
}
