import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { TREASURY_ABI } from "@creaton/core/pot/abis.generated.ts";
import { formatAgentKey } from "@creaton/core/pq/agent-key.ts";
import { publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import { expect, type Locator, type Page } from "@playwright/test";
import { decrypt, getConversationKey } from "nostr-tools/nip44";

// The one example record the server and the phone app test against, moved to a project and a moment.
import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import { expectAccessible } from "../helpers/a11y";
import { type FakePqChain, installFakePqChain } from "../helpers/fake-pq-chain";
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
 * What the agent wallet's specs share: the founder's project page against the pot's stand-in with the agent wallet's stand-in
 * on it, what a person does on the card (make the wallet, fund it, give a grant), and what a spec needs to look at (the
 * requests and messages of the whole run, the founder's key kept in this browser).
 *
 * The specs need the pot build of `scripts/web-pot-mock-e2e.sh` that names an agent wallet network (`E2E_PQ_BUILD=1`).
 */

/** The build the card needs. */
export const PQ_BUILD =
  process.env.E2E_POT_BUILD === "1" && process.env.E2E_PQ_BUILD === "1";
export const NEEDS_PQ_BUILD =
  "needs the pot build with an agent wallet network (scripts/web-pot-mock-e2e.sh)";

export const FOUNDER_KEY = "e5".repeat(32);
export const FOUNDER = pubkeyOf(FOUNDER_KEY);
export const SERVER = pubkeyOf("e6".repeat(32));
/** The example's runner: the founder's wallet account. */
export const RUNNER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
export const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
export const PAIR = `0x${"9a".repeat(20)}`;
/** Two accounts an agent may be paid at. */
export const PAYEE = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
export const PAYEE2 = "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65";
export const DAY = 86_400;
export const D = 1_000_000n;
const PAUSE = `0x${"dc".repeat(20)}`;
const ZERO = `0x${"0".repeat(40)}`;

type Patch = (content: Record<string, unknown>) => void;
const COORD = coordOf(FOUNDER, "harbor");
export const content = (patch?: Patch) =>
  numbersV2Content({ coordinate: COORD, now: now(), patch }) as Record<
    string,
    unknown
  > & { key: string; contracts: { treasury: string; dollar: string } };

/** The record with `box` dollars built up in the allowance box (as the server worked it out). */
export const withBox =
  (box: bigint, more?: Patch): Patch =>
  (c) => {
    (c.allowance as Record<string, unknown>).box = box.toString();
    more?.(c);
  };

/** Everything a request or message of the run held: for the scans that no secret left the page. */
export interface RunLog {
  /** Every request's method, address and body. */
  requests: { method: string; url: string; body: string }[];
  /** Every console message and page error. */
  messages: string[];
  /** The files of the page that were asked for. */
  files: string[];
}

/** Start keeping the run's log; call before the page loads. */
export function keepLog(page: Page): RunLog {
  const log: RunLog = { requests: [], messages: [], files: [] };
  page.on("request", (request) => {
    log.requests.push({
      method: request.method(),
      url: request.url(),
      body: request.postData() ?? "",
    });
    log.files.push(request.url());
  });
  page.on("console", (message) => log.messages.push(message.text()));
  page.on("pageerror", (error) => log.messages.push(String(error)));
  return log;
}

export interface World {
  pot: FakePotChain;
  pq: FakePqChain;
  log: RunLog;
  /** The allowance as the Treasury holds it; a spec moves the box. */
  clock: { box: bigint; cap: bigint };
  numbers: ReturnType<typeof content>;
}

/**
 * The pot's answers (the allowance as the Treasury holds it, a pause when `paused`, nothing held), the agent wallet's stand-in
 * on top, and the founder's project page opened. A landed draw empties the box by what it took, as the chain would.
 */
export async function openFounder(
  page: Page,
  {
    account = RUNNER,
    box = 40n * D,
    paused = false,
    key = FOUNDER_KEY as string | null,
    patch,
    open = true,
  }: {
    account?: string;
    box?: bigint;
    paused?: boolean;
    key?: string | null;
    patch?: Patch;
    /** Open the page now; false leaves it for the spec (`openProjectPage`). */
    open?: boolean;
  } = {},
): Promise<World> {
  const log = keepLog(page);
  const numbers = content(withBox(box, patch));
  const clock = { box, cap: 500n * D };
  const last = now() - 3 * DAY;
  const pot = await installFakePotChain(page, {
    wallet: { account, connected: true },
    answers: {
      supportsInterface: [true],
      doorOpenNow: [true],
      balanceOf: [0n],
      parkedOf: [0n],
      quoteTakeOut: [0n, 0n, 0n],
      pauseGate: [paused ? PAUSE : ZERO],
      state: () => [0n, 0n, 0n, 0n, BigInt(now() - DAY), paused],
      day: [BigInt(DAY)],
      LINE_DIVISOR: [3n],
      box: () => [clock.box],
      boxCap: () => [clock.cap],
      ratePpm: () => [1_000n],
      pendingRatePpm: () => [0n],
      pendingAt: () => [0n],
      doorFlag: () => [true],
      lastCheckIn: () => [BigInt(last)],
      activeEnd: () => [BigInt(last + 14 * DAY)],
      MAX_RATE_PPM: [2_000n],
      unit: [BigInt(7 * DAY)],
      lastSettle: () => [BigInt(now() - DAY)],
    },
  });
  const pq = await installFakePqChain(page, pot, {
    chainId: Number(numbers.chainId),
    dollar: numbers.contracts.dollar,
    treasury: numbers.contracts.treasury,
  });
  // A landed draw empties the box by what it took, as the Treasury does (the table puts the dollars in the account).
  pq.whenLanded = (tx) => {
    const call = decodeCall(TREASURY_ABI, tx.data);
    if (call?.name === "draw") clock.box -= call.args[1] as bigint;
  };
  const world: World = { pot, pq, log, clock, numbers };
  if (open) await openProjectPage(page, world, { key });
  return world;
}

/** Open the founder's project page (`key` signs in; null for nobody) and wait for the Money card. */
export async function openProjectPage(
  page: Page,
  world: World,
  { key = FOUNDER_KEY as string | null } = {},
): Promise<void> {
  const relay = createMockRelay();
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { phase: "building" },
      tags: [["chain-key", world.numbers.key]],
    }),
  );
  relay.seed(
    event(39009, SERVER, world.numbers, [["d", world.numbers.key]], now() - 60),
  );
  await install(page, relay, key);
  // Investing off: no Back box, so Your Shares' gate is the card's only one, and the card waits quietly behind it.
  await page.route("**/info", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/nostr+json",
      body: JSON.stringify({
        name: "Mock server",
        investing: false,
        self: SERVER,
      }),
    }),
  );
  await page.goto(projectPath(FOUNDER, "harbor"));
  // The plain build has no Money card at all: its page is ready once the project's own name is on it.
  if (process.env.E2E_POT_BUILD === "1")
    await expect(page.getByTestId("your-shares")).toBeVisible({
      timeout: 20_000,
    });
  else
    await expect(
      page.getByRole("heading", { name: "Harbor" }).first(),
    ).toBeVisible({
      timeout: 20_000,
    });
}

/** The Agent wallet card, once it is on the page. */
export async function card(page: Page): Promise<Locator> {
  const card = page.getByTestId("agent-wallet");
  await expect(card).toBeVisible({ timeout: 20_000 });
  return card;
}

/** The calls the wallet was asked to send, by name. */
export const sentNames = (world: World) => world.pq.names();

/** A recovery file the page handed over, read: its text. */
export async function savedFile(
  page: Page,
  press: () => Promise<void>,
): Promise<{ name: string; text: string }> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    press(),
  ]);
  const path = await download.path();
  const { readFile } = await import("node:fs/promises");
  return {
    name: download.suggestedFilename(),
    text: await readFile(path, "utf8"),
  };
}

/** Make the keys, save the recovery file, tick the box, and open the Create dialog. Returns the file. */
export async function readyToCreate(page: Page, card: Locator) {
  await card.getByTestId("agent-make-keys").click();
  await expect(card.getByTestId("agent-keys-made")).toBeVisible();
  const file = await savedFile(page, () =>
    card.getByTestId("agent-create-file-save").click(),
  );
  await card.getByTestId("agent-create-file-saved").check();
  return file;
}

/** The Create dialog's press. */
export async function pressCreate(page: Page, card: Locator): Promise<Locator> {
  await card.getByRole("button", { name: "Create the agent wallet" }).click();
  const dialog = page.getByTestId("agent-create-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("pot-dialog-confirm").click();
  return dialog;
}

/** Make the wallet from nothing; the dialog closes once it landed. Returns the file and the wallet's address. */
export async function createWallet(page: Page, world: World) {
  const c = await card(page);
  const file = await readyToCreate(page, c);
  const dialog = await pressCreate(page, c);
  await expect(dialog).toHaveCount(0, { timeout: 60_000 });
  await expect(c.getByTestId("agent-fund")).toBeVisible({ timeout: 30_000 });
  const account = [...world.pq.table.accounts.keys()][0] as string;
  return { file, account };
}

/** The founder's own seed for the wallet at `account`, as this browser keeps it (decrypted here, for the specs' scans only). */
export async function ownerSeedOf(
  page: Page,
  chainId: number,
  account: string,
): Promise<string> {
  const cipher = await page.evaluate(
    (name) => localStorage.getItem(name),
    `creaton.pq.owner.${chainId}.${account.toLowerCase()}`,
  );
  if (!cipher)
    throw new Error("this browser holds no owner key for that wallet");
  const conversation = getConversationKey(
    Uint8Array.from(Buffer.from(FOUNDER_KEY, "hex")),
    FOUNDER,
  );
  return decrypt(cipher, conversation);
}

/** Move `dollars` in from the allowance: type, press, confirm; returns when the dialog has closed. */
export async function moveIn(page: Page, card: Locator, dollars: string) {
  await card.getByTestId("agent-fund-amount").fill(dollars);
  await card.getByTestId("agent-fund-press").click();
  const dialog = page.getByTestId("agent-fund-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("pot-dialog-confirm").click();
  await expect(dialog).toHaveCount(0, { timeout: 60_000 });
  return dialog;
}

/** Fill the grant form, review it, sign it; returns when the dialog has closed. */
export async function giveGrant(
  page: Page,
  card: Locator,
  form: Parameters<typeof fillGrant>[1],
) {
  await fillGrant(card, form);
  await card.getByTestId("agent-grant-review").click();
  const dialog = page.getByTestId("agent-grant-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("pot-dialog-confirm").click();
  await expect(dialog).toHaveCount(0, { timeout: 60_000 });
  return dialog;
}

/** A fixed agent: its seed, and the line its program prints for the founder to paste. */
export function agentOf(n: number) {
  const seed = Uint8Array.from({ length: 32 }, (_, i) => (i * 3 + n) & 255);
  return { seed, line: formatAgentKey(publicKeyOf(seed)) };
}

/** Fill the grant form with plain dollars and a last day, and press Review. */
export async function fillGrant(
  card: Locator,
  form: {
    agentKey: string;
    recipients: string[];
    perPayment: string;
    total: string;
    endDay: string;
    name: string;
  },
) {
  const grant = card.getByTestId("agent-grant");
  await grant.getByTestId("agent-grant-key").fill(form.agentKey);
  await grant
    .getByTestId("agent-grant-recipients")
    .fill(form.recipients.join("\n"));
  await grant.getByTestId("agent-grant-perPayment").fill(form.perPayment);
  await grant.getByTestId("agent-grant-total").fill(form.total);
  await grant.getByTestId("agent-grant-endDay").fill(form.endDay);
  await grant.getByTestId("agent-grant-name").fill(form.name);
}

/** The last day of a grant that ends `days` days from the chain's time, as the form wants it. */
export function dayIn(world: World, days: number): string {
  return new Date((world.pq.now() + days * DAY) * 1000)
    .toISOString()
    .slice(0, 10);
}

export { expectAccessible };
