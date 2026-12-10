import { expect, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import {
  type FakePotChain,
  installFakePotChain,
} from "../helpers/fake-pot-chain";
import { addressOf } from "../helpers/key-wallet";
import {
  coordOf,
  event,
  install,
  newest,
  now,
  pubkeyOf,
  type Relay,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * "Backs" on a profile, and showing your own.
 *
 * A profile lists the projects whose newest record, signed by the server, has the person's linked wallet holding backer
 * Shares, each with its money line and Back. A record signed by anyone else adds nothing. After a Back from a wallet
 * that is not linked, "Show this on your profile" links it with one signed record (the wallet approves, as the payment
 * wallet link does), and the profile then lists the project; one press of the switch on your own profile hides them
 * again, for every visitor.
 *
 * The list is checked in both builds of `scripts/web-pot-mock-e2e.sh` (the server offers investing, so records are read
 * in both); backing needs the pot build (`E2E_POT_BUILD=1`).
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const READER_KEY = "e1".repeat(32);
const READER = pubkeyOf(READER_KEY);
const VISITOR_KEY = "e7".repeat(32);
const FOUNDER = pubkeyOf("e2".repeat(32));
const SERVER = pubkeyOf("e3".repeat(32));
const JO_KEY = "e4".repeat(32);
const JO = pubkeyOf(JO_KEY);
const SAM = pubkeyOf("e5".repeat(32));
const STRANGER = pubkeyOf("e6".repeat(32));
const COORD = coordOf(FOUNDER, "tide");

/** In the example record's holders with backer Shares. */
const JO_WALLET = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
/** Holds nothing in the example record. */
const SAM_WALLET = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";
/** The reader's wallet: a key of its own, so it signs the link itself. In no record until it backs. */
const READER_WALLET_KEY = "5a".repeat(32);
const READER_WALLET = addressOf(
  Uint8Array.from(Buffer.from(READER_WALLET_KEY, "hex")),
);
const SHARE = 1_000_000_000_000_000_000n;

const numbers = numbersV2Content({ coordinate: COORD, now: now() }) as {
  key: string;
  contracts: { dollar: string };
};
const DOLLAR = numbers.contracts.dollar.toLowerCase();

/** A wallet link as the server stores it (its proof is checked by the server when written, not by readers). */
function link(person: string, wallet: string) {
  return event(
    37017,
    person,
    { v: 1, address: wallet },
    [
      ["d", wallet],
      ["address", wallet],
    ],
    now() - 600,
  );
}

function seed(relay: Relay) {
  relay.seed(
    event(
      37001,
      FOUNDER,
      {
        pitch: "Tide Maps, in one sentence.",
        stage: "draft",
        phase: "building",
      },
      [
        ["d", "tide"],
        ["name", "Tide Maps"],
        ["t", "dao-launchpad"],
        ["admission", "curated"],
        ["chain-key", numbers.key],
      ],
      now() - 3_000,
    ),
  );
  relay.seed(event(39009, SERVER, numbers, [["d", numbers.key]], now() - 60));
  // Someone who is not the server signs a newer record of the same pot in which Sam's wallet holds Shares.
  const forged = numbersV2Content({
    coordinate: COORD,
    now: now(),
    patch: (c) => {
      (c.holders as { account: string }[])[0].account = SAM_WALLET;
    },
  });
  relay.seed(event(39009, STRANGER, forged, [["d", numbers.key]], now() - 10));
  for (const [person, name, wallet] of [
    [JO, "Jo", JO_WALLET],
    [SAM, "Sam", SAM_WALLET],
  ] as const) {
    relay.seed(event(0, person, { name }, [], now() - 600));
    relay.seed(link(person, wallet));
  }
}

/** The server: investing on, its own key; and its wallet-link endpoints, counted. */
async function server(page: Page) {
  const registered: unknown[] = [];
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
  await page.route("**/auth/siwe/nonce", (route) =>
    route.fulfill({
      json: { nonce: "potprofile123456", domain: "localhost", chain_id: 31337 },
    }),
  );
  await page.route("**/auth/siwe/register", (route) => {
    registered.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        status: "already_member",
        npub: READER,
        evm_address: READER_WALLET,
      },
    });
  });
  return registered;
}

/** The pot's answers for a Back, and once it lands, the server's newer record in which the reader's wallet holds Shares. */
function potChain(page: Page, relay: Relay): Promise<FakePotChain> {
  return installFakePotChain(page, {
    wallet: {
      account: READER_WALLET,
      connected: true,
      privateKey: READER_WALLET_KEY,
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
      balanceOf: (_args, to) => [to === DOLLAR ? 100_000_000n : 0n],
    },
  }).then((chain) => {
    chain.onSend = () => {
      const after = numbersV2Content({
        coordinate: COORD,
        now: now(),
        patch: (c) => {
          const holders = c.holders as Record<string, string>[];
          holders.push({
            account: READER_WALLET,
            shares: 980_000_000_000_000_000n.toString(),
            teamShares: "0",
          });
          c.holderCount = (c.holderCount as number) + 1;
        },
      });
      relay.seed(event(39009, SERVER, after, [["d", numbers.key]], now()));
    };
    return chain;
  });
}

/** The page does not scroll sideways, and `inside` ends within the screen. */
async function expectNoSidewaysScroll(
  page: Page,
  inside: ReturnType<Page["getByTestId"]>,
) {
  const width = await page.evaluate(() => window.innerWidth);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width);
  const box = await inside.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
}

const links = (relay: Relay, person: string) =>
  relay.events.filter((e) => e.kind === 37017 && e.pubkey === person);

test("a profile lists what the person's linked wallet backs, from the server's record; a stranger-signed record adds nothing", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const relay = createMockRelay({ applyDeletions: true });
  seed(relay);
  await install(page, relay, READER_KEY);
  await server(page);

  await page.goto(`/u/${JO}`);
  const backs = page.getByTestId("profile-backs");
  await expect(backs.getByRole("heading", { name: "Backs" })).toBeVisible({
    timeout: 30_000,
  });
  const row = backs.getByTestId("profile-back");
  await expect(row).toHaveCount(1);
  await expect(row.getByRole("link", { name: "Tide Maps" })).toBeVisible();
  await expect(row.getByTestId("money-facts")).toContainText(
    "dollars in the project",
  );
  await expect(backs.getByTestId("profile-backs-note")).toHaveCount(0);
  // Another person's profile has no switch: only your own does.
  await expect(backs.getByRole("switch")).toHaveCount(0);
  await expectAccessible(page, "A profile with the projects the person backs");

  // Sam's wallet holds Shares only in the record a stranger signed: Sam's profile lists nothing.
  await page.goto(`/u/${SAM}`);
  await expect(page.getByTestId("profile-following-count")).toBeVisible({
    timeout: 30_000,
  });
  // Wait for the read that made Jo's list, so "nothing" is an answer, not a list still on its way.
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId("profile-backs")).toHaveCount(0);
});

test("your own profile never says 'backs no project' on a failed read: Try again finds the list and keeps focus", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const relay = createMockRelay({ applyDeletions: true });
  seed(relay);
  await install(page, relay, JO_KEY);
  await server(page);
  relay.refuseReads((filter) =>
    filter.kinds?.includes(39009) ? "error: the records are not there" : null,
  );

  await page.goto(`/u/${JO}`);
  const mine = page.getByTestId("profile-backs");
  const failed = mine.getByTestId("profile-backs-failed");
  await expect(failed).toHaveText(
    "Your backs could not be read just now, so none are listed. Try again",
    { timeout: 30_000 },
  );
  await expect(mine.getByTestId("profile-backs-none")).toHaveCount(0);
  await expect(mine).not.toContainText("backs no project");
  await expectAccessible(page, "Your own backs, when they could not be read");

  relay.refuseReads(null);
  const again = failed.getByRole("button", { name: "Try again" });
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(
    mine.getByTestId("profile-back").getByRole("link", { name: "Tide Maps" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(failed).toHaveCount(0);
  // The button is gone with the failure: focus goes to the section's heading, not the page.
  await expect(mine.getByRole("heading", { name: "Backs" })).toBeFocused();
});

test("Try again on 'whether your backs show' stays while it reads, then gives focus to the switch", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const relay = createMockRelay({ applyDeletions: true });
  seed(relay);
  await install(page, relay, JO_KEY);
  await server(page);
  const isLinks = (filter: { kinds?: number[] }) =>
    filter.kinds?.includes(37017) === true;
  relay.refuseReads((filter) =>
    isLinks(filter) ? "error: the links are not there" : null,
  );

  await page.goto(`/u/${JO}`);
  const mine = page.getByTestId("profile-backs");
  const failed = mine.getByTestId("show-backs-failed");
  await expect(failed).toContainText(
    "Whether your backs show could not be read just now.",
    { timeout: 30_000 },
  );

  // The server answers now, but slowly: while Try again reads, it stays, with focus on it.
  relay.refuseReads(null);
  relay.holdReads((filter) => isLinks(filter));
  const again = failed.getByRole("button", { name: "Try again" });
  await again.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1_000);
  await expect(again).toBeFocused();
  relay.releaseReads();

  await expect(failed).toHaveCount(0, { timeout: 30_000 });
  const toggle = mine.getByRole("switch", {
    name: "Show my backs on my profile",
  });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  // Focus is on the switch, or on its block when there is no wallet here to press it with: never the page.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const active = document.activeElement;
        if (!active || active === document.body) return false;
        return (
          active.getAttribute("role") === "switch" ||
          active.querySelector('[role="switch"]') !== null
        );
      }),
    )
    .toBe(true);
});

test.describe("showing your own backs", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(120_000);

  test("after a Back, one press shows it on your profile with one signed link; one press hides it from a visitor", async ({
    page,
    browser,
  }) => {
    const relay = createMockRelay({ applyDeletions: true });
    seed(relay);
    const chain = await potChain(page, relay);
    await install(page, relay, READER_KEY);
    const registered = await server(page);
    // A phone's width: the offer after a Back from a row must wrap under it, never widen the page.
    await page.setViewportSize({ width: 390, height: 844 });

    // Back Tide Maps from Jo's profile.
    await page.goto(`/u/${JO}`);
    const back = page
      .getByTestId("profile-back")
      .getByRole("button", { name: "Back Tide Maps" });
    await back.click({ timeout: 30_000 });
    const dialog = page.getByTestId("back-dialog");
    // Opened from a row, the dialog says which project it backs: the page under it is covered.
    await expect(
      page.getByRole("alertdialog", { name: "Back Tide Maps" }),
    ).toBeVisible();
    const confirm = dialog.getByRole("button", { name: "Back with 1 dollars" });
    await expect(confirm).toBeEnabled({ timeout: 15_000 });
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    expect(chain.sent).toHaveLength(1);

    // The reader's account is not linked: the offer, by keyboard. It says this is also where they are paid.
    const offer = page.getByTestId("show-backs-offer");
    await expect(offer).toContainText(
      "Your profile can list the projects this wallet backs. This also makes it the wallet your profile shows as where you are paid.",
    );
    await expectNoSidewaysScroll(page, offer);
    await expectAccessible(page, "The offer to show a Back on your profile");
    expect(links(relay, READER)).toHaveLength(0);
    const show = offer.getByRole("button", {
      name: "Show this on your profile",
    });
    await show.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("show-backs-done")).toHaveText(
      "Your backs now show on your profile.",
      { timeout: 15_000 },
    );
    // One signed link, of the wallet that backed, and nothing more.
    expect(links(relay, READER)).toHaveLength(1);
    const linked = newest(relay, 37017, READER);
    expect(linked?.body.address).toBe(READER_WALLET);
    expect(linked?.body.revoked).toBeUndefined();
    expect(registered).toHaveLength(1);
    expect(chain.sent).toHaveLength(1);

    // Your own profile lists it, with the switch on.
    await page.goto(`/u/${READER}`);
    const mine = page.getByTestId("profile-backs");
    await expect(
      mine.getByTestId("profile-back").getByRole("link", { name: "Tide Maps" }),
    ).toBeVisible({ timeout: 30_000 });
    const toggle = mine.getByRole("switch", {
      name: "Show my backs on my profile",
    });
    await expect(toggle).toHaveAttribute("aria-checked", "true");

    // A visitor sees it too.
    const visitorContext = await browser.newContext();
    const visitor = await visitorContext.newPage();
    await install(visitor, relay, VISITOR_KEY);
    await server(visitor);
    await visitor.goto(`/u/${READER}`);
    await expect(
      visitor
        .getByTestId("profile-back")
        .getByRole("link", { name: "Tide Maps" }),
    ).toBeVisible({ timeout: 30_000 });

    // Hide, by keyboard: one press, and one withdrawal of that link.
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(mine.getByTestId("show-backs-done")).toHaveText(
      "Your backs are hidden from your profile.",
      { timeout: 15_000 },
    );
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(mine.getByTestId("profile-back")).toHaveCount(0);
    expect(links(relay, READER)).toHaveLength(2);
    expect(newest(relay, 37017, READER)?.body.revoked).toBe(true);

    // The visitor no longer sees a list.
    await visitor.goto(`/u/${READER}`);
    await expect(visitor.getByTestId("profile-following-count")).toBeVisible({
      timeout: 30_000,
    });
    await visitor.waitForTimeout(1_500);
    await expect(visitor.getByTestId("profile-backs")).toHaveCount(0);
    await visitorContext.close();
  });

  test("the offer links only the account that backed: a wallet now showing another signs nothing", async ({
    page,
  }) => {
    const relay = createMockRelay({ applyDeletions: true });
    seed(relay);
    const chain = await potChain(page, relay);
    await install(page, relay, READER_KEY);
    const registered = await server(page);

    await page.goto(`/u/${JO}`);
    await page
      .getByTestId("profile-back")
      .getByRole("button", { name: "Back Tide Maps" })
      .click({ timeout: 30_000 });
    const dialog = page.getByTestId("back-dialog");
    const confirm = dialog.getByRole("button", { name: "Back with 1 dollars" });
    await expect(confirm).toBeEnabled({ timeout: 15_000 });
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    const offer = page.getByTestId("show-backs-offer");
    await expect(offer).toBeVisible();

    // The person switches account in their wallet before pressing (the page has not heard yet).
    await chain.setAccount(SAM_WALLET, false);
    await offer
      .getByRole("button", { name: "Show this on your profile" })
      .click();
    await expect(offer.getByTestId("show-backs-problem")).toHaveText(
      "Your wallet now shows another account than the one you backed with, so nothing was published. Switch back to that account, then press again.",
      { timeout: 15_000 },
    );
    expect(links(relay, READER)).toHaveLength(0);
    expect(registered).toHaveLength(0);
  });
});
