import { decodeParameters } from "@creaton/core/launchpad/evmAbi.ts";
import {
  decodeCall,
  decodeReturn,
  encodeCall,
} from "@creaton/core/pot/abi-codec.ts";
import {
  PLAY_DOLLAR_ABI,
  SHARE_TOKEN_ABI,
  TREASURY_ABI,
} from "@creaton/core/pot/abis.generated.ts";
import { sharesWords } from "@creaton/core/pot/record/pot-words.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";

import { installAnvilWallet, sentByAnvilWallet } from "../helpers/anvil-wallet";

/**
 * The web app's money steps against a REAL local chain and the REAL server, nothing stood in for: `scripts/web-pot-e2e.sh`
 * starts the world (`scripts/pot-full-loop.sh --serve`: anvil, the pot's own deploy script, the relay with its chain reader
 * and a block every two seconds, and the demo project "Lantern" with 50 play dollars in it), builds the web app for that
 * network and runs this. A browser wallet signs as one of anvil's public development accounts (number 10, which no other
 * part of the world uses).
 *
 * One journey: the Money card's figures; get play dollars; back 25 and the Shares that land are the ones the dialog quoted
 * (and at least the call's guard); take half out and the dollars that land are at least the call's guard and within 0.5%
 * of what the dialog showed; the server's figures on the Money card move after each step, without a reload.
 *
 * Anywhere else (no `E2E_POT_CHAIN=1`) it skips.
 */
const ON_CHAIN = process.env.E2E_POT_CHAIN === "1";
const env = (name: string): string => process.env[name] ?? "";
const RPC = env("E2E_ANVIL_URL");
const PROJECT = env("E2E_PROJECT_ID");
const FOUNDER = env("E2E_FOUNDER");
const TREASURY = env("E2E_TREASURY").toLowerCase();
const SHARES = env("E2E_SHARES").toLowerCase();
const DOLLAR = env("E2E_DOLLAR").toLowerCase();
/** Anvil's development account number 10. */
const BACKER = "0xbcd4042de499d14e55001ccbb24a551f3b954096";
const DOLLARS = 1_000_000n;

async function node<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as {
    result?: T;
    error?: { message: string };
  };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result as T;
}

/** An ERC-20 balance, read from the chain itself. */
async function balanceOf(
  token: string,
  abi: typeof SHARE_TOKEN_ABI | typeof PLAY_DOLLAR_ABI,
  who: string,
): Promise<bigint> {
  const answer = await node<string>("eth_call", [
    { to: token, data: encodeCall(abi, "balanceOf", [who]) },
    "latest",
  ]);
  return decodeReturn(abi, "balanceOf", answer)[0] as bigint;
}

/** The transaction the page sent last, read back from the node, after checking it landed and did not revert. */
async function lastSent(page: Page): Promise<{ to: string; input: string }> {
  const hashes = await sentByAnvilWallet(page);
  const hash = hashes[hashes.length - 1];
  if (!hash) throw new Error("the page sent nothing");
  const receipt = await node<{ status: string } | null>(
    "eth_getTransactionReceipt",
    [hash],
  );
  expect(receipt?.status).toBe("0x1");
  const tx = await node<{ to: string; input: string }>(
    "eth_getTransactionByHash",
    [hash],
  );
  return { to: tx.to.toLowerCase(), input: tx.input };
}

/** "1,234.56 dollars" as a number. */
const dollarsIn = (text: string | null): number =>
  Number((text ?? "").replace(/[^0-9.]/g, ""));

async function moneyOnCard(card: Locator): Promise<number> {
  return dollarsIn(await card.getByTestId("project-pot-money").textContent());
}

test.describe("the web app on a real local chain and server", () => {
  test.skip(
    !ON_CHAIN,
    "needs the world of scripts/web-pot-e2e.sh (E2E_POT_CHAIN=1)",
  );
  test.setTimeout(600_000);

  test("get play dollars, back 25, take half out: the chain and the server's figures agree with the page", async ({
    page,
  }) => {
    await installAnvilWallet(page, BACKER, { rpcUrl: RPC });
    await page.goto(`/launchpad/${PROJECT}?author=${FOUNDER}`);

    // The server's figures for the demo project: its first backer's 50 play dollars are in.
    const card = page.getByTestId("project-pot");
    await expect(card.getByTestId("project-pot-money")).toBeVisible({
      timeout: 120_000,
    });
    await expect(card.getByTestId("project-pot-play")).toHaveText("Play money");
    const moneyAtFirst = await moneyOnCard(card);
    expect(moneyAtFirst).toBeGreaterThan(0);

    // Play dollars: one press, one call to the play dollar, and the wallet holds 1,000.
    const box = page.getByTestId("back-box");
    await expect(box).toBeVisible({ timeout: 60_000 });
    await expect(box.getByTestId("play-dollars-held")).toHaveText(
      // Nothing held is said with its cents.
      /^You hold 0(\.00)? play dollars\.$/,
      { timeout: 30_000 },
    );
    await box.getByRole("button", { name: "Get 1,000 play dollars" }).click();
    await page
      .getByTestId("play-dollars-dialog")
      .getByRole("button", { name: "Take 1,000 play dollars" })
      .click();
    await expect(page.getByText("You have your play dollars.")).toBeVisible({
      timeout: 60_000,
    });
    expect((await lastSent(page)).to).toBe(DOLLAR);
    expect(await balanceOf(DOLLAR, PLAY_DOLLAR_ABI, BACKER)).toBe(
      1_000n * DOLLARS,
    );
    await expect(box.getByTestId("play-dollars-held")).toHaveText(
      "You hold 1,000 play dollars.",
      { timeout: 30_000 },
    );

    // Back 25: the dialog's quote, one call, and the Shares that land are the quote, never under the call's guard.
    await box.getByLabel("How many dollars?").fill("25");
    await box.getByRole("button", { name: "Back", exact: true }).click();
    const back = page.getByTestId("back-dialog");
    await expect(back.getByTestId("back-pay")).toHaveText("25 dollars");
    await expect(back.getByTestId("back-shares")).toContainText("Shares", {
      timeout: 30_000,
    });
    const quoted = await back.getByTestId("back-shares").textContent();
    await back.getByRole("button", { name: "Back with 25 dollars" }).click();
    await expect(
      page.getByText("Backed. Your new Shares show on this page."),
    ).toBeVisible({ timeout: 60_000 });
    const backCall = await lastSent(page);
    expect(backCall.to).toBe(DOLLAR);
    const transfer = decodeCall(PLAY_DOLLAR_ABI, backCall.input);
    expect(transfer?.name).toBe("transferAndCall");
    expect(String(transfer?.args[0]).toLowerCase()).toBe(TREASURY);
    expect(transfer?.args[1]).toBe(25n * DOLLARS);
    const [minShares] = decodeParameters(
      ["uint256", "address"],
      transfer?.args[2] as string,
    ) as [bigint];
    const held = await balanceOf(SHARES, SHARE_TOKEN_ABI, BACKER);
    expect(held).toBeGreaterThanOrEqual(minShares);
    expect(`${sharesWords(held)} Shares`).toBe(quoted);
    expect(await balanceOf(DOLLAR, PLAY_DOLLAR_ABI, BACKER)).toBe(
      975n * DOLLARS,
    );
    const yours = page.getByTestId("your-shares");
    await expect(yours.getByTestId("holding-shares")).toHaveText(
      `${sharesWords(held)} Shares`,
      { timeout: 30_000 },
    );

    // The server reads the block and signs a new record: the card's figure moves up, without a reload.
    await expect
      .poll(() => moneyOnCard(card), { timeout: 180_000, intervals: [2_000] })
      .toBeGreaterThan(moneyAtFirst);
    const moneyAfterBack = await moneyOnCard(card);
    console.log(
      `  back: quoted ${quoted}, landed ${sharesWords(held)} Shares; the card went from ${moneyAtFirst} to ${moneyAfterBack} dollars`,
    );

    // Take half out: the dollars that land are at least the call's guard and what the dialog showed, to within it.
    await yours.getByRole("button", { name: "Take out", exact: true }).click();
    const takeOut = page.getByTestId("takeout-dialog");
    await expect(takeOut.getByTestId("takeout-held")).toHaveText(
      `${sharesWords(held)} Shares`,
      { timeout: 30_000 },
    );
    await takeOut.getByLabel("Half").check();
    await expect(takeOut.getByTestId("takeout-shares")).toHaveText(
      `${sharesWords(held / 2n)} Shares`,
    );
    await expect(takeOut.getByTestId("takeout-cash")).toContainText("dollars", {
      timeout: 30_000,
    });
    const shownCash = dollarsIn(
      await takeOut.getByTestId("takeout-cash").textContent(),
    );
    const before = await balanceOf(DOLLAR, PLAY_DOLLAR_ABI, BACKER);
    await takeOut
      .getByRole("button", {
        name: `Take out ${sharesWords(held / 2n)} Shares`,
      })
      .click();
    await expect(
      page.getByText("Taken out. The money is in your wallet."),
    ).toBeVisible({ timeout: 60_000 });
    const leaveCall = await lastSent(page);
    expect(leaveCall.to).toBe(TREASURY);
    const leave = decodeCall(TREASURY_ABI, leaveCall.input);
    expect(leave?.name).toBe("leave");
    expect(leave?.args[0]).toBe(held / 2n);
    expect(String(leave?.args[2]).toLowerCase()).toBe(BACKER);
    const minCash = leave?.args[1] as bigint;
    const received =
      (await balanceOf(DOLLAR, PLAY_DOLLAR_ABI, BACKER)) - before;
    expect(received).toBeGreaterThanOrEqual(minCash);
    expect(
      Math.abs(Number(received) / Number(DOLLARS) - shownCash),
    ).toBeLessThanOrEqual(shownCash * 0.005);
    const left = await balanceOf(SHARES, SHARE_TOKEN_ABI, BACKER);
    expect(left).toBe(held - held / 2n);
    await expect(yours.getByTestId("holding-shares")).toHaveText(
      `${sharesWords(left)} Shares`,
      { timeout: 30_000 },
    );

    // And the card's figure moves down once the server has read the take-out.
    await expect
      .poll(() => moneyOnCard(card), { timeout: 180_000, intervals: [2_000] })
      .toBeLessThan(moneyAfterBack);
    console.log(
      `  take out: shown ${shownCash}, landed ${Number(received) / Number(DOLLARS)} dollars (guard ${Number(minCash) / Number(DOLLARS)}); the card went to ${await moneyOnCard(card)} dollars`,
    );
  });
});
