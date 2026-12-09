import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import {
  PLAY_DOLLAR_ABI,
  TREASURY_ABI,
} from "@creaton/core/pot/abis.generated.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import {
  type FakePotChain,
  failReads,
  HEAD_BLOCK,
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
 * Your Shares in full on a project's page, with a browser wallet, against a stand-in for the pot's network: what is held
 * and what taking it all out gives, what this browser paid in, the play dollars, how long the Shares have been held (from
 * the account's own transfers on the pot's node), and this browser's own list of Backs and Take outs. None of the extras
 * can take Take out away.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); anywhere else it skips.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER = pubkeyOf("e1".repeat(32));
const SERVER = pubkeyOf("e2".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");
const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const ZERO = `0x${"0".repeat(40)}`;
const SHARE = 1_000_000_000_000_000_000n;
/** The standard `Transfer(address,address,uint256)` topic, typed here apart from the app's own ABI. */
const TRANSFER =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const word = (hex: string) =>
  `0x${hex.replace(/^0x/, "").toLowerCase().padStart(64, "0")}`;

const content = () =>
  numbersV2Content({ coordinate: COORD, now: now() }) as Record<
    string,
    unknown
  > & {
    key: string;
    contracts: { dollar: string; shares: string; treasury: string };
  };
const { contracts } = content();
const DOLLAR = contracts.dollar.toLowerCase();
const SHARES = contracts.shares.toLowerCase();

/**
 * The pot's answers: 98 hundredths of a Share per dollar, a 2% fee, a Share that takes out for 2 dollars, a time unit of
 * ten minutes, play dollars already taken, and what the backer holds. A Back that lands adds its Shares and a Take out
 * takes them away, each with its transfer in the node's logs, as the chain would.
 */
async function potChain(
  page: Page,
  {
    shares = 0n,
    since = null,
  }: { shares?: bigint; since?: number | null } = {},
) {
  const held = { dollars: 100_000_000n, shares: shares * SHARE };
  const chain = await installFakePotChain(page, {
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
      balanceOf: (_args, to) => [
        to === DOLLAR ? held.dollars : to === SHARES ? held.shares : 0n,
      ],
      pauseGate: [ZERO],
      parkedOf: [0n],
      quoteTakeOut: (args) => [
        ((args[1] as bigint) * 2_000_000n) / SHARE,
        0n,
        0n,
      ],
      unit: [600n],
      faucetUsed: [true],
      FAUCET_AMOUNT: [1_000_000_000n],
    },
  });
  const transfer = (from: string, to: string, value: bigint, block: number) =>
    chain.logs.push({
      address: SHARES,
      topics: [TRANSFER, word(from), word(to)],
      data: word(value.toString(16)),
      block,
    });
  if (since !== null) transfer(ZERO, BACKER, held.shares, since);
  chain.onSend = (tx) => {
    const back = decodeCall(PLAY_DOLLAR_ABI, tx.data);
    if (back?.name === "transferAndCall") {
      const paid = back.args[1] as bigint;
      const bought = (paid * SHARE * 98n) / 100_000_000n;
      held.dollars -= paid;
      held.shares += bought;
      transfer(ZERO, BACKER, bought, HEAD_BLOCK);
      return;
    }
    const leave = decodeCall(TREASURY_ABI, tx.data);
    if (leave?.name === "leave") {
      held.shares -= leave.args[0] as bigint;
      transfer(BACKER, ZERO, leave.args[0] as bigint, HEAD_BLOCK);
    }
  };
  return chain;
}

/** A project whose record names a pot, and the server's fresh record of it; returns Your Shares. */
async function openProject(page: Page): Promise<Locator> {
  const relay = createMockRelay();
  const numbers = content();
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
  const yours = page.getByTestId("your-shares");
  await expect(yours).toBeVisible({ timeout: 20_000 });
  return yours;
}

const sends = (chain: FakePotChain) =>
  chain.asked.filter((method) => method === "eth_sendTransaction").length;

test.describe("Your Shares in full on a project's page", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(60_000);

  test("after a Back lands: the new Shares, what was paid in from this browser, the play dollars, since when, and the Back in this browser's list", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const yours = await openProject(page);
    await expect(yours.getByTestId("holding-shares")).toHaveText("0 Shares");
    await expect(yours.getByTestId("holding-dollars")).toHaveText("100");
    await expect(yours.getByText("Play dollars you hold")).toBeVisible();
    // Nothing paid in from here yet, nothing held, nothing remembered.
    await expect(yours.getByTestId("holding-paid-in")).toHaveCount(0);
    await expect(yours.getByTestId("holding-held-since")).toHaveCount(0);
    await expect(yours.getByTestId("history")).toHaveCount(0);

    const box = page.getByTestId("back-box");
    await box.getByLabel("How many dollars?").fill("25");
    await box.getByRole("button", { name: "Back", exact: true }).click();
    const dialog = page.getByTestId("back-dialog");
    await dialog.getByRole("button", { name: "Back with 25 dollars" }).click();
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);

    await expect(yours.getByTestId("holding-shares")).toHaveText("24 Shares");
    await expect(yours.getByTestId("holding-cash")).toHaveText("49 dollars");
    await expect(yours.getByTestId("holding-paid-in")).toHaveText("25 dollars");
    await expect(
      yours.getByText("You paid in, from this browser"),
    ).toBeVisible();
    await expect(yours.getByTestId("holding-dollars")).toHaveText("75");
    // Bought in the newest block: under one unit, so the day is said, never "0 weeks".
    await expect(yours.getByTestId("holding-held-since")).toHaveText(
      /^You backed \d{1,2} [A-Z][a-z]{2} \d{4}\.$/,
    );
    const history = yours.getByTestId("history");
    await expect(
      history.getByRole("heading", { name: "Your Backs and Take outs" }),
    ).toBeVisible();
    await expect(history.getByTestId("history-step")).toHaveCount(1);
    await expect(history.getByTestId("history-step")).toHaveText(
      /: backed with 25 dollars and got about 24 Shares$/,
    );
    await expect(history.getByText(/^Kept in this browser only/)).toBeVisible();
    await expect(
      yours.getByRole("button", { name: "Take out", exact: true }),
    ).toBeVisible();
    await expectAccessible(page, "Your Shares in full");

    // This browser's memory outlives the page: after a reload the Back is still listed and still counted.
    await page.reload();
    const again = page.getByTestId("your-shares");
    await expect(again.getByTestId("holding-paid-in")).toHaveText(
      "25 dollars",
      { timeout: 20_000 },
    );
    await expect(again.getByTestId("history-step")).toHaveCount(1);
  });

  test("a dollar or quote read that fails leaves its line out and Take out in place", async ({
    page,
  }) => {
    await potChain(page, { shares: 10n });
    await failReads(
      page,
      (name, to) =>
        (name === "balanceOf" && to === DOLLAR) || name === "quoteTakeOut",
    );
    const yours = await openProject(page);
    await expect(yours.getByTestId("holding-shares")).toHaveText("10 Shares");
    await expect(
      yours.getByRole("button", { name: "Take out", exact: true }),
    ).toBeVisible();
    await expect(yours.getByTestId("holding-cash")).toHaveCount(0);
    await expect(yours.getByTestId("holding-dollars")).toHaveCount(0);
    await expect(yours.getByTestId("holding-read-failed")).toHaveCount(0);
  });

  test("a Take out lands: this browser's list says what it got, as 'about', and the held-since line goes with the Shares", async ({
    page,
  }) => {
    const chain = await potChain(page, { shares: 10n, since: 10 });
    const yours = await openProject(page);
    await expect(yours.getByTestId("holding-held-since")).toBeVisible();
    await yours.getByRole("button", { name: "Take out", exact: true }).click();
    const dialog = page.getByTestId("takeout-dialog");
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toBe(1);
    await expect(yours.getByTestId("holding-none")).toBeVisible();
    await expect(yours.getByTestId("history-step")).toHaveText(
      /: took out 10 Shares and got about 20 dollars$/,
    );
    await expect(yours.getByTestId("holding-held-since")).toHaveCount(0);
    // A Take out is not money paid in.
    await expect(yours.getByTestId("holding-paid-in")).toHaveCount(0);
  });

  test("since when: from the account's own transfers on the pot's node, and left out when the node gives no logs", async ({
    page,
  }) => {
    // Bought 990 blocks ago at 12 seconds a block, with a unit of 600 seconds: 19 whole units.
    const chain = await potChain(page, { shares: 10n, since: 10 });
    const yours = await openProject(page);
    await expect(yours.getByTestId("holding-held-since")).toHaveText(
      "You have held it for 19 weeks.",
    );

    chain.logsDown = true;
    const asked = chain.logAsks;
    await page.reload();
    const again = page.getByTestId("your-shares");
    await expect(again.getByTestId("holding-shares")).toHaveText("10 Shares", {
      timeout: 20_000,
    });
    // The read was made and failed: no line, and Take out stays.
    await expect.poll(() => chain.logAsks).toBeGreaterThan(asked);
    await expect(again.getByTestId("holding-held-since")).toHaveCount(0);
    await expect(
      again.getByRole("button", { name: "Take out", exact: true }),
    ).toBeVisible();
    await expect(again.getByTestId("holding-cash")).toHaveText("20 dollars");
  });
});
