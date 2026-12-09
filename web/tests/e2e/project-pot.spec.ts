import { expect, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import {
  type NumbersEvent,
  parseNumbers,
} from "../../../packages/creaton-core/src/pot/record/numbers.ts";
import { smallDollarsText } from "../../../packages/creaton-core/src/pot/record/pot-words.ts";
import { expectAccessible } from "../helpers/a11y";
import { HEAD_BLOCK, installFakePotChain } from "../helpers/fake-pot-chain";
import {
  coordOf,
  DAY,
  event,
  install,
  newest,
  now,
  openAs,
  projectPath,
  projectRecord,
  pubkeyOf,
  type Relay,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * The project's money on its page.
 *
 * A project whose record names a pot shows what the project holds, what one Share gives if taken out now and where it
 * stands, from the record the server signed for that pot, and says it is play money. A record signed by anyone else
 * shows no figures. A record older than a day shows no figures and says since when. A project that names no pot shows
 * no card. A server that does not offer investing shows no card either, on a build that names no pot network; on one
 * that does (`E2E_POT_BUILD=1`, below) the card is shown whatever the server says, since a holder needs the figures to
 * leave. A founder who saves the project again keeps its pot, also from
 * a page opened before the pot was there. A project naming a pot the server knows as another project's shows no card.
 * A record that was not there is looked for again when asked. A closed door to new backing is said. After a Back the
 * figures move without a reload once the server's record counts it; when none has after the wait, that is said with
 * Check again.
 */

/**
 * The build under test names a pot network (`VITE_CREATON_CHAIN_ID` and `VITE_CREATON_LAUNCHER`). The default build names
 * none, so leave this unset there. A run against a pot build sets it to 1, and the one step below that depends on the
 * build then expects the opposite: this is what binds the page's own wiring of the card's switch (`use-project-pot.ts`).
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER_KEY = "d1".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);
const SERVER = pubkeyOf("d2".repeat(32));
const STRANGER = pubkeyOf("d3".repeat(32));
const COPYCAT = pubkeyOf("d4".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");

const content = (patch?: (c: Record<string, unknown>) => void) =>
  numbersV2Content({ coordinate: COORD, now: now(), patch });
const KEY = content().key as string;

const numbers = (by: string, body: Record<string, unknown>, at = now() - 60) =>
  event(39009, by, body, [["d", KEY]], at);

function seedProject(relay: Relay, withPot = true) {
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 30 * DAY, {
      content: { phase: "building" },
      tags: withPot ? [["chain-key", KEY]] : [],
    }),
  );
}

/** What the server says about itself: whether it offers investing, and the key it signs its own records with. */
async function serverSays(page: Page, info: Record<string, unknown>) {
  await page.route("**/info", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/nostr+json",
      body: JSON.stringify({ name: "Mock server", ...info }),
    }),
  );
}

async function quietChain(page: Page) {
  await page.route("http://127.0.0.1:8545/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }),
    }),
  );
}

test("a project with a pot shows its money from the server's record, and only from the server's", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay();
  seedProject(relay);
  // A stranger signs far bigger numbers for the same pot, newer than the server's: never believed.
  const real = numbers(SERVER, content(), now() - 120);
  relay.seed(real);
  relay.seed(
    numbers(
      STRANGER,
      content((c) => {
        (c.money as Record<string, unknown>).pot = "999999000000000";
      }),
      now() - 30,
    ),
  );
  const parsed = parseNumbers(real as NumbersEvent, SERVER, {
    coordinate: COORD,
    chainKey: KEY,
  });
  if (!parsed || parsed.removed) throw new Error("the example did not parse");

  await quietChain(page);
  await install(page, relay, null);
  await serverSays(page, { investing: true, self: SERVER });
  await page.goto(projectPath(FOUNDER, "harbor"));
  const card = page.getByTestId("project-pot");
  await expect(card.getByTestId("project-pot-money")).toHaveText(
    `${smallDollarsText(parsed.money.pot)} dollars`,
    { timeout: 20_000 },
  );
  await expect(card.getByTestId("project-pot-share")).toHaveText(
    `${smallDollarsText(parsed.value.leaveValue)} dollars`,
  );
  // The door is open: nothing is said about it.
  await expect(card.getByTestId("project-pot-door")).toHaveCount(0);
  await expect(card.getByTestId("project-pot-state")).toHaveText("Open");
  await expect(card.getByTestId("project-pot-play")).toHaveText("Play money");
  await expect(card.getByTestId("project-pot-meaning")).toContainText(
    "You can take your money out any time.",
  );
  await expect(card).toContainText(
    "This can go up or down. It is not a return.",
  );
  await expect(card).not.toContainText("999,999");
  await expectAccessible(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toBeVisible();
  // The page changes layout when it narrows: wait for it to settle, then nothing may scroll sideways.
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
});

test("with only a stranger's record, or a record older than a day, no figures are shown", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay();
  seedProject(relay);
  relay.seed(numbers(STRANGER, content()));
  await quietChain(page);
  await install(page, relay, null);
  await serverSays(page, { investing: true, self: SERVER });
  await page.goto(projectPath(FOUNDER, "harbor"));
  const card = page.getByTestId("project-pot");
  await expect(card.getByTestId("project-pot-none")).toBeVisible({
    timeout: 20_000,
  });
  await expect(card.getByTestId("project-pot-money")).toHaveCount(0);

  // The server's own record, built two days ago.
  relay.seed(
    numbers(
      SERVER,
      numbersV2Content({ coordinate: COORD, now: now() - 2 * DAY }),
      now() - 2 * DAY,
    ),
  );
  await page.reload();
  await expect(card.getByTestId("project-pot-stale")).toContainText(
    "We have not been able to refresh this project's numbers since",
    { timeout: 20_000 },
  );
  await expect(card.getByTestId("project-pot-money")).toHaveCount(0);
});

test("no pot named: no card; a server that does not offer investing: no card unless the build names a pot network; and a founder's save keeps the pot", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const relay = createMockRelay();
  seedProject(relay);
  relay.seed(numbers(SERVER, content()));
  await quietChain(page);
  await install(page, relay, null);
  // The server says nothing about investing (the build's own switch decides, and it is off), then says no outright.
  for (const said of [{ self: SERVER }, { investing: false, self: SERVER }]) {
    await serverSays(page, said);
    await page.goto(projectPath(FOUNDER, "harbor"));
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Harbor",
      { timeout: 20_000 },
    );
    if (POT_BUILD) {
      // A pot network of the build's own: the figures are for reading and a holder needs them to leave, so the card is
      // there whatever the server says about new money going in.
      await expect(page.getByTestId("project-pot-money")).toBeVisible({
        timeout: 20_000,
      });
    } else {
      await expect(page.getByTestId("project-pot")).toHaveCount(0);
    }
  }

  // Investing offered: the founder says the project is live, which saves the record again. The pot stays.
  await serverSays(page, { investing: true, self: SERVER });
  await openAs(page, FOUNDER_KEY, projectPath(FOUNDER, "harbor"));
  await expect(page.getByTestId("project-pot-money")).toBeVisible({
    timeout: 20_000,
  });
  await page.getByTestId("go-live-button").click();
  await expect(page.getByTestId("growth")).toBeVisible({ timeout: 20_000 });
  const saved = newest(relay, 37001, FOUNDER);
  expect(saved?.body.phase).toBe("live");
  expect(saved?.tags).toContainEqual(["chain-key", KEY]);
  await expect(page.getByTestId("project-pot-money")).toBeVisible();

  // A project that names no pot has no card, whatever the server signed.
  const other = createMockRelay();
  seedProject(other, false);
  other.seed(numbers(SERVER, content()));
  await other.install(page);
  await openAs(page, null, projectPath(FOUNDER, "harbor"));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Harbor",
    { timeout: 20_000 },
  );
  await expect(page.getByTestId("project-pot")).toHaveCount(0);
});

test("a project naming another project's pot shows no money; a closed door is said; a missing record is looked for again", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const relay = createMockRelay();
  seedProject(relay);
  // Someone else's project names Harbor's pot as its own.
  relay.seed(
    projectRecord(COPYCAT, "anchor", "Anchor", now() - 5 * DAY, {
      content: { phase: "building" },
      tags: [["chain-key", KEY]],
    }),
  );
  // The team has closed the door to new backing.
  relay.seed(
    numbers(
      SERVER,
      content((c) => {
        (c.door as Record<string, unknown>).switchOn = false;
        (c.door as Record<string, unknown>).openNow = false;
      }),
    ),
  );
  await quietChain(page);
  await install(page, relay, null);
  await serverSays(page, { investing: true, self: SERVER });

  await page.goto(projectPath(FOUNDER, "harbor"));
  const card = page.getByTestId("project-pot");
  await expect(card.getByTestId("project-pot-state")).toHaveText("Open", {
    timeout: 20_000,
  });
  await expect(card.getByTestId("project-pot-door")).toHaveText(
    "The team has closed the door to new backing for now.",
  );

  // The copycat's page: the server's record for that pot is Harbor's, so no card at all, not even "not read yet".
  const asked = relay.requestsFor(39009);
  await page.goto(projectPath(COPYCAT, "anchor"));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Anchor",
    { timeout: 20_000 },
  );
  await expect
    .poll(() => relay.requestsFor(39009), { timeout: 20_000 })
    .toBeGreaterThan(asked);
  await expect(card).toHaveCount(0);

  // A project whose pot the server has not read yet: it says so, and "Look again" finds the record once it is there.
  const fresh = createMockRelay();
  seedProject(fresh);
  await fresh.install(page);
  // Installing a server answers for it again: say once more what this one offers.
  await serverSays(page, { investing: true, self: SERVER });
  await page.goto(projectPath(FOUNDER, "harbor"));
  await expect(card.getByTestId("project-pot-none")).toBeVisible({
    timeout: 20_000,
  });
  fresh.seed(numbers(SERVER, content()));
  await card.getByTestId("project-pot-look-again").click();
  await expect(card.getByTestId("project-pot-money")).toBeVisible({
    timeout: 20_000,
  });
});

test("a save from a page opened before the pot was there keeps the pot", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const relay = createMockRelay();
  seedProject(relay, false);
  await quietChain(page);
  await install(page, relay, FOUNDER_KEY);
  await serverSays(page, { investing: true, self: SERVER });
  await page.goto(projectPath(FOUNDER, "harbor"));
  await expect(page.getByTestId("go-live-button")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByTestId("project-pot")).toHaveCount(0);

  // Meanwhile the founder opens the project to backers from their phone: the server's copy now names the pot.
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 60, {
      content: { phase: "building" },
      tags: [["chain-key", KEY]],
    }),
  );
  relay.seed(numbers(SERVER, content()));

  await page.getByTestId("go-live-button").click();
  await expect(page.getByTestId("growth")).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() => newest(relay, 37001, FOUNDER)?.body.phase, { timeout: 20_000 })
    .toBe("live");
  expect(newest(relay, 37001, FOUNDER)?.tags).toContainEqual([
    "chain-key",
    KEY,
  ]);
});

/** A record of the server's whose project's money is `pot` (6 decimals), read at block `block`. */
const recordAt = (pot: bigint, block: number, at: number) =>
  numbers(
    SERVER,
    content((c) => {
      (c.money as Record<string, unknown>).pot = pot.toString();
      (c.asOf as Record<string, unknown>).block = block;
    }),
    at,
  );

const moneyOf = (event: ReturnType<typeof recordAt>) => {
  const parsed = parseNumbers(event as NumbersEvent, SERVER, {
    coordinate: COORD,
    chainKey: KEY,
  });
  if (!parsed || parsed.removed) throw new Error("the record did not parse");
  return `${smallDollarsText(parsed.money.pot)} dollars`;
};

const SHARE = 1_000_000_000_000_000_000n;

/**
 * Harbor's page with a wallet that backs: the server's record was read long before the head of the network (block 91 of
 * 1000), so it does not count a Back that lands now. Returns the relay, to sign newer records on.
 */
async function backedPage(page: Page) {
  await installFakePotChain(page, {
    wallet: {
      account: "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
      connected: true,
    },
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
      balanceOf: () => [100_000_000n],
    },
  });
  const relay = createMockRelay();
  seedProject(relay);
  const old = recordAt(1_000_000_000n, 91, now() - 60);
  relay.seed(old);
  await install(page, relay, null);
  await serverSays(page, { investing: true, self: SERVER });
  await page.goto(projectPath(FOUNDER, "harbor"));
  const card = page.getByTestId("project-pot");
  await expect(card.getByTestId("project-pot-money")).toHaveText(moneyOf(old), {
    timeout: 20_000,
  });
  return { relay, card };
}

/** Back 25 dollars from the card, and wait until the read the landing asked for has reached the server. */
async function backOnce(page: Page, relay: Relay) {
  const box = page.getByTestId("back-box");
  await box.getByLabel("How many dollars?").fill("25");
  await box.getByRole("button", { name: "Back", exact: true }).click();
  const dialog = page.getByTestId("back-dialog");
  const asked = relay.requestsFor(39009);
  await dialog.getByRole("button", { name: "Back with 25 dollars" }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => relay.requestsFor(39009), { timeout: 10_000 })
    .toBeGreaterThan(asked);
}

test.describe("the Money card after a step of the person's own", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");

  test("figures move after a newer record arrives", async ({ page }) => {
    test.setTimeout(60_000);
    const { relay, card } = await backedPage(page);
    await backOnce(page, relay);
    // The server signs a record that counts the Back. The card reads records again only every 5 minutes otherwise; after
    // a step it asks every few seconds, so the figures move without a reload.
    const counted = recordAt(1_025_000_000n, HEAD_BLOCK, now() + 5);
    relay.seed(counted);
    await expect(card.getByTestId("project-pot-money")).toHaveText(
      moneyOf(counted),
      { timeout: 12_000 },
    );
    await expect(card.getByTestId("project-pot-step-unread")).toHaveCount(0);
    // Counted: the quick asks stop.
    const asked = relay.requestsFor(39009);
    await page.waitForTimeout(7_000);
    expect(relay.requestsFor(39009)).toBe(asked);
  });

  test("Check again asks once more after the wait ended", async ({ page }) => {
    test.setTimeout(90_000);
    await page.clock.install();
    const { relay, card } = await backedPage(page);
    await backOnce(page, relay);
    // A record newer than the one shown, still read before the Back: the figures move, and the wait goes on.
    const before = recordAt(1_001_000_000n, HEAD_BLOCK - 5, now());
    relay.seed(before);
    await expect(card.getByTestId("project-pot-money")).toHaveText(
      moneyOf(before),
      { timeout: 12_000 },
    );
    await expect(card.getByTestId("project-pot-step-unread")).toHaveCount(0);

    // Five minutes later no record counts the Back: that is said, and nothing more is asked on its own.
    await page.clock.fastForward("05:01");
    const unread = card.getByTestId("project-pot-step-unread");
    await expect(unread).toContainText(
      "The server has not read your last step yet, so these figures are from before it.",
      { timeout: 10_000 },
    );
    await expect(card.getByTestId("project-pot-money")).toHaveText(
      moneyOf(before),
    );
    await expectAccessible(page, "Money card after the wait");
    const asked = relay.requestsFor(39009);
    await page.waitForTimeout(7_000);
    expect(relay.requestsFor(39009)).toBe(asked);

    // The server catches up; Check again, by keyboard, asks once and the figures move. Focus goes to the card's heading.
    const counted = recordAt(1_025_000_000n, HEAD_BLOCK, now() + 5);
    relay.seed(counted);
    const check = unread.getByRole("button", { name: "Check again" });
    await check.focus();
    await page.keyboard.press("Enter");
    await expect(card.getByTestId("project-pot-money")).toHaveText(
      moneyOf(counted),
      { timeout: 10_000 },
    );
    expect(relay.requestsFor(39009)).toBe(asked + 1);
    await expect(unread).toHaveCount(0);
    await expect(card.getByRole("heading", { name: "Money" })).toBeFocused();
  });
});
