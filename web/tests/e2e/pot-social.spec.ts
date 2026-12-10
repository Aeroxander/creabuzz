import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import { expect, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import {
  type FakePotChain,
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
  type Relay,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * What people you follow back, and Back from a row.
 *
 * Home says "Jo backs Tide Maps" for a person the reader follows whose linked wallet holds backer Shares in the server's
 * signed record of the project's pot; the project's card in the Projects list, its scoreboard row and its page say
 * "Backed by Jo, who you follow". A holder the reader does not follow is never named. Back on a row opens the Back dialog
 * on the reader's last amount in this browser (else the project's smallest), reads the price afresh, and one press sends
 * one call. By keyboard alone the row's Back is the next stop after the project's name, Escape closes the dialog and
 * focus goes back to it.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`): only a build that names the pot's
 * network offers Back. The lines themselves are checked in both builds (the server offers investing, so the records are
 * read in both).
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const READER_KEY = "d1".repeat(32);
const READER = pubkeyOf(READER_KEY);
const FOUNDER = pubkeyOf("d2".repeat(32));
const SERVER = pubkeyOf("d3".repeat(32));
const JO = pubkeyOf("d4".repeat(32));
const SAM = pubkeyOf("d5".repeat(32));
const KIM = pubkeyOf("d6".repeat(32));
const COORD = coordOf(FOUNDER, "tide");

/** In the example record's holders with backer Shares: Jo's wallet, then Kim's. */
const JO_WALLET = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const KIM_WALLET = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
/** Holds nothing in the record: Sam's wallet. */
const SAM_WALLET = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";
/** The reader's own wallet, which backs. */
const READER_WALLET = "0x976ea74026e726554db657fa54763abd0c3a0aa9";
const SHARE = 1_000_000_000_000_000_000n;

const numbers = numbersV2Content({ coordinate: COORD, now: now() }) as {
  key: string;
  contracts: { dollar: string };
};
const DOLLAR = numbers.contracts.dollar.toLowerCase();

function seed(relay: Relay) {
  const at = now() - 600;
  relay.seed(
    projectRecord(FOUNDER, "tide", "Tide Maps", now() - 3_000, {
      content: { phase: "building" },
      tags: [["chain-key", numbers.key]],
    }),
  );
  relay.seed(event(39009, SERVER, numbers, [["d", numbers.key]], now() - 60));
  // The reader follows Jo and Sam, not Kim.
  relay.seed(
    event(
      3,
      READER,
      "",
      [
        ["p", JO],
        ["p", SAM],
      ],
      at,
    ),
  );
  for (const [person, name, wallet] of [
    [JO, "Jo", JO_WALLET],
    [SAM, "Sam", SAM_WALLET],
    [KIM, "Kim", KIM_WALLET],
  ] as const) {
    relay.seed(event(0, person, { name }, [], at));
    relay.seed(
      event(
        37017,
        person,
        { v: 1, address: wallet },
        [
          ["d", wallet],
          ["address", wallet],
        ],
        at,
      ),
    );
  }
}

/** The pot's answers for a Back: an open door, 98 hundredths of a Share per dollar, a 2% fee, 100 dollars held. */
function potChain(page: Page): Promise<FakePotChain> {
  return installFakePotChain(page, {
    wallet: { account: READER_WALLET, connected: true },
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
      balanceOf: (_args, to) => [to === DOLLAR ? 100_000_000n : 0n],
    },
  });
}

async function open(page: Page) {
  const relay = createMockRelay({ applyDeletions: true });
  seed(relay);
  const chain = await potChain(page);
  await install(page, relay, READER_KEY);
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
  return chain;
}

const sends = (chain: FakePotChain) =>
  chain.asked.filter((method) => method === "eth_sendTransaction").length;

test("a followed person whose wallet holds Shares is named on Home, on the project's rows and on its page; an unfollowed holder is not", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await open(page);
  await page.goto("/");
  const group = page.getByTestId("followed-backs");
  await expect(group.getByTestId("followed-back-line")).toHaveText(
    "Jo backs Tide Maps",
    { timeout: 30_000 },
  );
  await expect(
    group.getByRole("heading", { name: "Backed by people you follow" }),
  ).toBeVisible();
  await expect(group).not.toContainText("Kim");
  await expect(group).not.toContainText("Sam");
  // The records read were whole: nothing is said about a missing line.
  await expect(group.getByTestId("followed-backs-note")).toHaveCount(0);
  await expectAccessible(page, "Home with what people you follow back");

  await page.goto("/discover");
  const card = page
    .getByTestId("discover-launch")
    .filter({ hasText: "Tide Maps" });
  await expect(card.getByTestId("followed-backed-by")).toHaveText(
    "Backed by Jo, who you follow",
    { timeout: 30_000 },
  );
  // The scoreboard's "Most backed" tab lists the project (the default tab ranks weekly updates, which it has none of).
  await page.getByRole("tab", { name: "Most backed" }).click();
  await expect(
    page
      .getByTestId("project-board-row")
      .filter({ hasText: "Tide Maps" })
      .getByTestId("followed-backed-by"),
  ).toHaveText("Backed by Jo, who you follow");
  await expect(page.getByText("Kim", { exact: false })).toHaveCount(0);
  // One Back per project on the page: the card's, not the scoreboard row's too.
  await expect(
    page.getByRole("button", { name: "Back Tide Maps" }),
  ).toHaveCount(POT_BUILD ? 1 : 0);

  await page.goto(projectPath(FOUNDER, "tide"));
  await expect(
    page.getByTestId("project-pot").getByTestId("followed-backed-by"),
  ).toHaveText("Backed by Jo, who you follow", { timeout: 30_000 });
});

test.describe("Back from a row", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(90_000);

  test("by keyboard alone: the row's Back opens on the smallest amount, Escape gives focus back, and one press sends one call", async ({
    page,
  }) => {
    const chain = await open(page);
    // A phone's width: what shows under the row after a Back must wrap, never widen the page.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const group = page.getByTestId("followed-backs");
    const project = group.getByRole("link", { name: "Tide Maps" });
    await expect(project).toBeVisible({ timeout: 30_000 });
    // One accessible name per button, the project's name in it.
    const back = page.getByRole("button", { name: "Back Tide Maps" });
    await expect(back).toHaveCount(1);
    await project.focus();
    await page.keyboard.press("Tab");
    await expect(back).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("back-dialog");
    // No amount kept in this browser yet: the project's smallest.
    await expect(dialog.getByTestId("back-pay")).toHaveText("1 dollars");
    // Opened from a row, the dialog says which project the money goes to.
    await expect(
      page.getByRole("alertdialog", { name: "Back Tide Maps" }),
    ).toBeVisible();
    await expect(dialog).toContainText("Backing Tide Maps");
    await expectAccessible(page, "Back dialog opened from Home");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(back).toBeFocused();
    expect(chain.sent).toEqual([]);

    await page.keyboard.press("Space");
    const confirm = dialog.getByRole("button", { name: "Back with 1 dollars" });
    // The dialog reads the price afresh first: its button takes a press only once it has.
    await expect(confirm).toBeEnabled({ timeout: 15_000 });
    for (let i = 0; i < 8; i += 1) {
      if (await confirm.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByText("Backed. Your new Shares show on the project's page."),
    ).toBeVisible();
    expect(sends(chain)).toBe(1);
    // The reader's wallet is not linked: the offer to show it wraps under the row, inside the screen.
    const offer = group.getByTestId("show-backs-offer");
    await expect(offer).toBeVisible();
    const width = await page.evaluate(() => window.innerWidth);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const box = await offer.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    const [tx] = chain.sent;
    expect(tx.from).toBe(READER_WALLET);
    expect(tx.to).toBe(DOLLAR);
    const call = decodeCall(PLAY_DOLLAR_ABI, tx.data);
    expect(call?.name).toBe("transferAndCall");
    expect(call?.args[1]).toBe(1_000_000n);
    // This browser keeps the amount for the account that backed: the next row's Back opens on it.
    expect(
      await page.evaluate(() => localStorage.getItem("creaton.pot.lastBack")),
    ).toBe(JSON.stringify({ account: READER_WALLET, amount: "1000000" }));
  });

  test("a project card's Back opens on the last amount this browser backed with, and one press sends it", async ({
    page,
  }) => {
    const chain = await open(page);
    await page.addInitScript(
      ([account]) =>
        localStorage.setItem(
          "creaton.pot.lastBack",
          JSON.stringify({ account, amount: "25000000" }),
        ),
      [READER_WALLET],
    );
    await page.goto("/discover");
    const card = page
      .getByTestId("discover-launch")
      .filter({ hasText: "Tide Maps" });
    const back = card.getByRole("button", { name: "Back Tide Maps" });
    await back.click({ timeout: 30_000 });
    const dialog = page.getByTestId("back-dialog");
    await expect(dialog.getByTestId("back-pay")).toHaveText("25 dollars");
    await dialog.getByRole("button", { name: "Back with 25 dollars" }).click();
    await expect(
      page.getByText("Backed. Your new Shares show on the project's page."),
    ).toBeVisible();
    expect(sends(chain)).toBe(1);
    const call = decodeCall(PLAY_DOLLAR_ABI, chain.sent[0].data);
    expect(call?.args[1]).toBe(25_000_000n);
  });

  test("a project whose door is shut shows no Back on its rows", async ({
    page,
  }) => {
    const relay = createMockRelay({ applyDeletions: true });
    seed(relay);
    // The server's newer record: the team closed the door.
    const shut = numbersV2Content({
      coordinate: COORD,
      now: now(),
      patch: (c) => {
        (c.door as Record<string, unknown>).switchOn = false;
      },
    });
    relay.seed(event(39009, SERVER, shut, [["d", numbers.key]], now() - 30));
    await potChain(page);
    await install(page, relay, READER_KEY);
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
    await page.goto("/");
    // The line is still said: the door says nothing about who backs it.
    await expect(
      page.getByTestId("followed-backs").getByTestId("followed-back-line"),
    ).toHaveText("Jo backs Tide Maps", { timeout: 30_000 });
    await expect(
      page.getByRole("button", { name: "Back Tide Maps" }),
    ).toHaveCount(0);
    await page.goto("/discover");
    await expect(
      page
        .getByTestId("discover-launch")
        .filter({ hasText: "Tide Maps" })
        .getByTestId("followed-backed-by"),
    ).toHaveText("Backed by Jo, who you follow", { timeout: 30_000 });
    await expect(
      page.getByRole("button", { name: "Back Tide Maps" }),
    ).toHaveCount(0);
  });
});
