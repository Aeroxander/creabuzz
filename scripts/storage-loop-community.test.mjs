// The stand-in for the community's server that scripts/storage-loop-push.mjs runs against: it must refuse what the real
// one refuses, or "accepted" in that run means nothing. Run with:
// node --experimental-strip-types --no-warnings --test scripts/storage-loop-community.test.mjs
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";

import { signNostrEvent } from "../packages/creaton-core/src/storage/node-media.ts";
import { receiverEventTemplate } from "../packages/creaton-core/src/storage/receive-announcement.ts";
import { serveCommunity } from "./storage-loop-community.mjs";

const key = () => Uint8Array.from(randomBytes(32));

/** A signed request for `body` posted to `url`, with any part changed by `over`. */
function request(secret, url, body, over = {}) {
  const proof = signNostrEvent(
    {
      kind: over.kind ?? 27235,
      content: "",
      created_at: over.at ?? Math.floor(Date.now() / 1000),
      tags: [
        ["u", over.u ?? url],
        ["method", over.method ?? "POST"],
        [
          "payload",
          over.payload ?? createHash("sha256").update(body).digest("hex"),
        ],
      ],
    },
    secret,
  );
  return `Nostr ${Buffer.from(JSON.stringify(proof)).toString("base64")}`;
}

async function post(community, path, body, authorization) {
  const res = await fetch(`${community.url}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorization ? { authorization } : {}),
    },
    body,
  });
  return { status: res.status, json: await res.json() };
}

const record = (secret, over = {}) =>
  signNostrEvent(
    {
      ...receiverEventTemplate("text", over.at ?? 1_800_000_000),
      kind: over.kind ?? 10063,
      tags: over.tags ?? receiverEventTemplate("text", 1).tags,
    },
    secret,
  );

test("a whole record with a request for exactly it is kept, found by its topic, and replaced by a newer one of the same key", async () => {
  const community = await serveCommunity();
  try {
    const secret = key();
    const send = async (event, who = secret, over = {}) => {
      const body = JSON.stringify(event);
      return post(
        community,
        "/events",
        body,
        request(who, `${community.url}/events`, body, over),
      );
    };
    const first = await send(record(secret, { at: 1_800_000_000 }));
    assert.deepEqual([first.status, first.json.accepted], [200, true]);
    const newer = record(secret, {
      at: 1_800_000_100,
      tags: [
        ["t", "creaton-storage"],
        ["creaton-receive", "newer"],
      ],
    });
    assert.equal((await send(newer)).status, 200);
    // an older record of the same key does not take the place of the newer one
    await send(record(secret, { at: 1_700_000_000 }));
    const asked = await post(
      community,
      "/query",
      JSON.stringify([
        { kinds: [10063], "#t": ["creaton-storage"], limit: 10 },
      ]),
    );
    assert.equal(asked.status, 200);
    assert.deepEqual(
      asked.json.map((e) => e.id),
      [newer.id],
    );
    const other = await post(
      community,
      "/query",
      JSON.stringify([{ kinds: [10063], "#t": ["other"], limit: 10 }]),
    );
    assert.deepEqual(other.json, []);
    const wrongKind = await post(
      community,
      "/query",
      JSON.stringify([{ kinds: [1], limit: 10 }]),
    );
    assert.deepEqual(wrongKind.json, []);
  } finally {
    await community.close();
  }
});

test("what is not whole, not signed for this request, or not of the kind is refused and kept nowhere", async () => {
  const community = await serveCommunity();
  try {
    const secret = key();
    const url = `${community.url}/events`;
    const good = record(secret);
    const body = JSON.stringify(good);
    const refused = [];
    const tryPost = async (what, text, auth) => {
      const answer = await post(community, "/events", text, auth);
      refused.push([what, answer.status, answer.json.accepted]);
    };
    await tryPost("no request", body);
    await tryPost(
      "a whole request under another scheme",
      body,
      request(secret, url, body).replace("Nostr ", "Bearer "),
    );
    await tryPost(
      "a request for another address",
      body,
      request(secret, url, body, { u: "http://127.0.0.1:1/events" }),
    );
    await tryPost(
      "a request for another method",
      body,
      request(secret, url, body, { method: "GET" }),
    );
    await tryPost(
      "a request for other content",
      body,
      request(secret, url, body, { payload: "00".repeat(32) }),
    );
    await tryPost(
      "a request made long ago",
      body,
      request(secret, url, body, { at: 1_600_000_000 }),
    );
    await tryPost(
      "a request of another kind",
      body,
      request(secret, url, body, { kind: 1 }),
    );
    await tryPost(
      "a request by another key than the record's",
      body,
      request(key(), url, body),
    );
    const wrongKind = JSON.stringify(record(secret, { kind: 1 }));
    await tryPost(
      "a record of another kind",
      wrongKind,
      request(secret, url, wrongKind),
    );
    const broken = JSON.stringify({ ...good, content: "changed" });
    await tryPost(
      "a record that was changed",
      broken,
      request(secret, url, broken),
    );
    assert.deepEqual(
      refused.filter(([, status, accepted]) => status === 200 || accepted),
      [],
      "nothing above may be accepted",
    );
    assert.equal(community.kept().length, 0);
    assert.equal(community.posts(), 0);
  } finally {
    await community.close();
  }
});

test("it holds no file: a read of one is refused and counted", async () => {
  const community = await serveCommunity();
  try {
    const res = await fetch(`${community.url}/media/${"ab".repeat(32)}`);
    assert.equal(res.status, 404);
    assert.equal(community.mediaAsked(), 1);
  } finally {
    await community.close();
  }
});
