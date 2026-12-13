// The "older post" story of scripts/access-sales-composer-proof.mjs (run it with `--story older`): the creator first puts up a
// private video for backers only, the way every private video was made before selling existed (no price, the period key kept in
// their browser), then presses "Sell this post" on it in the built web app. One wallet press (real anvil, the real sales contract,
// the three real key servers) makes the video an item for sale and a NEW post; a fresh address buys the NEW post and plays it,
// while the OLD post stays locked for that same address, with no Buy button. Its legs break the page's node, the key servers and the
// device (one that holds the creator's key) and require each check to fail. The old post is not opened by the key servers at all
// (it opens through the creator's key and their box for backers), so no leg there claims that a key server refused.
// (docs/next-version/LOCK-AND-KEEPER.md, "Built, F2 older-post world proof".)
import { join } from "node:path";

import { openSheet, ProofCheckFailed } from "./access-sales-proof-pages.mjs";
import { dollars, show } from "./access-sales-proof-story.mjs";
import { D, root } from "./access-sales-proof-world.mjs";

/** The short test clip the web app's own browser tests use (real pictures: the composer encodes it in the page). */
const CLIP = join(root, "web/tests/fixtures/clip-720p.webm");
/** The words of the older post, and the words the creator writes for the new one (neither holds the other). */
const OLD_TITLE = "Harbor film, the first cut";
const NEW_TITLE = "Now for sale: the Harbor film cut";
const PRICE = 4n * D;

/**
 * Runs the older-post story in a world that is up. `world`, `relay`, `store` and `pages` come from the setup modules, `story`
 * from `makeStory`, `check` from `makeReport`; `done(stage)` says whether the run was asked to stop after that stage (stages:
 * "older" the old post is up, "sold" the sale is made, "bought" the buyer has bought). Throws a plain error with "stopped after"
 * in it to stop early.
 */
export async function olderStory({ world, relay, store, story, check, done }) {
  const { chain, d, who, creatorNostr, plan, planHex } = world;
  const { step, must, leg } = check;
  const { open, lockedCheck, playsCheck, broken, buyThrough, ledger } = story;

  const creatorPosts = () =>
    relay.events.filter((e) => e.kind === 1 && e.pubkey === creatorNostr);
  const itemCount = () =>
    Number(chain.read(d.sales, "itemCount(bytes32)(uint32)", plan));
  const keptKey = (h) =>
    h.page.evaluate(
      (name) => window.localStorage.getItem(name),
      `creaton.private-video.keys.${creatorNostr}`,
    );
  /** The older post, as the cards find it (a period lock: nothing for sale, nothing on the chain). */
  const oldPost = { title: OLD_TITLE, lock: [null, null], n: -1 };
  /** The new post is item 0 of the project; its lock is found by the chain's word. */
  const post = {
    title: NEW_TITLE,
    n: 0,
    price: PRICE,
    lock: [`${planHex}:${0x8000_0000}`, null],
  };
  /** The old post is locked for this person, with NO Buy button (nothing is for sale there), and no picture shows. */
  const oldStaysLocked = async (h, timeoutMs = 45_000, which = oldPost) => {
    await lockedCheck(h, which, timeoutMs, false);
    const card = story.cardOf(h, which);
    if ((await card.getByTestId("post-video-buy").count()) !== 0)
      throw new ProofCheckFailed(
        `${h.name}: the older post offers a Buy button, but nothing is for sale there`,
      );
    if ((await card.getByTestId("post-video-sell").count()) !== 0)
      throw new ProofCheckFailed(
        `${h.name}: the older post offers "Sell this post" to somebody who is not its creator`,
      );
  };

  // ===================================================================================================== a: the older post
  const creator = await open("creator");
  const composer = creator.page.getByTestId("social-composer");
  await composer
    .getByRole("button", { name: "Add a video" })
    .waitFor({ timeout: 60_000 });
  await composer.getByTestId("social-composer-input").fill(OLD_TITLE);
  await composer.getByTestId("social-composer-private").check();
  await composer
    .getByTestId("social-composer-private-opening")
    .selectOption("0");
  must(
    (await composer.getByTestId("social-composer-sale-price").inputValue()) ===
      "",
    "the composer's price field starts empty: this is an ordinary private video",
  );
  const chooser = creator.page.waitForEvent("filechooser");
  await composer.getByRole("button", { name: "Add a video" }).click();
  await (await chooser).setFiles(CLIP);
  await composer
    .getByTestId("social-composer-video-status")
    .filter({ hasText: "Your private video is ready." })
    .waitFor({ timeout: 240_000 });
  await composer.getByTestId("social-composer-submit").click();
  const start = Date.now();
  while (creatorPosts().length === 0) {
    if (Date.now() - start > 180_000)
      throw new Error(
        `the older post did not go out within 3 minutes; the composer says: ${(await composer.innerText()).replace(/\s+/g, " ").slice(0, 400)}; page errors: ${JSON.stringify(creator.errors.slice(-3))}`,
      );
    await creator.page.waitForTimeout(500);
  }
  await chain.settle();
  const olderEvent = creatorPosts()[0];
  must(
    itemCount() === 0 &&
      (await creator.page.evaluate(() => window.__sent.length)) === 0,
    "the older post is not for sale and nothing was asked of the wallet",
  );
  must(
    (await keptKey(creator)) !== null,
    "the creator's browser kept the post's key (the period key) in its locked file",
  );
  must(
    creator.keyCalls.length === 0,
    `the key servers were asked for no share while the creator posted (${creator.keyCalls.length} requests)`,
  );
  step(
    "the creator posts an older private video for backers only: no price, no wallet press, nothing for sale, and their browser holds the key",
    { post: olderEvent.id.slice(0, 12) },
  );
  if (done("older")) throw new Error("stopped after older");

  // ===================================================================================================== b: Sell this post
  // The older post is found in the creator's posts after a reload; their own key plays it (no key server, no wallet).
  await creator.page.reload();
  const playedOwn = await playsCheck(creator, oldPost, 120_000);
  must(
    creator.keyCalls.length === 0,
    "the creator's page played their older post from the key kept in the browser, with no key-server request",
  );
  step("the creator reloads and watches their older post from the kept key", {
    frames: playedOwn.frames,
  });
  const oldCard = story.cardOf(creator, oldPost);
  const sell = oldCard.getByTestId("post-video-sell");
  await sell.waitFor({ timeout: 60_000 });
  must(
    (await sell.innerText()).trim() === "Sell this post",
    "the older post offers `Sell this post`",
  );
  must(
    (await creator.page.evaluate(() => window.__sent.length)) === 0,
    "nothing is asked of the wallet before the sheet",
  );

  /** The sheet's table of where the money goes, as text; the contract's split of `PRICE` must be in it. */
  const tableOf = async (target) => {
    await target
      .getByTestId("sell-older-sale-split")
      .waitFor({ timeout: 30_000 })
      .catch(() => {
        throw new ProofCheckFailed("the sheet showed no table of the split");
      });
    return (
      await target.getByTestId("sell-older-sale-split").innerText()
    ).replace(/\s+/g, " ");
  };
  const splitMatches = (text) => {
    const on = story.splitOnChain(PRICE);
    must(
      text.includes(dollars(PRICE)) &&
        text.includes(dollars(on.creator)) &&
        text.includes(dollars(on.platform)),
      `the sheet's table shows "${text}", the contract splits ${dollars(PRICE)} into ${dollars(on.creator)} and ${dollars(on.platform)}`,
    );
  };
  // A page whose node reads a wrong split (the platform's part as 10%) shows a table that does not match the contract.
  const lied = await broken({ page: { split: "lie" } }, async () => {
    await creator.page.reload();
    await sell.waitFor({ timeout: 120_000 });
    await sell.click();
    const lyingSheet = creator.page.getByTestId("sell-older-sheet");
    await lyingSheet.waitFor({ timeout: 30_000 });
    await lyingSheet
      .getByTestId("sell-older-sale-price")
      .fill(dollars(PRICE).replace(/\.00$/, ""));
    const text = await tableOf(lyingSheet).catch(() => "");
    await lyingSheet.getByTestId("sell-older-close").click();
    await lyingSheet.waitFor({ state: "detached", timeout: 15_000 });
    return text;
  });
  await leg("a sale sheet that shows a wrong split", () => splitMatches(lied));
  // The break is lifted: the same page is read again and the real sale goes through it.
  await creator.page.reload();
  await sell.waitFor({ timeout: 120_000 });
  const filesBefore = new Set(store.files.keys());
  const eventsBefore = new Set(relay.events.map((e) => e.id));
  await sell.click();
  const sheet = creator.page.getByTestId("sell-older-sheet");
  await sheet.waitFor({ timeout: 30_000 });
  const priceBox = sheet.getByTestId("sell-older-sale-price");
  await priceBox.fill(dollars(PRICE).replace(/\.00$/, ""));
  const table = await tableOf(sheet);
  splitMatches(table);
  must(itemCount() === 0, "nothing is for sale before the press");

  await sheet.getByTestId("sell-older-start").click();
  await sheet.getByTestId("sell-older-sold").waitFor({ timeout: 180_000 });
  await chain.settle();
  const sent = await creator.page.evaluate(() => window.__sent);
  must(
    sent.length === 1,
    `one press of the wallet, the page sent ${sent.length}`,
  );
  const tx = await chain.call("eth_getTransactionByHash", [sent[0]]);
  const call = world.H.decodeCall(world.H.ACCESS_SALES_ABI, tx.input);
  must(
    tx.to.toLowerCase() === world.sales && call?.name === "publishItem",
    `the one press was publishItem on the sales contract, it was ${call?.name} to ${tx.to}`,
  );
  must(
    Number(call.args[1]) === post.n && BigInt(call.args[2]) === PRICE,
    `the press names item ${call.args[1]} at ${call.args[2]}, expected item 0 at ${PRICE}`,
  );
  must(itemCount() === 1, `the chain holds one item, it says ${itemCount()}`);
  const [lockHash, listHash] = chain.readAll(
    d.sales,
    "lockOf(bytes32,uint32)(bytes32,bytes32)",
    plan,
    "0",
  );
  const added = [...store.files.keys()].filter(
    (hash) => !filesBefore.has(hash),
  );
  must(
    show(added.sort()) === show([lockHash.slice(2), listHash.slice(2)].sort()),
    `the video was not uploaded again: only the new list and the lock are new on the server, new files are ${show(added)}`,
  );
  must(
    creator.keyCalls.length === 0,
    `the key servers were asked for no share during the sale (${creator.keyCalls.length} requests)`,
  );
  const olderListHash = olderEvent.tags
    .find((tag) => tag[0] === "imeta")
    ?.find((value) => value.startsWith("x "))
    ?.slice(2);
  must(
    `0x${olderListHash}` !== listHash,
    "the sale made a new list (the older post's own list is untouched)",
  );
  step(
    "the creator presses Sell this post, types a price and sees the split before paying, presses the wallet once: publishItem on the real contract, no video uploaded again, only the new list and the lock",
    {
      table: table.slice(0, 160),
      sent: sent.length,
      item: Number(call.args[1]),
      price: dollars(PRICE),
      newFiles: added.length,
    },
  );

  const box = sheet.getByTestId("sell-older-composer-input");
  must(
    (await box.inputValue()) === OLD_TITLE,
    "the sheet's composer holds the old words",
  );
  await box.fill(NEW_TITLE);
  await sheet.getByTestId("sell-older-composer-finish-post").click();
  const afterSale = Date.now();
  while (creatorPosts().length < 2) {
    if (Date.now() - afterSale > 120_000)
      throw new Error(
        `the new post did not go out within 2 minutes; the sheet says: ${(await sheet.innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 400)}`,
      );
    await creator.page.waitForTimeout(500);
  }
  await sheet.waitFor({ state: "detached", timeout: 30_000 });
  const posts = creatorPosts();
  must(
    JSON.stringify(posts.find((p) => p.id === olderEvent.id)) ===
      JSON.stringify(olderEvent),
    "the older post is exactly as it was",
  );
  const fresh = posts.find((p) => p.id !== olderEvent.id);
  const freshList = fresh.tags
    .find((tag) => tag[0] === "imeta")
    ?.find((value) => value.startsWith("x "))
    ?.slice(2);
  must(
    fresh.content.includes(NEW_TITLE) && `0x${freshList}` === listHash,
    `the new post carries the new words and names the list the chain names (${freshList} against ${listHash})`,
  );
  const newEvents = relay.events.filter((e) => !eventsBefore.has(e.id));
  must(
    newEvents.length === 1 && newEvents[0].id === fresh.id,
    `the only new thing on the community server is the new post (no box, no record for the old one), new events: ${show(newEvents.map((e) => [e.kind, e.id.slice(0, 8)]))}`,
  );
  must(
    (await creator.page.evaluate(() => window.__sent.length)) === 1,
    "still one wallet press in all",
  );
  step(
    "Finish posting makes the NEW post, naming the list the chain holds; the older post is byte for byte as it was",
  );
  if (done("sold")) throw new Error("stopped after sold");

  // ===================================================================================================== c: a fresh buyer
  const buyer = await open("buyer");
  must(
    (await buyer.page.evaluate(
      (name) => window.localStorage.getItem(name),
      `creaton.access.headers.${buyer.account}`,
    )) === null,
    "the buyer's device holds no lock before buying",
  );
  must(
    buyer.account !== who.creator && story.ownsItem(buyer.account, 0) === false,
    "the buyer is a different address from the creator and owns nothing",
  );
  await lockedCheck(buyer, post);
  await oldStaysLocked(buyer);
  must(
    buyer.keyCalls.length === 0,
    `the fresh buyer's page asked a key server before buying, got ${show(buyer.keyCalls)}`,
  );
  step(
    "a fresh address sees the NEW post locked with a Buy button, and the OLD post locked with none (a check for a missing Buy button fails on the new post, which has one); the page asked no key server",
  );
  await leg(
    "the check that a post offers no Buy button, pointed at the post that is for sale",
    () => oldStaysLocked(buyer, 15_000, post),
  );
  const lyingSheet = await broken({ page: { split: "lie" } }, async () => {
    const h = await open("buyer");
    try {
      const lying = await openSheet(h.page, story.cardOf(h, post));
      const rows = await story.sheetRows(lying, PRICE);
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
    "the buyer owns the new post on the chain",
  );
  const played = await playsCheck(buyer, post);
  const answered = new Set(
    buyer.keyCalls.filter((c) => c.status === 200).map((c) => c.server),
  );
  must(
    answered.size >= 2,
    `at least two key servers gave the buyer their share, got ${show(buyer.keyCalls)}`,
  );
  step(
    "the fresh buyer reads the sheet (the contract's split), pays once, and plays the NEW post: two of three key servers gave their share",
    {
      sheet: Object.fromEntries(
        Object.entries(sale.rows).map(([k, v]) => [k, dollars(v)]),
      ),
      serversThatAnswered: answered.size,
      pressedTryAgain: played.pressed,
      balance: dollars(ledger(buyer.account).paid),
    },
  );
  await story.legCannotPlay("buyer plays the new post", "buyer", post);

  // ===================================================================================================== d: the old post stays locked
  // What the buyer owns is item 0: it opens the list that names item 0's key. The older post is still sealed under a period key
  // only backers are given, so the same address that now plays the new post still gets nothing there.
  await oldStaysLocked(buyer);
  step(
    "after buying, the same address still finds the OLD post locked, with no Buy button and no picture",
  );
  // Nothing the key servers say can change that: a private video of the old kind opens through the creator's own key and the box
  // they publish for backers, so the buyer's page never asks a key server about the old post (the log of key requests shows it).
  // The breaks that CAN open it: a device that holds the creator's key for it (a copy of the creator's key file, under the
  // creator's own account on a device that did not make it), and a check that a post offers no Buy is pointed at a post that does.
  const keyFile = await keptKey(creator);
  const keyName = `creaton.private-video.keys.${creatorNostr}`;
  await leg(
    "a device that holds the creator's key for the old post (a copy of the creator's key file)",
    async () => {
      const h = await open("buyer", { nsec: world.creatorNsec });
      try {
        await h.page.evaluate(
          ([name, value]) => window.localStorage.setItem(name, value),
          [keyName, keyFile],
        );
        await h.page.reload();
        await oldStaysLocked(h, 15_000);
      } finally {
        await h.close();
      }
    },
  );
  // The leg is not vacuous: the same kind of device WITHOUT the key finds the old post locked, as the claim says.
  if (!check.noLegs) {
    const h = await open("buyer", { nsec: world.creatorNsec });
    try {
      await h.page.evaluate(
        (name) => window.localStorage.removeItem(name),
        keyName,
      );
      await h.page.reload();
      await h.page
        .getByTestId("social-post")
        .filter({ hasText: OLD_TITLE })
        .getByTestId("post-video-private")
        .waitFor({ timeout: 45_000 });
    } finally {
      await h.close();
    }
  }
  step(
    "the old post is shut by the creator's key, not by the sale: a device that holds that key plays it (the leg), the same device without it finds it locked",
  );
  if (done("bought")) throw new Error("stopped after bought");

  // ===================================================================================================== e: the creator's own new post
  const keyCallsBefore = creator.keyCalls.length;
  await creator.page.reload();
  await playsCheck(creator, post, 120_000);
  must(
    creator.keyCalls.length === keyCallsBefore &&
      (await creator.page.evaluate(() => window.__sent.length)) === 0,
    "the creator's reloaded page played the new post with no key-server request and no wallet press",
  );
  step(
    "the creator reloads and watches the NEW post from the item key kept in the browser: no purchase, no wallet, no key server",
  );
}
