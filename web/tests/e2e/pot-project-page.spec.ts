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
  openAs,
  projectPath,
  projectRecord,
  pubkeyOf,
  type Relay,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * The old kit steps aside on a project's page where the money is the pot's.
 *
 * A project whose record names a pot shows its Money card (and, on a build that names the pot's network, Your Shares),
 * and none of the old kit: no sale price, no sale terms, no Treasury tab, no bid dialog from a shared bid link, and its
 * founder gets the small settings rather than the sale's. A project with no money gets none of the old kit on a build
 * that names a pot network, and keeps it on one that does not. An old-kit project keeps everything, the way out first:
 * its Treasury (or Funds) tab and the panel to leave with a part of the money. A record with both is on the pot for
 * money: its old cards and its Treasury tab stay for reading and leaving, and the old sale takes no bid.
 *
 * It runs in both builds of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1` and `0`); the steps that differ say so.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER_KEY = "f1".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);
const SERVER = pubkeyOf("f2".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");
const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const DAO = `0x${"da".repeat(20)}`;
const AUCTION = `0x${"a1".repeat(20)}`;
const CLAIM_STAKE = `0x${"a3".repeat(20)}`;

const numbers = numbersV2Content({ coordinate: COORD, now: now() }) as Record<
  string,
  unknown
> & { key: string };
const KEY = numbers.key;

/** A project past its first draft, in the shape each case gives it. */
function seedProject(
  relay: Relay,
  extra: { content?: Record<string, unknown>; tags?: string[][] },
) {
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { stage: "live", phase: "building", ...extra.content },
      tags: [["chain", "31337"], ...(extra.tags ?? [])],
    }),
  );
}

/** The community's organisation bound to a DAO (`buzz org bind`): the whole community's, no one project's. */
const seedOrgRoot = (relay: Relay) =>
  relay.seed(
    event(
      37010,
      pubkeyOf("f3".repeat(32)),
      { name: "Community", onchain: { chain: "31337", dao: DAO, boundAt: 1 } },
      [["d", "root"]],
      now() - 2_500,
    ),
  );

/** The server's fresh record of the project's pot. */
const seedNumbers = (relay: Relay) =>
  relay.seed(event(39009, SERVER, numbers, [["d", KEY]], now() - 60));

/** The DAO the project was made into, known from its receipt: the Treasury tab's way out. */
const seedSummon = (relay: Relay) =>
  relay.seed(
    event(
      47005,
      FOUNDER,
      { dao: DAO },
      [
        ["a", COORD],
        ["kind", "summon"],
        ["tx", `0x${"5c".repeat(32)}`],
      ],
      now() - 2_000,
    ),
  );

/**
 * The pot's network and a wallet holding nothing, the server's word (investing on, its signing key), and a node for the
 * old kit's reads that knows nothing: those cards say they could not read, which is all these steps need of them.
 */
async function open(page: Page, relay: Relay, key: string | null = null) {
  await installFakePotChain(page, {
    wallet: { account: BACKER, connected: true },
    answers: {
      supportsInterface: [true],
      doorOpenNow: [true],
      balanceOf: [0n],
      ratePpm: [1_000n],
      faucetUsed: [true],
    },
  });
  await page.route("**/old-kit-rpc", (route) => {
    const { id, method } = JSON.parse(route.request().postData() ?? "{}");
    const reply = (body: Record<string, unknown>) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ jsonrpc: "2.0", id: id ?? 1, ...body }),
      });
    if (method === "eth_chainId") return reply({ result: "0x7a69" });
    if (method === "eth_blockNumber") return reply({ result: "0x10" });
    return reply({ error: { code: -32601, message: `no ${method}` } });
  });
  await page.addInitScript(() =>
    window.localStorage.setItem(
      "buzz.launchpad.rpc",
      `${window.location.origin}/old-kit-rpc`,
    ),
  );
  await install(page, relay, key);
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
}

const tab = (page: Page, name: string) =>
  page.getByRole("tablist").getByRole("tab", { name, exact: true });

/** Wait for the page's tabs, then for what the project's kit decides (the Money card, or the overview's first card). */
async function pageReady(page: Page) {
  await expect(tab(page, "Overview")).toBeVisible({ timeout: 20_000 });
}

test.describe("the old kit on a project's page", () => {
  test.setTimeout(60_000);

  test("a pot project past its draft shows its Money and none of the old kit", async ({
    page,
  }) => {
    const relay = createMockRelay();
    seedProject(relay, { tags: [["chain-key", KEY]] });
    seedNumbers(relay);
    await open(page, relay);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await pageReady(page);
    await expect(page.getByTestId("project-pot")).toBeVisible({
      timeout: 20_000,
    });
    if (POT_BUILD) {
      await expect(page.getByTestId("your-shares")).toBeVisible();
      await expect(page.getByTestId("back-box")).toBeVisible();
    }
    // What the project is, in the founder's words: no sale price and no table of empty sale terms.
    await expect(page.getByTestId("idea-overview")).toBeVisible();
    await expect(page.getByTestId("launch-sale-price")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Raise terms" }),
    ).toHaveCount(0);
    await expect(tab(page, "Treasury")).toHaveCount(0);
    await expect(tab(page, "Funds")).toHaveCount(0);
    await expectAccessible(page, "a pot project's page");

    // An old link to the Treasury tab opens the overview; an old bid link opens nothing.
    await page.goto(`${projectPath(FOUNDER, "harbor")}&tab=treasury`);
    await pageReady(page);
    await expect(tab(page, "Overview")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByTestId("ragequit-panel")).toHaveCount(0);
    await page.goto(`${projectPath(FOUNDER, "harbor")}&action=bid`);
    await pageReady(page);
    await expect(page.getByTestId("project-pot")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole("dialog", { name: "Back Harbor" })).toHaveCount(
      0,
    );

    // Its founder gets no sale checklist, and the small settings, never the sale's.
    await openAs(page, FOUNDER_KEY, projectPath(FOUNDER, "harbor"));
    await expect(page.getByTestId("project-pot")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator('[data-testid^="sale-step-"]')).toHaveCount(0);
    await page.goto(`${projectPath(FOUNDER, "harbor")}&tab=manage`);
    await expect(page.getByTestId("contributor-settings")).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByRole("heading", { name: "Terms and status" }),
    ).toHaveCount(0);
  });

  test("a project with no money: none of the old kit where a pot can be opened, all of it elsewhere", async ({
    page,
  }) => {
    const relay = createMockRelay();
    seedProject(relay, {});
    await open(page, relay);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await pageReady(page);
    if (POT_BUILD) {
      await expect(page.getByTestId("idea-overview")).toBeVisible();
      await expect(page.getByTestId("launch-sale-price")).toHaveCount(0);
      await expect(tab(page, "Treasury")).toHaveCount(0);
    } else {
      // No pot network named: nothing new to open it with, so the page is as it was.
      await expect(page.getByTestId("launch-sale-price")).toBeVisible();
      await expect(tab(page, "Treasury")).toBeVisible();
      await expect(page.getByTestId("idea-overview")).toHaveCount(0);
    }
  });

  test("an old sale keeps its price, its bid and its Treasury tab", async ({
    page,
  }) => {
    const relay = createMockRelay();
    seedProject(relay, { tags: [["auction", AUCTION]] });
    await open(page, relay);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await pageReady(page);
    await expect(page.getByTestId("launch-sale-price")).toBeVisible();
    // The old sale still takes bids: its button, and a shared bid link opens its dialog.
    await expect(
      page.getByRole("button", { name: "Place bid", exact: true }),
    ).toBeVisible();
    await tab(page, "Treasury").click();
    await expect(page.getByTestId("ragequit-panel")).toBeVisible();
    await page.goto(`${projectPath(FOUNDER, "harbor")}&action=bid`);
    await expect(page.getByRole("dialog", { name: "Back Harbor" })).toBeVisible(
      { timeout: 20_000 },
    );
  });

  test("an old project made into a DAO keeps its Treasury tab and the way to leave", async ({
    page,
  }) => {
    const relay = createMockRelay();
    seedProject(relay, {});
    seedSummon(relay);
    await open(page, relay);
    await page.goto(`${projectPath(FOUNDER, "harbor")}&tab=treasury`);
    const leave = page.getByTestId("ragequit-panel");
    await expect(leave).toBeVisible({ timeout: 20_000 });
    await expect(tab(page, "Treasury")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    // The DAO was found, so this is the way out itself, not the line saying there is nothing to leave yet.
    await expect(leave).not.toContainText("no shared money to leave yet");
  });

  test("an old contributor project keeps its Funds tab", async ({ page }) => {
    const contributor = createMockRelay();
    contributor.seed(
      projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
        content: {
          stage: "live",
          funding: { stance: "not-raising", path: "contributors" },
          tokenPlan: {
            mode: "dao",
            name: "Harbor Shares",
            symbol: "HRB",
            supply: "1000000",
          },
        },
        tags: [
          ["chain", "31337"],
          ["treasury", DAO],
        ],
      }),
    );
    await open(page, contributor);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await expect(tab(page, "Funds")).toBeVisible({ timeout: 20_000 });
    await tab(page, "Funds").click();
    await expect(page.getByTestId("contributor-funds")).toBeVisible();
  });

  test("a record with both: the pot's actions, the old cards for reading, the way to leave, and no bid", async ({
    page,
  }) => {
    const relay = createMockRelay();
    seedProject(relay, {
      tags: [
        ["chain-key", KEY],
        ["auction", AUCTION],
        ["claim-stake", CLAIM_STAKE],
      ],
    });
    seedNumbers(relay);
    await open(page, relay);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await pageReady(page);
    await expect(page.getByTestId("project-pot")).toBeVisible({
      timeout: 20_000,
    });
    if (POT_BUILD) await expect(page.getByTestId("back-box")).toBeVisible();
    // The old sale's price is there to read; its bid button and the line about what a buyer gets are not.
    await expect(page.getByTestId("launch-sale-price")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Place bid", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText(/^Buyers acquire ownership only/)).toHaveCount(
      0,
    );
    await tab(page, "Treasury").click();
    await expect(page.getByTestId("ragequit-panel")).toBeVisible();
    await page.goto(`${projectPath(FOUNDER, "harbor")}&action=bid`);
    await pageReady(page);
    await expect(page.getByTestId("project-pot")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole("dialog", { name: "Back Harbor" })).toHaveCount(
      0,
    );

    // Its founder gets the small settings, and still the steps that take the old sale's money out: ending the sale and
    // settling its milestone submissions.
    await openAs(
      page,
      FOUNDER_KEY,
      `${projectPath(FOUNDER, "harbor")}&tab=manage`,
    );
    await expect(page.getByTestId("contributor-settings")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId("graduation-panel")).toBeVisible();
    await expect(page.getByTestId("launch-advanced-milestones")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Terms and status" }),
    ).toHaveCount(0);
  });

  test("a record with both, once the old sale is over: its buyers keep the way to their tokens", async ({
    page,
  }) => {
    const relay = createMockRelay();
    seedProject(relay, {
      tags: [
        ["chain-key", KEY],
        ["auction", AUCTION],
      ],
    });
    seedNumbers(relay);
    seedSummon(relay);
    await open(page, relay);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await pageReady(page);
    await expect(page.getByTestId("project-pot")).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByRole("button", { name: "Your bids and tokens" }),
    ).toBeVisible();
    await expect(tab(page, "My bids")).toBeVisible();
    await expect(tab(page, "Treasury")).toBeVisible();
  });

  test("a DAO the whole community is bound to is no project's money: a new project is still opened to backers", async ({
    page,
  }) => {
    const relay = createMockRelay();
    seedProject(relay, {});
    seedOrgRoot(relay);
    await open(page, relay, FOUNDER_KEY);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await pageReady(page);
    if (POT_BUILD) {
      await expect(page.getByTestId("open-to-backers")).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByTestId("launch-sale-price")).toHaveCount(0);
      // The community's DAO can still be left from the Treasury tab.
      await expect(tab(page, "Treasury")).toBeVisible();
      await page.goto(`${projectPath(FOUNDER, "harbor")}&tab=manage`);
      await expect(page.getByTestId("contributor-settings")).toBeVisible({
        timeout: 20_000,
      });
    } else {
      await expect(page.getByTestId("launch-sale-price")).toBeVisible();
      await expect(tab(page, "Treasury")).toBeVisible();
      await expect(page.getByTestId("open-to-backers")).toHaveCount(0);
    }
  });

  test("the community's DAO cannot be read: the Treasury tab stays, and the founder is still offered a pot", async ({
    page,
  }) => {
    const relay = createMockRelay();
    seedProject(relay, {});
    let refused = 0;
    relay.refuseReads((filter) => {
      if (!filter.kinds?.includes(37010)) return null;
      refused += 1;
      return "error: try again later";
    });
    await open(page, relay, FOUNDER_KEY);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await pageReady(page);
    // The read and its one retry were both refused: the page knows it could not tell.
    await expect.poll(() => refused, { timeout: 20_000 }).toBeGreaterThan(1);
    await expect(tab(page, "Treasury")).toBeVisible();
    if (POT_BUILD) {
      await expect(page.getByTestId("open-to-backers")).toBeVisible();
      await expect(page.getByTestId("launch-sale-price")).toHaveCount(0);
    }
    // The tab says why the way out may be missing, never "nothing to leave", and Try again finds it.
    await tab(page, "Treasury").click();
    const panel = page.getByTestId("ragequit-panel");
    await expect(panel.getByTestId("ragequit-community-failed")).toHaveText(
      "We couldn't read which shared money this community is tied to, so your way to leave with your part may be missing here. Nothing changed. Try again.",
    );
    await expect(panel).not.toContainText("no shared money to leave yet");
    relay.refuseReads(null);
    seedOrgRoot(relay);
    const again = panel.getByRole("button", { name: "Try again" });
    await again.focus();
    await page.keyboard.press("Enter");
    await expect(panel).toContainText("Project address", { timeout: 20_000 });
    await expect(panel.getByTestId("ragequit-community-failed")).toHaveCount(0);
    // Its button is gone with the failure: the keyboard is on the panel's heading, not thrown to the page.
    await expect(
      panel.getByRole("heading", { name: "Leave and take your share" }),
    ).toBeFocused();
  });

  test("while the community's DAO is read, a project with no money shows no Treasury tab that then goes", async ({
    page,
  }) => {
    test.skip(!POT_BUILD, "a build with no pot network always has the tab");
    const relay = createMockRelay();
    seedProject(relay, {});
    // The community's money read (its bindings, budgets and spends) is held until the step below.
    relay.holdReads(
      (filter) =>
        Boolean(filter.kinds?.includes(37012)) &&
        Boolean(filter.kinds?.includes(37014)),
    );
    await open(page, relay, FOUNDER_KEY);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await pageReady(page);
    await expect(page.getByTestId("open-to-backers")).toBeVisible({
      timeout: 20_000,
    });
    await expect(tab(page, "Treasury")).toHaveCount(0);
    // It answers: the community is bound to a DAO, so the tab with its way out comes, once.
    seedOrgRoot(relay);
    relay.releaseReads();
    await expect(tab(page, "Treasury")).toBeVisible({ timeout: 20_000 });
  });

  test("Try again that finds the community bound to no DAO keeps the tab the person is on, and their focus", async ({
    page,
  }) => {
    test.skip(!POT_BUILD, "a build with no pot network always has the tab");
    const relay = createMockRelay();
    seedProject(relay, {});
    let refused = 0;
    relay.refuseReads((filter) => {
      if (!filter.kinds?.includes(37010)) return null;
      refused += 1;
      return "error: try again later";
    });
    await open(page, relay, FOUNDER_KEY);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await pageReady(page);
    await expect.poll(() => refused, { timeout: 20_000 }).toBeGreaterThan(1);
    await tab(page, "Treasury").click();
    const panel = page.getByTestId("ragequit-panel");
    await expect(panel.getByTestId("ragequit-community-failed")).toBeVisible();
    // The read answers now, and the community is bound to no DAO.
    relay.refuseReads(null);
    const again = panel.getByRole("button", { name: "Try again" });
    await again.focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByTestId("ragequit-nothing")).toHaveText(
      "This project has no shared money to leave yet.",
      { timeout: 20_000 },
    );
    // The tab stays while the person is on it, and the keyboard is on the panel's heading, not thrown to the page.
    await expect(tab(page, "Treasury")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      panel.getByRole("heading", { name: "Leave and take your share" }),
    ).toBeFocused();
    // Once they leave it, it is gone: there is nothing to leave.
    await tab(page, "Overview").click();
    await expect(tab(page, "Treasury")).toHaveCount(0);
  });

  test("a pot project in a community bound to a DAO keeps the Treasury tab, the way out of that DAO", async ({
    page,
  }) => {
    const relay = createMockRelay();
    seedProject(relay, { tags: [["chain-key", KEY]] });
    seedNumbers(relay);
    seedOrgRoot(relay);
    await open(page, relay);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await pageReady(page);
    await expect(page.getByTestId("project-pot")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId("launch-sale-price")).toHaveCount(0);
    await expect(tab(page, "Treasury")).toBeVisible({ timeout: 20_000 });
    await tab(page, "Treasury").click();
    await expect(page.getByTestId("ragequit-panel")).toContainText(
      "Project address",
      { timeout: 20_000 },
    );
  });
});
