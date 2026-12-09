import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import { expect, type Page, test } from "@playwright/test";

import { expectAccessible } from "../helpers/a11y";
import { installFakeStorageChain } from "../helpers/fake-storage-chain";
import { expectedOpening, keptLine, quoteFor, WALLET } from "./keep-page";
import { CLIP, listOf, myPosts, open, pickVideo } from "./video-page";

/**
 * Keeping a posted video stored by the storage network, from the web composer, against a stand-in for the network and the
 * wallet (`fake-storage-chain.ts`) and a stubbed server: the offer right after posting, the price in plain dollars before
 * anything is sent, one deal per file (approve its cost, then open it with the opening worked out from the server's own
 * copy), and then the line under the post, read from the chain.
 *
 * The pot build of `scripts/web-pot-mock-e2e.sh` names a storage network (`E2E_POT_BUILD=1`); its plain build names
 * none, and nothing about keeping shows there (`E2E_POT_BUILD=0`). What goes wrong part-way is in
 * `keep-stored-recovery.spec.ts`.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

test.setTimeout(180_000);

/**
 * Records each CSS animation that starts in the keep dialog or its backdrop, with how long it runs in milliseconds:
 * `window.__keepAnimations`. With less motion asked for, the app cuts every animation to a hundredth of a millisecond.
 */
function recordAnimations() {
  const seen: number[] = [];
  (window as unknown as { __keepAnimations: number[] }).__keepAnimations = seen;
  document.addEventListener(
    "animationstart",
    (event) => {
      const target = event.target as Element;
      if (
        target.closest?.('[data-testid="keep-dialog"]') ||
        String(target.className).includes("bg-black/60")
      ) {
        const duration = getComputedStyle(target).animationDuration;
        const ms =
          Number.parseFloat(duration) * (duration.endsWith("ms") ? 1 : 1000);
        seen.push(ms);
      }
    },
    true,
  );
}
const animations = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __keepAnimations: number[] }).__keepAnimations,
  );

/** Records every text the dialog's polite status line shows: `window.__keepStatus`. */
const recordStatus = (page: Page) =>
  page.evaluate(() => {
    const status = document.querySelector('[data-testid="keep-status"]');
    const seen: string[] = [];
    (window as unknown as { __keepStatus: string[] }).__keepStatus = seen;
    if (!status) return;
    new MutationObserver(() => {
      const text = status.textContent ?? "";
      if (text && seen.at(-1) !== text) seen.push(text);
    }).observe(status, { subtree: true, childList: true, characterData: true });
  });
const statusTexts = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __keepStatus: string[] }).__keepStatus,
  );

/** Posts a clip from the composer; returns the post's files as the store holds them. */
async function postVideo(page: Page, ownNode: boolean) {
  const { relay, store, composer } = await open(page, { ownNode });
  await composer.getByTestId("social-composer-input").fill("A video to keep");
  await pickVideo(page, CLIP);
  await expect(composer.getByRole("status").first()).toHaveText(
    "Your video is ready.",
    { timeout: 150_000 },
  );
  await composer.getByTestId("social-composer-submit").click();
  await expect.poll(() => myPosts(relay).length).toBe(1);
  return {
    composer,
    store,
    prepared: { event: myPosts(relay)[0], files: [...store.files.values()] },
  };
}

test("a posted video is kept stored: the price first, one deal per file from the server's copy, then the Kept line", async ({
  page,
}) => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  const chain = await installFakeStorageChain(page, {
    wallet: { account: WALLET, connected: true },
  });
  await page.addInitScript(recordAnimations);
  const { composer, store, prepared } = await postVideo(page, true);
  const { files, quote } = quoteFor(chain, listOf(prepared), {
    months: 3,
    copies: 2,
  });
  // The clip is a list, two sizes and the sound (an index and a pack each), and a poster.
  expect(files.length).toBeGreaterThanOrEqual(4);
  expect(files.every((f) => store.files.has(f.hash))).toBe(true);

  // Right after posting: the offer, and the dialog it opens.
  const offer = composer.getByTestId("social-composer-keep-offer");
  await expect(offer).toBeVisible();
  const offerPress = offer.getByRole("button", { name: "Keep it stored" });
  await offerPress.click();
  const dialog = page.getByTestId("keep-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading")).toHaveText(
    "Keep this video stored",
  );
  // It opens with its motion when less motion is not asked for (so the check with less motion below is not empty by luck).
  await expect
    .poll(() => animations(page).then((a) => Math.max(0, ...a)))
    .toBeGreaterThan(100);

  // The price for the first choice shows, and a while later still nothing has been sent or read back: only a press does.
  await expect(dialog.getByTestId("keep-price")).toContainText(
    "Keeping it costs $",
  );
  const readsShown = store.reads.length;
  await page.waitForTimeout(1_500);
  expect(chain.sent, "nothing is sent before the press").toEqual([]);
  expect(store.reads.length).toBe(readsShown);

  // The choices, then the price in dollars with its end date.
  await dialog.getByLabel("3 months").check();
  await dialog.getByLabel("2 copies").check();
  await expect(dialog.getByTestId("keep-price")).toHaveText(
    `Keeping it costs $${quote.price} in play dollars. It stays kept until ${quote.date}.`,
  );
  await expect(dialog.getByTestId("keep-file-count")).toHaveText(
    `This video is ${files.length} files.`,
  );
  // Before anything is sent: the wallet asks twice for each file.
  await expect(dialog.getByTestId("keep-wallet-asks")).toHaveText(
    `Your wallet asks twice for each file, ${files.length * 2} times in all: once to let the storage network take that file's share of the price, then once to keep it.`,
  );
  const press = dialog.getByTestId("keep-press");
  await expect(press).toHaveText(`Keep stored for $${quote.price}`);
  await expect(press).toBeEnabled();
  expect(chain.sent).toEqual([]);

  // One press: every file read back from the server, then one deal per file, each step said politely.
  await recordStatus(page);
  await expect(dialog.getByTestId("keep-status")).toHaveAttribute(
    "aria-live",
    "polite",
  );
  await press.click();
  await expect(dialog.getByTestId("keep-done-until")).toHaveText(
    `Kept by the storage network until ${quote.date}.`,
    { timeout: 30_000 },
  );
  await expect(dialog.getByTestId("keep-done")).toContainText(
    `${files.length} files paid for now.`,
  );
  const said = await statusTexts(page);
  const n = files.length;
  expect(said).toContain(
    `Checking the video's files on the server (${n} of ${n})`,
  );
  for (let i = 1; i <= n; i += 1)
    expect(said).toContain(`Keeping file ${i} of ${n}: confirm in your wallet`);

  // Exactly two calls per file: approve that file's cost to the network, then open its deal.
  expect(chain.sent).toHaveLength(2 * n);
  for (const [at, file] of quote.files.entries()) {
    const approve = chain.sent[2 * at];
    expect(approve.to).toBe(chain.dollar);
    const approved = decodeCall(PLAY_DOLLAR_ABI, approve.data);
    expect(approved?.name).toBe("approve");
    expect(approved?.args).toEqual([chain.network, file.cost]);
    expect(chain.sent[2 * at + 1].to).toBe(chain.network);
  }
  // Each open names the file, its tree and its length exactly as Node works them out from the store's own bytes, with
  // the terms the price was shown for; every file of the list has exactly one.
  const opens = chain.opens();
  expect(opens.map((o) => o.file).sort()).toEqual(
    files.map((f) => `0x${f.hash}`).sort(),
  );
  for (const file of quote.files) {
    const sent = opens.find((o) => o.file === `0x${file.part.hash}`);
    expect(sent).toMatchObject(
      expectedOpening(store.files.get(file.part.hash)?.body),
    );
    expect(sent).toMatchObject({
      seats: 2,
      periods: file.terms.periods,
      price: file.terms.price,
    });
  }
  expect(chain.balance()).toBe(10_000_000_000n - quote.total);

  // Closed: focus goes back to the press that opened it.
  await dialog.getByTestId("keep-close").click();
  await expect(dialog).toHaveCount(0);
  await expect(offerPress).toBeFocused();

  // Under the post, for everyone, from the chain: paid for, but no operator holds a copy yet, so not "Kept".
  await keptLine(
    page,
    `Paid to be kept by the storage network until ${quote.date}; no copy is held yet.`,
  );
  // Operators take every seat; read again later, the line says so.
  for (let id = 0; id < chain.deals.length; id += 1) chain.fillSeats(id, 2);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await keptLine(
    page,
    `Kept by the storage network until ${quote.date}: 2 copies held now.`,
  );

  // The author's button on the post: every file is already kept, there is nothing to pay, and nothing is sent.
  const sentBefore = chain.sent.length;
  const button = page.getByTestId("social-keep-stored");
  await button.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("keep-price")).toHaveText(
    `Every file of this video is already kept, until ${quote.date} at least. There is nothing to pay.`,
  );
  await expect(
    dialog.getByTestId("keep-kept-before").getByRole("listitem"),
  ).toHaveCount(n);
  await expect(dialog.getByTestId("keep-press")).toBeDisabled();
  await page.waitForTimeout(500);
  expect(chain.sent).toHaveLength(sentBefore);
  // With less motion asked for, nothing in the dialog moves: no animation runs for more than a hundredth of a millisecond.
  const ran = await animations(page);
  expect(ran.filter((ms) => ms > 0.01)).toEqual([]);
  await expectAccessible(page, "the keep dialog");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("a build that names no storage network shows nothing about keeping a posted video", async ({
  page,
}) => {
  test.skip(POT_BUILD, "the plain build of scripts/web-pot-mock-e2e.sh");
  const { composer } = await postVideo(page, false);
  const shown = page.getByTestId("post-video");
  await expect(shown).toBeVisible();
  await page.waitForTimeout(1_000);
  await expect(composer.getByTestId("social-composer-keep-offer")).toHaveCount(
    0,
  );
  await expect(page.getByTestId("social-keep-stored")).toHaveCount(0);
  await expect(page.getByTestId("kept-line")).toHaveCount(0);
});
