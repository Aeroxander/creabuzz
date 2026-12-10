import { grantIdOfName } from "../../src/features/pq/lib/grant-view";
import { GRANT_WORDS, utcDayText } from "@creaton/core/pq/pq-words.ts";
import { expect, test } from "@playwright/test";

import {
  agentOf,
  card,
  createWallet,
  D,
  dayIn,
  expectAccessible,
  fillGrant,
  giveGrant,
  moveIn,
  NEEDS_PQ_BUILD,
  openFounder,
  PAYEE,
  PAYEE2,
  PQ_BUILD,
} from "./pq-page";

/**
 * Giving an agent a grant from the founder's page: what the form takes (plain dollars, a last day, addresses), the sentence
 * shown before signing, the ceiling (what the wallet holds plus what is free today, less what other grants may still
 * spend: nothing above it is signed or sent), the agent's key registered once, and every signed call checked by the
 * stand-in against the key it should be signed with.
 *
 * It needs the pot build with an agent wallet network (`E2E_PQ_BUILD=1`); anywhere else it skips.
 */
test.describe("giving an agent a grant", () => {
  test.skip(!PQ_BUILD, NEEDS_PQ_BUILD);
  test.setTimeout(120_000);

  const form = (world: Parameters<typeof dayIn>[0], name = "agent-1") => ({
    agentKey: agentOf(1).line,
    recipients: [PAYEE, PAYEE2],
    perPayment: "5",
    total: "20",
    endDay: dayIn(world, 3),
    name,
  });

  test("the ceiling is said in dollars, and the sentence before signing says what the grant allows", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await createWallet(page, world);
    const c = await card(page);
    await expect(c.getByTestId("agent-ceiling")).toHaveText(
      "Most you can give right now: $40",
    );
    await moveIn(page, c, "10");
    // The wallet holds 10, 30 are still free in today's allowance: 40 in all.
    await expect(c.getByTestId("agent-ceiling")).toHaveText(
      "Most you can give right now: $40",
    );

    await fillGrant(c, form(world));
    await expectAccessible(page, "Agent wallet, grant form filled");
    await c.getByTestId("agent-grant-review").click();
    const dialog = page.getByTestId("agent-grant-dialog");
    await expect(dialog).toBeVisible();
    const end = utcDayText(world.pq.now() + 3 * 86_400);
    await expect(dialog.getByTestId("agent-grant-summary")).toHaveText(
      `You are about to sign: Up to $20 in all, at most $5 each time, only to these 2 addresses, until the end of ${end}. It is called "agent-1".`,
    );
    await expectAccessible(page, "Give the agent a grant dialog");
    // Looking is not signing: nothing was signed or sent.
    expect(world.pq.table.verified).toEqual([]);
    expect(world.pq.names()).not.toContain("grant");
  });

  test("a grant above the ceiling is refused on the page: nothing is signed and nothing is sent", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await createWallet(page, world);
    const c = await card(page);
    const sent = world.pot.sent.length;
    await fillGrant(c, { ...form(world), total: "41" });
    await c.getByTestId("agent-grant-review").click();
    await expect(
      c.getByText(GRANT_WORDS.overCeiling(40n * D), { exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId("agent-grant-dialog")).toHaveCount(0);
    expect(world.pot.sent).toHaveLength(sent);
    expect(world.pq.table.verified).toEqual([]);
    // Right at the ceiling is fine.
    await c.getByTestId("agent-grant-total").fill("40");
    await c.getByTestId("agent-grant-review").click();
    await expect(page.getByTestId("agent-grant-dialog")).toBeVisible();
  });

  test("a key that is not the agent's, a repeated address and the wallet itself are each said, and nothing is sent", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const { account } = await createWallet(page, world);
    const c = await card(page);
    const sent = world.pot.sent.length;
    expect(account).toMatch(/^0x[0-9a-f]{40}$/);

    await fillGrant(c, { ...form(world), agentKey: "hello" });
    await c.getByTestId("agent-grant-review").click();
    await expect(c.getByTestId("agent-grant-key-problem")).toHaveText(
      GRANT_WORDS.agentKeyFormat,
    );

    await fillGrant(c, { ...form(world), recipients: [PAYEE, PAYEE] });
    await c.getByTestId("agent-grant-review").click();
    await expect(c.getByTestId("agent-grant-recipients-problem")).toHaveText(
      GRANT_WORDS.recipientRepeated,
    );

    await fillGrant(c, { ...form(world), recipients: [PAYEE, account] });
    await expect(c.getByTestId("agent-grant-recipients")).toHaveValue(
      `${PAYEE}\n${account}`,
    );
    await c.getByTestId("agent-grant-review").click();
    await expect(c.getByTestId("agent-grant-recipients-problem")).toHaveText(
      GRANT_WORDS.recipientIsWallet,
    );
    await expect(page.getByTestId("agent-grant-dialog")).toHaveCount(0);
    expect(world.pot.sent).toHaveLength(sent);
    expect(world.pq.table.verified).toEqual([]);
  });

  test("a grant registers the agent's key once, signs the grant, and the stand-in checked its signature", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const { account } = await createWallet(page, world);
    const c = await card(page);
    const first = world.pq.names().length;
    await giveGrant(page, c, form(world));
    expect(world.pq.names().slice(first)).toEqual(["register", "grant"]);
    expect(world.pq.table.verified).toContain("grant");
    const id = grantIdOfName("agent-1");
    const grant = world.pq.account(account)?.grants.get(id);
    expect(grant?.total).toBe(20n * D);
    expect(grant?.maxPerPayment).toBe(5n * D);
    expect(grant?.recipients).toEqual([PAYEE, PAYEE2]);
    await expect(c.getByTestId("agent-grant-given")).toHaveText(
      `Give the agent these two things: the grant's name, "agent-1", and the wallet's address, ${account}.`,
    );
    const row = c.getByTestId("agent-grant-row").first();
    await expect(row).toContainText("agent-1");
    await expect(row).toContainText("Live");
    await expect(row).toContainText("$20 left of $20");

    // A second grant for the same agent: its key is already registered, so only the grant is sent.
    const second = world.pq.names().length;
    await giveGrant(page, c, { ...form(world, "agent-2"), total: "10" });
    expect(world.pq.names().slice(second)).toEqual(["grant"]);
    await expect(c.getByTestId("agent-grant-row")).toHaveCount(2);
  });

  test("grants add up against the ceiling: what another grant may still spend is not offered again", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await createWallet(page, world);
    const c = await card(page);
    await giveGrant(page, c, { ...form(world), total: "30", perPayment: "5" });
    await expect(c.getByTestId("agent-ceiling")).toHaveText(
      "Most you can give right now: $10",
    );
    const sent = world.pot.sent.length;
    await fillGrant(c, { ...form(world, "agent-2"), total: "11" });
    await c.getByTestId("agent-grant-review").click();
    await expect(
      c.getByText(GRANT_WORDS.overCeiling(10n * D), { exact: true }),
    ).toBeVisible();
    expect(world.pot.sent).toHaveLength(sent);
  });

  test("keyboard alone: Enter on Review opens the sheet, Escape closes it and gives focus back, Enter signs", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await createWallet(page, world);
    const c = await card(page);
    await fillGrant(c, form(world));
    const review = c.getByTestId("agent-grant-review");
    await review.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("agent-grant-dialog");
    await expect(dialog).toBeVisible();
    const before = world.pq.names().length;
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(review).toBeFocused();
    expect(world.pq.names()).toHaveLength(before);

    await page.keyboard.press("Space");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("pot-dialog-confirm").focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    await expect(review).toBeFocused();
    expect(world.pq.names().slice(before)).toEqual(["register", "grant"]);
  });
});
