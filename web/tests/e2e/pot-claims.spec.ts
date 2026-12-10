import { topicOf } from "@creaton/core/launchpad/work.ts";
import { decodeCall, signatureOf } from "@creaton/core/pot/abi-codec.ts";
import {
  TASK_BOOK_ABI,
  TREASURY_ABI,
} from "@creaton/core/pot/abis.generated.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";

// The one example record the server and the phone app test against, moved to a project and a moment.
import {
  numbersV2Content,
  withTasks,
} from "../../../app/tests/helpers/numbers-v2-fixture";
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
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * "Money you can claim" on a project's Money card, against a stand-in for the pot's network: a person takes out while money
 * is set aside for a task, finds what they are owed by looking back through the network's own records, and claims it with
 * one press; every figure is read from the network for the connected account. A look back that fails is said, and Take
 * out stays where it is.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); anywhere else it skips.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER = pubkeyOf("e1".repeat(32));
const SERVER = pubkeyOf("e2".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");
const HOLDER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const SHARE = 1_000_000_000_000_000_000n;
const DOLLAR = 1_000_000n;
/** The task the take-out leaves money owed on. */
const SERIAL = 42n;

/**
 * The record, with the example's list of tasks: none of them holds anything for this account, so what the person is owed
 * is found by the look back alone.
 */
const content = (at = now()) =>
  numbersV2Content({
    coordinate: COORD,
    now: at,
    patch: withTasks(),
  }) as Record<string, unknown> & {
    key: string;
    contracts: { shares: string; treasury: string };
    tasks: { book: string; bookBlock: number };
  };
const numbers = content();
const SHARES = numbers.contracts.shares.toLowerCase();
const TREASURY = numbers.contracts.treasury.toLowerCase();
const BOOK = numbers.tasks.book.toLowerCase();

const FIELDS = (
  TASK_BOOK_ABI.find((i) => i.type === "function" && i.name === "taskOf") as {
    outputs: { components: { name: string }[] }[];
  }
).outputs[0].components.map((c) => c.name);

/** When the task's dates were set: fixed, so two reads of the same task agree (the press reads it again before sending). */
const TASK_TIME = now();

/** Task `SERIAL` as the book has it: it ended with 10 dollars set aside and 5 back. Any other task does not exist. */
function taskOf(serial: bigint) {
  const t = TASK_TIME;
  const ended: Record<string, bigint | string> = {
    what: `0x${"ab".repeat(32)}`,
    payee: `0x${"0".repeat(40)}`,
    state: 5n,
    shareBps: 100n,
    ringIdx: 0n,
    takenBy: `0x${"15".repeat(20)}`,
    announcedAt: BigInt(t - 9_000),
    noticeEnd: BigInt(t - 8_000),
    expiresAt: BigInt(t - 1_000),
    takenAt: BigInt(t - 7_000),
    deadline: BigInt(t - 1_000),
    maxDollars: 20n * DOLLAR,
    locked: 10n * DOLLAR,
    stayer: 0n,
    noteFace: 3n * DOLLAR,
    returned: 5n * DOLLAR,
    notesLeft: 1_500_000n,
  };
  const task = serial === SERIAL ? ended : { ...ended, state: 0n };
  return [FIELDS.map((name) => task[name])];
}

const word = (hex: string) => `0x${hex.replace(/^0x/, "").padStart(64, "0")}`;
const mintedEvent = TASK_BOOK_ABI.find(
  (i) => i.type === "event" && i.name === "NoteMinted",
);
if (!mintedEvent) throw new Error("the task book has no NoteMinted event");
const MINTED = topicOf(signatureOf(mintedEvent));

/**
 * The pot's answers: 10 Shares that take out for 2 dollars each, 3 dollars of it owed for task `SERIAL` on top. A landed
 * take-out takes the Shares, writes the claim and its record (a log of the book, as the chain would); a landed claim pays
 * it out (the claim reads zero after).
 */
async function potChain(page: Page, { logOfTx = false } = {}) {
  const held = { shares: 10n * SHARE };
  /** What a landed take-out does, changed by a spec between take-outs: whether the Shares go, and the log names it. */
  const takes = { logOfTx, keepShares: false };
  const owed = new Map<bigint, bigint>();
  const chain = await installFakePotChain(page, {
    wallet: { account: HOLDER, connected: true },
    answers: {
      supportsInterface: [true],
      doorOpenNow: [true],
      balanceOf: (_args, to) => [to === SHARES ? held.shares : 0n],
      pauseGate: [`0x${"0".repeat(40)}`],
      parkedOf: () => [0n],
      quoteTakeOut: (args) => [
        ((args[1] as bigint) * 2_000_000n) / SHARE,
        3n * DOLLAR,
        0n,
      ],
      tasks: [BOOK],
      taskOf: (args) => taskOf(args[0] as bigint),
      noteOf: (args) => [
        String(args[1]).toLowerCase() === HOLDER
          ? (owed.get(args[0] as bigint) ?? 0n)
          : 0n,
      ],
      // The book's own figure: the claim's part of what came back (5 of 10).
      claimableNote: (args) => [
        ((owed.get(args[0] as bigint) ?? 0n) * 5n) / 10n,
      ],
    },
  });
  chain.onSend = (tx) => {
    const call = decodeCall(TREASURY_ABI, tx.data);
    if (call?.name === "leave") {
      if (!takes.keepShares) held.shares -= call.args[0] as bigint;
      owed.set(SERIAL, 3n * DOLLAR);
      chain.logs.push({
        address: BOOK,
        topics: [MINTED, word(SERIAL.toString(16)), word(HOLDER.slice(2))],
        data: "0x",
        block: 990,
        // The log names the take-out's own transaction only when the spec asks: then the page finds it on its own.
        ...(takes.logOfTx ? { tx: tx.hash } : {}),
      });
    }
    if (call?.name === "claimNote") owed.set(call.args[0] as bigint, 0n);
  };
  return { chain, held, owed, takes };
}

/** A project whose record names a pot and lists its tasks; returns the claims list. */
async function openProject(page: Page): Promise<Locator> {
  const relay = createMockRelay();
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { phase: "building" },
      tags: [["chain-key", numbers.key]],
    }),
  );
  relay.seed(event(39009, SERVER, content(), [["d", numbers.key]], now() - 60));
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
  const claims = page.getByTestId("claims");
  await expect(claims).toBeVisible({ timeout: 20_000 });
  return claims;
}

/** Take all 10 Shares out, through the dialog. */
async function takeOutAll(page: Page) {
  const yours = page.getByTestId("your-shares");
  await yours.getByRole("button", { name: "Take out", exact: true }).click();
  const dialog = page.getByTestId("takeout-dialog");
  await expect(dialog.getByTestId("takeout-note")).toContainText(
    "Part of the project's money is set aside for a task",
  );
  return dialog;
}

const claimSends = (chain: FakePotChain) =>
  chain.sent.filter(
    (tx) => decodeCall(TREASURY_ABI, tx.data)?.name === "claimNote",
  );

test.describe("money you can claim, on a project's page", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(60_000);

  test("take out with money set aside, find the claim by looking back, claim it by keyboard: nothing is left to claim", async ({
    page,
  }) => {
    const { chain } = await potChain(page);
    const claims = await openProject(page);
    await expect(
      claims.getByRole("heading", { name: "Money you can claim" }),
    ).toBeVisible();
    await expect(claims.getByTestId("claims-never-expire")).toContainText(
      "Money you are owed from a task never runs out.",
    );
    await expect(claims.getByTestId("claims-none")).toHaveText(
      "Nothing is waiting for you to claim.",
    );

    // The Take out dialog says money is set aside, and no longer sends the person to the phone app.
    const dialog = await takeOutAll(page);
    await expect(dialog.getByTestId("takeout-note")).not.toContainText(
      "phone app",
    );
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(
      page.getByText("Taken out. The money is in your wallet."),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    // The take-out's own records did not name it, so what it left owed was not found: the list never says "nothing" and
    // points to the look back instead.
    await expect(claims.getByTestId("claims-none")).toHaveText(
      "Nothing is listed for you yet, but a take-out made here left money owed that was not found. Press “Look for money I can claim” to find it.",
    );
    // A look counts for the take-outs that landed before it began, by the second: start it in a later second.
    await page.waitForTimeout(1_100);

    // The look back finds the claim the take-out wrote; every figure is read from the network.
    const look = claims.getByRole("button", {
      name: "Look for money I can claim",
    });
    await look.focus();
    await page.keyboard.press("Enter");
    await expect(claims.getByTestId("claims-look-words")).toHaveText(
      "Looked back to the start of this project's tasks.",
    );
    const row = claims.getByTestId("claims-row");
    await expect(row).toHaveCount(1);
    // The row names its task by when it was taken, and its press is described by that same sentence.
    await expect(row).toContainText(
      /The task taken on .+: you took out while 10 dollars were set aside for it\. The task is ended\./,
    );
    await expect(row.getByTestId("claims-row-line")).toHaveText(
      "You can claim 1.50 dollars now.",
    );
    await expectAccessible(page, "Money you can claim");

    // Enter opens the Claim dialog; Escape closes it and gives focus back to the press.
    const claim = row.getByRole("button", { name: "Claim 1.50 dollars" });
    await expect(claim).toHaveAccessibleDescription(
      /^The task taken on .+: you took out while 10 dollars were set aside for it\./,
    );
    await claim.focus();
    await page.keyboard.press("Enter");
    const sheet = page.getByTestId("claim-dialog");
    await expect(sheet.getByTestId("claim-set-aside")).toHaveText("10 dollars");
    await expect(sheet.getByTestId("claim-returned")).toHaveText("5 dollars");
    await expect(sheet.getByTestId("claim-owed")).toHaveText("1.50 dollars");
    await expect(sheet.getByTestId("claim-words")).toContainText(
      "The money goes to your account.",
    );
    await expectAccessible(page, "Claim dialog");
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(claim).toBeFocused();
    expect(claimSends(chain)).toEqual([]);

    // Space on the dialog's press sends the one claim, for the connected account.
    await page.keyboard.press("Enter");
    const press = sheet.getByRole("button", { name: "Claim 1.50 dollars" });
    await expect(press).toBeEnabled();
    await press.focus();
    await page.keyboard.press("Space");
    // The press reads the claim again before it sends, then waits for the call to land: slower on a busy machine.
    await expect(sheet.getByTestId("pot-dialog-problem")).toHaveCount(0);
    await expect(
      page.getByText("Claimed. The money is in your wallet."),
    ).toBeVisible({ timeout: 15_000 });
    await expect(sheet).toHaveCount(0);
    const sent = claimSends(chain);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(TREASURY);
    expect(sent[0].from).toBe(HOLDER);
    const call = decodeCall(TREASURY_ABI, sent[0].data);
    expect(call?.args[0]).toBe(SERIAL);
    expect(String(call?.args[1]).toLowerCase()).toBe(HOLDER);

    // Read again: the claim is paid, nothing is left to claim, and focus is on the list's heading, not lost to the page.
    await expect(claims.getByTestId("claims-none")).toHaveText(
      "Nothing is waiting for you to claim.",
    );
    await expect(
      claims.getByRole("heading", { name: "Money you can claim" }),
    ).toBeFocused();
  });

  test("what a take-out left owed is listed without a look back: read from that take-out's own records", async ({
    page,
  }) => {
    await potChain(page, { logOfTx: true });
    const claims = await openProject(page);
    const dialog = await takeOutAll(page);
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(dialog).toHaveCount(0);
    const row = claims.getByTestId("claims-row");
    await expect(row.getByTestId("claims-row-line")).toHaveText(
      "You can claim 1.50 dollars now.",
    );
    // Nobody looked back: the list was read again once the take-out's own records were.
    await expect(claims.getByTestId("claims-look-words")).toHaveText("");
  });

  test("a second take-out whose claim was not found: the list under the first one says one is missing", async ({
    page,
  }) => {
    const { takes } = await potChain(page, { logOfTx: true });
    takes.keepShares = true;
    const claims = await openProject(page);
    let dialog = await takeOutAll(page);
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(dialog).toHaveCount(0);
    const row = claims.getByTestId("claims-row");
    await expect(row).toHaveCount(1);
    // The first take-out's claim was found: the list is whole, nothing is said under it.
    await expect(claims.getByTestId("claims-more")).toHaveCount(0);

    // The second take-out's records do not name it: its claim is not found, and the list says so under its one row.
    takes.logOfTx = false;
    dialog = await takeOutAll(page);
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(claims.getByTestId("claims-more")).toHaveText(
      "A take-out made here left money owed that is not listed yet. Press “Look for money I can claim” to find it.",
      { timeout: 20_000 },
    );
    await expect(row).toHaveCount(1);
  });

  test("the wallet shows another account by the time of the claim: nothing is sent, and the dialog says what to do", async ({
    page,
  }) => {
    const { chain } = await potChain(page, { logOfTx: true });
    const claims = await openProject(page);
    const dialog = await takeOutAll(page);
    await dialog.getByRole("button", { name: "Take out 10 Shares" }).click();
    await expect(dialog).toHaveCount(0);
    const row = claims.getByTestId("claims-row");
    await row.getByRole("button", { name: "Claim 1.50 dollars" }).click();
    const sheet = page.getByTestId("claim-dialog");
    const press = sheet.getByRole("button", { name: "Claim 1.50 dollars" });
    await expect(press).toBeEnabled();
    // Changed in the wallet, before the page has heard of it.
    await chain.setAccount(`0x${"7b".repeat(20)}`, false);
    await press.click();
    await expect(sheet.getByRole("alert")).toHaveText(
      "Your wallet now shows a different account than the one this was prepared for. Nothing was sent. Close this and open it again.",
    );
    await expect(sheet).toBeVisible();
    expect(claimSends(chain)).toEqual([]);
    // Closed, the list is read for the account the wallet shows now (nothing to claim), and the keyboard is on its heading.
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(claims.getByTestId("claims-none")).toBeVisible();
    await expect(
      claims.getByRole("heading", { name: "Money you can claim" }),
    ).toBeFocused();
    expect(claimSends(chain)).toEqual([]);
  });

  test("'Where you claim it' in Take out closes the dialog and lands on the list", async ({
    page,
  }) => {
    await potChain(page);
    const claims = await openProject(page);
    const dialog = await takeOutAll(page);
    const where = dialog.getByRole("button", { name: "Where you claim it" });
    await where.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(
      claims.getByRole("heading", { name: "Money you can claim" }),
    ).toBeFocused();
  });

  test("a look back the network refuses is said, finds nothing, and Take out stays", async ({
    page,
  }) => {
    const { chain } = await potChain(page);
    const claims = await openProject(page);
    chain.logsDown = true;
    await claims
      .getByRole("button", { name: "Look for money I can claim" })
      .click();
    await expect(claims.getByTestId("claims-look-words")).toHaveText(
      "Could not look just now. Try again in a moment.",
    );
    // Never "none" from a look that did not finish: the list says only what the server and this browser remember.
    await expect(claims.getByTestId("claims-look-words")).not.toContainText(
      "Nothing found",
    );
    const yours = page.getByTestId("your-shares");
    await expect(
      yours.getByRole("button", { name: "Take out", exact: true }),
    ).toBeVisible();
    const dialog = await takeOutAll(page);
    await expect(
      dialog.getByRole("button", { name: "Take out 10 Shares" }),
    ).toBeEnabled();
  });
});
