import { expect, test } from "@playwright/test";

import { grantIdOfName } from "../../src/features/pq/lib/grant-view";
import { RECOVERY_WORDS_CARD } from "../../src/features/pq/lib/pq-card-words";
import { RECOVERY_FILE_WORDS } from "../../src/features/pq/lib/recovery-file";
import {
  agentOf,
  card,
  createWallet,
  D,
  DAY,
  dayIn,
  expectAccessible,
  giveGrant,
  moveIn,
  NEEDS_PQ_BUILD,
  openFounder,
  PAYEE,
  PQ_BUILD,
  savedFile,
} from "./pq-page";

/**
 * Getting a lost key back: the recovery file chosen, new keys made here, a new recovery file saved before anything starts,
 * the recovery started (signed with the recovery key), the wait shown, the owner able to cancel, and the finish only after
 * the wait. A file for another wallet, or one that is not the wallet's recovery key, is refused in plain words with
 * nothing sent. Every grant ends with a recovery.
 *
 * It needs the pot build with an agent wallet network (`E2E_PQ_BUILD=1`); anywhere else it skips.
 */
test.describe("recovery", () => {
  test.skip(!PQ_BUILD, NEEDS_PQ_BUILD);
  test.setTimeout(150_000);

  /** A wallet with $10 and one grant, and the recovery file it made. */
  async function walletWithGrant(page: Parameters<typeof openFounder>[0]) {
    const world = await openFounder(page);
    const { account, file } = await createWallet(page, world);
    const c = await card(page);
    await moveIn(page, c, "10");
    await giveGrant(page, c, {
      agentKey: agentOf(1).line,
      recipients: [PAYEE],
      perPayment: "5",
      total: "10",
      endDay: dayIn(world, 5),
      name: "agent-1",
    });
    return { world, account, file, c };
  }
  const asFile = (text: string) => ({
    name: "recovery.json",
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });

  /** Choose the recovery file, save the new one, tick, start; returns when the dialog has closed. */
  async function start(
    page: Parameters<typeof openFounder>[0],
    c: Awaited<ReturnType<typeof card>>,
    text: string,
  ) {
    await c.getByTestId("agent-recovery-file").setInputFiles(asFile(text));
    await expect(c.getByTestId("agent-recovery-chosen")).toBeVisible();
    await expect(c.getByTestId("agent-recovery-start")).toBeDisabled();
    await expect(c.getByTestId("agent-recovery-why")).toHaveText(
      RECOVERY_WORDS_CARD.saveFirst,
    );
    // The box cannot be ticked before the new file's Save was pressed, and Start stays off.
    const tick = c.getByTestId("agent-recovery-new-file-saved");
    await expect(tick).toBeDisabled();
    await tick.click({ force: true });
    await expect(tick).not.toBeChecked();
    await expect(c.getByTestId("agent-recovery-start")).toBeDisabled();
    const next = await savedFile(page, () =>
      c.getByTestId("agent-recovery-new-file-save").click(),
    );
    await expect(tick).toBeEnabled();
    await tick.check();
    await c.getByTestId("agent-recovery-start").click();
    const dialog = page.getByTestId("agent-recovery-dialog");
    await expect(dialog.getByTestId("agent-recovery-sentence")).toHaveText(
      RECOVERY_WORDS_CARD.startBody,
    );
    await expect(dialog).toHaveAccessibleDescription(
      new RegExp(`^${RECOVERY_WORDS_CARD.startDescription}\\.`),
    );
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    return next;
  }

  test("a recovery starts with the saved file and a new file, shows its wait, and the owner can cancel it", async ({
    page,
  }) => {
    const { world, file, c } = await walletWithGrant(page);
    await expectAccessible(page, "Agent wallet, recovery offered");
    const before = world.pq.names().length;
    const next = await start(page, c, file.text);
    expect(world.pq.names().slice(before)).toEqual([
      "register",
      "register",
      "initiateRecovery",
    ]);
    expect(world.pq.table.verified).toContain("initiateRecovery");
    // The new file is a different key from the one that was chosen.
    expect(JSON.parse(next.text).seed).not.toBe(JSON.parse(file.text).seed);
    const waiting = c.getByTestId("agent-recovery-waiting");
    await expect(waiting).toContainText("A recovery is waiting. It can finish");
    await expect(c.getByTestId("agent-recovery-finish")).toHaveCount(0);

    await c.getByTestId("agent-recovery-cancel").click();
    const dialog = page.getByTestId("agent-recovery-dialog");
    await expect(dialog.getByTestId("agent-recovery-sentence")).toHaveText(
      RECOVERY_WORDS_CARD.cancelSentence,
    );
    // Cancelling is described as cancelling, not as starting a recovery.
    await expect(dialog).toHaveAccessibleDescription(
      new RegExp(`^${RECOVERY_WORDS_CARD.cancelDescription}\\.`),
    );
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    expect(world.pq.names().at(-1)).toBe("cancelRecovery");
    expect(world.pq.table.verified).toContain("cancelRecovery");
    await expect(c.getByTestId("agent-recovery-waiting")).toHaveCount(0);
  });

  test("it finishes only after the wait; then every earlier grant has ended and the agent can no longer pay", async ({
    page,
  }) => {
    const { world, account, file, c } = await walletWithGrant(page);
    await start(page, c, file.text);
    await expect(c.getByTestId("agent-recovery-waiting")).toBeVisible();
    // Before the wait is over nothing can finish it.
    await expect(c.getByTestId("agent-recovery-finish")).toHaveCount(0);
    world.pq.advance(DAY + 60);
    await page.reload();
    const again = await card(page);
    await expect(again.getByTestId("agent-recovery-waiting")).toContainText(
      "A recovery is ready to finish.",
    );
    await again.getByTestId("agent-recovery-finish").click();
    const dialog = page.getByTestId("agent-recovery-dialog");
    await expect(dialog.getByTestId("agent-recovery-sentence")).toHaveText(
      RECOVERY_WORDS_CARD.finishSentence,
    );
    await expect(dialog).toHaveAccessibleDescription(
      new RegExp(`^${RECOVERY_WORDS_CARD.finishDescription}\\.`),
    );
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    expect(world.pq.names().at(-1)).toBe("finalizeRecovery");
    await expect(again.getByTestId("agent-grant-row")).toContainText(
      "Ended by a recovery",
    );
    expect(
      world.pq.agentPays({
        account,
        grantId: grantIdOfName("agent-1"),
        seed: agentOf(1).seed,
        to: PAYEE,
        amount: 1n * D,
      }),
    ).not.toBeNull();
    await expectAccessible(page, "Agent wallet, after a recovery");
  });

  test("a file for another wallet, and a file that is not a recovery file, are refused in plain words and nothing is sent", async ({
    page,
  }) => {
    const { world, file, c } = await walletWithGrant(page);
    const sent = world.pot.sent.length;
    const input = c.getByTestId("agent-recovery-file");

    const other = JSON.parse(file.text);
    other.account = `0x${"ab".repeat(20)}`;
    await input.setInputFiles(asFile(JSON.stringify(other)));
    await expect(c.getByTestId("agent-recovery-file-problem")).toHaveText(
      RECOVERY_FILE_WORDS.otherWallet,
    );

    await input.setInputFiles(asFile("this is not a recovery file"));
    await expect(c.getByTestId("agent-recovery-file-problem")).toHaveText(
      RECOVERY_FILE_WORDS.unreadable,
    );

    // A file of this wallet whose key is not the wallet's recovery key.
    const stale = JSON.parse(file.text);
    stale.seed = "00".repeat(32);
    await input.setInputFiles(asFile(JSON.stringify(stale)));
    await expect(c.getByTestId("agent-recovery-file-problem")).toBeVisible();
    await expect(c.getByTestId("agent-recovery-chosen")).toHaveCount(0);
    await expect(c.getByTestId("agent-recovery-start")).toBeDisabled();
    expect(world.pot.sent).toHaveLength(sent);
  });

  test("keyboard alone: Enter opens the start sheet, Escape closes it and gives focus back, Space and Enter start it", async ({
    page,
  }) => {
    const { world, file, c } = await walletWithGrant(page);
    await c.getByTestId("agent-recovery-file").setInputFiles(asFile(file.text));
    await savedFile(page, () =>
      c.getByTestId("agent-recovery-new-file-save").click(),
    );
    await c.getByTestId("agent-recovery-new-file-saved").check();
    const press = c.getByTestId("agent-recovery-start");
    await press.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("agent-recovery-dialog");
    await expect(dialog).toBeVisible();
    await expectAccessible(page, "Start a recovery dialog");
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
    expect(world.pq.names().at(-1)).toBe("initiateRecovery");
    // The press is gone while the recovery waits: focus goes to the section's heading, not lost on the page.
    await expect(
      c.getByRole("heading", { name: "Lost your key?" }),
    ).toBeFocused();
  });
});
