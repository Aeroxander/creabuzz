import assert from "node:assert/strict";
import test from "node:test";

import { DESCRIPTOR_MISMATCH } from "../../../shared/lib/descriptor-check.ts";
import {
  KeysElsewhereError,
  KeysNotKeptError,
  KeysUnreadableError,
} from "./private-keys.ts";
import {
  announceStep,
  mayPostOriginalAfter,
  originalAfterFailure,
  preparingWords,
  uploadingWords,
  VIDEO_COPY,
  VideoStop,
  videoFailureWords,
} from "./video-copy.ts";

/** Words for the machinery, which people never need to read. */
const MACHINERY =
  /\b(hash(es)?|sha-?256|codecs?|MediaSource|WebCodecs|kind|NIP|relay|imeta|Blossom|H\.?264|VP9|AAC|Opus|MIME)\b/i;

test("no sentence names the machinery", () => {
  const sentences = [
    ...Object.values(VIDEO_COPY),
    preparingWords(40),
    uploadingWords(2, 12),
    ...[
      "cannot-prepare",
      "cannot-read",
      "too-long",
      "too-big",
      "opening-too-long",
      "private-unavailable",
    ].map((code) => videoFailureWords(new VideoStop(code)).text),
    ...["cannot-prepare", "cannot-read"].map(
      (code) => videoFailureWords(new VideoStop(code), { sealed: true }).text,
    ),
    videoFailureWords(new KeysNotKeptError(new Error("full"))).text,
    videoFailureWords(new KeysUnreadableError()).text,
    videoFailureWords(new KeysElsewhereError()).text,
    videoFailureWords(new Error(DESCRIPTOR_MISMATCH)).text,
    videoFailureWords(new Error("something internal broke")).text,
  ];
  for (const sentence of sentences) {
    assert.doesNotMatch(sentence, MACHINERY, sentence);
  }
});

test("progress reads as people say it", () => {
  assert.equal(preparingWords(40), "Preparing your video… 40%");
  assert.equal(uploadingWords(2, 12), "Uploading… 3 of 12");
  assert.equal(uploadingWords(0, 12), "Uploading… 1 of 12");
  assert.equal(uploadingWords(12, 12), "Uploading… 12 of 12");
});

test("a screen reader hears each tenth, not every percent", () => {
  assert.deepEqual(
    [0, 1, 9, 10, 11, 19, 20, 47, 99, 100, 140, -5, Number.NaN].map(
      announceStep,
    ),
    [0, 0, 0, 10, 10, 10, 20, 40, 90, 100, 100, 0, 0],
  );
  // Across a whole preparation, at most eleven different announcements.
  const heard = new Set();
  for (let p = 0; p <= 100; p++) heard.add(announceStep(p));
  assert.equal(heard.size, 11);
});

test("each known stop has its own sentence; the server's refusals keep their words", () => {
  assert.equal(
    videoFailureWords(new VideoStop("too-long")).text,
    "This video is longer than 10 minutes. Choose a shorter one.",
  );
  assert.equal(
    videoFailureWords(new VideoStop("cannot-prepare"), {
      original: { file: { type: "video/webm", size: 10 }, offered: false },
    }).text,
    "This browser can't prepare videos. Try another browser, or a video saved as MP4.",
  );
  const mismatch = videoFailureWords(new Error(DESCRIPTOR_MISMATCH));
  assert.equal(mismatch.text, VIDEO_COPY.mismatch);
  assert.equal(mismatch.detail, DESCRIPTOR_MISMATCH);
  const tooFast = videoFailureWords(new Error("upload rate limit exceeded"));
  assert.equal(
    tooFast.text,
    "You're uploading a bit fast. Wait a minute, then try again.",
  );
  assert.equal(tooFast.detail, "upload rate limit exceeded");
  assert.equal(
    videoFailureWords(new Error("error: database error: down")).text,
    VIDEO_COPY.failed,
  );
});

test("the original is offered after the browser could not prepare or read the video", () => {
  assert.equal(mayPostOriginalAfter(new VideoStop("cannot-prepare")), true);
  assert.equal(mayPostOriginalAfter(new VideoStop("cannot-read")), true);
  assert.equal(mayPostOriginalAfter(new VideoStop("too-long")), false);
  assert.equal(mayPostOriginalAfter(new Error("cannot-read")), false);
});

test("the words offer the original exactly when the button does, and otherwise say what to try", () => {
  const mp4 = { type: "video/mp4", size: 10 };
  const mov = { type: "video/quicktime", size: 10 };
  for (const code of ["cannot-prepare", "cannot-read"]) {
    const offered = videoFailureWords(new VideoStop(code), {
      original: { file: mp4, offered: true },
    }).text;
    assert.match(offered, /post the original/i, offered);
    for (const original of [
      { file: mov, offered: false },
      { file: mp4, offered: false },
      null,
    ]) {
      const text = videoFailureWords(new VideoStop(code), { original }).text;
      assert.doesNotMatch(text, /post the original/i, text);
      assert.match(text, /Try another browser/, text);
    }
  }
  assert.equal(
    videoFailureWords(new VideoStop("cannot-read"), {
      original: { file: mov, offered: false },
    }).text,
    "This video can't be read in this browser. Try another browser, or a video saved as MP4.",
  );
  assert.equal(
    videoFailureWords(new VideoStop("cannot-prepare"), {
      original: { file: mp4, offered: false },
    }).text,
    "This browser can't prepare videos. Try another browser, or a shorter video.",
  );
});

test("a failed upload says the video is ready, not that it wasn't prepared", () => {
  assert.equal(
    videoFailureWords(new TypeError("Failed to fetch"), { uploading: true })
      .text,
    VIDEO_COPY.uploadFailed,
  );
  assert.equal(
    videoFailureWords(new Error("upload failed (502)"), { uploading: true })
      .text,
    VIDEO_COPY.uploadFailed,
  );
  assert.equal(
    videoFailureWords(new Error("upload failed (502)")).text,
    VIDEO_COPY.failed,
  );
});

test("what a person reads around a playing video names no machinery", async () => {
  const { PLAY_COPY, playProblemWords, playerName } = await import(
    "./play-copy.ts"
  );
  const sentences = [
    ...Object.values(PLAY_COPY),
    playProblemWords("cannot-play"),
    playProblemWords("unavailable"),
  ];
  for (const sentence of sentences) {
    assert.doesNotMatch(sentence, MACHINERY, sentence);
  }
  assert.equal(
    playProblemWords("unavailable"),
    "This video can't be played right now. Try again later.",
  );
  assert.equal(
    playProblemWords("cannot-play"),
    "This device can't play this video. Try it in another browser or on another device.",
  );
  assert.equal(playerName(""), "Video");
  assert.equal(playerName("  \n "), "Video");
  assert.equal(playerName("My first\nvideo"), "My first video");
  const long = playerName("a".repeat(300));
  assert.equal(long.length, 120);
  assert.ok(long.endsWith("…"));
});

const MP4 = { type: "video/mp4", size: 5_000_000 };

test("a private video's original file is never offered in its place, whatever the failure", () => {
  const cannot = new VideoStop("cannot-prepare");
  assert.equal(originalAfterFailure(cannot, MP4, false), true);
  assert.equal(originalAfterFailure(cannot, MP4, true), false);
  assert.equal(
    originalAfterFailure(new VideoStop("cannot-read"), MP4, true),
    false,
  );
  const words = videoFailureWords(cannot, {
    original: { file: MP4, offered: false },
    sealed: true,
  });
  assert.doesNotMatch(words.text, /post the original/i);
  assert.match(words.text, /never posted as the original/);
  // An ordinary video still offers it.
  assert.match(
    videoFailureWords(cannot, { original: { file: MP4, offered: true } }).text,
    /post the original file/,
  );
});

test("a key that cannot be kept or opened says what happened and what to do", () => {
  const kept = videoFailureWords(new KeysNotKeptError(new Error("disk full")));
  assert.match(kept.text, /couldn't keep its key/);
  assert.equal(kept.detail, "disk full");
  assert.match(
    videoFailureWords(new KeysUnreadableError()).text,
    /Sign in with the account/,
  );
});

test("a private video that cannot be started because of the account says what is true and what to do", () => {
  const unavailable = videoFailureWords(
    new VideoStop("private-unavailable"),
  ).text;
  assert.doesNotMatch(unavailable, /password|passkey|sign in/i, unavailable);
  assert.match(unavailable, /recovery key/);
  assert.match(unavailable, /ordinary video/);
  const elsewhere = videoFailureWords(new KeysElsewhereError());
  assert.equal(elsewhere.text, VIDEO_COPY.keysElsewhere);
  assert.match(elsewhere.text, /another browser/);
  assert.match(elsewhere.text, /ordinary video/);
  assert.equal(elsewhere.detail, null);
});

test("a stop of putting a video up for sale is said in its own words, found by its name so the sale's code need not be loaded to read it", () => {
  for (const [why, pattern] of [
    ["keys", /could not keep the key/],
    ["servers", /could not reach the services/],
    ["record", /could not keep a note/],
    ["upload", /could not save this video/],
  ]) {
    const error = Object.assign(new Error(`the sale stopped: ${why}`), {
      name: "SaleStop",
      why,
    });
    const words = videoFailureWords(error, { uploading: true, sealed: true });
    assert.match(words.text, pattern, why);
    assert.equal(words.detail, null);
  }
  // A stop with a name it does not know falls through to the general words, never to nothing.
  const unknown = Object.assign(new Error("x"), {
    name: "SaleStop",
    why: "nope",
  });
  assert.ok(videoFailureWords(unknown).text.length > 10);
});
