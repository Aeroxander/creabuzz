// The receiving side of scripts/storage-node.mjs (docs/next-version/STORAGE-DELIVERY.md, section 3): an operator started
// with --receive-listen accepts one request, `PUT /deals/<deal>/<sha256>` with the file as the body, so an uploader's
// browser can hand it a file without the community server in the middle. No login and no secret: the file is public and
// every check is against the chain and the hash. The answers are the ones `classifyReceiveStatus` (the browser's side)
// reads.
//
// In this order, and no byte is kept before the last check passes:
//   1. PUT only; the path names a deal and a file; a length is given (411) and is within what this node takes (413).
//   2. A free place among the files being received (503, with a time to try again) and the deal is read from the chain
//      (kept a few seconds and counted per minute, 429: `storage-node-receive-deals.mjs`): it exists (404), it names this
//      file and this length (400), it is live (404) and has a seat free or held by this node (409; a node winding down
//      with --no-new-seats only for a seat it holds, and a free seat only when a proof pays more than --pay-floor).
//   3. The data directory has room for it (507) and the minute's budget of bytes has room for it (429).
//   4. The body is streamed to a temporary file, hashed as it goes (the file's sha256 and its tree root, both a piece at
//      a time, so no step stalls the node and the file is never held whole), within the time one file may take and at
//      a speed that keeps its place worth holding (408), and no more bytes than it said (400). What did not arrive is
//      given back to the minute's budget.
//   5. The hash is the one in the path and the tree root with the length is the deal's (what `fileFitsDeal` checks);
//      only then is it named like a fetched file (200). Anything else deletes it (400).
// Temporary files live in <data dir>/incoming/, which pruning never touches and which is emptied at start, so a crash
// leaves nothing behind. The files kept are the fetcher's: <data dir>/<sha256>.
import { createHash, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

import { StreamedRoot } from "../packages/creaton-core/src/storage/chunk-stream.ts";
import { proofPay } from "../packages/creaton-core/src/storage/deal.ts";
import { dealLive } from "../packages/creaton-core/src/storage/keep-plan.ts";
import { parseReceivePath } from "../packages/creaton-core/src/storage/receive-choice.ts";
import { failureText } from "./storage-node-chain.mjs";
import { hashOf, keptBytes, onDisk, pathOf } from "./storage-node-files.mjs";
import { createDealView } from "./storage-node-receive-deals.mjs";

const ZERO = `0x${"0".repeat(40)}`;
const MINUTE_MS = 60_000;
/** A push that has sent nothing for this long is cut off (milliseconds). */
export const IDLE_MS = 20_000;
/** A push is let to start slowly for this long (milliseconds), then must keep up with `MIN_BYTES_PER_SECOND`. */
export const GRACE_MS = 15_000;
export const MIN_BYTES_PER_SECOND = 16 * 1024;
/** How often a push in progress is looked at (milliseconds). */
const WATCH_MS = 1_000;
/** The folder inside the data directory where a file waits while it arrives. */
export const INCOMING = "incoming";
/** What lets a page on another address read the answers: any address, because no answer holds anything private. */
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "retry-after",
};

/** Remove whatever an earlier run left in <data dir>/incoming, and make sure the folder is there. */
export async function readyIncoming(dataDir) {
  const dir = join(dataDir, INCOMING);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  for (const name of await readdir(dir))
    await rm(join(dir, name), { force: true, recursive: true });
  return dir;
}

/**
 * The receiver's handler and its state. `ctx`: `{config: {dataDir, network, address, noNewSeats, payFloor, receive:
 * {concurrency, bytesPerMinute, diskBytes, timeoutMs, maxBytes, idleMs?, graceMs?, minBytesPerSecond?, watchMs?, dealTtlMs?,
 * readsPerMinute?}}, read, now, report}`; `report({do, deal?, reason})` says what happened, in words, and only ever with values this code
 * parsed (never text from the request). Gives `{handle(req, res), state}`.
 */
export function createReceiver(ctx) {
  const { config } = ctx;
  const limits = config.receive;
  const incoming = join(config.dataDir, INCOMING);
  const idleMs = limits.idleMs ?? IDLE_MS;
  const graceMs = limits.graceMs ?? GRACE_MS;
  const minRate = limits.minBytesPerSecond ?? MIN_BYTES_PER_SECOND;
  const watchMs = limits.watchMs ?? WATCH_MS;
  const view = createDealView({
    read: ctx.read,
    network: config.network,
    now: ctx.now,
    ttlMs: limits.dealTtlMs,
    perMinute: limits.readsPerMinute,
  });
  const state = {
    /** Pushes being handled now (each holds one place). */
    active: 0,
    /** Bytes the pushes being handled now may still put in the data directory (what each said it would send). */
    reserved: 0,
    /** Files being received now, by hash: one at a time for a file. */
    hashes: new Set(),
    /** What was received in the last minute: `{at, bytes}` per push. */
    window: [],
  };

  function budget() {
    const cutoff = ctx.now() - MINUTE_MS;
    state.window = state.window.filter((entry) => entry.at > cutoff);
    return state.window.reduce((sum, entry) => sum + entry.bytes, 0);
  }

  /** Seconds until the oldest entry leaves the minute, at least 1 and at most 60. */
  function secondsToRoom() {
    const oldest = state.window[0]?.at ?? ctx.now();
    return Math.min(
      60,
      Math.max(1, Math.ceil((oldest + MINUTE_MS - ctx.now()) / 1000)),
    );
  }

  async function handle(req, res) {
    // A page on another address asks first whether it may send (the browser's own check). The answer names no login: the
    // receiver takes none, and every check on a push is against the chain and the hash.
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...CORS,
        "access-control-allow-methods": "PUT",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "600",
      });
      return res.end();
    }
    let replied = false;
    let pending = null;
    const send = (status, text, headers = {}) => {
      if (replied || res.destroyed) return;
      replied = true;
      const body = JSON.stringify({ ok: status < 300, message: text });
      res.writeHead(status, {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
        ...CORS,
        // a refused body is not read: the connection ends with the answer
        connection: status < 300 ? "keep-alive" : "close",
        ...headers,
      });
      res.end(body);
    };
    // the first answer decided is the one sent, and only after the temporary file is gone: a sender told "refused" never
    // finds the refused file still there
    const reply = (status, text, headers) => {
      pending ??= [status, text, headers];
    };
    let held = false;
    let hashKey = null;
    let part = null;
    let handle = null;
    let entry = null;
    let reserved = 0;
    let received = 0;
    let timer = null;
    let watch = null;
    let timedOut = false;
    let dealText;
    const say = (reason) =>
      ctx.report({ do: "receive", deal: dealText, reason });
    // the sender is told, and only after the temporary file is gone; its connection ends with the answer, which ends the
    // read of its body
    const cutOff = (text, why) => {
      if (timedOut) return;
      timedOut = true;
      if (part) rmSync(part, { force: true });
      say(`not kept: ${why}`);
      send(408, text);
      res.once("finish", () => req.destroy());
      setTimeout(() => req.destroy(), 2000).unref();
    };
    try {
      if (req.method !== "PUT")
        return reply(405, "Files are sent with PUT.", { allow: "PUT" });
      const path = parseReceivePath(req.url ?? "");
      if (!path) return reply(404, "There is nothing at this address.");
      dealText = path.dealId;
      const lengthText = req.headers["content-length"];
      if (typeof lengthText !== "string" || !/^[0-9]{1,15}$/.test(lengthText))
        return reply(411, "Say how long the file is.");
      const declared = Number(lengthText);
      if (declared > limits.maxBytes)
        return reply(
          413,
          `This server takes files of at most ${limits.maxBytes} bytes.`,
        );
      if (state.active >= limits.concurrency)
        return reply(
          503,
          "This server is busy receiving other files. Try again shortly.",
          {
            "retry-after": "5",
          },
        );
      state.active += 1;
      held = true;
      // one limit for everything that follows, the chain reads included
      timer = setTimeout(
        () =>
          cutOff(
            "The file took too long to arrive.",
            "the file took too long to arrive",
          ),
        limits.timeoutMs,
      );
      timer.unref?.();

      // the deal, from the chain: what was read a moment ago may refuse, but a file is only taken on a fresh read
      let refusal;
      let deal;
      try {
        let looked = await view.lookup(path.dealId);
        refusal = await refusalFor(looked, path, declared);
        if (refusal === null && looked.cached) {
          looked = await view.lookup(path.dealId, { fresh: true });
          refusal = await refusalFor(looked, path, declared);
        }
        if (looked.kind === "limited")
          return reply(
            429,
            "This server is answering a lot of questions just now. Try again shortly.",
            { "retry-after": String(looked.retryAfter) },
          );
        deal = looked.planDeal?.deal;
      } catch (error) {
        say(`could not read the chain: ${failureText(error)}`);
        return reply(
          503,
          "This server could not read the chain just now. Try again shortly.",
          {
            "retry-after": "10",
          },
        );
      }
      if (refusal !== null) return reply(...refusal);
      const hash = hashOf(deal);

      if (timedOut) return;
      // a file already kept is read to its end and thrown away (the sender is answered, not cut off), within the same limits
      const have = await onDisk(config.dataDir, hash);
      const keep = have !== null && have.size === deal.size;
      // room on disk: what is there, what other pushes are bringing, and this one; settled with no wait in between
      if (!keep) {
        const used = await keptBytes(config.dataDir);
        if (used + state.reserved + declared > limits.diskBytes) {
          say("not kept: the data directory is full");
          return reply(507, "This server has no room for more files.");
        }
        state.reserved += declared;
        reserved = declared;
      }
      if (budget() + declared > limits.bytesPerMinute)
        return reply(
          429,
          "This server has received enough for this minute. Try again shortly.",
          {
            "retry-after": String(secondsToRoom()),
          },
        );
      if (!keep && state.hashes.has(hash))
        return reply(
          503,
          "This file is already being sent here. Try again shortly.",
          {
            "retry-after": "5",
          },
        );
      hashKey = hash;
      state.hashes.add(hash);
      entry = { at: ctx.now(), bytes: declared };
      state.window.push(entry);

      // the body: counted, and hashed as it arrives (the file's hash and its tree, a piece at a time)
      const sha = createHash("sha256");
      const tree = new StreamedRoot();
      if (!keep) {
        part = join(incoming, `${randomUUID()}.part`);
        handle = await open(part, "wx", 0o600);
      }
      // a push that stalls, or crawls, does not hold its place until the whole time is up
      const began = Date.now();
      let lastAt = began;
      watch = setInterval(() => {
        const at = Date.now();
        if (at - lastAt > idleMs)
          cutOff("The file stopped arriving.", "the sender stopped sending");
        else if (
          at - began > graceMs &&
          received < (minRate * (at - began)) / 1000
        )
          cutOff(
            "The file is arriving too slowly.",
            "the file was arriving too slowly",
          );
      }, watchMs);
      watch.unref?.();
      try {
        for await (const chunk of req) {
          received += chunk.length;
          lastAt = Date.now();
          if (keep) continue;
          sha.update(chunk);
          tree.add(chunk);
          await handle.write(chunk);
        }
      } catch (error) {
        if (!timedOut) {
          reply(400, "The file stopped arriving before it was whole.");
          say(`not kept: the sender stopped (${failureText(error)})`);
        }
        return;
      }
      if (timedOut) return;
      clearTimeout(timer);
      clearInterval(watch);
      if (keep) {
        say("already holds this file");
        return reply(200, "This server already has the file.");
      }
      await handle.close();
      handle = null;
      if (sha.digest("hex") !== hash) {
        say("not kept: the bytes are not the file named in the address");
        return reply(400, "The bytes are not the file the address names.");
      }
      // the deal's root binds the tree and the length, so a file of another length or tree is not the deal's
      if (received !== deal.size || tree.finish() !== deal.root.toLowerCase()) {
        say("not kept: the file does not fit the deal");
        return reply(400, "The file does not fit the deal.");
      }
      await rename(part, pathOf(config.dataDir, hash));
      part = null;
      say(`received ${deal.size} bytes; the file fits the deal`);
      return reply(200, "The file is kept.");
    } catch (error) {
      say(`failed: ${failureText(error)}`);
      reply(500, "This server could not keep the file. Try again later.");
    } finally {
      clearTimeout(timer);
      clearInterval(watch);
      if (handle) await handle.close().catch(() => {});
      if (part) await rm(part, { force: true }).catch(() => {});
      // only what arrived counts against the minute
      if (entry) entry.bytes = received;
      state.reserved -= reserved;
      if (hashKey) state.hashes.delete(hashKey);
      if (held) state.active -= 1;
      if (pending) send(...pending);
    }
  }

  /**
   * Why this node takes no file for the deal that `looked` read, as `[status, text]`, or null when it takes it: the deal
   * exists, names this file and length, is live, and has a seat this node holds or may take (free, not winding down, and
   * paying more than the pay floor, as the node's own rounds decide).
   */
  async function refusalFor(looked, path, declared) {
    if (looked.kind === "missing") return [404, "There is no such deal."];
    if (looked.kind === "unreadable") return [404, "That deal cannot be read."];
    if (looked.kind !== "found") return null;
    const { planDeal, period } = looked;
    const { deal } = planDeal;
    if (hashOf(deal) !== path.file)
      return [400, "That file is not the one the deal names."];
    if (declared !== deal.size)
      return [400, `The deal names a file of ${deal.size} bytes.`];
    if (!dealLive(deal, planDeal.stopped, period))
      return [404, "That deal is over."];
    const mine = planDeal.seats.some(
      (seat) => seat.operator.toLowerCase() === config.address,
    );
    if (mine) return null;
    const free = planDeal.seats.some(
      (seat) => seat.operator.toLowerCase() === ZERO,
    );
    if (!free || config.noNewSeats)
      return [409, "This server has no seat to take this file for."];
    const { feeBps } = await view.terms();
    if (proofPay(deal.price, feeBps) <= config.payFloor)
      return [409, "This server takes no seat on a deal that pays so little."];
    return null;
  }

  return { handle, state };
}

/**
 * Listen as the settings say. `server.close()` stops it. Bounded: connections, the time headers may take and the time a
 * whole request may take. Gives `{server, port}` once it listens.
 */
export async function startReceiver(ctx) {
  const limits = ctx.config.receive;
  await readyIncoming(ctx.config.dataDir);
  const receiver = createReceiver(ctx);
  const server = createServer((req, res) => {
    receiver.handle(req, res).catch(() => res.destroy());
  });
  server.maxConnections = Math.max(32, limits.concurrency * 8);
  server.headersTimeout = 10_000;
  server.requestTimeout = limits.timeoutMs + 10_000;
  server.keepAliveTimeout = 5_000;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(limits.port, limits.host, resolve);
  });
  return { server, port: server.address().port, state: receiver.state };
}
