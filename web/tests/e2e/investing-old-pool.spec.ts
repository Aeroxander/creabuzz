import { expect, type Page, test } from "@playwright/test";

import { FIXTURE, installBackingChain } from "../helpers/fake-backing-chain";
import { createMockRelay } from "./mock-relay";
import {
  DAY,
  install,
  now,
  projectRecord,
  pubkeyOf,
} from "./helpers/project-world";

/**
 * The old kit's pools step aside for pot projects: on a build that offers investing, "Projects you back" on the portfolio
 * and the Backing cards on Home show only when a project in view has an old pool. A person whose projects are all pot
 * projects is not asked to sign in for an old pool, and the chain is asked nothing about one.
 *
 * It needs the switch-on build of `scripts/web-investing-mock-e2e.sh` (run it with SPEC=tests/e2e/investing-old-pool.spec.ts);
 * anywhere else it skips itself.
 */

const BUILD = process.env.E2E_INVESTING_BUILD;
const ME_KEY = "c3".repeat(32);
const ME = pubkeyOf(ME_KEY);
const CHAIN_KEY = `0x${"c4".repeat(32)}`;

/** A project the visitor started: a pot project, or one run by its own DAO (the old kit's pool). */
function started(old: boolean) {
  return old
    ? projectRecord(ME, "docs-commons", "Docs Commons", now() - 30 * DAY, {
        content: {
          tokenPlan: {
            mode: "dao",
            name: "Docs Commons",
            symbol: "DOCS",
            supply: "100000",
          },
        },
        tags: [
          ["chain", String(FIXTURE.chainId)],
          ["treasury", FIXTURE.dao],
        ],
      })
    : projectRecord(ME, "harbor", "Harbor", now() - 30 * DAY, {
        tags: [
          ["chain", String(FIXTURE.chainId)],
          ["chain-key", CHAIN_KEY],
        ],
      });
}

/** Signed in, with no wallet in the browser, as the founder of one project. */
async function open(page: Page, old: boolean, path: string) {
  const relay = createMockRelay();
  relay.seed(started(old));
  await install(page, relay, ME_KEY);
  const chain = await installBackingChain(page, { pool: null, wallet: null });
  await page.goto(path);
  return chain;
}

test.describe("the old pool steps aside", () => {
  test.skip(
    BUILD !== "on",
    "needs the investing build: run scripts/web-investing-mock-e2e.sh",
  );

  test("with only a pot project in view there is no 'Projects you back' and no Backing on Home, and no pool is asked about", async ({
    page,
  }) => {
    const chain = await open(page, false, "/portfolio");
    // The page has read the visitor's projects: their pot project is listed.
    await expect(page.getByTestId("your-project-name")).toContainText(
      "Harbor",
      { timeout: 30_000 },
    );
    await expect(page.getByTestId("projects-you-back")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Projects you back" }),
    ).toHaveCount(0);

    await page.goto("/?tab=updates");
    await expect(page.getByTestId("home-top")).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId("backing-feed")).toHaveCount(0);
    expect(chain.asked, "no old pool was asked about").toEqual([]);
  });

  test("with an old project in view the group is there, and asks for an account to read what is held", async ({
    page,
  }) => {
    await open(page, true, "/portfolio");
    const section = page.getByTestId("projects-you-back");
    await expect(section).toBeVisible({ timeout: 30_000 });
    await expect(
      section.getByTestId("projects-you-back-no-account"),
    ).toBeVisible();
  });
});
