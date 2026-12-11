#!/usr/bin/env node
// Proof, in a real browser, that a live for backers only works (docs/next-version/LIVE-VIDEO.md, step 4).
//
// It drives the REAL test page of the web app (`/live-test`, served by the app's own dev server) in headless Chromium,
// against the stand-in server (scripts/live-standin.mjs, a separate process). The stand-in key desk is the only desk: the
// creator's test keys are made up in the page, and a "backer" is a window that was handed (pasted) those keys. Nothing is
// faked on the pages. One live, with the key changing every PERIOD seconds (the test-only setting):
//   A  a backer (all the keys) plays, across the changes of key, losing no piece, with the picture never standing still
//      for more than a piece and a half (read from the video's play head), and nothing refused;
//   B  someone with no key sees the calm "backers only" note and no picture, and no error;
//   D  a piece the server changed by one byte is refused BEFORE any key touches it (counted as refused, never opened);
//   E  someone who held only the first key plays until the key changes, then stops reading what follows (the note says
//      the live went on) while the continuing backer goes on;
//   F  a backer who joins in the middle starts at the live edge, not at the start;
//   S  the stand-in helper (not the relay's own live route: that is not driven here) holds only sealed bytes: a few bytes of every clear piece, kept by the creator's page for this proof, are
//      searched for in everything the server hands out, and are not there; and the creator's page changed its key.
// Then it breaks, on purpose and one at a time, the hash check, the sealing and the change of key, and demands that the
// very assertion that watches each guard FAILS. A broken guard that was never served to the browser proves nothing and
// fails the run; so does any other problem standing in for the guard's own.
//
// Run:  NODE_PATH=/opt/node-tools/node_modules:<repo>/node_modules PLAYWRIGHT_CHROMIUM=<chromium> node scripts/storage-live-backers-proof.mjs
// The full run and each broken-guard run are separate child processes (`--full`, `--broken <guard>`).
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  creatorNumbers,
  median,
  openPage,
  sleep,
  startBrowser,
  startStandin,
  startWeb,
  until,
  watchNumbers,
} from "./storage-live-lib.mjs";

// The page keeps a few clear bytes for this proof only in a build made for tests.
process.env.VITE_LIVE_TEST = "1";

const log = (...parts) => console.log(...parts);
const PERIOD_S = 30;
const SHORT_PERIOD_S = 12;
const LONG_PERIOD_S = 600;
/** The longest the picture may stand still across the change of key: a piece and a half. */
const PICTURE_STALL_MS = 1500;

const TAMPER_TEXT =
  "a changed sealed piece should be refused before any key touches it";
const SEALED_TEXT = "the server should hold only sealed bytes";
const BOUNDARY_TEXT =
  "a person without the next key should stop reading at the boundary";
const REKEY_TEXT = "the key should change at the boundary";

/** The creator's page: backers only, the key changing every `seconds`. Resolves with the link and the test keys. */
async function goLiveForBackers(
  browser,
  web,
  { helpers, seconds, madeFor = "" },
) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await openPage(page, `${web.base}/live-test`);
  await page.locator("[data-testid=live-helper]").fill(helpers);
  await page.locator("[data-testid=live-source]").selectOption("clock");
  await page.locator("[data-testid=live-piece]").selectOption("1000");
  await page.locator("[data-testid=live-size]").selectOption("360");
  await page.locator("[data-testid=live-backers]").check();
  await page
    .locator("[data-testid=live-backers-seconds]")
    .fill(String(seconds));
  if (madeFor !== "") {
    await page.locator("[data-testid=live-backers-made-for]").fill(madeFor);
  }
  await page.locator("[data-testid=live-go]").click();
  await until(
    "the live to start",
    async () => (await page.locator("[data-testid=live-link]").count()) > 0,
    60_000,
  );
  const link = await page.locator("[data-testid=live-link]").inputValue();
  const keys = await page
    .locator("[data-testid=live-backers-keys]")
    .inputValue();
  return { page, errors, link, keys, startedAt: Date.now() };
}

/** The lines of the creator's keys for these periods ("all" for every one). */
function keyLines(keys, periods) {
  return keys
    .split("\n")
    .filter(
      (line) =>
        periods === "all" || periods.includes(Number(line.split(":")[0])),
    )
    .join("\n");
}

/** The numbers of a watching page, with what a backers-only live adds: opened pieces, the note, any alert on the page. */
async function backerNumbers(page) {
  const n = await watchNumbers(page);
  const json = JSON.parse(
    await page.locator("[data-testid=live-watch-json]").textContent(),
  );
  const noteShown =
    (await page.locator("[data-testid=live-backers-note]").count()) > 0;
  // How much picture was still loaded after the play head, in seconds, at the very moment the note first appeared.
  const noteAhead = await page.evaluate(() => window.__noteAhead ?? null);
  return {
    ...n,
    noteAhead,
    noteRole: noteShown
      ? await page
          .locator("[data-testid=live-backers-note]")
          .getAttribute("role")
      : null,
    opened: json.counts?.opened ?? 0,
    lock: json.lock ?? null,
    note: noteShown
      ? await page.locator("[data-testid=live-backers-words]").textContent()
      : null,
    alerts: await page.locator("[role=alert]").count(),
  };
}

/** Opens a watching page on `link`; with `keys`, pastes them as soon as the page offers the box. Waits for nothing else. */
async function openBacker(browser, link, { keys = null, only = null } = {}) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  // Notes how much picture was still loaded ahead of the play head when the backers-only note first appeared.
  await page.addInitScript(() => {
    const look = () => {
      const video = document.querySelector("[data-testid=live-video]");
      if (
        window.__noteAhead !== undefined ||
        !video ||
        !document.querySelector("[data-testid=live-backers-note]")
      ) {
        return;
      }
      let most = 0;
      for (let i = 0; i < video.buffered.length; i++) {
        if (
          video.buffered.start(i) <= video.currentTime + 0.05 &&
          video.buffered.end(i) > video.currentTime
        ) {
          most = Math.max(most, video.buffered.end(i) - video.currentTime);
        }
      }
      window.__noteAhead = video.ended ? 0 : most;
    };
    document.addEventListener("DOMContentLoaded", () =>
      new MutationObserver(look).observe(document.documentElement, {
        childList: true,
        subtree: true,
      }),
    );
  });
  const url = new URL(link);
  if (only) url.searchParams.set("helper", only);
  await openPage(page, url.toString());
  if (keys) {
    await until(
      "the box for keys",
      async () =>
        (await page.locator("[data-testid=live-backers-paste]").count()) > 0,
      40_000,
    );
    await page.locator("[data-testid=live-backers-paste]").fill(keys);
    await page.locator("[data-testid=live-backers-use]").click();
  }
  return { page, errors };
}

/** Reads every head the stand-in carries for `session`, keeping what the proof needs; `stop()` ends it. */
function collectHeads(base, session) {
  const seen = {
    heads: 0,
    open: 0,
    maxEpochs: 0,
    epochStarts: new Set(),
    pieces: new Set(),
    inits: new Set(),
  };
  const abort = new AbortController();
  const done = (async () => {
    try {
      const response = await fetch(`${base}/live/${session}/heads`, {
        signal: abort.signal,
      });
      const decoder = new TextDecoder();
      let pending = "";
      for await (const chunk of response.body) {
        pending += decoder.decode(chunk, { stream: true });
        const blocks = pending.split("\n\n");
        pending = blocks.pop() ?? "";
        for (const block of blocks) {
          const data = block
            .split("\n")
            .find((line) => line.startsWith("data: "));
          if (!data) continue;
          const content = JSON.parse(JSON.parse(data.slice(6)).content);
          seen.heads += 1;
          if (!content.access) seen.open += 1;
          for (const epoch of content.access?.epochs ?? [])
            seen.epochStarts.add(epoch.from);
          seen.maxEpochs = Math.max(
            seen.maxEpochs,
            content.access?.epochs.length ?? 0,
          );
          for (const piece of content.pieces)
            for (const part of piece.parts) seen.pieces.add(part.hash);
          for (const track of content.tracks) seen.inits.add(track.init.hash);
        }
      }
    } catch {
      // Stopped on purpose, or the stand-in went away.
    }
  })();
  return {
    seen,
    async stop() {
      abort.abort();
      await done;
    },
  };
}

/** Every piece the server holds for `session` that a head named, as bytes (what any viewer, or any helper, could be given). */
async function heldPieces(base, session, seen) {
  const out = [];
  for (const hash of seen.pieces) {
    if (seen.inits.has(hash)) continue;
    const response = await fetch(`${base}/live/${session}/piece/${hash}`);
    if (response.ok) out.push(Buffer.from(await response.arrayBuffer()));
  }
  return out;
}

/** The few clear bytes of each piece the creator's page kept (test builds only). */
async function clearSamples(page) {
  return page.evaluate(() => window.__liveClear ?? []);
}

/** How many of the creator's clear samples appear in the stored bytes: none, if the server holds only sealed pieces. */
function samplesFound(samples, stored) {
  let found = 0;
  for (const piece of samples) {
    for (const hex of piece.samples) {
      const needle = Buffer.from(hex, "hex");
      if (stored.some((bytes) => bytes.includes(needle))) found += 1;
    }
  }
  return found;
}

/**
 * Watches a viewer across a stretch of time: the longest the count of pieces received stood still, and the longest the
 * PICTURE stood still (the play head not moving while the video is meant to be playing). Fed one reading at a time, so it
 * is only as fine as how often the page is read.
 */
function stallTracker() {
  const now = () => Date.now();
  const t = {
    piecesMs: 0,
    pictureMs: 0,
    received: -1,
    time: -1,
    firstTime: null,
    /** The longest between two readings (a slow reading is not a stall; it only makes the numbers coarser). */
    gapMs: 0,
    lastAt: now(),
    sample(n) {
      const at = now();
      const since = at - t.lastAt;
      t.gapMs = Math.max(t.gapMs, since);
      t.lastAt = at;
      t.firstTime ??= n.video.time;
      // A stretch counts only while readings keep finding the same thing: pieces received, or the play head, unmoved.
      t.piecesRun = n.received === t.received ? (t.piecesRun ?? 0) + since : 0;
      t.received = n.received;
      // A play head that moved, or a video the person paused, is not a stall.
      const moved = n.video.time > t.time + 0.05 || n.video.paused;
      t.pictureRun = moved ? 0 : (t.pictureRun ?? 0) + since;
      t.time = n.video.time;
      t.piecesMs = Math.max(t.piecesMs, t.piecesRun);
      t.pictureMs = Math.max(t.pictureMs, t.pictureRun);
    },
  };
  return t;
}

const sessionOf = (link) => new URL(link).searchParams.get("watch");

/** The viewer's numbers once `done` holds of them, or as they were when `ms` ran out: what it did is for the checks to judge. */
async function lastSeen(page, done, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const n = await backerNumbers(page);
    if (done(n) || Date.now() > end) return n;
    await sleep(250);
  }
}

/** D: a piece the server changed, read by a backer that asks the lying server first. */
async function tamperScenario(standin, browser, link, keys, results) {
  const before = await standin.control("");
  await standin.control("flip=1&only=localhost");
  results.D = await openBacker(browser, link, {
    keys,
    only: standin.reversed,
  });
  results.D.numbers = await lastSeen(
    results.D.page,
    (n) => n.received >= 3 || n.status === "trouble",
    30_000,
  );
  await sleep(1500);
  results.D.later = await backerNumbers(results.D.page);
  results.D.flippedByStandin =
    (await standin.control("")).flipped - before.flipped;
}

function checkTamper(results) {
  const problems = [];
  const expect = (ok, text) => ok || problems.push(text);
  const d = results.D;
  expect(
    d.later.refused >= 1,
    `${TAMPER_TEXT}, refused was ${d.later.refused}`,
  );
  expect(
    d.later.refused === d.flippedByStandin,
    `refused (${d.later.refused}) should equal the changes the stand-in made (${d.flippedByStandin})`,
  );
  expect(
    d.later.received >= 3 && d.later.received - d.later.opened <= 1,
    `every piece taken should be opened once, and only those: received ${d.later.received}, opened ${d.later.opened}`,
  );
  expect(d.later.note === null, "a backer should see no note");
  expect(
    d.later.video.error === null,
    `the player should not have failed: ${d.later.video.error}`,
  );
  return problems;
}

/** The server holds only sealed bytes, and the creator's page used more than one key. */
async function sealedScenario(standin, creator, heads, results) {
  const samples = await clearSamples(creator.page);
  const stored = await heldPieces(
    standin.base,
    sessionOf(creator.link),
    heads.seen,
  );
  results.S = {
    samples: samples.length,
    stored: stored.length,
    found: samplesFound(samples, stored),
    open: heads.seen.open,
    heads: heads.seen.heads,
    maxEpochs: heads.seen.maxEpochs,
    epochStarts: [...heads.seen.epochStarts].sort((a, b) => a - b),
  };
}

function checkSealed(results) {
  const problems = [];
  const expect = (ok, text) => ok || problems.push(text);
  const s = results.S;
  expect(
    s.samples >= 8 && s.stored >= 8,
    `the proof should have seen pieces: kept ${s.samples}, stored ${s.stored}`,
  );
  expect(
    s.found === 0,
    `${SEALED_TEXT}, but ${s.found} clear samples were found in what it holds`,
  );
  expect(s.open === 0, `every head should carry the keys, ${s.open} did not`);
  return problems;
}

/** The boundary: what the dropped person did, what the continuing backer did, and that the key changed. */
function checkBoundary(results, periodS) {
  const problems = [];
  const expect = (ok, text) => ok || problems.push(text);
  const { E, A, creatorEnd, S } = results;
  expect(
    S.epochStarts.length >= 2 && creatorEnd.sealing.keys >= 2,
    `${REKEY_TEXT}: the heads named ${S.epochStarts.length} keys and the creator used ${creatorEnd.sealing.keys}`,
  );
  expect(
    E.before.opened >= 3 && E.before.video.time > 1,
    `the person with the first key should play before the boundary: opened ${E.before.opened}`,
  );
  expect(
    E.after.status === "locked" &&
      /went on to a new month/.test(E.after.note ?? "") &&
      E.after.received === E.afterLater.received,
    `${BOUNDARY_TEXT}: status ${E.after.status}, pieces ${E.after.received} then ${E.afterLater.received}`,
  );
  expect(
    E.after.lock !== null && E.after.lock.from === S.epochStarts[1],
    `the person should stop exactly at the new key's first piece (${S.epochStarts[1]}), the lock says ${E.after.lock?.from}`,
  );
  expect(
    E.after.opened < periodS + 6,
    `the person with the first key opened ${E.after.opened} pieces, more than the first period holds`,
  );
  expect(
    A.afterLater.received > E.afterLater.received + 3,
    `the continuing backer should go on: A has ${A.afterLater.received}, E ${E.afterLater.received}`,
  );
  expect(
    A.afterLater.note === null && A.afterLater.status === "live",
    `the continuing backer should keep watching: ${A.afterLater.status} ${A.afterLater.note}`,
  );
  expect(
    A.afterLater.lost === 0 && A.afterLater.refused === 0,
    `no piece lost or refused for the continuing backer: lost ${A.afterLater.lost}, refused ${A.afterLater.refused}`,
  );
  expect(
    A.stalledMs < 4000,
    `no piece lost for the continuing backer: pieces stood still for ${A.stalledMs} ms`,
  );
  // The picture itself, read from the video's play head across the change of key (every ~0.4 s): it must not stand still
  // for more than a piece and a half (the live's pieces are one second long).
  expect(
    A.pictureStalledMs < PICTURE_STALL_MS,
    `the continuing backer's picture should not freeze at the change of key: it stood still for ${A.pictureStalledMs} ms`,
  );
  expect(
    A.pictureAdvancedSec >= 5,
    `the continuing backer's picture should have moved on across the change of key: it advanced ${A.pictureAdvancedSec} s`,
  );
  // The note covers the picture only once it has nothing left to show, and is not a second announcement of the state.
  expect(
    E.after.noteAhead !== null && E.after.noteAhead < 0.5,
    `the note should cover the picture only after it played out: ${E.after.noteAhead} s were still loaded when it appeared`,
  );
  expect(
    E.after.noteRole === null,
    `the note should not announce itself (the state line does): role ${E.after.noteRole}`,
  );
  return problems;
}

async function fullProof(browser) {
  const problems = [];
  const expect = (ok, text) => ok || problems.push(text);
  const results = {};
  const standin = await startStandin();
  const web = await startWeb();
  let creator = null;
  let heads = null;
  try {
    creator = await goLiveForBackers(browser, web, {
      helpers: standin.twoNames,
      seconds: PERIOD_S,
    });
    const session = sessionOf(creator.link);
    heads = collectHeads(standin.base, session);
    const all = keyLines(creator.keys, "all");
    results.keyLines = all.split("\n").length;
    log(`  live started; keys made for ${results.keyLines} periods`);

    // A: a backer from the start; E: holds only the first key; B: holds none.
    const a = await openBacker(browser, creator.link, { keys: all });
    const e = await openBacker(browser, creator.link, {
      keys: keyLines(creator.keys, [1]),
    });
    const b = await openBacker(browser, creator.link);
    results.A = a;
    results.E = e;
    results.B = b;
    await until(
      "the backer to play",
      async () => {
        const n = await backerNumbers(a.page);
        return n.received >= 4 && n.video.time > 2 && n.status === "live"
          ? n
          : false;
      },
      60_000,
    );
    results.A.first = await backerNumbers(a.page);
    expect(
      results.A.first.received - results.A.first.opened <= 1 &&
        results.A.first.note === null &&
        results.A.first.late !== null,
      `the backer should open every piece and read the picture's clock: opened ${results.A.first.opened}, received ${results.A.first.received}, late ${results.A.first.late}`,
    );

    // B sees the note, calmly.
    results.B.numbers = await lastSeen(
      b.page,
      (n) => n.note !== null && n.status === "locked",
      30_000,
    );
    const bn = results.B.numbers;
    expect(
      bn.note !== null &&
        /backers only/i.test(bn.note) &&
        bn.status === "locked",
      `someone without a key should see the backers-only note, saw status ${bn.status} note ${bn.note}`,
    );
    expect(
      bn.alerts === 0 && !/error|failed|wrong|invalid/i.test(bn.note ?? ""),
      `the note should be calm, not an error: ${bn.alerts} alerts, "${bn.note}"`,
    );
    expect(
      bn.noteRole === null,
      `the note should not announce itself (the state line does): role ${bn.noteRole}`,
    );
    expect(
      bn.opened === 0 && bn.video.time === 0 && bn.video.width === 0,
      `someone without a key should see no picture: opened ${bn.opened}, time ${bn.video.time}, width ${bn.video.width}`,
    );
    expect(
      bn.headsRefused === 0 && bn.refused === 0,
      `the note is not a refusal of anything: heads refused ${bn.headsRefused}, pieces refused ${bn.refused}`,
    );

    // E plays on its first key.
    results.E.before = await lastSeen(
      e.page,
      (n) => n.opened >= 3 && n.video.time > 1,
      30_000,
    );

    // D: a changed piece, while the first key is still the live's.
    await tamperScenario(standin, browser, creator.link, all, results);
    problems.push(...checkTamper(results));
    await results.D.page.close();

    // The key changes. The continuing backer is watched across it: how long it ever went without a new piece, and how long
    // its picture ever stood still.
    const stalls = stallTracker();
    const crossed = async () =>
      (await creatorNumbers(creator.page)).sealing?.keys >= 2;
    await until(
      "the key to change",
      async () => {
        stalls.sample(await backerNumbers(a.page));
        return Boolean(await crossed());
      },
      (PERIOD_S + 40) * 1000,
      400,
    );
    // F: joins after the key changed, holding every key.
    const f = await openBacker(browser, creator.link, { keys: all });
    results.F = f;
    // E stops; A goes on.
    results.E.after = await lastSeen(
      e.page,
      (n) => n.status === "locked" && n.note !== null,
      40_000,
    );
    const end = Date.now() + 8000;
    while (Date.now() < end) {
      stalls.sample(await backerNumbers(a.page));
      await sleep(400);
    }
    results.E.afterLater = await backerNumbers(e.page);
    results.A.afterLater = await backerNumbers(a.page);
    results.A.stalledMs = stalls.piecesMs;
    results.A.pictureStalledMs = stalls.pictureMs;
    results.A.readingGapMs = stalls.gapMs;
    results.A.pictureAdvancedSec =
      results.A.afterLater.video.time - stalls.firstTime;
    results.F.numbers = await lastSeen(
      f.page,
      (n) => n.received >= 3 && n.video.time > 1 && n.status === "live",
      40_000,
    );
    const fn = results.F.numbers;
    expect(
      fn.first !== null &&
        fn.newestAtJoin !== null &&
        fn.first >= fn.newestAtJoin - 2,
      `a backer who joins in the middle should start at the live edge: first ${fn.first}, newest at join ${fn.newestAtJoin}`,
    );
    expect(
      fn.received - fn.opened <= 1 && fn.note === null && fn.refused === 0,
      `the late backer should open what it takes: opened ${fn.opened}, received ${fn.received}`,
    );
    results.delay = {
      lateMedianSec: median(
        (await backerNumbers(a.page)).readings.map((x) => Math.abs(x)),
      ),
    };

    results.creatorEnd = await creatorNumbers(creator.page);
    await creator.page.locator("[data-testid=live-end]").click();
    await until(
      "the live to end",
      async () =>
        /ended/i.test(
          (await creator.page
            .locator("[data-testid=live-creator-state]")
            .textContent()) ?? "",
        ),
      40_000,
    );
    await heads.stop();
    await sealedScenario(standin, creator, heads, results);
    problems.push(...checkSealed(results));
    problems.push(...checkBoundary(results, PERIOD_S));
    results.sealing = results.creatorEnd.sealing;
    for (const [name, one] of [
      ["creator", creator],
      ["backer", a],
      ["late backer", f],
      ["no-key", b],
      ["first-key", e],
    ]) {
      expect(
        one.errors.length === 0,
        `the ${name} page raised errors: ${one.errors}`,
      );
    }
    for (const one of [a, b, e, f]) await one.page.close();
    await creator.page.close();
  } finally {
    await heads?.stop();
    web.stop();
    standin.stop();
  }
  return { problems, results };
}

/** One guard broken on purpose: the test that watches it must FAIL. Returns what it found, and whether the fault was served. */
async function brokenGuard(browser, guard) {
  const standin = await startStandin();
  const web = await startWeb(guard);
  const results = {};
  const problems = [];
  let served = false;
  let heads = null;
  try {
    const periodS = guard === "rekey" ? SHORT_PERIOD_S : LONG_PERIOD_S;
    const creator = await goLiveForBackers(browser, web, {
      helpers: standin.twoNames,
      seconds: periodS,
    });
    heads = collectHeads(standin.base, sessionOf(creator.link));
    const all = keyLines(creator.keys, "all");
    if (guard === "hash") {
      await openBacker(browser, creator.link, { keys: all }).then((a) => {
        results.A = a;
      });
      await tamperScenario(standin, browser, creator.link, all, results);
      problems.push(...checkTamper(results));
    } else if (guard === "seal") {
      const a = await openBacker(browser, creator.link, { keys: all });
      await until(
        "pieces",
        async () => (await backerNumbers(a.page)).received >= 8,
        60_000,
      ).catch(() => {});
      await sleep(2000);
      await sealedScenario(standin, creator, heads, results);
      problems.push(...checkSealed(results));
    } else {
      const a = await openBacker(browser, creator.link, { keys: all });
      const e = await openBacker(browser, creator.link, {
        keys: keyLines(creator.keys, [1]),
      });
      results.A = a;
      results.E = e;
      results.E.before = await lastSeen(e.page, (n) => n.opened >= 3, 40_000);
      await sleep((periodS + 14) * 1000);
      results.E.after = await backerNumbers(e.page);
      await sleep(5000);
      results.E.afterLater = await backerNumbers(e.page);
      results.A.afterLater = await backerNumbers(a.page);
      results.A.stalledMs = 0;
      results.A.pictureStalledMs = 0;
      results.A.pictureAdvancedSec = 999;
      results.creatorEnd = await creatorNumbers(creator.page);
      await sealedScenario(standin, creator, heads, results);
      problems.push(...checkBoundary(results, periodS));
    }
    served = web.faultServed;
    await creator.page.close();
  } finally {
    await heads?.stop();
    web.stop();
    standin.stop();
  }
  return { problems, served };
}

/** The numbers the proof prints about what it saw. */
function summary(results) {
  const sealing = results.sealing;
  return {
    keysMade: results.keyLines,
    delay: results.delay,
    sealing: sealing && {
      pieces: sealing.sealed,
      keysUsed: sealing.keys,
      meanMs: Number(
        (sealing.totalMs / Math.max(1, sealing.sealed)).toFixed(2),
      ),
      worstMs: Number(sealing.worstMs.toFixed(2)),
    },
    A: results.A?.afterLater && {
      received: results.A.afterLater.received,
      opened: results.A.afterLater.opened,
      lost: results.A.afterLater.lost,
      refused: results.A.afterLater.refused,
      stalledMs: results.A.stalledMs,
      pictureStalledMs: results.A.pictureStalledMs,
      readingGapMs: results.A.readingGapMs,
      pictureAdvancedSec: Number(results.A.pictureAdvancedSec?.toFixed(1)),
    },
    B: results.B?.numbers && {
      status: results.B.numbers.status,
      note: results.B.numbers.note,
      opened: results.B.numbers.opened,
    },
    D: results.D && {
      refused: results.D.later.refused,
      received: results.D.later.received,
      opened: results.D.later.opened,
      changed: results.D.flippedByStandin,
    },
    E: results.E?.after && {
      openedBeforeStop: results.E.after.opened,
      stoppedAtPiece: results.E.after.lock?.from,
      note: results.E.after.note,
    },
    F: results.F?.numbers && {
      first: results.F.numbers.first,
      newestAtJoin: results.F.numbers.newestAtJoin,
    },
    S: results.S,
  };
}

async function childProcess(mode, guard) {
  const browser = await startBrowser();
  try {
    if (mode === "--full") {
      const { problems, results } = await fullProof(browser);
      console.log(
        `FULL ${JSON.stringify({ problems, summary: summary(results) })}`,
      );
    } else {
      console.log(
        `BROKEN ${JSON.stringify(await brokenGuard(browser, guard))}`,
      );
    }
  } finally {
    await browser.close();
  }
}

/** Runs one part of the proof in a child process: its progress is shown as it comes, and the line it answered with is returned. */
function inChild(name, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [fileURLToPath(import.meta.url), ...args],
      { stdio: ["ignore", "pipe", "inherit"], env: process.env },
    );
    let answer = null;
    let pending = "";
    const take = (line) => {
      if (line.startsWith(`${name} `))
        answer = JSON.parse(line.slice(name.length + 1));
      else if (line) console.log(line);
    };
    child.stdout.on("data", (chunk) => {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) take(line);
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      take(pending);
      if (answer) resolve(answer);
      else
        reject(
          new Error(
            `the run (${args.join(" ")}) gave no answer (exit ${code}, signal ${signal})`,
          ),
        );
    });
  });
}

async function main() {
  let failed = false;
  const { problems, summary: seen } = await inChild("FULL", ["--full"]);
  console.log(JSON.stringify(seen, null, 2));
  if (problems.length) {
    failed = true;
    console.error(`\nNOT PROVEN:\n- ${problems.join("\n- ")}`);
  } else {
    console.log(
      "\nThe live for backers works end to end. Now the guards are broken, one at a time.",
    );
  }
  for (const [guard, what, watching] of [
    ["hash", "the hash check", TAMPER_TEXT],
    ["seal", "the sealing of each piece", SEALED_TEXT],
    ["rekey", "the change of key at the boundary", BOUNDARY_TEXT],
  ]) {
    log(`\nBreaking ${what} on purpose...`);
    const broken = await inChild("BROKEN", ["--broken", guard]);
    const own = broken.problems.find((problem) => problem.includes(watching));
    if (!broken.served) {
      failed = true;
      console.error(
        `THE PROOF PROVES NOTHING: the page never got the broken ${what}, so nothing was tested.`,
      );
    } else if (!own) {
      failed = true;
      console.error(
        `THE PROOF CANNOT FAIL: with ${what} broken, the assertion that watches it ("${watching}") still passed${
          broken.problems.length
            ? ` (other problems: ${broken.problems.join("; ")})`
            : ""
        }.`,
      );
    } else {
      console.log(
        `  with ${what} broken the proof's own test fails, as it must: ${own}`,
      );
    }
  }
  if (failed) process.exit(1);
  console.log(
    "\nProven: a live for backers plays for a backer across the change of key without losing a piece or freezing the picture, shows the calm note to someone without a key, refuses a changed piece before any key touches it, stops a person at the boundary, starts a late backer at the edge, keeps only sealed bytes on the stand-in helper, and the proof fails when the hash check, the sealing or the change of key is broken.",
  );
}

if (process.argv[2] === "--full" || process.argv[2] === "--broken") {
  await childProcess(process.argv[2], process.argv[3]);
} else {
  await main();
}
