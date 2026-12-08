import { expect, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import {
  type NumbersEvent,
  parseNumbers,
} from "../../../packages/creaton-core/src/pot/record/numbers.ts";
import { smallDollarsText } from "../../../packages/creaton-core/src/pot/record/pot-words.ts";
import { expectAccessible } from "../helpers/a11y";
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
 * shows no figures. A record older than a day shows no figures and says since when. A project that names no pot, or a
 * server that does not offer investing, shows no card. A founder who saves the project again keeps its pot.
 */

const FOUNDER_KEY = "d1".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);
const SERVER = pubkeyOf("d2".repeat(32));
const STRANGER = pubkeyOf("d3".repeat(32));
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
    smallDollarsText(parsed.money.pot),
    { timeout: 20_000 },
  );
  await expect(card.getByTestId("project-pot-share")).toHaveText(
    smallDollarsText(parsed.value.leaveValue),
  );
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

test("no pot named, or a server that does not offer investing: no card; and a founder's save keeps the pot", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const relay = createMockRelay();
  seedProject(relay);
  relay.seed(numbers(SERVER, content()));
  await quietChain(page);
  await install(page, relay, null);
  // The server says nothing about investing: the build's own switch decides, and it is off.
  await serverSays(page, { self: SERVER });
  await page.goto(projectPath(FOUNDER, "harbor"));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Harbor",
    { timeout: 20_000 },
  );
  await expect(page.getByTestId("project-pot")).toHaveCount(0);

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
