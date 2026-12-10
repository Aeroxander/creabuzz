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
 * sale" (and its `?start=sale` address), an idea's "Prepare the sale", and the Projects board's ways to the contributor
 * page (a board project's card leads to Start instead, with its name, sentence and id). A build that names no pot
 * network keeps them all.
 *
 * It runs in both builds of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1` and `0`); the steps that differ say so.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER_KEY = "f1".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);

/** A Projects-board project, "Nebula", posted by the founder under the id "stargazers". */
function seedBoardProject(relay: ReturnType<typeof createMockRelay>) {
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
        ["d", "stargazers"],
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
        ["d", "stargazers"],
        ["name", "Nebula"],
        ["role", "founder", "The founder", "40"],
        ["role", "writer", "The writer", "12"],
      ],
      now() - 2_900,
    ),
  );
}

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
    seedBoardProject(relay);
    await install(page, relay, FOUNDER_KEY);
    await page.goto(`/projects/stargazers?author=${FOUNDER}`);
    await expect(page.getByTestId("team-map")).toBeVisible({ timeout: 20_000 });
    if (POT_BUILD) {
      // No contributor start: its founder starts it from Start instead, which keeps its name, sentence and id.
      await expect(page.getByTestId("dao-bridge")).toHaveCount(0);
      await expect(page.getByTestId("start-contributor-project")).toHaveCount(
        0,
      );
      const bridge = page.getByTestId("pot-bridge");
      await expect(bridge).toContainText("Start it as a project");
      const go = bridge.getByRole("link", { name: "Start it" });
      await go.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/start\?/);
      const form = page.getByTestId("quick-start");
      await form
        .getByRole("radio", { name: /I'm building it/ })
        .check({ timeout: 20_000 });
      await expect(form.getByLabel("Project name")).toHaveValue("Nebula", {
        timeout: 20_000,
      });
      await expect(form.getByLabel(/What is it\?/)).toHaveValue(
        "A social app for stargazers.",
      );
      await form.getByTestId("quick-start-go").click();
      // Made under the board project's id (not the one its name would give), so the board finds it; then opened to
      // backers from its own page.
      await expect(page).toHaveURL(/\/launchpad\/stargazers\?.*started=1/, {
        timeout: 30_000,
      });
      await expect(
        page.getByRole("button", { name: "Let people back this" }),
      ).toBeVisible({ timeout: 20_000 });
      await page.goto(`/projects/stargazers?author=${FOUNDER}`);
      await expect(page.getByTestId("pot-bridge-link")).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByTestId("start-pot-project")).toHaveCount(0);
    } else {
      await expect(page.getByTestId("dao-bridge")).toContainText(
        "Start it as a contributor project",
      );
      await expect(page.getByTestId("start-contributor-project")).toBeVisible();
      await expect(page.getByTestId("pot-bridge")).toHaveCount(0);
    }
  });

  test("Start from a board project whose read fails: it says so, makes nothing, and Try again fills it in", async ({
    page,
  }) => {
    test.skip(
      !POT_BUILD,
      "the board leads to Start only where a pot can be opened",
    );
    const relay = createMockRelay();
    seedBoardProject(relay);
    relay.refuseReads((filter) =>
      filter.kinds?.includes(37015) ? "error: try again later" : null,
    );
    await install(page, relay, FOUNDER_KEY);
    await page.goto(`/start?project=stargazers&author=${FOUNDER}`);
    const form = page.getByTestId("quick-start");
    await expect(form.getByTestId("quick-board-problem")).toHaveText(
      "The Projects board could not be read just now, so this project was not filled in. Nothing changed. Try again.",
      { timeout: 30_000 },
    );
    // Never "not on the board any more", and no project can be made beside the board's while it is unread.
    await expect(form).not.toContainText("any more");
    await form.getByRole("radio", { name: /I'm building it/ }).check();
    await form.getByLabel("Project name").fill("Nebula");
    await form.getByLabel(/What is it\?/).fill("A social app for stargazers.");
    await expect(form.getByTestId("quick-start-go")).toBeDisabled();
    // The board answers now: Try again, by keyboard, fills nothing over what was typed and keeps the board's id.
    relay.refuseReads(null);
    const again = form.getByRole("button", { name: "Try again" });
    await again.focus();
    await page.keyboard.press("Enter");
    await expect(form.getByTestId("quick-board-problem")).toHaveCount(0, {
      timeout: 30_000,
    });
    await expect(form.getByLabel("Project name")).toBeFocused();
    await form.getByTestId("quick-start-go").click();
    await expect(page).toHaveURL(/\/launchpad\/stargazers\?.*started=1/, {
      timeout: 30_000,
    });
  });
});
