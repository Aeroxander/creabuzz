import { decodeReturn, encodeCall } from "@creaton/core/pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import { faucetCall } from "@creaton/core/pot/pot-calls.ts";
import {
  dealCount,
  dealOf,
  seatOf,
} from "@creaton/core/storage/network-reads.ts";
import { expect, type Page, test } from "@playwright/test";
import { generateSecretKey } from "nostr-tools/pure";

import { installAnvilWallet, sentByAnvilWallet } from "../helpers/anvil-wallet";
import { CLIP, pickVideo } from "./video-page";

/**
 * Keeping a posted video stored on a REAL local chain, the REAL server and two real storage operators, nothing stood in for:
 * `scripts/web-keep-e2e.sh` starts the world (the pot world of `scripts/pot-full-loop.sh --serve`, Creaton's own pot, the
 * storage network deployed for it, and two operators' programs in their loop that fetch the files from the server, check
 * them and take seats), builds the web app for it and runs this. A browser wallet signs as one of anvil's public
 * development accounts (number 10, which no other part of the world uses).
 *
 * One journey: a new person adds the test clip and posts it (the page prepares it in the browser and uploads every file to
 * the server, which checks each file's hash); the offer after posting opens the keep dialog; one month with two copies;
 * one press, and the wallet signs twice for each file. Then the chain itself is read: one deal per file, each for two
 * copies, each opened by that account; the dollars that left the wallet equal what the deals hold and, to the cent the dialog
 * rounds up to, the price it showed; and no standing approval to spend more is left on the storage network. Then both operators' programs take their seats on
 * every deal (two different operators each), and the line under the post says it is kept, with two copies held.
 *
 * Anywhere else (no `E2E_KEEP_CHAIN=1`) it skips.
 */
const ON_CHAIN = process.env.E2E_KEEP_CHAIN === "1";
const env = (name: string): string => process.env[name] ?? "";
const RPC = env("E2E_ANVIL_URL");
const NETWORK = env("E2E_STORAGE_NETWORK").toLowerCase();
const DOLLAR = env("E2E_DOLLAR").toLowerCase();
/** One cent in the play dollar's units (6 decimals). */
const CENT = 10_000n;
/** Anvil's development account number 10. */
const PAYER = "0xbcd4042de499d14e55001ccbb24a551f3b954096";
/** Anvil's accounts 11 and 12: the two operators the script starts. */
const OPERATORS = [
  "0x71be63f3384f5fb98995898a86b02fb2426c5788",
  "0xfabb0ac9d68b0b445fb7357272ff202c5651694a",
];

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
const read = (to: string, data: string) =>
  node<string>("eth_call", [{ to, data }, "latest"]);

/** Take the play dollars the faucet gives once, as the payer, and wait for the block. */
async function takePlayDollars() {
  const call = faucetCall(DOLLAR);
  const hash = await node<string>("eth_sendTransaction", [
    { from: PAYER, to: call.to, data: call.data },
  ]);
  for (let i = 0; i < 100; i += 1) {
    const receipt = await node<{ status: string } | null>(
      "eth_getTransactionReceipt",
      [hash],
    );
    if (receipt) {
      expect(receipt.status).toBe("0x1");
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("the faucet call was not mined");
}

async function balance(): Promise<bigint> {
  const answer = await read(
    DOLLAR,
    encodeCall(PLAY_DOLLAR_ABI, "balanceOf", [PAYER]),
  );
  return decodeReturn(PLAY_DOLLAR_ABI, "balanceOf", answer)[0] as bigint;
}

/** A new person: a key made for the run, as a person who signed up with a recovery key. */
async function signInAsNewPerson(page: Page) {
  const nsec = Buffer.from(generateSecretKey()).toString("hex");
  await page.addInitScript((key) => {
    window.localStorage.setItem("buzz.identity.nsec", key);
    window.localStorage.setItem("buzz.identity.backedUp", "1");
  }, nsec);
}

/** A server that asks a key that never signed up here for its terms (before anything else): agree, as a person would. */
async function agreeIfAsked(page: Page) {
  const again = page.getByTestId("terms-again-dialog");
  try {
    await again.waitFor({ timeout: 8_000 });
  } catch {
    return;
  }
  await page.getByTestId("onboarding-policy-age").check();
  await page.getByTestId("onboarding-policy-agree").check();
  await page.getByTestId("terms-again-agree").click();
  await expect(again).toHaveCount(0);
}

test.describe("keeping a video stored on a real local chain, server and operators", () => {
  test.skip(
    !ON_CHAIN,
    "needs the world of scripts/web-keep-e2e.sh (E2E_KEEP_CHAIN=1)",
  );
  test.setTimeout(900_000);
  // A press that cannot happen (something covers it) fails in a minute, not at the end of the whole test.
  test.use({ actionTimeout: 60_000 });

  test("post a video, keep it stored for a month with two copies: the chain holds its deals and both operators hold seats", async ({
    page,
  }) => {
    await installAnvilWallet(page, PAYER, { rpcUrl: RPC });
    await signInAsNewPerson(page);
    await takePlayDollars();
    expect(await balance()).toBe(1_000_000_000n);
    const dealsBefore = await dealCount(read, NETWORK);

    await page.goto("/?tab=everyone");
    await agreeIfAsked(page);
    const composer = page.getByTestId("social-composer");
    await expect(
      composer.getByRole("button", { name: "Add a video" }),
    ).toBeVisible({ timeout: 60_000 });
    await composer.getByTestId("social-composer-input").fill("A video to keep");
    await pickVideo(page, CLIP);
    await expect(composer.getByRole("status").first()).toHaveText(
      "Your video is ready.",
      { timeout: 240_000 },
    );
    await composer.getByTestId("social-composer-submit").click();
    // The post is on the server, and so is every file of its video: the video shows in the feed.
    await expect(page.getByTestId("post-video")).toBeVisible({
      timeout: 120_000,
    });

    // The offer after posting, and the dialog it opens.
    const offer = composer.getByTestId("social-composer-keep-offer");
    await expect(offer).toBeVisible();
    await offer.getByRole("button", { name: "Keep it stored" }).click();
    const dialog = page.getByTestId("keep-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("1 month").check();
    await dialog.getByLabel("2 copies").check();
    const price = dialog.getByTestId("keep-price");
    await expect(price).toContainText("Keeping it costs $", {
      timeout: 60_000,
    });
    const fileCount = Number(
      /This video is (\d+) files\./.exec(
        (await dialog.getByTestId("keep-file-count").textContent()) ?? "",
      )?.[1],
    );
    expect(fileCount).toBeGreaterThanOrEqual(4);
    const press = dialog.getByTestId("keep-press");
    await expect(press).toBeEnabled();
    // The price the dialog shows, in cents (the dollar has 6 decimals; the dialog rounds up to the cent).
    const shown = /\$([\d,]+)\.(\d{2})/.exec((await price.textContent()) ?? "");
    expect(
      shown,
      "the dialog shows a price in dollars and cents",
    ).not.toBeNull();
    const shownCents = BigInt(`${shown?.[1].replaceAll(",", "")}${shown?.[2]}`);
    const before = await balance();

    // One press: every file read back from the server, then the wallet signs twice for each (allow the cost, open the deal).
    await press.click();
    await expect(dialog.getByTestId("keep-done-until")).toContainText(
      "Kept by the storage network until",
      { timeout: 300_000 },
    );
    expect(await sentByAnvilWallet(page)).toHaveLength(2 * fileCount);

    // The chain: one deal per file, each opened by this account for two copies, and the dollars left the wallet.
    const dealsAfter = await dealCount(read, NETWORK);
    expect(dealsAfter - dealsBefore).toBe(fileCount);
    let paid = 0n;
    const files = new Set<string>();
    for (let id = dealsBefore; id < dealsAfter; id += 1) {
      const deal = await dealOf(read, NETWORK, BigInt(id));
      expect(deal.payer).toBe(PAYER);
      expect(deal.replicas).toBe(2);
      expect(deal.closed).toBe(false);
      files.add(deal.file);
      paid += deal.left;
    }
    expect(files.size).toBe(fileCount);
    expect(before - (await balance())).toBe(paid);
    // What the dialog showed is what was taken (rounded up to the cent), and nothing is left approved on the network.
    expect(shownCents).toBe((paid + CENT - 1n) / CENT);
    const allowed = await read(
      DOLLAR,
      encodeCall(PLAY_DOLLAR_ABI, "allowance", [PAYER, NETWORK]),
    );
    expect(decodeReturn(PLAY_DOLLAR_ABI, "allowance", allowed)[0]).toBe(0n);
    await dialog.getByTestId("keep-close").click();
    await expect(dialog).toHaveCount(0);

    // Both operators' programs fetch each file from the server, check it against its deal and take a seat: two different
    // operators on every deal, read from the chain.
    await expect
      .poll(
        async () => {
          const held: string[][] = [];
          for (let id = dealsBefore; id < dealsAfter; id += 1) {
            const seats = await Promise.all(
              [0, 1].map((n) => seatOf(read, NETWORK, BigInt(id), n)),
            );
            held.push(seats.map((s) => s.operator).sort());
          }
          return held.every(
            (seats) => seats[0] === OPERATORS[0] && seats[1] === OPERATORS[1],
          );
        },
        { timeout: 300_000, intervals: [2_000] },
      )
      .toBe(true);

    // The line under the post reads the chain: reloaded, it says the video is kept and two copies are held.
    const line = page.getByTestId("kept-line");
    await expect
      .poll(
        async () => {
          await page.reload();
          const video = page.getByTestId("post-video");
          await video
            .waitFor({ timeout: 30_000 })
            .then(() =>
              video.evaluate((el) => el.scrollIntoView({ block: "start" })),
            )
            .catch(() => undefined);
          return (
            (await line.textContent({ timeout: 10_000 }).catch(() => "")) ?? ""
          );
        },
        { timeout: 120_000, intervals: [3_000] },
      )
      .toMatch(/^Kept by the storage network until .+: 2 copies held now\.$/);

    // The author's button on the post: every file is already kept, there is nothing to pay, and nothing is sent.
    await page.getByTestId("social-keep-stored").click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("keep-price")).toContainText(
      "Every file of this video is already kept",
      { timeout: 60_000 },
    );
    await expect(dialog.getByTestId("keep-press")).toBeDisabled();
    expect(await sentByAnvilWallet(page)).toEqual([]);
    expect(await dealCount(read, NETWORK)).toBe(dealsAfter);
  });
});
