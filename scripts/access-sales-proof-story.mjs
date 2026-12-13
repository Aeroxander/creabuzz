// The helpers both A5 stories use to look at a person's page and the chain: open a person (with the locks their device holds),
// check that a post is locked or plays, break the key servers or the page's node for a leg, and buy through the sheet with the fee
// table checked against the contract before the payment and the contract's intake after it.
import {
  confirmSheet,
  expectLocked,
  expectPlays,
  openSheet,
  ProofCheckFailed,
  splitShown,
} from "./access-sales-proof-pages.mjs";
import { D } from "./access-sales-proof-world.mjs";

/** The sheet's row for the creator's side: sales go into the project's pot unless its runner chose an address, and it says so. */
export const CREATOR_ROW = "The creator's project (into its pot)";

/** Pictures in every video the creator makes: ten seconds at 30 a second (the stored length must say the same). */
export const FRAMES = 300;

/** The dollar's smallest unit as the sheet writes it ("4.00"). */
export const dollars = (raw) => {
  const whole = raw / D;
  const rest = (raw % D).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole}.${rest.padEnd(2, "0")}`;
};

/** JSON for a message, with the big numbers the chain reads written out. */
export const show = (value) =>
  JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v));

/**
 * The helpers for a world that is up (`setUpWorld`) and its pages (`openBrowserWorld`). `posts` is the list of posts made so far
 * (each with the `lock` its buyer's device would hold, and a `title`); `check` is the run's `makeReport()`.
 */
export function makeStory({ world, pages, posts, check }) {
  const { chain, d, plan, keyShim, pageShim } = world;
  const { report, must, leg, noLegs } = check;
  const everyLock = () => posts.map((p) => p.lock);
  const open = (name, extra = {}) =>
    pages.person(name, { locks: everyLock(), ...extra });
  const cardOf = (h, post) => pages.post(h.page, post.title);
  /** What went wrong in the page, for the message of a failed check. */
  const trouble = (h) =>
    ` [page errors: ${JSON.stringify(h.errors.slice(-3))}; failed requests: ${JSON.stringify([...new Set(h.failed)].slice(-3))}; key servers: ${JSON.stringify(h.keyCalls.slice(-3))}]`;
  const chainState = async (h, post) => {
    const latest = await chain.head();
    const safe = Number(
      BigInt(
        (await chain.call("eth_getBlockByNumber", ["safe", false])).number,
      ),
    );
    const at = (tag) =>
      chain.cast(
        "call",
        d.sales,
        "hasAccess(address,bytes)(bool)",
        h.account,
        idHex(post),
        "--block",
        tag,
      );
    return ` [chain: latest ${latest}, safe ${safe}, hasAccess at safe ${at("safe")}, at latest ${at("latest")}, through the key servers' node ${JSON.stringify(keyShim.mode)}]`;
  };
  const lockedCheck = (h, post, timeoutMs = 45_000, buy = true) =>
    expectLocked(h.page, cardOf(h, post), {
      label: `${h.name}: "${post.title}"`,
      timeoutMs,
      buy,
    }).catch((error) => {
      error.message += trouble(h);
      throw error;
    });
  const playsCheck = (h, post, timeoutMs = 90_000) =>
    expectPlays(h.page, cardOf(h, post), {
      label: `${h.name}: "${post.title}"`,
      timeoutMs,
    }).catch(async (error) => {
      // Telling what the chain said is a courtesy: if it fails, the check's own failure still goes out as it was.
      error.message += trouble(h) + (await chainState(h, post).catch(() => ""));
      throw error;
    });
  /** Runs `fn` with the key servers (or the page's node) broken, and puts them right after, whatever happened. */
  async function broken(what, fn) {
    const before = { ...keyShim.mode, split: pageShim.mode.split };
    Object.assign(keyShim.mode, what.keys ?? {});
    Object.assign(pageShim.mode, what.page ?? {});
    try {
      return await fn();
    } finally {
      Object.assign(keyShim.mode, { access: before.access });
      Object.assign(pageShim.mode, { split: before.split });
    }
  }
  /**
   * A leg with a person's page: the page is opened UNDER the break (a player that starts before it would already hold the key),
   * and a page that cannot be opened stops the proof instead of passing for a catch. Only the claim failing counts as caught
   * (`ProofCheckFailed`). Then the break is lifted, the same page is read again, and the claim must hold on it with the full
   * timeout of the story: a video that was only slow, or a page that never loaded, cannot pass for a catch.
   */
  async function pageLeg(name, what, person, extra, check, holds) {
    if (noLegs) {
      report.legs.push({ name, skipped: true });
      return;
    }
    const h = await broken(what, async () => {
      const page = await open(person, extra);
      try {
        await leg(name, () => check(page));
      } catch (error) {
        await page.close().catch(() => {});
        throw error;
      }
      return page;
    });
    try {
      await h.page.reload();
      await holds(h).catch((error) => {
        if (!(error instanceof ProofCheckFailed)) throw error;
        throw new Error(
          `leg "${name}": with the break lifted the same page did not behave either, so the leg proved nothing: ${error.message}`,
        );
      });
    } finally {
      await h.close();
    }
  }
  /** A leg for a claim that somebody can WATCH: the servers refuse everyone, and the check that they play must fail. */
  const legCannotPlay = (name, person, post, extra = {}) =>
    pageLeg(
      `${name}: key servers that refuse everyone`,
      { keys: { access: "no" } },
      person,
      extra,
      (h) => playsCheck(h, post, 15_000),
      (h) => playsCheck(h, post),
    );
  /** A leg for a claim that somebody CANNOT watch: the servers say yes to anyone, and the check that it is locked must fail. */
  const legCannotLock = (name, person, post, extra = {}) =>
    pageLeg(
      `${name}: key servers that say yes to anyone`,
      { keys: { access: "yes" } },
      person,
      extra,
      (h) => lockedCheck(h, post, 15_000),
      (h) => lockedCheck(h, post),
    );
  const balanceOf = (address) =>
    BigInt(chain.read(d.usd, "balanceOf(address)(uint256)", address));
  const owedNow = () =>
    BigInt(chain.read(d.sales, "owedOf(bytes32)(uint256)", plan));
  const platformNow = () =>
    BigInt(chain.read(d.sales, "poolOf(uint8)(uint256)", "0"));
  const splitOnChain = (price) => {
    const [creatorPart, platform, key, storage] = chain
      .readAll(
        d.sales,
        "splitOf(uint256)(uint256,uint256,uint256,uint256)",
        String(price),
      )
      .map(BigInt);
    return { creator: creatorPart, platform, key, storage };
  };
  const ownsItem = (who_, n) =>
    chain.read(
      d.sales,
      "owns(bytes32,address,uint32)(bool)",
      plan,
      who_,
      String(n),
    ) === "true";
  const hasAccessNow = (who_, id) =>
    chain.read(d.sales, "hasAccess(address,bytes)(bool)", who_, id) === "true";
  const idHex = (post) => {
    const [planPart, tail] = post.lock[0].split(":");
    return `0x${planPart}${Number(tail).toString(16).padStart(8, "0")}`;
  };

  /** The sheet shows the creator's part, Creaton's and the total, as the contract splits this price. */
  const sheetRows = async (sheet, price) => {
    const until = Date.now() + 15_000;
    for (;;) {
      const rows = await splitShown(sheet);
      if (rows["You pay"] === price) return rows;
      if (Date.now() > until)
        throw new Error(
          `the sheet never showed the total ${dollars(price)} (it shows ${JSON.stringify(Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, dollars(v)])))})`,
        );
      await sheet.page().waitForTimeout(150);
    }
  };
  const sheetMatchesChain = (rows, price) => {
    const on = splitOnChain(price);
    must(
      rows[CREATOR_ROW] === on.creator &&
        rows.Creaton === on.platform &&
        rows["You pay"] === price,
      `the sheet shows ${dollars(rows[CREATOR_ROW])} to the creator and ${dollars(rows.Creaton)} to Creaton, the contract splits ${dollars(price)} into ${dollars(on.creator)} and ${dollars(on.platform)}`,
    );
  };
  const accrualMatches = (rows, price, before, after) =>
    must(
      after.owed - before.owed === rows[CREATOR_ROW] &&
        after.platform - before.platform === rows.Creaton &&
        before.paid - after.paid === price &&
        rows[CREATOR_ROW] + rows.Creaton === price,
      `the sheet showed ${dollars(rows[CREATOR_ROW])} and ${dollars(rows.Creaton)}; the contract took in ${dollars(after.owed - before.owed)} for the creator and ${dollars(after.platform - before.platform)} for Creaton, and the buyer paid ${dollars(before.paid - after.paid)}`,
    );
  const ledger = (who_) => ({
    owed: owedNow(),
    platform: platformNow(),
    paid: balanceOf(who_),
  });

  /**
   * One purchase through the sheet: opens it on the post's card, chooses the way in, reads the fee table and checks it against
   * the contract BEFORE paying, presses the one confirm, then checks what the contract took in against the table.
   */
  async function buyThrough(
    h,
    post,
    optionId,
    price,
    { gift = null, months = null } = {},
  ) {
    const sheet = await openSheet(h.page, cardOf(h, post));
    if (gift) await sheet.getByTestId("buy-gift-toggle").check();
    await sheet.getByTestId(`buy-option-${optionId}`).check();
    if (gift) await sheet.getByTestId("buy-gift-address").fill(gift);
    if (months)
      await sheet.getByTestId("buy-gift-months").selectOption(String(months));
    const rows = await sheetRows(sheet, price);
    sheetMatchesChain(rows, price);
    const before = ledger(h.account);
    const approval = await sheet
      .getByTestId("buy-approval")
      .innerText()
      .catch(() => "");
    await confirmSheet(sheet);
    await chain.settle();
    const after = ledger(h.account);
    accrualMatches(rows, price, before, after);
    return { rows, before, after, approval };
  }

  return {
    everyLock,
    open,
    cardOf,
    trouble,
    lockedCheck,
    playsCheck,
    broken,
    pageLeg,
    legCannotPlay,
    legCannotLock,
    balanceOf,
    owedNow,
    platformNow,
    splitOnChain,
    ownsItem,
    hasAccessNow,
    idHex,
    sheetRows,
    sheetMatchesChain,
    accrualMatches,
    ledger,
    buyThrough,
  };
}
