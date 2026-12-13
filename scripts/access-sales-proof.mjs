#!/usr/bin/env node
// Proof, in a real browser, that selling access works from the first press to the last second: the built web app, a real chain
// (anvil) with the real pot and the real sales contract, the three real key servers (two of three needed) and the real renewal
// keeper program. docs/next-version/ACCESS-AND-PAYMENTS.md, step 14.
//
// What is real: the chain and its clock, the contracts, the dollar, the three key servers (and their CORS answers to the page),
// the keeper, the web app as built for production, the sealing and the video (VP9, encoded by the browser, sealed by the shared
// code, played by the app's own player). What stands in: the community server and its media store (the web app's own browser-test
// stand-ins), and the wallet (a seam in the page that sends through anvil's unlocked accounts). The story file below says, line
// by line, what it asserts; the TRY-IT part says what was not tried.
//
// Every claim has a leg that breaks the thing it relies on and requires the proof to FAIL there ("leg: ..."): a key server that
// says yes to anyone, a key server that says no to everyone, a buy sheet that shows a wrong split, a clock that never reaches the
// lapse, a keeper that never runs. If a leg does not make its check fail, the proof is not worth running, and says so.
//
// Run:  NODE_PATH=/opt/node-tools/node_modules:<repo>/node_modules PLAYWRIGHT_CHROMIUM=<chromium> node scripts/access-sales-proof.mjs
// Needs: Foundry (`anvil`, `forge`, `cast`; $SEAL_TOOLS_DIR or ~/.foundry/bin), a built `target/debug/creabuzz-key-server`
// (`cargo build -p creabuzz-key-server`), the web app's dependencies (`pnpm install`), the `playwright` package and a Chromium.
// Options: --stop-after <stage> (stop early, for a faster look), --json <file> (write the report).
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  confirmSheet,
  makeSealedPost,
  openSheet,
} from "./access-sales-proof-pages.mjs";
import { makeReport } from "./access-sales-proof-report.mjs";
import {
  openBrowserWorld,
  seedProject,
  setUpWorld,
} from "./access-sales-proof-setup.mjs";
import {
  CREATOR_ROW,
  dollars,
  FRAMES,
  makeStory,
  show,
} from "./access-sales-proof-story.mjs";
import {
  CHAIN_ID,
  cleanup,
  D,
  DAY,
  KEYS,
  runKeeper,
  trackTemp,
  waitFor,
} from "./access-sales-proof-world.mjs";

const argv = process.argv.slice(2);
const option = (name) => {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : null;
};
const STOP_AFTER = option("--stop-after");
const REPORT_FILE = option("--json");
/** For a quick look while changing the story: the legs are not run (and the proof says so at the end, and fails). */
const NO_LEGS = argv.includes("--no-legs");

// ------------------------------------------------------------------------------------------------ the report
const check = makeReport({ noLegs: NO_LEGS });
const { problems, report, step, must, leg } = check;
const done = (stage) => STOP_AFTER === stage;

// ------------------------------------------------------------------------------------------------ the story
const work = mkdtempSync(join(tmpdir(), "access-sales-proof-"));
trackTemp(work);

try {
  // --- the bundles, the chain, the contracts, the three key servers and the web app
  const world = await setUpWorld({
    work,
    name: `access-sales-proof-${process.pid}`,
  });
  const {
    H,
    chain,
    d,
    who,
    creatorNostr,
    creatorNsec,
    plan,
    planHex,
    pot,
    sales,
    day0,
    origin,
    servers,
  } = world;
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

  // --- the browser, the stand-in community server and its media store, and the creator's sealing page
  const { relay, store, serverKey, pages } = await openBrowserWorld(world);
  const creatorBytes = Uint8Array.from(Buffer.from(creatorNsec, "hex"));
  const sealer = await pages.blank();

  /** What the creator's publish step will do: seal a post to the servers, put its files up, put it for sale on the chain. */
  const posts = [];
  async function publishPost({
    title,
    price = 0n,
    flags = 0,
    hue = 200,
    period,
  }) {
    const monthly = period !== undefined;
    const n = monthly
      ? null
      : Number(chain.read(d.sales, "itemCount(bytes32)(uint32)", plan));
    const made = await makeSealedPost(sealer, {
      servers: servers.map((s) => ({ url: s.url })),
      plan: planHex,
      ...(monthly ? { period } : { item: n }),
      sales,
      chainId: CHAIN_ID,
      frames: FRAMES,
      hue,
      title,
    });
    for (const file of made.files)
      store.files.set(file.hash, {
        hash: file.hash,
        type:
          file.what === "list" ? H.VIDEO_LIST_TYPE : "application/octet-stream",
        body: Buffer.from(file.body, "base64"),
      });
    const list = store.files.get(made.listHash);
    if (!monthly) {
      // The creator's publish step: the lock goes up as a file, and the chain keeps its hash and the list's, so a buyer who has
      // never held a lock can fetch it by the chain's own word.
      const lockFile = H.buildLockFile({
        sealed: { header: made.lock.header, box: made.lock.box },
        list: made.listHash,
      });
      store.files.set(lockFile.hash, {
        hash: lockFile.hash,
        type: "application/octet-stream",
        body: Buffer.from(lockFile.bytes),
      });
      chain.send(
        KEYS.creator,
        d.sales,
        "publishItem(bytes32,uint32,uint64,uint8,bytes32,bytes32)",
        plan,
        String(n),
        String(price),
        String(flags),
        `0x${lockFile.hash}`,
        `0x${made.listHash}`,
      );
    }
    const event = H.finalizeEvent(
      {
        kind: 1,
        created_at: H.now() - 600 + posts.length,
        tags: [
          H.storedVideoTag({
            list: { hash: list.hash, bytes: list.body.length },
            listUrl: `${origin}/media/${list.hash}.json`,
            posterUrl: null,
            width: made.width,
            height: made.height,
            durationMs: Math.round((FRAMES * 1000) / 30),
          }),
        ],
        content: title,
      },
      creatorBytes,
    );
    relay.seed(event);
    const post = {
      n,
      title,
      price: BigInt(price),
      lock: [`${planHex}:${monthly ? period : n + 0x8000_0000}`, made.lock],
      keysChecked: made.keys,
    };
    posts.push(post);
    await chain.settle();
    return post;
  }

  // =========================================================================================== a: the creator publishes
  const one = await publishPost({
    title: "Harbor film one",
    price: 9n * D,
    hue: 20,
  });
  step(
    "the creator seals post 1 to three key servers (proof of possession checked by the page, over the real CORS answers) and puts it up",
    { item: one.n },
  );
  if (done("publish")) throw new Error("stopped after publish");

  // The project the creator sells from: its record and the server's numbers about it, tied to the real pot of plan A.
  seedProject({ world, relay, serverKey });
  // The second post goes up now too; the Selling card sets the prices of both, and the passes and the monthly price.
  const two = await publishPost({
    title: "Harbor film two",
    price: 9n * D,
    hue: 120,
  });
  const creator = await pages.person("creator", {
    path: H.projectPath(creatorNostr, "harbor"),
  });
  const selling = creator.page.getByTestId("selling-card");
  await selling.getByTestId("selling-posts").waitFor({ timeout: 30_000 });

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
  const passPrices = () =>
    chain
      .readAll(d.sales, "passPricesOf(bytes32)(uint64,uint64,uint64)", plan)
      .map(BigInt);
  const monthly = () =>
    BigInt(
      chain.readAll(
        d.sales,
        "effectivePrice(bytes32)(uint64,uint64,uint64)",
        plan,
      )[0],
    );

  /** Opens a dialog from the card, fills fields, presses its one confirm, and waits for it to close. */
  async function pressThrough(page, trigger, dialogId, fields = {}) {
    await trigger.click();
    const dialog = page.getByTestId(dialogId);
    await dialog.waitFor({ timeout: 15_000 });
    for (const [id, value] of Object.entries(fields))
      if (typeof value === "boolean")
        await dialog.getByTestId(id).setChecked(value);
      else await dialog.getByTestId(id).fill(value);
    await dialog.getByTestId("pot-dialog-confirm").click();
    await dialog.waitFor({ state: "hidden", timeout: 60_000 });
  }
  await pressThrough(
    creator.page,
    selling.getByTestId("selling-post-edit-0"),
    "edit-post-dialog",
    { "edit-post-price": "4" },
  );
  await pressThrough(
    creator.page,
    selling.getByTestId("selling-post-edit-1"),
    "edit-post-dialog",
    { "edit-post-price": "6" },
  );
  await pressThrough(
    creator.page,
    selling.getByTestId("selling-passes-change"),
    "passes-dialog",
    {
      "pass-price-soFar": "20",
      "pass-price-soFarPlusYear": "40",
      "pass-price-forever": "80",
    },
  );
  await pressThrough(
    creator.page,
    selling.getByTestId("selling-subscription-change"),
    "subscription-dialog",
    { "subscription-price": "8" },
  );
  must(
    itemOf(0).price === 4n * D && itemOf(1).price === 6n * D,
    `the Selling card set the prices of the two posts, the chain says ${itemOf(0).price} and ${itemOf(1).price}`,
  );
  must(
    passPrices().join() === [20n * D, 40n * D, 80n * D].join() &&
      monthly() === 8n * D,
    `the Selling card set the passes and the monthly price, the chain says ${passPrices()} and ${monthly()}`,
  );
  step(
    "the creator sets the price of each post, the three passes and the monthly price on the Selling card (the chain holds them)",
    {
      posts: [itemOf(0), itemOf(1)].map((i) => `${dollars(i.price)}`),
      passes: passPrices().map(dollars),
      monthly: dollars(monthly()),
    },
  );
  if (done("creator")) throw new Error("stopped after creator");

  // ===================================================================================================== the helpers of the story
  const {
    everyLock,
    open,
    cardOf,
    lockedCheck,
    playsCheck,
    broken,
    legCannotPlay,
    legCannotLock,
    ownsItem,
    hasAccessNow,
    idHex,
    splitOnChain,
    sheetRows,
    sheetMatchesChain,
    accrualMatches,
    ledger,
    buyThrough,
  } = makeStory({ world, pages, posts, check });

  const subscriptionOf = (who_) => {
    const [paidUntil, maxPrice, renewing] = chain.readAll(
      d.sales,
      "subscriptionOf(bytes32,address)(uint64,uint64,bool)",
      plan,
      who_,
    );
    return {
      paidUntil: Number(paidUntil),
      maxPrice: BigInt(maxPrice),
      renewing: renewing === "true",
    };
  };
  const allowanceOf = (who_) =>
    BigInt(
      chain.read(d.usd, "allowance(address,address)(uint256)", who_, d.sales),
    );
  /** Subscribing through the sheet; plays the second and third posts after. */
  async function buyThroughSubscribe(h, post) {
    const sheet = await openSheet(h.page, cardOf(h, post));
    await sheet.getByTestId("buy-option-subscribe").check();
    const rows = await sheetRows(sheet, 8n * D);
    sheetMatchesChain(rows, 8n * D);
    const approval = (
      await sheet.getByTestId("buy-approval").innerText()
    ).replace(/\s+/g, " ");
    must(
      approval.includes("96"),
      `the sheet says how much it asks the wallet to allow (a year of 8.00), it says: ${approval}`,
    );
    const before = ledger(h.account);
    await confirmSheet(sheet);
    await chain.settle();
    accrualMatches(rows, 8n * D, before, ledger(h.account));
    const sub = subscriptionOf(h.account);
    const now = await chain.now();
    must(
      sub.renewing && sub.maxPrice === 8n * D,
      `the subscription renews, up to 8.00 a month, the chain says ${show(sub)}`,
    );
    must(
      Math.abs(sub.paidUntil - (now + 30 * DAY)) < 600,
      `a month of 30 days was paid, the chain says paid until ${sub.paidUntil}, now ${now}`,
    );
    must(
      allowanceOf(h.account) === 88n * D,
      `the allowance left for the next months is 88.00, it is ${dollars(allowanceOf(h.account))}`,
    );
    await playsCheck(h, post);
    // The other locked cards of the page the subscription was bought on stay locked until the page is read again (the app
    // refreshes only the card it was pressed on), so the third post is watched in a second tab.
    const second = await open("subscriber");
    await playsCheck(second, three);
    return {
      approval,
      paidUntilInDays: Math.round((sub.paidUntil - now) / DAY),
      allowanceLeft: dollars(allowanceOf(h.account)),
    };
  }

  // ===================================================================================================== b: a stranger
  const stranger = await open("stranger");
  await lockedCheck(stranger, one);
  await lockedCheck(stranger, two);
  const refusals = new Set(
    stranger.keyCalls.filter((c) => c.status === 403).map((c) => c.server),
  );
  must(
    refusals.size === 3 && stranger.keyCalls.every((c) => c.status === 403),
    `all three key servers refused the stranger, got ${JSON.stringify(stranger.keyCalls)}`,
  );
  step(
    "a stranger sees both posts locked, with a Buy button, and all three key servers refused them",
    {
      note: (
        await cardOf(stranger, one)
          .getByTestId("post-video-private")
          .innerText()
      ).replace(/\s+/g, " "),
      answers: [
        ...new Set(
          stranger.keyCalls.map((c) => `${c.status} ${c.body.slice(0, 80)}`),
        ),
      ],
    },
  );
  await legCannotLock("stranger locked", "stranger", one);
  if (done("stranger")) throw new Error("stopped after stranger");

  // ===================================================================================================== c: a buyer
  const buyer = await open("buyer");
  await lockedCheck(buyer, one);
  const lied = await broken({ page: { split: "lie" } }, async () => {
    const h = await open("buyer");
    try {
      const sheet = await openSheet(h.page, cardOf(h, one));
      const rows = await sheetRows(sheet, 4n * D);
      return { rows, check: () => sheetMatchesChain(rows, 4n * D) };
    } finally {
      await h.close();
    }
  });
  await leg(
    "a buy sheet that shows a wrong split (the platform's part read as 10%)",
    lied.check,
  );
  const sale0 = await buyThrough(buyer, one, "post:0", 4n * D);
  await leg("a sheet whose split is not what the contract took in", () =>
    accrualMatches(lied.rows, 4n * D, sale0.before, sale0.after),
  );
  must(
    ownsItem(who.buyer, 0) && !ownsItem(who.buyer, 1),
    "the buyer owns post 1 and not post 2 on the chain",
  );
  const play0 = await playsCheck(buyer, one);
  const answered = new Set(
    buyer.keyCalls.filter((c) => c.status === 200).map((c) => c.server),
  );
  must(
    answered.size >= 2,
    `at least two key servers gave the buyer their share, got ${JSON.stringify(buyer.keyCalls)}`,
  );
  step(
    "the buyer reads the sheet (4.00 = 3.80 to the creator + 0.20 to Creaton, as the contract splits it), pays once, and plays the video",
    {
      sheet: Object.fromEntries(
        Object.entries(sale0.rows).map(([k, v]) => [k, dollars(v)]),
      ),
      accrued: {
        creator: dollars(sale0.after.owed - sale0.before.owed),
        creaton: dollars(sale0.after.platform - sale0.before.platform),
      },
      serversThatAnswered: answered.size,
      pressedTryAgain: play0.pressed,
    },
  );
  await legCannotPlay("buyer plays", "buyer", one);
  await lockedCheck(buyer, two);
  step(
    "the buyer is still locked out of the second post, which they did not buy",
  );
  await legCannotLock("buyer locked on the second post", "buyer", two);
  if (done("buyer")) throw new Error("stopped after buyer");

  // ===================================================================================================== d: a gift
  const gifter = await open("gifter");
  await buyThrough(gifter, one, "post:0", 4n * D, { gift: who.recipient });
  must(
    ownsItem(who.recipient, 0) && !ownsItem(who.gifter, 0),
    "the gift belongs to the recipient, not to the gifter",
  );
  const recipient = await open("recipient");
  await playsCheck(recipient, one);
  const gifter2 = await open("gifter");
  await lockedCheck(gifter2, one);
  step(
    "a gift: the gifter pays 4.00 for the first post, the recipient plays it, the gifter does not",
  );
  await legCannotPlay("recipient plays the gift", "recipient", one);
  await legCannotLock("gifter locked", "gifter", one);
  if (done("gift")) throw new Error("stopped after gift");

  // ===================================================================================================== e: the three passes
  const passFar = await open("passFar");
  const passYear = await open("passYear");
  const passForever = await open("passForever");
  const passAt = (who_) =>
    chain
      .readAll(
        d.sales,
        "passOf(bytes32,address)(uint64,uint64,uint64)",
        plan,
        who_,
      )
      .map(Number);
  await buyThrough(passFar, two, "pass:soFar", 20n * D);
  await buyThrough(passYear, two, "pass:soFarPlusYear", 40n * D);
  await buyThrough(passForever, two, "pass:forever", 80n * D);
  must(
    passAt(who.passFar)[0] > 0 &&
      passAt(who.passYear)[1] > 0 &&
      passAt(who.passForever)[2] > 0,
    "each pass was recorded on the chain",
  );
  for (const h of [passFar, passYear, passForever]) await playsCheck(h, two);
  step(
    "three people buy a pass each (everything so far 20.00, and the next 12 months 40.00, for ever 80.00): each pays once, with the fee table matching the contract, and plays the second post",
  );
  await legCannotPlay("pass holder plays", "passYear", two);

  // The creator puts up a third post after the passes were sold, at a price that does not divide evenly (the platform's part rounds down).
  const dust = 3_333_333n;
  const three = await publishPost({
    title: "Harbor film three",
    price: dust,
    hue: 80,
  });
  for (const h of [passFar, passYear, passForever])
    await h.holdLocks(everyLock());
  await playsCheck(passYear, three);
  await playsCheck(passForever, three);
  await lockedCheck(passFar, three);
  step(
    "a post published after the passes: the 12-months pass and the for-ever pass play it, the everything-so-far pass does not",
    {
      passFar: "locked",
    },
  );
  await legCannotPlay("12-months pass plays the later post", "passYear", three);
  await legCannotLock(
    "everything-so-far pass is locked on the later post",
    "passFar",
    three,
  );

  // The buyer buys the third post: the fee table, rounded down for Creaton, is what the contract takes in.
  await buyer.holdLocks(everyLock());
  const sale2 = await buyThrough(buyer, three, "post:2", dust);
  must(
    sale2.rows.Creaton === 166_666n && sale2.rows[CREATOR_ROW] === 3_166_667n,
    `3.333333 splits as 3.166667 and 0.166666, the sheet shows ${dollars(sale2.rows[CREATOR_ROW])} and ${dollars(sale2.rows.Creaton)}`,
  );
  await playsCheck(buyer, three);
  step(
    "a price that does not divide evenly (3.333333): the sheet shows 3.166667 to the creator and 0.166666 to Creaton, which is what the contract took in",
    {
      sheet: Object.fromEntries(
        Object.entries(sale2.rows).map(([k, v]) => [k, dollars(v)]),
      ),
    },
  );
  if (done("passes")) throw new Error("stopped after passes");

  // ===================================================================================================== f: a subscriber
  const subscriber = await open("subscriber");
  const sub0 = await buyThroughSubscribe(subscriber, two);
  step(
    "the subscriber agrees to 8.00 a month once (the sheet says a year, 96.00, is allowed), pays the first month, and plays the second post in this tab and the third in another",
    sub0,
  );
  await legCannotPlay("subscriber plays", "subscriber", two);
  if (done("subscriber")) throw new Error("stopped after subscriber");

  // ===================================================================================================== g: a backer
  const four = await publishPost({
    title: "Harbor film four",
    price: 5n * D,
    flags: 0,
    hue: 300,
  });
  const note = await publishPost({
    title: "Harbor monthly note",
    period: 0,
    hue: 200,
  });
  const joinPot = (name, amount) => {
    chain.send(
      KEYS[name],
      d.usd,
      "approve(address,uint256)",
      pot.treasury,
      String(amount),
    );
    chain.send(
      KEYS[name],
      pot.treasury,
      "join(uint256,uint256,address)",
      String(amount),
      "0",
      who[name],
    );
  };
  joinPot("backer", 100n * D);
  await chain.settle();
  must(
    hasAccessNow(who.backer, idHex(note)),
    "the backer holds shares, so the period's note is open to them on the chain",
  );
  await creator.page.reload();
  await creator.page
    .getByTestId("selling-card")
    .getByTestId("selling-posts")
    .waitFor({ timeout: 30_000 });
  const sellingNow = () => creator.page.getByTestId("selling-card");
  const backerOn = await open("backer");
  await lockedCheck(backerOn, four);
  step(
    "a backer (shares in the pot) is locked out of a post whose switch is off: backing alone buys nothing there",
  );
  await legCannotLock(
    "backer locked while the post's switch is off",
    "backer",
    four,
  );

  await pressThrough(
    creator.page,
    sellingNow().getByTestId("selling-post-edit-3"),
    "edit-post-dialog",
    { "edit-post-backers": true },
  );
  await chain.settle();
  must(
    itemOf(3).flags === 2,
    `the post's switch for backers is on, the chain says flags ${itemOf(3).flags}`,
  );
  const backerFree = await open("backer");
  await playsCheck(backerFree, four);
  must(
    chain.read(
      d.sales,
      "why(address,bytes)(uint8)",
      who.backer,
      idHex(four),
    ) === "5",
    "the contract's reason for the backer is backing",
  );
  step(
    'the creator turns on "Backers watch this free" on the post: the backer plays it without paying',
  );
  await legCannotPlay("backer plays with the switch on", "backer", four);

  await pressThrough(
    creator.page,
    sellingNow().getByTestId("selling-post-edit-3"),
    "edit-post-dialog",
    { "edit-post-backers": false },
  );
  await chain.settle();
  must(itemOf(3).flags === 0, "the switch is off again on the chain");
  const backerOff = await open("backer");
  await lockedCheck(backerOff, four);
  step(
    "the creator turns the switch off again: the backer is locked, as before",
  );
  await legCannotLock(
    "backer locked after the switch is turned off",
    "backer",
    four,
  );

  const monthlyNote = await open("backer");
  await playsCheck(monthlyNote, note);
  step(
    "the monthly note (open to backers by the plan's own rule): the backer plays it",
  );
  await pressThrough(
    creator.page,
    sellingNow().getByTestId("selling-backers-change"),
    "backers-dialog",
  );
  await chain.settle();
  must(
    chain.read(d.sales, "periodBackersFree(bytes32)(bool)", plan) !== "true",
    "the plan's switch for backers is off on the chain",
  );
  const noteOff = await open("backer");
  await lockedCheck(noteOff, note, 45_000, false);
  step(
    'the creator turns off "backers watch monthly posts free" for the plan: the backer is locked out of the monthly note',
  );
  await legCannotLock(
    "backer locked on the monthly note with the plan's switch off",
    "backer",
    note,
  );
  await pressThrough(
    creator.page,
    sellingNow().getByTestId("selling-backers-change"),
    "backers-dialog",
  );
  await chain.settle();
  const noteOn = await open("backer");
  await playsCheck(noteOn, note);
  step("the creator turns it on again: the backer plays the monthly note");
  await legCannotPlay(
    "backer plays the monthly note with the plan's switch on",
    "backer",
    note,
  );
  if (done("backer")) throw new Error("stopped after backer");

  // ===================================================================================================== h: a month on, the keeper, then the lapse
  const sub1 = subscriptionOf(who.subscriber);
  const renewedBy = (before) => () =>
    must(
      subscriptionOf(who.subscriber).paidUntil === before.paidUntil + 30 * DAY,
      `the subscription was renewed for 30 days, it is paid until ${subscriptionOf(who.subscriber).paidUntil} (was ${before.paidUntil})`,
    );
  await chain.advance(28 * DAY);
  await leg(
    "a keeper that never runs: the subscription is not renewed",
    renewedBy(sub1),
  );
  const cursorFile = join(work, "keeper.json");
  const ledgerBefore = ledger(who.subscriber);
  const keeperNonce = () => Number(chain.cast("nonce", who.keeper));
  const run1 = await runKeeper({
    chain,
    sales,
    key: KEYS.keeper,
    cursor: cursorFile,
    args: ["--renew-within", "72"],
  });
  must(
    run1.code === 0 && run1.summary?.renewals?.renewed?.length === 1,
    `the keeper renewed one subscription, it said ${run1.out.slice(0, 400)} ${run1.err.slice(0, 300)}`,
  );
  renewedBy(sub1)();
  await chain.settle();
  const ledgerAfter = ledger(who.subscriber);
  const eight = splitOnChain(8n * D);
  must(
    allowanceOf(who.subscriber) === 80n * D &&
      ledgerBefore.paid - ledgerAfter.paid === 8n * D &&
      ledgerAfter.owed - ledgerBefore.owed === eight.creator &&
      ledgerAfter.platform - ledgerBefore.platform === eight.platform,
    "the renewal took 8.00 once, split as the sheet showed, and used 8.00 of the allowance",
  );
  const nonceBetween = keeperNonce();
  const run2 = await runKeeper({
    chain,
    sales,
    key: KEYS.keeper,
    cursor: cursorFile,
    args: ["--renew-within", "72"],
  });
  must(
    run2.code === 0 &&
      run2.summary?.renewals?.renewed?.length === 0 &&
      keeperNonce() === nonceBetween,
    "a second run sends nothing",
  );
  step(
    "28 days on, the keeper renews the subscription from its own key (30 days added to the paid time, 8.00 taken once, split as the sheet showed); a second run sends nothing",
    {
      renewed: run1.summary.renewals.renewed,
    },
  );

  const library = await pages.person("subscriber", { path: "/portfolio" });
  const libCard = library.page.getByTestId("subscription-card");
  await libCard.waitFor({ timeout: 30_000 });
  must(
    /Renews on/.test(
      await libCard.getByTestId("subscription-line").innerText(),
    ),
    "the library says when the subscription renews",
  );
  await libCard.getByTestId("subscription-cancel").click();
  const cancelDialog = library.page.getByTestId("subscription-cancel-dialog");
  await cancelDialog.getByTestId("pot-dialog-confirm").click();
  await cancelDialog.waitFor({ state: "hidden", timeout: 60_000 });
  await chain.settle();
  const cancelled = subscriptionOf(who.subscriber);
  must(
    !cancelled.renewing && cancelled.paidUntil === sub1.paidUntil + 30 * DAY,
    `cancelling keeps the paid time and stops renewing, the chain says ${show(cancelled)}`,
  );
  await waitFor(
    "the library to say when the subscription ends",
    async () =>
      /Ends on/.test(
        await libCard.getByTestId("subscription-line").innerText(),
      ),
    20_000,
    200,
  );
  step(
    "the subscriber cancels in their library: one confirm, the paid month is kept, nothing renews",
    {
      endsInDays: Math.round((cancelled.paidUntil - (await chain.now())) / DAY),
    },
  );

  const five = await publishPost({
    title: "Harbor film five",
    price: 5n * D,
    hue: 160,
  });
  const liveSub = await open("subscriber");
  await playsCheck(liveSub, five);
  step("a post published during the paid time: the subscriber plays it");
  await leg(
    "a clock that never reaches the lapse: the new post is still open to them",
    () => lockedCheck(liveSub, five, 12_000),
  );

  await chain.advance(cancelled.paidUntil - (await chain.now()) + 3600);
  must(
    !hasAccessNow(who.subscriber, idHex(five)),
    "on the chain the subscriber no longer has access to the post published during the paid time",
  );
  const six = await publishPost({
    title: "Harbor film six",
    price: 6n * D,
    hue: 240,
  });
  const late = await open("subscriber");
  await lockedCheck(late, six);
  await lockedCheck(late, five);
  step(
    "the paid time has passed: a new tab is locked out of a post published after it, and out of the one before it",
    {},
  );
  await legCannotLock("subscriber locked after the lapse", "subscriber", six);

  const fetchesBefore = subscriber.keyCalls.length;
  const stillPlays = () => playsCheck(subscriber, two, 30_000);
  await stillPlays();
  must(
    subscriber.keyCalls.length === fetchesBefore,
    `the old tab played without asking the key servers again (${subscriber.keyCalls.length - fetchesBefore} new requests)`,
  );
  step(
    "the tab the subscriber left open from before still plays the second post: it holds the key it already fetched and asks no one again",
  );
  await leg(
    "a tab that never fetched the key does not play after the lapse",
    () => playsCheck(late, two, 15_000),
  );

  // ===================================================================================================== i: more than a year on
  const farTime = day0 + 400 * DAY;
  await chain.advance(farTime - (await chain.now()));
  const seven = await publishPost({
    title: "Harbor film seven",
    price: 7n * D,
    hue: 330,
  });
  const foreverLater = await open("passForever");
  await playsCheck(foreverLater, seven);
  const yearLater = await open("passYear");
  await lockedCheck(yearLater, seven);
  const farLater = await open("passFar");
  await lockedCheck(farLater, seven);
  const buyerLater = await open("buyer");
  await playsCheck(buyerLater, one);
  step(
    "400 days on, a new post: the for-ever pass plays it, the 12-months pass and the everything-so-far pass do not; the buyer still plays what they bought",
  );
  await legCannotPlay("for-ever pass plays much later", "passForever", seven);
  await legCannotLock("12-months pass is over after a year", "passYear", seven);
} catch (error) {
  if (!String(error).includes("stopped after"))
    problems.push(`the proof stopped: ${error?.stack ?? error}`);
  else console.error(String(error));
} finally {
  const notes = await cleanup();
  report.cleanup = notes;
}
if (REPORT_FILE)
  writeFileSync(
    REPORT_FILE,
    JSON.stringify(
      report,
      (_k, v) => (typeof v === "bigint" ? v.toString() : v),
      2,
    ),
  );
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
  `\nProven: with a real chain and clock, the real contracts, three real key servers (two of three needed), the real renewal keeper and the built web app in a real browser, ${report.steps.length} steps held and ${report.legs.length} legs (each breaks the thing a claim relies on) made the check fail: a stranger is locked out; a buyer, a gift recipient, a pass holder (per scope), a subscriber (renewed by the keeper, then lapsed) and a backer (with each switch on and off) play exactly what they hold; the fee table in the buy sheet is what the contract splits and what it took in; a key already fetched still plays after the lapse and a new post does not.`,
);
