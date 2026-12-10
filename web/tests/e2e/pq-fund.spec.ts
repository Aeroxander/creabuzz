import { FUNDING_RULE } from "@creaton/core/pq/funding.ts";
import { expect, test } from "@playwright/test";

import {
  card,
  createWallet,
  D,
  expectAccessible,
  moveIn,
  NEEDS_PQ_BUILD,
  openFounder,
  PQ_BUILD,
  RUNNER,
} from "./pq-page";

/**
 * Moving money into the agent wallet: it is the pot's own draw of the allowance with the wallet as the place the money goes.
 * One draw, from the runner, for exactly the dollars typed; never more than the box holds; the box is read again right before
 * the press (a box that moved stops the press and sends nothing); a paused project offers nothing; the rule is said on the page.
 *
 * It needs the pot build with an agent wallet network (`E2E_PQ_BUILD=1`); anywhere else it skips.
 */
test.describe("moving money into the agent wallet", () => {
  test.skip(!PQ_BUILD, NEEDS_PQ_BUILD);
  test.setTimeout(120_000);

  test("one draw to the wallet, for the dollars typed, and the rule is said in one sentence", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const { account } = await createWallet(page, world);
    const c = await card(page);
    await expect(c.getByTestId("agent-held")).toHaveText(
      "The wallet holds $0.",
    );
    await expect(c.getByTestId("agent-free")).toHaveText(
      "Still free in today's allowance: about $40.",
    );
    await expect(c.getByText(FUNDING_RULE)).toBeVisible();
    await expectAccessible(page, "Agent wallet, ready to fund");

    const before = world.pot.sent.length;
    await moveIn(page, c, "10");
    const draws = world.pot.sent.slice(before);
    expect(draws).toHaveLength(1);
    expect(world.pq.names().slice(-1)).toEqual(["draw"]);
    expect(draws[0]?.from.toLowerCase()).toBe(RUNNER);
    // The wallet holds what was drawn, and the box holds that much less.
    expect(world.pq.table.balance(account)).toBe(10n * D);
    expect(world.clock.box).toBe(30n * D);
    await page.reload();
    const again = await card(page);
    await expect(again.getByTestId("agent-held")).toHaveText(
      "The wallet holds $10.",
    );
  });

  test("keyboard alone: Enter opens the sheet, Escape closes it and gives focus back, Enter on its press sends the one draw", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await createWallet(page, world);
    const c = await card(page);
    await c.getByTestId("agent-fund-amount").fill("5");
    const press = c.getByTestId("agent-fund-press");
    await press.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("agent-fund-dialog");
    await expect(dialog).toBeVisible();
    await expectAccessible(page, "Move money in dialog");
    await expect(dialog.getByTestId("agent-fund-terms")).toContainText("$5");
    const before = world.pot.sent.length;
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(press).toBeFocused();
    expect(world.pot.sent).toHaveLength(before);

    await page.keyboard.press("Space");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("pot-dialog-confirm").focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    // The press is off again (the amount was cleared), so focus goes to the amount, not lost on the page.
    await expect(c.getByTestId("agent-fund-amount")).toBeFocused();
    expect(world.pot.sent).toHaveLength(before + 1);
  });

  test("more than the box holds is refused on the page and nothing is sent", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await createWallet(page, world);
    const c = await card(page);
    const before = world.pot.sent.length;
    await c.getByTestId("agent-fund-amount").fill("41");
    await expect(c.getByTestId("agent-fund-problem")).toBeVisible();
    await expect(c.getByTestId("agent-fund-press")).toBeDisabled();
    await c.getByTestId("agent-fund-press").click({ force: true });
    await expect(page.getByTestId("agent-fund-dialog")).toHaveCount(0);
    expect(world.pot.sent).toHaveLength(before);
  });

  test("a box that moved between opening the sheet and pressing it stops the press, and nothing is sent", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await createWallet(page, world);
    const c = await card(page);
    await c.getByTestId("agent-fund-amount").fill("30");
    await c.getByTestId("agent-fund-press").click();
    const dialog = page.getByTestId("agent-fund-dialog");
    await expect(dialog).toBeVisible();
    // Money set aside for a task lowered what the box may hold since the sheet opened.
    world.clock.cap = 10n * D;
    const before = world.pot.sent.length;
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      "The box holds about 10 dollars now, less than this draw. Nothing was sent. Draw that or less.",
    );
    expect(world.pot.sent).toHaveLength(before);
    await expect(dialog).toBeVisible();
  });

  test("a paused project offers no draw", async ({ page }) => {
    const world = await openFounder(page, { paused: true });
    // The wallet is made while the page is paused too: making it needs no draw.
    await createWallet(page, world);
    const c = await card(page);
    await expect(c.getByTestId("agent-fund-not-offered")).toContainText(
      "paused draws",
    );
    await expect(c.getByTestId("agent-fund-amount")).toHaveCount(0);
    await expectAccessible(page, "Agent wallet, paused");
    expect(world.pq.names()).not.toContain("draw");
  });
});
