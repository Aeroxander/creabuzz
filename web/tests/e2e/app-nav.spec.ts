import { expect, test, type Locator, type Page } from "@playwright/test";

import { createMockRelay } from "./mock-relay";
import {
  DAY,
  event,
  install,
  now,
  openAs,
  projectRecord,
  pubkeyOf,
} from "./helpers/project-world";

/**
 * The app's four places (Home, Projects, Work, You), the one bell with one read state per server and account, and
 * the older addresses that must still open. Runs against both builds: the default one, and the contributor-only one
 * the pilot uses (where "You" shows only to someone with an account).
 */

const ME_KEY = "f1".repeat(32);
const OTHER_KEY = "f2".repeat(32);
const ME = pubkeyOf(ME_KEY);
const OTHER = pubkeyOf(OTHER_KEY);
const FOUNDER = pubkeyOf("f3".repeat(32));
const PILOT = process.env.E2E_PILOT_BUILD === "1";
const CHANNEL = "0f0f0f0f-1111-2222-3333-444444444444";

const places = (page: Page) =>
  page
    .getByTestId("app-nav")
    .locator('a[data-testid^="app-nav-"]:not([data-testid="app-nav-start"])')
    .evaluateAll((links) => links.map((a) => a.textContent?.trim()));

test("wide screens: four places and the inbox in the top bar, Explore, Boards, Rooms and Bookmarks in the side menu, no second way to the same thing", async ({
  page,
}) => {
  const relay = createMockRelay();
  await install(page, relay, ME_KEY);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByTestId("user-chip")).toBeVisible();
  // The top bar holds the four places, Home first.
  expect(await places(page)).toEqual(["Home", "Projects", "Work", "You"]);
  const nav = page.getByTestId("app-nav");
  await expect(nav.getByText("Communities")).toHaveCount(0);
  await expect(nav.getByText("Discover")).toHaveCount(0);
  const side = page.getByTestId("side-menu");
  // The side menu holds the social extras, once each, and the top bar holds none of them.
  for (const id of [
    "social-nav-explore",
    "social-nav-boards",
    "social-nav-rooms",
    "social-nav-bookmarks",
  ]) {
    await expect(side.getByTestId(id)).toHaveCount(1);
    await expect(nav.getByTestId(id)).toHaveCount(0);
  }
  // The top bar holds Home and the inbox (the bell and Messages); the side menu repeats none of them.
  for (const id of [
    "app-nav-home",
    "social-nav-notifications",
    "social-nav-messages",
  ]) {
    await expect(nav.getByTestId(id)).toHaveCount(1);
    await expect(side.getByTestId(id)).toHaveCount(0);
  }
  // Your profile is in the account menu, so neither bar has a Profile link.
  await expect(side.getByTestId("social-nav-profile")).toHaveCount(0);
  await expect(nav.getByTestId("social-nav-profile")).toHaveCount(0);
  // The top bar and the side menu share no destination.
  const hrefs = (root: Locator) =>
    root
      .locator("a[href]")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  const topHrefs = await hrefs(nav);
  const sideHrefs = await hrefs(side);
  expect(sideHrefs.length).toBeGreaterThan(0);
  expect(topHrefs.filter((href) => sideHrefs.includes(href))).toEqual([]);
  // Outside the social frame there is no side menu: Work uses the full width, and the top bar keeps the inbox.
  await page.goto("/work");
  await expect(side).toHaveCount(0);
  await expect(nav.getByTestId("social-nav-notifications")).toBeVisible();

  await nav.getByTestId("app-nav-work").click();
  await expect(page).toHaveURL(/\/work$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Work" }),
  ).toBeVisible();
  await expect(nav.getByTestId("app-nav-work")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await nav.getByTestId("app-nav-discover").click();
  await expect(page).toHaveURL(/\/discover$/);
  await nav.getByTestId("app-nav-portfolio").click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Your projects" }),
  ).toBeVisible();

  // Rooms are reached from the account menu. /rooms is outside the social frame, so there is no side menu, and the
  // top bar's You is the place your rooms belong to.
  await page.getByTestId("user-chip").click();
  await page.getByTestId("profile-menu-rooms").click();
  await expect(page).toHaveURL(/\/rooms$/);
  await expect(side).toHaveCount(0);
  await expect(nav.getByTestId("app-nav-portfolio")).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("wide screens: the top bar marks one place and the side menu at most one, never two of the same section", async ({
  page,
}) => {
  const relay = createMockRelay();
  await install(page, relay, ME_KEY);
  await page.setViewportSize({ width: 1440, height: 900 });
  const nav = page.getByTestId("app-nav");
  const side = page.getByTestId("side-menu");
  // Your profile: the side menu has no Profile to mark, and the top bar marks You, which your profile belongs to.
  await page.goto(`/u/${ME}`);
  await expect(nav.getByTestId("app-nav-portfolio")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(nav.locator("[aria-current='page']")).toHaveCount(1);
  await expect(side.locator("[aria-current='page']")).toHaveCount(0);
  // Boards: the side menu marks Boards, and the top bar marks Home, because Boards sits in Home's frame.
  await page.goto("/boards");
  await expect(side.getByTestId("social-nav-boards")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(side.locator("[aria-current='page']")).toHaveCount(1);
  await expect(nav.getByTestId("app-nav-home")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(nav.locator("[aria-current='page']")).toHaveCount(1);
  // Your projects: the top bar marks You, and there is no side menu on this page.
  await page.goto("/portfolio");
  await expect(nav.getByTestId("app-nav-portfolio")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(nav.locator("[aria-current='page']")).toHaveCount(1);
  await expect(side).toHaveCount(0);
});

test("signed out, the places are the same, except that the pilot build keeps You for people with an account", async ({
  page,
}) => {
  const relay = createMockRelay();
  await install(page, relay, null);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByTestId("app-nav-home")).toBeVisible();
  expect(await places(page)).toEqual(
    PILOT ? ["Home", "Projects", "Work"] : ["Home", "Projects", "Work", "You"],
  );
  // Signed out, the side menu has Explore and Boards only, and no Post: anyone can look at the boards. The top bar
  // has no inbox, and the side menu has no Rooms or Bookmarks.
  const nav = page.getByTestId("app-nav");
  const side = page.getByTestId("side-menu");
  await expect(side.getByTestId("social-nav-explore")).toBeVisible();
  await expect(side.getByTestId("social-nav-boards")).toBeVisible();
  await expect(side.getByTestId("social-nav-rooms")).toHaveCount(0);
  await expect(side.getByTestId("social-nav-bookmarks")).toHaveCount(0);
  await expect(side.getByTestId("social-compose")).toHaveCount(0);
  await expect(nav.getByTestId("app-nav-inbox")).toHaveCount(0);
});

test("on a phone the four places and Start fit the bar", async ({ page }) => {
  const relay = createMockRelay();
  await install(page, relay, ME_KEY);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const nav = page.getByTestId("app-nav");
  await expect(nav).toHaveAttribute("data-layout", "phone");
  expect(await places(page)).toEqual(["Home", "Projects", "Work", "You"]);
  // Start sits in the middle of the four.
  await expect(nav.getByTestId("app-nav-start")).toBeVisible();
  expect(await nav.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  for (const id of ["home", "discover", "work", "portfolio"]) {
    const box = await nav.getByTestId(`app-nav-${id}`).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  }
});

test("on a phone the top bar is the logo, search and the one bell, and the places a phone has no menu for are one tap from Home", async ({
  page,
}) => {
  const relay = createMockRelay();
  await install(page, relay, ME_KEY);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const top = page.getByTestId("app-topbar");
  await expect(top).toBeVisible();
  await expect(top.getByTestId("app-topbar-search")).toBeVisible();
  await expect(top.getByTestId("social-nav-notifications")).toBeVisible();
  // No second strip of section icons under the top bar.
  await expect(page.getByTestId("social-nav-mobile")).toHaveCount(0);
  await expect(page.getByTestId("side-menu")).toHaveCount(0);
  await page.getByTestId("home-place-boards").click();
  await expect(page).toHaveURL(/\/boards$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Boards" }),
  ).toBeVisible();
});

test("on a phone the top bar is on every page, Work included, and its controls are 44 px tap targets", async ({
  page,
}) => {
  const relay = createMockRelay();
  await install(page, relay, ME_KEY);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/work");
  await expect(page.getByTestId("app-topbar")).toBeVisible();
  await expect(page.getByTestId("app-nav")).toHaveAttribute(
    "data-layout",
    "phone",
  );
  const bell = page
    .getByTestId("app-topbar")
    .getByTestId("social-nav-notifications");
  await expect(bell).toHaveAttribute("href", "/social/notifications");
  // Every control in the top bar is a 44 px tap target.
  for (const control of [page.getByTestId("app-topbar-search"), bell]) {
    const box = await control.boundingBox();
    expect(box && box.width >= 44 && box.height >= 44).toBe(true);
  }
  // The page does not scroll sideways.
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBe(0);
});

test("older addresses still open", async ({ page }) => {
  const relay = createMockRelay();
  relay.seed(projectRecord(FOUNDER, "nebula", "Nebula", now() - DAY));
  await install(page, relay, ME_KEY);
  await page.goto("/social/explore");
  await expect(
    page.getByRole("tab", { name: "Most discussed posts", exact: true }),
  ).toBeVisible();
  await page.goto("/c");
  await expect(page.getByTestId("app-nav")).toBeVisible();
  await expect(page).toHaveURL(/\/c/);
  await page.goto("/portfolio");
  await expect(
    page.getByRole("heading", { level: 1, name: "Your projects" }),
  ).toBeVisible();
  // Boards was Home's third tab: the old address opens the Boards page, which the side menu marks. Home stays marked in
  // the top bar, since Boards sits in Home's frame on a wide screen.
  await page.goto("/?tab=boards");
  await expect(page).toHaveURL(/\/boards$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Boards" }),
  ).toBeVisible();
  await expect(
    page.getByTestId("side-menu").getByTestId("social-nav-boards"),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("app-nav-home")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goto(`/launchpad/nebula?author=${FOUNDER}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Nebula");
});

test("one bell in the top bar counts what is new in rooms too, and reading it is remembered for this account only", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay();
  // A mention of me in a room, and one of someone else.
  const mention = (who: string, id: number) =>
    event(
      9,
      FOUNDER,
      "hello there",
      [
        ["h", CHANNEL],
        ["p", who],
      ],
      now() - 600 + id,
    );
  relay.seed(mention(ME, 1));
  relay.seed(mention(OTHER, 2));
  await install(page, relay, ME_KEY);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  // The bell is in the top bar's inbox, and the side menu does not repeat it.
  const bell = page
    .getByTestId("app-nav-inbox")
    .getByTestId("social-nav-notifications");
  await expect(
    page.getByTestId("side-menu").getByTestId("social-nav-notifications"),
  ).toHaveCount(0);
  await expect(bell.getByTestId("social-unread")).toHaveText("1", {
    timeout: 20_000,
  });
  // The Notifications page says where it is.
  await bell.click();
  await expect(page.getByTestId("social-rooms-notice")).toContainText(
    "1 new mention or notice in your rooms.",
  );
  // Its link goes to the rooms list, never the list of communities.
  await expect(
    page
      .getByTestId("social-rooms-notice")
      .getByRole("link", { name: "Open rooms" }),
  ).toHaveAttribute("href", "/rooms");
  // Looking at Notifications marks everything read, rooms included: one read state.
  await page.goto("/discover");
  await expect(bell).toBeVisible();
  await expect(bell.getByTestId("social-unread")).toHaveCount(0);
  const keys = await page.evaluate(() => Object.keys(localStorage));
  // One note of it, naming the server and the account; none of the old unscoped ones.
  expect(keys.filter((k) => k.includes("notifications.seen"))).toEqual([
    expect.stringMatching(
      new RegExp(`^creaton\\.notifications\\.seen\\..+\\|${ME}$`),
    ),
  ]);

  // Someone else signing in on this browser has not read theirs.
  await openAs(page, OTHER_KEY, "/");
  await expect(bell.getByTestId("social-unread")).toHaveText("1", {
    timeout: 20_000,
  });
});

/** A button is the filled green one when it carries the primary background; outline and ghost buttons never do. */
const FILLED = /(^|\s)bg-primary(\s|$)/;

test("signed out, the top bar has one green button: Start a project, then an outline Sign up and a quiet Sign in", async ({
  page,
}) => {
  const relay = createMockRelay();
  await install(page, relay, null);
  await page.setViewportSize({ width: 1280, height: 800 });
  // On Home the welcome's own Start a project is the page's one green button, so the bar's is an outline button there.
  await page.goto("/");
  await expect(page.getByTestId("app-nav-start")).toHaveText("Start a project");
  await expect(page.getByTestId("app-nav-start")).not.toHaveClass(FILLED);
  await expect(page.locator("a.bg-primary, button.bg-primary")).toHaveCount(1);
  // Anywhere else the bar's Start a project is the green one.
  await page.goto("/discover");
  const nav = page.getByTestId("app-nav");
  const start = nav.getByTestId("app-nav-start");
  const signUp = nav.getByTestId("create-identity-cta");
  const signIn = nav.getByTestId("sign-in-cta");

  await expect(start).toHaveText("Start a project");
  await expect(start).toHaveClass(FILLED);
  await expect(signUp).toHaveText("Sign up");
  await expect(signUp).not.toHaveClass(FILLED);
  await expect(signUp).toHaveClass(/btn-glass/);
  await expect(signIn).toHaveText("Sign in");
  await expect(signIn).not.toHaveClass(FILLED);
  await expect(signIn).not.toHaveClass(/btn-glass/);
  // One filled green button in the whole bar.
  await expect(nav.locator("button.bg-primary, a.bg-primary")).toHaveCount(1);

  // The keyboard order is the order on screen: Start a project, Sign up, Sign in.
  const order = await nav
    .locator(
      "[data-testid='app-nav-start'], [data-testid='create-identity-cta'], [data-testid='sign-in-cta']",
    )
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
  expect(order).toEqual([
    "app-nav-start",
    "create-identity-cta",
    "sign-in-cta",
  ]);

  // Every way in opens what it says, by the keyboard as well as the pointer.
  await signUp.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Create your account" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("onboarding-dialog")).toHaveCount(0);
  await signIn.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Sign in" })).toBeVisible();
  await page.keyboard.press("Escape");
  await start.click();
  await expect(page).toHaveURL(/\/start$/);
});

test("signed in the Start button is an outline button: the side menu's Post is the one green button", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });

  const none = createMockRelay();
  await install(page, none, ME_KEY);
  await page.goto("/");
  const start = page.getByTestId("app-nav").getByTestId("app-nav-start");
  await expect(start).toHaveText("Start");
  await expect(start).not.toHaveClass(FILLED);
  await expect(page.getByTestId("social-compose")).toHaveClass(FILLED);

  await page.unrouteAll({ behavior: "ignoreErrors" });
  const some = createMockRelay();
  some.seed(projectRecord(ME, "mine", "Mine", now() - DAY));
  await install(page, some, ME_KEY);
  await page.goto("/start");
  // The form's own read of the person's earlier projects is the one the bar shares: once it is done, the bar knows.
  await expect(page.getByTestId("quick-start-go")).toBeEnabled();
  await expect(start).toHaveText("Start");
  await expect(start).not.toHaveClass(FILLED);
  await expect(start).toHaveClass(/btn-glass/);
});
