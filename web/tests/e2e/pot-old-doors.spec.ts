import { expect, test } from "@playwright/test";

import {
  event,
  install,
  now,
  projectPath,
  projectRecord,
  pubkeyOf,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * The old kit's ways in, outside Start, step aside on a build that opens projects with a pot: the launchpad's "Set up a
 * sale" (and its `?start=sale` address), an idea's "Prepare the sale", and a board project's card that leads to the
 * contributor page. A build that names no pot network keeps them all.
 *
 * It runs in both builds of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1` and `0`); the steps that differ say so.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER_KEY = "f1".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);

test.describe("the old kit's ways in", () => {
  test.setTimeout(60_000);

  test("the launchpad sets up a sale only where no pot can be opened", async ({
    page,
  }) => {
    const relay = createMockRelay();
    await install(page, relay, FOUNDER_KEY);
    await page.goto("/launchpad?start=sale");
    await expect(page.getByTestId("start-idea")).toBeVisible({
      timeout: 20_000,
    });
    const setUp = page.getByRole("button", { name: "Set up a sale" });
    if (POT_BUILD) {
      // An old link opens nothing, and nothing on the page offers it.
      await expect(page.getByTestId("launch-advanced")).toHaveCount(0);
      await expect(setUp).toHaveCount(0);
    } else {
      await expect(page.getByTestId("launch-advanced")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(setUp.first()).toBeVisible();
    }
  });

  test("an idea is not walked to a sale where a pot can be opened", async ({
    page,
  }) => {
    const relay = createMockRelay();
    relay.seed(
      projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
        content: { phase: "building" },
      }),
    );
    await install(page, relay, FOUNDER_KEY);
    await page.goto(projectPath(FOUNDER, "harbor"));
    // The idea's next steps are put away under "More to set up" for a founder who is a person.
    await page.getByTestId("more-to-set-up-toggle").click({ timeout: 20_000 });
    const steps = page.getByTestId("idea-progress");
    await expect(steps).toBeVisible({ timeout: 20_000 });
    if (POT_BUILD) {
      await expect(page.getByTestId("idea-prepare-sale")).toHaveCount(0);
      await expect(page.getByTestId("idea-supporters")).toHaveCount(0);
    } else {
      await expect(page.getByTestId("idea-supporters")).toBeVisible();
    }
  });

  test("a board project's founder is led to the contributor page only where no pot can be opened", async ({
    page,
  }) => {
    const relay = createMockRelay();
    relay.seed(
      event(
        37010,
        FOUNDER,
        {
          v: 1,
          name: "Nebula",
          kind: "team",
          holders: [FOUNDER],
          agent_seats: [],
        },
        [
          ["d", "nebula"],
          ["name", "Nebula"],
          ["seat", FOUNDER],
        ],
        now() - 3_000,
      ),
    );
    relay.seed(
      event(
        37015,
        FOUNDER,
        {
          v: 1,
          summary: "A social app for stargazers.",
          description: "Telescopes, meet timelines.",
          founderRole: "founder",
        },
        [
          ["d", "nebula"],
          ["name", "Nebula"],
          ["role", "founder", "The founder", "40"],
          ["role", "writer", "The writer", "12"],
        ],
        now() - 2_900,
      ),
    );
    await install(page, relay, FOUNDER_KEY);
    await page.goto(`/projects/nebula?author=${FOUNDER}`);
    await expect(page.getByTestId("team-map")).toBeVisible({ timeout: 20_000 });
    if (POT_BUILD) {
      // The card would promise a contributor start this build does not make: it is not there.
      await expect(page.getByTestId("dao-bridge")).toHaveCount(0);
      await expect(page.getByTestId("start-contributor-project")).toHaveCount(
        0,
      );
    } else {
      await expect(page.getByTestId("dao-bridge")).toContainText(
        "Start it as a contributor project",
      );
      await expect(page.getByTestId("start-contributor-project")).toBeVisible();
    }
  });
});
