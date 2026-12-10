// A stand-in for the community's server, for scripts/storage-loop-push.mjs: only what an operator that receives files and
// a page that sends them ask of it, and as strict about it as the real one is.
//   POST /events  one signed record, carried with a signed request (the operator's own, as the other tools send): the
//                 request must be for this address, for POST, and for exactly this body; the record must be whole, signed,
//                 of the one kind announcements use, and by the key that signed the request. A newer record of the same
//                 key replaces the older (the kind is replaceable). Answers {accepted: true}.
//   POST /query   a list of filters (kinds, #t, limit); answers the records kept that match, a list.
//   GET /media/*  404 always: this server holds no files, so an operator that uses it can never fetch one. Counted.
// It keeps nothing on disk and holds no key of its own.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

import { nostrEventIsSigned } from "../packages/creaton-core/src/storage/node-media.ts";
import { RECEIVER_EVENT_KIND } from "../packages/creaton-core/src/storage/receive-announcement.ts";
import { signedRequest } from "./storage-node-announce.mjs";

const MAX_BODY = 16 * 1024;
/** How far a signed request's time may be from now, in seconds. */
const REQUEST_WINDOW = 60;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("body too long"));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** Why the signed request is not good, or null. */
function requestProblem(req, body, address) {
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Nostr ")) return "no signed request";
  let proof;
  try {
    proof = JSON.parse(Buffer.from(header.slice(6), "base64").toString("utf8"));
  } catch {
    return "the signed request cannot be read";
  }
  if (!nostrEventIsSigned(proof) || proof.kind !== 27235)
    return "the signed request is not signed";
  const tag = (name) => proof.tags.find((t) => t[0] === name)?.[1];
  if (tag("u") !== address) return "the signed request is for another address";
  if (tag("method") !== "POST")
    return "the signed request is for another method";
  if (tag("payload") !== createHash("sha256").update(body).digest("hex"))
    return "the signed request is for other content";
  if (Math.abs(Date.now() / 1000 - proof.created_at) > REQUEST_WINDOW)
    return "the signed request is out of date";
  return proof.pubkey;
}

/**
 * Serve on 127.0.0.1 at a free port. Gives `{url, kept(), plant(record), posts(), asked(), mediaAsked(), close()}`: the records kept, how
 * many were accepted, how many queries were answered, how many files were asked for (none is ever given), and a stop.
 */
export async function serveCommunity() {
  const kept = new Map();
  const counts = { posts: 0, asked: 0, mediaAsked: 0 };
  const server = createServer(async (req, res) => {
    const reply = (status, json) => {
      const text = JSON.stringify(json);
      res.writeHead(status, {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(text),
      });
      res.end(text);
    };
    try {
      if (req.method === "GET" && (req.url ?? "").startsWith("/media/")) {
        counts.mediaAsked += 1;
        return reply(404, { error: "no such file" });
      }
      if (req.method !== "POST") return reply(404, { error: "not found" });
      const body = await readBody(req);
      if (req.url === "/events") {
        const signer = requestProblem(
          req,
          body,
          `http://${req.headers.host}/events`,
        );
        if (!/^[0-9a-f]{64}$/.test(signer))
          return reply(401, { accepted: false, message: signer });
        const event = JSON.parse(body.toString("utf8"));
        if (!nostrEventIsSigned(event) || event.kind !== RECEIVER_EVENT_KIND)
          return reply(400, { accepted: false, message: "not a whole record" });
        if (event.pubkey !== signer)
          return reply(403, {
            accepted: false,
            message: "the record is by another key than the request",
          });
        const before = kept.get(event.pubkey);
        if (!before || before.created_at <= event.created_at)
          kept.set(event.pubkey, event);
        counts.posts += 1;
        return reply(200, { accepted: true, event_id: event.id, message: "" });
      }
      if (req.url === "/query") {
        const filters = JSON.parse(body.toString("utf8"));
        if (!Array.isArray(filters)) return reply(400, { error: "filters" });
        counts.asked += 1;
        const found = [];
        for (const filter of filters) {
          const topics = filter["#t"];
          for (const event of kept.values()) {
            if (filter.kinds && !filter.kinds.includes(event.kind)) continue;
            if (
              topics &&
              !event.tags.some((t) => t[0] === "t" && topics.includes(t[1]))
            )
              continue;
            if (found.length < (filter.limit ?? 100)) found.push(event);
          }
        }
        return reply(200, found);
      }
      return reply(404, { error: "not found" });
    } catch {
      if (!res.headersSent) reply(400, { error: "bad request" });
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    kept: () => [...kept.values()],
    /** Put a record in as it is, without a request: what anyone able to write to the server could have done. */
    plant: async (event) => {
      if (!nostrEventIsSigned(event)) throw new Error("not a whole record");
      kept.set(event.pubkey, event);
    },
    /** What the page asks: the records that match `filters`, as the server answers. */
    query: async (filters) => {
      const res = await fetch(`${url}/query`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(filters),
      });
      return await res.json();
    },
    /** Whether this is a stand-in (it counts what it is sent and asked); a real server is not. */
    standIn: true,
    posts: () => counts.posts,
    asked: () => counts.asked,
    mediaAsked: () => counts.mediaAsked,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * A real community server at `url` (the relay, run by hand), used in place of the stand-in with the same calls: `query`
 * signs its request as a page does (a key made for it), and `plant(record, secret)` posts the record as its owner would,
 * with a request signed by `secret`. `close()` does nothing.
 */
export function useCommunity(url) {
  const pageKey = Uint8Array.from(randomBytes(32));
  return {
    url,
    standIn: false,
    kept: () => [],
    posts: () => null,
    mediaAsked: () => null,
    close: async () => {},
    plant: async (event, secret) => {
      const body = JSON.stringify(event);
      const res = await fetch(`${url}/events`, {
        method: "POST",
        headers: {
          authorization: signedRequest(
            secret,
            `${url}/events`,
            body,
            Math.floor(Date.now() / 1000),
          ),
          "content-type": "application/json",
        },
        body,
      });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok || answer.accepted !== true)
        throw new Error(
          `the community server did not take the record: ${res.status}`,
        );
    },
    query: async (filters) => {
      const body = JSON.stringify(filters);
      const target = `${url}/query`;
      const res = await fetch(target, {
        method: "POST",
        headers: {
          authorization: signedRequest(
            pageKey,
            target,
            body,
            Math.floor(Date.now() / 1000),
          ),
          "content-type": "application/json",
        },
        body,
      });
      if (!res.ok)
        throw new Error(`the community server answered ${res.status}`);
      return await res.json();
    },
  };
}
