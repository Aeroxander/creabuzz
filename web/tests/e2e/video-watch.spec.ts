import { expect, type Page, test } from "@playwright/test";
import {
  buildKeyBox,
  openKeyBoxRecord,
  parseKeyBox,
  readingPublicKey,
} from "@creaton/core/storage/key-box.ts";
import { hexOf } from "@creaton/core/storage/seal-lock.ts";
import { hashOf } from "@creaton/core/storage/video-list.ts";
import { finalizeEvent, getPublicKey } from "nostr-tools/pure";

import { boxRecordTemplate } from "../../src/features/video/lib/box-record";
import { deriveBackupKey } from "../../src/features/video/lib/backup-key";
import { PrivateKeys } from "../../src/features/video/lib/private-keys";
import { deriveReadingSecret } from "../../src/features/video/lib/reading-key";
import { expectAccessible } from "../helpers/a11y";
import { createMediaStore, type StoredMedia } from "../helpers/media-store";
import { createMockRelay } from "./mock-relay";
import {
  CLIP,
  expectFramesAdvancing,
  key,
  makePrivate,
  ME,
  ME_NSEC,
  myPosts,
  open,
  ORIGIN,
  OTHER_NSEC,
  pickVideo,
  players,
  prepareVideoPost,
} from "./video-page";

/**
 * Letting people watch a private video, on stand-ins for the community's server and file store (no chain, no money):
 * a person who opens a private video they cannot watch is findable; its creator picks them from the people they
 * follow; the person then plays all of it. Taking someone off closes the creator's next private videos to them and
 * leaves the ones they could already watch. A server that lies about the file that holds the keys, and a key that does
 * not open the video, are refused and never play more than the free opening. An old public video is unchanged.
 *
 * The 6-second clip is cut in pieces of about 4 seconds: an opening of 4 seconds is one piece.
 */

test.setTimeout(420_000);

const SAM = getPublicKey(key(OTHER_NSEC));
const SAM_READING = deriveReadingSecret(key(OTHER_NSEC));
const LOCKED = "This video is private. The creator can let you watch.";
const KEPT_BY_SAM = `creaton.private-video.keys.${SAM}`;

const recordsOf = (relay: ReturnType<typeof createMockRelay>, name: string) =>
  relay.events.filter(
    (e) =>
      e.kind === 30078 && e.tags.some((t) => t[0] === "d" && t[1] === name),
  );

/** A box on the server, as a viewer reads it, by the hash a record names. */
function boxNamedBy(
  store: ReturnType<typeof createMediaStore>,
  record: { tags: string[][] },
) {
  const hash = record.tags.find((t) => t[0] === "x")?.[1] ?? "";
  const box = parseKeyBox(new Uint8Array(store.files.get(hash)?.body ?? []));
  if (!box) throw new Error("the record names a file that is not a box");
  return box;
}

/** Sam, whom the creator follows, with a name the sheet can show. */
function seedSam(relay: ReturnType<typeof createMockRelay>) {
  relay.seed(
    finalizeEvent(
      {
        kind: 0,
        created_at: 1_700_000_000,
        tags: [],
        content: JSON.stringify({ name: "Sam" }),
      },
      key(OTHER_NSEC),
    ),
  );
  relay.seed(
    finalizeEvent(
      { kind: 3, created_at: 1_700_000_000, tags: [["p", SAM]], content: "" },
      key(ME_NSEC),
    ),
  );
}

/** A box for `period` naming Sam's reading key and holding `periodKey`, put on the server and named by a record. */
async function putBox(
  relay: ReturnType<typeof createMockRelay>,
  store: ReturnType<typeof createMediaStore>,
  period: number,
  periodKey: Uint8Array,
) {
  const bytes = await buildKeyBox({
    plan: ME,
    period,
    periodKey,
    readers: [readingPublicKey(SAM_READING)],
  });
  const hash = hashOf(bytes);
  store.files.set(hash, {
    hash,
    type: "application/octet-stream",
    body: Buffer.from(bytes),
  } satisfies StoredMedia);
  relay.seed(
    finalizeEvent(
      boxRecordTemplate({
        period,
        part: { hash, bytes: bytes.length },
        at: Math.floor(Date.now() / 1000),
      }),
      key(ME_NSEC),
    ),
  );
  return hash;
}

/** Posts one private video from the creator's page, with a free opening of 4 seconds, and waits for the post. */
async function postPrivate(
  page: Page,
  relay: ReturnType<typeof createMockRelay>,
  words: string,
  count: number,
) {
  const composer = page.getByTestId("social-composer");
  await composer.getByTestId("social-composer-input").fill(words);
  await makePrivate(composer, 4);
  await pickVideo(page, CLIP);
  await expect(composer.getByRole("status")).toContainText(
    "Your private video is ready.",
    { timeout: 150_000 },
  );
  await composer.getByTestId("social-composer-submit").click();
  await expect.poll(() => myPosts(relay).length).toBe(count);
}

/** The creator lets Sam watch, from the sheet, by picking him among the people they follow. */
async function letSamWatch(page: Page, postText: string) {
  const post = page.getByTestId("social-post").filter({ hasText: postText });
  await post.scrollIntoViewIfNeeded();
  const open = post.getByRole("button", { name: "Let people watch" });
  await expect(open).toBeVisible({ timeout: 60_000 });
  await open.click();
  const sheet = page.getByTestId("watch-sheet");
  await expect(sheet).toBeVisible();
  await sheet
    .getByTestId("person-search-result")
    .filter({ hasText: "Sam" })
    .click();
  await expect(sheet.getByTestId("watch-sheet-status")).toContainText(
    "Sam can watch your private videos now.",
    { timeout: 60_000 },
  );
  return sheet;
}

test("a person who cannot watch is found by the creator, let in from the people they follow, and plays all of it", async ({
  browser,
}) => {
  const relay = createMockRelay();
  const store = createMediaStore(ORIGIN);
  seedSam(relay);
  const creatorContext = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  const samContext = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  try {
    const creator = await creatorContext.newPage();
    await open(creator, { share: { relay, store } });
    await postPrivate(creator, relay, "Just for friends", 1);

    // Sam opens it: the opening, then one calm sentence, and the creator can now find him.
    const sam = await samContext.newPage();
    await open(sam, { share: { relay, store }, nsec: OTHER_NSEC });
    const asSam = sam
      .getByTestId("social-post")
      .filter({ hasText: "Just for friends" });
    await asSam.scrollIntoViewIfNeeded();
    await expect(asSam.getByTestId("post-video-private-words")).toHaveText(
      LOCKED,
      { timeout: 90_000 },
    );
    await expect
      .poll(
        () =>
          recordsOf(relay, "creaton-reading-key").filter(
            (e) => e.pubkey === SAM,
          ).length,
      )
      .toBe(1);
    // The record holds a public key only, and it is not the account's own.
    const record = recordsOf(relay, "creaton-reading-key")[0];
    expect(record.content).toMatch(/^[0-9a-f]{64}$/);
    expect(record.content).not.toBe(OTHER_NSEC);
    expect(record.content).not.toBe(SAM);
    expect(record.content).not.toBe(hexOf(SAM_READING));
    expect(record.content).toBe(hexOf(readingPublicKey(SAM_READING)));

    // The creator opens the sheet from their own private video, by keyboard, and picks Sam from the people they follow.
    const mine = creator
      .getByTestId("social-post")
      .filter({ hasText: "Just for friends" });
    await mine.scrollIntoViewIfNeeded();
    const opener = mine.getByRole("button", { name: "Let people watch" });
    await expect(opener).toBeVisible({ timeout: 60_000 });
    await opener.focus();
    await creator.keyboard.press("Enter");
    const sheet = creator.getByTestId("watch-sheet");
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole("heading", { name: "Let people watch" }),
    ).toBeVisible();
    await expect(sheet).toContainText("No one yet.");
    await expect(sheet).toContainText(
      "Videos you have already posted stay open to people you let watch",
    );
    // What a creator must be told before adding anyone.
    await expect(sheet).toContainText("record or share");
    await expect(sheet).toContainText("find out who is on this list");
    await expect(sheet.getByTestId("watch-sheet-kept-here")).toContainText(
      "kept only in this browser",
    );
    await sheet
      .getByTestId("person-search-result")
      .filter({ hasText: "Sam" })
      .click();
    await expect(sheet.getByTestId("watch-sheet-status")).toContainText(
      "Sam can watch your private videos now.",
      { timeout: 60_000 },
    );
    await expect(sheet.getByTestId("watch-sheet-person")).toHaveCount(1);
    await expect(sheet.getByTestId("watch-sheet-person")).toContainText("Sam");
    await expectAccessible(creator, "the Let people watch sheet");

    // What went to the server: one ordinary file, and one signed record that names it by hash and length.
    const boxRecords = recordsOf(relay, "creaton-key-box:1");
    expect(boxRecords).toHaveLength(1);
    expect(boxRecords[0].pubkey).toBe(ME);
    const named = boxRecords[0].tags.find((t) => t[0] === "x")?.[1] ?? "";
    const uploaded = store.uploads.find((u) => u.hash === named);
    expect(uploaded?.type).toBe("application/octet-stream");
    expect(String(uploaded?.size)).toBe(
      boxRecords[0].tags.find((t) => t[0] === "size")?.[1],
    );
    expect(store.failures).toEqual([]);
    // It opens for Sam, and nothing in the record or the file names him.
    const box = boxNamedBy(store, boxRecords[0]);
    expect((await openKeyBoxRecord(box, SAM_READING)).status).toBe("found");
    expect(JSON.stringify(boxRecords[0])).not.toContain(SAM);
    expect(store.files.get(named)?.body.includes(Buffer.from(SAM, "hex"))).toBe(
      false,
    );

    // Escape closes the sheet and focus goes back to the button that opened it.
    await creator.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(opener).toBeFocused();

    // Sam asks again and plays all of it.
    await sam.reload();
    const playing = sam
      .getByTestId("social-post")
      .filter({ hasText: "Just for friends" });
    await playing.scrollIntoViewIfNeeded();
    const player = playing.getByTestId("post-video-player");
    await expectFramesAdvancing(sam, player);
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), {
        timeout: 60_000,
      })
      .toBeGreaterThan(4.5);
    await expect(sam.getByTestId("post-video-private")).toHaveCount(0);
    // Only the creator is offered the sheet: Sam, who can watch, is not.
    await expect(sam.getByTestId("post-video-let-watch")).toHaveCount(0);
    // The key is kept on his device, locked, once it has opened the video.
    await expect
      .poll(() =>
        sam.evaluate((name) => localStorage.getItem(name), KEPT_BY_SAM),
      )
      .toMatch(/^[0-9a-f]{100,}$/);
    // So the video still plays when the server's file of keys is gone.
    store.answerMissing(named);
    const readsBefore = store.reads.filter((r) => r.hash === named).length;
    await sam.reload();
    const again = sam
      .getByTestId("social-post")
      .filter({ hasText: "Just for friends" });
    await again.scrollIntoViewIfNeeded();
    await expect
      .poll(
        () =>
          again
            .getByTestId("post-video-player")
            .evaluate((v: HTMLVideoElement) => v.currentTime),
        { timeout: 60_000 },
      )
      .toBeGreaterThan(4.5);
    expect(store.reads.filter((r) => r.hash === named).length).toBe(
      readsBefore,
    );
  } finally {
    await creatorContext.close();
    await samContext.close();
  }
});

test("taking someone off closes the next private videos to them and leaves the ones they could already watch", async ({
  browser,
}) => {
  const relay = createMockRelay();
  const store = createMediaStore(ORIGIN);
  seedSam(relay);
  const creatorContext = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  const samContext = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  try {
    const creator = await creatorContext.newPage();
    await open(creator, { share: { relay, store } });
    await postPrivate(creator, relay, "First one", 1);
    // Sam looks (so the creator can find him), is let in, and watches the first one.
    const sam = await samContext.newPage();
    await open(sam, { share: { relay, store }, nsec: OTHER_NSEC });
    const first = sam
      .getByTestId("social-post")
      .filter({ hasText: "First one" });
    await first.scrollIntoViewIfNeeded();
    await expect(first.getByTestId("post-video-private-words")).toHaveText(
      LOCKED,
      { timeout: 90_000 },
    );
    await expect
      .poll(() => recordsOf(relay, "creaton-reading-key").length)
      .toBe(1);
    const sheet = await letSamWatch(creator, "First one");
    await sam.reload();
    const firstAgain = sam
      .getByTestId("social-post")
      .filter({ hasText: "First one" });
    await firstAgain.scrollIntoViewIfNeeded();
    await expect
      .poll(
        () =>
          firstAgain
            .getByTestId("post-video-player")
            .evaluate((v: HTMLVideoElement) => v.currentTime),
        { timeout: 60_000 },
      )
      .toBeGreaterThan(4.5);

    // The creator takes Sam off. The sheet says in plain words what that does and does not do.
    await sheet.getByRole("button", { name: /Remove Sam/ }).click();
    await expect(sheet.getByTestId("watch-sheet-status")).toContainText(
      "Sam is off your list. Private videos you post from now on are closed to them. The ones you already posted stay open to them.",
      { timeout: 60_000 },
    );
    await expect(sheet.getByTestId("watch-sheet-person")).toHaveCount(0);
    await creator.keyboard.press("Escape");
    // A new period began: its box was published and leaves Sam out; the first period's box was not touched.
    expect(recordsOf(relay, "creaton-key-box:1")).toHaveLength(1);
    const second = recordsOf(relay, "creaton-key-box:2");
    expect(second).toHaveLength(1);
    const secondBox = boxNamedBy(store, second[0]);
    expect((await openKeyBoxRecord(secondBox, SAM_READING)).status).toBe(
      "absent",
    );

    // The next private video is sealed under the new key.
    await postPrivate(creator, relay, "Second one", 2);
    await sam.reload();
    const secondPost = sam
      .getByTestId("social-post")
      .filter({ hasText: "Second one" });
    await secondPost.scrollIntoViewIfNeeded();
    await expect(secondPost.getByTestId("post-video-private-words")).toHaveText(
      LOCKED,
      { timeout: 90_000 },
    );
    // And the one he could watch still plays.
    const oldPost = sam
      .getByTestId("social-post")
      .filter({ hasText: "First one" });
    await oldPost.scrollIntoViewIfNeeded();
    await expect
      .poll(
        () =>
          oldPost
            .getByTestId("post-video-player")
            .evaluate((v: HTMLVideoElement) => v.currentTime),
        { timeout: 60_000 },
      )
      .toBeGreaterThan(4.5);
  } finally {
    await creatorContext.close();
    await samContext.close();
  }
});

test("a person can also be found by pasting their profile link, and one who has not opened a private video yet is not let in", async ({
  browser,
}) => {
  const relay = createMockRelay();
  const store = createMediaStore(ORIGIN);
  const context = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  try {
    const creator = await context.newPage();
    await open(creator, { share: { relay, store } });
    await postPrivate(creator, relay, "Quietly mine", 1);
    const post = creator
      .getByTestId("social-post")
      .filter({ hasText: "Quietly mine" });
    await post.scrollIntoViewIfNeeded();
    await post
      .getByRole("button", { name: "Let people watch" })
      .click({ timeout: 60_000 });
    const sheet = creator.getByTestId("watch-sheet");
    await sheet.getByTestId("watch-sheet-search").fill(SAM);
    await sheet.getByTestId("person-search-result").first().click();
    await expect(sheet.getByTestId("watch-sheet-status")).toContainText(
      "can't be let in yet. Ask them to open one of your private videos here once, then try again.",
    );
    // Nothing was sent: no box, no record, no list change.
    expect(recordsOf(relay, "creaton-key-box:1")).toHaveLength(0);
    expect(
      store.uploads.filter((u) => u.type === "application/octet-stream"),
    ).toHaveLength(0);
    await expect(sheet.getByTestId("watch-sheet-person")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("a server that lies about the file of keys, and a key that does not open the video, are refused: only the free opening plays", async ({
  browser,
}) => {
  const prepared = await prepareVideoPost(browser, { privateOpening: 4 });
  for (const kind of [
    "lying server",
    "lying server with a well-made box",
    "wrong key",
  ] as const) {
    const relay = createMockRelay();
    const store = createMediaStore(ORIGIN);
    // The creator really let Sam in (a box with a record for him), except for the one thing under test.
    const realKey = crypto.getRandomValues(new Uint8Array(32));
    const hash = await putBox(relay, store, 1, realKey);
    if (kind === "lying server") store.changeOneByte(hash);
    if (kind === "lying server with a well-made box") {
      // A box that opens for Sam and gives a key of the liar's making, sent under the name of the creator's box.
      const forged = await buildKeyBox({
        plan: ME,
        period: 1,
        periodKey: crypto.getRandomValues(new Uint8Array(32)),
        readers: [readingPublicKey(SAM_READING)],
      });
      const stored = store.files.get(hash);
      if (stored) stored.body = Buffer.from(forged);
    }
    const context = await browser.newContext({
      baseURL: ORIGIN,
      serviceWorkers: "block",
    });
    try {
      const page = await context.newPage();
      await open(page, {
        share: { relay, store },
        seed: prepared,
        nsec: OTHER_NSEC,
      });
      const shown = page.getByTestId("post-video");
      await shown.scrollIntoViewIfNeeded();
      const note = shown.getByTestId("post-video-private-words");
      await expect(note).toBeVisible({ timeout: 90_000 });
      if (kind !== "wrong key") {
        // The file did not match the hash the creator's record names: it is never opened.
        await expect(note).toContainText(
          "couldn't check whether you can watch this video",
        );
        await expect(
          shown.getByTestId("post-video-private-retry"),
        ).toBeVisible();
      } else {
        await expect(note).toContainText("doesn't open this video");
        // Asking again is offered (it asks the creator's list for a new key); the wrong key still opens nothing.
        await shown.getByTestId("post-video-private-retry").click();
        await expect(note).toContainText("doesn't open this video", {
          timeout: 60_000,
        });
      }
      // Never a failure screen, and never past the free opening.
      await expect(shown.getByTestId("post-video-problem")).toHaveCount(0);
      expect((await players(page)).mostFrames).toBeGreaterThan(0);
      const reached = await shown
        .getByTestId("post-video-player")
        .evaluate((v: HTMLVideoElement) => v.currentTime);
      expect(reached, kind).toBeLessThan(4.5);
      // Nothing was kept from a key that opened nothing.
      expect(
        await page.evaluate((name) => localStorage.getItem(name), KEPT_BY_SAM),
      ).toBeNull();
    } finally {
      await context.close();
    }
  }
});

test("an old public video is unchanged: it plays for anyone, and no key is asked for", async ({
  browser,
}) => {
  const prepared = await prepareVideoPost(browser);
  const context = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    const { relay } = await open(page, { seed: prepared, nsec: OTHER_NSEC });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    await expectFramesAdvancing(page, shown.getByTestId("post-video-player"));
    await expect(page.getByTestId("post-video-private")).toHaveCount(0);
    await expect(page.getByTestId("post-video-let-watch")).toHaveCount(0);
    expect(relay.requestsFor(30078)).toBe(0);
    expect(
      relay.events.filter((e) => e.kind === 30078 && e.pubkey === SAM),
    ).toHaveLength(0);
  } finally {
    await context.close();
  }
});

/** A locked backup of keys held in memory, as a browser would have kept it, or null for none. */
async function keptFile(nsec: string, entries: [string, number, Uint8Array][]) {
  const state = { value: null as string | null };
  const keys = await PrivateKeys.open(
    { read: () => state.value, write: (value) => (state.value = value) },
    await deriveBackupKey(key(nsec)),
  );
  for (const [plan, period, secret] of entries) {
    await keys.remember(plan, period, secret);
  }
  return state.value;
}

test("a kept key that does not open the video is replaced by the creator's key once Try again asks the list", async ({
  browser,
}) => {
  const prepared = await prepareVideoPost(browser, { privateOpening: 4 });
  const relay = createMockRelay();
  const store = createMediaStore(ORIGIN);
  // The creator's real key for the video, as their own browser kept it.
  const creatorKeys = await PrivateKeys.open(
    { read: () => prepared.kept, write: () => {} },
    await deriveBackupKey(key(ME_NSEC)),
  );
  const real = await creatorKeys.desk.keyFor({ plan: ME, period: 1 });
  if (!real.ok) throw new Error("the creator's browser kept no key");
  const hash = await putBox(relay, store, 1, real.key);
  // Sam's browser kept an older key for the same period, which does not open this video.
  const stale = await keptFile(OTHER_NSEC, [
    [ME, 1, crypto.getRandomValues(new Uint8Array(32))],
  ]);
  const context = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(
      ({ name, value }) => {
        if (window.localStorage.getItem(name) === null) {
          window.localStorage.setItem(name, value);
        }
      },
      { name: KEPT_BY_SAM, value: stale ?? "" },
    );
    await open(page, {
      share: { relay, store },
      seed: prepared,
      nsec: OTHER_NSEC,
    });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    const note = shown.getByTestId("post-video-private-words");
    await expect(note).toContainText("doesn't open this video", {
      timeout: 90_000,
    });
    // The box was not asked: the kept key answered first.
    expect(store.reads.filter((r) => r.hash === hash)).toHaveLength(0);
    await shown.getByTestId("post-video-private-retry").click();
    const player = shown.getByTestId("post-video-player");
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), {
        timeout: 90_000,
      })
      .toBeGreaterThan(4.5);
    await expect(page.getByTestId("post-video-private")).toHaveCount(0);
    // The key that opened it took the old one's place, so the video plays with the list's file gone.
    await expect
      .poll(() =>
        page.evaluate((name) => localStorage.getItem(name), KEPT_BY_SAM),
      )
      .not.toBe(stale);
    store.answerMissing(hash);
    await page.reload();
    const again = page.getByTestId("post-video");
    await again.scrollIntoViewIfNeeded();
    await expect
      .poll(
        () =>
          again
            .getByTestId("post-video-player")
            .evaluate((v: HTMLVideoElement) => v.currentTime),
        { timeout: 90_000 },
      )
      .toBeGreaterThan(4.5);
  } finally {
    await context.close();
  }
});

test("the creator in a browser without the key is told where it is, not that the creator can let them watch", async ({
  browser,
}) => {
  const prepared = await prepareVideoPost(browser, { privateOpening: 4 });
  const context = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    // The creator's account, but none of the keys the first browser kept.
    await open(page, { seed: prepared });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    const note = shown.getByTestId("post-video-private-words");
    await expect(note).toHaveText(
      "This is your private video, but its key isn't in this browser. Open it in the browser you posted it from.",
      { timeout: 90_000 },
    );
    await expect(shown.getByTestId("post-video-private-retry")).toHaveCount(0);
    await expect(page.getByTestId("post-video-let-watch")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("a browser without the account's keys does not make a second first key when the server already names one", async ({
  browser,
}) => {
  const relay = createMockRelay();
  const store = createMediaStore(ORIGIN);
  // The creator already let Sam in from another browser: the server names this account's first key.
  await putBox(relay, store, 1, crypto.getRandomValues(new Uint8Array(32)));
  const context = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    const { composer } = await open(page, { share: { relay, store } });
    await composer.getByTestId("social-composer-input").fill("From my phone");
    await makePrivate(composer, 4);
    await pickVideo(page, CLIP);
    await expect(composer).toContainText(
      "Your private videos' keys are in another browser, or were cleared from this one",
      { timeout: 60_000 },
    );
    await expect(composer).toContainText("post it as an ordinary video");
    await expect(composer).not.toContainText("Your private video is ready.");
    // Nothing was made or kept, and nothing was sent.
    expect(
      await page.evaluate(
        (name) => localStorage.getItem(name),
        `creaton.private-video.keys.${ME}`,
      ),
    ).toBeNull();
    expect(myPosts(relay)).toHaveLength(0);
    expect(store.uploads).toHaveLength(0);
  } finally {
    await context.close();
  }
});
