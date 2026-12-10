import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { TREASURY_ABI } from "@creaton/core/pot/abis.generated.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import {
  type FakePotChain,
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
 * The account that runs a project checks in and draws the daily allowance from the project's page, with a browser wallet,
 * against a stand-in for the pot's network: the "Run the money" block on the Money card, the Check in and Draw dialogs,
 * and one press each. The block is for the account the record names as the runner, never merely the record's author:
 * anyone else sees nothing, and a founder signed in with another wallet account is told which account runs it.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); anywhere else it skips.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER_KEY = "e5".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);
const SERVER = pubkeyOf("e6".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");
/** The example's runner: the founder's wallet account. */
const RUNNER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const PAIR = `0x${"9a".repeat(20)}`;
const PAUSE = `0x${"dc".repeat(20)}`;
const ZERO = `0x${"0".repeat(40)}`;
const DAY = 86_400;
const D = 1_000_000n;

type Patch = (content: Record<string, unknown>) => void;
const content = (patch?: Patch) =>
  numbersV2Content({ coordinate: COORD, now: now(), patch }) as Record<
    string,
    unknown
  > & { key: string; contracts: { treasury: string } };
const TREASURY = content().contracts.treasury.toLowerCase();

/** The record with `box` dollars built up in the allowance box (as the server worked it out). */
const withBox =
  (box: bigint, more?: Patch): Patch =>
  (c) => {
    (c.allowance as Record<string, unknown>).box = box.toString();
    more?.(c);
  };

/**
 * The pot's answers: the allowance as the Treasury holds it (`box` dollars built up, a check-in three days ago and a
 * window of two weeks), a pause that is on when `paused`, and nothing held. A landed check-in moves the clock, and a landed
 * draw empties the box by what it took, as the chain would.
 */
async function runnerChain(
  page: Page,
  { account = RUNNER, box = 40n * D, paused = false } = {},
) {
  const clock = {
    last: now() - 3 * DAY,
    box,
    cap: 500n * D,
    door: true,
    rate: 1_000n,
    pendingRate: 0n,
    pendingAt: 0,
    /** The Treasury's last settle: before the record was made, until a draw or a check-in settles it. */
    settled: now() - DAY,
  };
  const chain = await installFakePotChain(page, {
    wallet: { account, connected: true },
    answers: {
      supportsInterface: [true],
      doorOpenNow: [true],
      balanceOf: [0n],
      parkedOf: [0n],
      quoteTakeOut: [0n, 0n, 0n],
      pauseGate: [paused ? PAUSE : ZERO],
      state: () => [0n, 0n, 0n, 0n, BigInt(now() - DAY), paused],
      day: [BigInt(DAY)],
      LINE_DIVISOR: [3n],
      box: () => [clock.box],
      boxCap: () => [clock.cap],
      ratePpm: () => [clock.rate],
      pendingRatePpm: () => [clock.pendingRate],
      pendingAt: () => [BigInt(clock.pendingAt)],
      doorFlag: () => [clock.door],
      lastCheckIn: () => [BigInt(clock.last)],
      activeEnd: () => [BigInt(clock.last + 14 * DAY)],
      MAX_RATE_PPM: [2_000n],
      unit: [BigInt(7 * DAY)],
      lastSettle: () => [BigInt(clock.settled)],
    },
  });
  chain.onSend = (tx) => {
    const call = decodeCall(TREASURY_ABI, tx.data);
    // Both settle the box first, as the Treasury does.
    if (call?.name === "checkIn" || call?.name === "draw")
      clock.settled = now();
    if (call?.name === "checkIn") clock.last = now();
    if (call?.name === "draw") clock.box -= call.args[1] as bigint;
    if (call?.name === "setDoor") clock.door = call.args[0] as boolean;
    if (call?.name === "setRate") {
      clock.rate = call.args[0] as bigint;
      clock.pendingRate = 0n;
      clock.pendingAt = 0;
    }
    if (call?.name === "proposeRate") {
      clock.pendingRate = call.args[0] as bigint;
      clock.pendingAt = now();
    }
    if (call?.name === "applyRate") {
      clock.rate = clock.pendingRate;
      clock.pendingRate = 0n;
      clock.pendingAt = 0;
    }
  };
  return { chain, clock };
}

/** The project, the server's record of its pot, and the page; `key` signs in (the founder), null for nobody. */
async function openProject(
  page: Page,
  { key = null as string | null, patch = withBox(40n * D) } = {},
): Promise<void> {
  const relay = createMockRelay();
  const numbers = content(patch);
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { phase: "building" },
      tags: [["chain-key", numbers.key]],
    }),
  );
  relay.seed(event(39009, SERVER, numbers, [["d", numbers.key]], now() - 60));
  await install(page, relay, key);
  // Investing off: no Back box, so Your Shares' gate is the card's only one, and the block waits quietly behind it.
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

async function runnerBlock(page: Page): Promise<Locator> {
  const block = page.getByTestId("runner-block");
  await expect(block).toBeVisible();
  await expect(block.getByTestId("runner-box")).toBeVisible();
  return block;
}

const sends = (chain: FakePotChain) =>
  chain.asked.filter((method) => method === "eth_sendTransaction").length;

test.describe("running a project's money from its page", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(60_000);

  test("check in: one call, and the day the next is due moves", async ({
    page,
  }) => {
    const { chain } = await runnerChain(page);
    await openProject(page);
    const block = await runnerBlock(page);
    await expect(
      block.getByRole("heading", { name: "Run the money" }),
    ).toBeVisible();
    await expect(block.getByTestId("runner-box")).toHaveText(
      "About 40 dollars",
    );
    await expect(block.getByTestId("runner-rate")).toHaveText(
      "0.10% of the project's money a day",
    );
    await expect(block.getByTestId("runner-lapse")).toHaveAttribute(
      "data-overdue",
      "no",
    );
    const due = block.getByTestId("runner-next-check-in");
    const before = (await due.textContent()) ?? "";
    await expectAccessible(page, "Run the money");

    await block.getByRole("button", { name: "Check in" }).click();
    const dialog = page.getByTestId("checkin-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("checkin-last")).toContainText(
      "The last check-in was on",
    );
    await expect(dialog.getByTestId("checkin-after")).toContainText(
      "the next is due by",
    );
    await expect(dialog.getByTestId("pot-dialog-unaudited")).toHaveCount(1);
    await expectAccessible(page, "Check in dialog");
    expect(chain.sent).toEqual([]);

    await dialog.getByRole("button", { name: "Check in" }).click();
    await expect(
      page.getByText("Checked in. The allowance keeps running."),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);
    const [tx] = chain.sent;
    expect(tx.from).toBe(RUNNER);
    expect(tx.to).toBe(TREASURY);
    const call = decodeCall(TREASURY_ABI, tx.data);
    expect(call?.name).toBe("checkIn");
    expect(call?.args).toEqual([`0x${"0".repeat(64)}`]);
    // The block reads the chain again: the next check-in is now due later.
    await expect(due).not.toHaveText(before);
    await expect(block.getByTestId("runner-lapse")).toContainText(
      (await due.textContent()) ?? "",
    );
    expect(sends(chain)).toBe(1);
  });

  test("draw: everything built up is filled in, and the amount shown is the amount sent", async ({
    page,
  }) => {
    const { chain } = await runnerChain(page);
    await openProject(page);
    const block = await runnerBlock(page);
    await block.getByRole("button", { name: "Draw from the box" }).click();
    const dialog = page.getByTestId("draw-dialog");
    await expect(dialog).toBeVisible();
    const amount = dialog.getByLabel("How many dollars?");
    await expect(amount).toHaveValue("40");
    await expect(dialog.getByTestId("draw-box")).toContainText(
      `About 40 dollars have built up in the allowance box. You can draw up to that, to the account your wallet shows: ${RUNNER}.`,
    );
    await expect(dialog.getByTestId("draw-rate")).toHaveText(
      "The box fills by 0.10% of the project's money a day.",
    );
    await expect(
      dialog.getByRole("button", { name: "Draw 40 dollars" }),
    ).toBeEnabled();
    // More than has built up: nothing can be sent, and why.
    await amount.fill("41");
    await expect(dialog.getByTestId("draw-amount-problem")).toContainText(
      "The box holds about 40 dollars now",
    );
    await expect(dialog.getByTestId("pot-dialog-confirm")).toBeDisabled();
    await amount.fill("12.5");
    await expect(dialog.getByTestId("draw-terms")).toHaveText(
      `12.50 dollars go from the box to ${RUNNER}.`,
    );
    await expectAccessible(page, "Draw dialog");
    expect(chain.sent).toEqual([]);

    await dialog.getByRole("button", { name: "Draw 12.50 dollars" }).click();
    await expect(page.getByText("Drawn from the allowance box.")).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);
    const [tx] = chain.sent;
    expect(tx.to).toBe(TREASURY);
    const call = decodeCall(TREASURY_ABI, tx.data);
    expect(call?.name).toBe("draw");
    expect(call?.args).toEqual([RUNNER, 12_500_000n]);

    // The server's record still says 40 dollars; the block and a new draw follow the chain, which holds the rest.
    await expect(block.getByTestId("runner-box")).toContainText(
      "About 27.50 dollars",
    );
    await block.getByRole("button", { name: "Draw from the box" }).click();
    await expect(dialog.getByLabel("How many dollars?")).toHaveValue("27.50");
    await expect(
      dialog.getByRole("button", { name: "Draw 27.50 dollars" }),
    ).toBeEnabled();
  });

  test("everything drawn: the block says nothing has built up and Draw is off, though the record still says 40", async ({
    page,
  }) => {
    const { chain } = await runnerChain(page);
    await openProject(page);
    const block = await runnerBlock(page);
    await block.getByRole("button", { name: "Draw from the box" }).click();
    const dialog = page.getByTestId("draw-dialog");
    await dialog.getByRole("button", { name: "Draw 40 dollars" }).click();
    await expect(page.getByText("Drawn from the allowance box.")).toBeVisible();
    expect(sends(chain)).toBe(1);
    await expect(block.getByTestId("runner-nothing")).toHaveText(
      "Nothing has built up in the allowance box yet, so there is nothing to draw.",
    );
    await expect(
      block.getByRole("button", { name: "Draw from the box" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  test("a refusal from the network is said in plain words, and the dialog stays", async ({
    page,
  }) => {
    const { chain } = await runnerChain(page);
    await openProject(page);
    const block = await runnerBlock(page);
    await block.getByRole("button", { name: "Draw from the box" }).click();
    const dialog = page.getByTestId("draw-dialog");
    await expect(
      dialog.getByRole("button", { name: "Draw 40 dollars" }),
    ).toBeEnabled();
    chain.revertWith("NotAllowed");
    await dialog.getByRole("button", { name: "Draw 40 dollars" }).click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      "Only the person who runs the project, or a helper inside its daily limit, can draw from the allowance. Nothing was sent.",
    );
    await expect(dialog).toBeVisible();
    expect(sends(chain)).toBe(1);
  });

  test("read again right before sending: a box that now holds less sends nothing", async ({
    page,
  }) => {
    const { chain, clock } = await runnerChain(page);
    await openProject(page);
    const block = await runnerBlock(page);
    await block.getByRole("button", { name: "Draw from the box" }).click();
    const dialog = page.getByTestId("draw-dialog");
    const press = dialog.getByRole("button", { name: "Draw 40 dollars" });
    await expect(press).toBeEnabled();
    // Money set aside for a task lowered what the box may hold since the dialog opened.
    clock.cap = 10n * D;
    await press.click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      "The box holds about 10 dollars now, less than this draw. Nothing was sent. Draw that or less.",
    );
    expect(sends(chain)).toBe(0);
  });

  test("the wallet shows another account by the time of the press: nothing is sent, and the dialog says what to do", async ({
    page,
  }) => {
    const { chain } = await runnerChain(page);
    await openProject(page);
    const block = await runnerBlock(page);
    await block.getByRole("button", { name: "Draw from the box" }).click();
    const dialog = page.getByTestId("draw-dialog");
    const press = dialog.getByRole("button", { name: "Draw 40 dollars" });
    await expect(press).toBeEnabled();
    // Changed in the wallet, before the page has heard of it.
    await chain.setAccount(OTHER, false);
    await press.click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "Your wallet now shows a different account than the one this was prepared for. Nothing was sent. Close this and open it again.",
    );
    await expect(dialog).toBeVisible();
    expect(sends(chain)).toBe(0);
  });

  test("nothing built up: the draw says why it is off", async ({ page }) => {
    await runnerChain(page, { box: 0n });
    await openProject(page, { patch: withBox(0n) });
    const block = await runnerBlock(page);
    await expect(block.getByTestId("runner-nothing")).toHaveText(
      "Nothing has built up in the allowance box yet, so there is nothing to draw.",
    );
    const draw = block.getByRole("button", { name: "Draw from the box" });
    await expect(draw).toHaveAttribute("aria-disabled", "true");
    // Pressed anyway (it stays focusable): nothing opens.
    await draw.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("draw-dialog")).toHaveCount(0);
    // Check in still works with nothing to draw.
    await expect(block.getByRole("button", { name: "Check in" })).toBeEnabled();
  });

  test("paused by holders: the block says why draws are refused", async ({
    page,
  }) => {
    await runnerChain(page, { paused: true });
    await openProject(page);
    const block = await runnerBlock(page);
    await expect(block.getByTestId("runner-paused")).toContainText(
      "Holders have paused the team's spending since",
    );
    await expect(block.getByTestId("runner-paused")).toContainText(
      "nothing can be drawn until fewer than a third of Shares are parked. You can still check in.",
    );
    const draw = block.getByRole("button", { name: "Draw from the box" });
    await expect(draw).toHaveAttribute("aria-disabled", "true");
    await expect(draw).toHaveAccessibleDescription(/Holders have paused/);
    // Pressed anyway (it stays focusable): nothing opens.
    await draw.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("draw-dialog")).toHaveCount(0);
  });

  test("another account sees no block", async ({ page }) => {
    await runnerChain(page, { account: OTHER });
    await openProject(page);
    await expect(page.getByTestId("holding-none")).toBeVisible();
    await expect(page.getByTestId("runner-block")).toHaveCount(0);
  });

  test("the founder signed in with another account is told which account runs it", async ({
    page,
  }) => {
    await runnerChain(page, { account: OTHER });
    await openProject(page, { key: FOUNDER_KEY });
    const block = page.getByTestId("runner-block");
    await expect(block.getByTestId("runner-other-account")).toHaveText(
      `This project's money is run by the account ${RUNNER}, and your wallet shows ${OTHER}. To check in or draw from the allowance, choose ${RUNNER} in your wallet.`,
    );
    await expect(block.getByRole("button")).toHaveCount(0);
    await expectAccessible(page, "Run the money, another account");
  });

  test("a project run by two signers: one of them sees the figures, with no presses", async ({
    page,
  }) => {
    await runnerChain(page);
    await openProject(page, {
      patch: withBox(40n * D, (c) => {
        c.runner = { address: PAIR, isPair: true, signers: [RUNNER, OTHER] };
        (c.contracts as Record<string, unknown>).pair = PAIR;
      }),
    });
    const block = await runnerBlock(page);
    await expect(block.getByTestId("runner-pair")).toContainText(
      "This project is run by two signers together.",
    );
    await expect(block.getByRole("button")).toHaveCount(0);
  });

  test("keyboard alone: Enter and Space open the dialogs, Escape closes them and gives focus back", async ({
    page,
  }) => {
    const { chain } = await runnerChain(page);
    await openProject(page);
    const block = await runnerBlock(page);
    const checkIn = block.getByRole("button", { name: "Check in" });
    await checkIn.focus();
    await page.keyboard.press("Enter");
    const checkInDialog = page.getByTestId("checkin-dialog");
    await expect(checkInDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(checkInDialog).toHaveCount(0);
    await expect(checkIn).toBeFocused();

    const draw = block.getByRole("button", { name: "Draw from the box" });
    await draw.focus();
    await page.keyboard.press("Space");
    const dialog = page.getByTestId("draw-dialog");
    await expect(dialog).toBeVisible();
    const amount = dialog.getByLabel("How many dollars?");
    await amount.focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("5");
    const confirm = dialog.getByRole("button", { name: "Draw 5 dollars" });
    await expect(confirm).toBeEnabled();
    // Tab from the amount reaches the press without the mouse.
    for (let i = 0; i < 6; i += 1) {
      if (await confirm.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Drawn from the allowance box.")).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(draw).toBeFocused();
    expect(sends(chain)).toBe(1);
    expect(decodeCall(TREASURY_ABI, chain.sent[0].data)?.args).toEqual([
      RUNNER,
      5n * D,
    ]);
  });

  test("the door: closed, then opened again, by keyboard alone; backers can still take money out", async ({
    page,
  }) => {
    const { chain } = await runnerChain(page);
    await openProject(page);
    const block = await runnerBlock(page);
    await expect(block.getByTestId("runner-door")).toHaveText("Open");
    const close = block.getByRole("button", {
      name: "Close the door to new backing",
    });
    await close.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("door-dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "Close the door to new backing?" }),
    ).toBeVisible();
    await expect(dialog.getByTestId("door-words")).toHaveText(
      "While the door is closed nobody can back this project. People who hold Shares can still take their money out.",
    );
    await expectAccessible(page, "Close the door dialog");
    // Escape closes it, sends nothing, and gives focus back.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(close).toBeFocused();
    expect(chain.sent).toEqual([]);

    await page.keyboard.press("Space");
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByRole("button", { name: "Close the door" });
    for (let i = 0; i < 6; i += 1) {
      if (await confirm.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("The door is closed.")).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);
    expect(chain.sent[0].to).toBe(TREASURY);
    const shut = decodeCall(TREASURY_ABI, chain.sent[0].data);
    expect([shut?.name, shut?.args]).toEqual(["setDoor", [false]]);
    // The block reads the chain again: the door is closed, and the same press now opens it.
    await expect(block.getByTestId("runner-door")).toHaveText("Closed");
    const reopen = block.getByRole("button", {
      name: "Open the door to new backing",
    });
    await expect(reopen).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(
      dialog.getByRole("heading", { name: "Open the door to new backing?" }),
    ).toBeVisible();
    const words = dialog.getByTestId("door-words");
    await expect(words.first()).toContainText(
      "Opening it lets anyone back this project again, as long as the team keeps checking in",
    );
    await expect(words.last()).toHaveText(
      "Open or closed, the door never stops anyone who holds Shares from taking their money out.",
    );
    await dialog.getByRole("button", { name: "Open the door" }).click();
    await expect(page.getByText("The door is open.")).toBeVisible();
    expect(sends(chain)).toBe(2);
    expect(decodeCall(TREASURY_ABI, chain.sent[1].data)?.args).toEqual([true]);
    await expect(block.getByTestId("runner-door")).toHaveText("Open");
  });

  test("a lower rate is one call, at once", async ({ page }) => {
    const { chain } = await runnerChain(page);
    await openProject(page);
    const block = await runnerBlock(page);
    await block.getByRole("button", { name: "Change the daily rate" }).click();
    const dialog = page.getByTestId("rate-dialog");
    await expect(dialog.getByTestId("rate-now")).toHaveText(
      "The allowance is 0.10% of the project's money a day now. The most allowed is 0.20%.",
    );
    const box = dialog.getByLabel(
      "New rate, in percent of the project's money a day",
    );
    await box.fill("0.05");
    await expect(dialog.getByTestId("rate-terms")).toHaveText(
      "A lower rate takes effect at once.",
    );
    await expectAccessible(page, "Change the daily rate dialog");
    expect(chain.sent).toEqual([]);
    await dialog
      .getByRole("button", { name: "Lower it to 0.05% a day" })
      .click();
    await expect(
      page.getByText("The daily allowance is lowered."),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);
    const call = decodeCall(TREASURY_ABI, chain.sent[0].data);
    expect([call?.name, call?.args]).toEqual(["setRate", [500n]]);
    await expect(block.getByTestId("runner-rate")).toHaveText(
      "0.05% of the project's money a day",
    );
    await expect(block.getByTestId("runner-raise")).toHaveCount(0);
  });

  test("a higher rate is announced with its wait said first, and Apply is offered only once the wait is over", async ({
    page,
  }) => {
    const { chain, clock } = await runnerChain(page);
    await openProject(page);
    const block = await runnerBlock(page);
    await expect(block.getByTestId("runner-apply")).toHaveCount(0);
    const change = block.getByRole("button", {
      name: "Change the daily rate",
    });
    await change.click();
    const dialog = page.getByTestId("rate-dialog");
    const box = dialog.getByLabel(
      "New rate, in percent of the project's money a day",
    );
    // Over the ceiling: refused, and nothing can be sent.
    await box.fill("0.25");
    await expect(dialog.getByTestId("rate-problem")).toHaveText(
      "The most allowed is 0.20% a day.",
    );
    await expect(dialog.getByTestId("pot-dialog-confirm")).toBeDisabled();
    await box.fill("0.15");
    const terms = dialog.getByTestId("rate-terms");
    await expect(terms).toContainText(
      "A higher rate is announced first, so everyone can see it. It can be applied 7 days after you announce it.",
    );
    await expect(terms).toContainText("Announced now, it can be applied from");
    await dialog.getByRole("button", { name: "Announce 0.15% a day" }).click();
    await expect(
      page.getByText("Announced. You can apply it once the wait is over."),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(change).toBeFocused();
    expect(sends(chain)).toBe(1);
    const call = decodeCall(TREASURY_ABI, chain.sent[0].data);
    expect([call?.name, call?.args]).toEqual(["proposeRate", [1_500n]]);

    // The wait is running: the block says when, and Apply opens nothing.
    const raise = block.getByTestId("runner-raise");
    await expect(raise).toContainText(
      "A higher rate of 0.15% a day was announced. You can apply it from",
    );
    await expect(block.getByTestId("runner-rate")).toHaveText(
      "0.10% of the project's money a day",
    );
    const apply = block.getByRole("button", { name: "Apply the new rate" });
    await expect(apply).toHaveAttribute("aria-disabled", "true");
    await expect(apply).toHaveAccessibleDescription(/You can apply it from/);
    await apply.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("apply-rate-dialog")).toHaveCount(0);

    // Come back near the end of the wait: Apply is still off, and turns on by itself the moment the wait is over.
    clock.pendingAt = now() - 7 * DAY + 4;
    await page.reload();
    await expect(page.getByTestId("your-shares")).toBeVisible({
      timeout: 20_000,
    });
    const after = await runnerBlock(page);
    const applyAfter = after.getByRole("button", {
      name: "Apply the new rate",
    });
    await expect(applyAfter).toHaveAttribute("aria-disabled", "true");
    await expect(after.getByTestId("runner-raise")).toHaveAttribute(
      "data-due",
      "no",
    );
    await expect(after.getByTestId("runner-raise")).toHaveAttribute(
      "data-due",
      "yes",
      { timeout: 10_000 },
    );
    await expect(after.getByTestId("runner-raise")).toContainText(
      "The wait is over: you can apply it.",
    );
    await expect(applyAfter).toHaveAttribute("aria-disabled", "false");
    await applyAfter.click();
    const applying = page.getByTestId("apply-rate-dialog");
    await expect(applying.getByTestId("apply-rate-words")).toHaveText(
      "The wait is over. Applying sets the allowance to 0.15% of the project's money a day.",
    );
    await expectAccessible(page, "Apply the announced rate dialog");
    await applying.getByRole("button", { name: "Apply 0.15% a day" }).click();
    await expect(
      page.getByText("The new daily allowance is in place."),
    ).toBeVisible();
    expect(sends(chain)).toBe(2);
    expect(decodeCall(TREASURY_ABI, chain.sent[1].data)?.name).toBe(
      "applyRate",
    );
    await expect(after.getByTestId("runner-rate")).toHaveText(
      "0.15% of the project's money a day",
    );
    // The Apply press is gone with the raise: focus goes to the rate's press instead of falling to the page.
    await expect(after.getByTestId("runner-apply")).toHaveCount(0);
    await expect(
      after.getByRole("button", { name: "Change the daily rate" }),
    ).toBeFocused();
  });
});
