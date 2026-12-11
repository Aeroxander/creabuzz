import { expect, test } from "@playwright/test";
import { expectAccessible } from "../helpers/a11y";
import {
  CLIP,
  expectFramesAdvancing,
  listOf,
  makePrivate,
  ME,
  myPosts,
  open,
  ORIGIN,
  OTHER_NSEC,
  type Prepared,
  pickVideo,
  players,
  prepareVideoPost,
} from "./video-page";

/**
 * Private video, posting and watching (the parts that need no one to be let in): a private video is made in the
 * browser with a free opening, its key is kept locked on that device, its creator watches it all, and a person with no
 * key sees the free opening and then one calm sentence (or the sentence at once when there is no opening). A private
 * video's original file is never posted in its place.
 *
 * The 6-second clip is cut in pieces of about 4 seconds: an opening of 4 seconds is one piece, the rest is private.
 */

test.setTimeout(240_000);

const KEPT = `creaton.private-video.keys.${ME}`;
const NOTE = "This video is private. The creator can let you watch.";

/** The private video's list, read from what was uploaded. */
function privateListOf(prepared: Prepared) {
  const { list } = listOf(prepared);
  return list;
}

test("a private video is sealed in the browser, its key is kept locked, and its creator watches all of it", async ({
  page,
  browser,
}) => {
  const { relay, store, composer } = await open(page);
  await composer.getByTestId("social-composer-input").fill("Just for you");
  // Private is a choice made before the video is picked: with it off, nothing is sealed.
  await expect(
    composer.getByTestId("social-composer-private-opening"),
  ).toHaveCount(0);
  await makePrivate(composer, 4);
  await expect(
    composer.getByTestId("social-composer-private-hint"),
  ).toContainText("Only people you let watch can see all of it");
  // What the creator must know before relying on it: the key lives only here, and could still be recorded or shared.
  await expect(
    composer.getByTestId("social-composer-private-hint"),
  ).toContainText("kept only in this browser");
  await expect(
    composer.getByTestId("social-composer-private-hint"),
  ).toContainText("record or share");
  await pickVideo(page, CLIP);
  const status = composer.getByRole("status");
  await expect(status).toContainText(
    "Your private video is ready. The first 4 seconds are free for everyone.",
    { timeout: 150_000 },
  );
  await expect(status).toContainText("kept only in this browser");
  await expect(status).toContainText("use another device");
  // The choice cannot change under a video being made.
  await expect(composer.getByTestId("social-composer-private")).toBeDisabled();
  await composer.getByTestId("social-composer-submit").click();
  await expect.poll(() => myPosts(relay).length).toBe(1);

  // The key is kept on this device, locked: a file of its own, and nothing readable in it.
  const kept = await page.evaluate((name) => localStorage.getItem(name), KEPT);
  expect(kept).toMatch(/^[0-9a-f]{100,}$/);

  // What went up: a list that names a key lock and a free opening of one piece, every file checked as before.
  const prepared = {
    event: myPosts(relay)[0],
    files: [...store.files.values()],
    kept,
  };
  const list = privateListOf(prepared);
  expect(list.access, "the list is a private one").not.toBeNull();
  expect(list.access?.clearSegments).toBe(1);
  expect(list.access?.plan).toBe(ME);
  expect(Object.keys(list.access?.slots ?? {})).toHaveLength(
    list.sizes.length + (list.audio ? 1 : 0),
  );
  expect(store.failures).toEqual([]);
  expect(store.uploads.at(-1)?.hash).toBe(listOf(prepared).hash);

  // The creator watches it by themselves, past the free opening, with the picture moving.
  const shown = page.getByTestId("post-video");
  await shown.scrollIntoViewIfNeeded();
  const player = shown.getByTestId("post-video-player");
  await expectFramesAdvancing(page, player);
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), {
      timeout: 30_000,
    })
    .toBeGreaterThan(4.5);
  await expect(page.getByTestId("post-video-private")).toHaveCount(0);

  // Someone else, on another browser, with no key: the opening plays, then one calm sentence. No error.
  const context = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  try {
    const other = await context.newPage();
    await open(other, { seed: prepared, nsec: OTHER_NSEC });
    const stranger = other.getByTestId("post-video");
    await stranger.scrollIntoViewIfNeeded();
    const note = stranger.getByTestId("post-video-private");
    await expect(note).toBeVisible({ timeout: 60_000 });
    await expect(note.getByTestId("post-video-private-words")).toHaveText(NOTE);
    await expect(note).toHaveAttribute("role", "status");
    await expect(stranger.getByTestId("post-video-problem")).toHaveCount(0);
    // They were shown the opening, and only it: the picture moved, and it stopped where the opening ends.
    expect((await players(other)).mostFrames).toBeGreaterThan(0);
    const reached = await stranger
      .getByTestId("post-video-player")
      .evaluate((v: HTMLVideoElement) => v.currentTime);
    expect(reached).toBeLessThan(4.5);
    // A calm sentence has no "Try again": asking again would change nothing.
    await expect(stranger.getByTestId("post-video-private-retry")).toHaveCount(
      0,
    );
    await expectAccessible(other, "a private video that is locked");
  } finally {
    await context.close();
  }
});

test("a private video with no free opening shows the sentence at once, and nothing of it is fetched", async ({
  browser,
}) => {
  const prepared = await prepareVideoPost(browser, { privateOpening: 0 });
  const list = privateListOf(prepared);
  expect(list.access?.clearSegments).toBe(0);
  const context = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    const { store } = await open(page, { seed: prepared, nsec: OTHER_NSEC });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    await expect(shown.getByTestId("post-video-private-words")).toHaveText(
      NOTE,
      { timeout: 30_000 },
    );
    // No player, no play button, and no index or picture fetched: only the cover and the list were read.
    await expect(shown.getByTestId("post-video-player")).toHaveCount(0);
    await expect(shown.getByRole("button", { name: "Play video" })).toHaveCount(
      0,
    );
    const packs = new Set([
      ...list.sizes.flatMap((size) => [size.pack.hash, size.index.hash]),
      ...(list.audio ? [list.audio.pack.hash, list.audio.index.hash] : []),
    ]);
    expect(store.reads.filter((read) => packs.has(read.hash))).toEqual([]);
  } finally {
    await context.close();
  }
});

test("a free opening as long as the video is refused before anything is sent, and says what to do", async ({
  page,
}) => {
  const { relay, store, composer } = await open(page);
  // The default opening is longer than the 6-second clip.
  await composer.getByTestId("social-composer-private").check();
  await pickVideo(page, CLIP);
  const problem = composer.getByTestId("social-composer-video-problem");
  await expect(problem).toContainText("no longer than its free opening", {
    timeout: 60_000,
  });
  await expect(problem).toContainText("Choose a shorter free opening");
  expect(store.uploads).toEqual([]);
  expect(myPosts(relay)).toHaveLength(0);
});

test("a browser that cannot prepare videos never posts a private video's original file instead", async ({
  page,
}) => {
  const { relay, store, composer } = await open(page, { noEncoders: true });
  await makePrivate(composer, 4);
  const chooser = page.waitForEvent("filechooser");
  await composer.getByRole("button", { name: "Add a video" }).click();
  await (await chooser).setFiles(
    new URL("../fixtures/clip-original.mp4", import.meta.url).pathname,
  );
  const problem = composer.getByTestId("social-composer-video-problem");
  await expect(problem).toContainText("never posted as the original file");
  await expect(
    composer.getByTestId("social-composer-video-original"),
  ).toHaveCount(0);
  expect(store.uploads).toEqual([]);
  expect(myPosts(relay)).toHaveLength(0);
});

test("a slow scrambler still gives a whole private video", async ({ page }) => {
  // Every scrambling step answers 150 ms late: the video is still made whole, in order, and plays to its end.
  await page.addInitScript(() => {
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    crypto.subtle.encrypt = async (...args: Parameters<typeof encrypt>) => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return encrypt(...args);
    };
  });
  const { relay, composer } = await open(page);
  await makePrivate(composer, 4);
  await pickVideo(page, CLIP);
  await expect(composer.getByRole("status")).toContainText(
    "Your private video is ready.",
    { timeout: 150_000 },
  );
  await composer.getByTestId("social-composer-submit").click();
  await expect.poll(() => myPosts(relay).length).toBe(1);
  await page.getByTestId("post-video").scrollIntoViewIfNeeded();
  const player = page
    .getByTestId("post-video")
    .getByTestId("post-video-player");
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), {
      timeout: 60_000,
    })
    .toBeGreaterThan(5);
});
