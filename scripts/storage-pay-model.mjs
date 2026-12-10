// Prints the tables in docs/next-version/STORAGE-PRIVATE-AND-PAY.md, so they can be made again.
//
// Run from the repository root:
//   node --experimental-strip-types --no-warnings scripts/storage-pay-model.mjs
//
// Three kinds of number, each marked where it is printed:
//   - "model": plain arithmetic from the assumptions in the ASSUMPTIONS block below;
//   - "measured": timed on the machine that runs this, in Node (not in a browser, not in Rust), so only a rough guide;
//   - "simulated": a random run with a fixed seed.
// Nothing here is a price. Change an assumption and the tables follow.
//
// The last sections (the operator network, `T` below) first RUN the key-splitting scheme end to end with asserts: a
// creator splits a key with a polynomial and posts commitments, operators open and check their shares, readers get
// shares sealed to their own key and combine them, a wrong share is caught, and the checks a contract would make (a
// wrong-release complaint, a proof of holding) accept the honest case and refuse the forged ones. The script stops if any
// of them fails. It does NOT run a contract: gas figures are the precompile prices times counted operations.

import { createRequire } from "node:module";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { bitsFor } from "../packages/creaton-core/src/storage/video-ladder.ts";
import {
  groupLoss,
  sharedHitLoss,
} from "../packages/creaton-core/src/storage/erasure/durability.ts";

// The noble curves are a dependency of creaton-core, not of the repository root.
const need = createRequire(
  new URL("../packages/creaton-core/package.json", import.meta.url),
);
const load = (name) => import(pathToFileURL(need.resolve(name)).href);
const { secp256k1 } = await load("@noble/curves/secp256k1.js");
const { x25519 } = await load("@noble/curves/ed25519.js");
const { keccak_256 } = await load("@noble/hashes/sha3.js");
const { bn254 } = await load("@noble/curves/bn254.js");

// ---------------------------------------------------------------- ASSUMPTIONS
const A = {
  /** One record of a key box: 8 byte selector, 32 byte wrapped key, 16 byte tag. */
  boxRecord: 56,
  /** Header of a key box: magic, plan, epoch, ephemeral key, 256 bucket entries, signature. A round figure. */
  boxHeader: 1_100,
  /** One entry of a vault: 4 byte period number and a 32 byte key. The vault adds a 12 byte nonce and a 16 byte tag. */
  vaultEntry: 36,
  /** The play-money storage rate, in dollars per GiB per month per copy (`DEFAULT_KEEP_RATE`, 50,000 units of 1e-6 dollars). */
  keepRateUsd: 0.05,
  copies: 3,
  /** A segment is about four seconds (`SEGMENT_MS`). */
  segmentSeconds: 4,
  /** A video for the metered examples. */
  videoSeconds: 600,
  /** What a creator might charge, in dollars per minute. Made up; the creator would choose. */
  ratesPerMinute: [0.002, 0.01, 0.05],
  /** What one chain transaction might cost the party that sends it, in dollars. Made up: no chain is chosen yet. */
  txCosts: [0.001, 0.01, 0.05],
  /** Viewers watching at the same moment, for the desk's load. */
  concurrentViewers: 10_000,
  /** Seconds in one metered step (8 segments). */
  stepSeconds: 32,
  /** Bytes kept per step key check: the first bytes of a hash of the step key. */
  stepCheckBytes: 8,
  /** `MAX_LIST_BYTES` and `MAX_VIDEO_MS` of the repository, copied here because this script cannot import them. */
  maxListBytes: 64 * 1024,
  maxVideoSeconds: 600,
  /** What one server core might cost a month, for the keeper. Made up. */
  coreUsdPerMonth: 30,
  /** A subscription plan's price a month, and plan sizes, for the fee table. Made up. */
  planUsd: 5,
  planSizes: [10, 100, 1_000],
  /** Creaton's possible fee on payouts. Made up; decision 7.5. */
  feePcts: [0.02, 0.05, 0.1],
  /** Deals a plan opens each period for its public files (box, late box, vault), and chain transactions per deal (approve, open). */
  boxDealsPerPeriod: 3,
  txPerDeal: 2,
};

// Assumptions for the operator network (docs/next-version/STORAGE-PRIVATE-AND-PAY.md, sections 3 and 5). All made up
// except where a line says it is a fact about the chain's precompiles.
const T = {
  /** Group shapes (t needed of n), smallest first. The recommended one and the test-network one are named below. */
  shapes: [
    [3, 5],
    [5, 9],
    [7, 13],
    [9, 17],
  ],
  recommended: [5, 9],
  testNetwork: [3, 5],
  /** Chance one operator does not answer at a given moment. */
  downRates: [0.01, 0.05, 0.1, 0.2],
  /** Chance one operator loses its share for good within a year; the repair delay is how long the creator or a
   * keeper takes to re-deal after a group is short. The same two rates the erasure note uses. */
  yearlyLoss: [0.1, 0.2],
  repairDays: [30, Number.POSITIVE_INFINITY],
  /** How long one month's key is held by its group, in months: the lead time (a deal is opened this many months before
   * its month, and its seats hold the piece and prove from the day it opens), the month itself, and three months of grace. */
  leadMonths: [0, 1, 3],
  graceMonths: 3,
  /** The lead time the app uses by default (three months ahead, so a creator can be away). */
  recommendedLead: 3,
  /** How many earlier months a plan's "earlier months" file may open (the lookback), for the biggest case. */
  lookbackMonths: 12,
  /** Fee the pot takes of operator pay: the default of `FEE_BPS` in the deploy script (1000 = 10%). */
  potFeeBps: 1000,
  /** The least the pot accepts in one `addRevenue` (dollars), so payments are batched. */
  potMinPayment: 1,
  /** The least number of key operators at launch (decision 7.16), and stake per operator to try. */
  launchOperators: 50,
  stakePerOperator: [500, 2_000, 10_000],
  /** Randomness reads for the draw: how many picks it takes on average to fill a seat (some picks are not eligible). */
  picksPerSeat: 1.5,
  /** Operators on the network, and the share an attacker might hold. */
  pools: [20, 100],
  attackerShares: [0.05, 0.1, 0.2, 0.33],
  /** Value the network protects each month: all plans' monthly revenue together, in dollars. */
  protectedUsd: [10_000, 100_000, 1_000_000],
  /** What an attacker nets from a captured month, as a share of that plan's revenue. */
  resaleShare: 0.25,
  /** Monthly cost of tying up stake (capital and risk), as a share of the stake. */
  stakeCostPerMonth: 0.01,
  /** What the key service might take from a plan's revenue, shared by the operators (decision 7.13). */
  keyFeeShares: [0.005, 0.01, 0.02],
  /** Subscriptions paid each month, network wide, for the load table; the pool that answers them. */
  subscriptionsPerMonth: [10_000, 100_000, 1_000_000],
  loadPool: 100,
  /** Readers ask this many operators more than t, so a slow one does not stall them. */
  askExtra: 2,
  /** A day's share of a month's key requests, in the first day of the month (a rush at the start of a period). */
  firstDayShare: 0.2,
  /** What a seat might be paid for one month, in dollars. The operator's own proof costs a transaction. */
  seatFeeUsd: [0.01, 0.05, 0.25],
  /** EVM precompile and storage costs (Istanbul and later prices of Ethereum; another chain may differ). */
  gas: {
    ecMul: 6_000,
    ecAdd: 150,
    ecrecover: 3_000,
    base: 21_000,
    calldataByte: 16,
    sstoreNew: 22_100,
    sstoreUpdate: 5_000,
    coldRead: 2_100,
    slashAndRecord: 120_000,
    erc20Pull: 50_000,
  },
  /** Bytes: a scalar, an uncompressed point (calldata) and a compressed one (in a file). */
  scalar: 32,
  pointCalldata: 64,
  pointFile: 32,
  sigBytes: 65,
};

const usd = (x, d = 4) => `$${x.toFixed(d)}`;
const kb = (b) => `${(b / 1024).toFixed(1)} KiB`;
const mb = (b) => `${(b / 1e6).toFixed(2)} MB`;
const pct = (x) =>
  x >= 10 ? `${Math.round(x * 100)}%` : `${(x * 100).toFixed(1)}%`;
const row = (...c) => `| ${c.join(" | ")} |`;
const head = (...c) => `${row(...c)}\n${row(...c.map(() => "---"))}`;

/** Average milliseconds of `fn` over `n` runs, after a few warm-up runs. */
function time(n, fn) {
  for (let i = 0; i < Math.min(5, n); i++) fn(i);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) fn(i);
  return Number(process.hrtime.bigint() - t0) / 1e6 / n;
}

// ------------------------------------------------------------------ MEASURED
const SEG = crypto.randomBytes(2.5 * 1024 * 1024); // a 2.5 MiB segment
const key32 = crypto.randomBytes(32);

const measured = {};
{
  // Key agreement, once per box record.
  const sk = x25519.utils.randomSecretKey();
  const pk = x25519.getPublicKey(crypto.randomBytes(32));
  measured.x25519Js = time(150, () => x25519.getSharedSecret(sk, pk));
  const a = crypto.generateKeyPairSync("x25519");
  const b = crypto.generateKeyPairSync("x25519");
  measured.x25519Native = time(3000, () =>
    crypto.diffieHellman({ privateKey: a.privateKey, publicKey: b.publicKey }),
  );
  // Wrapping a 32 byte key under a derived key. The GCM nonce is all zeros: that is safe only because each wrapping key
  // is used once, which holds when the key comes from a Diffie-Hellman with a box's ephemeral key that is fresh for
  // every box (the note's rule in 3.2). The same ephemeral key in two boxes would break it.
  measured.wrap = time(20_000, (i) => {
    const k = Buffer.from(
      crypto.hkdfSync("sha256", key32, Buffer.alloc(0), `box${i & 255}`, 32),
    );
    const c = crypto.createCipheriv("aes-256-gcm", k, Buffer.alloc(12));
    c.update(key32);
    c.final();
    c.getAuthTag();
  });
  // Sealing and checking a segment.
  const iv16 = crypto.randomBytes(16);
  measured.ctr = time(20, () => {
    const c = crypto.createCipheriv("aes-256-ctr", key32, iv16);
    c.update(SEG);
    c.final();
  });
  measured.gcm = time(20, () => {
    const c = crypto.createCipheriv("aes-256-gcm", key32, iv16.subarray(0, 12));
    c.update(SEG);
    c.final();
    c.getAuthTag();
  });
  measured.sha256 = time(20, () =>
    crypto.createHash("sha256").update(SEG).digest(),
  );
  // A voucher: a signature over a 32 byte digest, and recovering the signer from it.
  const sec = secp256k1.utils.randomSecretKey();
  const digest = keccak_256(new TextEncoder().encode("voucher"));
  measured.voucherSign = time(300, () =>
    secp256k1.sign(digest, sec, { prehash: false, format: "recovered" }),
  );
  const sig = secp256k1.sign(digest, sec, {
    prehash: false,
    format: "recovered",
  });
  measured.voucherRecover = time(300, () =>
    secp256k1.recoverPublicKey(sig, digest, { prehash: false }),
  );
}

// ------------------------------------------------------- PRIVATE: KEY BOXES
function boxTable() {
  const out = [
    head(
      "Subscribers",
      "Box size",
      "Index read",
      "One bucket read",
      "Keeper CPU, native key agreement",
      "Keeper CPU, pure-JS library",
      "Storing the box a month (3 copies)",
    ),
  ];
  for (const n of [1_000, 10_000, 100_000, 1_000_000]) {
    const size = A.boxHeader + A.boxRecord * n;
    const bucket = (A.boxRecord * n) / 256;
    const gib = size / 2 ** 30;
    const store = gib * A.keepRateUsd * A.copies;
    out.push(
      row(
        n.toLocaleString("en"),
        mb(size),
        kb(256 * 4),
        kb(bucket),
        `${(((measured.x25519Native + measured.wrap) * n) / 1000).toFixed(1)} s`,
        `${(((measured.x25519Js + measured.wrap) * n) / 1000).toFixed(0)} s`,
        usd(store, 5),
      ),
    );
  }
  return out.join("\n");
}

function vaultTable() {
  const out = [head("Earlier periods in the vault", "Vault size")];
  for (const n of [12, 52, 260, 1040]) {
    out.push(row(n, kb(12 + 16 + A.vaultEntry * n)));
  }
  return out.join("\n");
}

/** A small seeded random number generator, so the simulation gives the same numbers every run. */
function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Complete-subtree cover: `leaves` slots in a binary tree, the first `active` are subscribers, `leavers` of those
 * drop out. The cover is the set of largest subtrees with nobody removed in them; each is one key to publish.
 */
function subtreeCover(leaves, active, leavers, seed) {
  const rnd = mulberry32(seed);
  const gone = new Uint8Array(leaves);
  for (let i = active; i < leaves; i++) gone[i] = 1; // unused slots are never covered
  const ids = Array.from({ length: active }, (_, i) => i);
  for (let i = 0; i < leavers; i++) {
    const j = i + Math.floor(rnd() * (active - i));
    [ids[i], ids[j]] = [ids[j], ids[i]];
    gone[ids[i]] = 1;
  }
  // bad[level][i]: the subtree has a removed leaf in it.
  let bad = gone;
  let cover = 0;
  const levels = [bad];
  while (bad.length > 1) {
    const up = new Uint8Array(bad.length / 2);
    for (let i = 0; i < up.length; i++) up[i] = bad[2 * i] | bad[2 * i + 1];
    levels.push(up);
    bad = up;
  }
  if (!levels.at(-1)[0]) return 1;
  for (let l = 0; l < levels.length - 1; l++) {
    const below = levels[l];
    const above = levels[l + 1];
    for (let i = 0; i < above.length; i++) {
      if (!above[i]) continue;
      if (!below[2 * i]) cover++;
      if (!below[2 * i + 1]) cover++;
    }
  }
  return cover;
}

function treeTable() {
  const leaves = 131_072;
  const active = 100_000;
  const out = [
    head(
      "People who leave in one period",
      "Keys to publish (tree)",
      "Size at 56 bytes each",
      "A box instead",
    ),
  ];
  const box = A.boxHeader + A.boxRecord * active;
  for (const p of [0.01, 0.05, 0.2]) {
    const cover = subtreeCover(leaves, active, Math.round(active * p), 7);
    out.push(
      row(pct(p), cover.toLocaleString("en"), mb(cover * A.boxRecord), mb(box)),
    );
  }
  return out.join("\n");
}

// ------------------------------------------------------- METERED: WINDOWS
const segments = A.videoSeconds / A.segmentSeconds;

function windowTable() {
  const rate = A.ratesPerMinute[1];
  const out = [
    head(
      "Segments per step",
      "Seconds per step",
      "Steps in a 10 minute video",
      "Key requests per viewer-hour",
      `Most a viewer loses to a desk that takes a voucher and gives no key (at ${usd((rate / 60) * 60, 2)} a minute)`,
      `Requests per second at ${A.concurrentViewers.toLocaleString("en")} viewers`,
      "CPU cores for vouchers (measured)",
    ),
  ];
  for (const w of [1, 4, 8, 15]) {
    const sec = w * A.segmentSeconds;
    const perSec = A.concurrentViewers / sec;
    const cores = (perSec * measured.voucherRecover) / 1000;
    out.push(
      row(
        w,
        sec,
        Math.ceil(segments / w),
        (3600 / sec).toFixed(0),
        usd((rate * sec) / 60, 5),
        perSec.toFixed(0),
        cores < 0.01 ? "under 0.01" : cores.toFixed(2),
      ),
    );
  }
  return out.join("\n");
}

const WINDOW_SEGMENTS = 8;
const windowSec = WINDOW_SEGMENTS * A.segmentSeconds;

function settlementTable() {
  const rate = A.ratesPerMinute[1];
  const revenue = (rate * A.videoSeconds) / 60;
  const ways = [
    ["A channel: open once, claim once", 2],
    [
      `One chain payment per ${windowSec} s step`,
      Math.ceil(segments / WINDOW_SEGMENTS),
    ],
    [`One chain payment per ${A.segmentSeconds} s segment`, segments],
  ];
  const out = [
    head(
      "Way to settle a 10 minute watch",
      "Chain transactions",
      ...A.txCosts.map(
        (c) => `Cost of the transactions if one costs ${usd(c, 3)}`,
      ),
    ),
  ];
  for (const [name, n] of ways) {
    out.push(
      row(
        name,
        n,
        ...A.txCosts.map(
          (c) =>
            `${usd(n * c, 3)} (${pct((n * c) / revenue)} of ${usd(revenue, 2)})`,
        ),
      ),
    );
  }
  return out.join("\n");
}

function channelOverheadTable() {
  const out = [
    head(
      "Price a minute",
      "Revenue of a 10 minute watch",
      ...A.txCosts.map((c) => `2 transactions at ${usd(c, 3)}`),
    ),
  ];
  for (const r of A.ratesPerMinute) {
    const revenue = (r * A.videoSeconds) / 60;
    out.push(
      row(
        usd(r, 3),
        usd(revenue, 3),
        ...A.txCosts.map((c) => pct((2 * c) / revenue)),
      ),
    );
  }
  return out.join("\n");
}

/**
 * The price rule, in whole millionths of a dollar: a step costs the price a minute times its own length, rounded DOWN;
 * the last step is as long as what is left of the video. The cap is the sum of the step prices, so the cap always
 * covers every step and never goes above the whole-video price.
 */
function stepPrices(seconds, microPerMin, stepSec) {
  const out = [];
  for (let at = 0; at < seconds; at += stepSec) {
    out.push(Math.floor((microPerMin * Math.min(stepSec, seconds - at)) / 60));
  }
  return out;
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/** The key desk's release rule (section 4.2), as a small model that the checks below run against. */
function makeDesk(prices, cap) {
  const bought = new Set();
  let highest = 0;
  return (total, step) => {
    if (total > cap) return "over the cap";
    if (total < highest) return "lower than the last total";
    if (bought.has(step)) return "key"; // already paid for: no new money needed
    const need = sum([...bought].map((i) => prices[i])) + prices[step];
    if (total < need) return "total does not cover the steps bought";
    bought.add(step);
    highest = Math.max(highest, total);
    return "key";
  };
}

/**
 * What the desk checks about the CHANNEL before it applies the step rule (section 4.2). The list names the payee and the
 * channel contract; the chain says who the channel pays, which contract it is in, which key signs for it, and whether an
 * exit has been announced. A viewer who opens a channel that pays someone else, or one already leaving, gets no key.
 */
function channelProblem(list, ch) {
  if (ch.chainId !== list.chainId) return "another chain";
  if (ch.contract !== list.channelContract)
    return "not the channel contract the list names";
  if (ch.payee !== list.payee) return "the channel does not pay the creator";
  if (ch.voucherKey !== ch.signer)
    return "the voucher is not signed by the channel's key";
  if (!ch.funded) return "the channel is not funded";
  if (ch.exitAnnounced) return "an exit has been announced";
  return "ok";
}

/** A sample of an AVC-style video track is a run of length-prefixed units: the prefixes must add up to the sample's size. */
function sampleWellFormed(sample) {
  let at = 0;
  while (at < sample.length) {
    if (at + 4 > sample.length) return false;
    const len =
      (sample[at] << 24) |
      (sample[at + 1] << 16) |
      (sample[at + 2] << 8) |
      sample[at + 3];
    if (len <= 0 || at + 4 + len > sample.length) return false;
    at += 4 + len;
  }
  return at === sample.length;
}

/** What a voucher signs: a domain tag, the chain, the channel contract, the channel and the running total. */
function voucherDigest(chainId, contract, channelId, total) {
  const word = (n) =>
    Uint8Array.from(
      Buffer.from(BigInt(n).toString(16).padStart(64, "0"), "hex"),
    );
  const tag = new TextEncoder().encode("creaton.channel.voucher.v1");
  const parts = [
    tag,
    word(chainId),
    word(contract),
    word(channelId),
    word(total),
  ];
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return keccak_256(all);
}

function workedWatch() {
  const rate = A.ratesPerMinute[1];
  const microPerMin = Math.round(rate * 1e6);
  const prices = stepPrices(A.videoSeconds, microPerMin, A.stepSeconds);
  const stepPrice = prices[0];
  const lastPrice = prices.at(-1);
  const cap = sum(prices);
  const wholeVideo = Math.round(rate * (A.videoSeconds / 60) * 1e6);
  assert.ok(
    cap <= wholeVideo,
    "the cap must never be above the whole-video price",
  );
  assert.ok(
    wholeVideo - cap < prices.length,
    "rounding down loses under one millionth a step",
  );
  // A simpler rule (round each step UP, cap = whole video) could not pay for the last step.
  const oldStep = Math.ceil((microPerMin * A.stepSeconds) / 60);
  const oldTotal = oldStep * prices.length;
  assert.ok(oldTotal > wholeVideo, "the old rule overshoots");
  const watched = 360;
  const paidSteps = Math.ceil(watched / A.stepSeconds) + 1; // one paid ahead
  const paid = sum(prices.slice(0, paidSteps));

  // The desk model. A viewer who buys every step in turn is served, up to the cap and no further.
  const desk = makeDesk(prices, cap);
  let running = 0;
  for (let i = 0; i < prices.length; i++) {
    running += prices[i];
    assert.equal(desk(running, i), "key");
  }
  assert.equal(running, cap, "buying every step costs exactly the cap");
  // A viewer who resends one step's total and asks for every step key gets one key and nothing more.
  const cheat = makeDesk(prices, cap);
  const got = prices
    .map((_, i) => cheat(prices[0], i))
    .filter((r) => r === "key").length;
  assert.equal(got, 1, "one step's total buys one step");
  // An equal total is accepted again only for a step already paid for.
  const equal = makeDesk(prices, cap);
  assert.equal(equal(prices[0], 0), "key");
  assert.equal(equal(prices[0], 0), "key");
  assert.notEqual(equal(prices[0], 1), "key");
  // Paying ahead: a total that covers two steps may fetch both.
  const ahead = makeDesk(prices, cap);
  assert.equal(ahead(prices[0] + prices[1], 0), "key");
  assert.equal(ahead(prices[0] + prices[1], 1), "key");
  assert.notEqual(ahead(prices[0] + prices[1], 2), "key");
  // A total that goes down is refused, and one above the cap is refused.
  const down = makeDesk(prices, cap);
  assert.equal(down(prices[0] * 2, 0), "key");
  assert.equal(down(prices[0], 1), "lower than the last total");
  assert.equal(down(cap + 1, 1), "over the cap");
  // The channel the desk is asked about: its payee, contract, voucher key and exit state are checked first.
  const list = { chainId: 31337, channelContract: 0xabc, payee: "creator" };
  const good = {
    chainId: 31337,
    contract: 0xabc,
    payee: "creator",
    voucherKey: "k",
    signer: "k",
    funded: true,
    exitAnnounced: false,
  };
  assert.equal(channelProblem(list, good), "ok");
  assert.notEqual(
    channelProblem(list, { ...good, payee: "viewer's second address" }),
    "ok",
    "a channel that pays someone else gets no key",
  );
  assert.notEqual(
    channelProblem(list, { ...good, contract: 0xabd }),
    "ok",
    "another channel contract",
  );
  assert.notEqual(
    channelProblem(list, { ...good, chainId: 1 }),
    "ok",
    "another chain",
  );
  assert.notEqual(
    channelProblem(list, { ...good, signer: "other" }),
    "ok",
    "a voucher signed by another key",
  );
  assert.notEqual(
    channelProblem(list, { ...good, funded: false }),
    "ok",
    "an unfunded channel",
  );
  assert.notEqual(
    channelProblem(list, { ...good, exitAnnounced: true }),
    "ok",
    "no keys once an exit is announced",
  );
  // The player's own check of a step, after it unscrambles it: a bad desk, or a creator who sealed noise under a key that
  // matches the list's check value, gives samples whose length prefixes do not add up. The player stops paying.
  {
    const sampleOf = (units) =>
      Buffer.concat(
        units.flatMap((u) => [
          Buffer.from([0, 0, (u.length >> 8) & 255, u.length & 255]),
          u,
        ]),
      );
    const samples = Array.from({ length: 40 }, () =>
      sampleOf(
        Array.from({ length: 1 + Math.floor(Math.random() * 3) }, () =>
          crypto.randomBytes(200 + Math.floor(Math.random() * 3000)),
        ),
      ),
    );
    const key = crypto.randomBytes(32);
    const iv = crypto.randomBytes(16);
    const seal = (buf) => {
      const c = crypto.createCipheriv("aes-256-ctr", key, iv);
      return Buffer.concat([c.update(buf), c.final()]);
    };
    const open = (buf, k) => {
      const c = crypto.createDecipheriv("aes-256-ctr", k, iv);
      return Buffer.concat([c.update(buf), c.final()]);
    };
    for (const sm of samples) {
      assert.ok(
        sampleWellFormed(open(seal(sm), key)),
        "the right key gives well formed samples",
      );
      assert.ok(
        !sampleWellFormed(open(seal(sm), crypto.randomBytes(32))),
        "a wrong key gives samples that do not parse",
      );
      assert.ok(
        !sampleWellFormed(crypto.randomBytes(sm.length)),
        "noise does not parse",
      );
    }
  }
  // Replay: a voucher for one channel does not verify for another (different channel id, contract or chain).
  const sec = secp256k1.utils.randomSecretKey();
  const mine = voucherDigest(31337, 0xabc, 1, 5000);
  const sig = secp256k1.sign(mine, sec, {
    prehash: false,
    format: "recovered",
  });
  const who = (d) =>
    Buffer.from(
      secp256k1.recoverPublicKey(sig, d, { prehash: false }),
    ).toString("hex");
  const signer = who(mine);
  assert.equal(who(voucherDigest(31337, 0xabc, 1, 5000)), signer);
  assert.notEqual(
    who(voucherDigest(31337, 0xabc, 2, 5000)),
    signer,
    "another channel",
  );
  assert.notEqual(
    who(voucherDigest(31337, 0xabd, 1, 5000)),
    signer,
    "another contract",
  );
  assert.notEqual(
    who(voucherDigest(1, 0xabc, 1, 5000)),
    signer,
    "another chain",
  );
  assert.notEqual(
    who(voucherDigest(31337, 0xabc, 1, 5001)),
    signer,
    "another total",
  );
  return [
    `price ${usd(rate, 3)} a minute, ${A.videoSeconds} s video, steps of ${A.stepSeconds} s => ${prices.length} steps`,
    `step price (rounded down): ${stepPrice} millionths; the last step is ${A.videoSeconds - (prices.length - 1) * A.stepSeconds} s and costs ${lastPrice}`,
    `cap = sum of step prices: ${usd(cap / 1e6, 6)} (${cap} millionths), never above the whole-video price ${usd(wholeVideo / 1e6, 3)}`,
    `a simpler rule (round each step up, cap at the whole video) needs ${oldTotal} millionths: ${oldTotal - wholeVideo} over the cap`,
    `viewer stops after ${watched / 60} minutes: ${paidSteps} steps paid (one ahead) = ${usd(paid / 1e6, 4)}; ${usd((cap - paid) / 1e6, 4)} goes back`,
    `desk model checks passed: a channel that pays someone else, sits in another contract or chain, is signed by another key, is unfunded or is leaving gets no key; a step that does not parse after unscrambling is caught by the player; every step bought in turn costs exactly the cap; one step's total buys one key; an equal total only re-opens a step already paid for; paying ahead works; a lower total and a total over the cap are refused`,
    `voucher digest checks passed: a voucher does not verify for another channel, contract, chain or total`,
  ].join("\n");
}

function checkTable() {
  const out = [
    head(
      "Video length",
      "Steps",
      `Step check values (${A.stepCheckBytes} bytes each)`,
      "As a share of the list limit",
    ),
  ];
  for (const secs of [A.videoSeconds, 3600, 4 * 3600]) {
    const steps = Math.ceil(secs / A.stepSeconds);
    const bytes = steps * A.stepCheckBytes;
    const label =
      secs < 3600
        ? `${secs / 60} minutes (today's longest)`
        : `${secs / 3600} hour${secs > 3600 ? "s" : ""} (not allowed today)`;
    out.push(row(label, steps, `${bytes} bytes`, pct(bytes / A.maxListBytes)));
  }
  return out.join("\n");
}

function dealOverheadTable() {
  const txs = A.boxDealsPerPeriod * A.txPerDeal;
  const out = [
    head(
      "Plan size (subscribers)",
      `Plan revenue a month at ${usd(A.planUsd, 2)}`,
      ...A.txCosts.map((c) => `${txs} transactions at ${usd(c, 3)}`),
    ),
  ];
  for (const n of A.planSizes) {
    const rev = n * A.planUsd;
    out.push(
      row(
        n.toLocaleString("en"),
        usd(rev, 0),
        ...A.txCosts.map((c) => `${usd(txs * c, 3)} (${pct((txs * c) / rev)})`),
      ),
    );
  }
  return out.join("\n");
}

function feeTable() {
  const out = [
    head(
      "Plan size (subscribers)",
      ...A.feePcts.map(
        (f) => `Creaton's take a month at ${Math.round(f * 100)}%`,
      ),
    ),
  ];
  for (const n of A.planSizes) {
    out.push(
      row(
        n.toLocaleString("en"),
        ...A.feePcts.map((f) => usd(n * A.planUsd * f, 2)),
      ),
    );
  }
  const cores =
    ((A.concurrentViewers / A.stepSeconds) * measured.voucherRecover) / 1000;
  out.push("");
  out.push(
    `Key desk at ${A.concurrentViewers.toLocaleString("en")} viewers at once: ${cores.toFixed(2)} of a core for checking vouchers (measured, pure-JS) = about ${usd(cores * A.coreUsdPerMonth, 2)} a month at ${usd(A.coreUsdPerMonth, 0)} a core (assumption); the keeper, backups and a second copy are not priced.`,
  );
  return out.join("\n");
}

function perMbTable() {
  const steps = [
    [360, 640, 360],
    [720, 1280, 720],
    [1080, 1920, 1080],
    [2160, 3840, 2160],
  ];
  const prices = [0.1, 0.5];
  const out = [
    head(
      "Size",
      "Mbit/s (ladder, H.264, 30 fps)",
      "MB a minute",
      `MB in a ${windowSec} s step`,
      ...prices.map((p) => `A minute at ${usd(p, 2)} a GB`),
    ),
  ];
  for (const [lines, w, h] of steps) {
    const bits = bitsFor(w, h, 30, "avc");
    const mbMin = (bits * 60) / 8 / 1e6;
    const mbStep = (bits * windowSec) / 8 / 1e6;
    out.push(
      row(
        `${lines} lines`,
        (bits / 1e6).toFixed(1),
        mbMin.toFixed(1),
        mbStep.toFixed(1),
        ...prices.map((p) => usd((mbMin / 1000) * p, 4)),
      ),
    );
  }
  return out.join("\n");
}

// ------------------------------------- THRESHOLD: THE OPERATOR NETWORK (sections 3 and 5 of the note)
// The creator splits each month's key into n shares with a polynomial of degree t - 1 (Shamir), posts commitments to
// the polynomial's coefficients (Feldman) and one sealed share per operator. All on BN254's first group (G1), the
// group Ethereum can add and multiply points in (precompiles), so a contract can check every proof below. Scalars are
// numbers modulo the group's order `Rq`.
const Pt = bn254.G1.Point;
const G1 = Pt.BASE;
const Rq =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const mod = (a) => ((a % Rq) + Rq) % Rq;
function powmod(b, e) {
  let r = 1n;
  b = mod(b);
  while (e > 0n) {
    if (e & 1n) r = (r * b) % Rq;
    b = (b * b) % Rq;
    e >>= 1n;
  }
  return r;
}
const invq = (a) => powmod(a, Rq - 2n);
const be32 = (x) =>
  Uint8Array.from(Buffer.from(x.toString(16).padStart(64, "0"), "hex"));
const cat = (...xs) => {
  const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of xs) {
    out.set(x, at);
    at += x.length;
  }
  return out;
};
const bytesOf = (x) => {
  if (typeof x === "bigint") return be32(x);
  if (x instanceof Uint8Array) return x;
  if (typeof x === "string") return new TextEncoder().encode(x);
  const a = x.toAffine();
  return cat(be32(a.x), be32(a.y));
};
/** A hash read as a scalar: 512 bits reduced, so the bias is about 2^-254 (256 bits reduced would be visibly uneven). */
const hs = (domain, ...parts) => {
  const m = cat(bytesOf(domain), ...parts.map(bytesOf));
  const wide = cat(
    keccak_256(cat(Uint8Array.of(0), m)),
    keccak_256(cat(Uint8Array.of(1), m)),
  );
  return mod(BigInt(`0x${Buffer.from(wide).toString("hex")}`)) || 1n;
};
const rnd = () =>
  mod(BigInt(`0x${crypto.randomBytes(64).toString("hex")}`)) || 1n;

// ---- What every signed or proved statement is bound to -------------------------------------------------------------
// A statement about a key deal (a sealed piece, a release, a holding proof) names the chain, the key network contract,
// the deal, the split file, the seat and the operator. The contract builds this from its OWN record of the deal when it
// judges a complaint, so a statement made for one deal means nothing in another, on another chain or in another contract.
// An operator's "address" here is a stand-in: the hash of its compressed signing key (a contract would use ecrecover).
const addrOf = (pub) => keccak_256(pub).slice(12);
const pad32 = (a) => cat(new Uint8Array(32 - a.length), a);
const num = (n) => be32(BigInt(n));
/** The commitments' own hash. A sealed piece is bound to this, not to the whole split file that holds it (a circle). */
const commitHashOf = (C) => keccak_256(cat(...C.map(bytesOf)));
/** The split file's hash: the commitments and every sealed piece. This is what the chain records for the deal. */
const fileHashOf = (C, sealed) =>
  keccak_256(
    cat(commitHashOf(C), ...sealed.flatMap((s) => [bytesOf(s.E), be32(s.c)])),
  );
const sealCtx = (env, commit, seat, op) =>
  cat(
    bytesOf("creaton.keydeal.seal.v1"),
    num(env.chainId),
    num(env.network),
    num(env.dealId),
    commit,
    num(seat),
    pad32(op),
  );
const useCtx = (env, fileHash, seat, op) =>
  cat(
    bytesOf("creaton.keydeal.use.v1"),
    num(env.chainId),
    num(env.network),
    num(env.dealId),
    fileHash,
    num(seat),
    pad32(op),
  );

/** What the creator does for one month: the polynomial, its commitments and one sealed share per operator key. */
function makeDeal(t, _n, operatorKeys, env, operators) {
  const coeffs = Array.from({ length: t }, rnd);
  const f = (x) => coeffs.reduceRight((acc, a) => mod(acc * BigInt(x) + a), 0n);
  const C = coeffs.map((a) => G1.multiply(a));
  const commit = commitHashOf(C);
  const sealed = operatorKeys.map((Y, j) => {
    const e = rnd();
    const E = G1.multiply(e);
    return {
      E,
      c: mod(
        f(j + 1) +
          hs(
            "creaton.share.pad.v1",
            sealCtx(env, commit, j + 1, operators[j]),
            E,
            Y.multiply(e),
          ),
      ),
    };
  });
  // `record` is what the chain keeps of the deal: where it is, its file's hash, its commitments and its seats' operators.
  return {
    secret: coeffs[0],
    C,
    sealed,
    commit,
    env,
    operators,
    record: { env, fileHash: fileHashOf(C, sealed), C, operators },
  };
}
/** The public fingerprint of share j (counting from 1): the sum of C_k times j^k. Anyone can work it out. */
const publicShare = (C, j) =>
  C.reduceRight(
    (acc, Ck) => (acc === null ? Ck : acc.multiply(BigInt(j)).add(Ck)),
    null,
  );
const shareOk = (C, j, y) =>
  y !== 0n && G1.multiply(y).equals(publicShare(C, j));
const openSealed = (x, { E, c }, ctx) =>
  mod(c - hs("creaton.share.pad.v1", ctx, E, E.multiply(x)));
/** An operator's release of share y to a reader's key R, bound to the deal's use context. */
function makeRelease(y, R, ctx) {
  const e = rnd();
  const E = G1.multiply(e);
  return {
    E,
    c: mod(y + hs("creaton.share.release.v1", ctx, E, R.multiply(e))),
  };
}
const openRelease = (r, { E, c }, ctx) => {
  const D = E.multiply(r);
  return { y: mod(c - hs("creaton.share.release.v1", ctx, E, D)), D };
};
/** Chaum-Pedersen: the same secret is behind R = r G and D = r E. Lets a reader show D without showing r. */
function dleqProve(secret, R, E, D) {
  const k = rnd();
  const A1 = G1.multiply(k);
  const A2 = E.multiply(k);
  const ch = hs("creaton.dleq.v1", G1, R, E, D, A1, A2);
  return { ch, z: mod(k + ch * secret) };
}
function dleqOk(R, E, D, { ch, z }) {
  const A1 = G1.multiply(z).add(R.multiply(Rq - ch));
  const A2 = E.multiply(z).add(D.multiply(Rq - ch));
  return hs("creaton.dleq.v1", G1, R, E, D, A1, A2) === ch;
}
/**
 * Schnorr: knows y with S = y G, without showing y. The context binds it to the deal, seat and operator AND to a fresh
 * challenge the chain fixes when the proof window opens, so a proof cannot be made before the window or reused after it.
 */
const holdCtx = (use, challenge) =>
  cat(bytesOf("creaton.hold.v2"), use, challenge);
function holdProve(y, S, ctx) {
  const k = rnd();
  const A = G1.multiply(k);
  const ch = hs("creaton.hold.v1", S, A, ctx);
  return { ch, z: mod(k + ch * y) };
}
const holdOk = (S, ctx, { ch, z }) =>
  hs("creaton.hold.v1", S, G1.multiply(z).add(S.multiply(Rq - ch)), ctx) === ch;
/** The secret from shares given as [index, value] pairs: Lagrange at zero. */
function combine(pairs) {
  let s = 0n;
  for (const [j, y] of pairs) {
    let num = 1n;
    let den = 1n;
    for (const [m] of pairs) {
      if (m === j) continue;
      num = mod(num * BigInt(m));
      den = mod(den * (BigInt(m) - BigInt(j)));
    }
    s = mod(s + y * num * invq(den));
  }
  return s;
}
/** What an operator signs when it answers a reader: the deal's use context, the reader's key and the sealed answer. */
const releaseDigest = (ctx, R, rel) =>
  keccak_256(
    cat(
      bytesOf("creaton.release.v2"),
      ctx,
      bytesOf(R),
      bytesOf(rel.E),
      be32(rel.c),
    ),
  );
const hexOf = (b) => Buffer.from(b).toString("hex");
/**
 * The checking contract's rule for "this operator sent this reader a wrong share": true means slash. It uses the chain's
 * own record of the deal (`rec`), never anything the complainant supplies about the deal.
 */
function judgeWrongRelease(rec, j, { R, rel, sig, D, proof }) {
  const op = rec.operators[j - 1];
  const ctx = useCtx(rec.env, rec.fileHash, j, op);
  const signer = secp256k1.recoverPublicKey(sig, releaseDigest(ctx, R, rel), {
    prehash: false,
  });
  if (hexOf(addrOf(signer)) !== hexOf(op)) return false;
  if (!dleqOk(R, rel.E, D, proof)) return false;
  const y = mod(rel.c - hs("creaton.share.release.v1", ctx, rel.E, D));
  return !shareOk(rec.C, j, y);
}
/** The contract's rule for a missed monthly proof. A seat that never proved holding is not slashed (it is unpaid and freed). */
const missIsSlashable = (seat) => seat.provedOnce && !seat.provedThisWindow;

function thresholdChecks(t, n) {
  const ops = Array.from({ length: n }, () => ({
    x: rnd(),
    sec: secp256k1.utils.randomSecretKey(),
  }));
  ops.forEach((o) => {
    o.Y = G1.multiply(o.x);
    o.pub = secp256k1.getPublicKey(o.sec);
    o.addr = addrOf(o.pub);
  });
  const operators = ops.map((o) => o.addr);
  const env = { chainId: 31337, network: 0xabc, dealId: 1 };
  const deal = makeDeal(
    t,
    n,
    ops.map((o) => o.Y),
    env,
    operators,
  );
  const sealAt = (d, j) => sealCtx(d.env, d.commit, j + 1, d.operators[j]);
  const useAt = (d, j) =>
    useCtx(d.env, d.record.fileHash, j + 1, d.operators[j]);
  // Every operator opens its sealed share and checks it against the commitments.
  const shares = ops.map((o, j) =>
    openSealed(o.x, deal.sealed[j], sealAt(deal, j)),
  );
  shares.forEach((y, j) => {
    assert.ok(shareOk(deal.C, j + 1, y), "an honest share checks");
  });
  // A sealed piece is for one seat of one deal: opened under another deal's or another seat's context it is garbage.
  const other = makeDeal(
    t,
    n,
    ops.map((o) => o.Y),
    { ...env, dealId: 2 },
    operators,
  );
  assert.ok(
    !shareOk(deal.C, 1, openSealed(ops[0].x, deal.sealed[0], sealAt(other, 0))),
    "a sealed piece opens only under its own deal",
  );
  assert.ok(
    !shareOk(deal.C, 1, openSealed(ops[0].x, deal.sealed[0], sealAt(deal, 1))),
    "a sealed piece opens only under its own seat",
  );
  // A creator who seals one wrong share is caught by that operator alone, before anyone pays.
  const bad = deal.sealed.map((s, i) =>
    i === 2 ? { E: s.E, c: mod(s.c + 1n) } : s,
  );
  assert.ok(
    !shareOk(deal.C, 3, openSealed(ops[2].x, bad[2], sealAt(deal, 2))),
    "a wrong dealt share fails the check",
  );
  assert.ok(
    shareOk(deal.C, 4, openSealed(ops[3].x, bad[3], sealAt(deal, 3))),
    "the others are not affected",
  );
  // The operator proves it was dealt a wrong share (it shows D with a proof), and the rule says "bad deal".
  const D2 = bad[2].E.multiply(ops[2].x);
  assert.ok(
    dleqOk(ops[2].Y, bad[2].E, D2, dleqProve(ops[2].x, ops[2].Y, bad[2].E, D2)),
  );
  // Any t shares give the secret; fewer give nothing useful.
  const any = Array.from({ length: t }, (_, i) => (i * 2) % n).map((i) => [
    i + 1,
    shares[i],
  ]);
  assert.equal(combine(any), deal.secret);
  assert.equal(
    combine(shares.slice(n - t).map((y, i) => [n - t + i + 1, y])),
    deal.secret,
  );
  assert.notEqual(
    combine(shares.slice(0, t - 1).map((y, i) => [i + 1, y])),
    deal.secret,
    "t - 1 shares do not give the secret",
  );
  assert.ok(
    G1.multiply(deal.secret).equals(deal.C[0]),
    "the secret matches its commitment",
  );
  // A reader asks t operators; each releases its share sealed to the reader's key.
  const r = rnd();
  const R = G1.multiply(r);
  const pick = Array.from({ length: t }, (_, i) => (i * 2 + 1) % n);
  const got = pick.map((j) => {
    const rel = makeRelease(shares[j], R, useAt(deal, j));
    const { y } = openRelease(r, rel, useAt(deal, j));
    assert.ok(shareOk(deal.C, j + 1, y), "the reader checks every release");
    return [j + 1, y];
  });
  assert.equal(combine(got), deal.secret);
  const sign = (op, ctx, rel) =>
    secp256k1.sign(releaseDigest(ctx, R, rel), op.sec, {
      prehash: false,
      format: "recovered",
    });
  const asks = (rec, j, rel, sig) => {
    const { D } = openRelease(
      r,
      rel,
      useCtx(rec.env, rec.fileHash, j + 1, rec.operators[j]),
    );
    return { R, rel, sig, D, proof: dleqProve(r, R, rel.E, D) };
  };
  // Wrong release: operator j seals a wrong value. The reader proves it; the rule says slash.
  const j = pick[0];
  const wrong = makeRelease(mod(shares[j] + 7n), R, useAt(deal, j));
  const sigW = sign(ops[j], useAt(deal, j), wrong);
  assert.ok(
    judgeWrongRelease(deal.record, j + 1, asks(deal.record, j, wrong, sigW)),
    "a wrong release with a good proof is slashed",
  );
  // An honest release is never slashed, whatever the reader claims.
  const honest = makeRelease(shares[j], R, useAt(deal, j));
  const sigH = sign(ops[j], useAt(deal, j), honest);
  const askH = asks(deal.record, j, honest, sigH);
  assert.ok(
    !judgeWrongRelease(deal.record, j + 1, askH),
    "an honest release is not slashed",
  );
  // A reader who invents D (a value that makes the share look wrong) cannot produce a proof the rule accepts.
  const fakeD = G1.multiply(rnd());
  assert.ok(
    !judgeWrongRelease(deal.record, j + 1, {
      ...askH,
      D: fakeD,
      proof: dleqProve(r, R, honest.E, fakeD),
    }),
    "an invented D fails the proof",
  );
  assert.ok(
    !judgeWrongRelease(deal.record, j + 1, { ...askH, D: fakeD }),
    "a proof for another D fails",
  );
  // A signature by someone else is no evidence against operator j.
  const wrongAsk = asks(deal.record, j, wrong, sigW);
  assert.ok(
    !judgeWrongRelease(deal.record, j + 1, {
      ...wrongAsk,
      sig: sign(ops[(j + 1) % n], useAt(deal, j), wrong),
    }),
    "another operator's signature does not count",
  );
  // REPLAY. A top-up makes a second deal for the same plan and period: same operators, a new polynomial, a new deal id.
  // The same operator holds the same seat in both. Its honest answer from deal 1 is a valid share of deal 1 and a wrong
  // share of deal 2, so a reader who files it against deal 2 must NOT get the operator slashed.
  const second = makeDeal(
    t,
    n,
    ops.map((o) => o.Y),
    { ...env, dealId: 3 },
    operators,
  );
  const naive = (rel) =>
    keccak_256(
      cat(
        bytesOf("creaton.release.v1"),
        bytesOf(R),
        bytesOf(rel.E),
        be32(rel.c),
      ),
    );
  {
    // Without the binding the attack works (this is what an unbound digest would allow): the signature checks out for
    // any deal, and the share is wrong under deal 2's commitments.
    const sigN = secp256k1.sign(naive(honest), ops[j].sec, {
      prehash: false,
      format: "recovered",
    });
    const recovered = secp256k1.recoverPublicKey(sigN, naive(honest), {
      prehash: false,
    });
    assert.equal(
      hexOf(addrOf(recovered)),
      hexOf(operators[j]),
      "unbound: the signature is good",
    );
    assert.ok(
      !shareOk(second.C, j + 1, openRelease(r, honest, useAt(deal, j)).y),
      "unbound: the share is wrong under deal 2",
    );
  }
  assert.ok(
    !judgeWrongRelease(
      second.record,
      j + 1,
      asks(deal.record, j, honest, sigH),
    ),
    "an honest answer from deal 1 cannot slash in deal 2",
  );
  // The same answer, the same file, on another chain or under another key network contract.
  const clone = (e) => ({ ...deal.record, env: { ...deal.record.env, ...e } });
  for (const [name, e] of [
    ["another chain", { chainId: 1 }],
    ["another key network contract", { network: 0xabd }],
    ["another deal id", { dealId: 9 }],
  ]) {
    const rec = clone(e);
    // a WRONG answer signed for the real deal, judged where the operator never signed it
    assert.ok(
      !judgeWrongRelease(rec, j + 1, asks(rec, j, wrong, sigW)),
      `a signature made for the real deal does not slash on ${name}`,
    );
  }
  // The same operator holds seat j and seat k of one deal: an answer signed for one seat cannot be judged as the other.
  const sameOp = {
    ...deal.record,
    operators: deal.record.operators.map((a, i) =>
      i === (j + 1) % n ? deal.record.operators[j] : a,
    ),
  };
  assert.ok(
    !judgeWrongRelease(
      sameOp,
      ((j + 1) % n) + 1,
      asks(sameOp, (j + 1) % n, wrong, sigW),
    ),
    "an answer signed for one seat does not slash another seat of the same operator",
  );
  // Proof of holding: right share, right deal, right window; nothing else.
  const S = publicShare(deal.C, j + 1);
  const win1 = keccak_256(bytesOf("window 1 challenge"));
  const win2 = keccak_256(bytesOf("window 2 challenge"));
  const hold = holdProve(shares[j], S, holdCtx(useAt(deal, j), win1));
  assert.ok(holdOk(S, holdCtx(useAt(deal, j), win1), hold));
  assert.ok(
    !holdOk(S, holdCtx(useAt(deal, j), win2), hold),
    "a proof made for one window does not pass in another (none can be made in advance)",
  );
  assert.ok(
    !holdOk(S, holdCtx(useAt(second, j), win1), hold),
    "a proof is for one deal",
  );
  assert.ok(
    !holdOk(
      S,
      holdCtx(
        useCtx(
          { ...env, chainId: 1 },
          deal.record.fileHash,
          j + 1,
          operators[j],
        ),
        win1,
      ),
      hold,
    ),
    "a proof is for one chain",
  );
  assert.ok(
    !holdOk(
      S,
      holdCtx(
        useCtx(
          { ...env, network: 0xabd },
          deal.record.fileHash,
          j + 1,
          operators[j],
        ),
        win1,
      ),
      hold,
    ),
    "a proof is for one key network contract",
  );
  assert.ok(
    !holdOk(
      S,
      holdCtx(
        useCtx(env, deal.record.fileHash, j + 1, operators[(j + 1) % n]),
        win1,
      ),
      hold,
    ),
    "a proof is for one operator",
  );
  assert.ok(
    !holdOk(
      publicShare(deal.C, ((j + 1) % n) + 1),
      holdCtx(useAt(deal, j), win1),
      hold,
    ),
    "a proof is for one share",
  );
  assert.ok(
    !holdOk(
      S,
      holdCtx(useAt(deal, j), win1),
      holdProve(mod(shares[j] + 1n), S, holdCtx(useAt(deal, j), win1)),
    ),
    "a wrong share cannot prove it holds",
  );
  // The old way, a fixed context such as "period 5", lets one operator make every month's proof on day one and then
  // delete the piece. With a chain challenge, the guess it would have to make in advance fails.
  const fixed = holdCtx(useAt(deal, j), new TextEncoder().encode("period 5"));
  assert.ok(
    holdOk(S, fixed, holdProve(shares[j], S, fixed)),
    "fixed context: a proof for any month can be made in advance",
  );
  const guessed = holdProve(
    shares[j],
    S,
    holdCtx(useAt(deal, j), crypto.randomBytes(32)),
  );
  assert.ok(
    !holdOk(S, holdCtx(useAt(deal, j), win2), guessed),
    "a proof made before the window opens is refused",
  );
  // The miss rule: a seat dealt a bad piece can never post a first proof, and so is never slashable for a miss.
  const badOpen = openSealed(ops[2].x, bad[2], sealAt(deal, 2));
  const badProof = holdProve(
    badOpen,
    publicShare(deal.C, 3),
    holdCtx(useAt(deal, 2), win1),
  );
  assert.ok(
    !holdOk(publicShare(deal.C, 3), holdCtx(useAt(deal, 2), win1), badProof),
    "a seat with a bad piece cannot prove holding",
  );
  assert.ok(
    !missIsSlashable({ provedOnce: false, provedThisWindow: false }),
    "a seat that never proved is unpaid and freed, not slashed",
  );
  assert.ok(
    missIsSlashable({ provedOnce: true, provedThisWindow: false }),
    "a seat that proved once and then went quiet is slashed",
  );
  assert.ok(
    !missIsSlashable({ provedOnce: true, provedThisWindow: true }),
    "a seat that proved is not slashed",
  );
  return { ops, deal, shares, r, R, useAt, win1 };
}

// Metered keys through independent operators: each operator only sees the steps it was asked for, so the steps a
// viewer can get for what one operator's view says was paid is about n / t times as many.
function freeRide(t, n, paidSteps) {
  let steps = 0;
  const seen = new Array(n).fill(0);
  for (;;) {
    const set = Array.from({ length: t }, (_, i) => (steps * t + i) % n);
    if (set.some((o) => seen[o] + 1 > paidSteps)) break;
    for (const o of set) seen[o]++;
    steps++;
  }
  return steps;
}

const thr = {};
{
  const [t, n] = T.recommended;
  const kit = thresholdChecks(t, n);
  thresholdChecks(...T.testNetwork);
  thresholdChecks(7, 13);
  const { ops, deal, shares, r, R, useAt, win1 } = kit;
  const operators = ops.map((o) => o.addr);
  const env = deal.env;
  const pt = G1.multiply(rnd());
  const k = rnd();
  thr.mulArbitrary = time(200, () => pt.multiply(k));
  thr.deal = time(30, () =>
    makeDeal(
      t,
      n,
      ops.map((o) => o.Y),
      env,
      operators,
    ),
  );
  thr.operatorOpen = time(100, () => {
    const y = openSealed(
      ops[0].x,
      deal.sealed[0],
      sealCtx(env, deal.commit, 1, operators[0]),
    );
    shareOk(deal.C, 1, y);
  });
  thr.release = time(100, () => makeRelease(shares[0], R, useAt(deal, 0)));
  thr.readerOne =
    time(100, () => {
      const rel = makeRelease(shares[0], R, useAt(deal, 0));
      const { y } = openRelease(r, rel, useAt(deal, 0));
      shareOk(deal.C, 1, y);
    }) - thr.release;
  const D = G1.multiply(rnd());
  thr.dleqProve = time(100, () => dleqProve(r, R, deal.sealed[0].E, D));
  const prf = dleqProve(r, R, deal.sealed[0].E, D);
  thr.dleqVerify = time(100, () => dleqOk(R, deal.sealed[0].E, D, prf));
  const S = publicShare(deal.C, 1);
  const hctx = holdCtx(useAt(deal, 0), win1);
  thr.holdProve = time(100, () => holdProve(shares[0], S, hctx));
  const hp = holdProve(shares[0], S, hctx);
  thr.holdVerify = time(100, () => holdOk(S, hctx, hp));
  thr.combine = time(500, () =>
    combine(shares.slice(0, t).map((y, i) => [i + 1, y])),
  );
}

const gas = ({
  mul = 0,
  add = 0,
  calldata = 0,
  recover = 0,
  newSlots = 0,
  updSlots = 0,
  reads = 0,
  extra = 0,
}) =>
  T.gas.base +
  mul * T.gas.ecMul +
  add * T.gas.ecAdd +
  calldata * T.gas.calldataByte +
  recover * T.gas.ecrecover +
  newSlots * T.gas.sstoreNew +
  updSlots * T.gas.sstoreUpdate +
  reads * T.gas.coldRead +
  extra;
const usdWhole = (x) => `$${Math.round(x).toLocaleString("en")}`;
const k1 = (x) => `about ${(Math.round(x / 5_000) * 5).toLocaleString("en")}k`;
const oneIn = (x) =>
  x === 0
    ? "never"
    : x >= 0.01
      ? `${(x * 100).toFixed(1)}%`
      : `1 in ${Math.round(1 / x).toLocaleString("en")}`;

function shapeTable() {
  const out = [
    head(
      "Group (needed of total)",
      "Deal file, compressed",
      "Deal as calldata in a complaint",
      "Seat's share held",
      "Reader asks",
      "Reader work to open and check t releases (measured, pure-JS)",
    ),
  ];
  for (const [t, n] of T.shapes) {
    const file = 200 + t * T.pointFile + n * (T.pointFile + T.scalar);
    const calldata =
      200 + t * T.pointCalldata + n * (T.pointCalldata + T.scalar);
    const readerMs = t * thr.readerOne + thr.combine;
    const mark =
      t === T.recommended[0] && n === T.recommended[1]
        ? " (recommended)"
        : t === T.testNetwork[0] && n === T.testNetwork[1]
          ? " (test network)"
          : "";
    out.push(
      row(
        `${t} of ${n}${mark}`,
        `${(file / 1024).toFixed(2)} KiB`,
        `${(calldata / 1024).toFixed(2)} KiB`,
        `${T.scalar} bytes`,
        `${t + T.askExtra} operators`,
        `${readerMs.toFixed(1)} ms`,
      ),
    );
  }
  return out.join("\n");
}

function availabilityTable() {
  const out = [
    head(
      "Group",
      ...T.downRates.map(
        (q) => `Each operator down ${Math.round(q * 100)}% of the time`,
      ),
    ),
  ];
  for (const [t, n] of T.shapes) {
    out.push(
      row(
        `${t} of ${n}`,
        ...T.downRates.map((q) => oneIn(sharedHitLoss(t, n - t, q))),
      ),
    );
  }
  return out.join("\n");
}

const heldFor = (lead) => lead + 1 + T.graceMonths;
const HELD = heldFor(T.recommendedLead);

function lossTable() {
  const heldYears = HELD / 12;
  const cols = [];
  for (const p of T.yearlyLoss) for (const d of T.repairDays) cols.push([p, d]);
  const out = [
    head(
      "Group",
      ...cols.map(
        ([p, d]) =>
          `${Math.round(p * 100)}% a year, ${Number.isFinite(d) ? `re-dealt after ${d} days` : "never re-dealt"}`,
      ),
    ),
  ];
  for (const [t, n] of T.shapes) {
    out.push(
      row(
        `${t} of ${n}`,
        ...cols.map(([p, d]) =>
          oneIn(
            groupLoss(t, n - t, {
              lossRate: p,
              repairDays: d,
              years: heldYears,
            }),
          ),
        ),
      ),
    );
  }
  const one = T.shapes
    .map(([t, n]) =>
      row(
        `${t} of ${n}`,
        ...cols.map(([p, d]) =>
          oneIn(groupLoss(t, n - t, { lossRate: p, repairDays: d, years: 1 })),
        ),
      ),
    )
    .join("\n");
  return `${out.join("\n")}\n\nThe same, if a group had to hold a key for a whole year:\n\n${head("Group", ...cols.map(([p, d]) => `${Math.round(p * 100)}% a year, ${Number.isFinite(d) ? `re-dealt after ${d} days` : "never re-dealt"}`))}\n${one}`;
}

/** Chance that at least t of n seats drawn (without replacement, each equally likely) fall to the attacker's `a` of `N`. */
function capture(N, a, n, t) {
  const C = (x, y) => {
    if (y < 0 || y > x) return 0n;
    let r = 1n;
    for (let i = 1n; i <= BigInt(y); i++) r = (r * (BigInt(x) - i + 1n)) / i;
    return r;
  };
  let hit = 0n;
  for (let k = t; k <= Math.min(n, a); k++) hit += C(a, k) * C(N - a, n - k);
  return Number((hit * 10n ** 30n) / C(N, n)) / 1e30;
}

function captureTable() {
  const out = [
    head(
      "Operators, attacker holds",
      ...T.shapes.map(([t, n]) => `${t} of ${n}`),
    ),
  ];
  for (const N of T.pools) {
    for (const f of T.attackerShares) {
      const a = Math.round(N * f);
      out.push(
        row(
          `${N} operators, ${a} (${Math.round(f * 100)}%)`,
          ...T.shapes.map(([t, n]) => oneIn(capture(N, a, n, t))),
        ),
      );
    }
  }
  return out.join("\n");
}

/** The seats an attacker holds, the chance one group has at least t of them, and what it gets and pays in a month. */
function attackerMonth(W, f, take, lookback) {
  const [t, n] = T.recommended;
  const N = 100;
  const a = Math.round(N * f);
  const groups = capture(N, a, n, t);
  // Resale: the attacker nets `resaleShare` of the revenue of every captured month, and a captured month's key also opens
  // up to `lookback` earlier months (the plan's "earlier months" file), taken as worth one month's revenue each (an upper bound).
  const winnings = W * groups * T.resaleShare * (1 + lookback);
  // The attacker is also an operator: its seats earn the same pay as anyone's.
  const income = (a * W * take) / N;
  return {
    a,
    groups,
    winnings,
    income,
    perSeatWinnings: winnings / a,
    perSeatIncome: income / a,
  };
}

function attackerNetTable() {
  const W = 100_000;
  const take = 0.02;
  const out = [
    head(
      "Attacker holds",
      "Chance one group is captured",
      "Resale winnings a month, no back catalogue",
      `Resale winnings a month, ${T.lookbackMonths} months back`,
      "Pay its own seats earn a month",
      "Cost of locking the stake that pay carries",
      "Net a month, no back catalogue",
      `Net a month, ${T.lookbackMonths} months back`,
    ),
  ];
  for (const f of [0.1, 0.2, 0.33]) {
    const m0 = attackerMonth(W, f, take, 0);
    const m1 = attackerMonth(W, f, take, T.lookbackMonths);
    // Stake sized so that an honest operator breaks even: the stake its pay carries at the cost of locking it.
    const stake = m0.perSeatIncome / T.stakeCostPerMonth;
    const cost = m0.a * stake * T.stakeCostPerMonth;
    out.push(
      row(
        `${Math.round(f * 100)}% (${m0.a} of 100 operators)`,
        oneIn(m0.groups),
        usd(m0.winnings, 2),
        usd(m1.winnings, 2),
        usd(m0.income, 2),
        usd(cost, 2),
        usd(m0.winnings + m0.income - cost, 2),
        usd(m1.winnings + m1.income - cost, 2),
      ),
    );
  }
  return out.join("\n");
}

function deterrenceTable() {
  const W = 100_000;
  const f = 0.2;
  const out = [
    head(
      "Key service takes",
      "Stake per seat an honest operator can carry (its pay, at the cost of locking)",
      `Stake per seat to make a 20% attacker lose money, no back catalogue`,
      `... with ${T.lookbackMonths} months back`,
      "Needed against carried, no back catalogue",
    ),
  ];
  for (const take of T.keyFeeShares) {
    const m0 = attackerMonth(W, f, take, 0);
    const m1 = attackerMonth(W, f, take, T.lookbackMonths);
    const carried = m0.perSeatIncome / T.stakeCostPerMonth;
    const need0 = (m0.perSeatWinnings + m0.perSeatIncome) / T.stakeCostPerMonth;
    const need1 = (m1.perSeatWinnings + m1.perSeatIncome) / T.stakeCostPerMonth;
    assert.ok(
      need0 > carried,
      "deterrence always needs more stake than pay can carry",
    );
    out.push(
      row(
        `${(take * 100).toFixed(1)}%`,
        usdWhole(carried),
        usdWhole(need0),
        usdWhole(need1),
        `${(need0 / carried).toFixed(2)} times`,
      ),
    );
  }
  return out.join("\n");
}

function affordableStakeTable() {
  const N = 100;
  const out = [
    head(
      "Value the network protects a month",
      ...T.keyFeeShares.map(
        (f) =>
          `Key service takes ${(f * 100).toFixed(1)}%: an operator earns a month, and the stake that income can carry`,
      ),
    ),
  ];
  for (const W of T.protectedUsd) {
    out.push(
      row(
        usdWhole(W),
        ...T.keyFeeShares.map((f) => {
          const income = (W * f) / N;
          return `${usd(income, 2)}, carries ${usdWhole(income / T.stakeCostPerMonth)} of stake`;
        }),
      ),
    );
  }
  return out.join("\n");
}

function heldTable() {
  const [t, n] = T.recommended;
  const cols = [];
  for (const p of T.yearlyLoss) for (const d of T.repairDays) cols.push([p, d]);
  const out = [
    head(
      "Deal opened",
      "Months held",
      ...cols.map(
        ([p, d]) =>
          `${Math.round(p * 100)}% a year, ${Number.isFinite(d) ? `re-dealt after ${d} days` : "never re-dealt"}`,
      ),
    ),
  ];
  for (const lead of T.leadMonths) {
    const held = heldFor(lead);
    out.push(
      row(
        lead === 0
          ? "in its own month"
          : `${lead} month${lead > 1 ? "s" : ""} ahead`,
        held,
        ...cols.map(([p, d]) =>
          oneIn(
            groupLoss(t, n - t, {
              lossRate: p,
              repairDays: d,
              years: held / 12,
            }),
          ),
        ),
      ),
    );
  }
  return out.join("\n");
}

/** What the pot earns from the key network: its part of operator pay (the key service's share and the flat seat fees). */
function potIncomeTable() {
  const [, n] = T.recommended;
  const share = T.keyFeeShares.at(-1);
  const seatFee = T.seatFeeUsd[1];
  const flatPerPlanMonth = n * seatFee * HELD;
  const out = [
    head(
      "Plan size (subscribers)",
      `Plan revenue a month at ${usd(A.planUsd, 2)}`,
      `Operators' share (${(share * 100).toFixed(0)}%)`,
      `Pot's part of it (${T.potFeeBps / 100}%)`,
      `Pot's part of the flat seat fees (${n} seats at ${usd(seatFee, 2)} for ${HELD} months, one deal a month)`,
      "Pot income from this plan a month",
      "As a share of plan revenue",
    ),
  ];
  for (const subs of A.planSizes) {
    const rev = subs * A.planUsd;
    const sharePart = rev * share * (T.potFeeBps / 10_000);
    const flat = flatPerPlanMonth * (T.potFeeBps / 10_000);
    out.push(
      row(
        subs.toLocaleString("en"),
        usd(rev, 0),
        usd(rev * share, 2),
        usd(sharePart, 2),
        usd(flat, 3),
        usd(sharePart + flat, 2),
        pct((sharePart + flat) / rev),
      ),
    );
  }
  const W = 100_000;
  return `${out.join("\n")}\n\nPer ${usdWhole(W)} of private plan revenue a month: the pot gets ${usd(W * share * (T.potFeeBps / 10_000), 0)} from the share (${pct(share * (T.potFeeBps / 10_000))} of revenue), plus the flat part for every plan. The pot takes payments of at least ${usd(T.potMinPayment, 0)}, so small amounts are batched.\n\nFor comparison, a fee on creators' payouts (a policy choice, not tied to use) at 2% / 5% / 10% of ${usdWhole(W)} is ${A.feePcts.map((x) => usd(W * x, 0)).join(" / ")} a month.`;
}

/** CREATE locked as key stake at the launch rule. The stake per operator is not set; these are trial figures. */
function lockedTable() {
  const take = T.keyFeeShares.at(-1);
  const out = [
    head(
      "Stake per operator",
      `Locked by ${T.launchOperators} operators`,
      `Private plan revenue a month whose ${(take * 100).toFixed(0)}% share would carry that stake (all 100 operators sharing it)`,
    ),
  ];
  for (const st of T.stakePerOperator) {
    const locked = T.launchOperators * st;
    // The share is split over the pool; the stake it carries in total is the pool's pay divided by the cost of locking.
    const rev = (locked * T.stakeCostPerMonth) / take;
    out.push(row(usdWhole(st), usdWhole(locked), usdWhole(rev)));
  }
  return out.join("\n");
}

/** What a seat is paid when the key service's share is split over a group's seats. */
function seatShareTable() {
  const [, n] = T.recommended;
  const share = T.keyFeeShares.at(-1);
  const out = [
    head(
      "Plan size (subscribers)",
      `Operators' share a month (${(share * 100).toFixed(0)}% of plan revenue)`,
      `Per seat (${n} seats) a month`,
    ),
  ];
  for (const subs of A.planSizes) {
    const rev = subs * A.planUsd;
    out.push(
      row(
        subs.toLocaleString("en"),
        usd(rev * share, 2),
        usd((rev * share) / n, 2),
      ),
    );
  }
  return out.join("\n");
}

function loadTable() {
  const [t] = T.recommended;
  const perRelease = thr.release + measured.voucherSign; // two point multiplications and one signature
  const out = [
    head(
      "Subscriptions paid a month",
      `Releases a month per operator (pool of ${T.loadPool}, ${t + T.askExtra} asked each)`,
      `Releases in the busiest hour (${Math.round(T.firstDayShare * 100)}% of a month's asks come in the first day)`,
      "CPU of one core in that hour (measured, pure-JS)",
    ),
  ];
  for (const S of T.subscriptionsPerMonth) {
    const month = (S * (t + T.askExtra)) / T.loadPool;
    const hour = (month * T.firstDayShare) / 24;
    out.push(
      row(
        S.toLocaleString("en"),
        Math.round(month).toLocaleString("en"),
        Math.round(hour).toLocaleString("en"),
        `${(((hour * perRelease) / 1000 / 3600) * 100).toFixed(3)}% of a core`,
      ),
    );
  }
  return `${out.join("\n")}\n\nOne release costs the operator about ${perRelease.toFixed(1)} ms here (two point multiplications and one signature); an answer already given is kept and sent again for nothing.`;
}

function gasTable() {
  const [t, n] = T.recommended;
  const pointBytes = T.pointCalldata;
  const dealBytes = 200 + t * pointBytes + n * (pointBytes + T.scalar);
  const rows = [
    [
      "Open a key deal: draw the group (about 1.5 picks a seat, two reads each), take the fees",
      gas({
        newSlots: 9,
        reads: Math.ceil(n * T.picksPerSeat * 2),
        extra: T.gas.erc20Pull,
      }),
      "n seats packed, a deal record, the fee pulled, the draw's reads",
    ],
    [
      "Open a monthly proof window (anyone may; fixes the challenge)",
      gas({ newSlots: 1 }),
      "one new slot",
    ],
    [
      "Post the deal's hash",
      gas({ newSlots: 1, calldata: 80 }),
      "one new slot",
    ],
    [
      `One seat's holding proof, first time (works out and keeps its public share: ${t} multiplications)`,
      gas({
        mul: t + 2,
        add: t,
        calldata: 160,
        newSlots: 2,
        updSlots: 1,
        reads: 1,
      }),
      "paid per seat per period",
    ],
    [
      "One seat's holding proof, later periods",
      gas({ mul: 2, add: 1, calldata: 160, updSlots: 1, reads: 1 }),
      "2 multiplications, 1 addition",
    ],
    [
      "Complaint: an operator sent a wrong share",
      gas({
        mul: t + 1 + 4,
        add: t - 1 + 2,
        calldata: dealBytes + 2 * pointBytes + T.scalar + T.sigBytes + 80,
        recover: 1,
        extra: T.gas.slashAndRecord,
      }),
      "deal in calldata, signature, proof, slash",
    ],
    [
      "Complaint: an operator did not answer (answer on chain)",
      gas({ calldata: pointBytes + T.scalar + 120, newSlots: 1, extra: 0 }),
      "the operator posts its sealed release",
    ],
    [
      "Complaint: an operator did not answer (nobody answered)",
      gas({ updSlots: 1, extra: T.gas.slashAndRecord }),
      "after the window",
    ],
    [
      "Operator shows it was dealt a wrong share",
      gas({
        mul: 4 + t + 1,
        add: t - 1 + 2,
        calldata: dealBytes + 2 * pointBytes + 80,
        newSlots: 1,
      }),
      "marks the deal void",
    ],
  ];
  return [
    head("Operation (recommended group)", "Gas (model)", "What it is"),
    ...rows.map(([name, g, what]) => row(name, k1(g), what)),
  ].join("\n");
}

function keyFeeTable() {
  const [, n] = T.recommended;
  const out = [
    head(
      "Seat fee a month",
      `Cost of one month's key (${n} seats, held ${HELD} months)`,
      ...A.planSizes.map(
        (p) =>
          `As a share of a ${p}-subscriber plan at ${usd(A.planUsd, 0)} (${usd(p * A.planUsd, 0)} a month)`,
      ),
    ),
  ];
  for (const fee of T.seatFeeUsd) {
    const cost = fee * n * HELD;
    out.push(
      row(
        usd(fee, 2),
        usd(cost, 2),
        ...A.planSizes.map((p) => pct(cost / (p * A.planUsd))),
      ),
    );
  }
  return out.join("\n");
}

function operatorNetTable() {
  const out = [
    head(
      "Seat fee for a month held",
      ...A.txCosts.map((c) => `A holding proof costs ${usd(c, 3)} to send`),
    ),
  ];
  for (const fee of T.seatFeeUsd) {
    out.push(
      row(
        usd(fee, 2),
        ...A.txCosts.map((c) =>
          fee >= c ? `${usd(fee - c, 3)} left` : `loses ${usd(c - fee, 3)}`,
        ),
      ),
    );
  }
  return out.join("\n");
}

function creatorTxTable() {
  const txs = 2 + 3; // the vault file's deal (approve, open) and the key deal (approve, open, post)
  const out = [
    head(
      "Plan size (subscribers)",
      `Plan revenue a month at ${usd(A.planUsd, 2)}`,
      ...A.txCosts.map((c) => `${txs} transactions at ${usd(c, 3)}`),
    ),
  ];
  for (const n of A.planSizes) {
    const rev = n * A.planUsd;
    out.push(
      row(
        n.toLocaleString("en"),
        usd(rev, 0),
        ...A.txCosts.map((c) => `${usd(txs * c, 3)} (${pct((txs * c) / rev)})`),
      ),
    );
  }
  return out.join("\n");
}

function freeRideTable() {
  const paid = 10;
  const out = [
    head(
      "Group",
      `Steps a viewer gets for ${paid} steps' price (simulated)`,
      "Times what was paid",
    ),
  ];
  for (const [t, n] of T.shapes) {
    const got = freeRide(t, n, paid);
    assert.equal(
      got,
      Math.floor((paid * n) / t),
      "the simulation matches n / t",
    );
    out.push(row(`${t} of ${n}`, got, `${(got / paid).toFixed(2)}x`));
  }
  return out.join("\n");
}

// -------------------------------------------------------------------- PRINT
const sections = [
  [
    "Assumptions (model)",
    Object.entries(A)
      .map(([k, v]) => `- ${k}: ${JSON.stringify(v)}`)
      .join("\n"),
  ],
  [
    "Measured here (Node, one core; browsers and Rust will differ)",
    [
      `- key agreement, pure-JS library: ${(measured.x25519Js * 1000).toFixed(0)} microseconds`,
      `- key agreement, Node native: ${(measured.x25519Native * 1000).toFixed(0)} microseconds`,
      `- wrap one 32 byte key (HKDF + AES-GCM): ${(measured.wrap * 1000).toFixed(1)} microseconds`,
      `- seal a 2.5 MiB segment, AES-CTR (length-preserving, the recommended way): ${measured.ctr.toFixed(2)} ms`,
      `- seal a 2.5 MiB segment, AES-GCM: ${measured.gcm.toFixed(2)} ms`,
      `- sha256 of a 2.5 MiB segment: ${measured.sha256.toFixed(2)} ms`,
      `- sign a voucher (secp256k1): ${(measured.voucherSign * 1000).toFixed(0)} microseconds`,
      `- recover the signer of a voucher: ${(measured.voucherRecover * 1000).toFixed(0)} microseconds`,
    ].join("\n"),
  ],
  ["Key box by number of subscribers (model, with measured CPU)", boxTable()],
  ["Vault size (model)", vaultTable()],
  [
    "Tree instead of a box, 131,072 slots, 100,000 active (simulated, seed 7)",
    treeTable(),
  ],
  [
    `Size of a step in a metered watch (model, with measured CPU; rate ${usd(A.ratesPerMinute[1], 3)} a minute)`,
    windowTable(),
  ],
  [
    "Ways to settle a 10 minute watch (model; transaction costs are assumptions)",
    settlementTable(),
  ],
  [
    "Cost of a channel's two transactions, as a share of what the watch pays (model)",
    channelOverheadTable(),
  ],
  [
    "One watch, worked (model; the checks inside it stop the script if a rule breaks)",
    workedWatch(),
  ],
  ["Step check values against the list limit (model)", checkTable()],
  [
    "Chain transactions to store a plan's box files each period (model; transaction costs are assumptions)",
    dealOverheadTable(),
  ],
  [
    "What Creaton might take, and what the desk costs (model, assumptions)",
    feeTable(),
  ],
  ["Pricing by the megabyte instead of by the second (model)", perMbTable()],
  [
    "Assumptions for the operator network (model)",
    Object.entries(T)
      .map(
        ([k, v]) =>
          `- ${k}: ${JSON.stringify(v, (_, x) => (x === Infinity ? "never" : x))}`,
      )
      .join("\n"),
  ],
  [
    "Measured here for the operator network (Node, one core, BN254 first group in the pure-JS library; the scheme's checks all passed first)",
    [
      `- one point multiplication (any point): ${(thr.mulArbitrary * 1000).toFixed(0)} microseconds`,
      `- the creator deals one month, ${T.recommended[1]} operators: ${thr.deal.toFixed(1)} ms`,
      `- an operator opens its sealed share and checks it: ${thr.operatorOpen.toFixed(1)} ms`,
      `- an operator makes one release (two multiplications): ${thr.release.toFixed(1)} ms`,
      `- a reader opens one release and checks it: ${thr.readerOne.toFixed(1)} ms; combines ${T.recommended[0]} shares: ${thr.combine.toFixed(2)} ms`,
      `- proof that a release was wrong, made / checked: ${thr.dleqProve.toFixed(1)} ms / ${thr.dleqVerify.toFixed(1)} ms`,
      `- proof of holding a share, made / checked: ${thr.holdProve.toFixed(1)} ms / ${thr.holdVerify.toFixed(1)} ms`,
    ].join("\n"),
  ],
  ["Size of a deal by group (model, with measured reader work)", shapeTable()],
  [
    "Chance a group cannot answer, when each operator is down this often at the same moment (model, binomial; same maths as the erasure note's shared event)",
    availabilityTable(),
  ],
  [
    `Chance a group loses so many shares that the key cannot be rebuilt from them, held ${HELD} months (opened ${T.recommendedLead} months ahead, its month, ${T.graceMonths} months of grace) (model, the erasure note's repair maths: repair works while t shares are alive; operators fail independently)`,
    lossTable(),
  ],
  [
    "Chance a group loses its key for good, by how long ahead the deal is opened, recommended group (model)",
    heldTable(),
  ],
  [
    "Chance an attacker holding some of the operators is drawn into at least t seats of one group (model, hypergeometric, equal chance per operator)",
    captureTable(),
  ],
  [
    `What an attacker holding some of a ${100}-operator pool nets a month at a ${(T.keyFeeShares.at(-1) * 100).toFixed(0)}% take, with stake sized to what that pay carries (model; protected value $100,000 a month; recommended group; the attacker nets ${Math.round(T.resaleShare * 100)}% of every captured month's revenue; locking stake costs ${Math.round(T.stakeCostPerMonth * 100)}% a month; a captured month opens up to ${T.lookbackMonths} earlier months)`,
    attackerNetTable(),
  ],
  [
    "Stake an honest operator can carry, against the stake that would make a 20% attacker lose money (model; $100,000 protected a month)",
    deterrenceTable(),
  ],
  [
    `What operators could earn, and the stake that income can carry (model; ${100} operators share the key service's take; stake costs ${Math.round(T.stakeCostPerMonth * 100)}% a month to tie up)`,
    affordableStakeTable(),
  ],
  [
    "What a seat is paid from the key service's share (model)",
    seatShareTable(),
  ],
  [
    "What the pot earns from the key network (model, assumptions)",
    potIncomeTable(),
  ],
  [
    "CREATE locked as key stake at the launch rule (model; stake per operator is not set, these are trial figures)",
    lockedTable(),
  ],
  ["Load on one operator (model, with measured CPU)", loadTable()],
  [
    "Gas of the chain operations (model: Ethereum precompile and storage prices; no contract exists)",
    gasTable(),
  ],
  [
    "What one month's key costs the creator (model, assumptions)",
    keyFeeTable(),
  ],
  [
    "What a seat nets the operator after sending its own holding proof (model, assumptions)",
    operatorNetTable(),
  ],
  [
    "Transactions the creator sends per plan per month with the operator network (model, assumptions)",
    creatorTxTable(),
  ],
  [
    "Metered keys through independent operators: steps got for what was paid (simulated; each operator checks only what it was asked)",
    freeRideTable(),
  ],
];
for (const [title, body] of sections) {
  console.log(`### ${title}\n\n${body}\n`);
}
