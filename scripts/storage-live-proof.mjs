#!/usr/bin/env node
// Proof, in a real browser, that the first slice of live video works end to end (docs/next-version/LIVE-VIDEO.md, step 1).
//
// It drives the REAL test page of the web app (`/live-test`, served by the app's own dev server) in headless Chromium,
// against the stand-in server (scripts/live-standin.mjs, a separate process). Nothing is faked on the page:
//   A  a creator goes live with the test picture with a clock (its own encoder, its own pieces, signed heads);
//   B  a viewer opens the link and plays; how late the picture is is read from the clock burned into it, and from the
//      session's own measure, and printed;
//   C  a late joiner, opened fifteen seconds in, starts near the newest piece, not at the start;
//   D  the stand-in changes one byte of a piece it serves: that piece is REFUSED (counted), the picture still comes
//      from the second server, and the count equals the number of changes the stand-in made;
//   E  the stand-in drops one head, so a number is skipped: the next head is REFUSED (counted) and the viewer asks for
//      the stream again and goes on;
//   F  "Back to live" brings a paused viewer back to the edge;
//   G  with ONE server and that server lying, nothing it sent is shown, and the page says it cannot read the live;
//   H  ending the live ends it for the viewer;
//   H2 ending a live a person watches in the SAME window shows "ended" there (the viewer must not vanish first);
//   I  the camera (Chromium's fake one) goes live too.
// Then it breaks, on purpose and one at a time, the hash check and the head-chain check, and demands that the very
// assertion that watches each guard (D's "refused and counted", E's "skipped head number refused") FAILS. A broken guard
// that was never served to the browser proves nothing and fails the run; so does any other problem standing in for the
// guard's own.
//
// Run:  NODE_PATH=/opt/node-tools/node_modules:<repo>/node_modules PLAYWRIGHT_CHROMIUM=<chromium> node scripts/storage-live-proof.mjs
// Needs `playwright`, a Chromium it can launch with WebCodecs (a secure origin: the dev server is on 127.0.0.1), and the
// web app's dependencies installed. About four minutes. The full run and each broken-guard run are separate child
// processes (`--full`, `--broken <guard>`), because one process that started them all ran out of memory.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  creatorNumbers,
  goLive,
  openPage,
  median,
  percentile,
  sleep,
  startBrowser,
  startStandin,
  startWeb,
  until,
  watchNumbers,
} from "./storage-live-lib.mjs";

const log = (...parts) => console.log(...parts);

/** Opens a viewer on `link` (with the helpers `only` instead of the link's, when given) and waits for the first piece. */
async function openViewer(
  browser,
  link,
  { only = null, firstPiece = true } = {},
) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const url = new URL(link);
  if (only) url.searchParams.set("helper", only);
  await openPage(page, url.toString());
  if (firstPiece) {
    await until(
      "the first piece",
      async () => (await watchNumbers(page)).received >= 1,
      40_000,
    );
  }
  return { page, errors };
}

/** Plays from the start (A, B) and reports. */
async function runCreatorAndViewer(web, browser, results, { helpers }) {
  const creator = await browser.newPage();
  const creatorErrors = [];
  creator.on("pageerror", (error) => creatorErrors.push(String(error)));
  results.link = await goLive(creator, web, { helpers });
  results.creatorErrors = creatorErrors;
  results.B = await openViewer(browser, results.link);
  await until(
    "a played picture",
    async () => {
      const n = await watchNumbers(results.B.page);
      return n.received >= 4 && n.video.time > 2 && n.status === "live"
        ? n
        : false;
    },
    40_000,
  );
  return creator;
}

/** The viewer's numbers once `done` holds of them, or as they were when `ms` ran out: what it did is for the checks to judge. */
async function lastSeen(page, done, ms) {
  const end = Date.now() + ms;
  for (;;) {
    const n = await watchNumbers(page);
    if (done(n) || Date.now() > end) return n;
    await sleep(250);
  }
}

/** D: a byte changed by a server that is asked first. */
async function flipScenario(standin, browser, results, link) {
  const before = await standin.control("");
  // The stand-in lies to the name "localhost" only. The watcher already playing asks "127.0.0.1" first and is never lied
  // to; this one asks "localhost" first.
  await standin.control("flip=1&only=localhost");
  results.D = await openViewer(browser, link, {
    only: standin.reversed,
    firstPiece: false,
  });
  // The first piece asked of the first server comes back changed. What follows is judged by `checkFlip`: wait for the
  // viewer to have pieces (or give up waiting), and look at what it did about the change.
  results.D.numbers = await lastSeen(
    results.D.page,
    (n) =>
      n.received >= 3 || n.status === "trouble" || n.status === "player-failed",
    25_000,
  );
  await sleep(1500);
  results.D.later = await watchNumbers(results.D.page);
  results.D.flippedByStandin =
    (await standin.control("")).flipped - before.flipped;
}

/** E: a head dropped by the server. */
async function skipScenario(standin, results) {
  const page = results.B.page;
  const before = await watchNumbers(page);
  await standin.control("skip=1");
  results.E = { before };
  // The viewer asks for the stream again and goes on: three more pieces. What it did about the missing number is
  // judged by `checkSkip`.
  results.E.later = await lastSeen(
    page,
    (n) => n.received >= before.received + 3,
    25_000,
  );
  results.E.after = results.E.later;
  results.E.droppedByStandin = (await standin.control("")).skipped;
}

/** The words of the assertion that watches each guard: a broken guard must fail THIS one, not just any. */
const FLIP_GUARD_TEXT = "a changed byte should be refused and counted";
const SKIP_GUARD_TEXT = "a skipped head number should be refused and counted";

function checkFlip(results) {
  const problems = [];
  const expect = (ok, text) => ok || problems.push(text);
  const d = results.D;
  expect(
    d.numbers.refused >= 1,
    `${FLIP_GUARD_TEXT}, refused was ${d.numbers.refused}`,
  );
  expect(
    d.later.refused === d.flippedByStandin,
    `refused (${d.later.refused}) should equal the changes the stand-in made (${d.flippedByStandin})`,
  );
  expect(
    d.later.received >= 3,
    `the picture should still come from the second server, received ${d.later.received}`,
  );
  expect(
    d.later.status === "live",
    `the live should still be live for D, it is ${d.later.status}`,
  );
  expect(
    d.later.video.error === null,
    `the player should not have failed: ${d.later.video.error}`,
  );
  return problems;
}

function checkSkip(results) {
  const problems = [];
  const expect = (ok, text) => ok || problems.push(text);
  const e = results.E;
  expect(
    e.after.headsRefused >= 1,
    `${SKIP_GUARD_TEXT}, it was ${e.after.headsRefused}`,
  );
  expect(
    e.droppedByStandin === 1,
    `the stand-in should have dropped one head, dropped ${e.droppedByStandin}`,
  );
  expect(
    e.later.status === "live",
    `the viewer should go on after the skip, it is ${e.later.status}`,
  );
  expect(
    e.later.refused === e.before.refused,
    "no piece should have been refused for a skipped head",
  );
  return problems;
}

async function fullProof(browser) {
  const problems = [];
  const expect = (ok, text) => ok || problems.push(text);
  const results = {};
  const standin = await startStandin();
  const web = await startWeb();
  try {
    log("A, B: a creator goes live, a viewer plays");
    const creator = await runCreatorAndViewer(web, browser, results, {
      helpers: standin.twoNames,
    });
    const b = results.B.page;
    // Seconds behind, read for ten seconds.
    const behind = [];
    const late = [];
    for (let i = 0; i < 20; i++) {
      const n = await watchNumbers(b);
      if (n.behind !== null) behind.push(n.behind);
      if (n.late !== null) late.push(n.late);
      await sleep(500);
    }
    const nb = await watchNumbers(b);
    expect(
      nb.refused === 0 && nb.headsRefused === 0,
      "an honest server should see nothing refused",
    );
    expect(
      nb.video.time > 5,
      `the picture should be playing, at ${nb.video.time} s`,
    );
    expect(
      late.length >= 5,
      `the clock in the picture should be read, read ${late.length} times`,
    );
    results.delay = {
      pictureLateMedianSec: median(late),
      pictureLateP90Sec: percentile(late, 90),
      behindNewestPieceMedianSec: median(behind),
    };
    log(
      "  seconds behind (clock in the picture): median",
      results.delay.pictureLateMedianSec?.toFixed(2),
      "p90",
      results.delay.pictureLateP90Sec?.toFixed(2),
    );
    log(
      "  seconds behind the newest piece the head names (session's own measure): median",
      results.delay.behindNewestPieceMedianSec?.toFixed(2),
    );
    expect(
      results.delay.pictureLateMedianSec !== null &&
        results.delay.pictureLateMedianSec < 12,
      `the picture is far too late: ${results.delay.pictureLateMedianSec}`,
    );

    log("C: a late joiner starts at the edge");
    await until(
      "fifteen pieces sent",
      async () => (await creatorNumbers(creator)).sent.pieces >= 15,
      40_000,
    );
    const c = await openViewer(browser, results.link);
    const nc = await until(
      "a late joiner's picture",
      async () => {
        const n = await watchNumbers(c.page);
        return n.received >= 2 && n.video.time > 0 ? n : false;
      },
      30_000,
    );
    results.C = nc;
    expect(
      nc.first >= 12,
      `a late joiner should start near the newest piece, started at piece ${nc.first}`,
    );
    expect(
      nc.first >= nc.newestAtJoin - 1,
      `it should hold the newest two: started ${nc.first}, newest ${nc.newestAtJoin}`,
    );
    log(
      "  joined when the newest piece was",
      nc.newestAtJoin,
      "and started at piece",
      nc.first,
    );
    await c.page.close();

    log("D: a changed byte is refused");
    await flipScenario(standin, browser, results, results.link);
    problems.push(...checkFlip(results));
    log(
      "  refused",
      results.D.later.refused,
      "of",
      results.D.flippedByStandin,
      "changed; pieces received",
      results.D.later.received,
    );
    await results.D.page.close();
    await standin.control("flip=0&only=");

    log("E: a skipped head number is refused");
    await skipScenario(standin, results);
    problems.push(...checkSkip(results));
    log(
      "  heads refused",
      results.E.after.headsRefused,
      "; pieces after:",
      results.E.later.received - results.E.before.received,
      "more",
    );

    log("F: back to live");
    await b.evaluate(() =>
      document.querySelector("[data-testid=live-video]").pause(),
    );
    await sleep(4000);
    const paused = await watchNumbers(b);
    await b.locator("[data-testid=live-back]").click();
    const back = await until(
      "a picture back at the edge",
      async () => {
        const n = await watchNumbers(b);
        return n.behind !== null &&
          n.behind < paused.behind - 2 &&
          !n.video.paused
          ? n
          : false;
      },
      20_000,
    );
    results.F = { pausedBehind: paused.behind, backBehind: back.behind };
    log(
      "  behind when paused",
      paused.behind?.toFixed(1),
      "s; after Back to live",
      back.behind?.toFixed(1),
      "s",
    );

    log("G: one server, and it lies");
    await standin.control("flip=2&only=localhost");
    const g = await openViewer(browser, results.link, {
      only: standin.localhostAlone,
      firstPiece: false,
    });
    const ng = await until(
      "trouble",
      async () => {
        const n = await watchNumbers(g.page);
        return n.status === "trouble" ? n : false;
      },
      30_000,
    );
    results.G = ng;
    expect(ng.refused >= 1, "the lying server's bytes should be refused");
    expect(
      ng.received === 0,
      `nothing from a lying server may be shown, received ${ng.received}`,
    );
    await g.page.close();
    await standin.control("flip=0&only=");

    log("H: the end");
    await creator.locator("[data-testid=live-end]").click();
    await until(
      "the live to end for the viewer",
      async () => (await watchNumbers(b)).status === "ended",
      20_000,
    );
    expect(
      (await creatorNumbers(creator)).words.includes("ended"),
      "the creator should be told the live ended",
    );

    log("H2: ending a live watched in the same window");
    await creator.reload();
    await goLive(creator, web, { helpers: standin.twoNames });
    await creator.locator("[data-testid=live-watch-here]").click();
    await until(
      "the viewer in the creator's window to get a piece",
      async () => (await watchNumbers(creator)).received >= 1,
      40_000,
    );
    await creator.locator("[data-testid=live-end]").click();
    await until(
      "the viewer in the creator's window to say the live ended",
      async () => (await watchNumbers(creator)).status === "ended",
      20_000,
    );
    expect(
      (await creatorNumbers(creator)).words.includes("ended"),
      "the creator should be told the live ended",
    );

    log("I: the camera");
    await creator.reload();
    const cameraLink = await goLive(creator, web, {
      helpers: standin.twoNames,
      source: "camera",
    });
    const cam = await openViewer(browser, cameraLink);
    const ncam = await until(
      "the camera picture",
      async () => {
        const n = await watchNumbers(cam.page);
        return n.received >= 3 && n.video.time > 1 && n.video.width > 0
          ? n
          : false;
      },
      40_000,
    );
    results.I = ncam;
    log(
      "  camera live: pieces received",
      ncam.received,
      "picture",
      ncam.video.width,
      "wide",
    );
    await creator.locator("[data-testid=live-end]").click();
    // Pages that are done are closed before the guards are broken: each of those runs starts a browser tab of its own.
    for (const page of [creator, results.B.page, cam.page]) await page.close();

    for (const [name, errors] of [
      ["creator", results.creatorErrors],
      ["viewer", results.B.errors],
    ]) {
      expect(errors.length === 0, `the ${name} page raised errors: ${errors}`);
    }
  } finally {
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
  try {
    const creator = await runCreatorAndViewer(web, browser, results, {
      helpers: standin.twoNames,
    });
    if (guard === "hash") {
      await flipScenario(standin, browser, results, results.link);
      problems.push(...checkFlip(results));
    } else {
      await skipScenario(standin, results);
      problems.push(...checkSkip(results));
    }
    await creator.close();
    served = web.faultServed;
  } finally {
    web.stop();
    standin.stop();
  }
  return { problems, served };
}

/**
 * Each part of the proof runs in a process of its own (`--full`, `--broken <guard>`): each starts a dev server and a
 * browser, and one process that made them all one after another ran out of memory. A child prints one line, `<NAME> {json}`.
 */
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

/** The numbers the proof prints about what it saw. */
function summary(results) {
  return {
    delay: results.delay,
    C: results.C && {
      first: results.C.first,
      newestAtJoin: results.C.newestAtJoin,
    },
    D: results.D && {
      refused: results.D.later.refused,
      received: results.D.later.received,
      changed: results.D.flippedByStandin,
    },
    E: results.E && {
      headsRefused: results.E.after.headsRefused,
      droppedByStandin: results.E.droppedByStandin,
    },
    F: results.F,
    G: results.G && {
      refused: results.G.refused,
      received: results.G.received,
      status: results.G.status,
    },
  };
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
      "\nThe live works end to end. Now the guards are broken, one at a time.",
    );
  }
  for (const [guard, what, watching] of [
    ["hash", "the hash check", FLIP_GUARD_TEXT],
    ["chain", "the head-chain check", SKIP_GUARD_TEXT],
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
    "\nProven: live goes out, plays, starts a late joiner at the edge, refuses a changed byte and a skipped head, and the proof fails when either guard is broken.",
  );
}

if (process.argv[2] === "--full" || process.argv[2] === "--broken") {
  await childProcess(process.argv[2], process.argv[3]);
} else {
  await main();
}
