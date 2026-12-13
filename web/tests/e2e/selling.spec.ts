import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { ACCESS_SALES_ABI } from "@creaton/core/storage/access-sales-abi.generated.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";

import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import { REVERTS } from "../helpers/fake-pot-chain";
import {
  installSalesChain,
  newSalesState,
  SALES,
  type SalesState,
} from "../helpers/fake-sales-chain";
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
 * The creator's Selling card on a project's page, against a stand-in for the pot's network with the sales contract beside it:
 * what it lists, each change as one press in the shared money dialog (one wallet confirm, checked again right before it is
 * sent), the dates a change waits for, and what a project run by two people may do at once.
 *
 * It needs the sales build of `scripts/web-pot-mock-e2e.sh` (`ONLY=sell`, `E2E_SELL_BUILD=1`); anywhere else it skips.
 */
const SELL_BUILD = process.env.E2E_SELL_BUILD === "1";

const FOUNDER_KEY = "e7".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);
const SERVER = pubkeyOf("e8".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");
/** The example's runner: the founder's wallet account. */
const RUNNER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const PAIR = `0x${"9a".repeat(20)}`;
const ZERO = `0x${"0".repeat(40)}`;
const DAY = 86_400;
const D = 1_000_000n;
const ADDRESS = "0x1111111111111111111111111111111111111111";

type Patch = (content: Record<string, unknown>) => void;
const content = (patch?: Patch) =>
  numbersV2Content({ coordinate: COORD, now: now(), patch }) as Record<
    string,
    unknown
  > & { key: string };

const asPair: Patch = (c) => {
  c.runner = { address: PAIR, isPair: true, signers: [RUNNER, OTHER] };
  (c.contracts as Record<string, unknown>).pair = PAIR;
};

/** The pot's own answers (as the runner spec holds them) with the sales contract's beside them. */
async function sellingChain(
  page: Page,
  {
    account = RUNNER,
    state = newSalesState(),
  }: { account?: string; state?: SalesState } = {},
) {
  const chain = await installSalesChain(page, {
    account,
    state,
    answers: {
      supportsInterface: [true],
      doorOpenNow: [true],
      balanceOf: [0n],
      parkedOf: [0n],
      quoteTakeOut: [0n, 0n, 0n],
      pauseGate: [ZERO],
      state: () => [0n, 0n, 0n, 0n, BigInt(now() - DAY), false],
      day: [BigInt(DAY)],
      LINE_DIVISOR: [3n],
      box: [40n * D],
      boxCap: [500n * D],
      ratePpm: [1_000n],
      pendingRatePpm: [0n],
      pendingAt: [0n],
      doorFlag: [true],
      lastCheckIn: [BigInt(now() - 3 * DAY)],
      activeEnd: [BigInt(now() + 11 * DAY)],
      MAX_RATE_PPM: [2_000n],
      unit: [BigInt(7 * DAY)],
      lastSettle: [BigInt(now() - DAY)],
    },
    potPaused: () => false,
  });
  chain.abis.push(ACCESS_SALES_ABI);
  return { chain, state };
}

async function openProject(page: Page, patch?: Patch): Promise<void> {
  const relay = createMockRelay();
  const numbers = content(patch);
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { phase: "building" },
      tags: [["chain-key", numbers.key]],
    }),
  );
  relay.seed(event(39009, SERVER, numbers, [["d", numbers.key]], now() - 60));
  await install(page, relay, FOUNDER_KEY);
  await page.route("**/info", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/nostr+json",
      body: JSON.stringify({
        name: "Mock server",
        investing: false,
        self: SERVER,
      }),
    }),
  );
  await page.goto(projectPath(FOUNDER, "harbor"));
  await expect(page.getByTestId("your-shares")).toBeVisible({
    timeout: 20_000,
  });
}

async function card(page: Page): Promise<Locator> {
  const selling = page.getByTestId("selling-card");
  await expect(selling.getByTestId("selling-posts")).toBeVisible({
    timeout: 20_000,
  });
  return selling;
}

const sales = (chain: { sent: { to: string; data: string }[] }) =>
  chain.sent
    .filter((tx) => tx.to.toLowerCase() === SALES)
    .map((tx) => decodeCall(ACCESS_SALES_ABI, tx.data))
    .filter((call) => call !== null);

test.describe("selling from a project's page", () => {
  test.skip(
    !SELL_BUILD,
    "needs the sales build of scripts/web-pot-mock-e2e.sh",
  );
  test.setTimeout(60_000);

  test("lists the posts, passes, monthly price, payout and earnings, and sends nothing", async ({
    page,
  }) => {
    const { chain } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    await expect(
      selling.getByRole("heading", { name: "Selling" }),
    ).toBeVisible();
    await expect(selling.getByTestId("selling-post-0")).toContainText("Post 1");
    // One of the two posts has a price and is open for sale; the other is not sold on its own.
    await expect(selling.getByTestId("selling-posts-count")).toHaveText(
      "For sale now: 1 of 2 posts.",
    );
    await expect(selling.getByTestId("selling-post-0")).toContainText(
      "4.00 dollars",
    );
    await expect(selling.getByTestId("selling-post-0")).toContainText(
      "Backers pay too",
    );
    await expect(selling.getByTestId("selling-post-1")).toContainText(
      "Backers watch free",
    );
    await expect(selling.getByTestId("selling-pass-soFar")).toContainText(
      "20.00 dollars",
    );
    await expect(selling.getByTestId("selling-pass-forever")).toContainText(
      "Not offered",
    );
    await expect(
      selling.getByTestId("selling-subscription-price"),
    ).toContainText("5.00 dollars");
    await expect(selling.getByTestId("selling-payout-now")).toContainText(
      "pot",
    );
    await expect(selling.getByTestId("selling-earned")).toContainText(
      "4.00 dollars",
    );
    // Four dollars is enough for the pot (at least 1.00): Send now is on.
    await expect(selling.getByTestId("selling-send")).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expectAccessible(page, "Selling card");
    expect(chain.sent).toEqual([]);
  });

  test("a project with no post put up says so and shows no count", async ({
    page,
  }) => {
    await sellingChain(page, { state: newSalesState({ items: [] }) });
    await openProject(page);
    const selling = await card(page);
    await expect(selling.getByTestId("selling-posts-none")).toBeVisible();
    await expect(selling.getByTestId("selling-posts-count")).toHaveCount(0);
    // The way to sell an older private post is said where a creator looks for what they sell.
    await expect(selling.getByTestId("selling-posts-older")).toContainText(
      "Older posts stay for backers only. Selling one makes a new post for it.",
    );
    // Where it is found, in plain words, and not an instruction to press something.
    await expect(selling.getByTestId("selling-posts-older")).toContainText(
      "Find it under your older video.",
    );
    await expect(selling.getByTestId("selling-posts-older")).not.toContainText(
      /press/i,
    );
  });

  test("edit a post by keyboard: the fee table shows before saving, Escape sends nothing and gives focus back, then one send", async ({
    page,
  }) => {
    const { chain, state } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    const edit = selling.getByTestId("selling-post-edit-0");
    await edit.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("edit-post-dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "Edit Post 1" }),
    ).toBeVisible();
    await dialog.getByTestId("edit-post-price").fill("6");
    // 5% to the platform, the rest to the creator, in whole cents.
    const table = dialog.getByTestId("selling-split");
    await expect(table).toBeVisible();
    await expect(table).toContainText("0.30");
    await expect(table).toContainText("5.70");
    await expect(table.getByRole("columnheader").first()).toBeVisible();
    await expectAccessible(page, "Edit post dialog");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(edit).toBeFocused();
    expect(chain.sent).toEqual([]);

    await page.keyboard.press("Space");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("edit-post-price").fill("6");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    expect(sales(chain).map((c) => c?.name)).toEqual(["setItem"]);
    const [call] = sales(chain);
    expect(call?.args.slice(1)).toEqual([0n, 6n * D, 0n]);
    expect(state.items[0].price).toBe(6n * D);
    await expect(selling.getByTestId("selling-post-0")).toContainText(
      "6.00 dollars",
    );
    await expect(edit).toBeFocused();
  });

  test("a price lower than the lowest the contract takes is said in the dialog and nothing is sent", async ({
    page,
  }) => {
    const { chain } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    await selling.getByTestId("selling-post-edit-0").click();
    const dialog = page.getByTestId("edit-post-dialog");
    await dialog.getByTestId("edit-post-price").fill("0.05");
    await expect(dialog.getByTestId("edit-post-price-error")).toContainText(
      "at least 0.10",
    );
    await expect(dialog.getByTestId("edit-post-price")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(dialog.getByTestId("pot-dialog-confirm")).toBeDisabled();
    expect(chain.sent).toEqual([]);
  });

  test("backers watch this free switch changes the flags and keeps the price", async ({
    page,
  }) => {
    const { chain, state } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    await selling.getByTestId("selling-post-edit-0").click();
    const dialog = page.getByTestId("edit-post-dialog");
    const toggle = dialog.getByRole("switch", {
      name: "Backers watch this free",
    });
    await expect(toggle).not.toBeChecked();
    await toggle.press("Space");
    await expect(toggle).toBeChecked();
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    const [call] = sales(chain);
    expect(call?.name).toBe("setItem");
    expect(call?.args.slice(1)).toEqual([0n, 4n * D, 2n]);
    expect(state.items[0].flags).toBe(2);
  });

  test("a post that changed on the network while the dialog was open sends nothing and says so", async ({
    page,
  }) => {
    const { chain, state } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    await selling.getByTestId("selling-post-edit-0").click();
    const dialog = page.getByTestId("edit-post-dialog");
    await dialog.getByTestId("edit-post-price").fill("6");
    state.items[0].price = 5n * D;
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toContainText(
      "changed on the network while you were looking",
    );
    expect(chain.sent).toEqual([]);
  });

  test("a refusal from the contract is said in plain words", async ({
    page,
  }) => {
    const { chain } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    await selling.getByTestId("selling-post-edit-0").click();
    const dialog = page.getByTestId("edit-post-dialog");
    await dialog.getByTestId("edit-post-price").fill("6");
    chain.revertWith("PriceTooLow");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toContainText(
      "The lowest price is",
    );
    await expect(dialog).toBeVisible();
  });

  test("the pass prices: set two, sent in one call", async ({ page }) => {
    const { chain, state } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    const open = selling.getByTestId("selling-passes-change");
    await open.focus();
    await page.keyboard.press("Space");
    const dialog = page.getByTestId("passes-dialog");
    await expect(dialog.getByTestId("pass-price-soFar")).toHaveValue("20.00");
    await dialog.getByTestId("pass-price-soFarPlusYear").fill("40");
    await dialog.getByTestId("pass-price-forever").fill("100");
    await expect(dialog.getByTestId("selling-split")).toBeVisible();
    await expectAccessible(page, "Pass prices dialog");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    const [call] = sales(chain);
    expect(call?.name).toBe("setPassPrices");
    expect(call?.args.slice(1)).toEqual([20n * D, 40n * D, 100n * D]);
    expect(state.passes.forever).toBe(100n * D);
    await expect(open).toBeFocused();
  });

  test("a monthly price rise says it waits 14 days, shows in the waiting list, and can be cancelled", async ({
    page,
  }) => {
    const { chain, state } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    await selling.getByTestId("selling-subscription-change").click();
    const dialog = page.getByTestId("subscription-dialog");
    await dialog.getByTestId("subscription-price").fill("8");
    await expect(dialog.getByTestId("subscription-rise")).toContainText(
      "14 days",
    );
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    expect(state.subscription.pending).toBe(8n * D);
    const rise = selling.getByTestId("selling-pending-rise");
    await expect(rise).toContainText("8.00 dollars");
    await expect(
      selling.getByTestId("selling-subscription-price"),
    ).toContainText("5.00 dollars");

    await rise.getByTestId("selling-pending-rise-cancel").click();
    const keep = page.getByTestId("rise-dialog");
    await expect(keep).toBeVisible();
    await keep.getByTestId("pot-dialog-confirm").click();
    await expect(keep).toHaveCount(0);
    const calls = sales(chain);
    expect(calls.map((c) => c?.name)).toEqual([
      "setSubscription",
      "setSubscription",
    ]);
    expect(calls[1]?.args[1]).toBe(5n * D);
    await expect(rise).toHaveCount(0);
  });

  test("where sales money goes: an address needs a good address and shows the 7 days, and waits until its date", async ({
    page,
  }) => {
    const { chain, state } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    await selling.getByTestId("selling-payout-change").click();
    const dialog = page.getByTestId("payout-dialog");
    await dialog.getByTestId("payout-route-address").check();
    await dialog.getByTestId("payout-address").fill("0x12");
    await expect(dialog.getByTestId("payout-address-error")).toBeVisible();
    await expect(dialog.getByTestId("pot-dialog-confirm")).toBeDisabled();
    await dialog.getByTestId("payout-address").fill(ADDRESS);
    await expect(dialog.getByTestId("payout-notice")).toContainText("7 days");
    await expectAccessible(page, "Payout dialog");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    const [call] = sales(chain);
    expect(call?.name).toBe("proposePayout");
    expect(String(call?.args[1]).toLowerCase()).toBe(ADDRESS);
    expect(state.pendingPayout?.to).toBe(ADDRESS);
    const apply = selling.getByTestId("selling-pending-payout-apply");
    await expect(apply).toHaveAttribute("aria-disabled", "true");
    // Off but not gone: a keyboard still lands on it, and pressing it opens nothing.
    await apply.focus();
    await expect(apply).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("payout-apply-dialog")).toHaveCount(0);
  });

  test("send now: one claim, then nothing is left and the button says why", async ({
    page,
  }) => {
    const { chain, state } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    await selling.getByTestId("selling-send").click();
    const dialog = page.getByTestId("send-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    const [call] = sales(chain);
    expect(call?.name).toBe("claim");
    expect(state.owed).toBe(0n);
    const send = selling.getByTestId("selling-send");
    await expect(send).toHaveAttribute("aria-disabled", "true");
    await expect(selling.getByTestId("selling-send-why")).toContainText(
      "Nothing has been earned",
    );
  });

  test("less than the pot takes: Send now is off, says why, and sends nothing", async ({
    page,
  }) => {
    const { chain } = await sellingChain(page, {
      state: newSalesState({ owed: D / 2n }),
    });
    await openProject(page);
    const selling = await card(page);
    const send = selling.getByTestId("selling-send");
    await expect(send).toHaveAttribute("aria-disabled", "true");
    await expect(selling.getByTestId("selling-send-why")).toContainText(
      "at least 1.00",
    );
    await send.click({ force: true });
    await expect(page.getByTestId("send-dialog")).toHaveCount(0);
    expect(chain.sent).toEqual([]);
  });

  test("backers watching free: one switch, one send", async ({ page }) => {
    const { chain, state } = await sellingChain(page);
    await openProject(page);
    const selling = await card(page);
    await selling.getByTestId("selling-backers-change").click();
    const dialog = page.getByTestId("backers-dialog");
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    const [call] = sales(chain);
    expect(call?.name).toBe("setPeriodBackersFree");
    expect(call?.args[1]).toBe(false);
    expect(state.backersFree).toBe(false);
  });

  test("a project run by two: a lower price waits 14 days, is queued, and a signer can cancel it; payout stays with the pot", async ({
    page,
  }) => {
    const { chain, state } = await sellingChain(page, {
      state: newSalesState({ queueMode: true }),
    });
    await openProject(page, asPair);
    const selling = await card(page);
    await expect(selling.getByTestId("selling-pair-note")).toContainText(
      "Two people run this project",
    );
    await expect(selling.getByTestId("selling-payout-change")).toHaveCount(0);
    await selling.getByTestId("selling-post-edit-0").click();
    const dialog = page.getByTestId("edit-post-dialog");
    await dialog.getByTestId("edit-post-price").fill("3");
    await expect(dialog.getByTestId("edit-post-waits")).toContainText(
      "Your co-signer can cancel it",
    );
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog).toHaveCount(0);
    expect(state.queued?.kind).toBe(1);
    expect(state.items[0].price).toBe(4n * D);
    const row = selling.getByTestId("selling-pending-queued");
    await expect(row).toContainText("Post 1");
    await expect(row).toContainText("3.00 dollars");
    await expect(
      row.getByTestId("selling-pending-queued-apply"),
    ).toHaveAttribute("aria-disabled", "true");
    await row.getByTestId("selling-pending-queued-cancel").click();
    const cancel = page.getByTestId("queued-dialog");
    await cancel.getByTestId("pot-dialog-confirm").click();
    await expect(cancel).toHaveCount(0);
    expect(sales(chain).map((c) => c?.name)).toEqual([
      "setItem",
      "cancelPending",
    ]);
    await expect(row).toHaveCount(0);
  });

  test("a wallet account that does not run the project sees no Selling card", async ({
    page,
  }) => {
    await sellingChain(page, { account: OTHER });
    await openProject(page);
    await page.waitForTimeout(800);
    await expect(page.getByTestId("selling-card")).toHaveCount(0);
  });

  test("a read that fails says so and offers Try again, which reads again", async ({
    page,
  }) => {
    const { chain } = await sellingChain(page);
    const real = chain.answers.itemCount;
    chain.answers.itemCount = REVERTS;
    await openProject(page);
    const failed = page.getByTestId("selling-read-failed");
    await expect(failed).toBeVisible({ timeout: 20_000 });
    await expect(failed).toContainText("Nothing changed");
    chain.answers.itemCount = real;
    await failed.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("selling-posts")).toBeVisible();
    expect(chain.sent).toEqual([]);
  });
});
