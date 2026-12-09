import { expect, type Locator, test } from "@playwright/test";

import {
  expectedOpening,
  keepDialog,
  keptLine,
  openKept,
  quoteFor,
  showLine,
  WALLET,
} from "./keep-page";
import { listOf, type Prepared, prepareVideoPost } from "./video-page";
import { keepDate } from "../../src/features/storage/lib/keep-copy.ts";
import type { FakeStorageChain } from "../helpers/fake-storage-chain";

/**
 * What goes wrong while keeping a posted video stored, and the way back, against a stand-in for the storage network and
 * the wallet: a step refused part-way, finished later without paying for any file twice (deals opened elsewhere
 * meanwhile included); the server's copy not the one posted; a copy lost later; and reads of the chain that failed or
 * could not be finished, which never claim anything.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); anywhere else it skips. One video is
 * posted through the composer once and seeded into each page.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

/** One copy, one month: the dialog's own first choice. */
const FIRST_CHOICE = { months: 1, copies: 2 };

/** How many `open` calls the wallet sent for each file. */
function opensPerFile(chain: FakeStorageChain): Map<string, number> {
  const per = new Map<string, number>();
  for (const open of chain.opens())
    per.set(open.file, (per.get(open.file) ?? 0) + 1);
  return per;
}

/** The person says no in their wallet to the open of the third file (once): the first two are kept. */
function refuseThirdOpen(chain: FakeStorageChain) {
  let refused = false;
  chain.whenLanded = (call) => {
    if (!refused && call.name === "approve" && chain.opens().length === 2) {
      refused = true;
      chain.rejectNextSend();
    }
  };
}

/** Press Keep; the run stops at the third file with what is kept listed, and Finish offered. */
async function stopAtThird(dialog: Locator, total: number, date: string) {
  await dialog.getByTestId("keep-press").click();
  // Two files are kept: "nothing was sent" would not be true.
  await expect(dialog.getByTestId("keep-problem")).toHaveText(
    "You said no in your wallet. Nothing more was sent: the files listed are kept, and Finish keeps the rest.",
    { timeout: 30_000 },
  );
  await expect(
    dialog.getByTestId("keep-kept-so-far").getByRole("listitem"),
  ).toHaveText([
    `File 1 of ${total}: kept until ${date}`,
    `File 2 of ${total}: kept until ${date}`,
  ]);
  await expect(dialog.getByTestId("keep-left")).toHaveText(
    `${total - 2} files are not kept yet. Press Finish to keep them: files already kept are not paid for again.`,
  );
  const finish = dialog.getByTestId("keep-press");
  await expect(finish).toHaveText("Finish keeping");
  await expect(finish).toBeEnabled();
  return finish;
}

test.describe("keeping a posted video stored, when something goes wrong", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.describe.configure({ mode: "default" });
  test.setTimeout(90_000);
  let prepared: Prepared;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    prepared = await prepareVideoPost(browser);
  });

  test("a step refused part-way: the kept files are listed, and Finish keeps the rest without paying twice", async ({
    page,
  }) => {
    const { chain } = await openKept(page, prepared);
    const { files, quote } = quoteFor(chain, listOf(prepared), FIRST_CHOICE);
    refuseThirdOpen(chain);
    const dialog = await keepDialog(page);
    await expect(dialog.getByTestId("keep-price")).toContainText(
      `$${quote.price}`,
    );
    const finish = await stopAtThird(dialog, files.length, quote.date);
    expect(chain.opens()).toHaveLength(2);

    await finish.click();
    await expect(dialog.getByTestId("keep-done-until")).toHaveText(
      `Kept by the storage network until ${quote.date}.`,
      { timeout: 30_000 },
    );
    // Every file has exactly one deal, and the dollars paid are the price shown, once.
    const per = opensPerFile(chain);
    expect([...per.keys()].sort()).toEqual(
      files.map((f) => `0x${f.hash}`).sort(),
    );
    expect([...per.values()].every((n) => n === 1)).toBe(true);
    expect(chain.deals).toHaveLength(files.length);
    expect(chain.balance()).toBe(10_000_000_000n - quote.total);
  });

  test("deals opened elsewhere meanwhile, before Finish and while it runs, are not paid for again", async ({
    page,
  }) => {
    const { chain, store } = await openKept(page, prepared);
    const { files, quote } = quoteFor(chain, listOf(prepared), FIRST_CHOICE);
    const opening = (at: number) =>
      expectedOpening(store.files.get(files[at].hash)?.body);
    refuseThirdOpen(chain);
    const dialog = await keepDialog(page);
    const finish = await stopAtThird(dialog, files.length, quote.date);

    // The fourth file is kept from another device before Finish; the sixth while Finish runs (once the third lands).
    chain.openElsewhere(opening(3));
    let elsewhere = false;
    chain.whenLanded = (call) => {
      if (!elsewhere && call.name === "open") {
        elsewhere = true;
        chain.openElsewhere(opening(5));
      }
    };
    await finish.click();
    await expect(dialog.getByTestId("keep-done-until")).toHaveText(
      `Kept by the storage network until ${quote.date}.`,
      { timeout: 30_000 },
    );
    await expect(dialog.getByTestId("keep-done")).toContainText(
      `${files.length - 2} files paid for now. 1 file was already kept and not paid for again.`,
    );
    // Neither file kept elsewhere was sent from this wallet; every other file was, once.
    const per = opensPerFile(chain);
    expect(per.has(opening(3).file)).toBe(false);
    expect(per.has(opening(5).file)).toBe(false);
    expect(per.size).toBe(files.length - 2);
    expect([...per.values()].every((n) => n === 1)).toBe(true);
    const paidFor = quote.files
      .filter((_, at) => at !== 3 && at !== 5)
      .reduce((sum, file) => sum + file.cost, 0n);
    expect(chain.balance()).toBe(10_000_000_000n - paidFor);
  });

  test("the server's copy differs from the one posted: nothing is sent", async ({
    page,
  }) => {
    const { chain, store } = await openKept(page, prepared);
    const { files } = quoteFor(chain, listOf(prepared), FIRST_CHOICE);
    // The biggest file (a pack), served with one byte changed.
    const biggest = [...files].sort((a, b) => b.bytes - a.bytes)[0];
    store.changeOneByte(biggest.hash);
    const dialog = await keepDialog(page);
    await dialog.getByTestId("keep-press").click();
    await expect(dialog.getByTestId("keep-problem")).toHaveText(
      "The server's copy of this video is not the one that was posted, so nothing was paid. Try again later.",
      { timeout: 30_000 },
    );
    expect(chain.sent).toEqual([]);
  });

  test("a copy lost later: the line under the post says so, from the chain", async ({
    page,
  }) => {
    const { chain, store } = await openKept(page, prepared);
    const { files } = quoteFor(chain, listOf(prepared), FIRST_CHOICE);
    // Kept already (by this wallet, on another day), every seat taken.
    for (const file of files) {
      const id = chain.openElsewhere(
        expectedOpening(store.files.get(file.hash)?.body),
        { payer: WALLET, seats: 2, periods: 30 },
      );
      chain.fillSeats(id, 2);
    }
    const until = keepDate(
      chain.terms.genesis + (chain.periodNow() + 1 + 30) * chain.terms.period,
    );
    await page.reload();
    await keptLine(
      page,
      `Kept by the storage network until ${until}: 2 copies held now.`,
    );
    // One operator missed its proof: its seat is empty, and the network logged why.
    chain.loseSeat(2, 1);
    await page.reload();
    await keptLine(
      page,
      `Kept by the storage network until ${until}, but a copy was lost: 1 of 2 held now.`,
    );
  });

  test("a read of the chain that failed: no line under the post, and nothing can be pressed", async ({
    page,
  }) => {
    const { chain, store } = await openKept(page, prepared);
    const { files } = quoteFor(chain, listOf(prepared), FIRST_CHOICE);
    for (const file of files)
      chain.fillSeats(
        chain.openElsewhere(expectedOpening(store.files.get(file.hash)?.body)),
        2,
      );
    chain.logsDown = true;
    await page.reload();
    await showLine(page);
    await expect.poll(() => chain.logAsks).toBeGreaterThan(0);
    await page.waitForTimeout(1_500);
    await expect(page.getByTestId("kept-line")).toHaveCount(0);
    const dialog = await keepDialog(page);
    await expect(dialog.getByTestId("keep-read-problem")).toHaveText(
      "Couldn't read what keeping this video costs. Nothing was sent. Try again.",
      { timeout: 20_000 },
    );
    await expect(dialog.getByTestId("keep-press")).toBeDisabled();
    expect(chain.sent).toEqual([]);
  });

  test("a read of the chain that could not be finished: no line, and the dialog says it could not check", async ({
    page,
  }) => {
    // A node far ahead of the network's first block that refuses wide asks: the look back runs out of pages.
    const { chain, store } = await openKept(page, prepared, {
      head: 3_000_000,
    });
    const { files } = quoteFor(chain, listOf(prepared), FIRST_CHOICE);
    for (const file of files)
      chain.fillSeats(
        chain.openElsewhere(expectedOpening(store.files.get(file.hash)?.body)),
        2,
      );
    chain.logsRange = 50_000;
    await page.reload();
    await showLine(page);
    // The line's look back ran through its pages (every Opened log is in the newest one), and claims nothing.
    await expect
      .poll(() => chain.logAsks, { timeout: 20_000 })
      .toBeGreaterThan(40);
    await page.waitForTimeout(1_500);
    await expect(page.getByTestId("kept-line")).toHaveCount(0);
    const dialog = await keepDialog(page);
    await expect(dialog.getByTestId("keep-read-problem")).toHaveText(
      "Couldn't check whether someone already keeps these files, so nothing was sent. Try again.",
      { timeout: 20_000 },
    );
    await expect(dialog.getByTestId("keep-press")).toBeDisabled();
    expect(chain.sent).toEqual([]);
  });
});
