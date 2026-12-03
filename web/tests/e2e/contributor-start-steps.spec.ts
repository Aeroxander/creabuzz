import { expect, test, type Page } from "@playwright/test";
import { getPublicKey } from "nostr-tools/pure";

import { expectAccessible } from "../helpers/a11y";
import {
  GOOD_ANSWERS,
  expectStep,
  fillAbout,
  fillAndReachReview,
  fillReviewers,
  fillWork,
  goToStep,
  openContributorForm,
  pressNext,
} from "./helpers/contributor-start";
import { createMockRelay } from "./mock-relay";

/**
 * Starting a contributor project is five steps, one on screen at a time, the step in the address (`?step=work`).
 *
 * What this pins: the steps come in order and the heading takes the keyboard after each (never on the first arrival);
 * Next refuses only its own step's answers and says which, with the keyboard on the first one; Back, the progress, Edit
 * and Fix are never refused and keep every answer; a reload and the browser's own Back land on the same step; one-line
 * answers take Enter as Next and longer ones do not; what is typed before signing in survives a reload and the sign-up
 * the last step asks for, and is not left behind for the next person on the browser; the phone's bar of buttons sticks
 * above the tab bar without covering what is typed.
 *
 * The server and chain are stubs: the chain names no contributor kit, so Start itself stays disabled (the real run is in
 * `contributor-journey.spec.ts`).
 */

const NSEC = "8".repeat(64);
const ME = getPublicKey(Uint8Array.from(Buffer.from(NSEC, "hex")));

async function install(page: Page, { signedIn = true } = {}) {
  const relay = createMockRelay();
  await relay.install(page);
  await page.route("http://127.0.0.1:8545/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }),
    }),
  );
  // The terms load at once, so the sign-up dialog is ready.
  await page.route("**/api/join-policy", (route) =>
    route.fulfill({
      status: 200,
      json: {
        policy: {
          version: "v1",
          terms_markdown: "# Terms\n\nBe kind.",
          privacy_markdown: "# Privacy",
          age_attestation_required: false,
        },
      },
    }),
  );
  if (signedIn)
    await page.addInitScript((nsec) => {
      window.localStorage.setItem("buzz.identity.nsec", nsec);
      window.localStorage.setItem("buzz.identity.backedUp", "1");
      // Agreed to the terms the server serves, so no dialog asks again over the steps.
      window.localStorage.setItem(
        "creaton.joinPolicy.accepted",
        JSON.stringify({ version: "v1", at: 1 }),
      );
    }, NSEC);
  return relay;
}

const heading = (page: Page) => page.getByTestId("contributor-step-heading");

test("the five steps come in order, the heading takes the keyboard after each, and the first arrival keeps it", async ({
  page,
}) => {
  await install(page);
  await openContributorForm(page);
  // Nothing steals the keyboard on arrival, and the address is the clean one.
  await expect(heading(page)).not.toBeFocused();
  await expect(page).toHaveURL(/\/start\/contributor$/);

  const headings = [
    ["about", "What are you making?"],
    ["work", "What can people work on first?"],
    ["reviewers", "Who checks the work?"],
    ["shares", "What do you share?"],
    ["review", "Review and start"],
  ] as const;
  await expect(heading(page)).toHaveText(headings[0][1]);
  await fillAbout(page, GOOD_ANSWERS);
  await pressNext(page, "about");
  await expect(heading(page)).toHaveText(headings[1][1]);
  await expect(heading(page)).toBeFocused();
  await expect(page).toHaveURL(/step=work/);
  await fillWork(page, GOOD_ANSWERS.areas);
  await pressNext(page, "work");
  await expect(heading(page)).toHaveText(headings[2][1]);
  await expect(heading(page)).toBeFocused();
  await fillReviewers(page, GOOD_ANSWERS);
  await pressNext(page, "reviewers");
  await expect(heading(page)).toHaveText(headings[3][1]);
  await expect(heading(page)).toBeFocused();
  await pressNext(page, "shares");
  await expect(heading(page)).toHaveText(headings[4][1]);
  await expect(heading(page)).toBeFocused();
  await expect(page).toHaveURL(/step=review/);
  // No Next on the last step: Start is the one primary button.
  await expect(page.getByTestId("contributor-next")).toHaveCount(0);
  await expect(page.getByTestId("contributor-submit")).toBeVisible();
  // The heading is announced as the name of its section.
  await expect(
    page.getByRole("region", { name: "Review and start" }),
  ).toBeVisible();
});

test("Next with a required answer empty stays put, marks the answer, says which, and puts the keyboard on it", async ({
  page,
}) => {
  await install(page);
  await openContributorForm(page);
  await page.getByTestId("contributor-next").click();
  await expectStep(page, "about");
  const name = page.getByTestId("contributor-name");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toBeFocused();
  await expect(page.getByTestId("contributor-problem")).toHaveText(
    "Give the project a name.",
  );
  await expect(page).toHaveURL(/\/start\/contributor$/);
  // The progress offers nothing beyond the step, so nobody is led past the question.
  await expect(page.getByTestId("step-progress-go-work")).toHaveCount(0);
  // Fixing it clears the message on the next try, one answer at a time.
  await name.fill("Docs Commons");
  await page.getByTestId("contributor-next").click();
  await expect(page.getByTestId("contributor-pitch")).toBeFocused();
  await expect(page.getByTestId("contributor-problem")).toHaveText(
    "Say what it is in a sentence.",
  );
  await page
    .getByTestId("contributor-pitch")
    .fill("Open docs for everyone, written by the people who use them.");
  await page.getByTestId("contributor-next").click();
  await expectStep(page, "work");
  // A work area needs a name and what done looks like: the same, on its own step.
  await page.getByTestId("contributor-next").click();
  await expectStep(page, "work");
  await expect(page.getByTestId("contributor-project-name")).toBeFocused();
  await page.getByTestId("contributor-project-name").fill("docs");
  await page.getByTestId("contributor-next").click();
  await expect(page.getByTestId("contributor-project-check")).toBeFocused();
  await expect(page.getByTestId("contributor-problem")).toContainText(
    "Say what finished work looks like",
  );
});

test("Back and the progress are never refused, and every answer is kept", async ({
  page,
}) => {
  await install(page);
  await openContributorForm(page);
  await fillAbout(page, GOOD_ANSWERS);
  await pressNext(page, "about");
  // On the second step with nothing typed: Back still goes, and the first step still has what was typed.
  await page.getByTestId("contributor-back").click();
  await expectStep(page, "about");
  await expect(heading(page)).toBeFocused();
  await expect(page.getByTestId("contributor-name")).toHaveValue(
    GOOD_ANSWERS.name,
  );
  await expect(page.getByTestId("contributor-back")).toHaveCount(0);
  // The progress: the step reached is a button, the ones not reached are plain text and not stops of the keyboard.
  await pressNext(page, "about");
  await expect(page.getByTestId("step-progress-go-about")).toBeVisible();
  for (const unreached of ["reviewers", "shares", "review"])
    await expect(page.getByTestId(`step-progress-go-${unreached}`)).toHaveCount(
      0,
    );
  const nav = page.getByRole("navigation", {
    name: "Steps to start a contributor project",
  });
  await expect(nav.getByRole("listitem")).toHaveCount(5);
  await expect(nav.locator('[aria-current="step"]')).toContainText("Work");
  // Said once, in words: the done step names itself, the numbers are not read.
  await expect(page.getByTestId("step-progress-go-about")).toHaveAccessibleName(
    "What (done)",
  );
  await page.getByTestId("step-progress-go-about").click();
  await expectStep(page, "about");
  await expect(page.getByTestId("contributor-pitch")).toHaveValue(
    GOOD_ANSWERS.pitch,
  );
});

test("a reload lands on the same step with every answer, and the browser's Back and Forward walk the steps", async ({
  page,
}) => {
  await install(page);
  await openContributorForm(page);
  await fillAbout(page, GOOD_ANSWERS);
  await pressNext(page, "about");
  await fillWork(page, GOOD_ANSWERS.areas);
  await pressNext(page, "work");
  await expect(page).toHaveURL(/step=reviewers/);

  await page.reload();
  await expectStep(page, "reviewers");
  await expect(page.getByTestId("contributor-form-restored")).toContainText(
    "Draft restored",
  );
  // The earlier steps were reached, so they are one press away, with what was typed.
  await page.getByTestId("step-progress-go-work").click();
  await expect(page.getByTestId("contributor-project-name")).toHaveValue(
    GOOD_ANSWERS.areas[0].name,
  );
  await page.getByTestId("step-progress-go-about").click();
  await expect(page.getByTestId("contributor-name")).toHaveValue(
    GOOD_ANSWERS.name,
  );

  // The browser's Back goes back one step at a time, and the heading takes the keyboard there too.
  await page.goBack();
  await expectStep(page, "work");
  await expect(heading(page)).toBeFocused();
  await page.goBack();
  await expectStep(page, "reviewers");
  await page.goForward();
  await expectStep(page, "work");
  await expect(heading(page)).toBeFocused();
  await expect(page.getByTestId("contributor-project-name")).toHaveValue(
    GOOD_ANSWERS.areas[0].name,
  );

  // A link to a step opens it; one that is not a step opens the first.
  await page.goto("/start/contributor?step=shares");
  await expectStep(page, "shares");
  await page.goto("/start/contributor?step=nonsense");
  await expectStep(page, "about");
});

test("Review lists what is missing with a Fix that goes to the step, marks the answer and keeps the rest", async ({
  page,
}) => {
  await install(page);
  // Nobody is ever stuck: the last step can be opened with nothing filled in.
  await page.goto("/start/contributor?step=review");
  await expectStep(page, "review");
  const issues = page.getByTestId("contributor-issues");
  await expect(issues).toContainText("Fix these first");
  await expect(issues.getByRole("listitem")).toHaveCount(4);
  await expect(page.getByTestId("contributor-problem")).toHaveText(
    "Give the project a name.",
  );
  await expect(page.getByTestId("contributor-fix-work")).toHaveAccessibleName(
    "Fix in Work",
  );

  await page.getByTestId("contributor-fix-about").click();
  await expectStep(page, "about");
  // The answer is marked on arrival, and the keyboard is on it.
  await expect(page.getByTestId("contributor-name")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByTestId("contributor-name")).toBeFocused();
  await fillAbout(page, GOOD_ANSWERS);
  await page.getByTestId("step-progress-go-review").click();
  await expectStep(page, "review");
  // The first problem is gone (and the share code, which follows the name, is filled in with it): the others are listed still.
  await expect(issues.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByTestId("contributor-summary-about")).toContainText(
    GOOD_ANSWERS.name,
  );
  // Edit goes back to a step, with its answers, and its heading takes the keyboard.
  await page.getByTestId("contributor-edit-about").click();
  await expectStep(page, "about");
  await expect(heading(page)).toBeFocused();
  await expect(page.getByTestId("contributor-name")).toHaveValue(
    GOOD_ANSWERS.name,
  );
});

test("the areas against the budget are said on the Shares step, with a way to the work step", async ({
  page,
}) => {
  await install(page);
  await openContributorForm(page);
  await fillAndReachReview(page, {
    areas: [
      { name: "docs", check: "The pages are published and reviewed" },
      { name: "code", check: "The examples run and are reviewed" },
    ],
  });
  await goToStep(page, "shares");
  // Two areas of 25,000 are fine against 300,000; a budget of 40,000 holds only one of them.
  await page.getByTestId("contributor-founder-shares").fill("10000");
  await page.getByTestId("contributor-budget-shares").fill("40000");
  await page.getByTestId("contributor-next").click();
  await expectStep(page, "shares");
  await expect(page.getByTestId("contributor-problem")).toContainText(
    "Together the work areas award 50,000 Shares, more than the 40,000 the budget holds.",
  );
  await page.getByTestId("contributor-problem-fix").click();
  await expectStep(page, "work");
  // The work step has no problem of its own: it lets the person go on, to change the budget instead.
  await expect(page.getByTestId("contributor-project-size-0")).toHaveText(
    "Up to 25,000 Shares",
  );
});

test("Enter in a one-line answer is Next, Enter in a longer one is a new line, and Ctrl+Enter there is Next", async ({
  page,
}) => {
  await install(page);
  await openContributorForm(page);
  await page.getByTestId("contributor-name").fill("Docs Commons");
  await page.getByTestId("contributor-pitch").fill(GOOD_ANSWERS.pitch);
  await page.getByTestId("contributor-pitch").press("Enter");
  await expectStep(page, "work");
  // Shift with Enter is the same as Enter in a one-line answer.
  await page.getByTestId("contributor-project-name").fill("docs");
  const check = page.getByTestId("contributor-project-check");
  await check.fill("The pages are published");
  await check.press("Enter");
  // Still here, and the answer has a second line.
  await expectStep(page, "work");
  await expect(check).toHaveValue("The pages are published\n");
  await check.press("Control+Enter");
  await expectStep(page, "reviewers");
  // Back on the first step: Shift+Enter in the name box also goes on.
  await page.getByTestId("step-progress-go-about").click();
  await page.getByTestId("contributor-name").press("Shift+Enter");
  await expectStep(page, "work");
});

test("a server that cannot start projects says so on the first step, with the way out, and the steps stay usable", async ({
  page,
}) => {
  await install(page);
  await openContributorForm(page);
  const banner = page.getByTestId("contributor-gate-banner");
  await expect(banner).toContainText("Can't start here", {
    timeout: 20_000,
  });
  await banner.getByRole("button", { name: "Why?" }).click();
  await expect(banner).toContainText(
    "Contributor projects cannot be started on",
  );
  await expect(
    banner.getByTestId("contributor-gate-banner-leave"),
  ).toBeVisible();
  // Nothing is held back: the answers can still be typed and kept.
  await fillAbout(page, GOOD_ANSWERS);
  await pressNext(page, "about");
  await expect(page.getByTestId("contributor-gate-banner")).toBeVisible();
  // Only Start waits, beside its reason.
  await fillWork(page, GOOD_ANSWERS.areas);
  await pressNext(page, "work");
  await fillReviewers(page, GOOD_ANSWERS);
  await pressNext(page, "reviewers");
  await pressNext(page, "shares");
  await expect(page.getByTestId("contributor-gate-banner")).toHaveCount(0);
  await expect(page.getByTestId("contributor-submit")).toBeDisabled();
  await expect(page.getByTestId("contributor-gate")).toContainText(
    "Contributor projects cannot be started on",
  );
  await expect(
    page.getByTestId("contributor-gate").getByTestId("contributor-gate-leave"),
  ).toBeVisible();
});

/** Opens the account dialog from the header, as a person who has not signed in does. */
async function signUpFromHeader(page: Page) {
  await page.getByTestId("create-identity-cta").first().click();
  await page.getByTestId("onboarding-name").fill("Mira Okafor");
  await page.getByTestId("onboarding-policy-agree").check();
  await page.getByTestId("onboarding-create").click();
  await expect(page.getByTestId("user-chip")).toBeVisible({ timeout: 30_000 });
}

/** Signs in from the header with the recovery key, which reloads the page. */
async function signInWithKey(page: Page) {
  await page.getByTestId("sign-in-cta").first().click();
  await page.getByTestId("onboarding-signin-key").fill(NSEC);
  await page.getByTestId("onboarding-policy-agree").check();
  await page.getByTestId("onboarding-signin-submit").click();
  await expect(page.getByTestId("user-chip")).toBeVisible({ timeout: 30_000 });
}

const keptForms = (page: Page, where: "session" | "local") =>
  page.evaluate(
    (storageName) =>
      Object.keys(
        storageName === "session" ? sessionStorage : localStorage,
      ).filter((key) => key.startsWith("buzz.start.contributor-form:")),
    where,
  );

test("signed out, the answers are kept for the visit under no account, and signing up brings every one of them along", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await install(page, { signedIn: false });
  await openContributorForm(page);
  await fillAndReachReview(page);
  // The wallet advice a signed-out person cannot follow is never shown, on any step.
  await expect(page.getByTestId("contributor-form")).not.toContainText(
    /wallet in this browser|reload this page/,
  );

  // Kept for the visit, in session storage, never in the browser's lasting storage.
  expect(await keptForms(page, "session")).toHaveLength(1);
  expect(await keptForms(page, "local")).toHaveLength(0);
  await page.reload();
  await expectStep(page, "review");
  await expect(page.getByTestId("contributor-form-restored")).toBeVisible();
  await expect(page.getByTestId("contributor-summary-about")).toContainText(
    GOOD_ANSWERS.name,
  );

  // Sign up: the page comes back signed in, on the same step, with every answer.
  await signUpFromHeader(page);
  await expectStep(page, "review");
  await expect(page.getByTestId("contributor-summary-about")).toContainText(
    GOOD_ANSWERS.name,
  );
  await expect(page.getByTestId("contributor-summary-work")).toContainText(
    "docs",
  );
  // What they just typed is not a draft from before: no banner, and the copy made before signing in is gone.
  await expect(page.getByTestId("contributor-form-restored")).toHaveCount(0);
  await expect.poll(() => keptForms(page, "session")).toEqual([]);
  await expect.poll(() => keptForms(page, "local")).toHaveLength(1);
  // Going back through the steps finds everything in place.
  await page.getByTestId("contributor-edit-reviewers").click();
  await expect(page.getByTestId("contributor-reviewer-picked")).toHaveCount(3);
});

test("a person who signs in with a recovery key brings the answers typed before, with no banner and none left behind", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await install(page, { signedIn: false });
  await openContributorForm(page);
  await fillAndReachReview(page, { name: "Typed before" });
  await signInWithKey(page);
  await expectStep(page, "review");
  await expect(page.getByTestId("contributor-summary-about")).toContainText(
    "Typed before",
  );
  await expect(page.getByTestId("contributor-form-restored")).toHaveCount(0);
  await expect.poll(() => keptForms(page, "session")).toEqual([]);
  await expect.poll(() => keptForms(page, "local")).toHaveLength(1);
});

test("a form already kept for the account is not written over by what was typed before signing in", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await install(page, { signedIn: false });
  await openContributorForm(page);
  await fillAndReachReview(page, { name: "Typed before" });
  await page.evaluate(
    ([account]) => {
      const server = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}`;
      localStorage.setItem(
        `buzz.start.contributor-form:${server}|${account}|new`,
        JSON.stringify({
          name: "Kept for the account",
          pitch: "Open docs for everyone, written by the people who use them.",
          symbol: "KEPT",
          founderShares: "100000",
          budgetShares: "300000",
          projectCap: "25000",
          reviewers: "",
          quorum: "",
          projects: [{ name: "docs", check: "docs merged", shares: "25000" }],
        }),
      );
    },
    [ME],
  );
  await signInWithKey(page);
  await expectStep(page, "review");
  await expect(page.getByTestId("contributor-summary-about")).toContainText(
    "Kept for the account",
  );
  await expect(page.getByTestId("contributor-form-restored")).toBeVisible();
  // And the copy made before signing in is not left for the next person on this browser.
  await expect.poll(() => keptForms(page, "session")).toEqual([]);
});

test("at a phone's width every step fits, the buttons stay above the tab bar, and nothing typed is covered", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await install(page);
  await openContributorForm(page);
  const noSideways = async () =>
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
  // The progress says where you are in a line, once.
  await expect(page.getByTestId("step-progress-phone")).toHaveText(
    "Step 1 of 5 · What",
  );
  await noSideways();
  await expectAccessible(page, "contributor start, what, phone");
  await fillAbout(page, GOOD_ANSWERS);
  await pressNext(page, "about");

  // A long step: five work areas, so the page scrolls inside the app's own scroll area.
  await fillWork(page, [
    { name: "docs", check: "The pages are published" },
    { name: "code", check: "The examples run" },
    { name: "art", check: "The art is merged" },
    { name: "tests", check: "The tests pass" },
    { name: "talks", check: "The talk is recorded" },
  ]);
  await noSideways();
  const main = page.locator("#app-main");
  await main.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const footer = page.getByTestId("contributor-footer");
  const tabBar = page.getByTestId("app-nav");
  const footerBox = await footer.boundingBox();
  const tabBox = await tabBar.boundingBox();
  const lastBox = await page
    .getByTestId("contributor-project-check-4")
    .boundingBox();
  expect(footerBox && tabBox && lastBox).toBeTruthy();
  // The footer sits above the tab bar, and the last answer ends above the footer.
  expect((footerBox?.y ?? 0) + (footerBox?.height ?? 0)).toBeLessThanOrEqual(
    (tabBox?.y ?? 0) + 1,
  );
  expect((lastBox?.y ?? 0) + (lastBox?.height ?? 0)).toBeLessThanOrEqual(
    (footerBox?.y ?? 0) + 1,
  );
  // At the top of the page the bar is still in view, not two screens down.
  await main.evaluate((el) => {
    el.scrollTop = 0;
  });
  const top = await footer.boundingBox();
  expect((top?.y ?? 0) + (top?.height ?? 0)).toBeLessThanOrEqual(844);
  // Every control on the step is as tall as a thumb.
  const small = await page
    .getByTestId("contributor-form")
    .locator("input, textarea, select, button")
    .evaluateAll((els) =>
      els
        .map((el) => ({ el, box: el.getBoundingClientRect() }))
        .filter(
          ({ box }) => box.width > 0 && box.height > 0 && box.height < 43.5,
        )
        .map(
          ({ el, box }) =>
            `${el.getAttribute("data-testid") ?? el.tagName} ${Math.round(box.height)}`,
        ),
    );
  expect(small).toEqual([]);
  await expectAccessible(page, "contributor start, work, phone");
  await pressNext(page, "work");
  await fillReviewers(page, GOOD_ANSWERS);
  await noSideways();
  await expectAccessible(page, "contributor start, reviewers, phone");
  await pressNext(page, "reviewers");
  await noSideways();
  await expectAccessible(page, "contributor start, shares, phone");
  await pressNext(page, "shares");
  await noSideways();
  await expectAccessible(page, "contributor start, review, phone");
});
