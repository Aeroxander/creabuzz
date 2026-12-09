import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import {
  type FakePotChain,
  installFakePotChain,
  NODE_URL,
  REVERTS,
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
 * Get play dollars from a project's Back box, against a stand-in for the pot's network: the box says what the account
 * holds and offers the press once; the press sends the one call that takes them, and once it lands the figure changes and
 * the press is gone. Another account still sees it; a dollar with no play dollars to give shows nothing, and Back stays.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); anywhere else it skips.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER = pubkeyOf("e1".repeat(32));
const SERVER = pubkeyOf("e2".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");
const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const OTHER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const GIVES = 1_000_000_000n;

const numbers = numbersV2Content({ coordinate: COORD, now: now() }) as Record<
  string,
  unknown
> & { key: string; contracts: { dollar: string } };
const DOLLAR = numbers.contracts.dollar.toLowerCase();

/**
 * A play dollar that gives 1,000 once per account, an open door, and what each account holds. A take that lands marks the
 * account and adds the 1,000. `faucet: false` is a dollar with no play dollars to give: those reads are refused.
 */
async function potChain(
  page: Page,
  { faucet = true }: { faucet?: boolean } = {},
): Promise<FakePotChain> {
  const held = new Map<string, bigint>([[BACKER, 5_000_000n]]);
  const used = new Set<string>();
  const chain = await installFakePotChain(page, {
    wallet: { account: BACKER, connected: true },
    answers: {
      supportsInterface: [true],
      doorOpenNow: [true],
      quoteBack: (args) => [args[0] as bigint, args[0] as bigint, 0n, 0n],
      feeFor: [0n],
      ratePpm: [1_000n],
      balanceOf: (args, to) => [
        to === DOLLAR ? (held.get(String(args[0]).toLowerCase()) ?? 0n) : 0n,
      ],
      // A dollar with no faucet: the node answers that it has no such function, as a real one does.
      ...(faucet
        ? {
            faucetUsed: (args) => [used.has(String(args[0]).toLowerCase())],
            FAUCET_AMOUNT: [GIVES],
          }
        : { faucetUsed: REVERTS, FAUCET_AMOUNT: REVERTS }),
    },
  });
  chain.onSend = (tx) => {
    if (decodeCall(PLAY_DOLLAR_ABI, tx.data)?.name !== "faucet") return;
    used.add(tx.from);
    held.set(tx.from, (held.get(tx.from) ?? 0n) + GIVES);
  };
  return chain;
}

/** A project whose record names a pot, and the server's fresh record of it; returns the Back box. */
async function openProject(page: Page): Promise<Locator> {
  const relay = createMockRelay();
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
  const box = page.getByTestId("back-box");
  await expect(box).toBeVisible({ timeout: 20_000 });
  return box;
}

const faucetSends = (chain: FakePotChain) =>
  chain.sent.filter(
    (tx) => decodeCall(PLAY_DOLLAR_ABI, tx.data)?.name === "faucet",
  );

test.describe("getting play dollars from a project's page", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(60_000);

  test("one press sends one call; once it lands the figure changes and the press is gone", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page);
    await expect(box.getByTestId("play-dollars-held")).toHaveText(
      "You hold 5 play dollars.",
    );
    const get = box.getByRole("button", { name: "Get 1,000 play dollars" });
    await get.click();
    const dialog = page.getByTestId("play-dollars-dialog");
    await expect(dialog.getByTestId("play-dollars-words")).toHaveText(
      "You get 1,000 play dollars, once for this account. Play dollars are for trying the app: they have no value outside it.",
    );
    await expect(dialog.getByTestId("pot-dialog-play-money")).toHaveCount(1);
    await expectAccessible(page, "Get play dollars dialog");
    expect(chain.sent).toEqual([]);

    await dialog
      .getByRole("button", { name: "Take 1,000 play dollars" })
      .click();
    await expect(page.getByText("You have your play dollars.")).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(box.getByTestId("play-dollars-held")).toHaveText(
      "You hold 1,005 play dollars.",
    );
    await expect(get).toHaveCount(0);
    await expect(box.getByTestId("play-dollars-taken")).toHaveText(
      "This account already took its play dollars. Each account can take them once.",
    );
    const sent = faucetSends(chain);
    expect(chain.sent).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].from).toBe(BACKER);
    expect(sent[0].to).toBe(DOLLAR);
    expect(sent[0].chainId).toBe("0x7a69");
    // Back is still there to use the dollars.
    await expect(box.getByLabel("How many dollars?")).toBeVisible();
  });

  test("by keyboard alone: Enter opens, Escape closes and gives focus back, Space takes", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page);
    const get = box.getByRole("button", { name: "Get 1,000 play dollars" });
    await get.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("play-dollars-dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(get).toBeFocused();

    await page.keyboard.press("Enter");
    const confirm = dialog.getByRole("button", {
      name: "Take 1,000 play dollars",
    });
    for (let i = 0; i < 8; i += 1) {
      if (await confirm.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Space");
    await expect(dialog).toHaveCount(0);
    // The press is gone once they landed: focus is on the sentence in its place, not lost to the page.
    await expect(box.getByTestId("play-dollars-taken")).toBeFocused();
    expect(faucetSends(chain)).toHaveLength(1);
  });

  test("an account that took them is told so; a second account still sees the press", async ({
    page,
  }) => {
    const chain = await potChain(page);
    const box = await openProject(page);
    await box.getByRole("button", { name: "Get 1,000 play dollars" }).click();
    await page
      .getByTestId("play-dollars-dialog")
      .getByRole("button", { name: "Take 1,000 play dollars" })
      .click();
    await expect(box.getByTestId("play-dollars-taken")).toBeVisible();

    await chain.setAccount(OTHER);
    await expect(
      box.getByRole("button", { name: "Get 1,000 play dollars" }),
    ).toBeVisible();
    await expect(box.getByTestId("play-dollars-held")).toHaveText(
      "You hold 0.00 play dollars.",
    );
  });

  test("too few dollars while the play dollars are still there: the Back dialog points at them", async ({
    page,
  }) => {
    await potChain(page);
    const box = await openProject(page);
    await expect(
      box.getByRole("button", { name: "Get 1,000 play dollars" }),
    ).toBeVisible();
    await box.getByLabel("How many dollars?").fill("25");
    await box.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByTestId("back-dialog").getByTestId("back-short"),
    ).toHaveText(
      "You hold 5 play dollars, which is less than the 25 this needs. Nothing was taken. Close this and enter less, or get your 1,000 play dollars first.",
    );
  });

  test("a read the node did not answer says so, and Try again brings the press back", async ({
    page,
  }) => {
    await potChain(page);
    // The node does not answer the first reads of the play dollars (a moment's failure), then does again.
    let down = true;
    await page.route(`${NODE_URL}/**`, async (route) => {
      const body = JSON.parse(route.request().postData() ?? "{}") as {
        id?: number;
        method?: string;
        params?: { data?: string }[];
      };
      const data = body.params?.[0]?.data;
      if (
        down &&
        body.method === "eth_call" &&
        typeof data === "string" &&
        decodeCall(PLAY_DOLLAR_ABI, data)?.name === "faucetUsed"
      )
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: body.id ?? 1,
            error: { code: -32000, message: "header not found" },
          }),
        });
      await route.fallback();
    });
    const box = await openProject(page);
    const failed = box.getByTestId("play-dollars-read-failed");
    await expect(failed).toContainText(
      "Your play dollars could not be read from the network. Nothing was taken. Try again in a moment.",
    );
    await expect(failed).not.toContainText(/did not go through|header/);
    await expectAccessible(page, "Play dollars read failed");

    down = false;
    const retry = failed.getByRole("button", { name: "Try again" });
    await retry.focus();
    await page.keyboard.press("Enter");
    const get = box.getByRole("button", { name: "Get 1,000 play dollars" });
    await expect(get).toBeVisible();
    await expect(failed).toHaveCount(0);
    // The Try again button is gone: focus is on the press in its place.
    await expect(get).toBeFocused();
  });

  test("a dollar with no play dollars to give: no press, no figure, and Back is still there", async ({
    page,
  }) => {
    const chain = await potChain(page, { faucet: false });
    const box = await openProject(page);
    await expect(box.getByLabel("How many dollars?")).toBeVisible();
    await expect
      .poll(() => chain.reads.some((r) => r.name === "faucetUsed"))
      .toBe(true);
    await expect(box.getByTestId("play-dollars")).toHaveCount(0);
    await expect(box.getByTestId("play-dollars-read-failed")).toHaveCount(0);
    await expect(box.getByRole("button", { name: /play dollars/ })).toHaveCount(
      0,
    );
  });
});
