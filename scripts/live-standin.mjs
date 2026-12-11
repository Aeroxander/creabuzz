#!/usr/bin/env node
// A stand-in server for the first slice of live video (docs/next-version/LIVE-VIDEO.md, step 1). NOT the real server:
// it holds pieces by hash in memory, carries signed heads to viewers over server-sent events, and can lie on request.
// It checks nothing but sizes and the hash a piece is stored under; viewers do their own checking, which is the point.
//
//   PUT  /live/<name>/piece/<hash>   store a piece (its SHA-256 must be <hash>)
//   GET  /live/<name>/piece/<hash>   read it
//   POST /live/<name>/head           a signed head, passed on to every viewer
//   GET  /live/<name>/heads          server-sent events: the newest head at once, then each new one
//   GET  /                           a small page with the buttons that make it lie
//   GET|POST /control?flip=N&skip=N[&only=host]   make the next N piece reads change one byte / drop the next N heads
//
// Everything is bounded: piece size, pieces held, bytes held, lives, viewers, head size. A body over its limit is answered
// 413 (never cut off without an answer), and a limit that is not a whole number of one or more stops the server at start
// instead of silently removing the bound. It accepts any origin (so a page served elsewhere can use it): for tests on one
// machine only. Run:  node scripts/live-standin.mjs [--port 8787] [--max-piece-bytes N] [--max-pieces N] [--max-bytes N]
// [--max-lives N] [--max-viewers N]
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const DEFAULTS = {
  port: 8787,
  pieceBytes: 4 * 1024 * 1024,
  pieces: 600,
  bytes: 256 * 1024 * 1024,
  lives: 4,
  viewers: 64,
  headBytes: 16 * 1024,
};
const FLAGS = {
  port: "port",
  pieceBytes: "max-piece-bytes",
  pieces: "max-pieces",
  bytes: "max-bytes",
  lives: "max-lives",
  viewers: "max-viewers",
};

/** The limits from the command line: each a whole number of 1 or more, or an error naming the flag. Never a NaN. */
export function readLimits(argv) {
  const limits = { ...DEFAULTS };
  for (const [key, flag] of Object.entries(FLAGS)) {
    const at = argv.indexOf(`--${flag}`);
    if (at < 0) continue;
    const text = argv[at + 1];
    const value = /^[0-9]{1,15}$/.test(text ?? "") ? Number(text) : 0;
    if (value < 1 || (key === "port" && value > 65535)) {
      throw new Error(
        `--${flag} needs a whole number from 1${key === "port" ? " to 65535" : ""}, got ${text === undefined ? "nothing" : JSON.stringify(text)}`,
      );
    }
    limits[key] = value;
  }
  return limits;
}

const NAME = /^[a-z0-9-]{8,64}$/;
const HASH = /^[0-9a-f]{64}$/;
/** The most opening-part names kept for a live (a head names one per track, two at most). */
const MAX_INITS = 16;

/** A stand-in server with these limits (see `readLimits`), not yet listening. */
export function createStandIn(limits) {
  const store = new Map(); // "<name>/<hash>" -> bytes, oldest first
  let held = 0;
  const lives = new Map(); // name -> { head: text|null, inits: Set<hash>, viewers: Set<response> }
  const lies = { flip: 0, skip: 0, only: "", flipped: 0, skipped: 0 };

  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, PUT, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "cache-control": "no-store",
  };
  const reply = (res, status, body = "", type = "text/plain") => {
    res.writeHead(status, { ...cors, "content-type": type });
    res.end(body);
  };

  /**
   * The request's body, refused past `limit` bytes: by its declared length before any is read, or as it arrives. The answer
   * is 413 (see `tooBig`): the connection is not cut before it is sent, so the sender learns it was refused.
   */
  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const declared = Number(req.headers["content-length"]);
      if (declared > limit) {
        reject(Object.assign(new Error("too big"), { status: 413 }));
        return;
      }
      const chunks = [];
      let size = 0;
      let over = false;
      req.on("data", (chunk) => {
        if (over) return;
        size += chunk.length;
        if (size > limit) {
          over = true;
          chunks.length = 0;
          reject(Object.assign(new Error("too big"), { status: 413 }));
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });
  }

  /** The most of a refused body read and thrown away, so the answer is not lost to a connection reset. */
  const DRAIN_BYTES = 8 * 1024 * 1024;

  /** Answers 413 and closes the connection once the answer is sent; what the sender still sends is thrown away, to a bound. */
  function tooBig(req, res) {
    res.writeHead(413, {
      ...cors,
      "content-type": "text/plain",
      connection: "close",
    });
    res.end("too big");
    let seen = 0;
    req.on("data", (chunk) => {
      seen += chunk.length;
      if (seen > DRAIN_BYTES) req.destroy();
    });
    req.on("error", () => {});
    setTimeout(() => req.destroy(), 2000).unref();
  }

  function keep(key, bytes) {
    if (store.has(key)) return;
    store.set(key, bytes);
    held += bytes.length;
    while (store.size > limits.pieces || held > limits.bytes) {
      const oldest = store.keys().next().value;
      held -= store.get(oldest).length;
      store.delete(oldest);
    }
  }

  function live(name, make) {
    if (!lives.has(name) && make) {
      if (lives.size >= limits.lives) {
        // Full: the oldest live nobody is watching makes room, with its pieces.
        const idle = [...lives].find(([, one]) => one.viewers.size === 0);
        if (!idle) return null;
        lives.delete(idle[0]);
        for (const key of [...store.keys()]) {
          if (key.startsWith(`${idle[0]}/`)) {
            held -= store.get(key).length;
            store.delete(key);
          }
        }
      }
      lives.set(name, { head: null, inits: new Set(), viewers: new Set() });
    }
    return lives.get(name) ?? null;
  }

  /** Remembers which parts a head names as opening parts (best effort: the stand-in checks nothing else about a head). */
  function noteInits(one, text) {
    try {
      const content = JSON.parse(JSON.parse(text).content);
      for (const track of content.tracks) {
        const hash = track?.init?.hash;
        if (typeof hash !== "string" || !HASH.test(hash)) continue;
        if (one.inits.size >= MAX_INITS)
          one.inits.delete(one.inits.values().next().value);
        one.inits.add(hash);
      }
    } catch {
      // Not a head this can read: it is passed on all the same, and the viewers refuse it.
    }
  }

  const lyingTo = (req) =>
    !lies.only || (req.headers.host ?? "").startsWith(lies.only);

  function control(res, params) {
    for (const key of ["flip", "skip"]) {
      if (params.has(key))
        lies[key] = Math.max(0, Math.min(1000, Number(params.get(key)) || 0));
    }
    if (params.has("only")) lies.only = params.get("only").slice(0, 80);
    reply(
      res,
      200,
      JSON.stringify({ ...lies, held, pieces: store.size, lives: lives.size }),
      "application/json",
    );
  }

  const PAGE = `<!doctype html><meta charset="utf-8"><title>Live stand-in</title>
  <h1>Live stand-in (test only)</h1><p>Makes this test server lie, to see what a viewer does.</p>
  <button onclick="go('flip=1')">Change one byte of the next piece read</button>
  <button onclick="go('skip=1')">Drop the next head (a number is skipped)</button>
  <button onclick="go('flip=0&skip=0&only=')">Be honest again</button><pre id=s></pre>
  <script>async function go(q){const r=await fetch('/control?'+q,{method:'POST'});s.textContent=await r.text()}go('')</script>`;

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "OPTIONS") return reply(res, 204);
      if (url.pathname === "/") return reply(res, 200, PAGE, "text/html");
      if (url.pathname === "/control") return control(res, url.searchParams);
      const match = /^\/live\/([^/]+)\/(piece\/([^/]+)|head|heads)$/.exec(
        url.pathname,
      );
      if (!match || !NAME.test(match[1])) return reply(res, 404);
      const [, name, what, hash] = match;
      if (what.startsWith("piece/")) {
        if (!HASH.test(hash)) return reply(res, 400, "bad hash");
        if (req.method === "PUT") {
          const bytes = await readBody(req, limits.pieceBytes);
          if (createHash("sha256").update(bytes).digest("hex") !== hash)
            return reply(res, 400, "hash does not match");
          if (!live(name, true)) return reply(res, 429, "too many lives");
          keep(`${name}/${hash}`, bytes);
          return reply(res, 200, "stored");
        }
        if (req.method === "GET") {
          const bytes = store.get(`${name}/${hash}`);
          if (!bytes) return reply(res, 404);
          let out = bytes;
          // The lie is about pieces: a part a head names as an opening part is left alone, whatever its size.
          const opening = lives.get(name)?.inits.has(hash) ?? false;
          if (lies.flip > 0 && lyingTo(req) && !opening) {
            out = Buffer.from(bytes);
            out[Math.floor(out.length / 2)] ^= 0xff;
            lies.flip -= 1;
            lies.flipped += 1;
          }
          res.writeHead(200, {
            ...cors,
            "content-type": "application/octet-stream",
            "content-length": out.length,
          });
          return res.end(out);
        }
      }
      if (what === "head" && req.method === "POST") {
        const text = (await readBody(req, limits.headBytes)).toString("utf8");
        const one = live(name, true);
        if (!one) return reply(res, 429, "too many lives");
        if (lies.skip > 0) {
          // The head is accepted and never passed on: viewers see a number missing.
          lies.skip -= 1;
          lies.skipped += 1;
          return reply(res, 200, "dropped");
        }
        noteInits(one, text);
        one.head = text;
        for (const viewer of one.viewers)
          viewer.write(`event: head\ndata: ${text.replaceAll("\n", "")}\n\n`);
        return reply(res, 200, "sent");
      }
      if (what === "heads" && req.method === "GET") {
        const one = live(name, true);
        if (!one) return reply(res, 429, "too many lives");
        let total = 0;
        for (const l of lives.values()) total += l.viewers.size;
        if (total >= limits.viewers)
          return reply(res, 429, "this live is full");
        res.writeHead(200, {
          ...cors,
          "content-type": "text/event-stream",
          connection: "keep-alive",
        });
        res.write("retry: 1000\n\n");
        if (one.head)
          res.write(`event: head\ndata: ${one.head.replaceAll("\n", "")}\n\n`);
        one.viewers.add(res);
        req.on("close", () => one.viewers.delete(res));
        return;
      }
      reply(res, 405);
    } catch (error) {
      if (res.headersSent) res.end();
      else if (error.status === 413) tooBig(req, res);
      else
        reply(
          res,
          error.status ?? 500,
          error.status ? String(error.message) : "failed",
        );
    }
  });

  return server;
}

/** Starts the stand-in from the command line. */
function main() {
  let limits;
  try {
    limits = readLimits(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  createStandIn(limits).listen(limits.port, "127.0.0.1", () => {
    console.log(
      `live stand-in on http://127.0.0.1:${limits.port}  (limits ${JSON.stringify(limits)})`,
    );
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
