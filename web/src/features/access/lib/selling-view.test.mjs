// The Selling card's view model: price fields, the table of where the money goes (held to the shared split vectors), the
// edit-a-post, passes, monthly price and payout forms, the rule of a project run by two people, earnings and the changes that
// wait. Run with: node --experimental-strip-types --test src/features/access/lib/selling-view.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  earningsView,
  feeTable,
  splitChangeNote,
  forSaleLine,
  itemRank,
  passesChangeOf,
  passesDraftOf,
  payoutChangeOf,
  payoutDraftOf,
  pendingRows,
  postChangeOf,
  postDraftOf,
  postRows,
  priceRank,
  routeOf,
  subscriptionChangeOf,
  typedPrice,
  waits,
} from "./selling-view.ts";

const D = 1_000_000n;
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ZERO = addr(0);
const LAUNCH = { platformBps: 500, keyBps: 0, storageBps: 0 };
const TARGET = { platformBps: 500, keyBps: 200, storageBps: 300 };
const POT = { kind: "pot" };

const item = (over = {}) => ({
  number: 2,
  publishedAt: 1_700_000_000,
  price: 4n * D,
  free: false,
  backersFree: false,
  notForSale: false,
  ...over,
});

// --- Prices typed ------------------------------------------------------------------------------------------------------------

test("a price is from 0.10 to 1,000,000 dollars; empty is nothing only where the field may be empty", () => {
  assert.deepEqual(typedPrice("4", false), { ok: true, price: 4n * D });
  assert.deepEqual(typedPrice("0.10", false), { ok: true, price: 100_000n });
  assert.deepEqual(typedPrice("1,000,000", false), {
    ok: true,
    price: 1_000_000n * D,
  });
  assert.deepEqual(typedPrice("", true), { ok: true, price: 0n });
  assert.deepEqual(typedPrice("   ", true), { ok: true, price: 0n });
  for (const bad of ["", "0.09", "0", "abc", "-1", "4.0000001", "1,0"])
    assert.equal(typedPrice(bad, false).ok, false, `"${bad}" is refused`);
  assert.equal(typedPrice("1000000.000001", true).ok, false);
  assert.match(typedPrice("0.09", false).problem, /at least 0\.10/);
});

// --- The rule of two people ------------------------------------------------------------------------------------------------------

test("an item's rank is the contract's: free 0, a price its price, not for sale the top", () => {
  assert.equal(itemRank(4n * D, 0), 4n * D);
  assert.equal(itemRank(4n * D, 2), 4n * D, "backers free is not part of it");
  assert.equal(itemRank(4n * D, 1), 0n);
  assert.equal(itemRank(4n * D, 3), 0n, "free outranks not for sale");
  assert.ok(itemRank(4n * D, 4) > itemRank(1_000_000n * D, 0));
  assert.equal(itemRank(0n, 0), itemRank(4n * D, 4));
  assert.equal(priceRank(0n), itemRank(0n, 0));
  assert.equal(priceRank(5n), 5n);
});

test("only one of two people waits, and only when the change gives more away", () => {
  assert.equal(waits("signer", 4n * D, 3n * D), true);
  assert.equal(waits("signer", 4n * D, 4n * D), false);
  assert.equal(waits("signer", 4n * D, 5n * D), false);
  assert.equal(waits("alone", 4n * D, 3n * D), false);
  assert.equal(waits("alone", 4n * D, 0n), false);
});

// --- The table -------------------------------------------------------------------------------------------------------------------

test("at launch the table has the viewer, the pot and Creaton, and no part nobody can receive", () => {
  const table = feeTable({
    what: "a post",
    rows: [{ label: "Post 3", price: 4n * D }],
    split: LAUNCH,
    route: POT,
  });
  assert.deepEqual(table.head, [
    "Sale",
    "Viewer pays",
    "Your project's pot",
    "Creaton",
  ]);
  assert.deepEqual(table.rows, [
    { label: "Post 3", cells: ["4.00", "3.80", "0.20"] },
  ]);
  assert.match(table.caption, /a post/);
});

test("GUARD: a split change that waits is said under the table, with the day and what this price pays then against now; none waiting says nothing", () => {
  const waiting = {
    current: LAUNCH,
    pending: { platformBps: 1000, keyBps: 0, storageBps: 0 },
    pendingAt: Date.UTC(2031, 0, 15, 12) / 1000,
  };
  assert.equal(
    splitChangeNote(waiting, 4n * D),
    "The shares of a sale change on 15 Jan. Sales after that day pay you 3.60 dollars instead of 3.80 for this price.",
  );
  assert.equal(
    splitChangeNote({ ...waiting, pending: LAUNCH, pendingAt: 0 }, 4n * D),
    null,
  );
});

test("with every part set the table has a column for each, and the address route names the address", () => {
  const table = feeTable({
    what: "passes",
    rows: [{ label: "Forever", price: 40n * D }],
    split: TARGET,
    route: { kind: "address", address: addr(0xab12cd) },
  });
  assert.deepEqual(table.head, [
    "Sale",
    "Viewer pays",
    "Your address 0x0000…12cd",
    "Creaton",
    "People who keep the keys safe",
    "People who store the video",
  ]);
  assert.deepEqual(table.rows[0].cells, [
    "40.00",
    "36.00",
    "2.00",
    "0.80",
    "1.20",
  ]);
});

test("a price of nothing has no row, and no price at all has no table", () => {
  assert.equal(
    feeTable({
      what: "x",
      rows: [{ label: "a", price: 0n }],
      split: LAUNCH,
      route: POT,
    }),
    null,
  );
  const table = feeTable({
    what: "x",
    rows: [
      { label: "a", price: 0n },
      { label: "b", price: 8n * D },
    ],
    split: LAUNCH,
    route: POT,
  });
  assert.deepEqual(
    table.rows.map((r) => r.label),
    ["b"],
  );
});

const VECTORS = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL(
        "../../../../../packages/creaton-core/test-fixtures/access-split.json",
        import.meta.url,
      ),
    ),
    "utf8",
  ),
);

test("the table divides every shared vector as the contract does, dust to the creator", () => {
  let seen = 0;
  for (const split of VECTORS.splits) {
    for (const v of split.vectors) {
      const table = feeTable({
        what: "x",
        rows: [{ label: "v", price: BigInt(v.price) }],
        split: {
          platformBps: split.platformBps,
          keyBps: split.keyBps,
          storageBps: split.storageBps,
        },
        route: POT,
      });
      const cells = table.rows[0].cells;
      // The cells are the price, the creator side, then each part with a share, as exact amounts.
      const exact = (text) => {
        const [whole, frac = ""] = text.replace(/,/g, "").split(".");
        return BigInt(whole) * D + BigInt(frac.padEnd(6, "0"));
      };
      assert.equal(exact(cells[0]), BigInt(v.price));
      assert.equal(
        exact(cells[1]),
        BigInt(v.creator),
        `${split.name} ${v.price} creator`,
      );
      let i = 2;
      if (split.platformBps > 0)
        assert.equal(exact(cells[i++]), BigInt(v.platform));
      if (split.keyBps > 0) assert.equal(exact(cells[i++]), BigInt(v.key));
      if (split.storageBps > 0)
        assert.equal(exact(cells[i++]), BigInt(v.storage));
      seen += 1;
    }
  }
  assert.ok(seen >= 5, "the shared vectors were read");
});

// --- Posts -----------------------------------------------------------------------------------------------------------------------

test("a post's draft shows how it is sold now", () => {
  assert.deepEqual(postDraftOf(item()), {
    mode: "price",
    price: "4.00",
    backersFree: false,
  });
  assert.equal(postDraftOf(item({ free: true })).mode, "free");
  assert.equal(postDraftOf(item({ notForSale: true })).mode, "closed");
  assert.deepEqual(postDraftOf(item({ price: 0n, backersFree: true })), {
    mode: "closed",
    price: "",
    backersFree: true,
  });
});

test("a draft writes the price and flags the contract takes, and says when nothing changed", () => {
  const same = postChangeOf(postDraftOf(item()), item(), "alone");
  assert.equal(same.ok && same.same, true);
  const lower = postChangeOf(
    { mode: "price", price: "3", backersFree: true },
    item(),
    "alone",
  );
  assert.deepEqual(
    [lower.price, lower.flags, lower.same, lower.waits],
    [3n * D, 2, false, false],
  );
  const free = postChangeOf(
    { mode: "free", price: "9", backersFree: false },
    item(),
    "alone",
  );
  assert.deepEqual(
    [free.price, free.flags],
    [4n * D, 1],
    "free keeps the price it has",
  );
  const closed = postChangeOf(
    { mode: "closed", price: "", backersFree: true },
    item(),
    "alone",
  );
  assert.deepEqual([closed.price, closed.flags], [4n * D, 6]);
});

test("a wrong price is a sentence, not a call", () => {
  const bad = postChangeOf(
    { mode: "price", price: "0.05", backersFree: false },
    item(),
    "alone",
  );
  assert.equal(bad.ok, false);
  assert.match(bad.problem, /0\.10/);
  const empty = postChangeOf(
    { mode: "price", price: "", backersFree: false },
    item(),
    "alone",
  );
  assert.equal(empty.ok, false);
});

test("for two people a lower price, Free or opening a closed post waits; a higher price, closing and the backers switch do not", () => {
  const signer = (draft, it = item()) =>
    postChangeOf(draft, it, "signer").waits;
  assert.equal(signer({ mode: "price", price: "3", backersFree: false }), true);
  assert.equal(signer({ mode: "free", price: "", backersFree: false }), true);
  assert.equal(
    signer(
      { mode: "price", price: "2", backersFree: false },
      item({ notForSale: true }),
    ),
    true,
    "opening a post that was not for sale",
  );
  assert.equal(
    signer({ mode: "price", price: "5", backersFree: false }),
    false,
  );
  assert.equal(
    signer({ mode: "closed", price: "", backersFree: false }),
    false,
  );
  assert.equal(signer({ mode: "price", price: "4", backersFree: true }), false);
});

test("the post rows say the price in words, the date and whether backers watch free", () => {
  const rows = postRows([
    item({ number: 4, backersFree: true }),
    item({ number: 3, free: true }),
    item({ number: 0, price: 0n }),
  ]);
  assert.equal(rows[0].name, "Post 5");
  assert.equal(rows[0].price, "4.00 dollars");
  assert.equal(rows[0].backers, "Backers watch free");
  assert.equal(rows[1].price, "Free for everyone");
  assert.equal(rows[1].backers, "Backers pay too");
  assert.equal(rows[2].price, "Not sold on its own");
  assert.match(rows[0].putUp, /^Put up \d{1,2} \w{3}$/);
});

test("the line over the post list counts the posts for sale now: a price, not free, not closed; and says when the list is cut", () => {
  const items = [
    item({ number: 4 }),
    item({ number: 3, free: true }),
    item({ number: 2, price: 0n }),
    item({ number: 1, notForSale: true }),
    item({ number: 0, backersFree: true }),
  ];
  assert.equal(forSaleLine(items, 5), "For sale now: 2 of 5 posts.");
  assert.equal(forSaleLine([item()], 1), "For sale now: 1 of 1 post.");
  assert.equal(
    forSaleLine(items, 45),
    "For sale now: 2 of the newest 5 posts.",
  );
  assert.equal(forSaleLine([], 0), null, "no post put up: the list says so");
});

// --- Passes and the monthly price -------------------------------------------------------------------------------------------------

const PASSES = { soFar: 4n * D, soFarPlusYear: 0n, forever: 40n * D };

test("the passes draft shows the prices now, and empty means not offered", () => {
  assert.deepEqual(passesDraftOf(PASSES), {
    soFar: "4.00",
    soFarPlusYear: "",
    forever: "40.00",
  });
  const change = passesChangeOf(
    { soFar: "4.00", soFarPlusYear: "", forever: "40.00" },
    PASSES,
    "alone",
  );
  assert.equal(change.ok && change.same, true);
  assert.deepEqual(change.prices, PASSES);
});

test("every wrong pass field is named, and nothing is written until all are right", () => {
  const change = passesChangeOf(
    { soFar: "0.01", soFarPlusYear: "", forever: "x" },
    PASSES,
    "alone",
  );
  assert.equal(change.ok, false);
  assert.deepEqual(Object.keys(change.problems).sort(), ["forever", "soFar"]);
});

test("for two people a lower pass price, or a new pass, waits; a higher price or switching one off does not", () => {
  const draft = (over) => ({
    soFar: "4.00",
    soFarPlusYear: "",
    forever: "40.00",
    ...over,
  });
  const waitsFor = (over) =>
    passesChangeOf(draft(over), PASSES, "signer").waits;
  assert.equal(waitsFor({ soFar: "3" }), true);
  assert.equal(waitsFor({ soFarPlusYear: "20" }), true, "a new offer");
  assert.equal(waitsFor({ soFar: "5" }), false);
  assert.equal(waitsFor({ forever: "" }), false, "switching it off");
  assert.equal(
    passesChangeOf(draft({ soFar: "3" }), PASSES, "alone").waits,
    false,
  );
});

test("a monthly price above the one in force is a rise that waits; a lower one is at once", () => {
  const terms = { price: 8n * D, pending: 0n, pendingAt: 0 };
  const rise = subscriptionChangeOf("10", terms, "alone");
  assert.deepEqual(
    [rise.price, rise.rise, rise.replacesRise, rise.waits],
    [10n * D, true, null, false],
  );
  const fall = subscriptionChangeOf("6", terms, "alone");
  assert.deepEqual([fall.rise, fall.waits], [false, false]);
  assert.equal(subscriptionChangeOf("8", terms, "alone").same, true);
  assert.equal(subscriptionChangeOf("", terms, "alone").price, 0n);
  assert.equal(subscriptionChangeOf("0.01", terms, "alone").ok, false);
});

test("the first monthly price is no rise, and a waiting rise is replaced by a higher price and cancelled by the price in force", () => {
  assert.equal(
    subscriptionChangeOf("8", { price: 0n, pending: 0n, pendingAt: 0 }, "alone")
      .rise,
    false,
  );
  const waiting = { price: 8n * D, pending: 10n * D, pendingAt: 1_800_000_000 };
  assert.equal(
    subscriptionChangeOf("12", waiting, "alone").replacesRise,
    "replaces",
  );
  assert.equal(
    subscriptionChangeOf("8", waiting, "alone").replacesRise,
    "cancels",
  );
  assert.equal(
    subscriptionChangeOf("8", waiting, "alone").same,
    false,
    "it still writes: it cancels the rise",
  );
});

test("for two people a lower monthly price, or a first one, waits", () => {
  const terms = { price: 8n * D, pending: 0n, pendingAt: 0 };
  assert.equal(subscriptionChangeOf("6", terms, "signer").waits, true);
  assert.equal(
    subscriptionChangeOf("8", { ...terms, price: 0n }, "signer").waits,
    true,
  );
  assert.equal(subscriptionChangeOf("9", terms, "signer").waits, false);
  assert.equal(subscriptionChangeOf("", terms, "signer").waits, false);
});

// --- Where sales money goes ---------------------------------------------------------------------------------------------------------

test("the route is the address only while it still counts", () => {
  const e = (to, counts) => ({
    owed: 0n,
    payout: { to, setBy: addr(1), counts },
    pending: null,
  });
  assert.deepEqual(routeOf(e(ZERO, false)), { route: POT, stale: false });
  assert.deepEqual(routeOf(e(addr(9), true)), {
    route: { kind: "address", address: addr(9) },
    stale: false,
  });
  assert.deepEqual(routeOf(e(addr(9), false)), { route: POT, stale: true });
});

test("the payout draft proposes the pot or a real address, never the contract or the dollar", () => {
  const now = { route: POT, pending: false };
  assert.deepEqual(payoutChangeOf(payoutDraftOf(POT), now, []), {
    ok: true,
    to: null,
    same: true,
  });
  const to = addr(0xbeef);
  assert.deepEqual(
    payoutChangeOf(
      {
        route: "address",
        address: ` ${to.toUpperCase().replace("0X", "0x")} `,
      },
      now,
      [],
    ),
    { ok: true, to, same: false },
  );
  assert.equal(
    payoutChangeOf({ route: "address", address: "0x12" }, now, []).ok,
    false,
  );
  assert.equal(
    payoutChangeOf({ route: "address", address: ZERO }, now, []).ok,
    false,
  );
  assert.equal(
    payoutChangeOf({ route: "address", address: to }, now, [to]).ok,
    false,
    "the contract or the dollar",
  );
  assert.equal(
    payoutChangeOf({ route: "address", address: to }, now, [null, addr(7)]).ok,
    true,
  );
});

test("choosing what is already chosen is no change, unless another change waits to be replaced", () => {
  const route = { kind: "address", address: addr(0xbeef) };
  assert.equal(
    payoutChangeOf(payoutDraftOf(route), { route, pending: false }, []).same,
    true,
  );
  assert.equal(
    payoutChangeOf(payoutDraftOf(route), { route, pending: true }, []).same,
    false,
  );
  assert.equal(
    payoutChangeOf(payoutDraftOf(POT), { route: POT, pending: true }, []).same,
    false,
  );
});

// --- Earnings --------------------------------------------------------------------------------------------------------------------------

const earned = (owed, to = ZERO, counts = false) => ({
  owed,
  payout: { to, setBy: addr(1), counts },
  pending: null,
});

test("send now says why it cannot: nothing earned, under a dollar for the pot, a pot nobody backs", () => {
  assert.equal(earningsView(earned(0n), true).send.ok, false);
  assert.match(
    earningsView(earned(0n), true).send.reason,
    /Nothing has been earned/,
  );
  const small = earningsView(earned(999_999n), true);
  assert.equal(small.send.ok, false);
  assert.match(small.send.reason, /at least 1\.00 dollars/);
  assert.equal(earningsView(earned(1_000_000n), true).send.ok, true);
  const none = earningsView(earned(5n * D), false);
  assert.equal(none.send.ok, false);
  assert.match(none.send.reason, /no backers/);
  assert.equal(
    earningsView(earned(5n * D), null).send.ok,
    true,
    "an unknown count is the chain's to refuse",
  );
});

test("an address takes any amount above nothing, and no backers does not stop it", () => {
  const view = earningsView(earned(5n, addr(9), true), false);
  assert.equal(view.send.ok, true);
  assert.match(view.where, /address 0x/);
  assert.equal(view.note, null);
});

test("an address that no longer counts says so and says the money goes to the pot", () => {
  const view = earningsView(earned(5n * D, addr(9), false), true);
  assert.match(view.where, /project's pot/);
  assert.match(view.note, /no longer runs this project/);
});

test("the pot's note is said on the pot route only", () => {
  assert.match(earningsView(earned(5n * D), true).note, /at least 1\.00/);
});

// --- Changes that wait ----------------------------------------------------------------------------------------------------------------

const read = (over = {}) => ({
  posts: { count: 0, items: [] },
  passes: PASSES,
  subscription: { price: 8n * D, pending: 0n, pendingAt: 0 },
  periodBackersFree: true,
  queued: null,
  earnings: earned(0n),
  split: {
    current: LAUNCH,
    pending: { platformBps: 0, keyBps: 0, storageBps: 0 },
    pendingAt: 0,
  },
  paused: false,
  ...over,
});
const NOW = 1_800_000_000;

test("nothing waits when nothing is queued, risen or proposed", () => {
  assert.deepEqual(
    pendingRows(read(), { role: "alone", account: addr(1), now: NOW }),
    [],
  );
});

test("a co-signer's queued change is named, with its date, and can be cancelled; applied only once due", () => {
  const queued = {
    kind: "item",
    due: NOW + 100,
    item: 3,
    price: 1n * D,
    flags: 0,
  };
  const [later] = pendingRows(read({ queued }), {
    role: "signer",
    account: addr(1),
    now: NOW,
  });
  assert.equal(later.key, "queued");
  assert.match(later.text, /^Post 4: price 1\.00 dollars\. Takes effect on /);
  assert.deepEqual([later.cancel, later.apply], [true, "later"]);
  const [ready] = pendingRows(read({ queued: { ...queued, due: NOW } }), {
    role: "signer",
    account: addr(1),
    now: NOW,
  });
  assert.equal(ready.apply, "ready");
});

test("queued pass prices name only the prices that change", () => {
  const queued = {
    kind: "passes",
    due: NOW + 5,
    soFar: 1n * D,
    soFarPlusYear: null,
    forever: 0n,
  };
  const [row] = pendingRows(read({ queued }), {
    role: "alone",
    account: addr(1),
    now: NOW,
  });
  assert.match(
    row.text,
    /Everything so far 1\.00 dollars, Everything, forever Not offered/,
  );
  assert.doesNotMatch(row.text, /12 months/);
});

test("a monthly price rise that waits is said with its date and can be cancelled by keeping the price", () => {
  const subscription = {
    price: 8n * D,
    pending: 10n * D,
    pendingAt: NOW + 86_400,
  };
  const [row] = pendingRows(read({ subscription }), {
    role: "alone",
    account: addr(1),
    now: NOW,
  });
  assert.equal(row.key, "rise");
  assert.match(row.text, /rises to 10\.00 dollars on /);
  assert.deepEqual([row.cancel, row.apply], [true, null]);
});

test("a proposed payout can be made only by the runner who proposed it, once due", () => {
  const pending = { to: addr(9), by: addr(1), seat: 1n, effectiveAt: NOW + 10 };
  const earnings = { ...earned(0n), pending };
  const mine = pendingRows(read({ earnings }), {
    role: "alone",
    account: addr(1).toUpperCase().replace("0X", "0x"),
    now: NOW,
  });
  assert.equal(mine[0].key, "payout");
  assert.equal(mine[0].apply, "later");
  assert.match(mine[0].text, /^Sales money goes to the address 0x/);
  const due = pendingRows(
    read({
      earnings: { ...earnings, pending: { ...pending, effectiveAt: NOW } },
    }),
    { role: "alone", account: addr(1), now: NOW },
  );
  assert.equal(due[0].apply, "ready");
  const other = pendingRows(read({ earnings }), {
    role: "alone",
    account: addr(2),
    now: NOW,
  });
  assert.equal(other[0].apply, null);
  const back = pendingRows(
    read({ earnings: { ...earnings, pending: { ...pending, to: ZERO } } }),
    { role: "alone", account: addr(1), now: NOW },
  );
  assert.match(back[0].text, /goes back to the project's pot on/);
});
