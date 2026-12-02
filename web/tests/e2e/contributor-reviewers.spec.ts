import { expect, test } from "@playwright/test";

import { expectAccessible } from "../helpers/a11y";
import {
  GOOD_ANSWERS,
  fillAbout,
  fillAndReachReview,
  fillWork,
  openContributorForm,
  pasteReviewers,
  pressNext,
} from "./helpers/contributor-start";
import { createMockRelay } from "./mock-relay";

/**
 * Setting up Shares from a project started alone (D218): one reviewer is enough and the page says who then decides; a
 * server nobody has linked an account on says what to do instead of asking people to be found; a server that cannot
 * reach its network says so, in place of a wallet line that blames the account, with a way back (the walk of
 * 2026-11-16 showed both lines at once on a server with no chain node). The reviewers are the third step of five: the
 * network's stop is said on the first step already, and again beside Start.
 */

const NSEC = "7".repeat(64);

async function openStartPage(page: import("@playwright/test").Page) {
  const relay = createMockRelay();
  await relay.install(page);
  await page.addInitScript((nsec) => {
    window.localStorage.setItem("buzz.identity.nsec", nsec);
    window.localStorage.setItem("buzz.identity.backedUp", "1");
    window.localStorage.setItem(
      "buzz.launchpad.rpc",
      `${window.location.origin}/test-rpc`,
    );
  }, NSEC);
  // The chain node refuses every call, as a server with no node behind it does.
  await page.route("**/test-rpc", (route) => route.abort("connectionrefused"));
  await openContributorForm(page);
}

test("the reviewers step asks for one person and says one person decides", async ({
  page,
}) => {
  await openStartPage(page);
  await fillAbout(page, GOOD_ANSWERS);
  await pressNext(page, "about");
  await fillWork(page, GOOD_ANSWERS.areas);
  await pressNext(page, "work");
  await expect(page.getByTestId("contributor-step-heading")).toHaveText(
    "Who checks the work?",
  );
  await expect(page.getByTestId("contributor-step-hint")).toHaveText(
    "Pick people who will check the work, not do it.",
  );
  // No one yet: said, and the way to add someone is there.
  await expect(page.getByTestId("contributor-reviewers-empty")).toHaveText(
    "No one yet",
  );
  // Nobody here linked an account: what to do, with the way out, and the box to paste into is already open.
  const none = page.getByTestId("contributor-people-none");
  await expect(none).toContainText(
    "Nobody here can be picked yet. Ask people to link an account, or paste addresses.",
  );
  await expect(none.getByTestId("contributor-people-leave")).toHaveText(
    "Back to Start",
  );
  await expect(page.getByTestId("contributor-reviewers")).toBeVisible();
  // One reviewer is enough, and the sentence says who then decides.
  await page
    .getByTestId("contributor-reviewers")
    .fill("0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
  await expect(page.getByTestId("contributor-quorum-said")).toHaveText(
    "This reviewer decides on each piece of work alone.",
  );
  await expect(page.getByTestId("contributor-form")).not.toContainText(
    /at least three|At least two must agree/,
  );
});

test("with no network the first step says so with the way back, and so does the last, beside a Start that waits", async ({
  page,
}) => {
  await openStartPage(page);
  // Said on the first step, before anything is typed, so nobody fills five steps to learn it.
  const banner = page.getByTestId("contributor-gate-banner");
  await expect(banner).toContainText(
    "Shares can't be set up right now: this server could not reach its network. You don't need Shares to start a project.",
    { timeout: 15_000 },
  );
  await expect(banner.getByTestId("contributor-gate-banner-leave")).toHaveText(
    "Back to Start",
  );
  // Still there on the steps after it.
  await fillAbout(page, GOOD_ANSWERS);
  await pressNext(page, "about");
  await expect(page.getByTestId("contributor-gate-banner")).toBeVisible();

  await fillAndReachReview(page);
  const gate = page.getByTestId("contributor-gate");
  await expect(gate).toContainText(
    "Shares can't be set up right now: this server could not reach its network. You don't need Shares to start a project.",
  );
  // The wallet line would blame the account: with no network it is not shown, and nothing says to reload.
  await expect(page.getByTestId("contributor-form")).not.toContainText(
    /you need a wallet|network setting|reload this page/,
  );
  await expect(page.getByTestId("contributor-account-no-wallet")).toHaveCount(
    0,
  );
  await expect(page.getByTestId("contributor-submit")).toBeDisabled();
  await expect(page.getByTestId("contributor-submit")).toHaveAttribute(
    "aria-describedby",
    "contributor-account-note",
  );
  await expect(page.locator("#contributor-account-note")).toContainText(
    "could not reach its network",
  );
  await expectAccessible(page, "contributor start page without a network");
  await gate.getByTestId("contributor-gate-leave").click();
  await expect(page).toHaveURL(/\/start$/);
});

test("pasted addresses become chips that can be taken off again, and the keyboard goes back to where more are added", async ({
  page,
}) => {
  await openStartPage(page);
  await fillAbout(page, GOOD_ANSWERS);
  await pressNext(page, "about");
  await fillWork(page, GOOD_ANSWERS.areas);
  await pressNext(page, "work");
  await pasteReviewers(page, GOOD_ANSWERS.reviewers.slice(0, 2));
  const chips = page.getByTestId("contributor-reviewer-picked");
  await expect(chips).toHaveCount(2);
  // An account nobody here linked says so in words, not by colour.
  await expect(chips.first()).toContainText("Not linked to anyone here");
  await expect(chips.first()).toHaveAttribute("data-linked", "no");
  await page.getByRole("button", { name: "Remove 0x7099…79c8" }).click();
  await expect(chips).toHaveCount(1);
  // The box is the one place the list lives: taking a chip off rewrites it.
  await expect(page.getByTestId("contributor-reviewers")).toHaveValue(
    GOOD_ANSWERS.reviewers[1],
  );
  // Nobody here can be picked, so the paste box is all there is, and it takes the keyboard.
  await expect(page.getByTestId("contributor-reviewers")).toBeFocused();
  await page.getByRole("button", { name: "Remove 0x3c44…93bc" }).click();
  await expect(page.getByTestId("contributor-reviewers-empty")).toBeVisible();
});

test("a pasted address that repeats is one chip, and taking it off leaves chips and box agreeing", async ({
  page,
}) => {
  await openStartPage(page);
  await fillAbout(page, GOOD_ANSWERS);
  await pressNext(page, "about");
  await fillWork(page, GOOD_ANSWERS.areas);
  await pressNext(page, "work");
  const [first, second] = GOOD_ANSWERS.reviewers;
  await pasteReviewers(page, [
    first,
    first.toUpperCase().replace("0X", "0x"),
    second,
  ]);
  const chips = page.getByTestId("contributor-reviewer-picked");
  await expect(chips).toHaveCount(2);
  await page.getByTestId("contributor-reviewer-remove").first().click();
  // What is left in the box is what the chips show: no chip for someone who is no longer named.
  await expect(page.getByTestId("contributor-reviewers")).toHaveValue(second);
  await expect(chips).toHaveCount(1);
  await expect(chips.first()).toHaveAttribute("title", second);
});
