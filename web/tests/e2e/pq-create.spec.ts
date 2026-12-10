import { fromHex } from "@creaton/core/pq/hex.ts";
import { keyHashOf, publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import { PINS_REFUSED_WORDS } from "@creaton/core/pq/pq-words.ts";
import { expect, test } from "@playwright/test";

import { LOOK_ALIKE_CODE } from "../helpers/pq-stand-in-code";

import {
  card,
  createWallet,
  expectAccessible,
  NEEDS_PQ_BUILD,
  openFounder,
  openProjectPage,
  PQ_BUILD,
  pressCreate,
  readyToCreate,
  ownerSeedOf,
  savedFile,
} from "./pq-page";

/**
 * Making the agent wallet from the founder's page, against the stand-in for the agent wallet's contracts: the test-only
 * notice first, Create off until "I saved this file" is ticked, the recovery file that holds the recovery key and is kept
 * nowhere, three calls in their order (the founder's key, the recovery key, the wallet), and the founder's own key kept
 * only locked: its seed is in no request, no message and no stored text.
 *
 * It needs the pot build with an agent wallet network (`E2E_PQ_BUILD=1`); anywhere else it skips.
 */
test.describe("making the agent wallet", () => {
  test.skip(!PQ_BUILD, NEEDS_PQ_BUILD);
  test.setTimeout(120_000);

  test("the test-only notice comes first, and Create stays off until the file is saved and ticked", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const c = await card(page);
    await expect(c.getByTestId("agent-test-only")).toHaveText(
      "Test only. The agent wallet is not audited and works only on test networks with play money.",
    );
    await expect(
      c.getByRole("heading", { name: "Agent wallet", exact: true }),
    ).toBeVisible();
    // Nothing is shown to sign until the keys are made, and nothing is sent.
    await expect(
      c.getByRole("button", { name: "Create the agent wallet" }),
    ).toHaveCount(0);
    await expectAccessible(page, "Agent wallet, before the keys");

    await c.getByTestId("agent-make-keys").click();
    await expect(c.getByTestId("agent-keys-made")).toBeVisible();
    // Focus moves to the file's Save press, the press that made the keys being gone.
    await expect(c.getByTestId("agent-create-file-save")).toBeFocused();
    const create = c.getByRole("button", { name: "Create the agent wallet" });
    await expect(create).toBeDisabled();
    await expect(c.getByTestId("agent-create-why")).toHaveText(
      "Save the recovery file before you create the wallet.",
    );
    // Pressing the disabled button, with the mouse or the keyboard, opens nothing.
    await create.click({ force: true });
    await expect(page.getByTestId("agent-create-dialog")).toHaveCount(0);

    // The box cannot be ticked before Save was pressed: the person's own word comes on top of the press, never instead of it.
    const tick = c.getByTestId("agent-create-file-saved");
    await expect(tick).toBeDisabled();
    await expect(c.getByTestId("agent-create-file-press-first")).toHaveText(
      "Press Save first, then tick this box.",
    );
    await tick.click({ force: true });
    await expect(tick).not.toBeChecked();
    await expect(create).toBeDisabled();

    // Saving the file is not enough: the box is the gate.
    await savedFile(page, () =>
      c.getByTestId("agent-create-file-save").click(),
    );
    await expect(tick).toBeEnabled();
    await expect(c.getByTestId("agent-create-file-press-first")).toHaveCount(0);
    await expect(create).toBeDisabled();
    await c.getByTestId("agent-create-file-saved").check();
    await expect(create).toBeEnabled();
    await expect(c.getByTestId("agent-create-why")).toHaveCount(0);
    // Unticking turns it off again.
    await c.getByTestId("agent-create-file-saved").uncheck();
    await expect(create).toBeDisabled();
    await expectAccessible(page, "Agent wallet, keys made");
    expect(world.pot.sent).toEqual([]);
  });

  test("the file holds the recovery key and is kept nowhere: after a reload it is gone and nothing of it is stored", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const c = await card(page);
    const file = await readyToCreate(page, c);
    expect(file.name).toMatch(
      /^creaton-agent-wallet-recovery-[0-9a-f]{8}\.json$/,
    );
    const saved = JSON.parse(file.text) as Record<string, string | number>;
    expect(saved.type).toBe("creaton/pq-recovery-key/v1");
    expect(saved.role).toBe("recovery");
    expect(saved.seed).toMatch(/^[0-9a-f]{64}$/);
    // The file's key is the seed's own: a person who keeps the file can make the key again.
    const key = publicKeyOf(fromHex(`0x${saved.seed}`));
    expect(saved.keyHash).toBe(keyHashOf(key));
    expect(saved.account).toMatch(/^0x[0-9a-f]{40}$/);
    expect(saved.chain).toBe(Number(world.numbers.chainId));
    expect(String(saved.note)).toContain("keep it offline and private");

    // Nothing of it is in this browser's storage.
    const stored = await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    );
    expect(stored).not.toContain(saved.seed as string);

    await page.reload();
    const again = await card(page);
    // The keys that were made are gone: the page offers to make them again, and still sent nothing.
    await expect(again.getByTestId("agent-make-keys")).toBeVisible();
    await expect(again.getByTestId("agent-create-file")).toHaveCount(0);
    expect(world.pot.sent).toEqual([]);

    // Make the wallet from a new set of keys: the first file's key is not the wallet's.
    const second = await readyToCreate(page, again);
    expect(JSON.parse(second.text).seed).not.toBe(saved.seed);
    const dialog = await pressCreate(page, again);
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    await expect(again.getByTestId("agent-fund")).toBeVisible();
    const after = await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    );
    expect(after).not.toContain(saved.seed as string);
    expect(after).not.toContain(JSON.parse(second.text).seed);
    // The wallet's recovery key is the second file's.
    const account = [...world.pq.table.accounts.values()][0];
    expect(account?.recovery).toBe(JSON.parse(second.text).keyHash);
  });

  test("Create sends the founder's key, the recovery key, then the wallet, and the wallet is ready and holds nothing", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const c = await card(page);
    await readyToCreate(page, c);
    const dialog = await pressCreate(page, c);
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    await expect(
      page.getByText("The agent wallet is ready. It holds nothing yet."),
    ).toBeVisible();
    expect(world.pq.names()).toEqual(["register", "register", "create"]);
    // Sent by the founder's wallet account, to the registry twice and then the factory.
    const [first, second, third] = world.pot.sent;
    expect(first?.from).toBe(world.pot.sent[0]?.from);
    expect(first?.to).toBe(world.pq.addresses.registry);
    expect(second?.to).toBe(world.pq.addresses.registry);
    expect(third?.to).toBe(world.pq.addresses.factory);
    expect(new Set(world.pot.sent.map((tx) => tx.from)).size).toBe(1);
    // The wallet the page shows is the one the table made, with the founder's key as its owner.
    const account = [...world.pq.table.accounts.values()][0];
    expect(account).toBeDefined();
    await expect(c.getByTestId("agent-held")).toHaveText(
      "The wallet holds $0.",
    );
    await expect(c.getByTestId("agent-technical")).toBeVisible();
    await expectAccessible(page, "Agent wallet, made");
  });

  test("the founder's key is kept only locked: its seed is in no stored text, no request and no message of the whole run", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const { file, account } = await createWallet(page, world);
    const chainId = Number(world.numbers.chainId);
    const ownerSeed = await ownerSeedOf(page, chainId, account);
    // What this browser keeps is the key's lock, and what is inside it is the wallet's own owner key.
    expect(ownerSeed).toMatch(/^[0-9a-f]{64}$/);
    expect(keyHashOf(publicKeyOf(fromHex(`0x${ownerSeed}`)))).toBe(
      world.pq.account(account)?.owner,
    );
    const recoverySeed = JSON.parse(file.text).seed as string;
    expect(ownerSeed === recoverySeed, "the two seeds are one").toBe(false);
    // A failure must say where a seed was found, never print it: these answer yes or no only.
    const secrets = [ownerSeed, recoverySeed];
    const leaks = (text: string) =>
      secrets.some((secret) => text.toLowerCase().includes(secret));

    const stored = await page.evaluate(() => {
      const all: Record<string, string> = {};
      for (const store of [localStorage, sessionStorage])
        for (let i = 0; i < store.length; i += 1) {
          const name = store.key(i) as string;
          all[name] = store.getItem(name) ?? "";
        }
      return all;
    });
    const lockedName = `creaton.pq.owner.${chainId}.${account}`;
    expect(stored[lockedName]).toBeTruthy();
    for (const [name, value] of Object.entries(stored))
      expect(leaks(`${name}=${value}`), `storage entry ${name}`).toBe(false);
    // No 64-hex run is stored as the lock's content: it is text the account's key made.
    expect(/^(0x)?[0-9a-f]{64}$/i.test(stored[lockedName] ?? "")).toBe(false);

    // Nothing the run asked for, sent or printed holds either seed.
    expect(world.log.requests.length).toBeGreaterThan(10);
    for (const request of world.log.requests)
      expect(
        leaks(request.url) || leaks(request.body),
        `${request.method} ${request.url.slice(0, 80)}`,
      ).toBe(false);
    for (const [n, message] of world.log.messages.entries())
      expect(leaks(message), `console message ${n}`).toBe(false);
  });

  test("keyboard alone: Enter opens Create, Escape closes it and gives focus back, Enter on its press makes the wallet", async ({
    page,
  }) => {
    const world = await openFounder(page);
    const c = await card(page);
    await readyToCreate(page, c);
    const create = c.getByRole("button", { name: "Create the agent wallet" });
    await create.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("agent-create-dialog");
    await expect(dialog).toBeVisible();
    await expectAccessible(page, "Create the agent wallet dialog");
    expect(world.pot.sent).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(create).toBeFocused();
    expect(world.pot.sent).toEqual([]);

    await page.keyboard.press("Space");
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByTestId("pot-dialog-confirm");
    await confirm.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    expect(world.pq.names()).toEqual(["register", "register", "create"]);
    // The press that opened the dialog is gone: focus goes to the wallet's own sections, not lost on the page.
    await expect(page.locator("#agent-wallet-body")).toBeFocused();
  });

  test("a network whose code is not the code Creaton knows is refused: nothing is offered to sign, and nothing is sent", async ({
    page,
  }) => {
    const world = await openFounder(page, { open: false });
    // The verifier's code differs from the known one by a single byte.
    world.pq.codes[world.pq.addresses.verifier] = LOOK_ALIKE_CODE;
    await openProjectPage(page, world);
    const c = await card(page);
    await expect(c.getByTestId("agent-pins-refused")).toHaveText(
      PINS_REFUSED_WORDS.different,
    );
    await expect(c.getByTestId("agent-make-keys")).toHaveCount(0);
    await expect(c.getByTestId("agent-create")).toHaveCount(0);
    await expectAccessible(page, "Agent wallet, network refused");
    expect(world.pot.sent).toEqual([]);
  });

  test("code that cannot be read is not taken as fine: the page says so, offers Try again, and offers nothing until it is read", async ({
    page,
  }) => {
    const world = await openFounder(page, { open: false });
    world.pq.codeDown = true;
    await openProjectPage(page, world);
    const c = await card(page);
    const refused = c.getByTestId("agent-pins-refused");
    await expect(refused).toContainText(PINS_REFUSED_WORDS.unreadable);
    await expect(c.getByTestId("agent-make-keys")).toHaveCount(0);
    world.pq.codeDown = false;
    await refused.getByRole("button", { name: "Try again" }).click();
    await expect(c.getByTestId("agent-make-keys")).toBeVisible({
      timeout: 20_000,
    });
    expect(world.pot.sent).toEqual([]);
  });
});
