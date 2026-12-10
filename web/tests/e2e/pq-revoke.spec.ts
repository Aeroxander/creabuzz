import { WITHDRAW_WORDS } from "@creaton/core/pq/pq-words.ts";
import { expect, test } from "@playwright/test";

import { grantIdOfName } from "../../src/features/pq/lib/grant-view";
import { OWNER_KEY_WORDS } from "../../src/features/pq/lib/owner-key-store";
import { TAKE_WORDS } from "../../src/features/pq/lib/pq-card-words";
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
  PQ_BUILD,
  RUNNER,
} from "./pq-page";

/**
 * Taking back: one grant, every grant, and money out to the founder's own account. Each is a call signed with the owner's
 * key and checked by the stand-in as the network checks it; the agent can no longer pay once its grant is taken back; a
 * locked passkey or a key this browser cannot read stops the press with its sentence and sends nothing.
 *
 * It needs the pot build with an agent wallet network (`E2E_PQ_BUILD=1`); anywhere else it skips.
 */
test.describe("taking back", () => {
  test.skip(!PQ_BUILD, NEEDS_PQ_BUILD);
  test.setTimeout(150_000);

  const grantForm = (
    world: Parameters<typeof dayIn>[0],
    name: string,
    agent = 1,
  ) => ({
    agentKey: agentOf(agent).line,
    recipients: [PAYEE],
    perPayment: "5",
    total: "10",
    endDay: dayIn(world, 5),
    name,
  });

  /** A wallet holding $10 with two grants, "first" and "second". */
  async function twoGrants(page: Parameters<typeof openFounder>[0]) {
    const world = await openFounder(page);
    const { account } = await createWallet(page, world);
    const c = await card(page);
    await moveIn(page, c, "10");
    await giveGrant(page, c, grantForm(world, "first"));
    await giveGrant(page, c, grantForm(world, "second"));
    return { world, account, c };
  }
  const pays = (
    world: Awaited<ReturnType<typeof twoGrants>>["world"],
    account: string,
    name: string,
  ) =>
    world.pq.agentPays({
      account,
      grantId: grantIdOfName(name),
      seed: agentOf(1).seed,
      to: PAYEE,
      amount: 1n * D,
    });

  test("one grant is taken back with a signed call; the agent can no longer pay with it, and the other still can", async ({
    page,
  }) => {
    const { world, account, c } = await twoGrants(page);
    const row = c.getByTestId("agent-grant-row").filter({ hasText: "first" });
    await row.getByTestId("agent-take-back-one").click();
    const dialog = page.getByTestId("agent-take-back-dialog");
    await expect(dialog.getByTestId("agent-take-back-sentence")).toHaveText(
      TAKE_WORDS.oneSentence,
    );
    await expectAccessible(page, "Take this grant back dialog");
    const before = world.pq.names().length;
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    expect(world.pq.names().slice(before)).toEqual(["revoke"]);
    expect(world.pq.table.verified).toContain("revoke");
    await expect(row).toContainText("Taken back");
    await expect(row.getByTestId("agent-take-back-one")).toHaveCount(0);
    expect(pays(world, account, "first")).not.toBeNull();
    expect(pays(world, account, "second")).toBeNull();
  });

  test("keyboard alone: Enter opens it, Escape closes it and gives focus back, Enter takes the grant back and focus stays on the page", async ({
    page,
  }) => {
    const { world, c } = await twoGrants(page);
    const press = c
      .getByTestId("agent-grant-row")
      .filter({ hasText: "first" })
      .getByTestId("agent-take-back-one");
    await press.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("agent-take-back-dialog");
    await expect(dialog).toBeVisible();
    const before = world.pq.names().length;
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(press).toBeFocused();
    expect(world.pq.names()).toHaveLength(before);

    await page.keyboard.press("Space");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("pot-dialog-confirm").focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    // The press is gone with the grant it took back: focus goes to the list's heading, not lost on the page.
    await expect(
      c.getByRole("heading", { name: "Grants and payments" }),
    ).toBeFocused();
    expect(world.pq.names().slice(before)).toEqual(["revoke"]);
  });

  test("take back all: one signed call ends every grant", async ({ page }) => {
    const { world, account, c } = await twoGrants(page);
    await c.getByTestId("agent-take-back-all").click();
    const dialog = page.getByTestId("agent-take-all-dialog");
    await expect(dialog.getByTestId("agent-take-all-sentence")).toHaveText(
      TAKE_WORDS.allSentence,
    );
    await expectAccessible(page, "Take back all grants dialog");
    const before = world.pq.names().length;
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    expect(world.pq.names().slice(before)).toEqual(["revokeAll"]);
    expect(world.pq.table.verified).toContain("revokeAll");
    for (const name of ["first", "second"]) {
      await expect(
        c.getByTestId("agent-grant-row").filter({ hasText: name }),
      ).toContainText("Taken back");
      expect(pays(world, account, name)).not.toBeNull();
    }
    await expect(c.getByTestId("agent-take-back-one")).toHaveCount(0);
    await expect(c.getByTestId("agent-take-back-all")).toBeFocused();
  });

  test("money out goes to the founder's own account in one signed call, never more than the wallet holds", async ({
    page,
  }) => {
    const { world, account, c } = await twoGrants(page);
    const out = c.getByTestId("agent-out-amount");
    await out.fill("11");
    await expect(c.getByTestId("agent-out-problem")).toBeVisible();
    await expect(c.getByTestId("agent-out-press")).toBeDisabled();
    await out.fill("4");
    const before = world.pq.names().length;
    await c.getByTestId("agent-out-press").click();
    const dialog = page.getByTestId("agent-out-dialog");
    await expect(dialog.getByTestId("agent-out-sentence")).toHaveText(
      WITHDRAW_WORDS,
    );
    await expect(dialog.getByTestId("pot-dialog-confirm")).toHaveText(
      "Take out $4",
    );
    await expectAccessible(page, "Take money out dialog");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    expect(world.pq.names().slice(before)).toEqual(["withdraw"]);
    expect(world.pq.table.verified).toContain("withdraw");
    expect(world.pq.table.balance(account)).toBe(6n * D);
    expect(world.pq.table.balance(RUNNER)).toBe(4n * D);
    await expect(c.getByTestId("agent-held")).toHaveText(
      "The wallet holds $6.",
    );
    // The press is off again (the amount was cleared): focus goes to the amount.
    await expect(out).toBeFocused();
  });

  test("a key this browser cannot read stops the press with its sentence and sends nothing", async ({
    page,
  }) => {
    const { world, account } = await twoGrants(page);
    // What this browser keeps of the owner's key is damaged.
    const chainId = Number(world.numbers.chainId);
    await page.evaluate(
      ([name]) => localStorage.setItem(name as string, "not a key"),
      [`creaton.pq.owner.${chainId}.${account.toLowerCase()}`],
    );
    await page.reload();
    const again = await card(page);
    const before = world.pot.sent.length;
    await again.getByTestId("agent-take-back-all").click();
    const dialog = page.getByTestId("agent-take-all-dialog");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      OWNER_KEY_WORDS.unreadable,
    );
    expect(world.pot.sent).toHaveLength(before);
    expect(world.pq.table.verified).not.toContain("revokeAll");
  });

  test("a locked passkey stops the press with its sentence and sends nothing", async ({
    page,
  }) => {
    const { world } = await twoGrants(page);
    // The sign-in is now a passkey that has not been unlocked this session.
    await page.addInitScript(() => {
      window.localStorage.setItem("buzz.passkey.credentialId", "cred-1");
      window.localStorage.setItem("buzz.passkey.salt", "c2FsdA");
      window.localStorage.setItem("buzz.passkey.pubkey", "e".repeat(64));
      window.localStorage.setItem("buzz.passkey.mode", "prf");
      window.localStorage.removeItem("buzz.identity.nsec");
    });
    await page.reload();
    const again = await card(page);
    const before = world.pot.sent.length;
    await again.getByTestId("agent-take-back-all").click();
    const dialog = page.getByTestId("agent-take-all-dialog");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      OWNER_KEY_WORDS.locked,
    );
    expect(world.pot.sent).toHaveLength(before);
  });
});
