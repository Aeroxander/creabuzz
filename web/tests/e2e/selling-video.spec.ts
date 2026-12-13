import { decodeCall, encodeCall } from "@creaton/core/pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import { ACCESS_SALES_ABI } from "@creaton/core/storage/access-sales-abi.generated.ts";
import { expect, type Page, test } from "@playwright/test";

import { numbersV2Content } from "../../../app/tests/helpers/numbers-v2-fixture";
import {
  BUYER,
  D,
  installBuyChain,
  installKeyServers,
  newBuyModel,
} from "../helpers/fake-buy-chain";
import { SALES } from "../helpers/fake-sales-chain";
import { createMediaStore } from "../helpers/media-store";
import {
  coordOf,
  event,
  now,
  projectRecord,
  pubkeyOf,
} from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";
import {
  CLIP,
  expectFramesAdvancing,
  makePrivate,
  open,
  ORIGIN,
  OTHER_NSEC,
  pickVideo,
} from "./video-page";

/**
 * A creator sells a private video from the composer, end to end on the stand-ins (the node and the wallet in the page, the
 * three key servers, the community's file store and server): the price and where the money goes are shown before a file is
 * picked, one confirm in the wallet puts the video up for sale, the post goes out only after the network shows the sale, and a
 * second browser with an empty library buys it and watches it. A sale whose post did not go out is offered again after a
 * reload ("Finish posting"), without asking the wallet a second time.
 *
 * It needs the sales build of `scripts/web-pot-mock-e2e.sh` (`ONLY=sell`, `E2E_SELL_BUILD=1`); anywhere else it skips. The
 * video is really made in the browser (a few seconds of a test clip); the wallet, the servers and the network are stand-ins.
 */
const SELL_BUILD = process.env.E2E_SELL_BUILD === "1";

const FOUNDER_KEY = "e7".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);
const SERVER = pubkeyOf("e8".repeat(32));
const ALICE = "b".repeat(64);
const COORD = coordOf(FOUNDER, "harbor");
/** The wallet of the second person (anvil's fourth account) and the key that signs for it. */
const SECOND = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const SECOND_KEY =
  "5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const PENDING = `creaton.sales.pending.${FOUNDER}`;
const ITEM = 0;

const calls = (chain: { sent: { to: string; data: string }[] }) =>
  chain.sent.map((tx) =>
    decodeCall(
      tx.to.toLowerCase() === SALES ? ACCESS_SALES_ABI : PLAY_DOLLAR_ABI,
      tx.data,
    ),
  );

/** The community: a project the founder runs alone (the example record), its server and its file store. */
function world(
  options: {
    refusePost?: () => boolean;
    /** Changes the project's record (who runs it). */
    patch?: (content: Record<string, unknown>) => void;
    /** The founder follows a person named Alice, so "@Alic" offers her in the post box. */
    follows?: boolean;
  } = {},
) {
  const refusePost = options.refusePost;
  const relay = createMockRelay({
    refuse: (e) =>
      e.kind === 1 && refusePost?.()
        ? "blocked: the server is busy, try again"
        : null,
  });
  const store = createMediaStore(ORIGIN);
  const numbers = numbersV2Content({
    coordinate: COORD,
    now: now(),
    patch: options.patch,
  }) as Record<string, unknown> & { key: string };
  const extra = [
    projectRecord(FOUNDER, "harbor", "Harbor", now() - 3_000, {
      content: { phase: "building" },
      tags: [["chain-key", numbers.key]],
    }),
    event(39009, SERVER, numbers, [["d", numbers.key]], now() - 60),
  ];
  if (options.follows)
    extra.push(
      event(3, FOUNDER, "", [["p", ALICE]], now() - 200),
      event(
        0,
        ALICE,
        { name: "alice", display_name: "Alice Archer" },
        [],
        now() - 200,
      ),
    );
  // The network starts with nothing for sale; the second person has dollars.
  const model = newBuyModel((state) => {
    state.items = [];
    state.balances.set(SECOND, 100n * D);
  });
  return { relay, store, extra, model };
}
type World = ReturnType<typeof world>;

/** The creator's page: the founder signed in, their wallet connected, the key servers answering who they are. */
async function creatorPage(
  page: Page,
  w: World,
  wallet: { account?: string; privateKey?: string } = {},
) {
  const chain = await installBuyChain(page, w.model, wallet);
  const { composer } = await open(page, {
    ownNode: true,
    nsec: FOUNDER_KEY,
    extra: w.extra,
    serverSelf: SERVER,
    share: { relay: w.relay, store: w.store },
  });
  const servers = await installKeyServers(page, w.model, ITEM);
  return { chain, composer, servers };
}

/** Types the words, makes the video private, prices it, and waits until the sale is set up and the video is ready. */
async function priceAndPick(
  page: Page,
  composer: ReturnType<Page["getByTestId"]>,
) {
  await composer.getByTestId("social-composer-input").fill("A video for sale");
  await makePrivate(composer, 4);
  await composer.getByTestId("social-composer-sale-price").fill("4");
  // Where the money goes is shown before anything is paid for and before a file is chosen.
  const split = composer.getByTestId("social-composer-sale-split");
  await expect(split).toBeVisible({ timeout: 30_000 });
  await expect(split).toContainText("4.00");
  await expect(split).toContainText("3.80");
  await expect(split).toContainText("0.20");
  await pickVideo(page, CLIP);
  await expect(
    composer.getByTestId("social-composer-video-status"),
  ).toContainText("goes up for sale when you press Post", { timeout: 150_000 });
}

const founderPosts = (w: World) =>
  w.relay.events.filter((e) => e.kind === 1 && e.pubkey === FOUNDER);

const noteOf = (page: Page) =>
  page.evaluate((name) => window.localStorage.getItem(name), PENDING);

/**
 * An older private video: made from the composer the way every private video was before selling (no price), posted for backers
 * only. The page is then opened again, so it is an older post the person finds in their posts.
 */
async function postOlderPrivate(
  page: Page,
  w: World,
  composer: ReturnType<Page["getByTestId"]>,
) {
  await composer
    .getByTestId("social-composer-input")
    .fill("An older private video");
  await makePrivate(composer, 4);
  await pickVideo(page, CLIP);
  await expect(
    composer.getByTestId("social-composer-video-status"),
  ).toContainText("Your private video is ready.", { timeout: 150_000 });
  await composer.getByTestId("social-composer-submit").click();
  await expect.poll(() => founderPosts(w).length, { timeout: 60_000 }).toBe(1);
  const old = founderPosts(w)[0];
  expect(w.model.state.items, "an older post is not for sale").toHaveLength(0);
  await page.reload();
  return old;
}

/** The hash of the list a video post names (its `imeta` `x`). */
const listHashOf = (post: { tags: string[][] }) =>
  post.tags
    .find((tag) => tag[0] === "imeta")
    ?.find((value) => value.startsWith("x "))
    ?.slice(2);

test.describe("selling a private video from the composer", () => {
  test.skip(
    !SELL_BUILD,
    "needs the sales build of scripts/web-pot-mock-e2e.sh",
  );
  test.setTimeout(300_000);

  test("price a private video, confirm once, see it for sale; a second browser with an empty library buys it and watches it", async ({
    page,
    browser,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    await priceAndPick(page, composer);
    // Nothing was asked of the wallet while the video was made.
    expect(chain.sent).toEqual([]);

    await composer.getByTestId("social-composer-submit").click();
    await expect
      .poll(() => founderPosts(w).length, { timeout: 60_000 })
      .toBe(1);

    // One confirm, and it was the sale: no approval, no signature, nothing else.
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    expect(chain.asked.filter((m) => m === "eth_sendTransaction")).toHaveLength(
      1,
    );
    expect(chain.asked).not.toContain("personal_sign");
    const sale = calls(chain)[0]?.args as unknown[];
    expect(sale[1]).toBe(BigInt(ITEM));
    expect(sale[2]).toBe(4n * D);
    // The network shows the item, with the lock and the list the post names.
    expect(w.model.state.items).toHaveLength(1);
    const post = founderPosts(w)[0];
    const listHash = post.tags
      .find((tag) => tag[0] === "imeta")
      ?.find((value) => value.startsWith("x "))
      ?.slice(2);
    expect(listHash).toMatch(/^[0-9a-f]{64}$/);
    expect(w.model.state.locks.get(ITEM)?.listHash).toBe(`0x${listHash}`);
    const lockHash = w.model.state.locks.get(ITEM)?.lockHash.slice(2) ?? "";
    expect(
      w.store.files.has(lockHash),
      "the lock file is on the server the buyer asks",
    ).toBe(true);
    // The post is out, so the note that would offer to finish it is gone, and so is the box.
    await expect(composer.getByTestId("social-composer-input")).toHaveValue("");
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toEqual([]);
    await expect(composer.getByTestId("social-composer-finish")).toHaveCount(0);

    // A second browser: another person, an empty library, a wallet with dollars.
    const context = await browser.newContext({
      baseURL: ORIGIN,
      serviceWorkers: "block",
    });
    try {
      const other = await context.newPage();
      const buyerChain = await installBuyChain(other, w.model, {
        account: SECOND,
        privateKey: SECOND_KEY,
      });
      await open(other, {
        ownNode: true,
        nsec: OTHER_NSEC,
        share: { relay: w.relay, store: w.store },
      });
      const servers = await installKeyServers(other, w.model, ITEM);
      expect(
        await other.evaluate(() =>
          Object.keys(window.localStorage).filter((k) =>
            k.startsWith("creaton.access.headers."),
          ),
        ),
        "the second browser holds no lock",
      ).toEqual([]);
      const shown = other.getByTestId("post-video");
      await shown.scrollIntoViewIfNeeded();
      const buy = shown.getByTestId("post-video-buy");
      await expect(buy).toHaveText("Watch for 4.00 dollars", {
        timeout: 60_000,
      });
      expect(servers.log, "no key server is asked before the purchase").toEqual(
        [],
      );
      await buy.click();
      const sheet = other.getByTestId("buy-sheet");
      await sheet.getByTestId("pot-dialog-confirm").click();
      await expect(sheet).toHaveCount(0, { timeout: 30_000 });
      expect(calls(buyerChain).map((c) => c?.name)).toEqual([
        "approve",
        "buyItem",
      ]);
      // The video the creator made opens for the buyer: the key came from the servers, and the picture moves past the opening.
      const player = shown.getByTestId("post-video-player");
      await expectFramesAdvancing(other, player);
      await expect
        .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), {
          timeout: 30_000,
        })
        .toBeGreaterThan(4.5);
      await expect(other.getByTestId("post-video-private")).toHaveCount(0);
      expect(w.store.failures).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("the creator who sold a video watches their own post after a reload: no purchase, no wallet, no key server; on a new device they are told where the key is, and the wallet that runs the project opens it with no purchase", async ({
    page,
    browser,
  }) => {
    const w = world();
    const { chain, composer, servers } = await creatorPage(page, w);
    await priceAndPick(page, composer);
    await composer.getByTestId("social-composer-submit").click();
    await expect
      .poll(() => founderPosts(w).length, { timeout: 60_000 })
      .toBe(1);
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);

    // Closed and opened again: the page holds nothing but what this browser kept on disk.
    await page.reload();
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    const player = shown.getByTestId("post-video-player");
    await expectFramesAdvancing(page, player);
    // Past the free opening (there is none: the whole video is for sale), the picture moves.
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), {
        timeout: 30_000,
      })
      .toBeGreaterThan(4.5);
    // Nothing is offered to buy and no private-video note is shown over it.
    await expect(shown.getByTestId("post-video-buy")).toHaveCount(0);
    await expect(page.getByTestId("post-video-private")).toHaveCount(0);
    // It opened from the key kept on this device: no purchase, no second wallet press, no key server asked for a share.
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    expect(chain.asked.filter((m) => m === "eth_sendTransaction")).toHaveLength(
      1,
    );
    expect(chain.asked).not.toContain("personal_sign");
    expect(servers.log).toEqual([]);

    // The same person on a new device (a browser that holds none of the keys): the video is not opened, they are told in plain
    // words where the key is and that the wallet that runs the project opens it, and they are never offered their own video to buy.
    const context = await browser.newContext({
      baseURL: ORIGIN,
      serviceWorkers: "block",
    });
    try {
      const fresh = await context.newPage();
      // The wallet that runs the project is on this device but not yet shared with the page.
      const freshChain = await installBuyChain(fresh, w.model, {
        connected: false,
      });
      await open(fresh, {
        ownNode: true,
        nsec: FOUNDER_KEY,
        serverSelf: SERVER,
        share: { relay: w.relay, store: w.store },
      });
      const freshServers = await installKeyServers(fresh, w.model, ITEM);
      const away = fresh.getByTestId("post-video");
      await away.scrollIntoViewIfNeeded();
      await expect(away.getByTestId("post-video-private-words")).toHaveText(
        "This is your video for sale, but its key isn't in this browser. Open it in the browser you posted it from, or connect the wallet that runs this project. People who bought it can still watch it.",
        { timeout: 60_000 },
      );
      await expect(away.getByTestId("post-video-buy")).toHaveCount(0);
      // The way in that is not another browser: the wallet step, then one press, never a purchase.
      const openOwn = away.getByTestId("post-video-own-open");
      await expect(openOwn).toHaveCount(0);
      expect(freshChain.sent).toEqual([]);
      expect(freshChain.asked).not.toContain("eth_sendTransaction");
      // The wallet that runs the project (the sales contract names it as the seller: here the model says it holds the right).
      w.model.state.owned.set(BUYER, new Set([ITEM]));
      await expect(away.getByTestId("pot-gate")).toContainText(
        "Connect your wallet to open your video.",
      );
      await away.getByTestId("pot-gate-button").click();
      await expect(openOwn).toHaveText("Open with my wallet");
      await openOwn.click();
      const opened = away.getByTestId("post-video-player");
      await expectFramesAdvancing(fresh, opened);
      await expect(away.getByTestId("post-video-private")).toHaveCount(0);
      expect(freshChain.sent, "opened with no purchase").toEqual([]);
      expect(freshChain.asked).not.toContain("eth_sendTransaction");
      expect(freshServers.log.length).toBeGreaterThan(0);
    } finally {
      await context.close();
    }
    expect(w.store.failures).toEqual([]);
  });

  test("one of the two people who run a project together is told in plain words that a video cannot be put up for sale from here, and no wallet is asked", async ({
    page,
  }) => {
    const PAIR = `0x${"9a".repeat(20)}`;
    const w = world({
      patch: (c) => {
        c.runner = {
          address: PAIR,
          isPair: true,
          // The wallet of the first person (the example's runner) and another.
          signers: ["0x70997970c51812dc3a010c7d01b50e0d17dc79c8", SECOND],
        };
        (c.contracts as Record<string, unknown>).pair = PAIR;
      },
    });
    const { chain, composer } = await creatorPage(page, w);
    await makePrivate(composer, 4);
    await composer.getByTestId("social-composer-sale-price").fill("4");
    const role = composer.getByTestId("social-composer-sale-role");
    await expect(role).toBeVisible({ timeout: 30_000 });
    await expect(role).toHaveText(
      "Two people run this project, so a video can't be put up for sale from here. Clear the price to share it with the people who back you instead.",
    );
    // No sale is set up, so a video cannot be picked with this price, and nothing was asked of the wallet.
    await expect(
      composer.getByRole("button", { name: "Add a video" }),
    ).toBeDisabled();
    expect(chain.sent).toEqual([]);
    // Clearing the price brings back today's way: the video can be picked again.
    await composer.getByTestId("social-composer-sale-price").fill("");
    await expect(
      composer.getByRole("button", { name: "Add a video" }),
    ).toBeEnabled();
  });

  test("the runner with another wallet connected is told which wallet is connected and to connect the one that runs the project", async ({
    page,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w, {
      account: SECOND,
      privateKey: SECOND_KEY,
    });
    await makePrivate(composer, 4);
    await composer.getByTestId("social-composer-sale-price").fill("4");
    const role = composer.getByTestId("social-composer-sale-role");
    await expect(role).toBeVisible({ timeout: 30_000 });
    // The way back is said (connect the right wallet), with the wallet that is connected named: not only "ask them".
    await expect(role).toContainText(/0x3c44…93bc/i);
    await expect(role).toContainText("Connect the wallet that runs it");
    await expect(role).toContainText("ask the person who does");
    await expect(role).not.toContainText("Only the person who runs");
    const add = composer.getByRole("button", { name: "Add a video" });
    await expect(add).toBeDisabled();
    // The disabled button is explained to anyone who reads it: it points at the sentence.
    await expect(add).toHaveAttribute(
      "aria-describedby",
      /social-composer-sale-reason/,
    );
    await expect(
      composer.locator("#social-composer-sale-reason"),
    ).toContainText("Connect the wallet that runs it");
    expect(chain.sent).toEqual([]);
    // Connecting the wallet that runs the project is the way back: the sale is set up.
    await chain.setAccount("0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
    await expect(role).toHaveCount(0, { timeout: 30_000 });
    await expect(
      composer.getByTestId("social-composer-sale-split"),
    ).toBeVisible({ timeout: 30_000 });
    await expect(add).toBeEnabled();
  });

  test("a sale whose post did not go out is offered after a reload: Finish posting posts it, and the wallet is not asked again", async ({
    page,
  }) => {
    let busy = true;
    const w = world({ refusePost: () => busy });
    const { chain, composer } = await creatorPage(page, w);
    await priceAndPick(page, composer);
    await composer.getByTestId("social-composer-submit").click();

    // The sale went through; the server refused the post. The words are still there, and the note is kept.
    await expect(composer.getByTestId("social-composer-problem")).toBeVisible({
      timeout: 60_000,
    });
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    expect(founderPosts(w)).toHaveLength(0);
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toHaveLength(1);

    // The page is closed and opened again: the sale is offered to be finished, with the words empty.
    await page.reload();
    const again = page.getByTestId("social-composer");
    const offer = again.getByTestId("social-composer-finish");
    await expect(offer).toBeVisible({ timeout: 60_000 });
    await expect(offer).toContainText(
      "Your video is for sale, but its post is not up yet.",
    );
    // No landmark that repeats the offer's first line as its name.
    await expect(offer).not.toHaveAttribute("role", /.+/);
    await expect(offer).not.toHaveAttribute("aria-label", /.+/);
    // The server still refuses: the problem is said, and focus stays on the button, to press again.
    const finish = again.getByTestId("social-composer-finish-post");
    await finish.click();
    await expect(
      again.getByTestId("social-composer-finish-problem"),
    ).toBeVisible();
    await expect(finish).toBeFocused();
    busy = false;
    await finish.click();
    await expect
      .poll(() => founderPosts(w).length, { timeout: 30_000 })
      .toBe(1);
    await expect(offer).toHaveCount(0);
    // The offer went with its button: focus is in the box, not on the page.
    await expect(again.getByTestId("social-composer-input")).toBeFocused();

    // Posting was all that was left: no second confirm, no second item, and the note is gone.
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    expect(w.model.state.items).toHaveLength(1);
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toEqual([]);
    const listHash = founderPosts(w)[0]
      .tags.find((tag) => tag[0] === "imeta")
      ?.find((value) => value.startsWith("x "))
      ?.slice(2);
    expect(w.model.state.locks.get(ITEM)?.listHash).toBe(`0x${listHash}`);
    // And nothing is offered the time after.
    await page.reload();
    await expect(
      page.getByTestId("social-composer").getByTestId("social-composer-input"),
    ).toBeVisible();
    await expect(page.getByTestId("social-composer-finish")).toHaveCount(0);
  });

  test("a wallet that says no: the words and the video stay, focus stays on Post, and pressing Post again puts the video up once", async ({
    page,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    await priceAndPick(page, composer);
    const submit = composer.getByTestId("social-composer-submit");
    chain.rejectNextSend();
    await submit.click();
    // What happened, in the wallet's own words, said in the composer's alert; nothing was posted or put up for sale.
    const problem = composer.getByTestId("social-composer-problem");
    await expect(problem).toBeVisible({ timeout: 60_000 });
    await expect(problem).toContainText("You said no in your wallet");
    expect(founderPosts(w)).toHaveLength(0);
    expect(w.model.state.items).toHaveLength(0);
    // A keyboard user who declined is still on the button, to press it again.
    await expect(submit).toBeFocused();
    await expect(composer.getByTestId("social-composer-input")).toHaveValue(
      "A video for sale",
    );
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toHaveLength(1);

    await submit.press("Enter");
    await expect
      .poll(() => founderPosts(w).length, { timeout: 60_000 })
      .toBe(1);
    // One item and one lock; the declined press was never sent, so the wallet was asked for nothing else.
    expect(w.model.state.items).toHaveLength(1);
    expect(w.model.state.locks.size).toBe(1);
    expect(
      chain.sent.filter((tx) => tx.to.toLowerCase() === SALES),
    ).toHaveLength(1);
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
  });

  test("another post took the number while the video was being made: it is made again for the next number, with one confirm", async ({
    page,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    await priceAndPick(page, composer);
    // Another post of the project goes up first: item 0 is taken by someone else's.
    w.model.state.items.push({
      publishedAt: now() - 5,
      price: 2n * D,
      flags: 0,
    });
    w.model.state.locks.set(0, {
      lockHash: `0x${"ab".repeat(32)}`,
      listHash: `0x${"cd".repeat(32)}`,
    });
    await composer.getByTestId("social-composer-submit").click();
    await expect
      .poll(() => founderPosts(w).length, { timeout: 90_000 })
      .toBe(1);
    // One confirm, for the next number (1), never for the taken one.
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    const sale = calls(chain)[0]?.args as unknown[];
    expect(sale[1]).toBe(1n);
    expect(w.model.state.items).toHaveLength(2);
    const post = founderPosts(w)[0];
    const listHash = post.tags
      .find((tag) => tag[0] === "imeta")
      ?.find((value) => value.startsWith("x "))
      ?.slice(2);
    expect(w.model.state.locks.get(1)?.listHash).toBe(`0x${listHash}`);
    expect(w.model.state.locks.get(0)?.lockHash).toBe(`0x${"ab".repeat(32)}`);
    expect(
      w.store.files.has(w.model.state.locks.get(1)?.lockHash.slice(2) ?? ""),
      "the lock of the new number is on the server",
    ).toBe(true);
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toEqual([]);
  });

  test("Post pressed twice quickly asks the wallet once and puts up one item", async ({
    page,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    await priceAndPick(page, composer);
    await composer.getByTestId("social-composer-submit").dblclick();
    await expect
      .poll(() => founderPosts(w).length, { timeout: 60_000 })
      .toBe(1);
    await page.waitForTimeout(1_000);
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    expect(chain.asked.filter((m) => m === "eth_sendTransaction")).toHaveLength(
      1,
    );
    expect(w.model.state.items).toHaveLength(1);
    expect(founderPosts(w)).toHaveLength(1);
  });

  test("while the sale is put up the words cannot be changed, the video cannot be removed, and the post carries the words that were sent", async ({
    page,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    await priceAndPick(page, composer);
    // The wallet confirms but the network is slow: nothing has landed yet.
    chain.neverLands = true;
    chain.refuseSend = () => null;
    await composer.getByTestId("social-composer-submit").click();
    await expect.poll(() => chain.sent.length, { timeout: 60_000 }).toBe(1);
    const input = composer.getByTestId("social-composer-input");
    await expect(input).toHaveAttribute("readonly", "");
    await expect(
      composer.getByTestId("social-composer-submit"),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(
      composer.getByTestId("social-composer-video-remove"),
    ).toBeDisabled();
    // The confirmation lands now.
    const tx = chain.sent[0];
    w.model.land({ to: tx.to, data: tx.data }, tx.from);
    chain.neverLands = false;
    chain.landWaiting();
    await expect
      .poll(() => founderPosts(w).length, { timeout: 60_000 })
      .toBe(1);
    expect(founderPosts(w)[0].content).toBe("A video for sale");
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    await expect(input).not.toHaveAttribute("readonly", "");
  });

  test("a sale that is confirmed and lands only after a reload is offered as Finish posting without a second confirm, once it lands", async ({
    page,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    await priceAndPick(page, composer);
    // The confirm goes out, and nothing lands before the page is closed.
    chain.neverLands = true;
    chain.refuseSend = () => null;
    await composer.getByTestId("social-composer-submit").click();
    await expect.poll(() => chain.sent.length, { timeout: 60_000 }).toBe(1);
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toHaveLength(1);
    await page.reload();
    const again = page.getByTestId("social-composer");
    await expect(again.getByTestId("social-composer-input")).toBeVisible();
    // Not on the network yet: not offered, and the note is kept.
    await page.waitForTimeout(1_500);
    await expect(again.getByTestId("social-composer-finish")).toHaveCount(0);
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toHaveLength(1);
    expect(founderPosts(w)).toHaveLength(0);

    // It lands a few seconds after the page opened: the page looks again and offers the post.
    const tx = chain.sent[0];
    w.model.land({ to: tx.to, data: tx.data }, tx.from);
    chain.neverLands = false;
    chain.landWaiting();
    const offer = again.getByTestId("social-composer-finish");
    await expect(offer).toBeVisible({ timeout: 45_000 });
    await again.getByTestId("social-composer-finish-post").click();
    await expect
      .poll(() => founderPosts(w).length, { timeout: 30_000 })
      .toBe(1);
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    expect(w.model.state.items).toHaveLength(1);
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toEqual([]);
  });

  test("a sale whose post was refused cannot be removed from the draft; the next sale of the project keeps its note", async ({
    page,
  }) => {
    let busy = true;
    const w = world({ refusePost: () => busy });
    const { composer } = await creatorPage(page, w);
    await priceAndPick(page, composer);
    await composer.getByTestId("social-composer-submit").click();
    await expect(composer.getByTestId("social-composer-problem")).toBeVisible({
      timeout: 60_000,
    });
    // The sale is live, only its post is left: the video is not taken out of the draft, and the screen says why.
    const remove = composer.getByTestId("social-composer-video-remove");
    await expect(remove).toBeDisabled();
    await expect(
      composer.getByTestId("social-composer-video-live"),
    ).toContainText("already for sale");
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toHaveLength(1);
    // Pressing Post again finishes it: the chain says it landed, so no second confirm, and the post goes out.
    busy = false;
    await composer.getByTestId("social-composer-submit").click();
    await expect
      .poll(() => founderPosts(w).length, { timeout: 60_000 })
      .toBe(1);
    expect(w.model.state.items).toHaveLength(1);
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toEqual([]);
  });

  test("Enter in the price field does not send the words as an ordinary post", async ({
    page,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    await composer.getByTestId("social-composer-input").fill("words only");
    await makePrivate(composer, 4);
    const price = composer.getByTestId("social-composer-sale-price");
    await price.fill("4");
    await price.press("Enter");
    await composer.getByTestId("social-composer-sale-backers").press("Enter");
    await page.waitForTimeout(1_000);
    expect(founderPosts(w)).toHaveLength(0);
    expect(chain.sent).toEqual([]);
    await expect(composer.getByTestId("social-composer-input")).toHaveValue(
      "words only",
    );
    await expect(price).toHaveValue("4");
  });

  test("the switch promises only the month of the post, and a split change that waits is said under the table", async ({
    page,
  }) => {
    const w = world();
    w.model.state.splitPending = {
      platformBps: 1000,
      keyBps: 0,
      storageBps: 0,
      at: now() + 10 * 86_400,
    };
    const { composer } = await creatorPage(page, w);
    await makePrivate(composer, 4);
    await composer.getByTestId("social-composer-sale-price").fill("4");
    const split = composer.getByTestId("social-composer-sale-split");
    await expect(split).toBeVisible({ timeout: 30_000 });
    await expect(split).toContainText("3.80");
    const change = composer.getByTestId("social-composer-sale-split-changes");
    await expect(change).toContainText(
      "Sales after that day pay you 3.60 dollars instead of 3.80 for this price.",
    );
    const backers = composer.getByTestId("social-composer-sale-backers");
    await expect(backers.locator("xpath=..")).toContainText(
      "in the month you post this",
    );
    await expect(composer.getByTestId("social-composer-sale")).toContainText(
      "Someone who starts backing you in a later month pays for it",
    );
  });

  test("while the shop's shares are being read the disabled Add a video button is explained, and it is enabled once they are read", async ({
    page,
  }) => {
    const w = world();
    const { composer } = await creatorPage(page, w);
    // The network is slow to answer about the shop's shares: that one read waits until the spec lets it go.
    const sharesRead = encodeCall(ACCESS_SALES_ABI, "currentSplit", []).slice(
      2,
    );
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("http://127.0.0.1:8545/**", async (route) => {
      if ((route.request().postData() ?? "").includes(sharesRead)) await held;
      await route.fallback();
    });
    await makePrivate(composer, 4);
    await composer.getByTestId("social-composer-sale-price").fill("4");
    const add = composer.getByRole("button", { name: "Add a video" });
    const reason = composer.locator("#social-composer-sale-reason");
    await expect(reason).toContainText("Reading the project's money", {
      timeout: 30_000,
    });
    // Past the first read of the project itself, with the shop's shares still waited for: the line is still there.
    await page.waitForTimeout(2_000);
    await expect(reason).toContainText("Reading the project's money");
    await expect(add).toBeDisabled();
    await expect(add).toHaveAttribute(
      "aria-describedby",
      /social-composer-sale-reason/,
    );
    release();
    await expect(
      composer.getByTestId("social-composer-sale-split"),
    ).toBeVisible({ timeout: 30_000 });
    await expect(reason).toHaveCount(0);
    await expect(add).toBeEnabled();
  });
  test("an older private post is sold from its own post: one confirm, no video uploaded again, a NEW post for it, the old post stays for backers only, and a second browser buys the new one", async ({
    page,
    browser,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    const old = await postOlderPrivate(page, w, composer);
    const filesBefore = new Set(w.store.files.keys());

    // The creator watches their own older post (the key is kept here) and is offered to sell it.
    const shown = page.getByTestId("post-video");
    await shown.scrollIntoViewIfNeeded();
    const sell = page.getByTestId("post-video-sell");
    await expect(sell).toBeVisible({ timeout: 60_000 });
    await expect(sell).toHaveText("Sell this post");
    expect(
      chain.sent,
      "nothing is asked of the wallet before the sheet",
    ).toEqual([]);
    await sell.click();
    const sheet = page.getByTestId("sell-older-sheet");
    await expect(sheet.getByTestId("sell-older-intro")).toHaveText(
      "Older posts stay for backers only. Selling one makes a new post for it.",
    );
    // Not sellable until a price is typed and the project's money is read; where the money goes is shown first.
    const start = sheet.getByTestId("sell-older-start");
    await expect(start).toHaveAttribute("aria-disabled", "true");
    // The dimmed button says why: its description is the sentence about the price (and the reasons the fields give).
    await expect(start).toHaveAttribute(
      "aria-describedby",
      /(^| )sell-older-needs-price( |$)/,
    );
    await expect(page.locator("#sell-older-needs-price")).toHaveText(
      "Enter the price to watch, or clear it.",
    );
    // One name for closing: the backdrop is not announced, and the dialog is described by its first sentence.
    await expect(page.getByTestId("sell-older-backdrop")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await expect(sheet).toHaveAttribute(
      "aria-describedby",
      (await sheet.getByTestId("sell-older-intro").getAttribute("id")) ?? "",
    );
    await sheet.getByTestId("sell-older-sale-price").fill("4");
    const split = sheet.getByTestId("sell-older-sale-split");
    await expect(split).toBeVisible({ timeout: 30_000 });
    await expect(split).toContainText("4.00");
    await expect(split).toContainText("3.80");
    await expect(start).not.toHaveAttribute("aria-disabled", "true");
    await expect(start).not.toHaveAttribute("aria-describedby", /needs-price/);
    await start.click();

    // One confirm; then the sheet holds the composer with the old words, and the video already for sale.
    await expect(sheet.getByTestId("sell-older-sold")).toBeVisible({
      timeout: 120_000,
    });
    const box = sheet.getByTestId("sell-older-composer-input");
    await expect(box).toHaveValue("An older private video");
    // The button that was pressed is gone: focus goes to the box for the new post, not to the page behind.
    await expect(box).toBeFocused();
    await expect(sheet.getByTestId("sell-older-composer-finish")).toBeVisible({
      timeout: 60_000,
    });
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    expect(chain.asked.filter((m) => m === "eth_sendTransaction")).toHaveLength(
      1,
    );
    expect(chain.asked).not.toContain("personal_sign");
    expect(w.model.state.items).toHaveLength(1);
    expect(founderPosts(w), "no new post until the person posts").toHaveLength(
      1,
    );
    // The video was not uploaded again: the only new files are the list and the lock.
    const added = [...w.store.files.keys()].filter(
      (hash) => !filesBefore.has(hash),
    );
    const lockHash = w.model.state.locks.get(ITEM)?.lockHash.slice(2) ?? "";
    const newList = w.model.state.locks.get(ITEM)?.listHash.slice(2) ?? "";
    expect(added.sort()).toEqual([lockHash, newList].sort());
    expect(newList).not.toBe(listHashOf(old));

    await box.fill("Now for sale: the older video");
    await sheet.getByTestId("sell-older-composer-finish-post").click();
    await expect
      .poll(() => founderPosts(w).length, { timeout: 60_000 })
      .toBe(2);
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });
    // Still one confirm in all, and the note that would finish the post is gone.
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toEqual([]);

    // The old post is exactly as it was (a post cannot change), and the new post names the new list.
    const posts = founderPosts(w);
    expect(posts.find((p) => p.id === old.id)).toEqual(old);
    const fresh = posts.find((p) => p.id !== old.id);
    expect(fresh?.content).toContain("Now for sale: the older video");
    expect(listHashOf(fresh ?? { tags: [] })).toBe(newList);
    expect(w.model.state.locks.get(ITEM)?.listHash).toBe(`0x${newList}`);
    expect(
      w.store.files.has(lockHash),
      "the lock is on the server buyers ask",
    ).toBe(true);

    // A second browser with an empty library: the NEW post is for sale and opens after a purchase; the old one has no Buy.
    const context = await browser.newContext({
      baseURL: ORIGIN,
      serviceWorkers: "block",
    });
    try {
      const other = await context.newPage();
      const buyerChain = await installBuyChain(other, w.model, {
        account: SECOND,
        privateKey: SECOND_KEY,
      });
      await open(other, {
        ownNode: true,
        nsec: OTHER_NSEC,
        share: { relay: w.relay, store: w.store },
      });
      await installKeyServers(other, w.model, ITEM);
      const card = other
        .getByTestId("social-post")
        .filter({ hasText: "Now for sale: the older video" });
      const forSale = card.getByTestId("post-video");
      await forSale.scrollIntoViewIfNeeded();
      const buy = forSale.getByTestId("post-video-buy");
      await expect(buy).toHaveText("Watch for 4.00 dollars", {
        timeout: 60_000,
      });
      await buy.click();
      await other
        .getByTestId("buy-sheet")
        .getByTestId("pot-dialog-confirm")
        .click();
      await expect(other.getByTestId("buy-sheet")).toHaveCount(0, {
        timeout: 30_000,
      });
      expect(calls(buyerChain).map((c) => c?.name)).toEqual([
        "approve",
        "buyItem",
      ]);
      const player = forSale.getByTestId("post-video-player");
      await expectFramesAdvancing(other, player);
      await expect
        .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), {
          timeout: 30_000,
        })
        .toBeGreaterThan(4.5);
      // The old post is still for backers only: nothing is for sale there.
      const oldCard = other
        .getByTestId("social-post")
        .filter({ hasText: "An older private video" });
      await oldCard.scrollIntoViewIfNeeded();
      await expect(oldCard.getByTestId("post-video")).toBeVisible();
      await expect(oldCard.getByTestId("post-video-buy")).toHaveCount(0);
      await expect(oldCard.getByTestId("post-video-sell")).toHaveCount(0);
    } finally {
      await context.close();
    }
    expect(w.store.failures).toEqual([]);

    // The creator opens the NEW post after a reload from the item key their browser kept: no purchase, no key server.
    await page.reload();
    const mine = page
      .getByTestId("social-post")
      .filter({ hasText: "Now for sale: the older video" })
      .getByTestId("post-video");
    await mine.scrollIntoViewIfNeeded();
    const own = mine.getByTestId("post-video-player");
    await expectFramesAdvancing(page, own);
    await expect(mine.getByTestId("post-video-buy")).toHaveCount(0);
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
  });

  test("an older post is not offered for sale on a device that does not hold its key", async ({
    page,
    browser,
  }) => {
    const w = world();
    const { composer } = await creatorPage(page, w);
    await postOlderPrivate(page, w, composer);
    const context = await browser.newContext({
      baseURL: ORIGIN,
      serviceWorkers: "block",
    });
    try {
      const fresh = await context.newPage();
      await installBuyChain(fresh, w.model);
      await open(fresh, {
        ownNode: true,
        nsec: FOUNDER_KEY,
        serverSelf: SERVER,
        share: { relay: w.relay, store: w.store },
      });
      await installKeyServers(fresh, w.model, ITEM);
      const away = fresh.getByTestId("post-video");
      await away.scrollIntoViewIfNeeded();
      // Past the free opening the key is missing: the note shows, and there is nothing to sell from here.
      await expect(fresh.getByTestId("post-video-private")).toBeVisible({
        timeout: 90_000,
      });
      await expect(fresh.getByTestId("post-video-sell")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("selling an older post: a wallet that says no leaves the price fixed and the sheet open, and pressing again puts it up once", async ({
    page,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    await postOlderPrivate(page, w, composer);
    await page.getByTestId("post-video").scrollIntoViewIfNeeded();
    await page.getByTestId("post-video-sell").click({ timeout: 60_000 });
    const sheet = page.getByTestId("sell-older-sheet");
    await sheet.getByTestId("sell-older-sale-price").fill("4");
    await expect(sheet.getByTestId("sell-older-sale-split")).toBeVisible({
      timeout: 30_000,
    });
    const start = sheet.getByTestId("sell-older-start");
    chain.rejectNextSend();
    await start.click();
    const problem = sheet.getByTestId("sell-older-problem");
    await expect(problem).toContainText("You said no in your wallet", {
      timeout: 60_000,
    });
    expect(w.model.state.items).toHaveLength(0);
    // The price cannot be changed once a press has begun, and the button is there to press again.
    await expect(sheet.getByTestId("sell-older-sale-price")).toBeDisabled();
    await expect(start).toBeFocused();
    await start.press("Enter");
    await expect(sheet.getByTestId("sell-older-sold")).toBeVisible({
      timeout: 120_000,
    });
    expect(w.model.state.items).toHaveLength(1);
    expect(w.model.state.locks.size).toBe(1);
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
  });
  test("selling an older post: the button pressed twice quickly asks the wallet once and puts up one item", async ({
    page,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    await postOlderPrivate(page, w, composer);
    await page.getByTestId("post-video").scrollIntoViewIfNeeded();
    await page.getByTestId("post-video-sell").click({ timeout: 60_000 });
    const sheet = page.getByTestId("sell-older-sheet");
    await sheet.getByTestId("sell-older-sale-price").fill("4");
    await expect(sheet.getByTestId("sell-older-sale-split")).toBeVisible({
      timeout: 30_000,
    });
    // Two presses in the same instant (a keyboard repeat, a double tap): the second is made before the page has drawn the first.
    await sheet
      .getByTestId("sell-older-start")
      .evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    await expect(sheet.getByTestId("sell-older-sold")).toBeVisible({
      timeout: 120_000,
    });
    expect(w.model.state.items).toHaveLength(1);
    expect(
      chain.sent.filter((tx) => tx.to.toLowerCase() === SALES),
    ).toHaveLength(1);
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
  });
  /** The sheet of the older post, opened with the price typed and the shop's shares read. */
  async function sheetWithPrice(page: Page, price: string) {
    await page.getByTestId("post-video").scrollIntoViewIfNeeded();
    await page.getByTestId("post-video-sell").click({ timeout: 60_000 });
    const sheet = page.getByTestId("sell-older-sheet");
    await sheet.getByTestId("sell-older-sale-price").fill(price);
    await expect(sheet.getByTestId("sell-older-sale-split")).toBeVisible({
      timeout: 30_000,
    });
    return sheet;
  }

  test("selling an older post while an earlier sale still waits for its post: the sheet offers and posts the sale it just made, never the earlier video", async ({
    page,
  }) => {
    let busy = false;
    const w = world({ refusePost: () => busy });
    const { chain, composer } = await creatorPage(page, w);
    const old = await postOlderPrivate(page, w, composer);
    // An earlier sale whose post never went out: it landed (item 0), and its note is the oldest the browser holds.
    busy = true;
    await priceAndPick(page, composer);
    await composer.getByTestId("social-composer-submit").click();
    await expect(composer.getByTestId("social-composer-problem")).toBeVisible({
      timeout: 60_000,
    });
    busy = false;
    expect(w.model.state.items).toHaveLength(1);
    await page.reload();
    await expect(composer.getByTestId("social-composer-finish")).toBeVisible({
      timeout: 60_000,
    });

    // The older post is sold: item 1, and the sheet's own Finish posting is for item 1.
    const sheet = await sheetWithPrice(page, "4");
    await sheet.getByTestId("sell-older-start").click();
    await expect(sheet.getByTestId("sell-older-sold")).toBeVisible({
      timeout: 120_000,
    });
    expect(w.model.state.items).toHaveLength(2);
    expect(calls(chain).map((c) => c?.name)).toEqual([
      "publishItem",
      "publishItem",
    ]);
    const finish = sheet.getByTestId("sell-older-composer-finish-post");
    await expect(finish).toBeVisible({ timeout: 60_000 });
    await expect(sheet.getByTestId("sell-older-composer-finish")).toHaveCount(
      1,
    );
    await finish.click();
    await expect
      .poll(() => founderPosts(w).length, { timeout: 60_000 })
      .toBe(2);
    await expect(sheet).toHaveCount(0, { timeout: 30_000 });

    // The post that went out names the list of the sale just made (item 1), not the earlier video's (item 0).
    const posted = founderPosts(w).find((p) => p.id !== old.id);
    const justNow = w.model.state.locks.get(1)?.listHash.slice(2);
    const earlier = w.model.state.locks.get(0)?.listHash.slice(2);
    expect(justNow).toBeTruthy();
    expect(justNow).not.toBe(earlier);
    expect(listHashOf(posted ?? { tags: [] })).toBe(justNow);
    // The earlier sale still waits for its post: its note is kept, and the home composer still offers it.
    const kept = JSON.parse((await noteOf(page)) ?? "[]") as {
      number: number;
    }[];
    expect(kept.map((n) => n.number)).toEqual([0]);
    await page.reload();
    await expect(composer.getByTestId("social-composer-finish")).toBeVisible({
      timeout: 60_000,
    });
  });

  test("selling an older post: a stop before the wallet is asked leaves the price free to change, and the next press sells at the new price", async ({
    page,
  }) => {
    const w = world();
    const { chain, composer } = await creatorPage(page, w);
    await postOlderPrivate(page, w, composer);
    // The services that keep the key safe do not answer on the first press.
    const SERVICE = /^http:\/\/127\.0\.0\.1:910[1-3]\/v1\/service/;
    const refuse = (route: import("@playwright/test").Route) => route.abort();
    await page.route(SERVICE, refuse);
    const sheet = await sheetWithPrice(page, "4");
    const price = sheet.getByTestId("sell-older-sale-price");
    await sheet.getByTestId("sell-older-start").click();
    await expect(sheet.getByTestId("sell-older-problem")).toContainText(
      "could not reach the services that keep the key safe",
      { timeout: 60_000 },
    );
    expect(chain.sent, "nothing was asked of the wallet").toEqual([]);
    // No note was kept and no wallet was asked: the price (and who watches free) can still be changed.
    await expect(price).toBeEnabled();
    await expect(sheet.getByTestId("sell-older-sale-split")).toContainText(
      "4.00",
    );
    await price.fill("5");
    await expect(sheet.getByTestId("sell-older-sale-split")).toContainText(
      "5.00",
    );
    await page.unroute(SERVICE, refuse);
    await sheet.getByTestId("sell-older-start").click();
    await expect(sheet.getByTestId("sell-older-sold")).toBeVisible({
      timeout: 120_000,
    });
    // The sale is at the price now typed, not the first one.
    const sale = calls(chain)[0]?.args as unknown[];
    expect(calls(chain).map((c) => c?.name)).toEqual(["publishItem"]);
    expect(sale[2]).toBe(5n * D);
    expect(w.model.state.items).toHaveLength(1);
  });

  test("selling an older post: Escape does not throw away the new post's words or close the list of people, and closes the sheet when the words are as they began; the sale still waits to be posted", async ({
    page,
  }) => {
    const w = world({ follows: true });
    const { composer } = await creatorPage(page, w);
    await postOlderPrivate(page, w, composer);
    const sheet = await sheetWithPrice(page, "4");
    // Escape before anything is sold closes the sheet; open it again.
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    const again = await sheetWithPrice(page, "4");
    await again.getByTestId("sell-older-start").click();
    await expect(again.getByTestId("sell-older-sold")).toBeVisible({
      timeout: 120_000,
    });
    const box = again.getByTestId("sell-older-composer-input");
    await expect(box).toBeFocused();
    // Words added to the new post, with the list of people open: Escape closes the list, and the sheet stays.
    await box.press("End");
    await box.pressSequentially(" thanks @Alic");
    const option = page.getByRole("option", { name: /Alice Archer/ });
    await expect(option).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(option).toHaveCount(0);
    await expect(again).toBeVisible();
    // Words that were changed are not thrown away by Escape either.
    await page.keyboard.press("Escape");
    await expect(again).toBeVisible();
    await expect(box).toHaveValue("An older private video thanks @Alic");
    // Back to the words the post began with: Escape closes the sheet. The sale is kept and offered again at the home box.
    await box.fill("An older private video");
    await page.keyboard.press("Escape");
    await expect(again).toHaveCount(0);
    expect(JSON.parse((await noteOf(page)) ?? "[]")).toHaveLength(1);
    await page.reload();
    await expect(composer.getByTestId("social-composer-finish")).toBeVisible({
      timeout: 60_000,
    });
  });
});
