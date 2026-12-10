import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { expect, test } from "@playwright/test";

import {
  CREATE_WORDS,
  NOT_READY_WORDS,
} from "../../src/features/pq/lib/pq-card-words";
import { NODE_URL } from "../helpers/fake-pot-chain";
import { PQ_REGISTRY_ABI } from "@creaton/core/pq/abis.generated.ts";
import { refusalWordsFor } from "@creaton/core/pq/pq-words.ts";
import {
  agentOf,
  card,
  createWallet,
  dayIn,
  expectAccessible,
  fillGrant,
  NEEDS_PQ_BUILD,
  openFounder,
  PAYEE,
  PQ_BUILD,
  pressCreate,
  readyToCreate,
} from "./pq-page";

/**
 * A step that stops part-way. Making the wallet and giving a grant each send more than one call: when a later one fails, the
 * page says in plain words what happened and what to do, and pressing again after a reload finishes the step without
 * sending again what already landed (a key registered once is not registered twice, a wallet made is not made twice).
 *
 * It needs the pot build with an agent wallet network (`E2E_PQ_BUILD=1`); anywhere else it skips.
 */
test.describe("a step that stops part-way", () => {
  test.skip(!PQ_BUILD, NEEDS_PQ_BUILD);
  test.setTimeout(150_000);

  /** The keys the wallet's `register` calls were for, in the order they were sent. */
  const registered = (world: Awaited<ReturnType<typeof openFounder>>) =>
    world.pot.sent.flatMap((tx) => {
      const call = decodeCall(PQ_REGISTRY_ABI, tx.data);
      return call?.name === "register" ? [String(call.args[0])] : [];
    });

  test("the wallet's second registration fails: the page says the start was not finished, and pressing again does not register the first key again", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const c = await card(page);
    await readyToCreate(page, c);
    // The 1st call is the founder's key (it lands), the 2nd the recovery key (it fails).
    world.pq.failSend(2, "Expired");
    // The read of the wallet that follows the stop is held, so the page can be seen while it waits for it.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`${NODE_URL}/**`, async (route) => {
      const asked = route.request().postData() ?? "";
      if (world.pot.sent.length >= 2 && asked.includes('"eth_getCode"'))
        await held;
      await route.fallback();
    });
    const first = await pressCreate(page, c);
    // The dialog stays open and says in plain words why it stopped (the wallet is read again behind it, and that does not
    // take the dialog away), and the page offers the press that finishes it.
    await expect(first.getByTestId("pot-dialog-problem")).toHaveText(
      refusalWordsFor("Expired"),
    );
    // While the wallet is read again, the page says so and offers no press that would start it a second time.
    await expect(c.getByTestId("agent-reading")).toHaveText(
      NOT_READY_WORDS.reading,
    );
    await expect(c.locator("button[data-testid=agent-create]")).toBeDisabled();
    await expect(first).toBeVisible();
    release();
    const pending = c.getByTestId("agent-create-pending");
    await expect(pending).toHaveText(CREATE_WORDS.pending);
    await expect(c.getByTestId("agent-reading")).toHaveCount(0);
    await expect(first.getByTestId("pot-dialog-problem")).toHaveText(
      refusalWordsFor("Expired"),
    );
    await expectAccessible(page, "Agent wallet, a start that was not finished");
    expect(world.pq.names()).toEqual(["register", "register"]);
    expect(world.pq.table.registered.size).toBe(1);
    expect(world.pq.table.accounts.size).toBe(0);
    // Closing the dialog gives focus back to the Create press, not to the page.
    await first.getByTestId("pot-dialog-close").click();
    await expect(first).toHaveCount(0);
    const create = c.getByRole("button", { name: "Create the agent wallet" });
    await expect(create).toBeFocused();

    // Press again: the key that landed is not sent again.
    await create.click();
    const second = page.getByTestId("agent-create-dialog");
    await second.getByTestId("pot-dialog-confirm").click();
    await expect(second).toHaveCount(0, { timeout: 60_000 });
    await expect(c.getByTestId("agent-fund")).toBeVisible({ timeout: 30_000 });
    expect(world.pq.names()).toEqual([
      "register",
      "register",
      "register",
      "create",
    ]);
    // Three registrations were sent for two keys: the one that failed twice over, and the one that landed, never again.
    const keys = registered(world);
    expect(new Set(keys).size).toBe(2);
    expect(keys.filter((key) => key === keys[0])).toHaveLength(1);
    expect(world.pq.table.registered.size).toBe(2);
    expect(world.pq.table.accounts.size).toBe(1);
  });

  test("the grant itself fails after the agent's key landed: pressing again sends the grant once and does not register the key again", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await createWallet(page, world);
    const c = await card(page);
    const form = {
      agentKey: agentOf(1).line,
      recipients: [PAYEE],
      perPayment: "5",
      total: "10",
      endDay: dayIn(world, 3),
      name: "agent-1",
    };
    const done = world.pq.names().length;
    // The 4th call is the agent's key (it lands), the 5th the grant (it fails).
    world.pq.failSend(done + 2, "Expired");
    await fillGrant(c, form);
    await c.getByTestId("agent-grant-review").click();
    const dialog = page.getByTestId("agent-grant-dialog");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      refusalWordsFor("Expired"),
    );
    expect(world.pq.names().slice(done)).toEqual(["register", "grant"]);

    await dialog.getByTestId("pot-dialog-close").click();
    await page.reload();
    const again = await card(page);
    await fillGrant(again, form);
    await again.getByTestId("agent-grant-review").click();
    const second = page.getByTestId("agent-grant-dialog");
    await second.getByTestId("pot-dialog-confirm").click();
    await expect(second).toHaveCount(0, { timeout: 60_000 });
    expect(world.pq.names().slice(done)).toEqual([
      "register",
      "grant",
      "grant",
    ]);
    await expect(again.getByTestId("agent-grant-row")).toHaveCount(1);
  });
});
