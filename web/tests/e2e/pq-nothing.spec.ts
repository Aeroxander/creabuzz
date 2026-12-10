import { expect, test } from "@playwright/test";

import { PAIR_WORDS } from "../../src/features/pq/lib/pq-card-words";
import {
  expectAccessible,
  NEEDS_PQ_BUILD,
  openFounder,
  OTHER,
  PAIR,
  PQ_BUILD,
  RUNNER,
  withBox,
  D,
} from "./pq-page";

/**
 * Who is shown the agent wallet, and who is shown nothing.
 *
 * - A build that names no agent wallet network (the plain build, and the pot build without one): no "Agent wallet" text
 *   anywhere on the project's page, and the card's chunk is never asked for.
 * - A build that names one: the account that runs the project alone gets the card (and its chunk is asked for); a signer of
 *   a project run by two signers gets the one sentence that says the wallet is not offered for two signers yet, and no chunk; anyone else, and a
 *   founder whose wallet shows another account, get nothing, and no chunk.
 *
 * The first part runs in every build; the second only where the card exists.
 */

const CHUNK = /AgentWalletCard/;
const SETTLE_MS = 2_500;

test.describe("where the agent wallet is not shown", () => {
  test("a build with no agent wallet network shows no card and never asks for its code", async ({
    page,
  }) => {
    test.skip(PQ_BUILD, "this build names an agent wallet network");
    const world = await openFounder(page);
    // The page has settled: the Money card (where there is one) has had time to ask for what it needs.
    await page.waitForTimeout(SETTLE_MS);
    await expect(page.getByText("Agent wallet")).toHaveCount(0);
    await expect(page.getByTestId("agent-wallet")).toHaveCount(0);
    await expect(page.getByTestId("agent-wallet-pair")).toHaveCount(0);
    expect(world.log.files.filter((url) => CHUNK.test(url))).toEqual([]);
    expect(world.pot.sent).toEqual([]);
  });
});

test.describe("who is shown the agent wallet", () => {
  test.skip(!PQ_BUILD, NEEDS_PQ_BUILD);
  test.setTimeout(90_000);

  test("the account that runs the project alone gets the card, and its code is asked for", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await expect(page.getByTestId("agent-wallet")).toBeVisible({
      timeout: 20_000,
    });
    expect(
      world.log.files.filter((url) => CHUNK.test(url)).length,
    ).toBeGreaterThan(0);
    await expectAccessible(page, "Project page with the agent wallet");
  });

  test("another account gets nothing and its code is never asked for", async ({
    page,
  }) => {
    const world = await openFounder(page, {
      account: OTHER,
      key: "e7".repeat(32),
    });
    await page.waitForTimeout(SETTLE_MS);
    await expect(page.getByTestId("your-shares")).toBeVisible();
    await expect(page.getByText("Agent wallet")).toHaveCount(0);
    expect(world.log.files.filter((url) => CHUNK.test(url))).toEqual([]);
  });

  test("the founder whose wallet shows another account gets nothing and its code is never asked for", async ({
    page,
  }) => {
    const world = await openFounder(page, { account: OTHER });
    await page.waitForTimeout(SETTLE_MS);
    await expect(page.getByTestId("your-shares")).toBeVisible();
    await expect(page.getByText("Agent wallet")).toHaveCount(0);
    expect(world.log.files.filter((url) => CHUNK.test(url))).toEqual([]);
  });

  test("a signer of a project run by two signers is told the wallet is not offered for two signers yet, and its code is never asked for", async ({
    page,
  }) => {
    const world = await openFounder(page, {
      patch: withBox(40n * D, (c) => {
        c.runner = { address: PAIR, isPair: true, signers: [RUNNER, OTHER] };
        (c.contracts as Record<string, unknown>).pair = PAIR;
      }),
    });
    const pair = page.getByTestId("agent-wallet-pair");
    await expect(pair).toBeVisible({ timeout: 20_000 });
    await expect(pair).toContainText(PAIR_WORDS);
    await expect(page.getByTestId("agent-wallet")).toHaveCount(0);
    await expect(pair.getByRole("button")).toHaveCount(0);
    await page.waitForTimeout(SETTLE_MS);
    expect(world.log.files.filter((url) => CHUNK.test(url))).toEqual([]);
    expect(world.pot.sent).toEqual([]);
    await expectAccessible(page, "Project page, two signers");
  });
});
