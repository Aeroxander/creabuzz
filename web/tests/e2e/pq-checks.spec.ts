import { hex } from "@creaton/core/pq/hex.ts";
import { keyHashOf, publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import {
  GRANT_WORDS,
  PINS_REFUSED_WORDS,
  refusalWordsFor,
  STEP_STOPPED_WORDS,
} from "@creaton/core/pq/pq-words.ts";
import { expect, type Page, test } from "@playwright/test";

import { LOOK_ALIKE_CODE } from "../helpers/pq-stand-in-code";
import {
  agentOf,
  card,
  createWallet,
  dayIn,
  expectAccessible,
  fillGrant,
  moveIn,
  NEEDS_PQ_BUILD,
  openFounder,
  PAYEE,
  PQ_BUILD,
} from "./pq-page";

/**
 * Four things a review found, each with its own check: an address that holds other code is not taken for the wallet, a
 * refusal of the wallet's contracts is said in the wallet's own words (and a stop with no words of its own is about this
 * step, not the pot), the agent's private key file is not taken into the form, and the wallet's address is on the page
 * whenever the wallet exists.
 *
 * It needs the pot build with an agent wallet network (`E2E_PQ_BUILD=1`); anywhere else it skips.
 */
test.describe("checks on the agent wallet card", () => {
  test.skip(!PQ_BUILD, NEEDS_PQ_BUILD);
  test.setTimeout(150_000);

  test("an address that holds other code than the factory's is not taken for the wallet: nothing to sign is offered and nothing is sent", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const { account } = await createWallet(page, world);
    const sent = world.pot.sent.length;
    // The recorded address now holds other code (a look-alike), then nothing at all.
    world.pq.codes[account.toLowerCase()] = LOOK_ALIKE_CODE;
    await page.reload();
    const c = await card(page);
    await expect(c.getByTestId("agent-wallet-refused")).toHaveText(
      PINS_REFUSED_WORDS.notAWallet,
    );
    for (const id of ["agent-fund", "agent-grant", "agent-take", "agent-list"])
      await expect(c.getByTestId(id)).toHaveCount(0);
    await expectAccessible(page, "Agent wallet, an address with other code");
    world.pq.codes[account.toLowerCase()] = "0x";
    await page.reload();
    const empty = await card(page);
    // The wallet is still on the way (its create calls are not all done): the card says so, and offers nothing to sign.
    await expect(empty.getByTestId("agent-create-pending")).toBeVisible();
    for (const id of ["agent-fund", "agent-grant", "agent-take"])
      await expect(empty.getByTestId(id)).toHaveCount(0);
    expect(world.pot.sent.length).toBe(sent);
  });

  /** A wallet with ten dollars in it and the grant dialog open, ready to send. */
  async function openGrantDialog(page: Page) {
    const world = await openFounder(page);
    await createWallet(page, world);
    const c = await card(page);
    await moveIn(page, c, "10");
    await fillGrant(c, {
      agentKey: agentOf(1).line,
      recipients: [PAYEE],
      perPayment: "5",
      total: "10",
      endDay: dayIn(world, 3),
      name: "agent-1",
    });
    await c.getByTestId("agent-grant-review").click();
    const dialog = page.getByTestId("agent-grant-dialog");
    return { world, dialog, problem: dialog.getByTestId("pot-dialog-problem") };
  }

  test("a refusal of the wallet's contracts is said in the wallet's words", async ({
    page,
  }) => {
    const { world, dialog, problem } = await openGrantDialog(page);
    // The first call (the agent's key) is refused with one of the wallet's own refusals.
    world.pq.failSend(world.pq.names().length + 1, "BadGrant");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(problem).toHaveText(refusalWordsFor("BadGrant"));
    await expect(problem).not.toContainText("Team Share");
  });

  test("a stop with no words of its own is about this step, and does not say that nothing changed", async ({
    page,
  }) => {
    const { world, dialog, problem } = await openGrantDialog(page);
    world.pq.failSend(world.pq.names().length + 1, "Boom");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(problem).toHaveText(STEP_STOPPED_WORDS);
    await expect(problem).not.toContainText("Nothing changed");
    await expectAccessible(page, "Agent wallet, a step that stopped");
  });

  test("the agent's private key file is refused, its seed is never put on the page, and the public key file is taken", async ({
    page,
  }) => {
    const world = await openFounder(page);
    await createWallet(page, world);
    const c = await card(page);
    const agent = agentOf(1);
    const publicKey = publicKeyOf(agent.seed);
    const seed = hex(agent.seed);
    const privateFile = JSON.stringify({
      type: "creaton/pq-agent-key/v1",
      seed,
      publicKey: hex(publicKey),
      keyHash: keyHashOf(publicKey),
    });
    const input = c.getByTestId("agent-grant-file");
    await input.setInputFiles({
      name: "agent.json",
      mimeType: "application/json",
      buffer: Buffer.from(privateFile),
    });
    await expect(c.getByTestId("agent-grant-file-problem")).toHaveText(
      GRANT_WORDS.agentKeyPrivate,
    );
    await expect(c.getByTestId("agent-grant-key")).toHaveValue("");
    await expect(page.locator("body")).not.toContainText(seed.slice(2));
    expect(await page.content()).not.toContain(seed.slice(2));
    // The public key file is taken, and the problem goes.
    await input.setInputFiles({
      name: "agent.pub.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          type: "creaton/pq-agent-pubkey/v1",
          line: agent.line,
          publicKey: hex(publicKey),
          keyHash: keyHashOf(publicKey),
        }),
      ),
    });
    await expect(c.getByTestId("agent-grant-file-problem")).toHaveCount(0);
    await expect(c.getByTestId("agent-grant-key")).not.toHaveValue("");
    expect(world.pot.sent.map((tx) => tx.data).join("")).not.toContain(
      seed.slice(2),
    );
  });

  test("the wallet's address is on the page whenever the wallet exists, with a Copy press, also after a reload", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const world = await openFounder(page);
    const { account } = await createWallet(page, world);
    let c = await card(page);
    await expect(c.getByTestId("agent-address-value")).toHaveText(account);
    await page.reload();
    c = await card(page);
    await expect(c.getByTestId("agent-address-value")).toHaveText(account);
    await expect(c.getByTestId("agent-address")).toContainText(
      "Wallet address (give this to the agent)",
    );
    await c.getByTestId("agent-address-copy").click();
    await expect(c.getByTestId("agent-address-copy")).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      account,
    );
    await expectAccessible(page, "Agent wallet, the address shown");
  });
});
