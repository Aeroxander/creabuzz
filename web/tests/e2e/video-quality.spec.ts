import {
  type Browser,
  expect,
  type Locator,
  type Page,
  type Route,
  test,
} from "@playwright/test";
import { parseSizeIndex } from "@creaton/core/storage/video-list.ts";

import { expectAccessible } from "../helpers/a11y";
import {
  expectFramesAdvancing,
  listOf,
  ME,
  open,
  ORIGIN,
  OTHER_NSEC,
  type Prepared,
  players,
  prepareVideoPost,
} from "./video-page";

/**
 * The quality choice on a posted video: "Auto" by default (and it says which size is playing), one size kept once
 * chosen, switching in the middle of playing without a restart, the keyboard, a choice remembered on this device and
 * applied to every video, and the same for a private video, where a person with no key still gets only the free opening.
 *
 * The 6-second clip has two sizes (360 and 720) and is cut in pieces of about 4 seconds. The player here is small, so
 * Auto keeps the smallest size. What size a piece was fetched in is read from the reads the media store saw: each size
 * is a file of its own, and a piece is a range of it.
 */

test.setTimeout(240_000);

const KEY = "creaton.video.quality";

type Sized = ReturnType<typeof listOf>["list"];

/** A piece of a picture's file: a read of a range that does not start at the file's opening part. */
function pieceStart(range: string | null): number | null {
  const from = /^bytes=(\d+)-/.exec(range ?? "")?.[1];
  return from === undefined || Number(from) === 0 ? null : Number(from);
}

/** The hash a media address names. */
function hashOf(route: Route): string {
  const path = new URL(route.request().url()).pathname;
  return path.slice(path.lastIndexOf("/") + 1).split(".")[0];
}

/**
 * Holds a piece of the picture on its way (the reads of the sound and of every opening part go on), so a size can be
 * chosen, or the connection can change, while it is still being fetched. It is the first piece, or with `after` the
 * piece after that many others, and everything later waits behind it. With `track` "sound" it holds the sound's pieces
 * the same way (and lets the picture's go on). Register it after `open`.
 */
async function holdPiece(
  page: Page,
  list: Sized,
  after = 0,
  track: "picture" | "sound" = "picture",
) {
  if (track === "sound" && !list.audio)
    throw new Error("the video has no sound");
  const pictures = new Set(
    track === "sound" && list.audio
      ? [list.audio.pack.hash]
      : list.sizes.map((size) => size.pack.hash),
  );
  const held: Route[] = [];
  let holding = true;
  let seen = 0;
  await page.route("**/media/**", async (route) => {
    const piece = pieceStart(route.request().headers().range ?? null);
    if (holding && piece !== null && pictures.has(hashOf(route))) {
      seen += 1;
      if (seen > after) {
        held.push(route);
        return;
      }
    }
    await route.fallback();
  });
  return {
    count: () => held.length,
    async release() {
      holding = false;
      for (const route of held.splice(0))
        await route.fallback().catch(() => {});
    },
  };
}

/** The reads of pieces of one size's file (not its opening part), in the order they were made. */
const piecesOf = (
  store: Awaited<ReturnType<typeof open>>["store"],
  pack: string,
  from = 0,
) =>
  store.reads
    .slice(from)
    .filter((read) => read.hash === pack && pieceStart(read.range) !== null);

const button = (shown: Locator) => shown.getByTestId("video-quality-button");

/** Plays a video that waits for a press (less motion asked for), as a person does. */
async function press(shown: Locator) {
  await shown.scrollIntoViewIfNeeded();
  await expect(shown.getByTestId("post-video-poster")).toBeVisible();
  await shown.getByRole("button", { name: "Play video" }).click();
  await expect(button(shown)).toBeVisible({ timeout: 30_000 });
}

/** A fresh browser window on the video post, with whatever the spec wants in the device's storage first. */
async function fresh(
  browser: Browser,
  prepared: Prepared,
  options: {
    saved?: string;
    nsec?: string;
    kept?: boolean;
    calm?: boolean;
    viewport?: { width: number; height: number };
  } = {},
) {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
    ...(options.viewport ? { viewport: options.viewport } : {}),
  });
  const page = await context.newPage();
  if (options.calm) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(
    ([saved, kept, name]) => {
      if (saved) window.localStorage.setItem("creaton.video.quality", saved);
      if (kept) window.localStorage.setItem(name as string, kept);
    },
    [
      options.saved ?? "",
      options.kept ? (prepared.kept ?? "") : "",
      `creaton.private-video.keys.${ME}`,
    ],
  );
  const opened = await open(page, { seed: prepared, nsec: options.nsec });
  return { context, page, ...opened };
}

test.describe("the quality choice on a posted video", () => {
  test.describe.configure({ mode: "default" });
  let prepared: Prepared;
  let sealed: Prepared;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(420_000);
    prepared = await prepareVideoPost(browser);
    sealed = await prepareVideoPost(browser, { privateOpening: 4 });
  });

  test("Auto is the default, shows the size playing, and the menu lists the sizes the video has and no others", async ({
    page,
  }) => {
    const { list } = listOf(prepared);
    expect(list.sizes.map((size) => size.lines)).toEqual([360, 720]);
    const { store } = await open(page, { seed: prepared });
    // The Escape keys the page (above the menu) gets to see: the one that closes the menu is the menu's alone.
    await page.evaluate(() => {
      const w = window as unknown as { __escapes: number };
      w.__escapes = 0;
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") w.__escapes += 1;
      });
    });
    const escapes = () =>
      page.evaluate(
        () => (window as unknown as { __escapes: number }).__escapes,
      );
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    // Auto, and which size is playing: the player is small, so the smallest.
    await expect(button(shown)).toHaveAccessibleName("Quality: Auto (360p)", {
      timeout: 60_000,
    });
    await expectFramesAdvancing(page, shown.getByTestId("post-video-player"));
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
    await expect(shown.getByTestId("video-quality-note")).toHaveCount(0);

    // From the keyboard: Space opens it, with Auto (the checked one) focused.
    await button(shown).focus();
    await expect(button(shown)).toHaveAttribute("aria-haspopup", "menu");
    await expect(button(shown)).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Space");
    const menu = shown.getByRole("menu", { name: "Quality" });
    await expect(menu).toBeVisible();
    await expect(button(shown)).toHaveAttribute("aria-expanded", "true");
    const items = menu.getByRole("menuitemradio");
    // Auto, then each size of the video: nothing else (no 1080p, no 2160p).
    await expect(items).toHaveText(["Auto", "360p", "720p"]);
    await expect(items.nth(0)).toHaveAttribute("aria-checked", "true");
    await expect(items.nth(1)).toHaveAttribute("aria-checked", "false");
    await expect(items.nth(0)).toBeFocused();
    await expectAccessible(page, "the quality menu, open");
    // Arrows move and wrap; Home and End jump.
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(2)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(items.nth(2)).toBeFocused();
    await page.keyboard.press("Home");
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press("End");
    await expect(items.nth(2)).toBeFocused();
    // Escape closes it, changes nothing, and focus is back on the button.
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(button(shown)).toBeFocused();
    await expect(button(shown)).toHaveAttribute("aria-expanded", "false");
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
    // That Escape was the menu's: the page above it (a sheet, a lightbox) did not see it and stays open.
    expect(await escapes()).toBe(0);
    // With the menu closed, Escape is the page's again.
    await page.keyboard.press("Escape");
    await expect.poll(escapes).toBe(1);
    // Enter opens it too, and so do the down and the up arrow, each with the checked item focused; Tab closes it.
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("ArrowDown");
    await expect(menu).toBeVisible();
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await page.keyboard.press("ArrowUp");
    await expect(menu).toBeVisible();
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(menu).toHaveCount(0);
    // A press outside closes it.
    await button(shown).click();
    await expect(menu).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(menu).toHaveCount(0);

    // Choosing with Space, from the keyboard: open, down to 360p, Space. It is kept, and focus is back on the button.
    await button(shown).focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(menu).toHaveCount(0);
    await expect(button(shown)).toBeFocused();
    await expect(button(shown)).toHaveAccessibleName("Quality: 360p");
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(
      "360",
    );

    // Auto, and then the smaller size chosen, kept the smallest size for every piece the whole time.
    const small = list.sizes[0].pack.hash;
    const large = list.sizes[1].pack.hash;
    expect(piecesOf(store, small).length).toBeGreaterThan(0);
    expect(piecesOf(store, large)).toHaveLength(0);
    // One name for the control: nothing else in the page is called Quality.
    await expect(page.getByRole("button", { name: /^Quality/ })).toHaveCount(1);
  });

  test("a size chosen while playing is kept, takes effect at the next piece, and nothing restarts; Auto goes back", async ({
    page,
  }) => {
    const { list } = listOf(prepared);
    const small = list.sizes[0].pack.hash;
    const large = list.sizes[1].pack.hash;
    // Less motion asked for: nothing is fetched until the press, so the first piece can be held for the choice.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { store } = await open(page, { seed: prepared });
    const hold = await holdPiece(page, list);
    const shown = page.getByTestId("post-video");
    await press(shown);
    await expect.poll(hold.count).toBe(1);
    // Nothing is playing yet, so Auto has no size to show.
    await expect(button(shown)).toHaveAccessibleName("Quality: Auto");
    await page.evaluate(() => {
      (window as unknown as { __kept: Element | null }).__kept =
        document.querySelector('[data-testid="post-video-player"]');
    });

    // From the keyboard: open, down to 720p, Enter. The menu closes and focus is back on the button.
    await button(shown).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const menu = shown.getByRole("menu", { name: "Quality" });
    await expect(menu.getByRole("menuitemradio").nth(2)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    await expect(button(shown)).toBeFocused();
    await expect(button(shown)).toHaveAccessibleName("Quality: 720p");
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(
      "720",
    );
    // The piece in flight was chosen before; the choice is for the next one.
    await hold.release();
    await expect
      .poll(() => piecesOf(store, large).length, { timeout: 30_000 })
      .toBeGreaterThan(0);
    const player = shown.getByTestId("post-video-player");
    await expectFramesAdvancing(page, player);
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), {
        timeout: 30_000,
      })
      .toBeGreaterThan(4.5);
    // First piece in the small size (it was on its way), then every later piece in the chosen size.
    expect(piecesOf(store, small)).toHaveLength(1);
    expect(piecesOf(store, large)).toHaveLength(1);
    // The video was never restarted: one player, the same element, one media source, the play head where it was.
    expect(
      await page.evaluate(
        () =>
          document.querySelector('[data-testid="post-video-player"]') ===
          (window as unknown as { __kept: Element | null }).__kept,
      ),
    ).toBe(true);
    expect((await players(page)).made).toBe(1);
    // A chosen size shows itself, not what is playing.
    await expect(button(shown)).toHaveAccessibleName("Quality: 720p");

    // Back to Auto, in the middle of playing: it shows the size on screen now, and nothing restarts.
    await button(shown).click();
    await shown.getByRole("menuitemradio", { name: "Auto" }).click();
    await expect(button(shown)).toBeFocused();
    await expect(button(shown)).toHaveAccessibleName("Quality: Auto (720p)", {
      timeout: 30_000,
    });
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(
      "auto",
    );
    expect((await players(page)).made).toBe(1);
    expect(
      await player.evaluate((v: HTMLVideoElement) => v.currentTime),
    ).toBeGreaterThan(4);
  });

  test("a chosen size is remembered on this device and kept for the next page", async ({
    page,
  }) => {
    const { list } = listOf(prepared);
    const small = list.sizes[0].pack.hash;
    const large = list.sizes[1].pack.hash;
    const { store } = await open(page, { seed: prepared });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    await expect(button(shown)).toBeVisible({ timeout: 60_000 });
    await button(shown).click();
    await shown.getByRole("menuitemradio", { name: "720p" }).click();
    await expect(button(shown)).toHaveAccessibleName("Quality: 720p");
    // One small plain value under one key.
    expect(
      await page.evaluate(() =>
        Object.entries(localStorage).filter(([k]) => /quality/i.test(k)),
      ),
    ).toEqual([[KEY, "720"]]);

    const before = store.reads.length;
    await page.reload();
    const again = page.getByTestId("post-video");
    await again.scrollIntoViewIfNeeded();
    await expect(button(again)).toHaveAccessibleName("Quality: 720p", {
      timeout: 60_000,
    });
    await expectFramesAdvancing(page, again.getByTestId("post-video-player"));
    // Every piece of this page came in the remembered size.
    expect(piecesOf(store, large, before).length).toBeGreaterThan(0);
    expect(piecesOf(store, small, before)).toHaveLength(0);
  });

  test("a remembered size the video does not have plays Auto, and the saved choice is left as it was", async ({
    browser,
  }) => {
    for (const saved of ["2160", "1080", "banana", "720p", "-3", ""]) {
      const { context, page } = await fresh(browser, prepared, { saved });
      try {
        const shown = page.getByTestId("post-video");
        await shown.scrollIntoViewIfNeeded();
        await expect(button(shown)).toHaveAccessibleName(
          "Quality: Auto (360p)",
          { timeout: 60_000 },
        );
        await button(shown).click();
        await expect(
          shown.getByRole("menuitemradio", { name: "Auto" }),
        ).toHaveAttribute("aria-checked", "true");
        await page.keyboard.press("Escape");
        // Nothing was written over it.
        expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(
          saved === "" ? null : saved,
        );
      } finally {
        await context.close();
      }
    }
  });

  test("a size above what the connection was measured to carry says so in one calm line, and a smaller one does not", async ({
    page,
  }) => {
    const { list } = listOf(prepared);
    const [small, large] = list.sizes;
    // Every large download takes as long as a connection halfway between the two sizes (four fifths of it) would need.
    const speed = (small.bitsPerSecond + large.bitsPerSecond) / 2 / 0.8;
    const { store } = await open(page, { seed: prepared });
    await page.route("**/media/**", async (route) => {
      const range = /^bytes=(\d+)-(\d+)$/.exec(
        route.request().headers().range ?? "",
      );
      const bytes = range ? Number(range[2]) - Number(range[1]) + 1 : 0;
      if (bytes >= 20_000) {
        await new Promise((resolve) =>
          setTimeout(resolve, (bytes * 8 * 1000) / speed),
        );
      }
      await route.fallback();
    });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    await expect(button(shown)).toHaveAccessibleName("Quality: Auto (360p)", {
      timeout: 90_000,
    });
    expect(piecesOf(store, small.pack.hash).length).toBeGreaterThan(0);
    const note = shown.getByTestId("video-quality-note");
    // Auto and the smaller size: nothing to say.
    await expect(note).toHaveCount(0);
    await button(shown).click();
    await shown.getByRole("menuitemradio", { name: "720p" }).click();
    await expect(note).toHaveText(
      "This size may pause now and then on your connection.",
    );
    // One calm line, said to a screen reader politely, and not an alarm.
    await expect(shown.getByRole("status")).toContainText("may pause");
    await expect(shown.getByRole("alert")).toHaveCount(0);
    await button(shown).click();
    await shown.getByRole("menuitemradio", { name: "360p" }).click();
    await expect(note).toHaveCount(0);
  });

  test("the slow-connection line follows the speed as it is measured, with no other change on screen", async ({
    browser,
  }) => {
    const { list } = listOf(prepared);
    const [small, large] = list.sizes;
    // The measure leans towards the slowest downloads (a harmonic mean), so one piece at a third of what 720p needs is
    // enough to pull it under what 720p needs, beside any number of fast ones.
    const speed = large.bitsPerSecond / 3;
    // The 720p size is saved, so every piece is in it: nothing changes on screen but the connection.
    const { context, page, store } = await fresh(browser, prepared, {
      saved: "720",
      calm: true,
    });
    try {
      let slow = false;
      await page.route("**/media/**", async (route) => {
        const range = /^bytes=(\d+)-(\d+)$/.exec(
          route.request().headers().range ?? "",
        );
        const bytes = range ? Number(range[2]) - Number(range[1]) + 1 : 0;
        if (slow && bytes >= 20_000) {
          await new Promise((resolve) =>
            setTimeout(resolve, (bytes * 8 * 1000) / speed),
          );
        }
        await route.fallback();
      });
      // The first piece comes at full speed; the second is held on its way. The sound's second piece is held too, so
      // the video waits at the end of the first piece: nothing else on screen changes while the speed is measured.
      const hold = await holdPiece(page, list, 1);
      const holdSound = await holdPiece(page, list, 1, "sound");
      const shown = page.getByTestId("post-video");
      await press(shown);
      await expect.poll(hold.count).toBe(1);
      const note = shown.getByTestId("video-quality-note");
      await expect(button(shown)).toHaveAccessibleName("Quality: 720p");
      expect(piecesOf(store, large.pack.hash)).toHaveLength(1);
      await expect(note).toHaveCount(0);
      // The connection gets slow while the second piece is on its way. Nobody touches the menu, the choice stays the
      // same size, and the size on screen stays the same size: only the measured speed changes.
      slow = true;
      await hold.release();
      await expect(note).toHaveText(
        "This size may pause now and then on your connection.",
        { timeout: 30_000 },
      );
      expect(piecesOf(store, large.pack.hash)).toHaveLength(2);
      expect(piecesOf(store, small.pack.hash)).toHaveLength(0);
      await expect(button(shown)).toHaveAccessibleName("Quality: 720p");
      // It is still waiting: the line came from the measured speed, not from the video ending or anything else.
      expect(
        await shown
          .getByTestId("post-video-player")
          .evaluate((v: HTMLVideoElement) => v.ended || v.currentTime > 4.5),
      ).toBe(false);
      await holdSound.release();
    } finally {
      await context.close();
    }
  });

  test("on a phone the menu stays inside the video, so no tap meant for a size lands on the post's buttons below", async ({
    browser,
  }) => {
    const { context, page } = await fresh(browser, prepared, {
      viewport: { width: 360, height: 740 },
    });
    try {
      const shown = page.getByTestId("post-video");
      await shown.scrollIntoViewIfNeeded();
      await expect(button(shown)).toBeVisible({ timeout: 60_000 });
      const frame = (await shown.boundingBox()) ?? {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
      };
      // The menu (Auto and two sizes at the phone's tap height) is taller than the video is.
      expect(frame.width).toBeLessThan(360);
      await button(shown).click();
      const menu = shown.getByRole("menu", { name: "Quality" });
      await expect(menu).toBeVisible();
      const items = menu.getByRole("menuitemradio");
      await expect(items).toHaveText(["Auto", "360p", "720p"]);
      const room = await menu.evaluate((m) => ({
        scrolls: m.scrollHeight > m.clientHeight,
      }));
      expect(room.scrolls, "it scrolls rather than hanging out").toBe(true);
      const inside = async (target: Locator) => {
        const box = (await target.boundingBox()) ?? {
          x: 0,
          y: 0,
          width: 0,
          height: 0,
        };
        expect(box.y, "starts inside the video").toBeGreaterThanOrEqual(
          frame.y - 0.5,
        );
        expect(box.y + box.height, "ends inside the video").toBeLessThanOrEqual(
          frame.y + frame.height + 0.5,
        );
        expect(box.x + box.width).toBeLessThanOrEqual(
          frame.x + frame.width + 0.5,
        );
      };
      await inside(menu);
      // Every item, reached from the keyboard, is inside the video and is what a tap at its centre lands on.
      const topmost = (target: Locator) =>
        target.evaluate((item) => {
          const box = item.getBoundingClientRect();
          const hit = document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          );
          return hit?.closest('[role="menuitemradio"]') === item;
        });
      for (const key of ["Home", "End"]) {
        await page.keyboard.press(key);
        const reached = items.nth(key === "Home" ? 0 : 2);
        await expect(reached).toBeFocused();
        await inside(reached);
        expect(
          await topmost(reached),
          `a tap on ${key}'s item lands on it`,
        ).toBe(true);
      }
      // A tap on the last size chooses it (and not Share, Repost or Delete under the video).
      await items.nth(2).click();
      await expect(menu).toHaveCount(0);
      await expect(button(shown)).toHaveAccessibleName("Quality: 720p");
      expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(
        "720",
      );
    } finally {
      await context.close();
    }
  });

  test("a private video: the creator's chosen size plays past the free opening, in the size chosen", async ({
    browser,
  }) => {
    const { list } = listOf(sealed);
    expect(list.access, "the list is a private one").toBeTruthy();
    const small = list.sizes[0].pack.hash;
    const large = list.sizes[1].pack.hash;
    const { context, page, store } = await fresh(browser, sealed, {
      kept: true,
      calm: true,
    });
    try {
      const hold = await holdPiece(page, list);
      const shown = page.getByTestId("post-video");
      await press(shown);
      await expect.poll(hold.count).toBe(1);
      await button(shown).click();
      // The sizes offered are the video's own, all of them under its key lock.
      await expect(
        shown.getByRole("menu", { name: "Quality" }).getByRole("menuitemradio"),
      ).toHaveText(["Auto", "360p", "720p"]);
      await shown.getByRole("menuitemradio", { name: "720p" }).click();
      await hold.release();
      const player = shown.getByTestId("post-video-player");
      // Past the free opening (4 seconds): the rest is scrambled, and plays.
      await expect
        .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), {
          timeout: 60_000,
        })
        .toBeGreaterThan(4.5);
      await expectFramesAdvancing(page, player);
      await expect(shown.getByTestId("post-video-problem")).toHaveCount(0);
      expect(piecesOf(store, small)).toHaveLength(1);
      expect(piecesOf(store, large)).toHaveLength(1);
      expect((await players(page)).made).toBe(1);
    } finally {
      await context.close();
    }
  });

  test("a person with no key who chose a size still gets only the free opening", async ({
    browser,
  }) => {
    const { list } = listOf(sealed);
    const { context, page, store } = await fresh(browser, sealed, {
      nsec: OTHER_NSEC,
      saved: "720",
    });
    try {
      const shown = page.getByTestId("post-video");
      await shown.scrollIntoViewIfNeeded();
      const note = shown.getByTestId("post-video-private");
      await expect(note).toBeVisible({ timeout: 60_000 });
      // Left out of the video, there is no quality control beside the note: the person has nothing to choose.
      await expect(shown.getByTestId("video-quality")).toHaveCount(0);
      // Where the second piece of each size's file starts: nothing at or after it may be asked for.
      const ends = list.sizes.map((size) => {
        const body = store.files.get(size.index.hash)?.body.toString("utf8");
        const index = parseSizeIndex(
          JSON.parse(body ?? "null"),
          size,
          list.durationMs,
        );
        if (!index) throw new Error("an index does not read");
        return [
          size.pack.hash,
          index.init.bytes + index.segments[0].bytes,
        ] as const;
      });
      for (const [pack, end] of ends) {
        for (const read of store.reads.filter((r) => r.hash === pack)) {
          const from = /^bytes=(\d+)-/.exec(read.range ?? "")?.[1];
          if (from !== undefined) {
            expect(Number(from), `a read of ${read.range}`).toBeLessThan(end);
          }
        }
      }
      // The 720p size was asked for (it is the chosen one), and only its opening piece was given.
      expect(piecesOf(store, list.sizes[1].pack.hash)).toHaveLength(1);
      expect((await players(page)).mostFrames).toBeGreaterThan(0);
    } finally {
      await context.close();
    }
  });
});
