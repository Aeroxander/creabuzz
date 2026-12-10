import { expect, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import {
  coordOf,
  DAY,
  event,
  install,
  now,
  projectRecord,
  pubkeyOf,
  type Relay,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * Money on project rows, and the scoreboard's "Most backed".
 *
 * A project whose record names a pot shows, on its scoreboard row, its card in the Projects list and its card in Home's
 * "Moving now", the money in the project, how many people back it and what one Share gives if taken out now, from the
 * record the server signed for that pot. "Play money" is said once above each list, not on every row. A record signed by
 * anyone else, or older than a day, shows no figures. "Most backed" orders by the most different backers, then money;
 * a project with no pot, a stranger's record or a stale one is not in it. Its tab is a real tab: arrow keys move to it
 * and select it. A read of the records that fails is said, with Try again, and is never "nobody backs anything".
 *
 * Runs in both pot builds (`scripts/web-pot-mock-e2e.sh`). The server says it offers investing, so the figures are shown
 * in both; with the server saying no, only the build that names a pot network still shows them.
 */

const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const SERVER = pubkeyOf("c2".repeat(32));
const STRANGER = pubkeyOf("c3".repeat(32));
const FOUNDERS = {
  atlas: pubkeyOf("c4".repeat(32)),
  birch: pubkeyOf("c5".repeat(32)),
  cedar: pubkeyOf("c6".repeat(32)),
  dune: pubkeyOf("c7".repeat(32)),
  elm: pubkeyOf("c8".repeat(32)),
  fern: pubkeyOf("c9".repeat(32)),
};
type Name = keyof typeof FOUNDERS;
const TITLE: Record<Name, string> = {
  atlas: "Atlas",
  birch: "Birch",
  cedar: "Cedar",
  dune: "Dune",
  elm: "Elm",
  fern: "Fern",
};

const SHARE = 10n ** 18n;
const HOUR = 60 * 60;
/** A wallet nobody on the project's team holds. */
const outsider = (i: number) =>
  `0x${(0xb000 + i).toString(16).padStart(40, "0")}`;

/** The server's record of `name`'s pot, with these outside backers' Shares (the example's own holders when left out). */
function content(name: Name, backers?: bigint[], at = now()) {
  return numbersV2Content({
    coordinate: coordOf(FOUNDERS[name], name),
    now: at,
    patch: backers
      ? (c) => {
          c.holders = backers.map((shares, i) => ({
            account: outsider(i),
            shares: shares.toString(),
            teamShares: "0",
          }));
          c.holderCount = backers.length;
          c.truncated = false;
          (c.shares as Record<string, unknown>).backers = backers
            .reduce((sum, s) => sum + s, 0n)
            .toString();
        }
      : undefined,
  });
}

function seed(relay: Relay) {
  const keyOf = (body: Record<string, unknown>) => body.key as string;
  const pot = (by: string, body: Record<string, unknown>, at = now() - 60) =>
    relay.seed(event(39009, by, body, [["d", keyOf(body)]], at));
  const bodies = {
    // The example as it is: three accounts hold Shares, one of them on the team, so two back it from outside.
    atlas: content("atlas"),
    // Five small backers.
    birch: content(
      "birch",
      [1n, 1n, 1n, 1n, 1n].map((x) => x * SHARE),
    ),
    // One very big backer: never above many small ones. Its record is six hours old: still listed, with its time.
    cedar: content("cedar", [1_000_000n * SHARE], now() - 6 * HOUR),
    elm: content("elm", [SHARE, SHARE, SHARE, SHARE, SHARE, SHARE]),
    // Six backers, but the record was built two days ago.
    fern: content(
      "fern",
      [SHARE, SHARE, SHARE, SHARE, SHARE, SHARE],
      now() - 2 * DAY,
    ),
  };
  for (const name of Object.keys(FOUNDERS) as Name[])
    relay.seed(
      projectRecord(FOUNDERS[name], name, TITLE[name], now() - 10 * DAY, {
        content: { phase: "building" },
        // Dune names no pot.
        tags:
          name === "dune"
            ? []
            : [["chain-key", keyOf(bodies[name as Exclude<Name, "dune">])]],
      }),
    );
  pot(SERVER, bodies.atlas);
  pot(SERVER, bodies.birch);
  pot(SERVER, bodies.cedar, now() - 6 * HOUR);
  // Only a stranger signed Elm's record.
  pot(STRANGER, bodies.elm);
  pot(SERVER, bodies.fern, now() - 2 * DAY);
  // Atlas posted today, so it is in Home's "Moving now".
  relay.seed(
    event(
      47003,
      FOUNDERS.atlas,
      { title: "Shipped the map", body: "" },
      [
        ["a", coordOf(FOUNDERS.atlas, "atlas")],
        ["update-kind", "weekly"],
      ],
      now() - 600,
    ),
  );
}

async function serverSays(page: Page, info: Record<string, unknown>) {
  await page.route("**/info", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/nostr+json",
      body: JSON.stringify({ name: "Mock server", ...info }),
    }),
  );
}

const board = (page: Page) => page.getByTestId("project-board");
const rows = (page: Page) => board(page).getByTestId("project-board-row");
const names = (page: Page) =>
  rows(page).evaluateAll((list) =>
    list.map((row) => row.querySelector(".font-bold")?.textContent?.trim()),
  );
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const isPotRead = (filter: Record<string, unknown> | undefined) =>
  Array.isArray(filter?.kinds) && (filter.kinds as number[]).includes(39009);

const ATLAS_LINE =
  "6,382.99 dollars in the project · 2 backers · one Share gives 0.010121 dollars";

test("rows show three facts from the server's record, and Most backed orders by different backers", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const relay = createMockRelay({ applyDeletions: true });
  seed(relay);
  await install(page, relay, null);
  await serverSays(page, { investing: true, self: SERVER });
  await page.goto("/discover");

  // Keyboard alone: from the selected tab, Right moves to the next tab and selects it.
  const reliable = board(page).getByTestId("project-board-tab-reliable");
  await expect(reliable).toHaveAttribute("aria-selected", "true");
  const backedTab = board(page).getByRole("tab", { name: "Most backed" });
  await expect(backedTab).toBeVisible({ timeout: 20_000 });
  // One tab stop: only the selected tab is reached by Tab.
  await expect(backedTab).toHaveAttribute("tabindex", "-1");
  await reliable.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(backedTab).toBeFocused();
  await expect(backedTab).toHaveAttribute("aria-selected", "true");
  await expect(board(page).getByRole("tabpanel")).toHaveAttribute(
    "aria-labelledby",
    "project-board-tab-backed",
  );

  // Most different backers first, then money: five small backers, then two, then one very big one. No pot (Dune), a
  // stranger's record (Elm) and a record two days old (Fern) are not in the list at all.
  await expect
    .poll(() => names(page), { timeout: 20_000 })
    .toEqual(["Birch", "Atlas", "Cedar"]);
  await expect(row(page, "Atlas").getByTestId("money-facts")).toHaveText(
    ATLAS_LINE,
  );
  await expect(row(page, "Birch").getByTestId("money-facts")).toContainText(
    "5 backers",
  );
  await expect(row(page, "Cedar").getByTestId("money-facts")).toContainText(
    "1 backer ·",
  );
  // Cedar's record is older than the server's refreshes should leave it: its line says when it is from, as the
  // project's page says "Numbers as of". Atlas's fresh line (exact, above) has no time.
  await expect(row(page, "Cedar").getByTestId("money-facts")).toContainText(
    / · as of \d{1,2} \w{3}, \d{2}:\d{2}$/,
  );
  // "Play money", and that what a Share gives is not a return, once for the list, not on every row.
  await expect(board(page).getByTestId("money-facts-play")).toHaveCount(1);
  await expect(rows(page).getByTestId("money-facts-play")).toHaveCount(0);
  await expect(board(page).getByTestId("money-facts-not-return")).toHaveText(
    "This can go up or down. It is not a return.",
  );
  await expect(rows(page).getByTestId("money-facts-not-return")).toHaveCount(0);
  await expectAccessible(page, "the scoreboard on Most backed");

  // On another tab every project is listed: the stranger's and the stale record show no figures, nor does no pot.
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(
    board(page).getByTestId("project-board-tab-new"),
  ).toHaveAttribute("aria-selected", "true");
  await expect(rows(page)).toHaveCount(6);
  for (const name of ["Dune", "Elm", "Fern"])
    await expect(row(page, name).getByTestId("money-facts")).toHaveCount(0);
  await expect(row(page, "Atlas").getByTestId("money-facts")).toHaveText(
    ATLAS_LINE,
  );
  await expect(board(page)).not.toContainText("999,999");

  // The project cards under the board carry the same line, and say "Play money" once.
  const list = page.getByTestId("discover-launch-list");
  await expect(
    list
      .getByTestId("discover-launch")
      .filter({ hasText: "Atlas" })
      .getByTestId("money-facts"),
  ).toHaveText(ATLAS_LINE);
  await expect(list.getByTestId("money-facts")).toHaveCount(3);
  await expect(page.getByTestId("money-facts-play")).toHaveCount(2);
  await expect(page.getByTestId("money-facts-not-return")).toHaveCount(2);

  // Home's "Moving now" card.
  await page.goto("/");
  await page.getByRole("tab", { name: "Updates" }).click();
  const moving = page.getByTestId("moving-now");
  await expect(
    moving
      .getByTestId("moving-now-item")
      .filter({ hasText: "Atlas" })
      .getByTestId("money-facts"),
  ).toHaveText(ATLAS_LINE, { timeout: 20_000 });
  await expect(moving.getByTestId("money-facts-play")).toHaveCount(1);
  await expect(moving.getByTestId("money-facts-not-return")).toHaveCount(1);
});

test("a read of the records that fails is said with Try again, never as nobody backing; Try again keeps focus on the board", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const relay = createMockRelay({ applyDeletions: true });
  seed(relay);
  relay.setClosingSockets(isPotRead);
  await install(page, relay, null);
  await serverSays(page, { investing: true, self: SERVER });
  await page.goto("/discover");
  await board(page).getByRole("tab", { name: "Most backed" }).click({
    timeout: 20_000,
  });
  const failed = board(page).getByTestId("project-board-backed-failed");
  await expect(failed).toBeVisible({ timeout: 60_000 });
  await expect(board(page).getByTestId("project-board-empty")).toHaveCount(0);
  await expect(rows(page)).toHaveCount(0);

  relay.setClosingSockets(false);
  const again = failed.getByRole("button", { name: "Try again" });
  await again.focus();
  await page.keyboard.press("Enter");
  await expect
    .poll(() => names(page), { timeout: 30_000 })
    .toEqual(["Birch", "Atlas", "Cedar"]);
  await expect(failed).toHaveCount(0);
  // The button is gone: focus is on the tab's panel, not lost to the page.
  await expect(board(page).getByRole("tabpanel")).toBeFocused();
});

test("a server that does not offer investing: figures only on a build that names a pot network", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  seed(relay);
  await install(page, relay, null);
  await serverSays(page, { investing: false, self: SERVER });
  await page.goto("/discover");
  await board(page).getByTestId("project-board-tab-new").click({
    timeout: 20_000,
  });
  await expect(rows(page)).toHaveCount(6);
  if (POT_BUILD) {
    await expect(row(page, "Atlas").getByTestId("money-facts")).toHaveText(
      ATLAS_LINE,
      { timeout: 20_000 },
    );
    await expect(
      board(page).getByRole("tab", { name: "Most backed" }),
    ).toBeVisible();
  } else {
    // Give the page time to read what it would read, then nothing may show.
    await expect(board(page).getByRole("tab")).toHaveCount(6);
    await page.waitForTimeout(1_500);
    await expect(page.getByTestId("money-facts")).toHaveCount(0);
    await expect(
      board(page).getByRole("tab", { name: "Most backed" }),
    ).toHaveCount(0);
  }
});
