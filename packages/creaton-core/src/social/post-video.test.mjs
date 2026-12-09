// A video in a post: the tag a post carries for it, and how strictly a reader takes it back.
// Run with: node --experimental-strip-types --test src/social/post-video.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { VIDEO_LIST_TYPE } from "../storage/video-list.ts";
import { picturesOf } from "./pictures.ts";
import {
  PLAIN_VIDEO_TYPE,
  plainVideoTag,
  storedVideoTag,
  videoOf,
  withVideo,
} from "./post-video.ts";

const HOST = "https://host.test/media/";
const keep = (url) => url.startsWith(HOST);
const LIST = "a".repeat(64);
const ORIGINAL = "b".repeat(64);
const POSTER = `${HOST}${"c".repeat(64)}.jpg`;

const stored = {
  list: { hash: LIST, bytes: 1834 },
  listUrl: `${HOST}${LIST}`,
  posterUrl: POSTER,
  width: 1920,
  height: 1080,
  durationMs: 61_234,
};
const plain = {
  url: `${HOST}${ORIGINAL}.mp4`,
  hash: ORIGINAL,
  bytes: 4_200_000,
  posterUrl: null,
  width: 1280,
  height: 720,
};
const post = (...tags) => ({ tags });

test("the list type is the one name a stored video's list goes by", () => {
  assert.equal(VIDEO_LIST_TYPE, "application/vnd.creaton.video-list+json");
});

test("a stored video's tag names its list, size, length and poster, and reads back the same", () => {
  const tag = storedVideoTag(stored);
  assert.deepEqual(tag, [
    "imeta",
    `url ${HOST}${LIST}`,
    `m ${VIDEO_LIST_TYPE}`,
    `x ${LIST}`,
    "size 1834",
    "dim 1920x1080",
    "duration 61.234",
    `image ${POSTER}`,
  ]);
  assert.deepEqual(videoOf(post(tag), keep), { kind: "stored", ref: stored });
  const bare = { ...stored, posterUrl: null };
  assert.equal(storedVideoTag(bare).length, 7);
  assert.deepEqual(videoOf(post(storedVideoTag(bare)), keep), {
    kind: "stored",
    ref: bare,
  });
});

test("a plain video's tag names the file as it is, and reads back the same", () => {
  const tag = plainVideoTag(plain);
  assert.deepEqual(tag, [
    "imeta",
    `url ${HOST}${ORIGINAL}.mp4`,
    `m ${PLAIN_VIDEO_TYPE}`,
    `x ${ORIGINAL}`,
    "size 4200000",
    "dim 1280x720",
  ]);
  assert.deepEqual(videoOf(post(tag), keep), { kind: "plain", ref: plain });
  const unsized = {
    url: plain.url,
    hash: ORIGINAL,
    bytes: 9,
    posterUrl: POSTER,
  };
  assert.deepEqual(videoOf(post(plainVideoTag(unsized)), keep), {
    kind: "plain",
    ref: unsized,
  });
});

/** The stored tag with one field replaced (or removed, for `null`). */
function changed(name, value) {
  const tag = storedVideoTag(stored).filter((f) => !f.startsWith(`${name} `));
  if (value !== null) tag.push(`${name} ${value}`);
  return tag;
}

test("a tag whose address does not end in the hash it names is never read", () => {
  const other = "d".repeat(64);
  assert.equal(videoOf(post(changed("url", `${HOST}${other}`)), keep), null);
  assert.equal(videoOf(post(changed("url", `${HOST}${LIST}x`)), keep), null);
  assert.equal(
    videoOf(post(changed("url", `${HOST}${LIST}/more`)), keep),
    null,
  );
  assert.equal(videoOf(post(changed("url", "not an address")), keep), null);
  // A query or an extension after the hash is fine: the file is still named by it.
  assert.ok(videoOf(post(changed("url", `${HOST}${LIST}.json?v=1`)), keep));
});

test("an address the reader does not keep is never read", () => {
  const elsewhere = `https://elsewhere.test/media/${LIST}`;
  assert.equal(videoOf(post(changed("url", elsewhere)), keep), null);
  assert.ok(videoOf(post(changed("url", elsewhere)), () => true));
});

test("a hash that is not 64 lowercase hex, and a size that is not a whole number of bytes, are refused", () => {
  const upper = LIST.toUpperCase();
  assert.equal(
    videoOf(
      post(
        [...changed("x", upper)].map((f) =>
          f.startsWith("url ") ? `url ${HOST}${upper}` : f,
        ),
      ),
      keep,
    ),
    null,
  );
  assert.equal(videoOf(post(changed("x", "a".repeat(63))), keep), null);
  assert.equal(videoOf(post(changed("x", null)), keep), null);
  for (const size of ["0", "1.5", "-3", "", "1e3", "12abc"]) {
    assert.equal(videoOf(post(changed("size", size)), keep), null, size);
  }
  assert.equal(videoOf(post(changed("size", null)), keep), null);
});

test("a stored video needs its size and length; a plain one does not, but a broken one is refused", () => {
  assert.equal(videoOf(post(changed("dim", null)), keep), null);
  assert.equal(videoOf(post(changed("duration", null)), keep), null);
  assert.equal(videoOf(post(changed("duration", "0")), keep), null);
  assert.equal(videoOf(post(changed("duration", "ten")), keep), null);
  assert.equal(videoOf(post(changed("dim", "1920x")), keep), null);
  const noDim = plainVideoTag({
    ...plain,
    width: undefined,
    height: undefined,
  });
  assert.equal(videoOf(post(noDim), keep).ref.width, undefined);
  assert.equal(videoOf(post([...noDim, "dim 0x720"]), keep), null);
});

test("a poster at an address the reader does not keep is dropped, and the video still plays", () => {
  const tag = changed("image", "https://tracker.test/pixel.jpg");
  assert.deepEqual(videoOf(post(tag), keep), {
    kind: "stored",
    ref: { ...stored, posterUrl: null },
  });
});

test("pictures and other files are not videos; the first video that reads cleanly is the post's one video", () => {
  const picture = [
    "imeta",
    `url ${POSTER}`,
    "m image/jpeg",
    `x ${"c".repeat(64)}`,
  ];
  assert.equal(videoOf(post(picture, ["t", "lamps"]), keep), null);
  const broken = changed("url", `${HOST}${"e".repeat(64)}`);
  assert.equal(
    videoOf(
      post(picture, broken, plainVideoTag(plain), storedVideoTag(stored)),
      keep,
    ).kind,
    "plain",
  );
});

test("a video post keeps the person's words as they are, adds one tag, and takes no second video", () => {
  const template = {
    kind: 1,
    tags: [["t", "lamps"]],
    content: "My lamp #lamps",
  };
  const made = withVideo(template, { kind: "stored", ref: stored });
  assert.equal(made.content, "My lamp #lamps");
  assert.deepEqual(made.tags, [["t", "lamps"], storedVideoTag(stored)]);
  assert.throws(
    () => withVideo(made, { kind: "plain", ref: plain }),
    /one video/,
  );
  // A video's list is never drawn as a picture.
  assert.deepEqual(picturesOf(made, keep), []);
});

test("a tag that would point at a different file than its hash is never written", () => {
  assert.throws(
    () => storedVideoTag({ ...stored, listUrl: `${HOST}${"d".repeat(64)}` }),
    /does not name/,
  );
  assert.throws(
    () => storedVideoTag({ ...stored, list: { hash: "x", bytes: 3 } }),
    /64 lowercase hex/,
  );
  assert.throws(
    () => plainVideoTag({ ...plain, bytes: 0 }),
    /at least one byte/,
  );
  assert.throws(
    () => storedVideoTag({ ...stored, durationMs: 0 }),
    /milliseconds/,
  );
  assert.throws(() => storedVideoTag({ ...stored, width: 0 }), /sides/);
});

test("a stored video naming a list larger than any real one, or a video longer than this app makes, is not read", () => {
  const tagWith = (change) => [
    "imeta",
    `url ${HOST}${LIST}`,
    `m ${VIDEO_LIST_TYPE}`,
    `x ${LIST}`,
    `size ${change.size ?? 1834}`,
    "dim 1920x1080",
    `duration ${change.duration ?? "61.234"}`,
  ];
  // At the limits, it reads.
  assert.ok(videoOf(post(tagWith({ size: 64 * 1024 })), keep));
  assert.ok(videoOf(post(tagWith({ duration: "601.000" })), keep));
  // Past them, it is not a video at all: nothing is fetched for it.
  assert.equal(videoOf(post(tagWith({ size: 64 * 1024 + 1 })), keep), null);
  assert.equal(videoOf(post(tagWith({ size: 524288000 })), keep), null);
  assert.equal(videoOf(post(tagWith({ duration: "601.001" })), keep), null);
  // And such a tag is never written.
  assert.throws(
    () => storedVideoTag({ ...stored, list: { hash: LIST, bytes: 70_000 } }),
    /would not read/,
  );
});
