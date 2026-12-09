import assert from "node:assert/strict";
import test from "node:test";

import {
  allKeptSentence,
  alreadyKeptUntil,
  checkingProgress,
  copiesLabel,
  doneSentence,
  keepDate,
  keepStopText,
  keptLineText,
  leftSentence,
  monthsLabel,
  notEnoughDollars,
  priceSentence,
  priceText,
  readingProgress,
  SERVER_COPY_DIFFERS,
  SERVER_UNREADABLE,
  sendingProgress,
  walletAsksSentence,
} from "./keep-copy.ts";

// 9 March 2027, 00:00 UTC.
const MARCH_9 = Date.UTC(2027, 2, 9) / 1000;

test("choices are said in plain words", () => {
  assert.deepEqual([1, 3, 12].map(monthsLabel), [
    "1 month",
    "3 months",
    "12 months",
  ]);
  assert.deepEqual([1, 2, 3].map(copiesLabel), [
    "1 copy",
    "2 copies",
    "3 copies",
  ]);
});

test("a date is the same wherever the reader is: the day it is in UTC", () => {
  assert.equal(keepDate(MARCH_9), "9 March 2027");
  assert.equal(keepDate(MARCH_9 + 86_399), "9 March 2027");
  assert.equal(alreadyKeptUntil(MARCH_9), "Already kept until 9 March 2027");
});

test("a price is rounded up to the cent, never shown smaller than it is", () => {
  assert.equal(priceText(0n), "0");
  assert.equal(priceText(1n), "0.01");
  assert.equal(priceText(10_000n), "0.01");
  assert.equal(priceText(10_001n), "0.02");
  assert.equal(priceText(2_500_000_000n), "2,500");
  assert.equal(
    priceSentence(123_456n, MARCH_9),
    "Keeping it costs $0.13 in play dollars. It stays kept until 9 March 2027.",
  );
  assert.equal(
    allKeptSentence(MARCH_9),
    "Every file of this video is already kept, until 9 March 2027 at least. There is nothing to pay.",
  );
});

test("too few dollars: the cost rounded up, the balance rounded down", () => {
  assert.equal(
    notEnoughDollars(1_234_567n, 999_999n),
    "Keeping it costs $1.24; you have $0.99 in play dollars. Choose a shorter time or fewer copies, or get more play dollars first.",
  );
  // when a run stopped on it, it says nothing was sent before what to do
  assert.equal(
    notEnoughDollars(1_234_567n, 999_999n, true),
    "Keeping it costs $1.24; you have $0.99 in play dollars. Nothing was sent. Choose a shorter time or fewer copies, or get more play dollars first.",
  );
});

test("the price says the earliest end when files someone already keeps end before the ones paid for now", () => {
  const LATER = MARCH_9 + 300 * 86_400;
  assert.equal(
    priceSentence(2_000_000n, MARCH_9),
    "Keeping it costs $2 in play dollars. It stays kept until 9 March 2027.",
  );
  assert.equal(
    priceSentence(2_000_000n, MARCH_9, LATER),
    "Keeping it costs $2 in play dollars. It stays kept until 9 March 2027: some files someone already keeps end then. The files paid for now are kept until 3 January 2028.",
  );
});

test("how many times the wallet asks is said before anything is sent", () => {
  assert.equal(
    walletAsksSentence(8),
    "Your wallet asks twice for each file, 16 times in all: once to let the storage network take that file's share of the price, then once to keep it.",
  );
  assert.equal(
    walletAsksSentence(1),
    "Your wallet asks twice: once to let the storage network take the dollars, then once to keep the file.",
  );
});

test("each step's progress", () => {
  assert.equal(
    readingProgress(3, 9),
    "Checking the video's files on the server (3 of 9)",
  );
  assert.equal(
    checkingProgress(2, 9),
    "Checking whether file 2 of 9 is already kept",
  );
  assert.equal(
    sendingProgress(2, 9),
    "Keeping file 2 of 9: confirm in your wallet",
  );
});

test("a stop before anything was sent says why", () => {
  assert.equal(keepStopText("server-copy-differs"), SERVER_COPY_DIFFERS);
  assert.equal(keepStopText("server-unreadable"), SERVER_UNREADABLE);
  assert.match(SERVER_COPY_DIFFERS, /nothing was paid/);
});

test("what a run did, and what is left", () => {
  assert.equal(
    doneSentence(0, 9),
    "Every file of this video was already kept. Nothing was paid.",
  );
  assert.equal(
    doneSentence(9, 0),
    "This video is kept by the storage network: 9 files paid for now.",
  );
  assert.equal(
    doneSentence(1, 2),
    "This video is kept by the storage network: 1 file paid for now. 2 files were already kept and not paid for again.",
  );
  assert.equal(
    doneSentence(2, 1),
    "This video is kept by the storage network: 2 files paid for now. 1 file was already kept and not paid for again.",
  );
  assert.equal(
    leftSentence(3),
    "3 files are not kept yet. Press Finish to keep them: files already kept are not paid for again.",
  );
  assert.equal(
    leftSentence(1),
    "1 file is not kept yet. Press Finish to keep it: files already kept are not paid for again.",
  );
});

test("the line under a post", () => {
  const kept = {
    kind: "kept",
    until: MARCH_9,
    held: 2,
    wanted: 2,
    lost: false,
  };
  assert.equal(
    keptLineText(kept),
    "Kept by the storage network until 9 March 2027: 2 copies held now.",
  );
  assert.equal(
    keptLineText({ ...kept, held: 3 }),
    "Kept by the storage network until 9 March 2027: 3 copies held now.",
  );
  assert.equal(
    keptLineText({ ...kept, held: 1, wanted: 3 }),
    "Kept by the storage network until 9 March 2027: 1 of 3 copies held so far.",
  );
  // no copy held: paid for, never "Kept" (a deal nobody could prove is never seated)
  assert.equal(
    keptLineText({ ...kept, held: 0 }),
    "Paid to be kept by the storage network until 9 March 2027; no copy is held yet.",
  );
  assert.equal(
    keptLineText({ ...kept, held: 0, lost: true }),
    "Paid to be kept by the storage network until 9 March 2027, but its copies were lost: none is held now.",
  );
  assert.equal(
    keptLineText({ ...kept, held: 1, lost: true }),
    "Kept by the storage network until 9 March 2027, but a copy was lost: 1 of 2 held now.",
  );
  assert.equal(
    keptLineText({ kind: "partly" }),
    "Part of this video is kept by the storage network.",
  );
});
