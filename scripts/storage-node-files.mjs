// The files an operator keeps: each deal's file is read from the community server (a signed read when the node has a
// Nostr key), streamed to <data dir>/<sha256>.part with no more bytes than the deal names, checked with fileFitsDeal,
// and only then named <sha256>. A file that does not fit is deleted. At the end of a full walk of the deals, files of
// deals the operator neither sits on nor may still take are deleted.
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { join } from "node:path";

import { fileFitsDeal } from "../packages/creaton-core/src/storage/deal.ts";
import { failureText } from "./storage-node-chain.mjs";

/** How long one file may take to arrive, at most. */
export const FETCH_DEADLINE_MS = 15 * 60_000;

const NAME = /^[0-9a-f]{64}(\.part)?$/;

/** A deal's file name on disk and on the server: its sha256, lowercase, without 0x. */
export const hashOf = (deal) => deal.file.replace(/^0x/i, "").toLowerCase();

export const pathOf = (dataDir, hash) => join(dataDir, hash);

/** The file on disk for `hash`, or null when there is none. */
export async function onDisk(dataDir, hash) {
  try {
    const found = await stat(pathOf(dataDir, hash));
    return found.isFile() ? found : null;
  } catch {
    return null;
  }
}

/** The bytes the data directory holds in files and half-fetched files (the names `pruneFiles` deals with). */
export async function keptBytes(dataDir) {
  let names;
  try {
    names = await readdir(dataDir);
  } catch {
    return 0;
  }
  let total = 0;
  for (const name of names) {
    if (!NAME.test(name)) continue;
    try {
      total += (await stat(join(dataDir, name))).size;
    } catch {
      // gone since the listing: it holds nothing now
    }
  }
  return total;
}

/**
 * Fetch deal `deal`'s file. Gives `{ok: true, fit}` once the file was checked (`fit` is what fileFitsDeal said; only a
 * file that fits is kept), or `{ok: false, final, reason}`: `final` when fetching again cannot help (the file is too big
 * for this node, or the server sends more bytes than the deal names).
 *
 * `ctx`: `{config: {media, dataDir, maxFileBytes}, fetch, tokens (null for unsigned reads), deadlineMs?}`.
 */
export async function fetchFile(ctx, deal) {
  const { media, dataDir, maxFileBytes } = ctx.config;
  if (deal.size > maxFileBytes)
    return {
      ok: false,
      final: true,
      reason: `too big for this node: ${deal.size} bytes, and it takes at most ${maxFileBytes}`,
    };
  const hash = hashOf(deal);
  if (!/^[0-9a-f]{64}$/.test(hash))
    return { ok: false, final: true, reason: "the deal names no file" };
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const part = join(dataDir, `${hash}.part`);
  const stop = new AbortController();
  const deadline = setTimeout(
    () => stop.abort(),
    ctx.deadlineMs ?? FETCH_DEADLINE_MS,
  );
  let header = null;
  let handle = null;
  try {
    const headers = {};
    if (ctx.tokens) {
      header = await ctx.tokens.header(new URL(media).host);
      headers.authorization = header;
    }
    const res = await ctx.fetch(`${media}/media/${hash}`, {
      headers,
      signal: stop.signal,
    });
    if (res.status === 401 || res.status === 403) {
      if (header) ctx.tokens.drop(header);
      await res.body?.cancel();
      return {
        ok: false,
        final: false,
        reason: ctx.tokens
          ? `the community server refused the read (${res.status}): is this node's Nostr key allowed to read its media?`
          : `the community server only answers signed reads (${res.status}): give the node a Nostr key`,
      };
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      return {
        ok: false,
        final: false,
        reason: `the community server answered ${res.status}`,
      };
    }
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > deal.size) {
      stop.abort();
      return {
        ok: false,
        final: true,
        reason: `the server would send ${declared} bytes and the deal names ${deal.size}`,
      };
    }
    handle = await open(part, "w", 0o600);
    let total = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > deal.size) {
        stop.abort();
        await reader.cancel().catch(() => {});
        return {
          ok: false,
          final: true,
          reason: `the server sent more bytes than the deal names (${deal.size})`,
        };
      }
      await handle.write(value);
    }
    await handle.close();
    handle = null;
    const bytes = await readFile(part);
    const fit = fileFitsDeal(
      new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      deal,
    );
    if (fit === "fits") await rename(part, pathOf(dataDir, hash));
    return { ok: true, fit };
  } catch (error) {
    return {
      ok: false,
      final: false,
      reason: stop.signal.aborted
        ? "the file did not arrive in time"
        : `the read failed: ${failureText(error)}`,
    };
  } finally {
    clearTimeout(deadline);
    if (handle) await handle.close().catch(() => {});
    await rm(part, { force: true });
  }
}

/** Check the file already on disk against `deal`, as fileFitsDeal says; null when it is not there or too big. */
export async function checkOnDisk(ctx, deal) {
  const hash = hashOf(deal);
  const found = await onDisk(ctx.config.dataDir, hash);
  if (!found || found.size > ctx.config.maxFileBytes) return null;
  const bytes = await readFile(pathOf(ctx.config.dataDir, hash));
  return fileFitsDeal(
    new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    deal,
  );
}

/** Delete every file this node wrote (a sha256 name, or one with .part) that is not in `keep`; the names deleted. */
export async function pruneFiles(dataDir, keep) {
  let names;
  try {
    names = await readdir(dataDir);
  } catch {
    return [];
  }
  const gone = [];
  for (const name of names) {
    if (!NAME.test(name) || keep.has(name)) continue;
    await rm(join(dataDir, name), { force: true });
    gone.push(name);
  }
  return gone;
}
