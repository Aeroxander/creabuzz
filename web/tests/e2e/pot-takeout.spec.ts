import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import {
  HOLDER_PAUSE_ABI,
  TREASURY_ABI,
} from "@creaton/core/pot/abis.generated.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import {
  type FakePotChain,
  failReads,
  installFakePotChain,
  NODE_URL,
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
 * Taking Shares out of a project from its page with a browser wallet, against a stand-in for the pot's network: Your
 * Shares on the Money card, the Take out dialog that reads what taking out gives and shows the call's guard, and the one
 * press. Take out stands whatever the investing switch or the record's age says.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); anywhere else it skips.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER = pubkeyOf("e1".repeat(32));
const SERVER = pubkeyOf("e2".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");
const HOLDER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const PAUSE = `0x${"dc".repeat(20)}`;
const DAY = 86_400;
const SHARE = 1_000_000_000_000_000_000n;

type Patch = (content: Record<string, unknown>) => void;
const content = (at = now(), patch?: Patch) =>
  numbersV2Content({ coordinate: COORD, now: at, patch }) as Record<
    string,
    unknown
  > & {
    key: string;
    contracts: {
      dollar: string;
      shares: string;
      team: string;
      treasury: string;
    };
  };
const { contracts } = content();
const SHARES = contracts.shares.toLowerCase();
const TEAM = contracts.team.toLowerCase();
const TREASURY = contracts.treasury.toLowerCase();

/**
 * The pot's answers: what the holder has in the wallet and parked (in a pause at `PAUSE`, when any is parked), Team
 * Shares, and a Share that takes out for 2 dollars. A landed take-out takes the Shares away, as the chain would.
 */
async function potChain(
  page: Page,
  { wallet = 10n, parked = 0n, team = 0n } = {},
) {
  const held = { wallet: wallet * SHARE, parked: parked * SHARE };
  const chain = await installFakePotChain(page, {
    wallet: { account: HOLDER, connected: true },
    answers: {
      supportsInterface: [true],
      doorOpenNow: [true],
      balanceOf: (_args, to) => [
        to === SHARES ? held.wallet : to === TEAM ? team * SHARE : 0n,
      ],
      // A project with nothing parked has no pause.
      pauseGate: [parked > 0n ? PAUSE : `0x${"0".repeat(40)}`],
      parkedOf: () => [held.parked],
      quoteTakeOut: (args) => [
        ((args[1] as bigint) * 2_000_000n) / SHARE,
        0n,
        0n,
      ],
    },
  });
  chain.onSend = (tx) => {
    const unpark = decodeCall(HOLDER_PAUSE_ABI, tx.data);
    if (unpark?.name === "unpark") {
      held.parked -= unpark.args[0] as bigint;
      held.wallet += unpark.args[0] as bigint;
      return;
    }
    const leave = decodeCall(TREASURY_ABI, tx.data);
    if (leave?.name === "leave") held.wallet -= leave.args[0] as bigint;
  };
  return { chain, held };
}

/** A project whose record names a pot, and the server's record of it; returns Your Shares. */
async function openProject(
  page: Page,
  { investing = true, builtAt = now() } = {},
): Promise<Locator> {
  const relay = createMockRelay();
  const numbers = content(builtAt);
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { phase: "building" },
      tags: [["chain-key", numbers.key]],
    }),
  );
  relay.seed(event(39009, SERVER, numbers, [["d", numbers.key]], builtAt - 60));
  await install(page, relay, null);
  await page.route("**/info", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/nostr+json",
      body: JSON.stringify({ name: "Mock server", investing, self: SERVER }),
    }),
  );
  await page.goto(projectPath(FOUNDER, "harbor"));
  const yours = page.getByTestId("your-shares");
  await expect(yours).toBeVisible({ timeout: 20_000 });
  return yours;
}

async function openTakeOut(page: Page, yours: Locator) {
  await yours.getByRole("button", { name: "Take out", exact: true }).click();
  const dialog = page.getByTestId("takeout-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

const sends = (chain: FakePotChain) =>
  chain.asked.filter((method) => method === "eth_sendTransaction").length;

const decoded = (data: string) =>
  decodeCall(TREASURY_ABI, data) ?? decodeCall(HOLDER_PAUSE_ABI, data);

/** From now on, the node holds every quote of what taking out gives until the returned release is called. */
async function holdQuotes(page: Page): Promise<() => void> {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`${NODE_URL}/**`, async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}") as {
      method?: string;
      params?: { data?: string }[];
    };
    const data = body.params?.[0]?.data;
    if (
      body.method === "eth_call" &&
      typeof data === "string" &&
      decodeCall(TREASURY_ABI, data)?.name === "quoteTakeOut"
    )
      await gate;
    await route.fallback();
  });
  return release;
}

test.describe("taking Shares out from a project's page", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(60_000);

  test("all of it: what is held, what it gives, the guard, and one leave call", async ({
    page,
  }) => {
    const { chain } = await potChain(page);
    const yours = await openProject(page);
    await expect(yours.getByTestId("holding-shares")).toHaveText("10 Shares");
    await expect(yours.getByTestId("holding-cash")).toHaveText("20 dollars");
    const dialog = await openTakeOut(page, yours);
    await expect(dialog.getByTestId("takeout-held")).toHaveText("10 Shares");
    await expect(dialog.getByTestId("takeout-shares")).toHaveText("10 Shares");
    await expect(dialog.getByTestId("takeout-cash")).toHaveText("20 dollars");
    await expect(dialog.getByTestId("takeout-kept")).toHaveText("0 Shares");
    await dialog.getByText("Details").click();
    await expect(dialog.getByTestId("takeout-guard")).toHaveText(
      "If what you are paid would be less than 19.90 dollars when this lands, nothing is taken. There is no fee for taking out.",
    );
    await expect(dialog.getByTestId("pot-dialog-unaudited")).toHaveCount(1);
    await expect(dialog.getByTestId("pot-dialog-take-out")).toHaveCount(1);
    await expect(dialog.getByTestId("takeout-unparks")).toHaveCount(0);
    await expectAccessible(page, "Take out dialog");
    expect(chain.sent).toEqual([]);

    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(
      page.getByText("Taken out. The money is in your wallet."),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);
    const [tx] = chain.sent;
    expect(tx.from).toBe(HOLDER);
    expect(tx.to).toBe(TREASURY);
    expect(tx.chainId).toBe("0x7a69");
    const call = decoded(tx.data);
    expect(call?.name).toBe("leave");
    expect(call?.args[0]).toBe(10n * SHARE);
    expect(call?.args[1]).toBe((20_000_000n * 9_950n) / 10_000n);
    expect(String(call?.args[2]).toLowerCase()).toBe(HOLDER);
    // The holding is read again: nothing is held now, so no Take out.
    await expect(yours.getByTestId("holding-none")).toBeVisible();
    await expect(yours.getByTestId("holding-take-out")).toHaveCount(0);
    // The button focus went back to is gone: focus is on the sentence in its place, not lost to the page.
    await expect(yours.getByTestId("holding-none")).toBeFocused();
  });

  test("every opening reads afresh: closed and opened again, the last figures never show and the press waits", async ({
    page,
  }) => {
    const { chain } = await potChain(page);
    const yours = await openProject(page);
    let dialog = await openTakeOut(page, yours);
    await expect(dialog.getByTestId("takeout-cash")).toHaveText("20 dollars");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // The price moved while the dialog was shut, and the next quote is slow to come.
    chain.answers.quoteTakeOut = (args) => [
      ((args[1] as bigint) * 3_000_000n) / SHARE,
      0n,
      0n,
    ];
    const release = await holdQuotes(page);
    dialog = await openTakeOut(page, yours);
    await expect(dialog.getByTestId("takeout-reading")).toBeVisible();
    await expect(dialog.getByTestId("takeout-cash")).toHaveCount(0);
    await expect(dialog.getByTestId("pot-dialog-confirm")).toBeDisabled();
    release();
    await expect(dialog.getByTestId("takeout-cash")).toHaveText("30 dollars");
    await expect(
      dialog.getByRole("button", { name: "Take out 10 Shares" }),
    ).toBeEnabled();
    expect(chain.sent).toEqual([]);
  });

  test("half: half the Shares go, half are kept", async ({ page }) => {
    const { chain } = await potChain(page);
    const yours = await openProject(page);
    const dialog = await openTakeOut(page, yours);
    await dialog.getByLabel("Half").check();
    await expect(dialog.getByTestId("takeout-shares")).toHaveText("5 Shares");
    await expect(dialog.getByTestId("takeout-kept")).toHaveText("5 Shares");
    await expect(dialog.getByTestId("takeout-cash")).toHaveText("10 dollars");
    await dialog.getByRole("button", { name: "Take out 5 Shares" }).click();
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);
    expect(decoded(chain.sent[0].data)?.args[0]).toBe(5n * SHARE);
  });

  test("parked Shares are counted, and the unpark is sent first", async ({
    page,
  }) => {
    const { chain } = await potChain(page, { wallet: 6n, parked: 4n });
    const yours = await openProject(page);
    await expect(yours.getByTestId("holding-shares")).toHaveText(
      "10 Shares (4 parked)",
    );
    const dialog = await openTakeOut(page, yours);
    await expect(dialog.getByTestId("takeout-held")).toHaveText(
      "10 Shares (4 parked)",
    );
    await expect(dialog.getByTestId("takeout-unparks")).toHaveText(
      "Taking out takes your parked Shares back first, in the same press. Your wallet is asked twice.",
    );
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(dialog).toHaveCount(0);
    expect(chain.sent.map((tx) => decoded(tx.data)?.name)).toEqual([
      "unpark",
      "leave",
    ]);
    expect(chain.sent[0].to).toBe(PAUSE);
    expect(decoded(chain.sent[0].data)?.args[0]).toBe(4n * SHARE);
  });

  test("a second press after a first that has not landed sends nothing new", async ({
    page,
  }) => {
    const { chain } = await potChain(page);
    chain.neverLands = true;
    let yours = await openProject(page);
    let dialog = await openTakeOut(page, yours);
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect.poll(() => chain.sent.length).toBe(1);
    // Closed while the wallet's call is still out, and opened again: the press is still waiting, and a press does nothing.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    dialog = await openTakeOut(page, yours);
    const confirm = dialog.getByTestId("pot-dialog-confirm");
    await expect(confirm).toHaveText("Waiting for your wallet…");
    await confirm.press("Enter");
    await page.waitForTimeout(500);
    expect(sends(chain)).toBe(1);

    // After a reload the call is remembered: the press looks for it, says it is still out, and sends nothing new.
    await page.reload();
    yours = page.getByTestId("your-shares");
    await expect(yours).toBeVisible({ timeout: 20_000 });
    dialog = await openTakeOut(page, yours);
    const look = dialog.getByRole("button", { name: "Look for your take-out" });
    await look.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    expect(sends(chain)).toBe(1);

    chain.landWaiting();
    await look.click();
    await expect(
      page.getByText("Taken out. The money is in your wallet."),
    ).toBeVisible();
    expect(sends(chain)).toBe(1);
  });

  test("Shares that changed after the dialog read them: nothing is sent", async ({
    page,
  }) => {
    const { chain, held } = await potChain(page);
    const yours = await openProject(page);
    const dialog = await openTakeOut(page, yours);
    await expect(dialog.getByTestId("takeout-held")).toHaveText("10 Shares");
    held.wallet -= SHARE;
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "Your Shares changed since these numbers were read. Nothing was sent. Close this and open it again.",
    );
    expect(sends(chain)).toBe(0);
  });

  test("the project's money moved on the chain: said in plain words", async ({
    page,
  }) => {
    const { chain } = await potChain(page);
    const yours = await openProject(page);
    const dialog = await openTakeOut(page, yours);
    chain.revertWith("TooLittleCash");
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "The project's money moved while you were deciding",
    );
    await expect(dialog.getByRole("alert")).not.toContainText(
      /TooLittleCash|0x/,
    );
  });

  test("offered with the investing switch off", async ({ page }) => {
    await potChain(page);
    const yours = await openProject(page, { investing: false });
    await expect(page.getByTestId("back-box")).toHaveCount(0);
    await expect(yours.getByTestId("holding-take-out")).toBeVisible();
  });

  test("offered on a record too old to show figures", async ({ page }) => {
    await potChain(page);
    const yours = await openProject(page, { builtAt: now() - 2 * DAY });
    const card = page.getByTestId("project-pot");
    await expect(card.getByTestId("project-pot-stale")).toContainText(
      "Your money is not affected: you can take it out below any time.",
    );
    await expect(card.getByTestId("project-pot-money")).toHaveCount(0);
    await expect(yours.getByTestId("holding-take-out")).toBeVisible();
  });

  test("no Shares: no Take out button; Team Shares are counted, with where to take them out", async ({
    page,
  }) => {
    await potChain(page, { wallet: 0n, team: 3n });
    const yours = await openProject(page);
    await expect(yours.getByTestId("holding-none")).toHaveText(
      "You hold no Shares in this project.",
    );
    await expect(
      yours.getByRole("button", { name: "Take out", exact: true }),
    ).toHaveCount(0);
    await expect(yours.getByTestId("holding-team")).toHaveText("3");
    await expect(yours.getByTestId("holding-team-words")).toContainText(
      "phone app",
    );
    await expectAccessible(page, "Your Shares");
  });

  test("by keyboard alone: Enter opens, Escape closes and gives focus back, arrows choose the part, Space takes out", async ({
    page,
  }) => {
    const { chain } = await potChain(page);
    const yours = await openProject(page);
    const button = yours.getByRole("button", { name: "Take out", exact: true });
    await button.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("takeout-dialog");
    await expect(dialog.getByTestId("takeout-shares")).toHaveText("10 Shares");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();

    await page.keyboard.press("Space");
    await expect(dialog.getByTestId("takeout-shares")).toHaveText("10 Shares");
    const all = dialog.getByLabel("All of it");
    for (let i = 0; i < 8; i += 1) {
      if (await all.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(all).toBeFocused();
    await page.keyboard.press("ArrowRight");
    const half = dialog.getByLabel("Half");
    await expect(half).toBeChecked();
    // The part choice stays while the new part is read: focus stays on the radio the keyboard is on.
    await expect(half).toBeFocused();
    await expect(dialog.getByTestId("takeout-shares")).toHaveText("5 Shares");
    await expect(half).toBeFocused();
    // So the arrows keep moving through the parts.
    await page.keyboard.press("ArrowRight");
    await expect(dialog.getByLabel("Quarter")).toBeChecked();
    await expect(dialog.getByLabel("Quarter")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(half).toBeChecked();
    await expect(half).toBeFocused();
    await expect(dialog.getByTestId("takeout-shares")).toHaveText("5 Shares");
    const confirm = dialog.getByRole("button", { name: "Take out 5 Shares" });
    for (let i = 0; i < 12; i += 1) {
      if (await confirm.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Space");
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);
  });

  test("what you hold could not be read: by keyboard, Try again keeps its place while it reads, then Take out takes it", async ({
    page,
  }) => {
    await potChain(page);
    const trouble = await failReads(
      page,
      (name, to) => name === "balanceOf" && to === SHARES,
    );
    const yours = await openProject(page);
    const failed = yours.getByTestId("holding-read-failed");
    await expect(failed).toContainText("Try again in a moment.");
    const retry = failed.getByRole("button", { name: "Try again" });
    await retry.focus();

    // While Try again's read is out, the failure and its button stay, with focus on it.
    trouble.hold();
    await page.keyboard.press("Enter");
    await expect.poll(() => trouble.waiting).toBeGreaterThan(0);
    await expect(yours.getByTestId("holding-reading")).toHaveCount(0);
    await expect(retry).toBeFocused();
    // The node answers the read that is out: Try again is gone, and focus moves to what took its place.
    trouble.down = false;
    trouble.release();
    await expect(failed).toHaveCount(0);
    await expect(
      yours.getByRole("button", { name: "Take out", exact: true }),
    ).toBeFocused();
  });

  test("what taking out gives could not be read: by keyboard, Try again keeps its place while it reads, then the press takes it", async ({
    page,
  }) => {
    await potChain(page);
    const yours = await openProject(page);
    const trouble = await failReads(page, (name) => name === "quoteTakeOut");
    const dialog = await openTakeOut(page, yours);
    const failed = dialog.getByTestId("takeout-read-failed");
    await expect(failed).toContainText("Try again in a moment.");
    const retry = failed.getByRole("button", { name: "Try again" });
    await retry.focus();

    trouble.hold();
    await page.keyboard.press("Enter");
    await expect.poll(() => trouble.waiting).toBeGreaterThan(0);
    await expect(dialog.getByTestId("takeout-reading")).toHaveCount(0);
    await expect(retry).toBeFocused();
    // The node answers the read that is out: Try again is gone, and focus moves to what took its place.
    trouble.down = false;
    trouble.release();
    await expect(failed).toHaveCount(0);
    await expect(dialog.getByTestId("takeout-cash")).toBeVisible();
    await expect(dialog.getByTestId("pot-dialog-confirm")).toBeFocused();
  });
});
