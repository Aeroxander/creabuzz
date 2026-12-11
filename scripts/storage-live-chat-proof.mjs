#!/usr/bin/env node
// Proof, against a REAL relay process (Postgres, Redis, the built web app served by the relay itself, headless Chromium),
// that chat beside a live video works (docs/next-version/LIVE-VIDEO.md, 3.3 and step 3).
//
// A closed community of people; one PRIVATE room made by the creator (so "who may write" is the room's own rule, the same
// one every room has); the creator goes live on the server with that room as the chat. Then, in real windows:
//
//   1. B (a member of the room) types; A (the creator) sees it at once.
//   2. A types; B sees it only when B's PICTURE reaches the moment A typed it, not before. The clock burned into the
//      picture says which moment that is.
//   3. B pauses for 10 seconds; A types three times meanwhile; B's chat shows nothing new while paused, then catches up
//      with the picture, never ahead of it. A second pause ends with "Back to live", which shows what was held.
//   4. C (a member) joins late: sees what its picture has passed, holds what is ahead of it.
//   5. D (in the community, NOT in the room) can watch but cannot send: the page says so, and the server refuses a
//      message from D when asked directly.
//   6. A moderator (an admin of the room, the people the server lets remove someone else's message) removes one with the
//      room's own Remove, and it goes from every window.
//   7. A busy room: after 110 other records are in the room, a late joiner (E) is given only the room's last 100 records,
//      so none of the live's earlier chat is there (the limit LIVE-VIDEO.md states); what is typed from then on shows.
//
// Throughout, every window runs a watchdog (every 40 ms) that records any message shown with a stream time later than the
// window's own play head. The proof fails if it ever records one.
//
// It must also fail when its guards are broken. With CHAT_PROOF_BREAK=<guard> the proof builds the web app with that one
// guard replaced by one that allows everything, runs, and PASSES ONLY IF the checks that watch that guard fail (and the
// broken code was really served). The guards: hold (the queue that holds a message until the picture reaches it; the run
// stops after the first legs), limit (the page's bound on what a person sends), removed (the room's removals are applied)
// and refused (the page says a reader is not in the room).
//
// Needs: a built web app (`VITE_LIVE_TEST=1 pnpm exec vite build --outDir /tmp/live-dist`, WEB_DIST), a built relay
// (`cargo build -p buzz-relay`), a Postgres and a Redis (LIVE_PROOF_DATABASE_URL, LIVE_PROOF_REDIS_URL), `psql`.
//
// Run:  NODE_PATH=/opt/node-tools/node_modules:<repo>/node_modules PLAYWRIGHT_CHROMIUM=<chromium> WEB_DIST=/tmp/live-dist \
//       LIVE_PROOF_DATABASE_URL=postgres://buzz@127.0.0.1:55432/buzz_live LIVE_PROOF_REDIS_URL=redis://127.0.0.1:56379 \
//       node scripts/storage-live-chat-proof.mjs            (CHAT_PROOF_BREAK=hold for the broken-guard run)
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildWeb,
  median,
  sleep,
  startBrowser,
  until,
  watchNumbers,
} from "./storage-live-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BREAK = process.env.CHAT_PROOF_BREAK ?? null;
const log = (...parts) => console.log(...parts);
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

// A broken run serves a build whose hold queue ignores the play head.
let faultServed = false;
/** The checks that watch each guard: all of them must fail when the guard is broken. */
const WATCHED = {
  hold: [/holds the message/, /so far no window showed/],
  limit: [/the sender's own bound/],
  removed: [/removes a message with the room's own Remove/],
  refused: [/in the community but not in the room can watch/],
};
if (BREAK) {
  if (!WATCHED[BREAK]) throw new Error(`no such guard to break: ${BREAK}`);
  const out = process.env.WEB_DIST_BROKEN ?? "/tmp/live-dist-broken";
  log(`(building the web app with the "${BREAK}" guard broken into ${out})`);
  faultServed = (await buildWeb(out, BREAK)).faultServed;
  process.env.WEB_DIST = out;
}
const { openAs, person, publishAs, seed, startRelay } = await import(
  "./storage-live-relay-lib.mjs"
);
const chatEvents = await import(
  pathToFileURL(
    join(root, "web/src/features/channels/lib/channel-create-events.ts"),
  ).href
);
const { chatTemplate } = await import(
  pathToFileURL(join(root, "packages/creaton-core/src/storage/live-chat.ts"))
    .href
);

/** Thrown to leave the legs early on purpose; the verdict after them still runs. */
class StopHere extends Error {}

// ── what a window shows ────────────────────────────────────────────────────────────────────────────────────────────

/** Records, in the page, when each chat message was first seen and every moment one was shown ahead of the play head. */
async function installWatchdog(page) {
  await page.evaluate(() => {
    window.__ahead = [];
    window.__seen = {};
    window.__maxHeld = 0;
    setInterval(() => {
      const video = document.querySelector("[data-testid=live-video]");
      const playhead = video ? video.currentTime * 1000 : null;
      const late = document.querySelector("[data-testid=live-late]");
      for (const li of document.querySelectorAll(
        "[data-testid=live-chat-message]",
      )) {
        const at = Number(li.dataset.at);
        if (playhead !== null && at > playhead + 50) {
          window.__ahead.push({ id: li.dataset.id, at, playhead });
        }
        if (!window.__seen[li.dataset.id]) {
          window.__seen[li.dataset.id] = {
            wall: Date.now(),
            playhead,
            at,
            late: late ? Number.parseFloat(late.textContent) : null,
          };
        }
      }
      const json = document.querySelector("[data-testid=live-chat-json]");
      try {
        const held = JSON.parse(json?.textContent ?? "{}").held ?? 0;
        if (held > window.__maxHeld) window.__maxHeld = held;
      } catch {
        // The page is between renders.
      }
    }, 40);
  });
}

/** The list now, with the play head at the same instant; and what the watchdog has seen. */
async function chatState(page) {
  return page.evaluate(() => {
    const video = document.querySelector("[data-testid=live-video]");
    const rows = [
      ...document.querySelectorAll("[data-testid=live-chat-message]"),
    ].map((li) => ({
      id: li.dataset.id,
      at: Number(li.dataset.at),
      text: li.querySelector("[data-testid=live-chat-text]")?.textContent,
      name: li.querySelector("[data-testid=live-chat-name]")?.textContent,
    }));
    let json = {};
    try {
      json = JSON.parse(
        document.querySelector("[data-testid=live-chat-json]")?.textContent ??
          "{}",
      );
    } catch {
      json = {};
    }
    return {
      rows,
      playhead: video ? Math.floor(video.currentTime * 1000) : null,
      paused: video ? video.paused : null,
      json,
      ahead: window.__ahead ?? [],
      seen: window.__seen ?? {},
      watched: window.__seen !== undefined,
      maxHeld: window.__maxHeld ?? 0,
      removeButtons: document.querySelectorAll("[data-testid=live-chat-remove]")
        .length,
      refused:
        document.querySelector("[data-testid=live-chat-refused]")
          ?.textContent ?? null,
      hasInput:
        document.querySelector("[data-testid=live-chat-input]") !== null,
      problem:
        document.querySelector("[data-testid=live-chat-problem]")
          ?.textContent ?? "",
    };
  });
}

const rowWith = (state, text) => state.rows.find((r) => r.text === text);

/** Types into the chat box and presses Enter (the keyboard path). Returns the wall time just before the key. */
async function typeAndSend(page, text) {
  const input = page.locator("[data-testid=live-chat-input]");
  await input.fill(text);
  const typedAt = Date.now();
  await input.press("Enter");
  return typedAt;
}

/** Waits until `text` is in the window's list; returns the state then. */
/**
 * The creator's sends, with the page's own limit (6 in 30 seconds) respected: it waits until one more is allowed with a
 * little to spare, so a message the proof means to send is never the one the page itself holds back.
 */
const creatorSends = [];
/** Waits until the creator may send `n` more now. */
async function roomForCreator(n) {
  for (;;) {
    const now = Date.now();
    while (creatorSends.length > 0 && creatorSends[0] < now - 31_000) {
      creatorSends.shift();
    }
    if (creatorSends.length <= 5 - n) return;
    await sleep(500);
  }
}
async function creatorSend(page, text) {
  await roomForCreator(1);
  creatorSends.push(Date.now());
  return typeAndSend(page, text);
}

async function waitForText(page, text, ms = 30_000) {
  return until(
    `"${text}" in a window`,
    async () => {
      const state = await chatState(page);
      const row = rowWith(state, text);
      // With a watchdog in the window, wait until it has noted the message too (it looks every 40 ms).
      return row && (!state.watched || state.seen[row.id]) ? state : false;
    },
    ms,
    40,
  );
}

async function waitPlaying(win, what) {
  return until(
    `${what} to play`,
    async () => {
      const n = await watchNumbers(win.page);
      return n.received >= 4 && n.video.time > 2 && n.status === "live"
        ? n
        : false;
    },
    90_000,
  );
}

// ── main ───────────────────────────────────────────────────────────────────────────────────────────────────────────

async function main() {
  const relay = await startRelay();
  let browser = null;
  const windows = [];
  try {
    const people = {
      creator: person(),
      member: person(),
      late: person(),
      moderator: person(),
      other: person(),
    };
    seed(`127.0.0.1:${relay.port}`, [
      [people.creator.pubkey, "member"],
      [people.member.pubkey, "member"],
      [people.late.pubkey, "member"],
      [people.moderator.pubkey, "admin"],
      [people.other.pubkey, "member"],
    ]);

    // The room: private, made by the creator, with the member and the late joiner in it, and the moderator in it as an admin of the room. `other` is in the
    // community but not in the room.
    const room = crypto.randomUUID();
    const made = await publishAs(
      relay,
      people.creator,
      chatEvents.buildCreateChannelEvent({
        id: room,
        name: "live chat proof",
        visibility: "private",
      }),
    );
    check("the creator makes a private room", made.accepted, made.message);
    for (const [who, role] of [
      [people.member, "member"],
      [people.late, "member"],
      [people.moderator, "admin"],
    ]) {
      const added = await publishAs(
        relay,
        people.creator,
        chatEvents.buildAddMemberEvent({
          channelId: room,
          pubkey: who.pubkey,
          role,
        }),
      );
      if (!added.accepted)
        check("a person is added to the room", false, added.message);
    }

    browser = await startBrowser();
    const open = async (who, url) => {
      const win = await openAs(browser, who, url);
      windows.push(win);
      return win;
    };

    // ── the creator goes live with the room as the chat ──
    const creatorWin = await open(people.creator, `${relay.base}/live-test`);
    const A = creatorWin.page;
    await A.locator("[data-testid=live-transport]").selectOption("server");
    await A.locator("[data-testid=live-source]").selectOption("clock");
    await A.locator(`[data-testid=live-room] option[value="${room}"]`).waitFor({
      state: "attached",
      timeout: 60_000,
    });
    await A.locator("[data-testid=live-room]").selectOption(room);
    await A.locator("[data-testid=live-go]").click();
    const link = await until(
      "the live to start on the server",
      async () => {
        if ((await A.locator("[data-testid=live-link]").count()) > 0) {
          return A.locator("[data-testid=live-link]").inputValue();
        }
        const words = await A.locator(
          "[data-testid=live-creator-state]",
        ).textContent();
        if (/ended|could not|not allowed|already/i.test(words ?? "")) {
          throw new Error(`the live did not start: ${words}`);
        }
        return false;
      },
      90_000,
    );
    check(
      "the creator goes live on the server with the room as the chat, and the link names the room",
      link.includes("via=server") && link.includes(`chat=${room}`),
      link,
    );
    await A.locator("[data-testid=live-chat][data-mode=creator]").waitFor({
      timeout: 30_000,
    });
    await installWatchdog(A);

    // ── B: a member of the room watches ──
    const bWin = await open(people.member, link);
    const B = bWin.page;
    await waitPlaying(bWin, "B's picture");
    await B.locator("[data-testid=live-chat][data-mode=viewer]").waitFor({
      timeout: 30_000,
    });
    await installWatchdog(B);

    // 1. B types; A sees it at once.
    const beforeB = await chatState(B);
    const typedB = await typeAndSend(B, "hello from B");
    const atA = await waitForText(A, "hello from B", 15_000);
    const rowB = rowWith(atA, "hello from B");
    const seenAtA = atA.seen[rowB.id];
    const toA = seenAtA.wall - typedB;
    check(
      "B types: A sees the message at once (no waiting for the picture)",
      toA >= 0 && toA < 3_000,
      `${toA} ms; stream time ${rowB.at} ms`,
    );
    check(
      "the message is tagged with where in the picture B was (B's play head)",
      beforeB.playhead !== null && Math.abs(rowB.at - beforeB.playhead) < 2_500,
      `tag ${rowB.at} ms, B's play head just before ${beforeB.playhead} ms`,
    );
    const ownB = await waitForText(B, "hello from B", 15_000);
    check(
      "B sees its own message too, once its picture is there (it was typed at B's own play head)",
      ownB.seen[rowB.id].playhead >= rowB.at - 50,
      `play head ${ownB.seen[rowB.id].playhead} ms`,
    );

    // 2. A types; B sees it when B's picture gets there, not before.
    await sleep(1_500);
    const typedA = await creatorSend(A, "hello from A");
    const atB = await waitForText(B, "hello from A", 30_000);
    const rowA = rowWith(atB, "hello from A");
    const firstB = atB.seen[rowA.id];
    const heldFor = firstB.wall - typedA;
    const pictureLate = firstB.late;
    log(
      `      A's message: tag ${rowA.at} ms; B showed it ${heldFor} ms after it was typed, at play head ${firstB.playhead} ms; the picture was ${pictureLate} s late`,
    );
    check(
      "A types: B holds the message (it had arrived, and was not shown) until its picture reaches that moment",
      atB.maxHeld >= 1 && heldFor > 1_000,
      `most held at once ${atB.maxHeld}; shown ${heldFor} ms after typing`,
    );
    check(
      "B shows it at the moment of the picture where A typed it: the play head had reached the tag, and not by much",
      firstB.playhead >= rowA.at - 50 && firstB.playhead - rowA.at < 1_000,
      `play head ${firstB.playhead} ms, tag ${rowA.at} ms`,
    );
    check(
      "by the clock burned into the picture, the delay before B showed it is the picture's own delay (the picture then shows the moment A typed)",
      pictureLate !== null && Math.abs(heldFor / 1000 - pictureLate) < 1.5,
      `shown ${(heldFor / 1000).toFixed(2)} s after typing; picture ${pictureLate} s late`,
    );
    const afterTwo = await chatState(B);
    check(
      "so far no window showed a message ahead of its own picture",
      afterTwo.ahead.length === 0 && (await chatState(A)).ahead.length === 0,
      JSON.stringify(afterTwo.ahead.slice(0, 3)),
    );

    // A broken hold queue is judged here: what watches it has had its chance.
    if (BREAK === "hold") throw new StopHere();

    // 3. B pauses for ten seconds; A types three times; B catches up with the picture, not ahead of it.
    const beforePause = await chatState(B);
    await B.evaluate(() =>
      document.querySelector("[data-testid=live-video]").pause(),
    );
    const pausedAt = Date.now();
    const pausedPlayhead = (await chatState(B)).playhead;
    const typed = [];
    for (const [text, at] of [
      ["while paused 1", 1_000],
      ["while paused 2", 4_500],
      ["while paused 3", 8_000],
    ]) {
      await sleep(Math.max(0, pausedAt + at - Date.now()));
      typed.push({ text, wall: await creatorSend(A, text) });
    }
    await sleep(Math.max(0, pausedAt + 10_000 - Date.now()));
    const duringPause = await chatState(B);
    check(
      "B paused for 10 s: its chat shows nothing new (the three messages arrived and are held)",
      duringPause.rows.length === beforePause.rows.length &&
        duringPause.json.held >= 3 &&
        duringPause.paused === true,
      `${duringPause.rows.length} shown (was ${beforePause.rows.length}), held ${duringPause.json.held}, play head ${duringPause.playhead} ms (paused at ${pausedPlayhead} ms)`,
    );
    await B.evaluate(() =>
      document.querySelector("[data-testid=live-video]").play(),
    );
    const resumedAt = Date.now();
    const caught = await until(
      "the held messages after B resumes",
      async () => {
        const state = await chatState(B);
        // Wait until the watchdog (which looks every 40 ms) has noted each one as well.
        return typed.every((m) => {
          const row = rowWith(state, m.text);
          return row && state.seen[row.id];
        })
          ? state
          : false;
      },
      60_000,
      100,
    );
    const shownAt = typed.map((m) => {
      const row = rowWith(caught, m.text);
      return { text: m.text, tag: row.at, ...caught.seen[row.id] };
    });
    log(
      `      after resuming: ${shownAt.map((s) => `"${s.text}" tag ${s.at} shown at play head ${s.playhead}`).join("; ")}`,
    );
    check(
      "after B resumes the chat catches up with the picture: each message shown only as the play head reaches it, in order",
      shownAt.every((s) => s.playhead >= s.at - 50) &&
        shownAt.every((s, i) => i === 0 || s.at >= shownAt[i - 1].at) &&
        shownAt.every((s, i) => i === 0 || s.wall >= shownAt[i - 1].wall),
      `shown ${shownAt.map((s) => s.wall - resumedAt).join(", ")} ms after resuming`,
    );
    // Back to live: a second pause, then the jump shows what was held.
    await B.evaluate(() =>
      document.querySelector("[data-testid=live-video]").pause(),
    );
    const second = [];
    for (const text of ["held for the jump 1", "held for the jump 2"]) {
      second.push(await creatorSend(A, text));
      await sleep(1_500);
    }
    await sleep(2_500);
    const heldState = await chatState(B);
    check(
      "a paused B holds what A types next, and shows none of it",
      !rowWith(heldState, "held for the jump 1") &&
        !rowWith(heldState, "held for the jump 2") &&
        heldState.json.held >= 2,
      `held ${heldState.json.held}`,
    );
    await B.locator("[data-testid=live-back]").click();
    const jumped = await until(
      "Back to live to show the held messages",
      async () => {
        const state = await chatState(B);
        return rowWith(state, "held for the jump 1") &&
          rowWith(state, "held for the jump 2")
          ? state
          : false;
      },
      30_000,
      100,
    );
    check(
      "Back to live releases the held messages: the play head jumped past them",
      jumped.json.held === 0 &&
        jumped.playhead >= rowWith(jumped, "held for the jump 2").at - 50,
      `play head ${jumped.playhead} ms, held ${jumped.json.held}`,
    );
    const bAhead = (await chatState(B)).ahead;
    check(
      "through the pauses and the jump, B never showed a message ahead of its own picture (watchdog, every 40 ms)",
      bAhead.length === 0,
      JSON.stringify(bAhead.slice(0, 3)),
    );

    // 4. C joins late.
    await roomForCreator(1);
    const typedWhileOpening = (async () => {
      await sleep(1_000);
      return creatorSend(A, "typed as C joins");
    })();
    const cWin = await open(people.late, link);
    const C = cWin.page;
    await typedWhileOpening;
    await waitPlaying(cWin, "C's picture");
    await C.locator("[data-testid=live-chat][data-mode=viewer]").waitFor({
      timeout: 30_000,
    });
    await installWatchdog(C);
    await sleep(2_500);
    const everything = (await chatState(A)).rows;
    const cState = await chatState(C);
    const expectedShown = everything
      .filter((m) => m.at <= cState.playhead)
      .map((m) => m.text)
      .sort();
    const cShown = cState.rows.map((m) => m.text).sort();
    check(
      "a late joiner's chat has exactly what its picture has passed: the history before its play head, none after it",
      JSON.stringify(cShown) === JSON.stringify(expectedShown) &&
        cShown.length > 0,
      `${cShown.length} of the room's ${everything.length} messages shown, play head ${cState.playhead} ms`,
    );
    const lateOne = await waitForText(C, "typed as C joins", 30_000);
    const lateRow = rowWith(lateOne, "typed as C joins");
    check(
      "a message typed as C joined is shown only once C's picture has reached it",
      lateOne.seen[lateRow.id].playhead >= lateRow.at - 50,
      `tag ${lateRow.at} ms, shown at play head ${lateOne.seen[lateRow.id].playhead} ms; held at some moment: ${lateOne.maxHeld >= 1}`,
    );
    check(
      "a late joiner never showed a message ahead of its picture, and keeps within the bound on what it shows",
      (await chatState(C)).ahead.length === 0 && cState.json.shown <= 100,
      JSON.stringify((await chatState(C)).ahead.slice(0, 3)),
    );

    // 5. D is in the community but not in the room.
    const dWin = await open(people.other, link);
    const D = dWin.page;
    await waitPlaying(dWin, "D's picture");
    const dState = await until(
      "D's chat to settle",
      async () => {
        const state = await chatState(D);
        return state.refused !== null || state.hasInput ? state : false;
      },
      30_000,
    );
    const refusedWords = dState.refused;
    let sentAnyway = null;
    if (dState.hasInput) {
      // A box that is there but cannot be typed in is a box the page should not have shown; do not wait long for it.
      await D.locator("[data-testid=live-chat-input]")
        .fill("D tries to write", { timeout: 3_000 })
        .then(() => D.locator("[data-testid=live-chat-input]").press("Enter"))
        .catch(() => {});
      await sleep(3_000);
      sentAnyway = await chatState(D);
    }
    check(
      "a person who is in the community but not in the room can watch, and the page says they cannot use the chat; there is no box to write in",
      refusedWords !== null &&
        /not in this room/i.test(refusedWords) &&
        !dState.hasInput &&
        dState.rows.length === 0,
      refusedWords ?? `input present; after trying: "${sentAnyway?.problem}"`,
    );
    const directly = await publishAs(
      relay,
      people.other,
      chatTemplate({
        room,
        session: new URL(link).searchParams.get("watch"),
        atMs: 1000,
        text: "D, directly",
      }),
    );
    check(
      "and the server refuses their message when it is sent anyway (not a member of the room)",
      directly.accepted === false &&
        /not a channel member/i.test(directly.message),
      directly.message,
    );
    await sleep(1_000);
    check(
      "nothing from D reached the creator's chat",
      !(await chatState(A)).rows.some((r) => /^D[ ,]/.test(r.text ?? "")),
    );

    // 6. A moderator removes a message.
    const mWin = await open(people.moderator, link);
    const M = mWin.page;
    await waitPlaying(mWin, "the moderator's picture");
    const mState = await until(
      "the moderator's chat to list messages with a Remove button",
      async () => {
        const state = await chatState(M);
        return rowWith(state, "hello from B") && state.removeButtons > 0
          ? state
          : false;
      },
      60_000,
    );
    check(
      "a moderator's chat offers Remove on messages; an ordinary member's does not",
      mState.removeButtons >= 1 && (await chatState(B)).removeButtons === 0,
      `${mState.removeButtons} buttons`,
    );
    await M.locator("[data-testid=live-chat-message]", {
      hasText: "hello from B",
    })
      .locator("[data-testid=live-chat-remove]")
      .click();
    const goneEverywhere = async (page) =>
      until(
        "the removed message to leave a window",
        async () => !rowWith(await chatState(page), "hello from B"),
        20_000,
        100,
      );
    const removedAt = Date.now();
    let removedEverywhere = true;
    try {
      await Promise.all([M, A, B, C].map(goneEverywhere));
    } catch {
      removedEverywhere = false;
    }
    check(
      "the moderator removes a message with the room's own Remove, and it leaves every window",
      removedEverywhere,
      `${Date.now() - removedAt} ms`,
    );

    // The sender's own bound: a second message sent at once is held back by the page, which says so and keeps the words.
    await creatorSend(A, "first of two");
    await waitForText(A, "first of two", 15_000);
    const box = A.locator("[data-testid=live-chat-input]");
    await until(
      "the box to empty after the first",
      async () => (await box.inputValue()) === "",
      5_000,
      20,
    );
    await box.fill("second at once");
    await box.press("Enter");
    const heldBack = await until(
      "the page to say it held the second message back",
      async () => {
        const state = await chatState(A);
        return state.problem.trim() !== "" ? state.problem : false;
      },
      10_000,
      100,
    ).catch(() => "(the page never said it held the message back)");
    await sleep(1_500);
    check(
      "the sender's own bound: a second message sent at once is held back, the page says to wait, and the words stay in the box",
      /moment/i.test(heldBack) &&
        (await box.inputValue()) === "second at once" &&
        !rowWith(await chatState(A), "second at once"),
      heldBack,
    );

    // 7. A busy room. A late joiner is given the room's last 100 records (the room's own history-then-live request), and
    // those are shared with everything else in the room, so in a busy room the live's earlier chat is not among them.
    // This leg shows the limit as it is (LIVE-VIDEO.md says it plainly); it does not claim the chat survives it.
    const earlier = (await chatState(A)).rows.map((r) => r.text);
    let chatter = 0;
    for (let i = 0; i < 110; i++) {
      const sent = await publishAs(relay, people.moderator, {
        kind: 9,
        tags: [["h", room]],
        content: `room chatter ${i}`,
      });
      if (sent.accepted) chatter++;
    }
    const eWin = await open(people.late, link);
    const E = eWin.page;
    await waitPlaying(eWin, "E's picture");
    await E.locator("[data-testid=live-chat][data-mode=viewer]").waitFor({
      timeout: 30_000,
    });
    await installWatchdog(E);
    await sleep(3_000);
    const eEarlier = (await chatState(E)).rows.filter((r) =>
      earlier.includes(r.text),
    ).length;
    await creatorSend(A, "after the busy room");
    const eAfter = await waitForText(E, "after the busy room", 30_000);
    check(
      "in a room with 110 other records, a late joiner is given only the room's last 100: none of the live's earlier chat is there, and what is typed from then on shows",
      chatter === 110 &&
        earlier.length >= 5 &&
        eEarlier === 0 &&
        rowWith(eAfter, "after the busy room") !== undefined &&
        eAfter.ahead.length === 0,
      `${eEarlier} of the live's ${earlier.length} earlier messages shown after ${chatter} other records; the new one shown`,
    );

    // Ending the live.
    await A.locator("[data-testid=live-end]").click();
    await until(
      "the live to end",
      async () =>
        /ended/i.test(
          (await A.locator("[data-testid=live-creator-state]").textContent()) ??
            "",
        ),
      60_000,
    );
    const errors = windows.flatMap((w) => w.errors);
    check(
      "no page threw an error",
      errors.length === 0,
      errors.join(" | ").slice(0, 300),
    );
    const medianHeld = median([heldFor]);
    log(
      `\nnumbers: B to A ${toA} ms; A to B shown after ${medianHeld} ms (picture ${pictureLate} s late)`,
    );
  } catch (error) {
    // A run that stops on purpose (a broken guard already judged) goes on to its verdict below.
    if (!(error instanceof StopHere)) {
      check("the proof ran to its end", false, String(error?.stack ?? error));
      log(relay.output().slice(-2500));
    }
  } finally {
    for (const win of windows) await win.context.close().catch(() => {});
    await browser?.close().catch(() => {});
    relay.stop();
  }
  const failed = results.filter((r) => !r.ok);
  if (BREAK) {
    // The verdict of a run with a guard broken: every check that watches the guard failed, and the break was served.
    const missed = WATCHED[BREAK].filter(
      (pattern) => !failed.some((r) => pattern.test(r.name)),
    );
    log("");
    if (!faultServed) {
      log("FAIL  the broken code was never served to a browser");
      process.exitCode = 1;
    } else if (missed.length > 0) {
      log(
        `FAIL  the "${BREAK}" guard was broken and no check noticed: ${missed.join(", ")}`,
      );
      process.exitCode = 1;
    } else {
      log(
        `BROKEN GUARD CAUGHT: with the "${BREAK}" guard broken, ${failed.length} check(s) failed, among them every one that watches it`,
      );
    }
    return;
  }
  log(`\n${results.length - failed.length} of ${results.length} checks passed`);
  if (failed.length > 0) {
    log(`FAILED: ${failed.map((f) => f.name).join("; ")}`);
    process.exitCode = 1;
  }
}

await main();
