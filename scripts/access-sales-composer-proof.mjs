#!/usr/bin/env node
// Proof, in a real browser, that a post MADE BY THE COMPOSER'S OWN SALE WIRE is sold and opened for real: the creator types a
// price in the built web app's composer, presses the wallet once against a real local chain (anvil) with the real sales
// contract, the three real key servers seal and later answer, and then a SEPARATE fresh address with an empty library buys the
// post through the sheet and watches it. scripts/access-sales-proof.mjs does the buyer's half for a post a script published; this
// one does it for the post the web app made, which is the part nobody had shown against real key servers
// (docs/next-version/LOCK-AND-KEEPER.md, "Built, E2 A5 world proof").
//
// What is real: the chain and its clock, the contracts (the size flags of scripts/seal-deploy-size.mjs), the dollar, the three key
// servers (and their CORS answers to the page), the web app as built for production, its composer (a real video from a test clip,
// encoded and sealed by the app's own code), the wallet press path (the app's own press, to anvil), the sheet, the player.
// What stands in: the community server and its media store (the web app's own browser-test stand-ins) and the wallet itself (a
// seam in the page that signs with anvil's unlocked account, so "one wallet confirm" is the app's confirm, not a wallet's window).
// The TRY-IT part of the notes says what was not tried.
//
// A second story, `--story older` (scripts/access-sales-older-story.mjs), starts from an older private video of the creator (backers
// only, no price) and has the creator press "Sell this post" on it: the same world, a different thing sold.
//
// Every claim has a leg that breaks the thing it relies on and requires the proof to FAIL there ("leg: ..."): key servers that say
// yes to anyone, key servers that say no to everyone, a composer or sheet that shows a wrong split, a device that never kept the
// creator's key. If a leg does not make its check fail, the proof is not worth running, and says so.
//
// Run:  NODE_PATH=/opt/node-tools/node_modules:<repo>/node_modules PLAYWRIGHT_CHROMIUM=<chromium> node scripts/access-sales-composer-proof.mjs
// Needs: Foundry (`anvil`, `forge`, `cast`; $SEAL_TOOLS_DIR or ~/.foundry/bin), a built `creabuzz-key-server`
// (`cargo build -p creabuzz-key-server`; $SEAL_KEY_SERVER names it when the target folder is elsewhere), the web app's
// dependencies (`pnpm install`), the `playwright` package and a Chromium.
// Options: --story <composer|older> (default composer), --stop-after <stage> (setup, composer, bought; for the older story setup,
// older, sold, bought), --json <file> (write the report), --no-legs (a quick look; fails at the end).
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { olderStory } from "./access-sales-older-story.mjs";
import { openSheet, ProofCheckFailed } from "./access-sales-proof-pages.mjs";
import { makeReport } from "./access-sales-proof-report.mjs";
import {
  openBrowserWorld,
  seedProject,
  setUpWorld,
} from "./access-sales-proof-setup.mjs";
import { dollars, makeStory, show } from "./access-sales-proof-story.mjs";
import { cleanup, D, root, trackTemp } from "./access-sales-proof-world.mjs";

const argv = process.argv.slice(2);
const option = (name) => {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : null;
};
const STOP_AFTER = option("--stop-after");
const STORY = option("--story") ?? "composer";
if (!["composer", "older"].includes(STORY)) {
  console.error(`unknown story "${STORY}" (composer or older)`);
  process.exit(2);
}
const REPORT_FILE = option("--json");
const NO_LEGS = argv.includes("--no-legs");
const done = (stage) => STOP_AFTER === stage;

/** The short test clip the web app's own browser tests use (real pictures: the composer encodes it in the page). */
const CLIP = join(root, "web/tests/fixtures/clip-720p.webm");
const TITLE = "Harbor film, from the composer";
const PRICE = 4n * D;
/**
 * The free opening the creator chooses, in seconds. None: a locked post must show no picture at all (the checks count pictures),
 * as with the script-made posts of access-sales-proof.mjs. The composer's free opening is covered by the web app's own browser test.
 */
const OPENING = 0;

const check = makeReport({ noLegs: NO_LEGS });
const { problems, report, step, must, leg } = check;

const work = mkdtempSync(join(tmpdir(), "access-sales-composer-proof-"));
trackTemp(work);

try {
  const world = await setUpWorld({
    work,
    name: `access-sales-${STORY}-proof-${process.pid}`,
  });
  const { H, chain, d, who, creatorNostr, plan, planHex, origin, servers } =
    world;
  step(
    "a chain, the pot, the sales contract, three key servers and the built web app are up",
    {
      chain: chain.url,
      sales: d.sales,
      plan,
      app: origin,
      keyServers: servers.map((s) => s.url),
    },
  );
  if (done("setup")) throw new Error("stopped after setup");

  const { relay, store, serverKey, pages } = await openBrowserWorld(world);
  seedProject({ world, relay, serverKey });
  // No post is put up by a script here: `posts` stays empty, so every person's device starts with an empty library of locks.
  const posts = [];
  const story = makeStory({ world, pages, posts, check });
  const { open, lockedCheck, playsCheck, broken, buyThrough, ledger } = story;

  if (STORY === "older") {
    await olderStory({ world, relay, store, story, check, done });
  } else {
    const itemCount = () =>
      Number(chain.read(d.sales, "itemCount(bytes32)(uint32)", plan));
    const itemOf = (n) => {
      const [at, price, flags] = chain.readAll(
        d.sales,
        "itemOf(bytes32,uint32)(uint64,uint64,uint8)",
        plan,
        String(n),
      );
      return {
        publishedAt: Number(at),
        price: BigInt(price),
        flags: Number(flags),
      };
    };
    const creatorPosts = () =>
      relay.events.filter((e) => e.kind === 1 && e.pubkey === creatorNostr);
    /** The creator's composer as a person finds it, with the words typed, the video made private and a price typed. */
    async function priceTheVideo(h) {
      const composer = h.page.getByTestId("social-composer");
      await composer
        .getByRole("button", { name: "Add a video" })
        .waitFor({ timeout: 60_000 });
      await composer.getByTestId("social-composer-input").fill(TITLE);
      await composer.getByTestId("social-composer-private").check();
      await composer
        .getByTestId("social-composer-private-opening")
        .selectOption(String(OPENING));
      await composer
        .getByTestId("social-composer-sale-price")
        .fill(dollars(PRICE).replace(/\.00$/, ""));
      return composer;
    }
    /** The table the composer shows before anything is paid for must say what the contract will split this price into. */
    async function composerSplitMatchesChain(composer) {
      const table = composer.getByTestId("social-composer-sale-split");
      try {
        await table.waitFor({ timeout: 30_000 });
      } catch {
        throw new ProofCheckFailed("the composer showed no table of the split");
      }
      const text = (await table.innerText()).replace(/\s+/g, " ");
      const on = story.splitOnChain(PRICE);
      must(
        text.includes(dollars(PRICE)) &&
          text.includes(dollars(on.creator)) &&
          text.includes(dollars(on.platform)),
        `the composer's table shows "${text}", the contract splits ${dollars(PRICE)} into ${dollars(on.creator)} and ${dollars(on.platform)}`,
      );
      return text;
    }

    // ===================================================================================================== a: the composer
    const creator = await open("creator");
    const composer = await priceTheVideo(creator);
    const tableText = await composerSplitMatchesChain(composer);
    // A composer whose node reads a wrong split (the platform's part as 10%) shows a table that does not match the contract.
    const lied = await broken({ page: { split: "lie" } }, async () => {
      const h = await open("creator");
      try {
        const lyingComposer = await priceTheVideo(h);
        const text = await lyingComposer
          .getByTestId("social-composer-sale-split")
          .innerText({ timeout: 30_000 })
          .catch(() => "");
        return text;
      } finally {
        await h.close();
      }
    });
    await leg("a composer table that shows a wrong split", async () => {
      const on = story.splitOnChain(PRICE);
      must(
        lied.includes(dollars(on.creator)) &&
          lied.includes(dollars(on.platform)),
        `the composer's table shows "${lied.replace(/\s+/g, " ")}", the contract splits ${dollars(PRICE)} into ${dollars(on.creator)} and ${dollars(on.platform)}`,
      );
    });
    must(itemCount() === 0, "the project starts with nothing for sale");

    const chooser = creator.page.waitForEvent("filechooser");
    await composer.getByRole("button", { name: "Add a video" }).click();
    await (await chooser).setFiles(CLIP);
    const status = composer.getByTestId("social-composer-video-status");
    await status
      .filter({ hasText: "goes up for sale when you press Post" })
      .waitFor({ timeout: 240_000 });
    must(
      (await creator.page.evaluate(() => window.__sent.length)) === 0,
      "nothing was asked of the wallet while the video was made",
    );
    await composer.getByTestId("social-composer-submit").click();
    const start = Date.now();
    while (creatorPosts().length === 0) {
      if (Date.now() - start > 180_000)
        throw new Error(
          `the post did not go out within 3 minutes; the composer says: ${(await composer.innerText()).replace(/\s+/g, " ").slice(0, 400)}; page errors: ${JSON.stringify(creator.errors.slice(-3))}`,
        );
      await creator.page.waitForTimeout(500);
    }
    await chain.settle();

    const sent = await creator.page.evaluate(() => window.__sent);
    must(
      sent.length === 1,
      `one press of the wallet, the page sent ${sent.length}`,
    );
    const tx = await chain.call("eth_getTransactionByHash", [sent[0]]);
    const call = H.decodeCall(H.ACCESS_SALES_ABI, tx.input);
    must(
      tx.to.toLowerCase() === world.sales && call?.name === "publishItem",
      `the one press was publishItem on the sales contract, it was ${call?.name} to ${tx.to}`,
    );
    const post = {
      title: TITLE,
      n: 0,
      price: PRICE,
      lock: [`${planHex}:${0x8000_0000}`, null],
    };
    must(
      Number(call.args[1]) === post.n && BigInt(call.args[2]) === PRICE,
      `the press names item ${call.args[1]} at ${call.args[2]}, expected item 0 at ${PRICE}`,
    );
    must(
      itemCount() === 1 && itemOf(0).price === PRICE,
      `the chain holds one item at ${PRICE}, it says ${itemCount()} items, the first at ${itemOf(0).price}`,
    );
    const imeta = creatorPosts()[0]
      .tags.find((tag) => tag[0] === "imeta")
      ?.find((value) => value.startsWith("x "))
      ?.slice(2);
    const [lockHash, listHash] = chain.readAll(
      d.sales,
      "lockOf(bytes32,uint32)(bytes32,bytes32)",
      plan,
      "0",
    );
    must(
      `0x${imeta}` === listHash,
      `the post names the list ${imeta}, the chain names ${listHash}`,
    );
    must(
      store.files.has(lockHash.slice(2)) && store.files.has(listHash.slice(2)),
      "the lock file and the list the chain names are on the server the buyer asks",
    );
    must(
      creator.keyCalls.length === 0,
      `the key servers were asked for no share while the creator posted (${creator.keyCalls.length} requests)`,
    );
    step(
      "the creator types a price in the composer, sees the split before paying, presses the wallet once and the post goes out after the chain shows the sale",
      {
        table: tableText.slice(0, 160),
        sent: sent.length,
        item: Number(call.args[1]),
        price: dollars(PRICE),
        flags: itemOf(0).flags,
      },
    );
    if (done("composer")) throw new Error("stopped after composer");

    // ===================================================================================================== b: a fresh buyer
    const buyer = await open("buyer");
    must(
      (await buyer.page.evaluate(
        (name) => window.localStorage.getItem(name),
        `creaton.access.headers.${buyer.account}`,
      )) === null,
      "the buyer's device holds no lock before buying",
    );
    must(
      ![who.creator].includes(buyer.account) &&
        story.ownsItem(buyer.account, 0) === false,
      "the buyer is a different address from the creator and owns nothing",
    );
    await lockedCheck(buyer, post);
    must(
      buyer.keyCalls.every((c) => c.status !== 200),
      `no key server gave the fresh buyer a share before buying, got ${JSON.stringify(buyer.keyCalls)}`,
    );
    step(
      "a fresh address with an empty library sees the composer's post locked, with a Buy button: the page found the lock by the chain's word, and no key server gave it a share",
    );
    const lyingSheet = await broken({ page: { split: "lie" } }, async () => {
      const h = await open("buyer");
      try {
        const sheet = await openSheet(h.page, story.cardOf(h, post));
        const rows = await story.sheetRows(sheet, PRICE);
        return { rows, check: () => story.sheetMatchesChain(rows, PRICE) };
      } finally {
        await h.close();
      }
    });
    await leg(
      "a buy sheet that shows a wrong split (the platform's part read as 10%)",
      lyingSheet.check,
    );
    const sale = await buyThrough(buyer, post, "post:0", PRICE);
    await leg("a sheet whose split is not what the contract took in", () =>
      story.accrualMatches(lyingSheet.rows, PRICE, sale.before, sale.after),
    );
    must(
      story.ownsItem(buyer.account, 0),
      "the buyer owns the composer's post on the chain",
    );
    const played = await playsCheck(buyer, post);
    const answered = new Set(
      buyer.keyCalls.filter((c) => c.status === 200).map((c) => c.server),
    );
    must(
      answered.size >= 2,
      `at least two key servers gave the buyer their share, got ${JSON.stringify(buyer.keyCalls)}`,
    );
    step(
      "the fresh buyer reads the sheet (the contract's split), pays once, and plays the video the composer sealed: two of three key servers gave their share",
      {
        sheet: Object.fromEntries(
          Object.entries(sale.rows).map(([k, v]) => [k, dollars(v)]),
        ),
        serversThatAnswered: answered.size,
        pressedTryAgain: played.pressed,
        balance: dollars(ledger(buyer.account).paid),
      },
    );
    await story.legCannotPlay("buyer plays", "buyer", post);

    // ===================================================================================================== c: a stranger with the lock
    // The lock is public (the chain names it, the server serves it): somebody who got the buyer's copy of it still gets nothing,
    // because the key servers decide by what the chain says they own.
    const locks = JSON.parse(
      await buyer.page.evaluate(
        (name) => window.localStorage.getItem(name),
        `creaton.access.headers.${buyer.account}`,
      ),
    );
    must(
      Array.isArray(locks) && locks.length === 1,
      `the buyer's device kept the one lock the chain names, it holds ${show(locks)}`,
    );
    const stranger = await open("stranger", { locks });
    await lockedCheck(stranger, post);
    const refused = new Set(
      stranger.keyCalls.filter((c) => c.status === 403).map((c) => c.server),
    );
    must(
      refused.size === 3 && stranger.keyCalls.every((c) => c.status === 403),
      `all three key servers refused the stranger, got ${JSON.stringify(stranger.keyCalls)}`,
    );
    step(
      "a stranger who holds a copy of the composer's lock sees the post locked, and all three key servers refused them",
    );
    await story.legCannotLock("stranger locked", "stranger", post, { locks });
    if (done("bought")) throw new Error("stopped after bought");

    // ===================================================================================================== d: the creator's own post
    const keyCallsBefore = creator.keyCalls.length;
    await creator.page.reload();
    await playsCheck(creator, post, 120_000);
    must(
      creator.keyCalls.length === keyCallsBefore &&
        (await creator.page.evaluate(() => window.__sent.length)) === 0,
      "the creator's reloaded page played the post with no key-server request and no wallet press",
    );
    step(
      "the creator reloads and watches their own post from the key kept in the browser: no purchase, no wallet, no key server",
    );
    // A device that never kept the key: the contract lets the project's runner in (the "seller" row), so with the wallet connected
    // it opens through the key servers; if the servers refuse everyone it cannot, so the play above came from the kept key alone.
    await story.legCannotPlay(
      "creator on a device without the key",
      "creator",
      post,
    );
    step(
      "the creator on a device that never kept the key (same wallet) plays it through the key servers, because the contract lets the project's runner in; with the servers refusing everyone that device does not play",
    );
  }
} catch (error) {
  if (!String(error).includes("stopped after"))
    problems.push(`the proof stopped: ${error?.stack ?? error}`);
  else console.error(String(error));
} finally {
  report.cleanup = await cleanup();
}
if (REPORT_FILE) writeFileSync(REPORT_FILE, show(report));
if (NO_LEGS)
  problems.push(
    "the legs were skipped (--no-legs), so this run proves nothing about whether the checks can fail",
  );
if (problems.length) {
  console.error("NOT PROVEN:");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
if (STOP_AFTER) {
  console.error(
    `\nStopped after "${STOP_AFTER}" as asked: ${report.steps.length} steps and ${report.legs.length} legs so far. This is not the whole proof.`,
  );
  process.exit(0);
}
console.error(
  STORY === "older"
    ? `\nProven: with a real chain, the real contracts, three real key servers (two of three needed) and the built web app in a real browser, ${report.steps.length} steps held and ${report.legs.length} legs (each breaks the thing a claim relies on) made the check fail: the creator's older private video was sold with "Sell this post" (one wallet press, the video not uploaded again, a new post for it); a fresh address bought the new post through the sheet and watched it; the old post stayed locked for that address, with no Buy button; the sale sheet and the buy sheet show what the contract splits and took in.`
    : `\nProven: with a real chain, the real contracts, three real key servers (two of three needed) and the built web app in a real browser, ${report.steps.length} steps held and ${report.legs.length} legs (each breaks the thing a claim relies on) made the check fail: the composer's own sale wire (price typed, one wallet press) made a post that a fresh address with an empty library bought through the sheet and watched; a stranger is locked out; the composer's table and the sheet show what the contract splits and took in; the creator watches their own post from the key kept in their browser and a device without it does not.`,
);
