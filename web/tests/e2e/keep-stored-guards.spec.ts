import { expect, type Locator, test } from "@playwright/test";

import { sendKey } from "@creaton/core/pot/send/pending-sends.ts";

import {
  expectedOpening,
  keepDialog,
  openKept,
  quoteFor,
  WALLET,
} from "./keep-page";
import { listOf, type Prepared, prepareVideoPost } from "./video-page";
import type { FakeStorageChain } from "../helpers/fake-storage-chain";

/**
 * Keeping a posted video stored, at the edges the review found: deals that name a file but another tree (a decoy anyone
 * can open for little), a call of a file's step still remembered as out, a read that fails under the press, a dialog
 * closed while the wallet still has its request, and the post's buttons on a phone. Against the stand-in storage network
 * and wallet; it needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`), and skips anywhere else.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";
const FIRST_CHOICE = { months: 1, copies: 2 };
/** Where the shared sender remembers a call that is out (`pending-sends.ts`). */
const PENDING_KEY = "creaton.money.pending";

/** How many `open` calls the wallet sent for each file. */
function opensPerFile(chain: FakeStorageChain): Map<string, number> {
  const per = new Map<string, number>();
  for (const open of chain.opens())
    per.set(open.file, (per.get(open.file) ?? 0) + 1);
  return per;
}

/** The alerts the dialog shows now. */
const alerts = (dialog: Locator) => dialog.getByRole("alert");

test.describe("keeping a posted video stored, at its edges", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.describe.configure({ mode: "default" });
  test.setTimeout(120_000);
  let prepared: Prepared;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    prepared = await prepareVideoPost(browser);
  });

  test("every file named by a deal of another tree: the press checks those copies, then shows the real price and keeps every file once", async ({
    page,
  }) => {
    const { chain, store } = await openKept(page, prepared);
    const { files, quote } = quoteFor(chain, listOf(prepared), FIRST_CHOICE);
    // Someone else opens, for every file, a deal of its length at a real price but naming another tree: no operator
    // could ever prove it, so it keeps nothing.
    for (const file of files)
      chain.openElsewhere({
        ...expectedOpening(store.files.get(file.hash)?.body),
        tree: `0x${"ab".repeat(32)}`,
      });
    const decoys = chain.deals.length;
    const dialog = await keepDialog(page);
    await expect(dialog.getByTestId("keep-price")).toHaveText(
      "Every file looks kept already, some by copies someone else paid for. Check those copies before deciding there is nothing to pay.",
      { timeout: 20_000 },
    );
    const press = dialog.getByTestId("keep-press");
    await expect(press).toHaveText("Check those copies");
    await expect(press).toBeEnabled();
    await press.click();
    // The files read back give their trees: none of those deals keeps anything, so the price is shown before paying.
    await expect(dialog.getByTestId("keep-problem")).toHaveText(
      "Some files need keeping after all, so the price changed. Check it, then press Keep again.",
      { timeout: 30_000 },
    );
    await expect(press).toHaveText(`Keep stored for $${quote.price}`);
    expect(chain.sent).toEqual([]);
    await press.click();
    await expect(dialog.getByTestId("keep-done-until")).toHaveText(
      `Kept by the storage network until ${quote.date}.`,
      { timeout: 30_000 },
    );
    // Each file opened exactly once, with its own tree, from this wallet.
    const per = opensPerFile(chain);
    expect(per.size).toBe(files.length);
    expect([...per.values()].every((n) => n === 1)).toBe(true);
    for (const file of files)
      expect(
        chain.opens().find((o) => o.file === `0x${file.hash}`),
      ).toMatchObject(expectedOpening(store.files.get(file.hash)?.body));
    expect(chain.deals).toHaveLength(decoys + files.length);
    expect(chain.balance()).toBe(10_000_000_000n - quote.total);
  });

  test("a file kept elsewhere while the run goes: not sent, and a call of its step still remembered is forgotten", async ({
    page,
  }) => {
    const { chain, store } = await openKept(page, prepared);
    const { files } = quoteFor(chain, listOf(prepared), FIRST_CHOICE);
    const last = files.at(-1);
    if (!last) throw new Error("no files");
    const key = sendKey(`keep:${last.hash}`, WALLET);
    // An earlier press of the last file's step left its approval out in this browser.
    await page.evaluate(
      ({ storageKey, key }) =>
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            [key]: {
              hash: `0x${"7".repeat(64)}`,
              index: 0,
              total: 2,
              chainId: 31337,
              at: Date.now(),
              from: key.split(":").at(-1),
              nonce: 0,
            },
          }),
        ),
      { storageKey: PENDING_KEY, key },
    );
    // While the first file lands, someone else keeps the last one.
    let elsewhere = false;
    chain.whenLanded = (call) => {
      if (!elsewhere && call.name === "open") {
        elsewhere = true;
        chain.openElsewhere(expectedOpening(store.files.get(last.hash)?.body));
      }
    };
    const dialog = await keepDialog(page);
    const press = dialog.getByTestId("keep-press");
    await expect(press).toBeEnabled({ timeout: 20_000 });
    await press.click();
    await expect(dialog.getByTestId("keep-done")).toContainText(
      `${files.length - 1} files paid for now. 1 file was already kept and not paid for again.`,
      { timeout: 30_000 },
    );
    expect(opensPerFile(chain).has(`0x${last.hash}`)).toBe(false);
    const left = await page.evaluate(
      (storageKey) => localStorage.getItem(storageKey),
      PENDING_KEY,
    );
    expect(left === null || !left.includes(`keep:${last.hash}`)).toBe(true);
  });

  test("a read that fails at the press: one alert, and focus on Try again", async ({
    page,
  }) => {
    const { chain } = await openKept(page, prepared);
    const dialog = await keepDialog(page);
    const press = dialog.getByTestId("keep-press");
    await expect(press).toBeEnabled({ timeout: 20_000 });
    chain.logsDown = true;
    await press.focus();
    await page.keyboard.press("Enter");
    const retry = dialog.getByTestId("keep-retry");
    await expect(retry).toBeFocused({ timeout: 20_000 });
    await page.waitForTimeout(1_500);
    await expect(alerts(dialog)).toHaveCount(1);
    await expect(alerts(dialog)).toHaveText(
      "Couldn't read what keeping this video costs. Nothing was sent. Try again.",
    );
    expect(chain.sent).toEqual([]);
    // Try again with the node back: the price returns, with no alert left over.
    chain.logsDown = false;
    await page.keyboard.press("Enter");
    await expect(press).toBeEnabled({ timeout: 20_000 });
    await expect(alerts(dialog)).toHaveCount(0);
  });

  test("closed while the wallet still has its request: reopened, the press says so instead of doing nothing", async ({
    page,
  }) => {
    const { chain } = await openKept(page, prepared);
    chain.neverLands = true;
    const dialog = await keepDialog(page);
    const press = dialog.getByTestId("keep-press");
    await expect(press).toBeEnabled({ timeout: 20_000 });
    await press.click();
    await expect(dialog.getByTestId("keep-status")).toContainText(
      "confirm in your wallet",
      { timeout: 30_000 },
    );
    // The status shows before the wallet's request reaches the stand-in: take the baseline once it has (the approval).
    await expect.poll(() => chain.sent.length).toBe(1);
    const sentAtClose = chain.sent.length;
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await keepDialog(page);
    await expect(dialog.getByTestId("keep-status")).toHaveText(
      "Your wallet still has an earlier request from this video open. Answer it or turn it down in your wallet, then press Keep again.",
    );
    await expect(press).toHaveAttribute("aria-disabled", "true");
    // A press kept focusable but busy: the click is allowed to reach it, and it sends nothing.
    await press.click({ force: true });
    await page.waitForTimeout(1_000);
    expect(chain.sent).toHaveLength(sentAtClose);
    // The wallet's call lands: the earlier run ends, and the dialog can be used again, read afresh.
    chain.neverLands = false;
    chain.landWaiting();
    await expect(press).toBeEnabled({ timeout: 20_000 });
    await expect(press).not.toHaveAttribute("aria-disabled", "true");
    await expect(dialog.getByTestId("keep-status")).toHaveText("");
  });

  test("on a phone, every button under the author's post stays on screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openKept(page, prepared);
    const keep = page.getByTestId("social-keep-stored");
    await expect(keep).toBeVisible({ timeout: 20_000 });
    const row = keep.locator("xpath=..");
    const rowBox = await row.boundingBox();
    expect(rowBox).not.toBeNull();
    // Each button's own box (the larger tap area around its icon may reach past it) is inside the row, and the row is
    // inside the screen: the last button, Delete, is not pushed off the edge.
    const buttons = await row.getByRole("button").all();
    expect(buttons.length).toBeGreaterThan(5);
    for (const button of buttons) {
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      if (box && rowBox) {
        expect(box.x + box.width).toBeLessThanOrEqual(
          rowBox.x + rowBox.width + 1,
        );
        expect(box.x + box.width).toBeLessThanOrEqual(360);
      }
    }
  });
});
