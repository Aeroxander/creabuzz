import { expect, type Page, test } from "@playwright/test";

import { expectAccessible } from "../helpers/a11y";
import {
  coordOf,
  DAY,
  event,
  install,
  now,
  openAs,
  projectPath,
  projectRecord,
  pubkeyOf,
  type Relay,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * "Growing" on the scoreboard, and the people a reader knows.
 *
 * Live projects that shared a users number are listed fastest growing first, each with its number and its weekly
 * rate, under "Reported by the team". A project still being built is not in the list whatever it posted, and a
 * number signed by someone outside the team counts for nothing. A reader who follows someone sees that person's
 * name on the projects they follow, on the scoreboard and on the project's page; a reader who is signed out, or
 * follows nobody, sees no such line.
 */

const READER_KEY = "c1".repeat(32);
const FAST = pubkeyOf("c2".repeat(32));
const BIG = pubkeyOf("c3".repeat(32));
const BUILDING = pubkeyOf("c4".repeat(32));
const ROBIN = pubkeyOf("c5".repeat(32));
const OTHER_FAN = pubkeyOf("c6".repeat(32));
const STRANGER = pubkeyOf("c7".repeat(32));
const READER = pubkeyOf(READER_KEY);

const users = (by: string, coord: string, count: number, at: number) =>
  event(
    47003,
    by,
    { title: "Numbers", body: `Users: ${count}` },
    [
      ["a", coord],
      ["growth", "users", String(count)],
    ],
    at,
  );

function seed(relay: Relay) {
  const live = (pitch: string) => ({ content: { phase: "live", pitch } });
  relay.seed(
    projectRecord(FAST, "fern", "Fern", now() - 60 * DAY, live("Fern.")),
  );
  relay.seed(projectRecord(BIG, "oak", "Oak", now() - 90 * DAY, live("Oak.")));
  relay.seed(
    projectRecord(BUILDING, "seed", "Seedling", now() - 60 * DAY, {
      content: { phase: "building" },
    }),
  );
  // Fern: 100 users two weeks ago, 121 yesterday. Ten percent a week.
  relay.seed(users(FAST, coordOf(FAST, "fern"), 100, now() - 15 * DAY));
  relay.seed(users(FAST, coordOf(FAST, "fern"), 121, now() - DAY));
  // Oak: far more users, growing about one percent a week.
  relay.seed(users(BIG, coordOf(BIG, "oak"), 5000, now() - 29 * DAY));
  relay.seed(users(BIG, coordOf(BIG, "oak"), 5200, now() - DAY));
  // A stranger claims Oak exploded: not the team's, so it changes nothing.
  relay.seed(users(STRANGER, coordOf(BIG, "oak"), 900000, now() - 3600));
  // A project being built posts numbers all the same: it is not in the list.
  relay.seed(users(BUILDING, coordOf(BUILDING, "seed"), 10, now() - 15 * DAY));
  relay.seed(users(BUILDING, coordOf(BUILDING, "seed"), 9000, now() - DAY));

  // Robin and one more person follow Fern. The reader follows Robin.
  relay.seed(event(0, ROBIN, { name: "Robin Lee" }, [], now() - 30 * DAY));
  relay.seed(
    event(10003, ROBIN, "", [["a", coordOf(FAST, "fern")]], now() - DAY),
  );
  relay.seed(
    event(10003, OTHER_FAN, "", [["a", coordOf(FAST, "fern")]], now() - DAY),
  );
  relay.seed(event(3, READER, "", [["p", ROBIN]], now() - 2 * DAY));
}

const rows = (page: Page) =>
  page.getByTestId("project-board").getByTestId("project-board-row");
const names = (page: Page) =>
  rows(page).evaluateAll((list) =>
    list.map((row) => row.querySelector(".font-bold")?.textContent?.trim()),
  );

test("Growing lists live projects by weekly growth, and a reader sees who they know among the followers", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  seed(relay);
  await install(page, relay, READER_KEY);
  await page.goto("/discover");
  const board = page.getByTestId("project-board");
  await board.getByTestId("project-board-tab-growing").click();
  // Fern grows faster on fewer users, so it leads; the project being built is not here.
  await expect.poll(() => names(page)).toEqual(["Fern", "Oak"]);
  await expect(board.getByTestId("project-board-note")).toContainText(
    "Reported by the team",
  );
  const fern = rows(page).filter({ hasText: "Fern" });
  await expect(fern.getByTestId("project-board-facts")).toContainText(
    "121 users",
  );
  await expect(fern.getByTestId("project-board-facts")).toContainText(
    "Up 10% a week",
  );
  await expect(fern.getByTestId("project-board-facts")).toContainText(
    "2 followers",
  );
  await expect(fern.getByTestId("project-board-known")).toHaveText(
    "Followed by Robin Lee, who you follow",
  );
  const oak = rows(page).filter({ hasText: "Oak" });
  // The stranger's number is nowhere.
  await expect(oak.getByTestId("project-board-facts")).toContainText(
    "5,200 users",
  );
  await expect(oak.getByTestId("project-board-facts")).toContainText(
    "Up 1% a week",
  );
  await expect(oak.getByTestId("project-board-known")).toHaveCount(0);
  await expectAccessible(page);

  // The same on the project's page, with the rate on the users number.
  await fern.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Fern");
  await expect(page.getByTestId("launch-known-followers")).toHaveText(
    "Followed by Robin Lee, who you follow",
  );
  await expect(page.getByTestId("growth-users-rate")).toHaveText(
    "Up 10% a week",
  );

  // Signed out, nobody is known: the count stays and the line is gone.
  await openAs(page, null, "/discover");
  await page.getByTestId("project-board-tab-growing").click();
  await expect.poll(() => names(page)).toEqual(["Fern", "Oak"]);
  await expect(
    rows(page).filter({ hasText: "Fern" }).getByTestId("project-board-facts"),
  ).toContainText("2 followers");
  await expect(page.getByTestId("project-board-known")).toHaveCount(0);
  await openAs(page, null, projectPath(FAST, "fern"));
  await expect(page.getByTestId("launch-supporters")).toHaveText("2 followers");
  await expect(page.getByTestId("launch-known-followers")).toHaveCount(0);
});

test("with no live project sharing numbers, Growing says so; at 390px it fits", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const relay = createMockRelay({ applyDeletions: true });
  relay.seed(
    projectRecord(BUILDING, "seed", "Seedling", now() - 60 * DAY, {
      content: { phase: "building" },
    }),
  );
  relay.seed(users(BUILDING, coordOf(BUILDING, "seed"), 9000, now() - DAY));
  await install(page, relay, null);
  await page.goto("/discover");
  await page.getByTestId("project-board-tab-growing").click();
  await expect(page.getByTestId("project-board-empty")).toHaveText(
    "No live project has shared its numbers yet.",
  );
  seed(relay);
  await page.reload();
  await page.getByTestId("project-board-tab-growing").click();
  await expect(rows(page)).toHaveCount(2);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
