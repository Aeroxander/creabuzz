import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { ACCESS_SALES_ABI } from "@creaton/core/storage/access-sales-abi.generated.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import { expect, type Page, test } from "@playwright/test";

import { expectAccessible } from "../helpers/a11y";
import {
  BUYER,
  bought,
  D,
  installBuyChain,
  installKeyServers,
  lockedPost,
  newBuyModel,
  seedLock,
} from "../helpers/fake-buy-chain";
import { SALES } from "../helpers/fake-sales-chain";
import { key, OTHER_NSEC, open, ORIGIN } from "./video-page";

/**
 * Buying a locked video (and a gift, and the library), against the core's model of the sales contract and its dollar and three
 * key servers that ask it: the lock note's one button, the sheet that shows the price and who gets what before anything is
 * paid, one wallet confirm, the key request after it, and what a price that moved does.
 *
 * It needs the sales build of `scripts/web-pot-mock-e2e.sh` (`ONLY=sell`, `E2E_SELL_BUILD=1`, which names the key servers);
 * anywhere else it skips. The video's own pictures are invented bytes (the player's playback of a bought video is step 14).
 */
const SELL_BUILD = process.env.E2E_SELL_BUILD === "1";

const ITEM = 0;

/** What the wallet was asked to send to the sales contract and the dollar, decoded. */
const calls = (chain: { sent: { to: string; data: string }[] }) =>
  chain.sent.map((tx) =>
    decodeCall(
      tx.to.toLowerCase() === SALES ? ACCESS_SALES_ABI : PLAY_DOLLAR_ABI,
      tx.data,
    ),
  );

async function lockedPage(
  page: Page,
  options: {
    /** Put the post's lock in the buyer's library (a first-time buyer has none). */
    seed?: boolean;
    patch?: Parameters<typeof newBuyModel>[0];
  } = {},
) {
  const model = newBuyModel(options.patch);
  const chain = await installBuyChain(page, model);
  const post = await lockedPost(ITEM, key("5a".repeat(32)), ORIGIN);
  if (options.seed !== false) await seedLock(page, BUYER, post.lock);
  const { store } = await open(page, {
    files: post.files,
    extra: [post.event],
    ownNode: true,
    nsec: OTHER_NSEC,
  });
  // After the page's own routes, which answer anything they do not know: the latest route is asked first.
  const servers = await installKeyServers(page, model, ITEM);
  return { model, chain, servers, store };
}

test.describe("buying a locked video", () => {
  test.skip(
    !SELL_BUILD,
    "needs the sales build of scripts/web-pot-mock-e2e.sh",
  );
  test.setTimeout(90_000);

  test("a locked video for sale: one button with the price, the sheet shows what is paid and to whom, one confirm, then the key is asked for", async ({
    page,
  }) => {
    const { model, chain, servers } = await lockedPage(page);
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    const buy = shown.getByTestId("post-video-buy");
    await expect(buy).toHaveText("Watch for 4.00 dollars", { timeout: 60_000 });
    // Nothing was paid, and no key was asked for: this person owns nothing.
    expect(chain.sent).toEqual([]);

    // By keyboard: Enter opens the sheet, Escape closes it with nothing sent and the focus back on the button.
    await buy.focus();
    await page.keyboard.press("Enter");
    const sheet = page.getByTestId("buy-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("buy-split")).toContainText("3.80");
    await expect(sheet.getByTestId("buy-split")).toContainText("0.20");
    await expect(sheet.getByTestId("buy-wallet")).toContainText("100");
    await expectAccessible(page, "The buy sheet");
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(buy).toBeFocused();
    expect(chain.sent).toEqual([]);

    await page.keyboard.press("Space");
    await expect(sheet).toBeVisible();
    await sheet.getByTestId("pot-dialog-confirm").click();
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });

    // One approval of the price and one buy, in that order, with the price as the most that may be taken.
    const sent = calls(chain);
    expect(sent.map((c) => c?.name)).toEqual(["approve", "buyItem"]);
    expect(sent[0]?.args[1]).toBe(4n * D);
    const buyArgs = sent[1]?.args as unknown[];
    expect(buyArgs[1]).toBe(BigInt(ITEM));
    expect(String(buyArgs[2]).toLowerCase()).toBe(BUYER);
    expect(buyArgs[3]).toBe(4n * D);
    expect(model.state.owned.get(BUYER)?.has(ITEM)).toBe(true);

    // The key is asked for, by the buyer, after the purchase and not before it.
    await expect
      .poll(() => servers.log.length, { timeout: 30_000 })
      .toBeGreaterThan(0);
    expect(servers.log[0].request.buyer).toBe(BUYER);
  });

  test("a first-time buyer whose device holds no lock for the post is offered no purchase: it says nobody was charged, and nothing is sent", async ({
    page,
  }) => {
    const { chain, servers } = await lockedPage(page, { seed: false });
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    // The key desk answers a known account with no lock on hand "not found" (never "for sale"), so the note is the refusal's own words.
    const note = shown.getByTestId("post-video-private-words");
    await expect(note).toBeVisible({ timeout: 60_000 });
    await expect(note).toContainText("was not found");
    await expect(note).toContainText("not charged");
    await expect(shown.getByTestId("post-video-buy")).toHaveCount(0);
    // The whole note, not only the button, never promises a key that cannot come, and offers no Try again that cannot work.
    await expect(shown.getByTestId("post-video-private-retry")).toHaveCount(0);
    await expect(shown).not.toContainText("on its way");
    await expectAccessible(page, "A locked video with no lock on hand");
    expect(chain.sent).toEqual([]);
    expect(servers.log).toEqual([]);
  });

  test("the price of the dollar could not be read: the note says so and offers Try again, never a dead button, and focus lands on Buy when it works", async ({
    page,
  }) => {
    const { chain } = await lockedPage(page);
    let failing = true;
    const answer = chain.nodeHook;
    chain.nodeHook = (method, params) => {
      if (failing && method === "eth_call") {
        const tx = params[0] as { to: string; data: string };
        if (
          tx.to.toLowerCase() === SALES &&
          decodeCall(ACCESS_SALES_ABI, tx.data)?.name === "quote"
        )
          return { error: { code: -32000, message: "node down" } };
      }
      return answer?.(method, params);
    };
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    const unread = shown.getByTestId("post-video-buy-unread");
    await expect(unread).toBeVisible({ timeout: 60_000 });
    await expect(unread).toContainText("Nothing was taken");
    await expect(shown.getByTestId("post-video-buy")).toHaveCount(0);
    failing = false;
    await unread.getByRole("button", { name: "Try again" }).click();
    const buy = shown.getByTestId("post-video-buy");
    await expect(buy).toBeEnabled({ timeout: 30_000 });
    await expect(buy).toBeFocused();
    expect(chain.sent).toEqual([]);
  });

  test("the sheet says where the creator's share goes, and until when a subscription or a gift runs", async ({
    page,
  }) => {
    const { model } = await lockedPage(page);
    const buy = page.getByTestId("post-video").getByTestId("post-video-buy");
    await expect(buy).toBeVisible({ timeout: 60_000 });
    await buy.click();
    const sheet = page.getByTestId("buy-sheet");
    // By default sales go into the project's pot, so the creator is not said to receive them directly.
    await expect(sheet.getByTestId("buy-split")).toContainText("into its pot");
    await sheet.getByTestId("buy-option-subscribe").check();
    await expect(sheet.getByTestId("buy-until")).toContainText(
      "You can watch until",
    );
    await sheet.getByTestId("buy-gift-toggle").check();
    await sheet.getByTestId("buy-option-months").check();
    await sheet.getByTestId("buy-gift-address").fill(FRIEND);
    await sheet.getByTestId("buy-gift-months").selectOption("3");
    await expect(sheet.getByTestId("buy-until")).toContainText(
      "They can watch until",
    );
    // A runner who chose an address for the creator's side: the row says so.
    model.state.payout = {
      to: "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
      setBy: "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
      counts: true,
    };
    await page.keyboard.press("Escape");
    await buy.click();
    await expect(sheet.getByTestId("buy-split")).toContainText(
      "to their chosen address",
    );
  });

  test("the gift picker offers only the months that fit inside a year of the receiver's paid time", async ({
    page,
  }) => {
    const now = Math.floor(Date.now() / 1000);
    const { model } = await lockedPage(page, {
      patch: (state) =>
        state.subs.set(FRIEND, {
          paidUntil: now + 100 * 86_400,
          maxPrice: 8n * D,
          renewing: false,
        }),
    });
    expect(model.state.subs.get(FRIEND)?.paidUntil).toBeGreaterThan(now);
    const buy = page.getByTestId("post-video").getByTestId("post-video-buy");
    await expect(buy).toBeVisible({ timeout: 60_000 });
    await buy.click();
    const sheet = page.getByTestId("buy-sheet");
    await sheet.getByTestId("buy-gift-toggle").check();
    await sheet.getByTestId("buy-option-months").check();
    await sheet.getByTestId("buy-gift-address").fill(FRIEND);
    await expect(sheet.getByTestId("buy-gift-note")).toHaveCount(0, {
      timeout: 30_000,
    });
    // 100 days are paid, so 265 days of room is eight whole months, and nine is not offered.
    await expect(
      sheet.getByTestId("buy-gift-months").locator("option"),
    ).toHaveCount(8);
  });

  test("a subscription with a rise waiting says it renews at today's price only; one with an allowance already given asks the wallet for nothing more", async ({
    page,
  }) => {
    const now = Math.floor(Date.now() / 1000);
    const { chain } = await lockedPage(page, {
      patch: (state) => {
        state.terms = {
          price: 8n * D,
          pending: 12n * D,
          pendingAt: now + 2 * 86_400,
        };
        state.allowances.set(BUYER, 96n * D);
      },
    });
    const buy = page.getByTestId("post-video").getByTestId("post-video-buy");
    await expect(buy).toBeVisible({ timeout: 60_000 });
    await buy.click();
    const sheet = page.getByTestId("buy-sheet");
    await sheet.getByTestId("buy-option-subscribe").check();
    await expect(sheet.getByTestId("buy-rise")).toContainText(
      "will not renew unless you agree",
    );
    await expect(sheet.getByTestId("buy-rise")).toContainText(
      "Keep my subscription",
    );
    // Twelve months are allowed already: the sheet says so and the wallet is asked for the subscription alone.
    await expect(sheet.getByTestId("buy-approval")).toContainText(
      "already let",
    );
    await sheet.getByTestId("pot-dialog-confirm").click();
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });
    expect(calls(chain).map((c) => c?.name)).toEqual(["subscribe"]);
  });

  test("the price moved after the sheet was drawn: it says so, and nothing is sent", async ({
    page,
  }) => {
    const { model, chain } = await lockedPage(page);
    const buy = page.getByTestId("post-video").getByTestId("post-video-buy");
    await expect(buy).toBeVisible({ timeout: 60_000 });
    await buy.click();
    const sheet = page.getByTestId("buy-sheet");
    await expect(sheet.getByTestId("buy-split")).toBeVisible();
    // The creator raises the price while the sheet is open.
    model.state.items[ITEM].price = 9n * D;
    await sheet.getByTestId("pot-dialog-confirm").click();
    await expect(sheet.getByTestId("pot-dialog-problem")).toContainText(
      /price/i,
    );
    expect(chain.sent).toEqual([]);
    await expect(page.getByTestId("buy-sheet")).toBeVisible();
  });

  test("subscribing approves a year of the price, not one month, so the first renewal is not refused", async ({
    page,
  }) => {
    const { model, chain } = await lockedPage(page);
    const buy = page.getByTestId("post-video").getByTestId("post-video-buy");
    await expect(buy).toBeVisible({ timeout: 60_000 });
    await buy.click();
    const sheet = page.getByTestId("buy-sheet");
    await sheet.getByTestId("buy-option-subscribe").check();
    // Up to twelve months can be taken before it is next looked at; the sheet says what it asks the wallet to allow.
    await expect(sheet.getByTestId("buy-approval")).toContainText("96");
    await sheet.getByTestId("pot-dialog-confirm").click();
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });
    const sent = calls(chain);
    expect(sent.map((c) => c?.name)).toEqual(["approve", "subscribe"]);
    expect(sent[0]?.args[1]).toBe(8n * D * 12n);
    expect((sent[1]?.args as unknown[])[1]).toBe(8n * D);
    expect(model.state.subs.get(BUYER)?.renewing).toBe(true);
  });

  test("a gift: to another address for a chosen number of months, with the most that is paid a month", async ({
    page,
  }) => {
    const { model, chain } = await lockedPage(page);
    const buy = page.getByTestId("post-video").getByTestId("post-video-buy");
    await expect(buy).toBeVisible({ timeout: 60_000 });
    await buy.click();
    const sheet = page.getByTestId("buy-sheet");
    await sheet.getByTestId("buy-gift-toggle").check();
    // Nobody is named yet: the press is held back, and says why.
    await expect(sheet.getByTestId("pot-dialog-confirm")).toBeDisabled();
    await sheet.getByTestId("buy-option-months").check();
    await sheet.getByTestId("buy-gift-address").fill(FRIEND);
    await sheet.getByTestId("buy-gift-months").selectOption("3");
    await expectAccessible(page, "The buy sheet, as a gift");
    await sheet.getByTestId("pot-dialog-confirm").click();
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });
    const sent = calls(chain);
    expect(sent.map((c) => c?.name)).toEqual(["approve", "giftMonths"]);
    expect(sent[0]?.args[1]).toBe(3n * 8n * D);
    const gift = sent[1]?.args as unknown[];
    expect(String(gift[1]).toLowerCase()).toBe(FRIEND);
    expect(gift[2]).toBe(3n);
    expect(gift[3]).toBe(8n * D);
    // The friend has the paid time; the buyer has nothing of their own to watch.
    expect(model.state.subs.get(FRIEND)?.paidUntil).toBeGreaterThan(
      Math.floor(Date.now() / 1000),
    );
    expect(model.state.owned.get(BUYER)?.has(ITEM) ?? false).toBe(false);
  });
});

const FRIEND = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";

test.describe("the library", () => {
  test.skip(
    !SELL_BUILD,
    "needs the sales build of scripts/web-pot-mock-e2e.sh",
  );
  test.setTimeout(90_000);

  async function libraryPage(page: Page) {
    const now = Math.floor(Date.now() / 1000);
    const model = newBuyModel((state) => {
      state.subs.set(BUYER, {
        paidUntil: now + 10 * 86_400,
        maxPrice: 8n * D,
        renewing: true,
      });
      state.owned.set(BUYER, new Set([1]));
    });
    const chain = await installBuyChain(page, model);
    bought(chain, "subscribed", BUYER);
    bought(chain, "item", BUYER, 1);
    await open(page, { ownNode: true, nsec: OTHER_NSEC });
    await page.goto("/portfolio");
    const library = page.getByTestId("library");
    await expect(library.getByTestId("subscription-card")).toBeVisible({
      timeout: 60_000,
    });
    return { model, chain, library };
  }

  test("lists what is held and until when, and cancelling the subscription is one confirm that sends nothing else", async ({
    page,
  }) => {
    const { model, chain, library } = await libraryPage(page);
    const card = library.getByTestId("subscription-card");
    await expect(card.getByTestId("subscription-line")).toContainText(
      "Renews on",
    );
    await expect(card.getByTestId("subscription-line")).toContainText(
      "8.00 dollars",
    );
    await expect(library).toContainText("Post 2");
    await expectAccessible(page, "The library");
    expect(chain.sent).toEqual([]);

    const cancel = card.getByTestId("subscription-cancel");
    await cancel.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("subscription-cancel-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    expect(calls(chain).map((c) => c?.name)).toEqual(["cancel"]);
    expect(model.state.subs.get(BUYER)?.renewing).toBe(false);
    await expect(card.getByTestId("subscription-line")).toContainText(
      "Ends on",
    );
    // What was pressed is gone: the focus is on something that is still there (the card's heading), not lost on the page.
    await expect(card.getByTestId("subscription-keep")).toBeVisible();
    await expect(
      card.getByRole("heading", { name: /^Subscription/ }),
    ).toBeFocused();

    // Keeping it again agrees to the price once more, with a year of it allowed.
    await card.getByTestId("subscription-keep").click();
    const keep = page.getByTestId("subscription-keep-dialog");
    await keep.getByTestId("pot-dialog-confirm").click();
    await expect(keep).toHaveCount(0, { timeout: 30_000 });
    expect(calls(chain).map((c) => c?.name)).toEqual([
      "cancel",
      "approve",
      "resume",
    ]);
    expect(model.state.subs.get(BUYER)?.renewing).toBe(true);
    await expect(card.getByTestId("subscription-line")).toContainText(
      "Renews on",
    );
    await expect(
      card.getByRole("heading", { name: /^Subscription/ }),
    ).toBeFocused();
  });
});
