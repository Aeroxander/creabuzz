import { decodeParameters } from "@creaton/core/launchpad/evmAbi.ts";
import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import {
  type FakePotChain,
  failReads,
  installFakePotChain,
} from "../helpers/fake-pot-chain";
import {
  coordOf,
  event,
  install,
  now,
  projectPath,
  projectRecord,
  pubkeyOf,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * Backing a project from its page with a browser wallet, against a stand-in for the pot's network: the box, the dialog
 * that shows what will be sent, and the one press. Every press goes through the shared sender, so a refusal is said in
 * words, a second press asks the wallet once, and a send that has not landed is looked up rather than sent again.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); anywhere else it skips.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER = pubkeyOf("e1".repeat(32));
const SERVER = pubkeyOf("e2".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");
const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const OTHER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

type Patch = (content: Record<string, unknown>) => void;
const content = (patch?: Patch) =>
  numbersV2Content({ coordinate: COORD, now: now(), patch }) as Record<
    string,
    unknown
  > & {
    key: string;
    contracts: { dollar: string; shares: string; treasury: string };
  };
const { contracts } = content();
const DOLLAR = contracts.dollar.toLowerCase();
const SHARE = 1_000_000_000_000_000_000n;

/**
 * The pot's answers: a dollar that pays and calls in one signature, an open door, 98 hundredths of a Share per dollar, a
 * 2% fee, and what the backer holds (dollars, and Shares that grow when a Back lands).
 */
function potChain(page: Page, { dollars = 100_000_000n } = {}) {
  const held = { shares: 0n };
  return installFakePotChain(page, {
    wallet: { account: BACKER, connected: true },
    answers: {
      supportsInterface: [true],
      doorOpenNow: [true],
      quoteBack: (args) => {
        const amount = args[0] as bigint;
        return [
          (amount * SHARE * 98n) / 100_000_000n,
          (amount * 96n) / 100n,
          0n,
          0n,
        ];
      },
      feeFor: (args) => [((args[0] as bigint) * 2n) / 100n],
      ratePpm: [1_000n],
      balanceOf: (_args, to) => [to === DOLLAR ? dollars : held.shares],
    },
  }).then((chain) => {
    chain.onSend = (tx) => {
      const call = decodeCall(PLAY_DOLLAR_ABI, tx.data);
      if (call?.name === "transferAndCall")
        held.shares += ((call.args[1] as bigint) * SHARE * 98n) / 100_000_000n;
    };
    return chain;
  });
}

/** A project whose record names a pot, and the server's fresh record of it; returns the Back box. */
async function openProject(page: Page, patch?: Patch): Promise<Locator> {
  const relay = createMockRelay();
  const numbers = content(patch);
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { phase: "building" },
      tags: [["chain-key", numbers.key]],
    }),
  );
  relay.seed(event(39009, SERVER, numbers, [["d", numbers.key]], now() - 60));
  await install(page, relay, null);
  await page.route("**/info", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/nostr+json",
      body: JSON.stringify({
        name: "Mock server",
        investing: true,
        self: SERVER,
      }),
    }),
  );
  await page.goto(projectPath(FOUNDER, "harbor"));
  const box = page.getByTestId("back-box");
  await expect(box).toBeVisible({ timeout: 20_000 });
  return box;
}

/** Type an amount and press Back: the dialog opens on it. */
async function review(page: Page, box: Locator, amount: string) {
  await box.getByLabel("How many dollars?").fill(amount);
  await box.getByRole("button", { name: "Back", exact: true }).click();
  const dialog = page.getByTestId("back-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

const sends = (chain: FakePotChain) =>
  chain.asked.filter((method) => method === "eth_sendTransaction").length;

test.describe("backing a project from its page", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(60_000);

  test("one box, the figures, one wallet prompt: the call carries the typed amount and the 0.5% guard", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page);
    await expect(box.getByLabel("How many dollars?")).toHaveCount(1);
    const dialog = await review(page, box, "10.005");
    await expect(dialog.getByTestId("back-pay")).toHaveText("10.005 dollars");
    await expect(dialog.getByTestId("back-fee")).toHaveText(
      "0.2001 dollars (2%)",
    );
    await expect(dialog.getByTestId("back-shares")).toHaveText("9.80 Shares");
    await expect(
      dialog.getByText("This can go up or down. It is not a return."),
    ).toBeVisible();
    await expect(dialog.getByTestId("pot-dialog-unaudited")).toHaveCount(1);
    await expect(dialog.getByTestId("pot-dialog-play-money")).toHaveCount(1);
    await expectAccessible(page, "Back dialog");
    expect(chain.sent).toEqual([]);

    await dialog
      .getByRole("button", { name: "Back with 10.005 dollars" })
      .click();
    await expect(
      page.getByText("Backed. Your new Shares show on this page."),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);
    const [tx] = chain.sent;
    expect(tx.from).toBe(BACKER);
    expect(tx.to).toBe(DOLLAR);
    expect(tx.chainId).toBe("0x7a69");
    const call = decodeCall(PLAY_DOLLAR_ABI, tx.data);
    expect(call?.name).toBe("transferAndCall");
    expect(call?.args[1]).toBe(10_005_000n);
    const [minShares] = decodeParameters(
      ["uint256", "address"],
      call?.args[2] as string,
    );
    const quoted = (10_005_000n * SHARE * 98n) / 100_000_000n;
    expect(minShares).toBe((quoted * 9_950n) / 10_000n);
  });

  test("by keyboard alone: Enter opens the dialog, Escape closes it and gives focus back, Space backs", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page);
    const input = box.getByLabel("How many dollars?");
    await input.focus();
    await page.keyboard.type("25");
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("back-dialog");
    await expect(dialog.getByTestId("back-pay")).toHaveText("25 dollars");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    const back = box.getByRole("button", { name: "Back", exact: true });
    await expect(back).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(dialog.getByTestId("back-pay")).toHaveText("25 dollars");
    const confirm = dialog.getByRole("button", {
      name: "Back with 25 dollars",
    });
    for (let i = 0; i < 8; i += 1) {
      if (await confirm.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Space");
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);
  });

  test("the wallet says no: it is said in words, nothing is sent, and the next press goes through", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page);
    const dialog = await review(page, box, "25");
    chain.rejectNextSend();
    const confirm = dialog.getByRole("button", {
      name: "Back with 25 dollars",
    });
    await confirm.click();
    const alert = dialog.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).not.toContainText(/0x|4001|error/i);
    expect(chain.sent).toEqual([]);
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    expect(chain.sent).toHaveLength(1);
  });

  test("a double press asks the wallet once", async ({ page }) => {
    const chain = await potChain(page);
    chain.neverLands = true;
    const box = await openProject(page);
    const dialog = await review(page, box, "25");
    await dialog
      .getByRole("button", { name: "Back with 25 dollars" })
      .dblclick();
    await expect.poll(() => chain.sent.length).toBe(1);
    await expect(dialog.getByTestId("pot-dialog-confirm")).toHaveText(
      "Waiting for your wallet…",
    );
    // Still focusable while it runs (it says so to assistive tech): a third press by keyboard does nothing either.
    await dialog.getByTestId("pot-dialog-confirm").press("Enter");
    await page.waitForTimeout(500);
    expect(sends(chain)).toBe(1);
  });

  test("under the smallest and more than is held are said before anything is sent", async ({
    page,
  }) => {
    const chain = await potChain(page, { dollars: 5_000_000n });
    const box = await openProject(page);
    await box.getByLabel("How many dollars?").fill("0.5");
    await box.getByRole("button", { name: "Back", exact: true }).click();
    await expect(box.getByRole("alert")).toHaveText(
      "The smallest amount is 1 dollar.",
    );
    await expect(page.getByTestId("back-dialog")).toHaveCount(0);

    const dialog = await review(page, box, "25");
    await expect(dialog.getByTestId("back-short")).toHaveText(
      "You hold 5 play dollars, which is less than the 25 this needs. Nothing was taken. Close this and enter less.",
    );
    await expect(dialog.getByTestId("pot-dialog-confirm")).toBeDisabled();
    expect(chain.sent).toEqual([]);
  });

  test("the chain says the door is shut though the record says open: nothing can be sent", async ({
    page,
  }) => {
    const chain = await potChain(page);
    chain.answers.doorOpenNow = [false];
    const box = await openProject(page);
    const dialog = await review(page, box, "25");
    await expect(dialog.getByTestId("back-door-shut")).toContainText(
      "The door to new backing is shut right now",
    );
    await expect(dialog.getByTestId("pot-dialog-confirm")).toBeDisabled();
    expect(chain.sent).toEqual([]);
  });

  test("the wallet shows another account by the time of the press: nothing is sent", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page);
    const dialog = await review(page, box, "25");
    await expect(dialog.getByTestId("back-pay")).toBeVisible();
    // Changed in the wallet, before the page has heard of it.
    await chain.setAccount(OTHER, false);
    await dialog.getByRole("button", { name: "Back with 25 dollars" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "Your wallet now shows a different account than the one this was prepared for. Nothing was sent. Close this and open it again.",
    );
    expect(chain.sent).toEqual([]);

    // Doing what it says works: the page asked the wallet again, so the next opening is for the account it shows now.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(
      box.getByRole("button", { name: "Back", exact: true }),
    ).toBeFocused();
    const again = await review(page, box, "25");
    await expect(again.getByTestId("back-pay")).toBeVisible();
    await again.getByRole("button", { name: "Back with 25 dollars" }).click();
    await expect(
      page.getByText("Backed. Your new Shares show on this page."),
    ).toBeVisible();
    expect(chain.sent.length).toBeGreaterThan(0);
    expect(chain.sent.every((tx) => tx.from === OTHER)).toBe(true);
  });

  test("the wallet stops sharing its account by the time of the press: the dialog stays, says so, and connects again by keyboard", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page);
    const dialog = await review(page, box, "25");
    await expect(dialog.getByTestId("back-pay")).toBeVisible();
    // Disconnected in the wallet, before the page has heard of it.
    await chain.disconnect(false);
    const confirm = dialog.getByTestId("pot-dialog-confirm");
    await confirm.focus();
    await page.keyboard.press("Enter");

    // The page asked the wallet again and it shows no account: the dialog stays, says so, and focus is on the way back.
    const held = dialog.getByTestId("pot-dialog-held");
    await expect(held).toContainText(
      "Your wallet is no longer connected to this page, so nothing can be sent from it. Connect it again to go on, or close this.",
    );
    const connect = held.getByRole("button", { name: "Connect your wallet" });
    await expect(connect).toBeFocused();
    await expect(confirm).toBeDisabled();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveCount(0);
    expect(chain.sent).toEqual([]);
    await expectAccessible(page, "Back dialog with the wallet disconnected");

    // Connected again from the dialog: the press is back, with focus on it, and it goes through.
    await page.keyboard.press("Enter");
    await expect(held).toHaveCount(0);
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Space");
    await expect(
      page.getByText("Backed. Your new Shares show on this page."),
    ).toBeVisible();
    expect(chain.sent.length).toBeGreaterThan(0);
    expect(chain.sent.every((tx) => tx.from === BACKER)).toBe(true);
  });

  test("the wallet disconnected while the dialog is open: closing it puts focus on the box's Connect your wallet", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page);
    const dialog = await review(page, box, "25");
    await expect(dialog.getByTestId("back-pay")).toBeVisible();
    await chain.disconnect();
    await expect(
      dialog.getByRole("button", { name: "Connect your wallet" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(box.getByTestId("pot-gate")).toContainText(
      "Connect your wallet to back this project.",
    );
    await expect(
      box.getByRole("button", { name: "Connect your wallet" }),
    ).toBeFocused();
  });

  test("the price could not be read: by keyboard, Try again keeps its place while it reads, then the press backs", async ({
    page,
  }) => {
    await potChain(page);
    const trouble = await failReads(page, (name) => name === "feeFor");
    const box = await openProject(page);
    const dialog = await review(page, box, "25");
    const failed = dialog.getByTestId("back-read-failed");
    await expect(failed).toContainText("Try again in a moment.");
    const retry = failed.getByRole("button", { name: "Try again" });
    await retry.focus();

    // While Try again's read is out, the failure and its button stay, with focus on it.
    trouble.hold();
    await page.keyboard.press("Enter");
    await expect.poll(() => trouble.waiting).toBeGreaterThan(0);
    await expect(dialog.getByTestId("back-reading")).toHaveCount(0);
    await expect(retry).toBeFocused();
    // The node answers the read that is out: Try again is gone, and focus moves to what took its place.
    trouble.down = false;
    trouble.release();
    await expect(failed).toHaveCount(0);
    await expect(dialog.getByTestId("back-pay")).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Back with 25 dollars" }),
    ).toBeFocused();
  });

  test("a send that has not landed is looked up after a reload, not sent again", async ({
    page,
  }) => {
    const chain = await potChain(page);
    chain.neverLands = true;
    let box = await openProject(page);
    let dialog = await review(page, box, "25");
    await dialog.getByRole("button", { name: "Back with 25 dollars" }).click();
    await expect.poll(() => chain.sent.length).toBe(1);

    await page.reload();
    box = page.getByTestId("back-box");
    await expect(box).toBeVisible({ timeout: 20_000 });
    dialog = await review(page, box, "25");
    const look = dialog.getByRole("button", { name: "Look for your backing" });
    await look.click();
    // Still out: said so, and nothing new is sent.
    await expect(dialog.getByRole("alert")).toBeVisible();
    expect(chain.sent).toHaveLength(1);

    chain.landWaiting();
    await look.click();
    await expect(
      page.getByText("Backed. Your new Shares show on this page."),
    ).toBeVisible();
    expect(sends(chain)).toBe(1);
  });

  test("a price that moved on the chain is said in plain words", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page);
    const dialog = await review(page, box, "25");
    chain.revertWith("TooFewShares");
    await dialog.getByRole("button", { name: "Back with 25 dollars" }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "The price moved while you were deciding",
    );
    await expect(dialog.getByRole("alert")).not.toContainText(
      /TooFewShares|0x/,
    );
  });

  test("a record naming a Launcher this build does not know shows no Back", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page, (c) => {
      c.launcher = `0x${"ab".repeat(20)}`;
    });
    await expect(box.getByTestId("back-wrong-contracts")).toBeVisible();
    await expect(box.getByLabel("How many dollars?")).toHaveCount(0);
    // Taking out stays offered below, as the sentence says.
    await expect(page.getByTestId("your-shares")).toBeVisible();
    expect(chain.sent).toEqual([]);
  });
});
