import { expect, type Page, test } from "@playwright/test";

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
import {
  ME,
  ME_KEY,
  NEW_KEY,
  seeded,
  seedWorld,
} from "./helpers/your-projects-world";

/**
 * The Work board: the lane each task is in, what a card says and which button it carries, the two scopes, a yes that
 * moves a card and the keyboard with it, an offer made from its card, the phone's tabs with the keyboard, and reads
 * that failed said as failed (never as an empty lane).
 */

const OTHER = pubkeyOf("e2".repeat(32));

function askOn(
  relay: Relay,
  founder: string,
  id: string,
  text: string,
  at: number,
) {
  return relay.seed(
    event(
      47003,
      founder,
      { title: "This week", body: "" },
      [
        ["a", coordOf(founder, id)],
        ["help-needed", text],
        ["help-size", "small"],
      ],
      at,
    ),
  );
}

/** The person's world, plus a request on Orbit that someone else made (Nebula's own request is the person's). */
function world(relay: Relay) {
  seedWorld(relay);
  askOn(relay, OTHER, "orbit", "Record a short demo video.", now() - 2 * DAY);
}

const status = (page: Page) => page.getByTestId("work-status");

test("each task is in the lane its state says, and a card carries only the button that person may use", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  world(relay);
  await install(page, relay, ME_KEY);
  await page.goto("/work");

  const board = page.getByRole("region", { name: "Work board" });
  await expect(board).toBeVisible();
  // Five lanes, always the same five, each named with its count in one heading.
  await expect(
    board.getByRole("heading", { level: 2, name: /^Open \d$/ }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("work-lane-accept")).toBeVisible();
  const accept = page.getByTestId("work-lane-accept");
  const doing = page.getByTestId("work-lane-doing");
  const review = page.getByTestId("work-lane-review");
  const done = page.getByTestId("work-lane-done");
  await expect(accept.getByRole("heading", { level: 2 })).toHaveText(
    /To accept\s*1/,
    {
      timeout: 30_000,
    },
  );
  await expect(doing.getByRole("heading", { level: 2 })).toHaveText(
    /In progress\s*1/,
  );
  // Mine: I have nothing in review or done, and the lanes say so in a word, with no instructions.
  // An empty lane shows its count and nothing else.
  await expect(review.getByRole("heading", { level: 2 })).toHaveText(
    /In review\s*0/,
  );
  await expect(done.getByRole("heading", { level: 2 })).toHaveText(/Done\s*0/);
  await expect(review).not.toContainText("No tasks");
  await expect(done).not.toContainText("Nothing yet");
  await expect(page.getByTestId("work-page")).not.toContainText(
    "You haven't taken on a task yet",
  );

  // A task given to me waits for my yes; one I took on carries "Hand in" to the project's page.
  await expect(
    accept.getByRole("button", { name: "Yes, I'll do it: Draw the logo." }),
  ).toBeVisible();
  const handIn = doing.getByRole("link", {
    name: "Hand in: Write the readme.",
  });
  await expect(handIn).toHaveAttribute("href", /#task-[0-9a-f]+$/);

  // My own request has no "I can do this" (a team cannot offer on its own request); someone else's has.
  const open = page.getByTestId("work-open");
  const nebula = open
    .getByTestId("work-open-item")
    .filter({ hasText: "Nebula" });
  await expect(nebula).toHaveCount(1);
  await expect(
    nebula.getByRole("link", {
      name: "Open: Someone to test on an older phone.",
    }),
  ).toBeVisible();
  await expect(nebula.getByTestId("work-open-do")).toHaveCount(0);
  const orbit = open.getByTestId("work-open-item").filter({ hasText: "Orbit" });
  await expect(orbit.getByTestId("work-open-do")).toBeVisible();

  // The other scope: work other people do for the projects I started. A handed-in piece waits for my check.
  await page.getByTestId("work-scope-projects").click();
  await expect(page.getByTestId("work-scope-projects")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("work-scope-mine")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(review.getByTestId("work-yours-item")).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(review).toContainText("Record sign-up.");
  await expect(review).toContainText("Robin");
  const check = review.getByRole("link", {
    name: "Check task: Record sign-up.",
  });
  await expect(check).toHaveAttribute(
    "href",
    new RegExp(`#task-${seeded.checkTaskId}$`),
  );
  // Their task that waits for their yes is no button of mine.
  await expect(accept).not.toContainText("Draw the logo.");
  await expect(accept.getByRole("button")).toHaveCount(0);
  // The Open lane is the same in both scopes.
  await expect(orbit).toHaveCount(1);
  await expectAccessible(page, "the Work board");
});

test("a yes moves the card to In progress and the keyboard goes with it", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  world(relay);
  await install(page, relay, ME_KEY);
  await page.goto("/work");
  const accept = page.getByTestId("work-lane-accept");
  const doing = page.getByTestId("work-lane-doing");
  const yes = accept.getByRole("button", {
    name: "Yes, I'll do it: Draw the logo.",
  });
  await expect(yes).toBeVisible({ timeout: 30_000 });
  await yes.focus();
  await page.keyboard.press("Enter");

  // The card leaves To accept and appears in In progress, the person is told once, and focus is on its title.
  await expect(doing).toContainText("Draw the logo.", { timeout: 30_000 });
  await expect(accept).not.toContainText("Draw the logo.");
  await expect(accept.getByRole("heading", { level: 2 })).toHaveText(
    /To accept\s*0/,
  );
  await expect(status(page)).toHaveText("Moved to In progress");
  const title = doing.getByRole("link", {
    name: "Draw the logo.",
    exact: true,
  });
  await expect(title).toBeFocused();
  // The server has the yes: one signed step, by me, for that task.
  const yesStep = relay.events.find(
    (e) =>
      e.pubkey === ME &&
      e.tags.some((t) => t[0] === "task-part" && t[1] === "accept") &&
      e.tags.some((t) => t[0] === "task" && t[1] !== undefined),
  );
  expect(yesStep).toBeDefined();
  // ... and the card now offers what comes next.
  await expect(
    doing.getByRole("link", { name: "Hand in: Draw the logo." }),
  ).toBeVisible();
});

test("an offer is made from its card: a note, the chip, and the keyboard returned to the card", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  world(relay);
  await install(page, relay, ME_KEY);
  await page.goto("/work");
  const card = page
    .getByTestId("work-open-item")
    .filter({ hasText: "Record a short demo video." });
  const button = card.getByRole("button", { name: "I can do this: Orbit" });
  await expect(button).toBeVisible({ timeout: 30_000 });
  await expect(button).toHaveAttribute("aria-expanded", "false");

  // Open and close with the keyboard: Enter opens it, Escape puts it away and returns to the button.
  await button.focus();
  await page.keyboard.press("Enter");
  const note = card.getByLabel("Note (optional)");
  await expect(note).toBeFocused();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await expect(button).toBeFocused();
  // A modifier makes no difference: Shift+Space opens it as Space does.
  await page.keyboard.press("Shift+Space");
  await expect(note).toBeFocused();

  await note.fill("I have an hour on Thursday.");
  await card.getByRole("button", { name: "Send offer" }).click();
  await expect(card.getByTestId("work-card-offered")).toHaveText("You offered");
  await expect(button).toHaveCount(0);
  await expect(
    card.getByRole("link", { name: "Record a short demo video." }),
  ).toBeFocused();
  await expect(status(page)).toHaveText("Offer sent");
  // The server has it: a public offer on that request, with the note.
  const offer = relay.events.find(
    (e) => e.pubkey === ME && e.tags.some((t) => t[0] === "help-offer"),
  );
  expect(offer).toBeDefined();
  expect(JSON.parse(offer?.content ?? "{}").body).toBe(
    "I have an hour on Thursday.",
  );
  expect(offer?.tags.find((t) => t[0] === "p")?.[1]).toBe(OTHER);
  // Read back from the server it still says so (and another reload does not offer twice).
  await page.reload();
  await expect(
    page
      .getByTestId("work-open-item")
      .filter({ hasText: "Record a short demo video." })
      .getByTestId("work-card-offered"),
  ).toBeVisible({ timeout: 30_000 });
});

test("a person who owes nothing and was given nothing sees five quiet lanes and no strip", async ({
  page,
}) => {
  const relay = createMockRelay({ applyDeletions: true });
  await install(page, relay, NEW_KEY);
  await page.goto("/work");
  await expect(page.getByTestId("work-open-empty")).toContainText(
    "No open requests",
    {
      timeout: 30_000,
    },
  );
  await expect(page.getByTestId("work-open-start")).toHaveAttribute(
    "href",
    "/start",
  );
  await expect(page.getByTestId("work-waiting")).toHaveCount(0);
  await expect(
    page.getByTestId("work-lane-accept").getByRole("heading", { level: 2 }),
  ).toHaveText(/To accept\s*0/);
  await expect(
    page.getByTestId("work-lane-doing").getByRole("heading", { level: 2 }),
  ).toHaveText(/In progress\s*0/);
  await expect(
    page.getByTestId("work-lane-review").getByRole("heading", { level: 2 }),
  ).toHaveText(/In review\s*0/);
  await expect(
    page.getByTestId("work-lane-done").getByRole("heading", { level: 2 }),
  ).toHaveText(/Done\s*0/);
  await expect(page.getByTestId("work-yours-failed")).toHaveCount(0);
});

test("when my tasks cannot be read the lanes say so, never that there are none", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const relay = createMockRelay({ applyDeletions: true });
  world(relay);
  // The read of the tasks that name me never comes back.
  relay.setClosingSockets(
    (filter) =>
      Array.isArray(filter?.["#p"]) &&
      Array.isArray(filter?.["#l"]) &&
      filter["#l"].includes("creaton-task"),
  );
  await install(page, relay, ME_KEY);
  await page.goto("/work");
  const failed = page.getByTestId("work-yours-failed");
  await expect(failed).toBeVisible({ timeout: 90_000 });
  await expect(failed).toContainText("Couldn't load your tasks.");
  await expect(page.getByText("No tasks", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Nothing yet", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("work-lane-count-doing")).toContainText("–");
  // The open requests do not depend on it, and are there.
  await expect(page.getByTestId("work-open-item").first()).toBeVisible();
  relay.setClosingSockets(false);
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByTestId("work-lane-doing").getByTestId("work-yours-item"),
  ).toHaveCount(1, { timeout: 30_000 });
  await expect(failed).toHaveCount(0);
});

test("a lane shows eight cards and then says how many more, and the way to see them", async ({
  page,
}) => {
  const relay = createMockRelay({ applyDeletions: true });
  for (let i = 0; i < 10; i++) {
    const founder = pubkeyOf(`${(0x40 + i).toString(16)}`.repeat(32));
    relay.seed(
      projectRecord(founder, `p${i}`, `Project ${i}`, now() - (30 - i) * DAY),
    );
    askOn(relay, founder, `p${i}`, `Ask number ${i}`, now() - i * 3600);
  }
  await install(page, relay, null);
  await page.goto("/work");
  const items = page.getByTestId("work-open-item");
  await expect(items).toHaveCount(8, { timeout: 30_000 });
  const more = page.getByRole("button", { name: "Show 2 more in Open" });
  await expect(more).toHaveText("Show 2 more");
  await more.click();
  await expect(items).toHaveCount(10);
  await expect(more).toHaveCount(0);
});

test("on a wide screen five lanes sit side by side; on a laptop the board scrolls inside itself", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  world(relay);
  await install(page, relay, ME_KEY);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/work");
  const lanes = page.locator("section[data-testid^='work-lane-']");
  await expect(lanes).toHaveCount(5, { timeout: 30_000 });
  const boxes = await lanes.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), width: r.width, right: r.right };
    }),
  );
  expect(new Set(boxes.map((b) => b.top)).size).toBe(1);
  for (const box of boxes)
    expect(box.width).toBeGreaterThanOrEqual(13.5 * 16 - 1);
  // The lanes are columns that fill the screen, not a strip across the top: at least 60% of its 900px height, and
  // never past the maximum (80% of the screen) before they scroll inside themselves.
  const heights = await lanes.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().height),
  );
  for (const height of heights) {
    expect(height).toBeGreaterThanOrEqual(0.6 * 900 - 1);
    expect(height).toBeLessThanOrEqual(0.8 * 900 + 1);
  }
  expect(boxes[4].right).toBeLessThanOrEqual(1440);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);

  await page.setViewportSize({ width: 1100, height: 800 });
  const board = page.getByRole("region", { name: "Work board" });
  expect(await board.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
    true,
  );
  // Nothing outside it grows the page: a hidden label in a lane scrolled out of sight is clipped with the lane.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  // A keyboard user can scroll it: the region takes focus, and the arrow keys move it.
  await board.focus();
  await expect(board).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => board.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("a person whose projects are all read is not told a card may be missing", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  world(relay);
  await install(page, relay, ME_KEY);
  await page.goto("/work");
  await expect(page.getByTestId("work-lane-doing")).toContainText(
    "Write the readme.",
    { timeout: 30_000 },
  );
  await expect(page.getByTestId("work-open-partial")).toHaveCount(0);
  await page.getByTestId("work-scope-projects").click();
  await expect(page.getByTestId("work-open-partial")).toHaveCount(0);
});

test("a person with more projects than are read is told a card may be missing, in both scopes", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  world(relay);
  for (const id of ["a1", "a2", "a3"])
    relay.seed(projectRecord(ME, id, `Extra ${id}`, now() - 20 * DAY));
  await install(page, relay, ME_KEY);
  await page.goto("/work");
  await expect(page.getByTestId("work-lane-doing")).toContainText(
    "Write the readme.",
    {
      timeout: 30_000,
    },
  );
  // The Needs you strip reads only the first few projects, so even in Mine a quiet strip may hide a need.
  await expect(page.getByTestId("work-open-partial")).toContainText("Partial");
  await page.getByRole("button", { name: "Why partial?" }).click();
  await expect(
    page.getByText(
      "Some projects could not be read in full, so a card may be missing.",
    ),
  ).toBeVisible();
  await page.getByTestId("work-scope-projects").click();
  await expect(page.getByTestId("work-open-partial")).toContainText("Partial");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the lanes are tabs: one at a time, the person lands on what is theirs, arrows Home and End move between them", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const relay = createMockRelay({ applyDeletions: true });
    world(relay);
    await install(page, relay, ME_KEY);
    await page.goto("/work");
    const tabs = page.getByRole("tablist", { name: "Work status" });
    const tab = (name: RegExp) => tabs.getByRole("tab", { name });
    // Waiting for a yes lands first: the first of To accept, In progress and In review that has a card.
    await expect(tab(/^To accept 1$/)).toHaveAttribute(
      "aria-selected",
      "true",
      {
        timeout: 30_000,
      },
    );
    await expect(page.getByRole("tabpanel")).toHaveCount(1);
    await expect(page.getByRole("tabpanel")).toContainText("Draw the logo.");
    // Only the chosen lane is in the page, so nothing is read twice.
    await expect(page.getByTestId("work-lane-doing")).toHaveCount(0);
    await expect(page.getByTestId("work-board")).toHaveCount(0);

    await tab(/^To accept/).focus();
    await page.keyboard.press("ArrowRight");
    await expect(tab(/^In progress/)).toHaveAttribute("aria-selected", "true");
    await expect(tab(/^In progress/)).toBeFocused();
    await expect(page.getByRole("tabpanel")).toContainText("Write the readme.");
    await expect(page.getByRole("tabpanel")).toHaveAccessibleName(
      /In progress/,
    );
    await page.keyboard.press("End");
    await expect(tab(/^Done/)).toBeFocused();
    // An empty lane says nothing: its tab keeps the count.
    await expect(tab(/^Done/)).toHaveText(/Done\s*0/);
    await expect(page.getByRole("tabpanel")).not.toContainText("Nothing yet");
    await page.keyboard.press("ArrowRight");
    await expect(tab(/^Open/)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(tab(/^Done/)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Home");
    await expect(tab(/^Open/)).toBeFocused();
    await expect(page.getByTestId("work-open-item").first()).toBeVisible();
    // One tab stop for the whole row (roving), and Tab goes on into the panel.
    await expect(tab(/^To accept/)).toHaveAttribute("tabindex", "-1");
    await expect(tab(/^Open/)).toHaveAttribute("tabindex", "0");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expectAccessible(page, "the Work page on a phone");
  });

  test("a filter keeps the lane the person is on, and the strip lists every row its count names", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const relay = createMockRelay({ applyDeletions: true });
    world(relay);
    await install(page, relay, ME_KEY);
    await page.goto("/work");
    const waiting = page.getByTestId("work-waiting");
    await expect(waiting.getByTestId("work-waiting-count")).toHaveText("6", {
      timeout: 30_000,
    });
    await expect(waiting.getByTestId("work-waiting-item")).toHaveCount(6);
    await page.getByRole("tab", { name: /^In progress/ }).click();
    await page.getByTestId("work-size-large").click();
    await expect(
      page.getByRole("tab", { name: /^In progress/ }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("work-lane-doing")).toContainText(
      "Nothing matches",
    );
    await page.getByTestId("work-lane-clear").click();
    await expect(page.getByTestId("work-lane-doing")).toContainText(
      "Write the readme.",
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });

  test("at 390px every filter is on the screen with no sideways scroll, and the chosen lane tab is kept in view", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const relay = createMockRelay({ applyDeletions: true });
    world(relay);
    await install(page, relay, ME_KEY);
    await page.goto("/work");
    const tabs = page.getByRole("tablist", { name: "Work status" });
    const tab = (name: RegExp) => tabs.getByRole("tab", { name });
    await expect(tab(/^To accept 1$/)).toHaveAttribute(
      "aria-selected",
      "true",
      { timeout: 30_000 },
    );
    // The filters wrap onto as many rows as they need: none is cut off at the edge or scrolled out of reach.
    const inView = (testId: string) =>
      page.getByTestId(testId).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.right <= window.innerWidth;
      });
    for (const id of [
      "work-scope-mine",
      "work-scope-projects",
      "work-size-all",
      "work-size-small",
      "work-size-medium",
      "work-size-large",
      "work-project-filter",
      "work-agents-only",
    ])
      expect(await inView(id), id).toBe(true);
    // The row of lanes scrolls inside itself; picking the last lane brings its tab into view.
    await tab(/^Done/).click();
    expect(await inView("work-tab-done")).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
});
