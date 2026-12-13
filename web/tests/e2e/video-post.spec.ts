import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
  parseSizeIndex,
  parseVideoList,
  VIDEO_LIST_TYPE,
} from "@creaton/core/storage/video-list.ts";
import { noteEncode } from "nostr-tools/nip19";
import { finalizeEvent } from "nostr-tools/pure";

import { sha256Hex } from "../helpers/media-store";
import { expectAccessible } from "../helpers/a11y";
import {
  CLIP,
  counts,
  expectFramesAdvancing,
  key,
  ME_NSEC,
  myPosts,
  ORIGIN,
  listOf,
  ORIGINAL,
  open,
  type Prepared,
  pickVideo,
  players,
  prepareVideoPost,
} from "./video-page";

/**
 * Posting a video from the web composer: the browser prepares every size, uploads every file (each checked by its
 * hash), and only then publishes the post, with the video's list attached. Cancel stops everything; a browser that
 * cannot prepare videos offers to post an MP4 as it is; a video can be dropped on the composer.
 *
 * Then the post plays for everyone: the poster at once, the checked player on screen, muted and only in view; a press
 * with less motion asked for; a plain sentence (and never a wrong picture) when the files are changed or missing.
 * What goes wrong on the way (a drop while busy, leaving, Cancel or a failed upload, a slow machine) is in
 * `video-recovery.spec.ts`.
 *
 * The browser here decides which codec it can make; the checks read what it chose from the list.
 */

test.setTimeout(180_000);

test("a picked video is prepared, every file is uploaded and checked, and the post names its list", async ({
  page,
}) => {
  const { relay, store, composer } = await open(page);
  let postedBeforeList: boolean | null = null;
  store.whenUploaded((upload) => {
    if (upload.type === VIDEO_LIST_TYPE) {
      postedBeforeList = myPosts(relay).length > 0;
    }
  });
  await composer.getByTestId("social-composer-input").fill("My first video");
  await pickVideo(page, CLIP);

  const status = composer.getByRole("status");
  await expect(status).toContainText("Preparing your video…");
  const submit = composer.getByTestId("social-composer-submit");
  await expect(submit).toBeDisabled();
  // Slow answers, so the upload can be watched.
  store.slowUploads(300);
  await expect(status).toContainText(/Uploading… \d+ of \d+/, {
    timeout: 90_000,
  });
  // The words are there, and still nothing can be posted until every file is up.
  await expect(submit).toBeDisabled();
  // Not from the keyboard either.
  await composer.getByTestId("social-composer-input").press("Control+Enter");
  // Focus on Cancel when the upload ends: it moves to Remove, the button that took its place.
  await composer.getByRole("button", { name: "Cancel the video" }).focus();
  await page.waitForTimeout(500);
  expect(myPosts(relay)).toHaveLength(0);
  await expect(status).toHaveText("Your video is ready.", { timeout: 60_000 });
  await expect(
    composer.getByRole("button", { name: "Remove the video" }),
  ).toBeFocused();
  await expect(
    composer.getByTestId("social-composer-video-poster"),
  ).toBeVisible();
  expect(myPosts(relay)).toHaveLength(0);
  const readsBeforePost = store.reads.length;
  await submit.click();
  await expect.poll(() => myPosts(relay).length).toBe(1);
  await expect(composer.getByTestId("social-composer-video")).toHaveCount(0);

  const post = myPosts(relay)[0];
  expect(post.content).toBe("My first video");
  const imeta = post.tags.filter((tag) => tag[0] === "imeta");
  expect(imeta).toHaveLength(1);
  const fields = new Map(
    imeta[0].slice(1).map((field) => {
      const space = field.indexOf(" ");
      return [field.slice(0, space), field.slice(space + 1)] as const;
    }),
  );
  expect(fields.get("m")).toBe(VIDEO_LIST_TYPE);
  const listHash = fields.get("x") ?? "";
  const listFile = store.files.get(listHash);
  expect(listFile, "the list the post names was uploaded").toBeTruthy();
  expect(sha256Hex(listFile?.body ?? new Uint8Array())).toBe(listHash);
  expect(fields.get("url")).toContain(listHash);
  expect(fields.get("size")).toBe(String(listFile?.body.length));
  expect(fields.get("dim")).toBe("1280x720");

  const list = parseVideoList(
    JSON.parse(listFile?.body.toString("utf8") ?? ""),
  );
  expect(list).not.toBeNull();
  if (!list) return;
  expect(list.sizes.map((size) => size.lines)).toEqual([360, 720]);
  // The press on "Add a video" lets the page start a sound graph, so the sound is kept.
  expect(list.audio, "the sound was kept").not.toBeNull();
  const named = [
    ...list.sizes.flatMap((size) => [size.index, size.pack]),
    ...(list.audio ? [list.audio.index, list.audio.pack] : []),
    ...(list.poster ? [list.poster] : []),
  ];
  expect(list.poster, "the poster was made").not.toBeNull();
  for (const part of named) {
    const file = store.files.get(part.hash);
    expect(file, `${part.hash} was uploaded`).toBeTruthy();
    expect(sha256Hex(file?.body ?? new Uint8Array())).toBe(part.hash);
    expect(file?.body.length).toBe(part.bytes);
  }
  // Each index reads back, and its pieces add up to its pack.
  for (const track of [...list.sizes, ...(list.audio ? [list.audio] : [])]) {
    const index = parseSizeIndex(
      JSON.parse(
        store.files.get(track.index.hash)?.body.toString("utf8") ?? "",
      ),
      track,
      list.durationMs,
    );
    expect(index).not.toBeNull();
  }
  expect(fields.get("image")).toContain(list.poster?.hash ?? "missing");
  // The list went up last, and the post only after it.
  expect(store.uploads.at(-1)?.hash).toBe(listHash);
  expect(store.uploads).toHaveLength(named.length + 1);
  expect(postedBeforeList).toBe(false);
  expect(store.failures).toEqual([]);
  // Everything made for preparing was closed.
  await expect
    .poll(async () => {
      const now = await counts(page);
      return [now.frames, now.encoders, now.graphs];
    })
    .toEqual([0, 0, 0]);

  // The post plays for everyone.
  const shown = page.getByTestId("post-video");
  await shown.scrollIntoViewIfNeeded();
  const player = shown.getByTestId("post-video-player");
  await expect(player).toHaveAccessibleName("My first video");
  // The poster at once: on the player, from a signed read of the server's file.
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.poster))
    .toMatch(/^blob:/);
  // The player is under 400 of the screen's own pixels tall, so the smallest size fills it.
  const box = await shown.boundingBox();
  const ratio = await page.evaluate(() => devicePixelRatio);
  expect(Math.min(box?.width ?? 0, box?.height ?? 0) * ratio).toBeLessThan(400);
  // It plays by itself, without sound, and the picture really moves.
  await expect
    .poll(
      () =>
        player.evaluate((v: HTMLVideoElement) => ({
          playing: !v.paused,
          muted: v.muted,
        })),
      { timeout: 30_000 },
    )
    .toEqual({ playing: true, muted: true });
  await expectFramesAdvancing(page, player);
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(1);
  await expect(shown.getByRole("button", { name: "Play video" })).toHaveCount(
    0,
  );
  // This build names no storage network: nothing about keeping the video stored shows, and none of it is loaded.
  await expect(page.locator('[data-testid$="-keep-offer"]')).toHaveCount(0);
  await expect(page.getByTestId("social-keep-stored")).toHaveCount(0);
  await expect(page.getByTestId("kept-line")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => /KeepStoredDialog|KeptLine/.test(name)),
    ),
  ).toEqual([]);

  // What it read, in order: the poster and the list, then an index, then ranges of the 360 size's pack.
  const reads = store.reads.slice(readsBeforePost);
  const first = (match: (read: (typeof reads)[number]) => boolean) =>
    reads.findIndex(match);
  const posterRead = first((r) => r.hash === list.poster?.hash);
  const listRead = first((r) => r.hash === listHash);
  const indexRead = first((r) =>
    list.sizes.some((size) => size.index.hash === r.hash),
  );
  const packRead = first(
    (r) =>
      r.range !== null && list.sizes.some((size) => size.pack.hash === r.hash),
  );
  expect(posterRead).toBeGreaterThanOrEqual(0);
  expect(listRead).toBeGreaterThanOrEqual(0);
  expect(indexRead).toBeGreaterThan(listRead);
  expect(packRead).toBeGreaterThan(indexRead);
  expect(posterRead).toBeLessThan(packRead);
  const smallest = list.sizes.find((size) => size.lines === 360);
  expect(reads[packRead].hash).toBe(smallest?.pack.hash);
  expect(reads.every((r) => r.status === 200 || r.status === 206)).toBe(true);
});

test("Cancel while preparing stops everything, and nothing is uploaded or posted", async ({
  page,
}) => {
  const { relay, store, composer } = await open(page);
  await composer.getByTestId("social-composer-input").fill("Not this one");
  await pickVideo(page, CLIP);
  const progress = composer.getByTestId("social-composer-video-progress");
  await expect(progress).toContainText("Preparing your video…");
  // Well into the pass: every encoder is open and frames are flowing.
  await expect(progress).toHaveText(/Preparing your video… ([2-9]\d)%/, {
    timeout: 60_000,
  });
  const during = await counts(page);
  expect(during.encoders).toBeGreaterThan(0);

  // The page asks the person to keep it open while preparing.
  await expect(
    composer.getByTestId("social-composer-video-keep-open"),
  ).toHaveText("Keep this page open. Preparing pauses while it's hidden.");
  // From the keyboard: focus goes back to "Add a video", not to the page.
  await composer.getByRole("button", { name: "Cancel the video" }).focus();
  await page.keyboard.press("Enter");
  await expect(composer.getByRole("status")).toHaveCount(0);
  await expect(composer.getByTestId("social-composer-video")).toHaveCount(0);
  await expect(
    composer.getByRole("button", { name: "Add a video" }),
  ).toBeFocused();
  // Every frame closed, every encoder and sound graph closed.
  await expect
    .poll(async () => {
      const now = await counts(page);
      return [now.frames, now.encoders, now.graphs];
    })
    .toEqual([0, 0, 0]);
  const asked = (await counts(page)).frameCallbacks;
  const uploaded = store.uploads.length;
  await page.waitForTimeout(3_000);
  // Nothing keeps running: no frame callback is asked for again, and nothing more goes up.
  expect((await counts(page)).frameCallbacks).toBe(asked);
  expect(store.uploads.length).toBe(uploaded);
  expect(uploaded).toBe(0);
  expect(myPosts(relay)).toHaveLength(0);
  await expect(composer.getByTestId("social-composer-input")).toHaveValue(
    "Not this one",
  );
});

test("a browser that cannot prepare videos offers to post an MP4 as it is", async ({
  page,
}) => {
  const { relay, store, composer } = await open(page, { noEncoders: true });
  // Not an MP4: the server would not take it as it is, so it is not offered.
  await pickVideo(page, CLIP);
  const problem = composer.getByTestId("social-composer-video-problem");
  // The words offer exactly what the buttons do: no original to post, so they say what to try instead.
  await expect(problem).toHaveText(
    "This browser can't prepare videos. Try another browser, or a video saved as MP4.",
  );
  await expect(problem).not.toContainText("post the original");
  await expect(
    composer.getByRole("button", { name: "Post the original file" }),
  ).toHaveCount(0);
  await composer.getByRole("button", { name: "Remove the video" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    composer.getByRole("button", { name: "Add a video" }),
  ).toBeFocused();

  await pickVideo(page, ORIGINAL);
  await expect(composer.getByRole("alert")).toHaveText(
    "This browser can't prepare videos. You can post the original file as it is, or try another browser.",
  );
  await composer
    .getByRole("button", { name: "Post the original file" })
    .focus();
  await page.keyboard.press("Enter");
  await expect(composer.getByRole("status")).toHaveText(
    "Your video is ready. It will play as it was filmed.",
  );
  // The pressed button went; focus followed to the one that took its place.
  await expect(
    composer.getByRole("button", { name: "Remove the video" }),
  ).toBeFocused();
  await composer.getByTestId("social-composer-input").fill("As it was filmed");
  await composer.getByTestId("social-composer-submit").click();
  await expect.poll(() => myPosts(relay).length).toBe(1);

  const bytes = readFileSync(ORIGINAL);
  const hash = sha256Hex(bytes);
  expect(store.uploads).toHaveLength(1);
  expect(store.files.get(hash)?.body.equals(bytes)).toBe(true);
  const imeta = myPosts(relay)[0].tags.filter((tag) => tag[0] === "imeta");
  expect(imeta).toHaveLength(1);
  expect(imeta[0]).toContain("m video/mp4");
  expect(imeta[0]).toContain(`x ${hash}`);
  expect(imeta[0]).toContain(`size ${bytes.length}`);
  expect(store.failures).toEqual([]);

  // The original plays in the post, only once pressed: read whole, checked, then handed to a plain player.
  const shown = page.getByTestId("post-video");
  await shown.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1_000);
  expect(store.reads.filter((r) => r.hash === hash)).toHaveLength(0);
  // A server that sends the original with one byte changed (same length): never played.
  store.changeOneByte(hash);
  await shown.getByRole("button", { name: "Play video" }).click();
  await expect(shown.getByTestId("post-video-problem")).toHaveText(
    "This video can't be played right now. Try again later.",
  );
  await expect(shown.getByTestId("post-video-player")).toHaveCount(0);
  expect(
    store.reads.filter((r) => r.hash === hash).map((r) => r.status),
  ).toEqual([200]);
  await page.waitForTimeout(500);
  expect((await players(page)).mostFrames).toBe(0);
  // The file is right again: Play video is offered again, and now it plays.
  store.unchange(hash);
  await shown.getByRole("button", { name: "Play video" }).click();
  const player = shown.getByTestId("post-video-player");
  await expect(player).toHaveAccessibleName("As it was filmed");
  await expectFramesAdvancing(page, player);
});

test("a video dropped on the composer starts preparing", async ({ page }) => {
  const { composer } = await open(page);
  const bytes = readFileSync(CLIP).toString("base64");
  const dataTransfer = await page.evaluateHandle((b64) => {
    const raw = atob(b64);
    const data = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
    const transfer = new DataTransfer();
    transfer.items.add(new File([data], "clip.webm", { type: "video/webm" }));
    return transfer;
  }, bytes);
  await composer.dispatchEvent("dragenter", { dataTransfer });
  await composer.dispatchEvent("dragover", { dataTransfer });
  await expect(composer.getByTestId("social-composer-drop-hint")).toHaveText(
    "Drop a picture or a video to add it",
  );
  await composer.dispatchEvent("drop", { dataTransfer });
  await expect(composer.getByTestId("social-composer-drop-hint")).toHaveCount(
    0,
  );
  await expect(composer.getByRole("status")).toContainText(
    "Preparing your video…",
  );
  await composer.getByRole("button", { name: "Cancel the video" }).click();
  await expect(composer.getByTestId("social-composer-video")).toHaveCount(0);
});

test.describe("a posted video in the timeline", () => {
  test.describe.configure({ mode: "default" });
  let prepared: Prepared;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    prepared = await prepareVideoPost(browser);
  });

  test("with less motion asked for, it waits at the start for a press of Play video", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { store } = await open(page, { seed: prepared });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    await expect(shown.getByTestId("post-video-poster")).toBeVisible();
    await page.waitForTimeout(2_000);
    const player = shown.getByTestId("post-video-player");
    expect(
      await player.evaluate((v: HTMLVideoElement) => [v.paused, v.currentTime]),
    ).toEqual([true, 0]);
    // Nothing of the picture was fetched for a video nobody asked to play.
    expect(store.reads.filter((r) => r.range !== null)).toHaveLength(0);
    const play = shown.getByRole("button", { name: "Play video" });
    await expectAccessible(page, "a video post waiting for a press");
    await play.focus();
    await page.keyboard.press("Enter");
    await expectFramesAdvancing(page, player);
    // The press asked for sound.
    expect(await player.evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
  });

  test("a changed byte in any piece is never shown: the poster stays and one sentence says so", async ({
    page,
  }) => {
    const { list } = listOf(prepared);
    const { store } = await open(page, { seed: prepared });
    // One byte changed at the end of every segment of every pack, picture and sound.
    for (const track of [...list.sizes, ...(list.audio ? [list.audio] : [])]) {
      const indexFile = store.files.get(track.index.hash);
      const index = parseSizeIndex(
        JSON.parse(indexFile?.body.toString("utf8") ?? ""),
        track,
        list.durationMs,
      );
      if (!index)
        throw new Error("an index of the prepared post does not read");
      let end = index.init.bytes;
      const offsets: number[] = [];
      for (const segment of index.segments) {
        end += segment.bytes;
        offsets.push(end - 1);
      }
      store.changeBytesAt(track.pack.hash, offsets);
    }
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    await expect(shown.getByRole("status")).toHaveText(
      "This video can't be played right now. Try again later.",
      { timeout: 30_000 },
    );
    await expect(shown.getByTestId("post-video-poster")).toBeVisible();
    await expect(shown.getByTestId("post-video-player")).toHaveCount(0);
    // A piece was asked for, and not one frame of it was ever shown.
    expect(store.reads.some((r) => r.range !== null)).toBe(true);
    await page.waitForTimeout(1_000);
    expect((await players(page)).mostFrames).toBe(0);
  });

  test("a list the server no longer has: the poster and one sentence, no empty player", async ({
    page,
  }) => {
    const { hash } = listOf(prepared);
    const { store } = await open(page, { seed: prepared });
    store.answerMissing(hash);
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    await expect(shown.getByRole("status")).toHaveText(
      "This video can't be played right now. Try again later.",
      { timeout: 30_000 },
    );
    await expect(shown.getByTestId("post-video-poster")).toBeVisible();
    await expect(shown.getByTestId("post-video-player")).toHaveCount(0);
    await expectAccessible(page, "a video post that cannot be played");
  });

  test("scrolled away it pauses, back on screen it plays again, and leaving lets go of the player", async ({
    page,
  }) => {
    await open(page, { seed: prepared, fillers: 12 });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    const player = shown.getByTestId("post-video-player");
    const playing = () => player.evaluate((v: HTMLVideoElement) => !v.paused);
    await expect.poll(playing, { timeout: 30_000 }).toBe(true);
    await expectFramesAdvancing(page, player);
    // The person turns the sound on (after a key press, so the browser lets it play with sound). The browser itself
    // pauses a muted video that started by itself once it is off screen, so only with sound does this test the page.
    // The clip is short: back to its start (a jump the player follows), so it is far from its end when scrolled away.
    await page.keyboard.press("Shift");
    await player.evaluate((v: HTMLVideoElement) => {
      v.muted = false;
      v.currentTime = 0.2;
    });
    await expect
      .poll(() =>
        player.evaluate((v: HTMLVideoElement) => [
          v.paused,
          v.muted,
          v.seeking,
        ]),
      )
      .toEqual([false, false, false]);

    await page.getByText("An older post, number 12").scrollIntoViewIfNeeded();
    await expect.poll(playing).toBe(false);
    expect(await player.evaluate((v: HTMLVideoElement) => v.ended)).toBe(false);
    const pausedAt = await player.evaluate(
      (v: HTMLVideoElement) => v.currentTime,
    );
    await page.waitForTimeout(1_000);
    expect(await player.evaluate((v: HTMLVideoElement) => v.currentTime)).toBe(
      pausedAt,
    );
    // Paused by the page, not by the person: back on screen it goes on.
    await shown.scrollIntoViewIfNeeded();
    await expect.poll(playing).toBe(true);

    // Leaving the page stops the player and revokes its MediaSource's address.
    expect((await players(page)).made).toBeGreaterThan(0);
    await page.evaluate(() => {
      history.pushState(null, "", "/social/bookmarks");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await expect(page.getByTestId("post-video")).toHaveCount(0);
    await expect.poll(async () => (await players(page)).open).toBe(0);
  });

  test("scrolled away while its first pieces are still on the way, it plays by itself when back on screen", async ({
    page,
  }) => {
    const { store } = await open(page, { seed: prepared, fillers: 12 });
    // Every piece of the video waits here (its list does not), so the browser is still waiting to start when the
    // page scrolls the video away: the browser then ends that start with an interruption, which is not a refusal.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/media/**", async (route) => {
      if (route.request().headers().range) await gate;
      await route.fallback();
    });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    const player = shown.getByTestId("post-video-player");
    const playing = () => player.evaluate((v: HTMLVideoElement) => !v.paused);
    // Started by itself: asked to play and waiting for its first picture, with nothing loaded yet.
    await expect.poll(playing, { timeout: 30_000 }).toBe(true);
    expect(
      await player.evaluate((v: HTMLVideoElement) => v.readyState),
    ).toBeLessThan(2);
    await page.getByText("An older post, number 12").scrollIntoViewIfNeeded();
    await expect.poll(playing).toBe(false);
    release();
    await expect
      .poll(() => store.reads.filter((r) => r.range !== null).length, {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
    // Nobody pressed anything and the browser refused nothing: no "Play video" waits, and back on screen it goes on.
    await expect(shown.getByRole("button", { name: "Play video" })).toHaveCount(
      0,
    );
    await shown.scrollIntoViewIfNeeded();
    await expect.poll(playing, { timeout: 30_000 }).toBe(true);
    await expectFramesAdvancing(page, player);
    await expect(shown.getByRole("button", { name: "Play video" })).toHaveCount(
      0,
    );
  });

  test("off screen for a while after playing by itself, the player is let go; back on screen it plays again", async ({
    page,
  }) => {
    await open(page, { seed: prepared, fillers: 12 });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    const player = shown.getByTestId("post-video-player");
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => !v.paused), {
        timeout: 30_000,
      })
      .toBe(true);
    expect((await players(page)).open).toBe(1);
    await page.getByText("An older post, number 12").scrollIntoViewIfNeeded();
    await page.waitForTimeout(5_000);
    // Not at once: a quick scroll past keeps it.
    expect((await players(page)).open).toBe(1);
    await expect
      .poll(async () => (await players(page)).open, { timeout: 15_000 })
      .toBe(0);
    await shown.scrollIntoViewIfNeeded();
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => !v.paused), {
        timeout: 30_000,
      })
      .toBe(true);
    await expectFramesAdvancing(page, player);
  });

  test("a press on the poster of a quoted video opens the quoted post", async ({
    page,
  }) => {
    const quoting = finalizeEvent(
      {
        kind: 1,
        created_at: prepared.event.created_at + 60,
        tags: [["q", prepared.event.id]],
        content: `Look at this\n\nnostr:${noteEncode(prepared.event.id)}`,
      },
      key(ME_NSEC),
    );
    await open(page, { seed: prepared, extra: [quoting] });
    const card = page.getByTestId("social-quote-card");
    const poster = card.getByTestId("post-video-poster-only");
    await poster.scrollIntoViewIfNeeded();
    await expect(poster).toBeVisible({ timeout: 30_000 });
    const box = await poster.boundingBox();
    if (!box) throw new Error("the quoted poster has no box");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page).toHaveURL(
      new RegExp(`/social/post/${prepared.event.id}`),
    );
  });

  test("a video whose list is on another server is not read at all", async ({
    page,
  }) => {
    const elsewhere: string[] = [];
    await page.route("http://elsewhere.test/**", (route) => {
      elsewhere.push(route.request().url());
      return route.fulfill({ status: 404, body: "" });
    });
    const tags = prepared.event.tags.map((tag) =>
      tag[0] === "imeta"
        ? tag.map((field) =>
            field.startsWith("url ") || field.startsWith("image ")
              ? field.replace(ORIGIN, "http://elsewhere.test")
              : field,
          )
        : tag,
    );
    const moved = finalizeEvent(
      {
        kind: 1,
        created_at: prepared.event.created_at,
        tags,
        content: "A video kept elsewhere",
      },
      key(ME_NSEC),
    );
    await open(page, { seed: { event: moved, files: prepared.files } });
    await expect(page.getByText("A video kept elsewhere")).toBeVisible();
    await page.waitForTimeout(2_000);
    await expect(page.getByTestId("post-video")).toHaveCount(0);
    expect(elsewhere).toEqual([]);
  });
});
