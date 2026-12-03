import { expect, test } from "@playwright/test";

import { expectAccessible } from "../helpers/a11y";
import { createMockRelay } from "./mock-relay";
import {
  coordOf,
  DAY,
  event,
  install,
  now,
  projectRecord,
  pubkeyOf,
  type Relay,
} from "./helpers/project-world";
import { ME, ME_KEY, seedWorld } from "./helpers/your-projects-world";

/**
 * The Work page: every open request for help across the listed projects, filtered by size, with "I can do this" as the
 * one tap; and, signed in, a board of the person's tasks by lane with what needs them in a strip above it. Requests a
 * team marked as found, and projects that are not listed, are not on it. A failed read is said, never shown as "no
 * work". The board's own lanes, tabs and actions are in work-board.spec.ts.
 */

const A = pubkeyOf("91".repeat(32));
const B = pubkeyOf("92".repeat(32));
const C = pubkeyOf("93".repeat(32));

function ask(
  relay: Relay,
  founder: string,
  id: string,
  text: string,
  size: string,
  at: number,
) {
  const update = event(
    47003,
    founder,
    { title: "This week", body: "" },
    [
      ["a", coordOf(founder, id)],
      ["help-needed", text],
      ["help-size", size],
    ],
    at,
  );
  relay.seed(update);
  return update;
}

function seedRequests(relay: Relay) {
  relay.seed(projectRecord(A, "atlas", "Atlas", now() - 30 * DAY));
  relay.seed(projectRecord(B, "birch", "Birch", now() - 20 * DAY));
  relay.seed(projectRecord(C, "cedar", "Cedar", now() - 10 * DAY));
  relay.seed(
    projectRecord(C, "quiet", "Quiet Work", now() - 5 * DAY, {
      content: { listing: "unlisted" },
    }),
  );
  const atlas = ask(
    relay,
    A,
    "atlas",
    "Test sign-up on an old phone.",
    "small",
    now() - 3 * DAY,
  );
  ask(relay, B, "birch", "Design the landing page.", "large", now() - 2 * DAY);
  // Cedar asked, and its founder has since marked the help as found.
  const cedar = ask(relay, C, "cedar", "Write the docs.", "small", now() - DAY);
  relay.seed(
    event(
      47003,
      C,
      { title: "Help found", body: "" },
      [
        ["a", coordOf(C, "cedar")],
        ["e", cedar.id],
        ["help-found", cedar.id],
      ],
      now() - 3600,
    ),
  );
  ask(relay, C, "quiet", "A secret task.", "small", now() - 60);
  return { atlas };
}

test("open work across every listed project is one list, by size, with one tap to offer", async ({
  page,
}) => {
  const relay = createMockRelay({ applyDeletions: true });
  const { atlas } = seedRequests(relay);
  await install(page, relay, null);
  await page.goto("/work");
  const open = page.getByTestId("work-open");
  const items = open.getByTestId("work-open-item");
  // Newest first; the request marked found and the project that is not listed are not here.
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Birch");
  await expect(items.nth(0)).toContainText("Design the landing page.");
  await expect(items.nth(0)).toContainText("Large");
  await expect(items.nth(1)).toContainText("Atlas");
  await expect(open).not.toContainText("Write the docs.");
  await expect(open).not.toContainText("A secret task.");
  // A visitor has no tasks, so no board, no strip and no explaining paragraph: one line that says where tasks show.
  await expect(page.getByTestId("work-waiting")).toHaveCount(0);
  await expect(page.getByTestId("work-board")).toHaveCount(0);
  await expect(
    page
      .getByTestId("work-signin")
      .getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("work-scope-mine")).toHaveCount(0);
  await expectAccessible(page, "Work");

  const size = (id: string) => page.getByTestId(`work-size-${id}`);
  await size("small").click();
  await expect(size("small")).toHaveAttribute("aria-pressed", "true");
  await expect(items).toHaveCount(1);
  await expect(items).toContainText("Atlas");
  await size("medium").click();
  await expect(open.getByTestId("work-open-empty")).toContainText(
    "Nothing matches",
  );
  // The way back is on the page while a filter hides anything.
  await page.getByTestId("work-clear-filters").click();
  await expect(items).toHaveCount(2);
  await expect(size("all")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("work-clear-filters")).toHaveCount(0);

  // The project filter narrows to one project.
  await page
    .getByTestId("work-project-filter")
    .selectOption({ label: "Birch" });
  await expect(items).toHaveCount(1);
  await expect(items).toContainText("Birch");
  await page
    .getByTestId("work-project-filter")
    .selectOption({ label: "All projects" });

  // The one tap leads to the request on its project's page, where the offer is made.
  const tap = items.nth(1).getByTestId("work-open-do");
  await expect(tap).toHaveAttribute("href", new RegExp(`#update-${atlas.id}$`));
  await tap.click();
  await expect(page).toHaveURL(new RegExp(`#update-${atlas.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Atlas");
});

test("signed in, what needs you is a short strip with one button each, and the board holds the tasks", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  seedWorld(relay);
  await install(page, relay, ME_KEY);
  await page.goto("/work");
  const waiting = page.getByTestId("work-waiting");
  const rows = waiting.getByTestId("work-waiting-item");
  const kinds = () =>
    rows.evaluateAll((list) => list.map((r) => r.getAttribute("data-kind")));
  // Six things need me, the ones others wait on first. Every one is listed, so the count and the rows agree.
  await expect(waiting.getByTestId("work-waiting-count")).toHaveText("6", {
    timeout: 30_000,
  });
  await expect
    .poll(kinds)
    .toEqual([
      "check",
      "offers",
      "task-yes",
      "invitation",
      "task-due",
      "update-due",
    ]);
  await expect(waiting.getByTestId("work-waiting-toggle")).toHaveCount(0);
  const first = rows.first();
  await expect(first).toContainText("Record sign-up.");
  await expect(first).toContainText("Nebula");
  await expect(first.getByRole("link")).toHaveAccessibleName(
    "Needs you: Check, Nebula - Record sign-up.",
  );
  // An offer says what it answers, and in which project, not only how many there are.
  await expect(rows.nth(1)).toContainText("1 offer:");
  await expect(rows.nth(1)).toContainText("Nebula");
  // No paragraph of explanation anywhere on the page.
  await expect(page.getByTestId("work-page")).not.toContainText(
    "Things only you can move forward",
  );
  await expect(page.getByTestId("work-page")).not.toContainText(
    "Waiting on you",
  );

  // The tasks I was given, by lane: the one waiting for my yes, and the one I took on.
  const accept = page.getByTestId("work-lane-accept");
  await expect(accept.getByTestId("work-yours-item")).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(accept).toContainText("Draw the logo.");
  await expect(
    accept.getByRole("button", { name: /Yes, I'll do it/ }),
  ).toBeVisible();
  const doing = page.getByTestId("work-lane-doing");
  await expect(doing.getByTestId("work-yours-item")).toHaveCount(1);
  await expect(doing.getByTestId("work-yours-item")).toHaveAttribute(
    "data-state",
    "in-progress",
  );
  await expect(doing).toContainText("Write the readme.");
  await expect(doing).toContainText("Orbit");
  // A task that waits for my yes is on its lane, and the card a strip row is about carries the mark.
  await expect(accept.getByTestId("work-card")).toHaveAttribute(
    "data-needs-you",
    "true",
  );
  await expectAccessible(page, "the Work page, signed in");
  // Their own project's request is in the open lane too.
  await expect(page.getByTestId("work-open")).toContainText(
    "Someone to test on an older phone.",
  );
});

test("when the open requests cannot be checked the page says so, with a retry", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const relay = createMockRelay({ applyDeletions: true });
  seedRequests(relay);
  // The read of what answers the requests never comes back.
  relay.setClosingSockets(
    (filter) =>
      Array.isArray(filter?.kinds) &&
      filter.kinds.includes(47003) &&
      Array.isArray(filter?.["#e"]),
  );
  await install(page, relay, null);
  await page.goto("/work");
  const open = page.getByTestId("work-open");
  await expect(open.getByTestId("work-open-failed")).toBeVisible({
    timeout: 60_000,
  });
  await expect(open.getByTestId("work-open-item")).toHaveCount(0);
  await expect(open.getByTestId("work-open-empty")).toHaveCount(0);
  relay.setClosingSockets(false);
  await open.getByRole("button", { name: "Try again" }).click();
  await expect(open.getByTestId("work-open-item")).toHaveCount(2, {
    timeout: 30_000,
  });
});

test("at 390px the Work page fits with no sideways scroll", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const relay = createMockRelay({ applyDeletions: true });
  seedRequests(relay);
  await install(page, relay, null);
  await page.goto("/work");
  await expect(page.getByTestId("work-open-item")).toHaveCount(2);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("an offer on an older request says what it answers, even when its project has a newer request", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  seedWorld(relay);
  // A newer request on the same project: the older one with the offer is no longer the project's newest request.
  ask(relay, ME, "nebula", "Someone to write the FAQ.", "small", now() - DAY);
  await install(page, relay, ME_KEY);
  await page.goto("/work");
  const waiting = page.getByTestId("work-waiting");
  // The newer update also means the team posted lately, so "Update due" is no longer needed: five, not six.
  await expect(waiting.getByTestId("work-waiting-count")).toHaveText("5", {
    timeout: 30_000,
  });
  await expect(waiting.locator('[data-kind="update-due"]')).toHaveCount(0);
  const offer = waiting.locator('[data-kind="offers"]');
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(offer).toContainText(
      "1 offer: Someone to test on an older phone.",
    );
    await expect(offer).toContainText("Nebula");
    await expect(offer).toBeVisible();
  }
});

test("with no open request the page says so and offers one thing to do alone: start a project", async ({
  page,
}) => {
  const relay = createMockRelay({ applyDeletions: true });
  await install(page, relay, null);
  await page.goto("/work");
  const empty = page.getByTestId("work-open-empty");
  await expect(empty).toContainText("No open requests");
  // A title and one thing to do: no paragraph about what projects post here.
  await expect(empty).not.toContainText("Projects post what they need");
  const start = empty.getByRole("link", { name: "Start a project" });
  await expect(start).toHaveAttribute("href", "/start");
  // Not the page's green button: the size filter already is, and an empty state is quiet.
  await expect(start).not.toHaveClass(/bg-primary/);
  await start.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/start/);
});
