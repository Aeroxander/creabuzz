import { LIST_WORDS } from "../../src/features/pq/lib/pq-card-words";
import { grantIdOfName } from "../../src/features/pq/lib/grant-view";
import { expect, test } from "@playwright/test";

import {
  agentOf,
  card,
  createWallet,
  D,
  dayIn,
  expectAccessible,
  giveGrant,
  moveIn,
  NEEDS_PQ_BUILD,
  openFounder,
  PAYEE,
  PAYEE2,
  PQ_BUILD,
} from "./pq-page";

/**
 * What the founder sees of the agent's grants and payments: each grant's state in plain words and what is left of it, each
 * payment with its amount, address and time, a payment the contract refused never listed, and a list that could not be
 * read said so, never shown as "No payments yet." The agent's side is played by the stand-in: it signs as the agent's
 * program does and the stand-in checks the signature as the network does.
 *
 * It needs the pot build with an agent wallet network (`E2E_PQ_BUILD=1`); anywhere else it skips.
 */
test.describe("grants and payments", () => {
  test.skip(!PQ_BUILD, NEEDS_PQ_BUILD);
  test.setTimeout(150_000);

  const grantForm = (
    world: Parameters<typeof dayIn>[0],
    name: string,
    over: { days?: number; total?: string; agent?: number } = {},
  ) => ({
    agentKey: agentOf(over.agent ?? 1).line,
    recipients: [PAYEE, PAYEE2],
    perPayment: "5",
    total: over.total ?? "5",
    endDay: dayIn(world, over.days ?? 5),
    name,
  });

  test("each grant is shown with its state and what is left, and each payment with amount, address and time", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const { account } = await createWallet(page, world);
    const c = await card(page);
    await moveIn(page, c, "10");
    await giveGrant(page, c, grantForm(world, "short", { days: 1 }));
    await giveGrant(page, c, grantForm(world, "long", { total: "10" }));
    await giveGrant(page, c, grantForm(world, "spent"));

    // The agent pays the whole of "spent" and half of "long"; a stranger's signature is refused and never listed.
    const pay = (name: string, seed: Uint8Array, amount: bigint) =>
      world.pq.agentPays({
        account,
        grantId: grantIdOfName(name),
        seed,
        to: PAYEE,
        amount,
      });
    expect(pay("spent", agentOf(1).seed, 5n * D)).toBeNull();
    expect(pay("long", agentOf(1).seed, 5n * D)).toBeNull();
    expect(pay("long", agentOf(9).seed, 1n * D)).not.toBeNull();
    // Two days on, "short" has ended and the others have not.
    world.pq.advance(2 * 86_400);
    await page.reload();

    const list = (await card(page)).getByTestId("agent-list");
    const row = (name: string) =>
      list.getByTestId("agent-grant-row").filter({ hasText: name });
    await expect(row("short")).toContainText("Ended. $5 left of $5");
    await expect(row("long")).toContainText("Live. $5 left of $10");
    await expect(row("spent")).toContainText("All spent. $0 left of $5");
    await expect(row("long")).toContainText("at most $5 each time");
    // Only a grant that can still be used has a take-back press.
    await expect(row("long").getByTestId("agent-take-back-one")).toHaveCount(1);
    await expect(row("spent").getByTestId("agent-take-back-one")).toHaveCount(
      0,
    );
    await expect(row("short").getByTestId("agent-take-back-one")).toHaveCount(
      0,
    );

    const payments = list.getByTestId("agent-payment-row");
    await expect(payments).toHaveCount(2);
    // Newest first, each with its amount, its address, its time (the network's) and its grant's name.
    await expect(payments.nth(0)).toContainText(`$5 to ${PAYEE}`);
    await expect(payments.nth(0)).toContainText("(long)");
    await expect(payments.nth(0)).toContainText("UTC");
    await expect(payments.nth(1)).toContainText("(spent)");
    await expectAccessible(page, "Agent wallet, grants and payments");
  });

  test("a list that could not be read says so and offers Try again; it never says there are no payments", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const { account } = await createWallet(page, world);
    const c = await card(page);
    await moveIn(page, c, "10");
    await giveGrant(page, c, grantForm(world, "long", { total: "10" }));
    expect(
      world.pq.agentPays({
        account,
        grantId: grantIdOfName("long"),
        seed: agentOf(1).seed,
        to: PAYEE,
        amount: 5n * D,
      }),
    ).toBeNull();

    world.pot.logsDown = true;
    await page.reload();
    const list = (await card(page)).getByTestId("agent-list");
    const failed = list.getByTestId("agent-list-failed");
    await expect(failed).toBeVisible();
    await expect(failed).toContainText(LIST_WORDS.failed);
    await expect(list.getByTestId("agent-list-no-payments")).toHaveCount(0);
    await expect(list.getByTestId("agent-list-no-grants")).toHaveCount(0);
    await expect(list.getByText(LIST_WORDS.noPayments)).toHaveCount(0);
    await expectAccessible(page, "Agent wallet, list could not be read");

    // The node answers again: Try again finds the grants and the payment.
    world.pot.logsDown = false;
    await failed.getByRole("button", { name: "Try again" }).click();
    await expect(list.getByTestId("agent-payment-row")).toHaveCount(1, {
      timeout: 20_000,
    });
    await expect(list.getByTestId("agent-list-failed")).toHaveCount(0);
  });

  test("a wallet with no grants and no payments says so in plain words", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await createWallet(page, world);
    const list = (await card(page)).getByTestId("agent-list");
    await expect(list.getByTestId("agent-list-no-grants")).toHaveText(
      LIST_WORDS.noGrants,
    );
    await expect(list.getByTestId("agent-list-no-payments")).toHaveText(
      LIST_WORDS.noPayments,
    );
  });

  test("a payment whose signature was made for other figures is refused by the network and never listed", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const { account } = await createWallet(page, world);
    const c = await card(page);
    await moveIn(page, c, "10");
    await giveGrant(page, c, grantForm(world, "long", { total: "10" }));
    const pay = (carry?: { to?: string; amount?: bigint }) =>
      world.pq.agentPays({
        account,
        grantId: grantIdOfName("long"),
        seed: agentOf(1).seed,
        to: PAYEE,
        amount: 1n * D,
        carry,
      });
    // Signed for $1 to the first address; carried as $5, or to the second address.
    expect(pay({ amount: 5n * D })).toBe("BadSignature");
    expect(pay({ to: PAYEE2 })).toBe("BadSignature");
    // The honest one lands.
    expect(pay()).toBeNull();
    await page.reload();
    const list = (await card(page)).getByTestId("agent-list");
    const payments = list.getByTestId("agent-payment-row");
    await expect(payments).toHaveCount(1);
    await expect(payments.first()).toContainText(`$1 to ${PAYEE}`);
    await expect(list.getByTestId("agent-grant-row")).toContainText(
      "$9 left of $10",
    );
  });
});
