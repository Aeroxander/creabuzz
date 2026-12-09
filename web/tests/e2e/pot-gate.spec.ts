import { expect, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import { installFakePotChain } from "../helpers/fake-pot-chain";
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
 * What stands in front of backing a project on its page: no wallet in this browser, a wallet to connect, a wallet on
 * another network (switched from the page, and followed when the person switches it in the wallet), all without a
 * reload; and on a build that names no pot network, the Money card with nothing to press.
 *
 * It needs builds made by `scripts/web-pot-mock-e2e.sh`: `E2E_POT_BUILD` is "1" for the build that names the example
 * record's network and Launcher, and "0" for the same build without them. In the default build these skip.
 */
const BUILD = process.env.E2E_POT_BUILD;
const POT_BUILD = BUILD === "1";

const FOUNDER_KEY = "e1".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);
const SERVER = pubkeyOf("e2".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");
const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";

const content = () => numbersV2Content({ coordinate: COORD, now: now() });
const KEY = content().key as string;

/** A project whose record names a pot, the server's fresh record of it, and a server that offers investing (or not). */
async function openProject(page: Page, investing = true) {
  const relay = createMockRelay();
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { phase: "building" },
      tags: [["chain-key", KEY]],
    }),
  );
  relay.seed(event(39009, SERVER, content(), [["d", KEY]], now() - 60));
  await install(page, relay, null);
  await page.route("**/info", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/nostr+json",
      body: JSON.stringify({ name: "Mock server", investing, self: SERVER }),
    }),
  );
  await page.goto(projectPath(FOUNDER, "harbor"));
  const card = page.getByTestId("project-pot");
  await expect(card.getByTestId("project-pot-money")).toBeVisible({
    timeout: 20_000,
  });
  return card;
}

test.describe("the gate in front of backing", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");

  test("no wallet in this browser: it says where to open the page, with nothing to press", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installFakePotChain(page, { wallet: null });
    const card = await openProject(page);
    const gate = card.getByTestId("pot-gate");
    await expect(gate).toHaveAttribute("data-state", "no-wallet");
    await expect(gate).toHaveText(
      "Open this page in a browser with a wallet to back this project.",
    );
    await expect(gate.getByRole("button")).toHaveCount(0);
    await expectAccessible(page, "pot gate, no wallet");
  });

  test("a server that says investing is off: the card is there, no Back is offered, and Your Shares asks to connect", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const chain = await installFakePotChain(page, {
      wallet: { account: BACKER },
    });
    const card = await openProject(page, false);
    await expect(card.getByTestId("back-box")).toHaveCount(0);
    // A holder's way out is never hidden by the switch: Your Shares has its own gate, which asks for nothing by itself.
    const gate = card.getByTestId("your-shares").getByTestId("pot-gate");
    await expect(gate.getByRole("status")).toHaveText(
      "Connect your wallet to see your Shares.",
    );
    expect(chain.asked).not.toContain("eth_requestAccounts");
    expect(chain.sent).toEqual([]);
  });

  test("a wallet that shares no account: one press connects it, by keyboard, and the gate steps aside", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const chain = await installFakePotChain(page, {
      wallet: { account: BACKER },
    });
    const card = await openProject(page);
    const gate = card.getByTestId("pot-gate");
    await expect(gate).toHaveAttribute("data-state", "connect");
    await expect(gate.getByRole("status")).toHaveText(
      "Connect your wallet to back this project.",
    );
    const connect = gate.getByRole("button", { name: "Connect your wallet" });
    await connect.focus();
    await page.keyboard.press("Enter");
    // Ready: nothing stands in front of the press any more.
    await expect(gate).toHaveCount(0);
    expect(chain.asked).toContain("eth_requestAccounts");
    expect(chain.sent).toEqual([]);
  });

  test("the person says no to connecting: it says so, and the press is still there", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installFakePotChain(page, {
      wallet: { account: BACKER, refuseConnect: true },
    });
    const card = await openProject(page);
    const gate = card.getByTestId("pot-gate");
    await gate.getByRole("button", { name: "Connect your wallet" }).click();
    await expect(gate.getByRole("alert")).toBeVisible();
    await expect(gate.getByRole("alert")).not.toContainText(/0x|4001|error/i);
    await expect(
      gate.getByRole("button", { name: "Connect your wallet" }),
    ).toBeVisible();
  });

  test("a wallet on another network: Switch network moves it without a reload, and a switch made in the wallet is followed", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const chain = await installFakePotChain(page, {
      wallet: { account: BACKER, connected: true, chainId: 1 },
    });
    const card = await openProject(page);
    const gate = card.getByTestId("pot-gate");
    await expect(gate).toHaveAttribute("data-state", "wrong-network");
    await expect(gate.getByRole("status")).toHaveText(
      "Your wallet is on another network. Switch it to this project's test network to back this project.",
    );
    const loads: string[] = [];
    page.on("load", () => loads.push(page.url()));
    const switchButton = gate.getByRole("button", { name: "Switch network" });
    await switchButton.focus();
    await page.keyboard.press("Space");
    await expect(gate).toHaveCount(0);
    expect(chain.walletChain()).toBe(31337);
    expect(chain.asked).toContain("wallet_switchEthereumChain");

    // The person moves the wallet back in the wallet itself: the page hears it and says so again.
    await chain.setWalletChain(1);
    await expect(card.getByTestId("pot-gate")).toHaveAttribute(
      "data-state",
      "wrong-network",
    );
    expect(loads).toEqual([]);
    expect(chain.sent).toEqual([]);
    await expectAccessible(page, "pot gate, another network");
  });

  test("a wallet that does not know the network is offered it, from the build's own settings", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const chain = await installFakePotChain(page, {
      wallet: { account: BACKER, connected: true, chainId: 1, knows: [1] },
    });
    const card = await openProject(page);
    const gate = card.getByTestId("pot-gate");
    await gate.getByRole("button", { name: "Switch network" }).click();
    await expect(gate).toHaveCount(0);
    expect(chain.asked).toContain("wallet_addEthereumChain");
    expect(chain.walletChain()).toBe(31337);
  });
});

test.describe("a build that names no pot network", () => {
  test.skip(
    BUILD !== "0",
    "needs the plain build of scripts/web-pot-mock-e2e.sh",
  );

  test("shows the Money card and nothing to press, and never asks the wallet", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const chain = await installFakePotChain(page, {
      wallet: { account: BACKER },
    });
    const card = await openProject(page);
    await expect(card.getByTestId("pot-gate")).toHaveCount(0);
    await expect(card.getByRole("button")).toHaveCount(0);
    expect(chain.asked).toEqual([]);
  });
});
