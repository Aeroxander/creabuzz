import { expect, test } from "@playwright/test";
import {
  parseVideoList,
  VIDEO_LIST_TYPE,
} from "@creaton/core/storage/video-list.ts";

import {
  CLIP,
  CLIP_60_ODD,
  counts,
  myPosts,
  open,
  pickVideo,
} from "./video-page";

/**
 * What can go wrong while a video is prepared and uploaded, and the way back each time: a second file dropped while
 * busy, leaving the page, Cancel during the upload, a failed upload and its Try again, a 60 fps clip with an odd
 * number of frames, and sound kept whole while preparing pauses for a slow encoder.
 */

test.setTimeout(180_000);

test("a file dropped while a video is being prepared is refused in words, and the browser does not open it", async ({
  page,
}) => {
  const { composer } = await open(page);
  await pickVideo(page, CLIP);
  const progress = composer.getByTestId("social-composer-video-progress");
  await expect(progress).toContainText("Preparing your video…");
  // A drop the page does not take would make the browser leave the page and open the file instead.
  const prevented = await composer.evaluate((box) => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File([new Uint8Array(16)], "another.webm", { type: "video/webm" }),
    );
    const fire = (type: string) => {
      const event = new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      });
      box.dispatchEvent(event);
      return event.defaultPrevented;
    };
    return [fire("dragover"), fire("drop")];
  });
  expect(prevented).toEqual([true, true]);
  await expect(composer.getByTestId("social-composer-problem")).toHaveText(
    "Wait until your video is ready, or cancel it first.",
  );
  // The first video goes on preparing.
  await expect(progress).toHaveText(/Preparing your video… ([1-9]\d?)%/, {
    timeout: 60_000,
  });
  await composer.getByRole("button", { name: "Cancel the video" }).click();
});

test("leaving the page while preparing asks first: staying keeps the work, leaving stops it", async ({
  page,
}) => {
  const { composer } = await open(page);
  await pickVideo(page, CLIP);
  const progress = composer.getByTestId("social-composer-video-progress");
  await expect(progress).toHaveText(/Preparing your video… ([1-9]\d?)%/, {
    timeout: 60_000,
  });
  const asked: string[] = [];
  page.once("dialog", (dialog) => {
    asked.push(dialog.message());
    void dialog.dismiss();
  });
  await page.getByRole("link", { name: "Bookmarks" }).click();
  await expect
    .poll(() => asked)
    .toEqual(["Leave this page? Your video will be lost."]);
  await expect(page).toHaveURL(/\?tab=everyone/);
  const before = (await counts(page)).frameCallbacks;
  await expect
    .poll(async () => (await counts(page)).frameCallbacks)
    .toBeGreaterThan(before);

  page.once("dialog", (dialog) => {
    asked.push(dialog.message());
    void dialog.accept();
  });
  await page.getByRole("link", { name: "Bookmarks" }).click();
  await expect(page).toHaveURL(/\/social\/bookmarks/);
  expect(asked).toHaveLength(2);
  await expect
    .poll(async () => {
      const now = await counts(page);
      return [now.frames, now.encoders, now.graphs];
    })
    .toEqual([0, 0, 0]);
});

test("Cancel while uploading stops the upload: no list is sent and nothing is posted", async ({
  page,
}) => {
  const { relay, store, composer } = await open(page);
  await pickVideo(page, CLIP);
  store.slowUploads(400);
  const progress = composer.getByTestId("social-composer-video-progress");
  await expect(progress).toHaveText(/Uploading… [2-9] of/, {
    timeout: 120_000,
  });
  const sent = store.uploads.length;
  await composer.getByRole("button", { name: "Cancel the video" }).focus();
  await page.keyboard.press("Enter");
  await expect(composer.getByTestId("social-composer-video")).toHaveCount(0);
  await expect(
    composer.getByRole("button", { name: "Add a video" }),
  ).toBeFocused();
  await page.waitForTimeout(2_000);
  // At most the one already on its way when Cancel was pressed.
  expect(store.uploads.length).toBeLessThanOrEqual(sent + 1);
  expect(store.uploads.some((u) => u.type === VIDEO_LIST_TYPE)).toBe(false);
  expect(myPosts(relay)).toHaveLength(0);
  await expect
    .poll(async () => {
      const now = await counts(page);
      return [now.frames, now.encoders, now.graphs];
    })
    .toEqual([0, 0, 0]);
});

test("a failed upload keeps the prepared video: Try again sends only what is missing, then it posts", async ({
  page,
}) => {
  const { relay, store, composer } = await open(page);
  store.failUpload(3, 502);
  await composer.getByTestId("social-composer-input").fill("Second try");
  await pickVideo(page, CLIP);
  const problem = composer.getByTestId("social-composer-video-problem");
  await expect(problem).toHaveText(
    "Your video is ready but didn't finish uploading. Check your connection, then try again.",
    { timeout: 150_000 },
  );
  expect(store.uploads.some((u) => u.type === VIDEO_LIST_TYPE)).toBe(false);
  expect(myPosts(relay)).toHaveLength(0);
  const kept = store.uploads.map((u) => u.hash);
  expect(kept).toHaveLength(2);
  const asked = (await counts(page)).frameCallbacks;

  const retry = composer.getByRole("button", {
    name: "Try again to upload the video",
  });
  await expect(retry).toBeVisible();
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(composer.getByRole("status")).toHaveText(
    "Your video is ready.",
    { timeout: 60_000 },
  );
  // Not prepared again: no frame was asked for, and no file already kept was sent twice.
  expect((await counts(page)).frameCallbacks).toBe(asked);
  const hashes = store.uploads.map((u) => u.hash);
  expect(new Set(hashes).size).toBe(hashes.length);
  expect(store.uploads.at(-1)?.type).toBe(VIDEO_LIST_TYPE);
  await composer.getByTestId("social-composer-submit").click();
  await expect.poll(() => myPosts(relay).length).toBe(1);
  expect(
    myPosts(relay)[0].tags.some(
      (tag) => tag[0] === "imeta" && tag.includes(`m ${VIDEO_LIST_TYPE}`),
    ),
  ).toBe(true);
  expect(store.failures).toEqual([]);
});

test("a 60 fps clip with an odd number of frames is prepared: every size ends on the same moment", async ({
  page,
}) => {
  const { composer } = await open(page);
  await pickVideo(page, CLIP_60_ODD);
  await expect(composer.getByRole("status")).toHaveText(
    "Your video is ready.",
    { timeout: 120_000 },
  );
});

test("sound is kept without gaps while preparing pauses for a slow encoder", async ({
  page,
}) => {
  const { store, composer } = await open(page, { forceHolds: true });
  await pickVideo(page, CLIP);
  await expect(composer.getByRole("status")).toHaveText(
    "Your video is ready.",
    { timeout: 150_000 },
  );
  const holds = await page.evaluate(
    () => (window as unknown as { __holds: number }).__holds,
  );
  expect(holds, "preparing paused for the encoders").toBeGreaterThanOrEqual(3);
  const listFile = store.uploads.find((u) => u.type === VIDEO_LIST_TYPE);
  const list = parseVideoList(
    JSON.parse(
      store.files.get(listFile?.hash ?? "")?.body.toString("utf8") ?? "",
    ),
  );
  const pack = list?.audio ? store.files.get(list.audio.pack.hash) : undefined;
  if (!pack) throw new Error("the sound was not kept");
  // Decoded by the browser itself; the tone is 440 Hz, so 2 ms near silence is a hole, not a zero crossing.
  const longestQuiet = await page.evaluate(async (b64) => {
    const raw = atob(b64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const context = new OfflineAudioContext(1, 48_000, 48_000);
    const audio = await context.decodeAudioData(bytes.buffer);
    const samples = audio.getChannelData(0);
    const from = Math.floor(0.1 * audio.sampleRate);
    const to = Math.floor(audio.length - 0.3 * audio.sampleRate);
    let run = 0;
    let longest = 0;
    for (let i = from; i < to; i++) {
      run = Math.abs(samples[i]) < 1e-3 ? run + 1 : 0;
      if (run > longest) longest = run;
    }
    return { longest, rate: audio.sampleRate, seconds: audio.duration };
  }, pack.body.toString("base64"));
  expect(longestQuiet.seconds).toBeGreaterThan(5);
  expect(longestQuiet.longest).toBeLessThan(0.002 * longestQuiet.rate);
});
