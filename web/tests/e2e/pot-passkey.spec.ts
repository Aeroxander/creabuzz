import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import {
  PLAY_DOLLAR_ABI,
  TREASURY_ABI,
} from "@creaton/core/pot/abis.generated.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import {
  type FakePasskeyAccount,
  installFakePasskeyAccount,
} from "../helpers/fake-passkey-account";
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
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * Backing a project and taking Shares out with a passkey account on web, with no wallet in the browser: the person's own
 * account, made from their passkey, sends the step as one operation with the network fee paid for them. Against a
 * stand-in for the pot's network, its bundler and fee service, and the passkey (`fake-passkey-account.ts`), so every
 * passkey prompt and every operation is counted.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`, which sets the site's passkey accounts on
 * the pot's network); anywhere else it skips.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER = pubkeyOf("e1".repeat(32));
const SERVER = pubkeyOf("e2".repeat(32));
const PERSON_KEY = "a3".repeat(32);
const PERSON = pubkeyOf(PERSON_KEY);
const COORD = coordOf(FOUNDER, "harbor");
const SHARE = 1_000_000_000_000_000_000n;
const NEW_PAUSE = `0x${"dc".repeat(20)}`;
const ZERO = `0x${"0".repeat(40)}`;
const WALLET = `0x${"ab".repeat(20)}`;

const numbers = () =>
  numbersV2Content({ coordinate: COORD, now: now() }) as Record<
    string,
    unknown
  > & {
    key: string;
    contracts: { dollar: string; treasury: string };
  };
const { contracts } = numbers();
const DOLLAR = contracts.dollar.toLowerCase();
const TREASURY = contracts.treasury.toLowerCase();

interface World {
  chain: FakePotChain;
  passkey: FakePasskeyAccount;
  held: { shares: bigint };
}

/**
 * No wallet in the browser; a person signed in who has a passkey account. The pot's dollar has no pay-and-call, so a Back
 * is two calls (approve, then join), sent as one operation. Landed calls move the Shares the account holds.
 */
async function world(
  page: Page,
  {
    shares = 0n,
    wallet = null,
  }: {
    shares?: bigint;
    /** A wallet in the browser too, already sharing its account, holding these Shares. */
    wallet?: { shares: bigint } | null;
  } = {},
): Promise<World> {
  const held = { shares: shares * SHARE };
  const walletShares = (wallet?.shares ?? 0n) * SHARE;
  const chain = await installFakePotChain(page, {
    wallet: wallet ? { account: WALLET, connected: true } : null,
    answers: {
      supportsInterface: [false],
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
      balanceOf: (args, to) => [
        to === DOLLAR
          ? 100_000_000n
          : String(args[0]).toLowerCase() === WALLET
            ? walletShares
            : held.shares,
      ],
      pauseGate: [ZERO],
      parkedOf: () => [0n],
      quoteTakeOut: (args) => [
        ((args[1] as bigint) * 2_000_000n) / SHARE,
        0n,
        0n,
      ],
    },
  });
  chain.onSend = (tx) => {
    const call = decodeCall(TREASURY_ABI, tx.data);
    if (call?.name === "join")
      held.shares += ((call.args[0] as bigint) * SHARE * 98n) / 100_000_000n;
    if (call?.name === "leave") held.shares -= call.args[0] as bigint;
  };
  const passkey = await installFakePasskeyAccount(page, chain);
  // The person's passkey account, as this browser keeps it for them.
  await page.addInitScript(
    ([pubkey, keys]) =>
      localStorage.setItem(`buzz.passkey.account:${pubkey}`, keys),
    [PERSON, JSON.stringify(passkey.keys)] as const,
  );
  return { chain, passkey, held };
}

/** The project's page, its record and the server's record of its pot, with the person signed in. */
async function openProject(page: Page) {
  const relay = createMockRelay();
  const record = numbers();
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { phase: "building" },
      tags: [["chain-key", record.key]],
    }),
  );
  relay.seed(event(39009, SERVER, record, [["d", record.key]], now() - 60));
  await install(page, relay, PERSON_KEY);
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
}

async function backBox(page: Page): Promise<Locator> {
  const box = page.getByTestId("back-box");
  await expect(box.getByLabel("How many dollars?")).toBeVisible({
    timeout: 20_000,
  });
  return box;
}

async function review(page: Page, box: Locator, amount: string) {
  await box.getByLabel("How many dollars?").fill(amount);
  await box.getByRole("button", { name: "Back", exact: true }).click();
  const dialog = page.getByTestId("back-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("backing and taking out with a passkey account", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(90_000);

  test("Back: one passkey prompt for both calls, the fee paid, and the words say account", async ({
    page,
  }) => {
    const { chain, passkey } = await world(page);
    await openProject(page);
    const box = await backBox(page);
    const dialog = await review(page, box, "25");
    await expect(dialog).toContainText(
      "Nothing is sent until you press the button below and say yes with your passkey.",
    );
    await expect(dialog.getByTestId("pot-dialog-sender")).toHaveText(
      "Your passkey is asked once, for both steps. The network fee is paid for you.",
    );
    await expect(dialog).not.toContainText(/wallet/i);
    expect(passkey.prompts).toBe(0);

    await dialog.getByRole("button", { name: "Back with 25 dollars" }).click();
    await expect(page.getByText("Backed. Your new Shares show")).toBeVisible({
      timeout: 30_000,
    });
    await expect(dialog).toHaveCount(0);

    // One prompt, one operation from the account the passkey makes, with both calls in it, in order.
    expect(passkey.prompts).toBe(1);
    expect(passkey.ops).toHaveLength(1);
    expect(passkey.ops[0].sender).toBe(passkey.account);
    expect(
      passkey.asked.filter((m) => m === "zd_sponsorUserOperation"),
    ).toHaveLength(1);
    expect(chain.sent.map((tx) => [tx.from, tx.to])).toEqual([
      [passkey.account, DOLLAR],
      [passkey.account, TREASURY],
    ]);
    const approve = decodeCall(PLAY_DOLLAR_ABI, chain.sent[0].data);
    expect(approve?.name).toBe("approve");
    expect(String(approve?.args[0]).toLowerCase()).toBe(TREASURY);
    expect(approve?.args[1]).toBe(25_000_000n);
    const join = decodeCall(TREASURY_ABI, chain.sent[1].data);
    expect(join?.name).toBe("join");
    expect(join?.args[0]).toBe(25_000_000n);
    // The Shares go to the passkey account itself.
    expect(String(join?.args[2]).toLowerCase()).toBe(passkey.account);
  });

  test("Take out: one prompt, and the money is in your account", async ({
    page,
  }) => {
    const { chain, passkey } = await world(page, { shares: 10n });
    await openProject(page);
    const yours = page.getByTestId("your-shares");
    await expect(yours.getByTestId("holding-shares")).toHaveText("10 Shares", {
      timeout: 20_000,
    });
    await yours.getByRole("button", { name: "Take out", exact: true }).click();
    const dialog = page.getByTestId("takeout-dialog");
    await expect(dialog).toContainText("say yes with your passkey.");
    await expect(dialog.getByTestId("pot-dialog-sender")).toHaveText(
      "The network fee is paid for you.",
    );
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(
      page.getByText("Taken out. The money is in your account."),
    ).toBeVisible({ timeout: 30_000 });
    expect(passkey.prompts).toBe(1);
    expect(passkey.ops).toHaveLength(1);
    expect(chain.sent).toHaveLength(1);
    expect(chain.sent[0].from).toBe(passkey.account);
    expect(chain.sent[0].to).toBe(TREASURY);
    const leave = decodeCall(TREASURY_ABI, chain.sent[0].data);
    expect(leave?.name).toBe("leave");
    expect(leave?.args[0]).toBe(10n * SHARE);
    expect(String(leave?.args[2]).toLowerCase()).toBe(passkey.account);
    await expect(yours.getByTestId("holding-none")).toBeVisible();
  });

  test("Take out of parked Shares: the passkey is asked once, and no line names a wallet", async ({
    page,
  }) => {
    const { chain } = await world(page, { shares: 10n });
    // Shares parked in a holder pause Your Shares reads (so a step may go to it).
    chain.answers.pauseGate = [NEW_PAUSE];
    chain.answers.parkedOf = () => [5n * SHARE];
    await openProject(page);
    const yours = page.getByTestId("your-shares");
    await expect(yours.getByTestId("holding-shares")).toHaveText(
      "15 Shares (5 parked)",
      { timeout: 20_000 },
    );
    await yours.getByRole("button", { name: "Take out", exact: true }).click();
    const dialog = page.getByTestId("takeout-dialog");
    await expect(dialog.getByTestId("takeout-unparks")).toHaveText(
      "Taking out takes your parked Shares back first, in the same press.",
      { timeout: 20_000 },
    );
    await expect(dialog.getByTestId("pot-dialog-sender")).toHaveText(
      "Your passkey is asked once, for both steps. The network fee is paid for you.",
    );
    await expect(dialog).not.toContainText(/wallet/i);
  });

  test("a call to a contract the page never read is refused, with nothing signed or sent", async ({
    page,
  }) => {
    const { chain, passkey } = await world(page, { shares: 10n });
    await openProject(page);
    const yours = page.getByTestId("your-shares");
    await expect(yours.getByTestId("holding-shares")).toHaveText("10 Shares", {
      timeout: 20_000,
    });
    // Behind the page's back, Shares were parked in a holder pause no record names and Your Shares never read: taking
    // out would call it first.
    chain.answers.pauseGate = [NEW_PAUSE];
    chain.answers.parkedOf = () => [5n * SHARE];
    await yours.getByRole("button", { name: "Take out", exact: true }).click();
    const dialog = page.getByTestId("takeout-dialog");
    const confirm = dialog.getByTestId("pot-dialog-confirm");
    await expect(confirm).toBeEnabled({ timeout: 20_000 });
    await confirm.click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      "This app will not send that from your passkey account: it is not one of this project's contracts. Nothing was sent.",
    );
    expect(passkey.prompts).toBe(0);
    expect(passkey.ops).toEqual([]);
    expect(passkey.asked).toEqual([]);
    expect(chain.sent).toEqual([]);
  });

  test("a step whose answer timed out is looked up on the next press, never sent or signed again", async ({
    page,
  }) => {
    const { chain, passkey } = await world(page);
    await openProject(page);
    const box = await backBox(page);
    const dialog = await review(page, box, "25");
    passkey.loseNextSendAnswer();
    await dialog.getByRole("button", { name: "Back with 25 dollars" }).click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      "It was sent, but it has not landed yet. Press again in a few minutes to look for it: it is not sent a second time while it may still land.",
      { timeout: 30_000 },
    );
    expect(passkey.prompts).toBe(1);
    expect(passkey.ops).toHaveLength(1);

    // The next press looks it up: it landed, so nothing new is asked for or sent.
    const confirm = dialog.getByTestId("pot-dialog-confirm");
    await expect(confirm).toHaveText("Look for your backing");
    await confirm.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByText("Backed. Your new Shares show")).toBeVisible();
    expect(passkey.prompts).toBe(1);
    expect(passkey.ops).toHaveLength(1);
    expect(chain.sent).toHaveLength(2);
    expect(passkey.asked).toContain("eth_getUserOperationReceipt");
  });

  test("an account the network gives another address for: nothing can be pressed", async ({
    page,
  }) => {
    const { passkey } = await world(page);
    passkey.nodeAddress = `0x${"66".repeat(20)}`;
    await openProject(page);
    const gate = page.getByTestId("back-box").getByTestId("pot-gate");
    await expect(gate).toHaveAttribute("data-state", "account-mismatch", {
      timeout: 20_000,
    });
    await expect(gate).toContainText(
      "The network gave a different address for your account than the one your passkey makes",
    );
    await expect(gate.getByRole("button")).toHaveCount(0);
    await expect(page.getByLabel("How many dollars?")).toHaveCount(0);
  });

  test("an account that could not be found: Try again by keyboard finds it, and Back is there", async ({
    page,
  }) => {
    const { passkey } = await world(page);
    passkey.factoryDown = true;
    await openProject(page);
    const gate = page.getByTestId("back-box").getByTestId("pot-gate");
    await expect(gate).toHaveAttribute("data-state", "account-unreadable", {
      timeout: 20_000,
    });
    await expect(gate).toContainText(
      "Your account could not be found just now, so nothing can be sent from it. Try again in a moment.",
    );
    const again = gate.getByRole("button", { name: "Try again" });
    // Still down: the press keeps its place and the sentence stays.
    await again.focus();
    await page.keyboard.press("Enter");
    await expect(gate).toHaveAttribute("data-state", "account-unreadable");
    await expect(again).toBeFocused();

    passkey.factoryDown = false;
    await page.keyboard.press("Space");
    await backBox(page);
    expect(passkey.prompts).toBe(0);
  });

  test("a wallet in the browser too: the card says which account acts, and the person can switch by keyboard", async ({
    page,
  }) => {
    await world(page, { shares: 0n, wallet: { shares: 7n } });
    await openProject(page);
    // One line says who acts, on the gate that speaks; the quiet ones say nothing.
    const sender = page.getByTestId("pot-sender");
    await expect(sender).toHaveCount(1, { timeout: 20_000 });
    await expect(sender).toHaveAttribute("data-sender", "passkey");
    await expect(sender).toContainText("You act with your account (passkey");
    const yours = page.getByTestId("your-shares");
    await expect(yours.getByTestId("holding-none")).toBeVisible({
      timeout: 20_000,
    });

    // To the wallet, by keyboard: Your Shares reads its Shares, and the press keeps its place, now offering the passkey.
    const change = sender.getByTestId("pot-sender-switch");
    await expect(change).toHaveText("Use my browser wallet instead");
    await change.focus();
    await page.keyboard.press("Enter");
    await expect(sender).toHaveAttribute("data-sender", "wallet");
    await expect(sender).toContainText("You act with your browser wallet.");
    await expect(change).toHaveText("Use my passkey account instead");
    await expect(change).toBeFocused();
    await expect(yours.getByTestId("holding-shares")).toHaveText("7 Shares", {
      timeout: 20_000,
    });
    await backBox(page);

    // The choice is kept in this browser.
    await page.reload();
    await expect(page.getByTestId("pot-sender")).toHaveAttribute(
      "data-sender",
      "wallet",
      { timeout: 20_000 },
    );
    await expect(
      page.getByTestId("your-shares").getByTestId("holding-shares"),
    ).toHaveText("7 Shares", { timeout: 20_000 });

    // And back to the passkey account with Space.
    await page.getByTestId("pot-sender-switch").focus();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("pot-sender")).toHaveAttribute(
      "data-sender",
      "passkey",
    );
    await expect(
      page.getByTestId("your-shares").getByTestId("holding-none"),
    ).toBeVisible({ timeout: 20_000 });
  });

  test("an account the network gives another address for, with a wallet in the browser: the way to the wallet", async ({
    page,
  }) => {
    const { passkey } = await world(page, { wallet: { shares: 0n } });
    passkey.nodeAddress = `0x${"66".repeat(20)}`;
    await openProject(page);
    const gate = page.getByTestId("back-box").getByTestId("pot-gate");
    await expect(gate).toHaveAttribute("data-state", "account-mismatch", {
      timeout: 20_000,
    });
    await expect(gate).toContainText("Use your browser wallet instead");
    await expect(gate).not.toContainText("browser with a wallet");
    const change = page.getByTestId("pot-sender-switch");
    await expect(change).toHaveText("Use my browser wallet instead");
    await change.focus();
    await page.keyboard.press("Enter");
    await backBox(page);
    await expect(page.getByTestId("pot-sender")).toHaveAttribute(
      "data-sender",
      "wallet",
    );
  });
});
