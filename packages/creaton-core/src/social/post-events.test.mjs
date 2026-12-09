// A repost names the original by its id and carries no copy of it, so deleting the original leaves no readable copy behind.
// Run with: node --experimental-strip-types --test src/social/post-events.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { buildPost } from "./feed/feed-events.ts";
import {
  buildRepost,
  buildSocialPost,
  buildSocialReply,
} from "./post-events.ts";

test("a repost carries the original's id and author and none of its words", () => {
  const note = {
    id: "b".repeat(64),
    pubkey: "c".repeat(64),
    kind: 1,
    content: "words that must go when the post is deleted",
    created_at: 1,
    tags: [],
    sig: "d".repeat(128),
  };
  const repost = buildRepost(note);
  assert.equal(repost.kind, 6);
  assert.deepEqual(repost.tags, [
    ["e", note.id],
    ["p", note.pubkey],
  ]);
  assert.equal(repost.content, "");
  assert.ok(!JSON.stringify(repost).includes("words that must go"));
});

test("a post or a reply with no words is refused, unless it carries a picture or a video", () => {
  const root = {
    id: "e".repeat(64),
    pubkey: "f".repeat(64),
    kind: 1,
    content: "the root",
    created_at: 1,
    tags: [],
  };
  assert.throws(() => buildSocialPost("   "), /Write something first/);
  assert.throws(() => buildPost({ text: "" }), /Write something first/);
  assert.throws(
    () => buildSocialReply({ text: " ", root, parent: root }),
    /Write something first/,
  );
  const post = buildSocialPost("  ", { hasMedia: true });
  assert.equal(post.content, "");
  assert.equal(post.kind, 1);
  assert.equal(buildPost({ text: "", hasMedia: true }).content, "");
  const reply = buildSocialReply({
    text: "",
    root,
    parent: root,
    hasMedia: true,
  });
  assert.equal(reply.content, "");
  assert.deepEqual(reply.tags[0], ["e", root.id, "", "root"]);
  // Words are still trimmed and still capped.
  assert.equal(buildSocialPost("  hi  ", { hasMedia: true }).content, "hi");
  assert.throws(
    () => buildSocialPost("x".repeat(2001), { hasMedia: true }),
    /Keep it under 2000/,
  );
});
