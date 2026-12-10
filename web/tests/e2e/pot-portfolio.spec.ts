import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { TREASURY_ABI } from "@creaton/core/pot/abis.generated.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import {
  numbersV2Content,
  withTasks,
} from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import {
  type FakePotChain,
  failReads,
  installFakePotChain,
} from "../helpers/fake-pot-chain";
import {
  coordOf,
  event,
  install,
  now,
  projectRecord,
  pubkeyOf,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * Your Shares across projects on the portfolio page, with a browser wallet, against a stand-in for the pot's network:
 * every project whose server record lists the account, each row's figures read from the chain (not the record), Take out
 * on the row, and a read that fails said, never "none".
 *
 * The rows need the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); the plain build (`E2E_POT_BUILD=0`)
 * shows no list at all.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";
const PLAIN_BUILD = process.env.E2E_POT_BUILD === "0";

const FOUNDER = pubkeyOf("e1".repeat(32));
const SERVER = pubkeyOf("e2".repeat(32));
const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const STRANGER = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";
const ZERO = `0x${"0".repeat(40)}`;
const SHARE = 1_000_000_000_000_000_000n;

type Content = Record<string, unknown> & {
  key: string;
  holders: { account: string }[];
  contracts: Record<string, string>;
};

/** The server's record of a project's pot: the example, moved to the project, then changed by `patch`. */
const content = (id: string, patch: (c: Content) => void = () => {}) =>
  numbersV2Content({
    coordinate: coordOf(FOUNDER, id),
    now: now(),
    patch: (c) => patch(c as Content),
  }) as Content;

const HARBOR = content("harbor").contracts;
/** The mill's pot has contracts of its own, so the chain answers it apart. */
const MILL = {
  treasury: `0x${"a1".repeat(20)}`,
  shares: `0x${"a2".repeat(20)}`,
};

/**
 * The pot's answers: what the backer holds in each project, by the contract asked (10 Shares in the harbor, 4 in the
 * mill, whatever the record says), and a Share that takes out for 2 dollars. A Take out that lands takes its Shares away.
 */
async function potChain(
  page: Page,
  account = BACKER,
  connected = true,
  chainId?: number,
  /** What a take-out leaves owed for a task, in dollar units (money set aside for one). */
  owed = 0n,
) {
  const held: Record<string, bigint> = {
    [HARBOR.shares.toLowerCase()]: 10n * SHARE,
    [MILL.shares]: 4n * SHARE,
  };
  const sharesOf: Record<string, string> = {
    [HARBOR.treasury.toLowerCase()]: HARBOR.shares.toLowerCase(),
    [MILL.treasury]: MILL.shares,
  };
  const chain = await installFakePotChain(page, {
    wallet: { account, connected, ...(chainId ? { chainId } : {}) },
    answers: {
      supportsInterface: [true],
      doorOpenNow: [true],
      balanceOf: (args, to) => [
        (args[0] as string).toLowerCase() === BACKER ? (held[to] ?? 0n) : 0n,
      ],
      pauseGate: [ZERO],
      parkedOf: [0n],
      quoteTakeOut: (args) => [
        ((args[1] as bigint) * 2_000_000n) / SHARE,
        owed,
        0n,
      ],
      unit: [600n],
      faucetUsed: [true],
      FAUCET_AMOUNT: [1_000_000_000n],
    },
  });
  chain.onSend = (tx) => {
    const leave = decodeCall(TREASURY_ABI, tx.data);
    if (leave?.name === "leave")
      held[sharesOf[tx.to.toLowerCase()]] -= leave.args[0] as bigint;
  };
  return chain;
}

/**
 * Three projects with a pot: the harbor and the mill list the backer, the orchard does not. `sale` adds an old raise, so
 * the page shows raises (and their card's own Connect). Returns the relay.
 */
async function openPortfolio(page: Page, { sale = false, tasks = false } = {}) {
  const relay = createMockRelay();
  if (sale)
    relay.seed(
      projectRecord(FOUNDER, "kiln", "Kiln", now() - 3_000, {
        content: { stage: "live" },
        tags: [
          ["chain", "31337"],
          ["auction", `0x${"a7".repeat(20)}`],
        ],
      }),
    );
  const projects = [
    // `tasks`: the harbor's record lists the project's tasks, so its page has the list of money to claim.
    [
      "harbor",
      "Harbor",
      tasks ? content("harbor", withTasks()) : content("harbor"),
    ],
    [
      "mill",
      "Mill",
      content("mill", (c) => {
        c.contracts.treasury = MILL.treasury;
        c.contracts.shares = MILL.shares;
      }),
    ],
    [
      "orchard",
      "Orchard",
      content("orchard", (c) => {
        c.holders = c.holders.filter((h) => h.account !== BACKER);
      }),
    ],
  ] as const;
  for (const [id, name, numbers] of projects) {
    relay.seed(
      projectRecord(FOUNDER, id, name, now() - 3_000, {
        content: { phase: "building" },
        tags: [["chain-key", numbers.key]],
      }),
    );
    relay.seed(event(39009, SERVER, numbers, [["d", numbers.key]], now() - 60));
  }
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
  return relay;
}

const rowOf = (list: Locator, name: string) =>
  list.getByTestId("your-shares-row").filter({ hasText: name });

const sends = (chain: FakePotChain) =>
  chain.sent.map((tx) => ({
    to: tx.to.toLowerCase(),
    name: decodeCall(TREASURY_ABI, tx.data)?.name,
  }));

test.describe("Your Shares across projects on the portfolio page", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(60_000);

  test("two projects held, one not: each row's figures come from the chain, not the record", async ({
    page,
  }) => {
    await potChain(page);
    await openPortfolio(page);
    await page.goto("/portfolio");
    const list = page.getByTestId("your-shares-list");
    await expect(
      list.getByRole("heading", { name: "Your Shares" }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(list.getByTestId("your-shares-row")).toHaveCount(2);
    const harbor = rowOf(list, "Harbor");
    const mill = rowOf(list, "Mill");
    // The record says 345,744 Shares; the chain says 10, and the row says what the chain says.
    await expect(harbor.getByTestId("your-shares-held")).toHaveText(
      "10 Shares",
    );
    await expect(harbor.getByTestId("your-shares-cash")).toHaveText(
      "20 dollars",
    );
    await expect(mill.getByTestId("your-shares-held")).toHaveText("4 Shares");
    await expect(mill.getByTestId("your-shares-cash")).toHaveText("8 dollars");
    await expect(list.getByText(/345,744/)).toHaveCount(0);
    await expect(rowOf(list, "Orchard")).toHaveCount(0);
    // Every record was read and checked: nothing more is said.
    await expect(list.getByTestId("your-shares-note")).toHaveCount(0);
    await expect(harbor.getByRole("link", { name: "Harbor" })).toHaveAttribute(
      "href",
      /\/launchpad\/harbor\?/,
    );
    await expect(
      list.getByRole("button", { name: "Take out of Harbor" }),
    ).toBeVisible();
    await expectAccessible(page, "Your Shares across projects");
  });

  test("Take out from a row, by keyboard alone: Escape gives focus back, and the row says what is left", async ({
    page,
  }) => {
    const chain = await potChain(page);
    await openPortfolio(page);
    await page.goto("/portfolio");
    const list = page.getByTestId("your-shares-list");
    const mill = rowOf(list, "Mill");
    await expect(mill.getByTestId("your-shares-held")).toHaveText("4 Shares", {
      timeout: 20_000,
    });
    const millOut = list.getByRole("button", { name: "Take out of Mill" });
    await millOut.focus();
    await page.keyboard.press("Space");
    const dialog = page.getByTestId("takeout-dialog");
    await expect(dialog.getByTestId("takeout-shares")).toHaveText("4 Shares");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(millOut).toBeFocused();

    const harborOut = list.getByRole("button", { name: "Take out of Harbor" });
    await harborOut.focus();
    await page.keyboard.press("Enter");
    await expect(dialog.getByTestId("takeout-shares")).toHaveText("10 Shares");
    await expect(dialog.getByTestId("takeout-cash")).toHaveText("20 dollars");
    const confirm = dialog.getByRole("button", { name: "Take out 10 Shares" });
    for (let i = 0; i < 12; i += 1) {
      if (await confirm.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    expect(sends(chain)).toEqual([
      { to: HARBOR.treasury.toLowerCase(), name: "leave" },
    ]);
    // Read again from the chain: nothing left in the harbor, and focus is on the sentence in Take out's place.
    const harbor = rowOf(list, "Harbor");
    const none = harbor.getByTestId("your-shares-none-here");
    await expect(none).toHaveText("You hold no Shares in this project.");
    await expect(none).toBeFocused();
    await expect(mill.getByTestId("your-shares-held")).toHaveText("4 Shares");
  });

  test("money set aside for a task: Take out says it is claimed on the project's page, and links there", async ({
    page,
  }) => {
    await potChain(page, BACKER, true, undefined, 3_000_000n);
    await openPortfolio(page, { tasks: true });
    await page.goto("/portfolio");
    const list = page.getByTestId("your-shares-list");
    const harborOut = list.getByRole("button", { name: "Take out of Harbor" });
    await harborOut.click({ timeout: 20_000 });
    const dialog = page.getByTestId("takeout-dialog");
    await expect(dialog.getByTestId("takeout-note")).toContainText(
      "What you are owed is claimed on the project's page.",
    );
    await expect(dialog.getByTestId("takeout-note")).not.toContainText(
      "phone app",
    );
    await expect(
      dialog.getByRole("link", { name: "Open the project's page to claim" }),
    ).toHaveAttribute("href", /\/launchpad\/harbor\?/);
  });

  test("a read that fails is said, never 'none', and Try again finds the rows", async ({
    page,
  }) => {
    await potChain(page);
    const relay = await openPortfolio(page);
    relay.refuseReads((filter) =>
      filter.kinds?.includes(39009) ? "error: the records are not there" : null,
    );
    await page.goto("/portfolio");
    const list = page.getByTestId("your-shares-list");
    const failed = list.getByTestId("your-shares-failed");
    await expect(failed).toContainText(
      "What you hold in Harbor, Mill, Orchard could not be checked right now.",
      { timeout: 20_000 },
    );
    await expect(list.getByTestId("your-shares-note")).toHaveText(
      "This list may be missing a project. Open a project's page to see what you hold there.",
    );
    await expect(
      list.getByText(/You hold no Shares in the projects/),
    ).toHaveCount(0);

    relay.refuseReads(null);
    const again = failed.getByRole("button", { name: "Try again" });
    await again.focus();
    await page.keyboard.press("Enter");
    await expect(list.getByTestId("your-shares-row")).toHaveCount(2);
    await expect(failed).toHaveCount(0);
    // The button is gone with the failure: focus goes to the section's heading, not the page.
    await expect(
      list.getByRole("heading", { name: "Your Shares" }),
    ).toBeFocused();

    // A row whose chain read fails says so on that row alone, with its own Try again.
    const trouble = await failReads(
      page,
      (name, to) => name === "balanceOf" && to === MILL.shares,
    );
    await page.reload();
    const mill = rowOf(page.getByTestId("your-shares-list"), "Mill");
    await expect(mill.getByTestId("your-shares-row-failed")).toContainText(
      "What you hold could not be read from the network. Your money is not affected.",
      { timeout: 20_000 },
    );
    await expect(
      rowOf(page.getByTestId("your-shares-list"), "Harbor").getByTestId(
        "your-shares-held",
      ),
    ).toHaveText("10 Shares");
    trouble.down = false;
    await mill.getByRole("button", { name: "Try again for Mill" }).click();
    await expect(mill.getByTestId("your-shares-held")).toHaveText("4 Shares");
  });

  test("no wallet connected: the page asks once, and connecting lists the rows", async ({
    page,
  }) => {
    await potChain(page, BACKER, false);
    await openPortfolio(page);
    await page.goto("/portfolio");
    const list = page.getByTestId("your-shares-list");
    const connect = list.getByRole("button", { name: "Connect your wallet" });
    await expect(connect).toBeVisible({ timeout: 20_000 });
    // The old holdings card does not ask a second time.
    await expect(page.getByRole("button", { name: /^Connect/ })).toHaveCount(1);
    await connect.focus();
    await page.keyboard.press("Enter");
    await expect(list.getByTestId("your-shares-row")).toHaveCount(2);
    await expect(
      rowOf(list, "Harbor").getByTestId("your-shares-held"),
    ).toHaveText("10 Shares");
  });

  test("while the server's project list is still read, the section says it is looking, never 'none'", async ({
    page,
  }) => {
    await potChain(page);
    const relay = await openPortfolio(page);
    // The project list (its pages of project records) is held until the step below.
    relay.holdReads(
      (filter) =>
        Boolean(filter.kinds?.includes(37001)) && filter["#d"] === undefined,
    );
    await page.goto("/portfolio");
    const list = page.getByTestId("your-shares-list");
    await expect(
      list.getByText("Looking for the projects you hold Shares in…"),
    ).toBeVisible({ timeout: 20_000 });
    // Give a list read on nothing the time to answer: it must not say "none".
    await page.waitForTimeout(1_500);
    await expect(list.getByTestId("your-shares-note")).toHaveCount(0);
    relay.releaseReads();
    await expect(list.getByTestId("your-shares-row")).toHaveCount(2, {
      timeout: 20_000,
    });
    await expect(list.getByTestId("your-shares-note")).toHaveCount(0);
  });

  test("raises shown and a wallet on another network: the list itself says to switch, as no other card asks", async ({
    page,
  }) => {
    await potChain(page, BACKER, true, 1);
    await openPortfolio(page, { sale: true });
    await page.goto("/portfolio");
    // Raises are shown (signed out, the community points card is drawn only on that page), and the raises' card knows
    // the wallet's account, so it offers no Connect of its own.
    await expect(
      page.getByRole("heading", { name: "Your community points" }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("portfolio-backing-no-wallet")).toHaveCount(
      0,
    );
    const list = page.getByTestId("your-shares-list");
    const change = list.getByRole("button", { name: "Switch network" });
    await expect(change).toBeVisible({ timeout: 20_000 });
    await change.focus();
    await page.keyboard.press("Enter");
    await expect(list.getByTestId("your-shares-row")).toHaveCount(2, {
      timeout: 20_000,
    });
  });

  test("an account no record lists: none is said, as every record was read", async ({
    page,
  }) => {
    await potChain(page, STRANGER);
    await openPortfolio(page);
    await page.goto("/portfolio");
    const list = page.getByTestId("your-shares-list");
    await expect(list.getByTestId("your-shares-note")).toHaveText(
      "You hold no Shares in the projects this server lists.",
      { timeout: 20_000 },
    );
    await expect(list.getByTestId("your-shares-row")).toHaveCount(0);
  });

  test("more projects than one look checks: it says how many of how many, and Check more projects finds the rest, by keyboard", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await potChain(page);
    // 305 projects with a pot, more than one page of the server's list (300): the harbor is the newest and the mill the
    // oldest, both list the backer; none between them does.
    const relay = createMockRelay();
    const seed = (id: string, name: string, numbers: Content, age: number) => {
      relay.seed(
        projectRecord(FOUNDER, id, name, now() - 3_000 - age, {
          content: { phase: "building" },
          tags: [["chain-key", numbers.key]],
        }),
      );
      relay.seed(
        event(39009, SERVER, numbers, [["d", numbers.key]], now() - 60),
      );
    };
    seed("harbor", "Harbor", content("harbor"), 0);
    for (let i = 1; i <= 303; i += 1)
      seed(
        `field${i}`,
        `Field ${i}`,
        content(`field${i}`, (c) => {
          c.holders = c.holders.filter((h) => h.account !== BACKER);
        }),
        i,
      );
    seed(
      "mill",
      "Mill",
      content("mill", (c) => {
        c.contracts.treasury = MILL.treasury;
        c.contracts.shares = MILL.shares;
      }),
      304,
    );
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
    await page.goto("/portfolio");
    const list = page.getByTestId("your-shares-list");
    const coverage = list.getByTestId("your-shares-coverage");
    // The first look checks the newest 200 of the 300 projects read: it says so, and never "none".
    await expect(coverage).toContainText(
      "Checked 200 of 300 projects for your Shares.",
      { timeout: 30_000 },
    );
    await expect(list.getByTestId("your-shares-row")).toHaveCount(1);
    await expect(rowOf(list, "Harbor")).toHaveCount(1);
    await expect(list.getByText(/You hold no Shares/)).toHaveCount(0);

    const more = coverage.getByRole("button", { name: "Check more projects" });
    await more.focus();
    await page.keyboard.press("Enter");
    // Every project read is checked; the server has more, and the press stays where focus is.
    await expect(coverage).toContainText(
      "Checked 300 projects for your Shares. The server lists more.",
      { timeout: 30_000 },
    );
    await expect(more).toBeFocused();
    await expect(rowOf(list, "Mill")).toHaveCount(0);

    await page.keyboard.press(" ");
    // The server's next projects are read and checked: the mill is found, and with nothing left to check the press is gone
    // and focus goes to the section's heading.
    await expect(rowOf(list, "Mill")).toHaveCount(1, { timeout: 30_000 });
    await expect(list.getByTestId("your-shares-row")).toHaveCount(2);
    await expect(more).toHaveCount(0);
    await expect(coverage).toHaveText("");
    await expect(
      list.getByRole("heading", { name: "Your Shares" }),
    ).toBeFocused();
    await expect(
      rowOf(list, "Mill").getByTestId("your-shares-held"),
    ).toHaveText("4 Shares");
  });
});

test.describe("Your Shares across projects on a build with no pot network", () => {
  test.skip(
    !PLAIN_BUILD,
    "needs the plain build of scripts/web-pot-mock-e2e.sh",
  );

  test("no list is drawn", async ({ page }) => {
    await potChain(page);
    await openPortfolio(page);
    await page.goto("/portfolio");
    await expect(page.getByTestId("portfolio-page")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId("your-shares-list")).toHaveCount(0);
  });
});
