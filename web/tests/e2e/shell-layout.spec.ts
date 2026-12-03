import { expect, type Page, test } from "@playwright/test";

import { createMockRelay } from "./mock-relay";
import { DAY, install, now } from "./helpers/project-world";

/**
 * The app shell on Home: one navigation per size, the side menu beside the timeline on the social pages, the rail only
 * from 1280 px and only when it has something to show, the timeline centred on a wide screen (with or without the
 * rail), the side menu staying in view as the page scrolls, Home opening on Everyone, and one Rooms page on every size.
 */

const ME_KEY = "f1".repeat(32);
/** The author of the open project the rail lists (a hex key, as the rail spec's launch record uses). */
const AUTHOR = "e".repeat(64);

/** An open project for the rail's Projects block, shaped as the rail spec's launch record. */
function openProject(at: number) {
  return {
    id: "launch-nebula",
    pubkey: AUTHOR,
    created_at: at,
    kind: 37001,
    tags: [
      ["d", "nebula"],
      ["name", "Nebula"],
      ["t", "dao-launchpad"],
      ["chain", "11155111"],
    ],
    content: JSON.stringify({
      pitch: "Nebula pitch.",
      stage: "live",
      currency: "USDC",
      budget: "1000000",
      requiredRaised: "6000000",
    }),
    sig: "sig",
  };
}

/** Opens Home signed in. With `withRail`, one open project is on the server so the rail has a block to show. */
async function openHome(
  page: Page,
  width: number,
  height: number,
  { withRail = false, posts = 0 }: { withRail?: boolean; posts?: number } = {},
) {
  const relay = createMockRelay();
  if (withRail) {
    relay.seed(openProject(now() - DAY));
  }
  // Posts make the feed taller than a short window, so a wheel has something to scroll.
  for (let i = 0; i < posts; i++) {
    relay.seed({
      id: `shell-post-${i}`.padEnd(64, "0"),
      pubkey: AUTHOR,
      created_at: now() - 3600 * (i + 1),
      kind: 1,
      tags: [],
      content: `Post ${i + 1} about the shell layout.`,
      sig: "sig",
    });
  }
  await install(page, relay, ME_KEY);
  // No terms set on this server, so no "could not check the terms" notice covers the page or hangs off its side.
  await page.route("**/api/join-policy", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({}),
    }),
  );
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await expect(page.getByTestId("app-nav")).toBeVisible({ timeout: 20_000 });
}

const box = async (page: Page, testId: string) => {
  const b = await page.getByTestId(testId).boundingBox();
  if (!b) throw new Error(`${testId} has no box`);
  return b;
};

/** The timeline's centre, and the page's main area's centre: the timeline sits in the middle when these match. */
async function centreOffset(page: Page): Promise<number> {
  const main = await page.locator("main#app-main").boundingBox();
  const glass = await page
    .getByTestId("social-shell")
    .locator(".plain")
    .first()
    .boundingBox();
  if (!main || !glass) throw new Error("the shell has no box");
  return Math.abs(glass.x + glass.width / 2 - (main.x + main.width / 2));
}

test("at 1440 with nothing for the rail to show, the rail is not drawn and the timeline sits in the middle of the page", async ({
  page,
}) => {
  await openHome(page, 1440, 900);
  // Let the rail's reads settle: a quiet server has no projects, trends or people, so the rail has nothing to draw.
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("social-rail")).toBeHidden();
  expect(await centreOffset(page)).toBeLessThan(24);
  const side = await box(page, "side-menu");
  const glass = await page
    .getByTestId("social-shell")
    .locator(".plain")
    .first()
    .boundingBox();
  if (!glass) throw new Error("the timeline has no box");
  // No wide empty band between the side menu and the timeline.
  expect(glass.x - (side.x + side.width)).toBeLessThan(400);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("at 1440 with the rail's content, the timeline is in the middle of the screen, the side menu sits right against its left edge, and the rail is to its right", async ({
  page,
}) => {
  await openHome(page, 1440, 900, { withRail: true });
  await expect(page.getByTestId("social-rail-projects")).toContainText(
    "Nebula",
    { timeout: 20_000 },
  );
  // The timeline is the centre column, so it stays in the middle whether or not the rail shows beside it.
  expect(await centreOffset(page)).toBeLessThan(24);
  const side = await box(page, "side-menu");
  const glass = await page
    .getByTestId("social-shell")
    .locator(".plain")
    .first()
    .boundingBox();
  const rail = await box(page, "social-rail");
  if (!glass) throw new Error("the timeline has no box");
  // The side menu is the column just left of the timeline: its right edge is the timeline's left edge.
  expect(Math.abs(glass.x - (side.x + side.width))).toBeLessThan(2);
  // The rail is the column just right of the timeline: it is not over the timeline, and it is to the right of it.
  expect(rail.x).toBeGreaterThanOrEqual(glass.x + glass.width - 1);
  expect(rail.x).toBeGreaterThan(glass.x);
  // The timeline keeps a comfortable reading width.
  expect(glass.width).toBeGreaterThan(560);
  expect(glass.width).toBeLessThan(700);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("at 1440 the side menu stays in view while the page scrolls, and the top bar is still there", async ({
  page,
}) => {
  // A short window, and posts below the composer, so the Home page is taller than the screen and scrolls.
  await openHome(page, 1440, 520, { posts: 8 });
  await expect(page.getByText("about the shell layout").first()).toBeVisible({
    timeout: 20_000,
  });
  const composerBefore = await box(page, "social-composer-input");
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, 1400);
  await page.waitForTimeout(400);
  // The page has moved up under the side menu (the composer is further up the screen than before).
  const composerAfter = await box(page, "social-composer-input");
  expect(composerAfter.y).toBeLessThan(composerBefore.y - 50);
  // The page has moved; the side menu's top is still on screen, and its first links are reachable.
  const side = await box(page, "side-menu");
  expect(side.y).toBeGreaterThanOrEqual(0);
  expect(side.y).toBeLessThan(120);
  await expect(page.getByTestId("social-nav-explore")).toBeInViewport();
  await expect(page.getByTestId("app-nav")).toBeInViewport();
});

test("the rail is drawn from 1280 px and not below it, and it is not drawn on a phone", async ({
  page,
}) => {
  await openHome(page, 1280, 800, { withRail: true });
  await expect(page.getByTestId("social-rail")).toBeVisible();
  await page.setViewportSize({ width: 1279, height: 800 });
  await expect(page.getByTestId("social-rail")).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.getByTestId("social-rail")).toHaveCount(0);
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(page.getByTestId("social-rail")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("social-rail")).toHaveCount(0);
  // Once the page has settled at the new width (a resize lays out over a few frames), nothing scrolls sideways.
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
});

test("at 390 the top bar is above the page, and a sticky page title sits under it, not under the bar's old offset", async ({
  page,
}) => {
  await openHome(page, 390, 844);
  const top = await box(page, "app-topbar");
  expect(top.y).toBeLessThanOrEqual(1);
  expect(top.height).toBeGreaterThanOrEqual(44);
  await page.mouse.move(200, 500);
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(400);
  const title = await box(page, "social-page-bar");
  // Once scrolled, the page title is pinned at the top of the page's area, directly under the top bar.
  expect(title.y).toBeGreaterThanOrEqual(top.y + top.height - 1);
  expect(title.y).toBeLessThan(top.y + top.height + 4);
});

test("Home opens on Everyone for someone who has never picked a tab", async ({
  page,
}) => {
  await openHome(page, 1440, 900);
  await expect(page.getByRole("tab", { name: "Everyone" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // Updates is still a tab, one press away.
  await page.getByTestId("social-tab-projects").click();
  await expect(page.getByRole("tab", { name: "Updates" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("Rooms is one page on both sizes: the phone's Rooms place and the side menu's Rooms both open the rooms list", async ({
  page,
}) => {
  await openHome(page, 390, 844);
  await expect(page.getByTestId("home-place-rooms")).toHaveAttribute(
    "href",
    "/rooms",
  );
  await page.getByTestId("home-place-rooms").click();
  await expect(page).toHaveURL(/\/rooms$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Rooms" }),
  ).toBeVisible();

  // On a wide screen the side menu is part of the social pages (Home here), and its Rooms goes to the same page.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("social-nav-rooms")).toHaveAttribute(
    "href",
    "/rooms",
  );
  await page.getByTestId("social-nav-rooms").click();
  await expect(page).toHaveURL(/\/rooms$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Rooms" }),
  ).toBeVisible();
  // The Rooms page is outside the social frame, so it has no side menu and uses the full width.
  await expect(page.getByTestId("side-menu")).toHaveCount(0);
  // The Communities directory is its own page, also outside the social frame: no side menu there, and the top bar's
  // You (the place Communities belongs to) is the one marked.
  await page.goto("/c");
  await expect(page.getByTestId("side-menu")).toHaveCount(0);
  await expect(page.getByTestId("app-nav-portfolio")).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("on a phone, Boards does not mark Home in the tab bar", async ({
  page,
}) => {
  await openHome(page, 390, 844);
  await page.getByTestId("home-place-boards").click();
  await expect(page).toHaveURL(/\/boards$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Boards" }),
  ).toBeVisible();
  await expect(
    page.getByTestId("app-nav").getByTestId("app-nav-home"),
  ).not.toHaveAttribute("aria-current", "page");
});

test("on a phone, the boards filter sits directly under the page title, with no band left from the old icon strip", async ({
  page,
}) => {
  await openHome(page, 390, 844);
  await page.getByTestId("home-place-boards").click();
  await expect(page).toHaveURL(/\/boards$/);
  await expect(page.getByTestId("boards-filter-bar")).toBeVisible();
  const title = await box(page, "social-page-bar");
  const filter = await box(page, "boards-filter-bar");
  expect(Math.abs(filter.y - (title.y + title.height))).toBeLessThanOrEqual(2);
});
