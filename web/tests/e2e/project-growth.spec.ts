import { expect, test, type Page } from "@playwright/test";

import { expectAccessible } from "../helpers/a11y";
import { createMockRelay } from "./mock-relay";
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

/**
 * A project says where it is, and a live one shows its numbers with where they came from.
 *
 * A founder starts a live project from Start with a one-line description, a longer one and its users and revenue
 * today; a visitor sees the description and both numbers, labelled "Reported by the team". A founder whose project is
 * being built presses "We're live", posts a weekly update with a number, and a visitor sees it. Numbers signed by
 * someone outside the team are never shown, and a project being built shows a visitor no numbers at all.
 */

const FOUNDER_KEY = "e1".repeat(32);
const VISITOR_KEY = "e2".repeat(32);
const STRANGER_KEY = "e3".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);
const STRANGER = pubkeyOf(STRANGER_KEY);

async function quietChain(page: Page) {
  await page.route("http://127.0.0.1:8545/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }),
    }),
  );
}

const growthRecords = (relay: Relay) =>
  relay.events.filter(
    (e) => e.kind === 47003 && e.tags.some((t) => t[0] === "growth"),
  );

test("a founder starts a live project with its numbers, and a visitor sees them with their source", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay();
  relay.seed(event(0, FOUNDER, { name: "Sam Rivera" }, [], now() - DAY));
  await quietChain(page);
  await install(page, relay, FOUNDER_KEY);
  await page.goto("/start");

  const form = page.getByTestId("quick-start");
  // Nothing else is asked until the founder says where the project is.
  await expect(form.getByLabel("Project name")).toHaveCount(0);
  await form.getByRole("radio", { name: /It's live/ }).click();
  await form.getByLabel("Project name").fill("Lumen Notes");
  await form
    .getByLabel(/What is it\?/)
    .fill("Notes that sync between your devices without an account.");
  await form
    .getByLabel(/More about it/)
    .fill("Your notes live on your devices and sync directly between them.");
  // A milestone is for a project being built: a live one is asked for its numbers instead.
  await expect(form.getByTestId("quick-milestone")).toHaveCount(0);
  await form.getByLabel("Users").fill("1,250");
  await form.getByLabel("Revenue last month").fill("420");
  await form.getByLabel("Currency").selectOption("EUR");
  await form.getByTestId("quick-start-go").click();

  await expect(page).toHaveURL(/\/launchpad\/lumen-notes\?/, {
    timeout: 30_000,
  });
  const [project] = relay.events.filter((e) => e.kind === 37001);
  const body = JSON.parse(project.content);
  expect(body.phase).toBe("live");
  expect(body.pitch).toBe(
    "Notes that sync between your devices without an account.",
  );
  expect(body.longPitch).toBe(
    "Your notes live on your devices and sync directly between them.",
  );
  expect(growthRecords(relay)).toHaveLength(1);
  expect(growthRecords(relay)[0].tags).toEqual(
    expect.arrayContaining([
      ["growth", "users", "1250"],
      ["growth", "revenue", "420", "EUR"],
    ]),
  );

  // A visitor reads the description and the numbers, each said to come from the team.
  await openAs(page, VISITOR_KEY, projectPath(FOUNDER, "lumen-notes"));
  await expect(
    page.getByText("Notes that sync between your devices without an account."),
  ).toBeVisible({ timeout: 20_000 });
  const growth = page.getByTestId("growth");
  await expect(growth.getByTestId("growth-source")).toHaveText(
    "Reported by the team",
  );
  await expect(growth.getByTestId("growth-users-value")).toHaveText("1,250");
  await expect(growth.getByTestId("growth-revenue-value")).toHaveText("€420");
  await expect(page.getByTestId("go-live")).toHaveCount(0);
  await expectAccessible(page, '[data-testid="growth"]');
});

test("a project being built goes live, and a number from the weekly update reaches a visitor", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay();
  relay.seed(event(0, FOUNDER, { name: "Sam Rivera" }, [], now() - 30 * DAY));
  relay.seed(
    projectRecord(FOUNDER, "beacon", "Beacon", now() - 20 * DAY, {
      content: {
        phase: "building",
        pitch: "A lamp that tells you the bus is near.",
      },
      tags: [["team", FOUNDER, "Founder"]],
    }),
  );
  // Someone outside the team claims a number on the project: it is never shown, whatever it says.
  relay.seed(
    event(
      47003,
      STRANGER,
      { title: "Numbers", body: "Users: 99,999" },
      [
        ["a", coordOf(FOUNDER, "beacon")],
        ["growth", "users", "99999"],
      ],
      now() - 2 * DAY,
    ),
  );
  await quietChain(page);
  await install(page, relay, VISITOR_KEY);
  await page.goto(projectPath(FOUNDER, "beacon"));
  await expect(
    page.getByText("A lamp that tells you the bus is near."),
  ).toBeVisible({
    timeout: 20_000,
  });
  // Being built: a visitor sees no numbers and no switch.
  await expect(page.getByTestId("growth")).toHaveCount(0);
  await expect(page.getByTestId("go-live")).toHaveCount(0);

  await openAs(page, FOUNDER_KEY, projectPath(FOUNDER, "beacon"));
  await page.getByTestId("go-live-button").click();
  await expect(page.getByTestId("growth")).toBeVisible({ timeout: 20_000 });
  const records = relay.events.filter((e) => e.kind === 37001);
  expect(JSON.parse(records[records.length - 1].content).phase).toBe("live");
  // Only the stranger's number exists, so the founder is told there are none yet and where to add them.
  await expect(page.getByTestId("growth-empty")).toContainText(
    "No numbers yet",
  );
  await page.getByTestId("growth-add").click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("What happened this week")
    .fill("Fifty people signed up.");
  await dialog.getByLabel("Users").fill("50");
  await dialog.getByRole("button", { name: "Publish update" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  expect(growthRecords(relay).filter((e) => e.pubkey === FOUNDER)).toHaveLength(
    1,
  );

  await openAs(page, VISITOR_KEY, projectPath(FOUNDER, "beacon"));
  const growth = page.getByTestId("growth");
  await expect(growth.getByTestId("growth-users-value")).toHaveText("50", {
    timeout: 20_000,
  });
  await expect(growth.getByTestId("growth-source")).toHaveText(
    "Reported by the team",
  );
  await expect(growth).not.toContainText("99,999");
});
