import type { AbiValue } from "@creaton/core/launchpad/evmAbi.ts";
import {
  chainKeyOf,
  projectIdOf,
} from "@creaton/core/launchpad/project-chain.ts";
import { SETTINGS_MOVED_WORDS } from "@creaton/core/pot/launch/launch-terms.ts";
import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { LAUNCHER_ABI } from "@creaton/core/pot/abis.generated.ts";
import { expect, type Page, test } from "@playwright/test";

import { expectAccessible } from "../helpers/a11y";
import {
  type FakePotChain,
  failReads,
  installFakePotChain,
  refuse,
} from "../helpers/fake-pot-chain";
import {
  coordOf,
  install,
  newest,
  now,
  projectPath,
  projectRecord,
  pubkeyOf,
  type Relay,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * A founder opens their project to backers from its page, with a browser wallet, against a stand-in for the pot's
 * network: the card, the dialog with the two numbers, one press that sends one launch call, and then the founder's own
 * record naming the new pot. An open is done once: a project the network says is open already, or one this browser
 * remembers opening, offers only Finish linking, and a tie that failed is pressed again until it lands, also after a
 * reload with another wallet account.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); anywhere else it skips.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const FOUNDER_KEY = "f1".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);
const SERVER = pubkeyOf("f2".repeat(32));
const COORD = coordOf(FOUNDER, "harbor");
const PROJECT_ID = projectIdOf(COORD);
/** The Launcher the pot build names (the example record's). */
const LAUNCHER = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const WALLET = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const KEY = chainKeyOf(WALLET, PROJECT_ID);
/** The key the same project has under another wallet account: an opening this page did not make. */
const OTHER_KEY = chainKeyOf(OTHER, PROJECT_ID);
const SHARE = 1_000_000_000_000_000_000n;
const HASH = `0x${"5e".repeat(32)}`;
const MOVED_HASH = `0x${"6f".repeat(32)}`;
const ZERO = `0x${"0".repeat(40)}`;
const address = (byte: string) => `0x${byte.repeat(20)}`;
const TREASURY_CODE = address("a1");
const VESTER_CODE = address("a2");
const PAUSE_CODE = address("a3");

/**
 * The parts a launched project has, as `projectByKey` answers them. A key the network does not know is refused with the
 * Launcher's own `UnknownProject` and its data, as the real Launcher refuses it; `empty` answers empty parts instead (a
 * node or Launcher that answers so is read as "not open" too).
 */
const parts = (launched: boolean, empty = false) =>
  launched
    ? [
        [
          WALLET,
          address("b1"),
          address("b2"),
          address("b3"),
          address("b4"),
          100n,
        ] as AbiValue,
      ]
    : empty
      ? [[ZERO, ZERO, ZERO, ZERO, ZERO, 0n] as AbiValue]
      : refuse("UnknownProject");

/**
 * The Launcher's answers: its settings (a 2% fee, a week as the time unit, a pause at a third parked), its ceilings, and
 * which keys are launched. A launch that lands makes its key launched; a launch is refused as the Launcher refuses it:
 * `ProjectExists` for a key that is launched, `SettingsMoved` for a fingerprint that is not the settings' now.
 */
async function launcherChain(
  page: Page,
  { account = WALLET, launched = [] as string[], emptyUnknown = false } = {},
) {
  const keys = new Set(launched);
  const chain = await installFakePotChain(page, {
    wallet: { account, connected: true },
    prefer: [{ address: LAUNCHER, abi: LAUNCHER_ABI }],
    answers: {
      settingsHash: [HASH],
      platform: [address("d0"), address("d1"), 200n, 604_800n, 50_000_000n],
      MAX_RATE_PPM: [2_000n],
      MAX_TEAM_POOL: [100_000_000n * SHARE],
      AGENT_SHARE_DIV: [10_000n],
      treasuryImpl: [TREASURY_CODE],
      vesterImpl: [VESTER_CODE],
      holderPauseImpl: [PAUSE_CODE],
      MIN_JOIN: [1_000_000n],
      CHECK_IN_MULT: [4n],
      WIND_MULT: [12n],
      CLIFF_MULT: [4n],
      VEST_MULT: [52n],
      LINE_DIVISOR: [3n],
      projectByKey: (args) =>
        parts(keys.has(String(args[0]).toLowerCase()), emptyUnknown),
    },
  });
  chain.refuseSend = (tx) => {
    const call = decodeCall(LAUNCHER_ABI, tx.data);
    if (call?.name !== "launch") return null;
    if (keys.has(chainKeyOf(tx.from, String(call.args[0]))))
      return "ProjectExists";
    const now = chain.answers.settingsHash;
    return Array.isArray(now) && now[0] !== call.args[4]
      ? "SettingsMoved"
      : null;
  };
  chain.onSend = (tx) => {
    const call = decodeCall(LAUNCHER_ABI, tx.data);
    if (call?.name === "launch")
      keys.add(chainKeyOf(tx.from, String(call.args[0])));
  };
  return { chain, keys };
}

/** The founder's project with no money yet, on a server that signs its own records; the founder is signed in. */
async function openProject(page: Page, relay: Relay = createMockRelay()) {
  relay.seed(
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { phase: "building" },
    }),
  );
  await install(page, relay, FOUNDER_KEY);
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
  const card = page.getByTestId("open-to-backers");
  await expect(card).toBeVisible({ timeout: 20_000 });
  return { relay, card };
}

const launches = (chain: FakePotChain) =>
  chain.sent.filter(
    (tx) => decodeCall(LAUNCHER_ABI, tx.data)?.name === "launch",
  );

/** The chain key the founder's newest record names, or null. */
const linkOf = (relay: Relay) =>
  newest(relay, 37001, FOUNDER)?.tags.find(
    (tag) => tag[0] === "chain-key",
  )?.[1] ?? null;

test.describe("opening a project to backers from its page", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.setTimeout(90_000);

  test("by keyboard alone: one launch call with the dialog's numbers and the fingerprint it read, then the page names the pot, and a later save keeps it", async ({
    page,
  }) => {
    const { chain } = await launcherChain(page);
    const { relay, card } = await openProject(page);
    await expect(card.getByRole("heading", { level: 2 })).toHaveText(
      "Open Harbor to backers",
    );
    await expect(card.getByTestId("open-play-money")).toHaveText(
      "This is a test network. The dollars are play money, not real money.",
    );
    const start = card.getByRole("button", { name: "Open to backers" });
    await start.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("open-dialog");
    const rate = dialog.getByLabel("Daily allowance, percent a day");
    const pool = dialog.getByLabel("Team pool, Team Shares");
    await expect(rate).toHaveValue("0.10");
    await expect(pool).toHaveValue("10,000,000");
    await expect(dialog.getByTestId("open-rate-backers")).toContainText(
      "at most 0.10% of the project's money a day",
    );
    await expect(dialog.getByTestId("open-pool-backers")).toContainText(
      "10,000,000 Team Shares are set aside",
    );
    await expect(dialog.getByTestId("open-limits")).toContainText(
      "Creaton takes 2% of the money people put in",
    );
    await expect(dialog.getByTestId("open-pause")).toContainText(
      "when a third of Shares are parked",
    );
    await expect(dialog.getByTestId("open-after")).toContainText(
      "the Shares' name (Harbor) or their ticker (HARBOR)",
    );
    await expect(dialog.getByTestId("open-runner")).toContainText(
      "0x7099…79c8",
    );
    // The fingerprint is technical: it is there, folded away.
    const fingerprint = dialog.getByTestId("open-fingerprint");
    await expect(fingerprint).toContainText(HASH);
    await expect(fingerprint.getByText(HASH, { exact: false })).toBeHidden();
    await expectAccessible(page, "Open to backers dialog");

    // Escape closes it and gives focus back; Space opens it again.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(start).toBeFocused();
    await page.keyboard.press("Space");
    await expect(rate).toHaveValue("0.10");
    // A number over the ceiling is refused in words and turns the press off.
    await rate.focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("0.25");
    await expect(dialog.getByTestId("open-rate-problem")).toHaveText(
      "The most it can be is 0.20% a day.",
    );
    const confirm = dialog.getByTestId("pot-dialog-confirm");
    await expect(confirm).toBeDisabled();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("0.2");
    await page.keyboard.press("Tab");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("5,000,000");
    await expect(dialog.getByTestId("open-terms")).toHaveText(
      "Harbor will be put on the network with a daily allowance of 0.20% of the project's money and a Team pool of 5,000,000 Team Shares. Its Shares will be named Harbor (HARBOR). You sign once.",
    );
    expect(chain.sent).toEqual([]);
    for (let i = 0; i < 12; i += 1) {
      if (await confirm.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(confirm).toHaveText("Open Harbor to backers");
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");

    await expect.poll(() => linkOf(relay), { timeout: 20_000 }).toBe(KEY);
    expect(launches(chain)).toHaveLength(1);
    const [tx] = chain.sent;
    expect(tx.from).toBe(WALLET);
    expect(tx.to).toBe(LAUNCHER);
    expect(tx.chainId).toBe("0x7a69");
    const call = decodeCall(LAUNCHER_ABI, tx.data);
    expect(call?.args).toEqual([
      PROJECT_ID,
      "Harbor",
      "HARBOR",
      [2_000n, 5_000_000n * SHARE],
      HASH,
    ]);
    // The card gives way to the project's Money card, and focus goes to its heading.
    await expect(card).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByTestId("project-pot")).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Money" }),
    ).toBeFocused();
    // Nothing is remembered once the record names the pot.
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((k) =>
          k.startsWith("creaton.pot.open"),
        ),
      ),
    ).toEqual([]);

    // A later save from web (the founder says the project is live) keeps the pot.
    await page.getByTestId("go-live-button").click();
    await expect
      .poll(() => newest(relay, 37001, FOUNDER)?.body.phase, {
        timeout: 20_000,
      })
      .toBe("live");
    expect(linkOf(relay)).toBe(KEY);
  });

  test("Creaton's settings moved while deciding: nothing is sent and the new settings are shown; a double press sends once", async ({
    page,
  }) => {
    // This Launcher answers an unknown key with empty parts instead of refusing it: read as "not open" all the same.
    const { chain } = await launcherChain(page, { emptyUnknown: true });
    const { relay, card } = await openProject(page);
    await card.getByRole("button", { name: "Open to backers" }).click();
    const dialog = page.getByTestId("open-dialog");
    await expect(dialog.getByTestId("open-fingerprint")).toContainText(HASH);
    chain.answers.settingsHash = [MOVED_HASH];
    const confirm = dialog.getByTestId("pot-dialog-confirm");
    await confirm.click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      SETTINGS_MOVED_WORDS,
    );
    await expect(dialog.getByTestId("open-fingerprint")).toContainText(
      MOVED_HASH,
    );
    expect(chain.sent).toEqual([]);

    // Pressed twice while the first press runs: the wallet is asked once.
    chain.neverLands = true;
    await confirm.dblclick();
    await expect(confirm).toHaveText("Waiting for your wallet…");
    await confirm.click({ force: true });
    await expect.poll(() => chain.sent.length).toBe(1);
    expect(decodeCall(LAUNCHER_ABI, chain.sent[0].data)?.args[4]).toBe(
      MOVED_HASH,
    );
    chain.landWaiting();
    await expect.poll(() => linkOf(relay), { timeout: 30_000 }).toBe(KEY);
    expect(launches(chain)).toHaveLength(1);
  });

  test("already open from this account: only the tie is offered, never a second launch", async ({
    page,
  }) => {
    const { chain } = await launcherChain(page, { launched: [KEY] });
    const { relay, card } = await openProject(page);
    await expect(card.getByTestId("open-unlinked")).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      card.getByRole("button", { name: "Open to backers" }),
    ).toHaveCount(0);
    await expectAccessible(page, "Open to backers, finish linking");
    await card.getByRole("button", { name: "Finish linking" }).click();
    await expect.poll(() => linkOf(relay), { timeout: 20_000 }).toBe(KEY);
    expect(chain.sent).toEqual([]);
  });

  test("opened in the moment before the press: nothing is sent and Finish linking is said", async ({
    page,
  }) => {
    const { chain, keys } = await launcherChain(page);
    const { relay, card } = await openProject(page);
    const start = card.getByRole("button", { name: "Open to backers" });
    await start.click();
    const dialog = page.getByTestId("open-dialog");
    const confirm = dialog.getByTestId("pot-dialog-confirm");
    await expect(confirm).toBeEnabled();
    // Another tab of the founder's opened it meanwhile.
    keys.add(KEY);
    await confirm.click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      "This project is open on the network already, so nothing was sent.",
    );
    await expect(dialog.getByTestId("open-dialog-already")).toBeVisible();
    await expect(confirm).toBeDisabled();
    expect(chain.sent).toEqual([]);
    await page.keyboard.press("Escape");
    const finish = card.getByRole("button", { name: "Finish linking" });
    await expect(finish).toBeFocused();
    expect(linkOf(relay)).toBeNull();
  });

  test("refused on the network because it is open already: said, and only Finish linking is offered", async ({
    page,
  }) => {
    const { chain, keys } = await launcherChain(page);
    const { card } = await openProject(page);
    await card.getByRole("button", { name: "Open to backers" }).click();
    const dialog = page.getByTestId("open-dialog");
    await expect(dialog.getByTestId("pot-dialog-confirm")).toBeEnabled();
    // Another tab's launch lands between the check right before the press and the press itself: the check still reads
    // "not open", and the Launcher refuses the launch as one that exists.
    chain.answers.projectByKey = () => parts(chain.sent.length > 0);
    keys.add(KEY);
    await dialog.getByTestId("pot-dialog-confirm").click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      "This project is already on the network from this account. Nothing was created.",
    );
    await expect(dialog.getByTestId("open-dialog-already")).toBeVisible();
    await expect(dialog.getByTestId("pot-dialog-confirm")).toBeDisabled();
    expect(launches(chain)).toHaveLength(1);
    await dialog.getByTestId("pot-dialog-close").click();
    await expect(
      card.getByRole("button", { name: "Finish linking" }),
    ).toBeFocused();
  });

  test("a tie that fails is said, pressed again until it lands, and survives a reload with another wallet account", async ({
    page,
  }) => {
    let refusing = true;
    const relay = createMockRelay({
      refuse: (event) =>
        refusing && event.kind === 37001 ? "error: try again later" : null,
    });
    const { chain } = await launcherChain(page);
    const { card } = await openProject(page, relay);
    await card.getByRole("button", { name: "Open to backers" }).click();
    await page.getByTestId("pot-dialog-confirm").click();
    await expect(card.getByTestId("open-problem")).toHaveText(
      "Your project is on the network, but its page could not be tied to it. Press Finish linking to try again.",
      { timeout: 20_000 },
    );
    const finish = card.getByRole("button", { name: "Finish linking" });
    await expect(finish).toBeVisible();
    await expect(
      card.getByRole("button", { name: "Open to backers" }),
    ).toHaveCount(0);
    expect(linkOf(relay)).toBeNull();

    // The wallet now shows another account, which never opened it: the page still only finishes the first.
    await chain.setAccount(OTHER);
    await page.reload();
    await expect(finish).toBeVisible({ timeout: 20_000 });
    await expect(
      card.getByRole("button", { name: "Open to backers" }),
    ).toHaveCount(0);
    await expect(card.getByTestId("open-problem")).toHaveCount(0);

    // Still refused: said again, and the same press stays.
    await finish.click();
    await expect(card.getByTestId("open-problem")).toBeVisible({
      timeout: 20_000,
    });
    refusing = false;
    await finish.click();
    await expect.poll(() => linkOf(relay), { timeout: 20_000 }).toBe(KEY);
    expect(launches(chain)).toHaveLength(1);
  });

  test("a failed read of whether it is open offers neither step, and Try again asks once more", async ({
    page,
  }) => {
    const { chain } = await launcherChain(page);
    const trouble = await failReads(page, (name) => name === "projectByKey");
    const { card } = await openProject(page);
    await expect(card.getByTestId("open-check-failed")).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      card.getByRole("button", { name: "Open to backers" }),
    ).toHaveCount(0);
    await expect(
      card.getByRole("button", { name: "Finish linking" }),
    ).toHaveCount(0);
    trouble.down = false;
    const again = card.getByRole("button", { name: "Try again" });
    await again.focus();
    await page.keyboard.press("Enter");
    const start = card.getByRole("button", { name: "Open to backers" });
    await expect(start).toBeVisible();
    await expect(start).toBeFocused();
    expect(chain.sent).toEqual([]);
  });

  test("a remembered open the network no longer has (it was reset): nothing is tied, and opening is offered again", async ({
    page,
  }) => {
    const relay = createMockRelay({
      refuse: (event) =>
        event.kind === 37001 ? "error: try again later" : null,
    });
    const { chain, keys } = await launcherChain(page);
    const { card } = await openProject(page, relay);
    await card.getByRole("button", { name: "Open to backers" }).click();
    await page.getByTestId("pot-dialog-confirm").click();
    await expect(card.getByTestId("open-problem")).toBeVisible({
      timeout: 20_000,
    });
    // The test network starts again from nothing: the open this browser remembers is gone from it.
    keys.clear();
    await page.reload();
    const finish = card.getByRole("button", { name: "Finish linking" });
    await finish.focus();
    await page.keyboard.press("Enter");
    await expect(card.getByTestId("open-problem")).toHaveText(
      "The network no longer has the open this browser remembered, so there was nothing to tie. Nothing changed. You can open the project to backers again.",
      { timeout: 20_000 },
    );
    // Focus stays in the card, on the sentence that says why the press went away.
    await expect(card.getByTestId("open-problem")).toBeFocused();
    await expect(
      card.getByRole("button", { name: "Open to backers" }),
    ).toBeVisible();
    await expect(finish).toHaveCount(0);
    expect(linkOf(relay)).toBeNull();
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((k) =>
          k.startsWith("creaton.pot.open"),
        ),
      ),
    ).toEqual([]);
    expect(launches(chain)).toHaveLength(1);
  });

  test("a page tied elsewhere meanwhile: Finish linking ties nothing and says so, never 'open to backers'", async ({
    page,
  }) => {
    let refusing = true;
    const relay = createMockRelay({
      refuse: (event) =>
        refusing && event.kind === 37001 ? "error: try again later" : null,
    });
    await launcherChain(page);
    const { card } = await openProject(page, relay);
    await card.getByRole("button", { name: "Open to backers" }).click();
    await page.getByTestId("pot-dialog-confirm").click();
    await expect(card.getByTestId("open-problem")).toBeVisible({
      timeout: 20_000,
    });
    // From another device, under another wallet account, the page was tied to that account's opening.
    relay.seed(
      projectRecord(FOUNDER, "harbor", "Harbor", now() - 100, {
        content: { phase: "building" },
        tags: [["chain-key", OTHER_KEY]],
      }),
    );
    refusing = false;
    await card.getByRole("button", { name: "Finish linking" }).click();
    await expect(
      page
        .getByText(
          "This project's page is already tied to an earlier opening, so the one you just made was not tied to it. Nothing on the page changed.",
        )
        .first(),
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      page.getByText("Your project is open to backers."),
    ).toHaveCount(0);
    expect(linkOf(relay)).toBe(OTHER_KEY);

    // The card gives way to the Money card, which tells the founder of the opening this browser still remembers, and
    // what to do: nothing is needed, and it can be forgotten.
    const money = page.getByTestId("project-pot");
    const other = money.getByTestId("project-pot-other-opening");
    await expect(other).toHaveText(
      /^This browser remembers another opening of this project, from wallet account 0x7099…79c8\. This page is tied to the one shown here, so backers cannot find the other one, and it cannot be tied here instead\. Nothing more is needed: you can forget it\./,
      { timeout: 20_000 },
    );
    await expect(card).toHaveCount(0);
    // Still said after a reload: the note is kept until the founder forgets it.
    await page.reload();
    await expect(other).toBeVisible({ timeout: 20_000 });
    const forget = other.getByRole("button", {
      name: "Forget the other opening",
    });
    await forget.focus();
    await page.keyboard.press("Enter");
    await expect(other).toHaveCount(0);
    await expect(money.getByRole("heading", { name: "Money" })).toBeFocused();
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((k) =>
          k.startsWith("creaton.pot.open"),
        ),
      ),
    ).toEqual([]);
    await page.reload();
    await expect(money).toBeVisible({ timeout: 20_000 });
    await expect(other).toHaveCount(0);
    expect(linkOf(relay)).toBe(OTHER_KEY);
  });

  test("the record was tied to an opening from elsewhere while deciding: the press sends nothing", async ({
    page,
  }) => {
    const { chain } = await launcherChain(page);
    const { relay, card } = await openProject(page);
    await card.getByRole("button", { name: "Open to backers" }).click();
    const dialog = page.getByTestId("open-dialog");
    const confirm = dialog.getByTestId("pot-dialog-confirm");
    await expect(confirm).toBeEnabled();
    relay.seed(
      projectRecord(FOUNDER, "harbor", "Harbor", now() - 100, {
        content: { phase: "building" },
        tags: [["chain-key", OTHER_KEY]],
      }),
    );
    await confirm.click();
    await expect(dialog.getByTestId("pot-dialog-problem")).toHaveText(
      "This project's page is already tied to an opening, so nothing was sent.",
    );
    expect(chain.sent).toEqual([]);
    expect(linkOf(relay)).toBe(OTHER_KEY);
  });

  test("Let people back this waits for a card whose code is slow to load, then takes the keyboard to it", async ({
    page,
  }) => {
    await launcherChain(page);
    const relay = createMockRelay();
    relay.seed(
      projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
        content: { phase: "building" },
      }),
    );
    await install(page, relay, FOUNDER_KEY);
    // The card's own code arrives three seconds late, as on a slow connection.
    let held = 0;
    await page.route("**/assets/OpenToBackersCard-*.js", async (route) => {
      held += 1;
      await new Promise((r) => setTimeout(r, 3_000));
      await route.continue();
    });
    await page.goto(`${projectPath(FOUNDER, "harbor")}&started=1`);
    const step = page.getByRole("button", { name: "Let people back this" });
    await expect(step).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("open-to-backers")).toHaveCount(0);
    await step.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Open Harbor to backers" }),
    ).toBeFocused({ timeout: 20_000 });
    expect(held).toBeGreaterThan(0);
  });

  test("Let people back this leaves the keyboard where the person moved it while the card's code was loading", async ({
    page,
  }) => {
    await launcherChain(page);
    const relay = createMockRelay();
    relay.seed(
      projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
        content: { phase: "building" },
      }),
    );
    await install(page, relay, FOUNDER_KEY);
    let release: () => void = () => undefined;
    const arrived = new Promise<void>((r) => {
      release = r;
    });
    await page.route("**/assets/OpenToBackersCard-*.js", async (route) => {
      await arrived;
      await route.continue();
    });
    await page.goto(`${projectPath(FOUNDER, "harbor")}&started=1`);
    const step = page.getByRole("button", { name: "Let people back this" });
    await expect(step).toBeVisible({ timeout: 20_000 });
    await step.focus();
    await page.keyboard.press("Enter");
    // The person goes on to the line's next control before the card arrives.
    await page.keyboard.press("Tab");
    const close = page.getByRole("button", { name: "Close this line" });
    await expect(close).toBeFocused();
    release();
    const heading = page.getByRole("heading", {
      name: "Open Harbor to backers",
    });
    await expect(heading).toBeVisible({ timeout: 20_000 });
    // A few frames for the wait to look again now that the card is drawn.
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        ),
    );
    await expect(close).toBeFocused();
    await expect(heading).not.toBeFocused();
  });
});
