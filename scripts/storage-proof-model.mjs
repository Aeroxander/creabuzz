// Prints the tables in docs/next-version/STORAGE-PROOF-STRENGTH.md, so they can be made again, and checks every closed
// form it prints against a random run with a fixed seed. Nothing here is a price or a promise: change an assumption in
// the ASSUMPTIONS block and the tables follow.
//
// Run from the repository root (plain Node, no dependencies, no network, about five seconds):
//   node scripts/storage-proof-model.mjs
//
// It models contracts/stake/src/StorageNetwork.sol as it is today: every period a seat shows ONE chunk (1,024 bytes)
// drawn from a seed fixed by the period's first call (`prove`, `_draw`, `_holds`); a seat that does not show it is
// missed and slashed its whole penalty (`miss`, `_punish`). It then asks what changes if a proof shows `m` chunks.
//
// Three kinds of number, each marked where it is printed:
//   - "closed form": plain arithmetic (a probability or a sum);
//   - "simulated": the same thing played out at random with the fixed seed below; the script stops (exit code 1 from
//     the failed assert) if a closed form and its simulation disagree by more than five standard errors;
//   - "measured" / "assumed": gas measured with Foundry on the real contract (see GAS below), and made-up prices.
//     The script does NOT run the contract.

import assert from "node:assert/strict";

// ---------------------------------------------------------------- ASSUMPTIONS
const A = {
  /** The network's terms as the deploy script sets them by default (contracts/stake/script/DeployStorage.s.sol). */
  periodSeconds: 86_400,
  penaltyX: 2,
  feeBps: 1_000,
  proverBps: 1_000,
  /** StorageNetwork.MAX_PERIODS, and the lengths the app offers (keep-plan.ts: KEEP_MONTHS, MONTH_SECONDS). */
  maxPeriods: 1_040,
  keepMonths: [1, 3, 12],
  monthSeconds: 2_629_746,
  /** The test network in contracts/stake/deployments/storage-31337.json runs hour-long periods. */
  testNetPeriodSeconds: 3_600,
  /** Bytes in a chunk, and in a hash. */
  chunk: 1_024,
  hash: 32,
  /**
   * What storing a whole file for a period costs an honest operator, as a share of the seat's price for that period.
   * Made up (the network has no operators yet): the pay is meant to cover cost plus a margin.
   */
  costShares: [0.3, 0.5, 0.8],
  /** The share used where one is needed. */
  costShare: 0.5,
  /** Play-money rate the app quotes: dollars per GiB per month per copy (keep-plan.ts: DEFAULT_KEEP_RATE). */
  keepRateUsd: 0.05,
  /** Price of one dollar-day of an on-demand fetch: cloud egress, dollars per GB. Made up, a typical list price. */
  egressUsdPerGb: 0.09,
  /** Gas prices (gwei) and the dollar price of one ether the cost tables use. Made up: no chain is chosen yet. */
  gweiPrices: [0.01, 0.1, 1],
  ethUsd: 3_000,
  /** Blocks that can pass before the first call of a period, and with them attempts at a kinder seed. */
  blockSeconds: 12,
  /** The operator program's longest wait between rounds (scripts/storage-node-config.mjs: a third of a period, at most 300). */
  operatorRoundSeconds: 300,
  /** One honest operator's yearly chance of losing its only copy: the range used in docs/next-version/STORAGE-ERASURE.md. */
  yearlyLoss: [0.02, 0.05, 0.1, 0.2],
  /** Trials of every simulation, and the seed of its generator. */
  trials: 200_000,
  seed: 0x5eed_c0de,
};

const fee = A.feeBps / 10_000;
const pay = 1 - fee; // an operator keeps this share of a seat's price for a period
const stakeCoverFactor = 10_000 / (10_000 - A.proverBps); // a seat's stake in dollars is the penalty times this

// ---------------------------------------------------------------- GAS
// Measured with Foundry on the real contract on 2026-12-11 (throwaway tests, deleted after; nothing in contracts/ changed).
// What is measured is the gas of the call's own frame (`vm.lastCallGas`, so the 2,600 a cold call to the contract would cost
// is not in it: in a real transaction the contract is the one being called and is already warm). The state is the steady
// state a proof meets on a live network, which a test has to set up on purpose:
//   - the period's seed is already fixed (a keeper called `poke` first), so `prove` only reads it;
//   - the contract, the dollar and the stake were made cold (`vm.cool`), as at the start of a transaction;
//   - the operator was paid before (its dollar balance and the network's `feesOwed` are not zero), which is every proof
//     but the first one an operator address is ever paid for.
// By tree depth (depth = ceil(log2(chunks)), the length of the path). A file of 2^d chunks is 2^d KiB.
const MEASURED_PROVE_GAS = [
  [0, 64_708],
  [1, 65_464],
  [2, 65_848],
  [3, 66_346],
  [4, 66_829],
  [6, 67_795],
  [8, 68_791],
  [10, 69_743],
  [14, 71_722],
  [20, 74_625],
  [30, 79_588],
];
/**
 * Measured in the same way: what one more chunk adds inside one proof (its draw, the leaf hash of 1,025 bytes, the path hashes
 * and the root check), from a copy of the proof's loop run for 1, 2, 8 and 16 chunks: (gas of 8 chunks less gas of 1) / 7.
 */
const MEASURED_EXTRA_CHUNK_GAS = [
  [0, 1_549],
  [10, 6_959],
  [20, 12_374],
  [25, 15_102],
];
/** Measured: what the first call of a period adds when it is the proof itself (it writes the seed), at depths 0 to 30. */
const SEED_WRITE_GAS = 21_800;
/** Measured: `poke` on its own, cold, as a keeper sends it once a period for the whole network. */
const POKE_GAS = 24_465;
/**
 * Measured: the first proof ever paid to an operator address (its dollar balance goes from zero) on a network whose first
 * proof this is (`feesOwed` goes from zero), depth 0: 104,508 against 64,708 in the steady state. Paid once.
 */
const FIRST_PAYOUT_EXTRA_GAS = 39_800;
const INTRINSIC_GAS = 21_000;

/** Least squares line through the measured points: gas = base + slope * depth. */
function fitLine(points) {
  const n = points.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const [x, y] of points) {
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  return { slope, base: (sy - slope * sx) / n };
}
const GAS_LINE = fitLine(MEASURED_PROVE_GAS);
const EXTRA_LINE = fitLine(MEASURED_EXTRA_CHUNK_GAS);

/** Largest miss of a line from its measured points, as a share of the figure. */
function worstMiss(points, line) {
  return Math.max(
    ...points.map(([d, g]) => Math.abs(g - (line.base + line.slope * d)) / g),
  );
}

/**
 * Gas of the execution of a proof of `m` chunks on a tree of `depth` levels. The first chunk is the measured call; every
 * further chunk adds the measured extra. The one-chunk figure is measured on the real contract; the rest is counted from a
 * copy of the loop, so treat an m = 8 figure as good to a few percent (the contract was not changed to measure it).
 */
function execGas(m, depth) {
  const first = GAS_LINE.base + GAS_LINE.slope * depth;
  const more = (m - 1) * (EXTRA_LINE.base + EXTRA_LINE.slope * depth);
  return first + more;
}

/**
 * The calldata of `prove(dealId, seat, chunks, paths)` with the chunks written one after the other and the paths one after
 * the other (two dynamic arrays): the selector, four words, two lengths, then `m` chunks and `m` paths. With `m` = 1 it is
 * the call as the contract takes it today (`bytes chunk`, `bytes32[] path`).
 */
function calldataBytes(m, depth) {
  return 4 + 4 * 32 + 2 * 32 + m * A.chunk + m * depth * A.hash;
}

/** Transaction gas: the larger of the usual price and the price floor for calldata (EIP-7623) that Ethereum chains now have. */
function txGas(m, depth) {
  const bytes = calldataBytes(m, depth);
  // the words of the head are mostly zero bytes; the chunks and hashes are random-looking, so nonzero
  const zero = 4 * 32 - 20 + 2 * 32 - 4;
  const nonzero = bytes - zero;
  const standard = INTRINSIC_GAS + 16 * nonzero + 4 * zero + execGas(m, depth);
  const floor = INTRINSIC_GAS + 10 * (4 * nonzero + zero);
  return { standard, floor, total: Math.max(standard, floor), bytes };
}

// ---------------------------------------------------------------- the generator
/** mulberry32: a small, well known generator; the same seed gives the same run on every machine. */
function generator(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const rand = generator(A.seed);
const randInt = (n) => Math.floor(rand() * n);

// ---------------------------------------------------------------- closed forms
/** Chance that `m` chunks drawn at random, each from all `n` (the draw may repeat), all fall in the `n - lost` kept. */
function passWith(n, lost, m) {
  return ((n - lost) / n) ** m;
}

/** Chance that `m` different chunks, drawn at random from `n`, all fall in the `n - lost` kept. */
function passWithout(n, lost, m) {
  if (m > n - lost) return 0;
  let p = 1;
  for (let i = 0; i < m; i++) p *= (n - lost - i) / (n - i);
  return p;
}

/** Periods to be 95% (or `c`) sure a seat whose chance of passing a period is `pass` was caught. */
function periodsToCatch(pass, c) {
  if (pass <= 0) return 1;
  if (pass >= 1) return Number.POSITIVE_INFINITY;
  return Math.ceil(Math.log(1 - c) / Math.log(pass));
}

/** Expected number of periods until the catch, no end to the deal: 1 / (chance of being caught in a period). */
function expectedUntilCaught(pass) {
  return pass >= 1 ? Number.POSITIVE_INFINITY : 1 / (1 - pass);
}

/** Expected periods a seat lasts in a deal of `periods`: it ends at its first failed period, or at the deal's end. */
function expectedLasts(pass, periods) {
  let sum = 0;
  let alive = 1;
  for (let t = 0; t < periods; t++) {
    sum += alive;
    alive *= pass;
  }
  return sum;
}

/** Fewest chunks per proof so that a seat that lost fraction `f` fails at least once within `w` periods with chance `c`. */
function chunksNeeded(f, w, c) {
  return Math.ceil(Math.log(1 - c) / (w * Math.log(1 - f)));
}

/** Periods a deal of `months` months has at `periodSeconds`, as `periodsFor` in keep-plan.ts; null when none or too many. */
function periodsFor(months, periodSeconds) {
  const periods = Math.ceil((months * A.monthSeconds) / periodSeconds);
  return periods >= 1 && periods <= A.maxPeriods ? periods : null;
}

/**
 * What a seat is worth, in units of the seat's price for one period, to an operator that stores a fraction `k` of the
 * file and so passes each period with chance `q`; it answers when it can and otherwise is missed, which ends the seat and
 * costs `share` of the penalty (`penaltyX` times the price for the whole deal; `share` is 1 unless the slash falls short).
 *   pay: `pay` for every period passed; cost: `k * cost` for every period the seat is alive (it keeps `k` of the file).
 */
function seatValue({ periods, q, k, cost, x, share = 1 }) {
  let alive = 1;
  let value = 0;
  for (let t = 0; t < periods; t++) {
    value -= alive * k * cost;
    value += alive * q * pay;
    alive *= q;
  }
  const caught = 1 - alive;
  return value - caught * share * x * periods;
}

/** The same for an honest operator: it keeps everything, never fails. */
function honestValue({ periods, cost }) {
  return periods * (pay - cost);
}

/** The smallest fraction kept at which a seat is worth more than nothing (more than staying out), found by halving. */
function breakEvenKept({ periods, passOf, cost, x, share = 1 }) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const k = (lo + hi) / 2;
    const v = seatValue({ periods, q: passOf(k), k, cost, x, share });
    if (v > 0) hi = k;
    else lo = k;
  }
  return hi;
}

/** What cheating adds over honest storage when it loses the fraction `lost` of the file (negative: it loses). */
function gainAt(lost, { periods, passOf, cost, x, share = 1 }) {
  const k = 1 - lost;
  return (
    seatValue({ periods, q: passOf(k), k, cost, x, share }) -
    honestValue({ periods, cost })
  );
}

/**
 * The largest gain over honest storage on a grid of fractions lost from `GRID_EDGE` to 0.99, evenly spaced on a log scale
 * (negative: cheating loses at every point). The true supremum is 0, reached as the fraction lost goes to 0 (that is honest
 * storage), so the figure printed for it is only where the grid starts: do not read it as a margin. `share` is the part of
 * the penalty the payer's side really takes.
 */
const GRID_EDGE = 1e-9;
function bestCheatingGain({ periods, passOf, cost, x, share = 1 }) {
  let best = Number.NEGATIVE_INFINITY;
  let bestLost = 0;
  for (let i = 0; i <= 300; i++) {
    const lost = GRID_EDGE * (0.99 / GRID_EDGE) ** (i / 300);
    const gain = gainAt(lost, { periods, passOf, cost, x, share });
    if (gain > best) {
      best = gain;
      bestLost = lost;
    }
  }
  return { gain: best, lost: bestLost };
}

/**
 * The smallest share of the penalty that is really collected at which some fraction lost beats honest storage: below it,
 * cheating pays. Found by halving on `share`; 0 when cheating loses even with no penalty at all, and null when it never
 * wins.
 */
function breakEvenShare({ periods, passOf, cost, x }) {
  const at = (share) =>
    bestCheatingGain({ periods, passOf, cost, x, share }).gain;
  if (at(1) > 0) return 1;
  if (at(0) <= 0) return null;
  let lo = 0; // cheating wins
  let hi = 1; // cheating loses
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) > 0) lo = mid;
    else hi = mid;
  }
  return lo;
}

// ---------------------------------------------------------------- printing
const pct = (p, digits = 1) => {
  const v = p * 100;
  if (v === 0) return "0%";
  if (v >= 99.995 && p < 1) return ">99.99%";
  if (v >= 99.95 && p < 1) return `${v.toFixed(Math.max(digits, 2))}%`;
  if (v < 0.05) return `${v.toExponential(1)}%`;
  return `${v.toFixed(digits)}%`;
};
const num = (v, digits = 1) =>
  v === Number.POSITIVE_INFINITY
    ? "never"
    : v >= 1000
      ? Math.round(v).toLocaleString("en-US")
      : v.toFixed(digits);
const int = (v) =>
  Number.isFinite(v) ? Math.round(v).toLocaleString("en-US") : "never";
/** A bill as a multiple of the pay: "0.28x", "2,506x". */
const times = (v) =>
  v < 10 ? `${v.toFixed(2)}x` : `${Math.round(v).toLocaleString("en-US")}x`;
const usd = (v) => {
  if (v >= 1) return `$${v.toFixed(2)}`;
  if (v >= 0.01) return `$${v.toFixed(3)}`;
  return `$${v.toExponential(1)}`;
};

const sizeLabel = (chunks) =>
  chunks >= 1_048_576
    ? `${chunks / 1_048_576} GiB`
    : chunks >= 1_024
      ? `${chunks / 1_024} MiB`
      : `${chunks} KiB`;

function table(title, headers, rows) {
  console.log(`\n${title}\n`);
  console.log(`| ${headers.join(" | ")} |`);
  console.log(`| ${headers.map(() => "---").join(" | ")} |`);
  for (const row of rows) console.log(`| ${row.join(" | ")} |`);
}
function heading(text) {
  console.log(`\n${"=".repeat(100)}\n${text}\n${"=".repeat(100)}`);
}

const FS = [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5];
const MS = [1, 2, 4, 8, 16];
const dealLengths = A.keepMonths.map((months) => ({
  label: `${months} month${months > 1 ? "s" : ""}`,
  periods: periodsFor(months, A.periodSeconds),
}));
const T_MONTH = dealLengths[0].periods;
const T_QUARTER = dealLengths[1].periods;
const T_YEAR = dealLengths[2].periods;
const T_TEST = periodsFor(1, A.testNetPeriodSeconds);

// ================================================================ 1. DETECTION
heading("1. DETECTION (closed form)");

console.log(
  `deal lengths at ${A.periodSeconds / 3_600}-hour periods: ${dealLengths.map((d) => `${d.label} = ${d.periods} periods`).join(", ")}`,
);
console.log(
  `the test network's ${A.testNetPeriodSeconds / 3_600}-hour periods: 1 month = ${T_TEST} periods; 3 months = ${periodsFor(3, A.testNetPeriodSeconds)}, 12 months = ${periodsFor(12, A.testNetPeriodSeconds)} (more than MAX_PERIODS = ${A.maxPeriods}: the app offers no such deal)`,
);

table(
  "1a. Chance one period's proof catches a seat that lost a fraction f of the file, by chunks shown per proof (m). A big file, chunks drawn independently. With m = 1 it is f itself.",
  ["f lost", ...MS.map((m) => `m=${m}`)],
  FS.map((f) => [
    pct(f, 2),
    ...MS.map((m) => pct(1 - passWith(1e12, f * 1e12, m), 1)),
  ]),
);

table(
  "1b. Periods until a seat that lost f is caught: on average (1 / chance per period), and for 95% / 99% sure. m = 1 and m = 8.",
  [
    "f lost",
    "m",
    "average",
    "95% sure",
    "99% sure",
    "95% sure in days (1-day periods)",
  ],
  FS.flatMap((f) =>
    [1, 8].map((m) => {
      const pass = passWith(1e12, f * 1e12, m);
      return [
        pct(f, 2),
        String(m),
        num(expectedUntilCaught(pass)),
        int(periodsToCatch(pass, 0.95)),
        int(periodsToCatch(pass, 0.99)),
        int(periodsToCatch(pass, 0.95)),
      ];
    }),
  ),
);

const PS = [1, 3, 7, T_MONTH, T_QUARTER, T_YEAR];
for (const m of [1, 8]) {
  table(
    `1c${m === 1 ? "" : "'"}. Chance a seat that lost f passes EVERY one of P periods in a row (is never caught), m = ${m}.`,
    ["f lost", ...PS.map((p) => `P=${p}`)],
    FS.map((f) => [
      pct(f, 2),
      ...PS.map((p) => pct(passWith(1e12, f * 1e12, m) ** p, 1)),
    ]),
  );
}

table(
  "1d. Expected periods a seat that lost f lasts inside a deal (it ends when caught or when the deal does), m = 1 and m = 8.",
  [
    "f lost",
    "m",
    `1 month (${T_MONTH})`,
    `3 months (${T_QUARTER})`,
    `12 months (${T_YEAR})`,
  ],
  FS.flatMap((f) =>
    [1, 8].map((m) => {
      const pass = passWith(1e12, f * 1e12, m);
      return [
        pct(f, 2),
        String(m),
        ...[T_MONTH, T_QUARTER, T_YEAR].map((t) => num(expectedLasts(pass, t))),
      ];
    }),
  ),
);

table(
  "1e. Fewest chunks per proof (m) so that a seat that lost f is caught at least once within W periods, 95% sure (m = 1 is today).",
  [
    "f lost",
    "W=1",
    "W=3",
    "W=7",
    `W=${T_MONTH}`,
    `W=${T_QUARTER}`,
    `W=${T_YEAR}`,
  ],
  [0.001, 0.01, 0.05, 0.1, 0.25, 0.5].map((f) => [
    pct(f, 1),
    ...[1, 3, 7, T_MONTH, T_QUARTER, T_YEAR].map((w) =>
      String(chunksNeeded(f, w, 0.95)),
    ),
  ]),
);

table(
  "1f. Small files: chance one proof catches a seat that lost 10% (rounded up to whole chunks), chunks drawn with repeats allowed versus all different. A file of n chunks is n KiB. m greater than n means all n are shown.",
  [
    "file (chunks)",
    "lost chunks",
    ...MS.flatMap((m) => [`m=${m} with repeats`, `m=${m} all different`]),
  ],
  [8, 16, 64, 256, 4_096, 1_048_576].map((n) => {
    const lost = Math.ceil(n * 0.1);
    return [
      int(n),
      int(lost),
      ...MS.flatMap((m) => [
        pct(1 - passWith(n, lost, Math.min(m, n)), 1),
        pct(1 - passWithout(n, lost, Math.min(m, n)), 1),
      ]),
    ];
  }),
);

// ================================================================ 2. EARNINGS OF A CHEATER
heading(
  "2. WHAT A CHEATER EARNS AGAINST THE PENALTY (closed form; seat value in units of one period's price)",
);

const x = A.penaltyX;
console.log(
  `assumed: the pot keeps ${fee * 100}% of each proof's pay, so an operator is paid ${pay} of the price per proof; the penalty is ${x} x the price for the WHOLE deal`,
);
console.log(
  `(a seat of T periods risks ${x} x T prices; its stake is ${(x * stakeCoverFactor).toFixed(2)} x T prices because the prover's ${A.proverBps / 100}% is added on top);`,
);
console.log(
  "a cheater that fails a period cannot prove any later period (`prove` needs the seat's next period to be the current one), and anyone may then call `miss`",
);
console.log(
  "once the missed period is over; `close` slashes it after the deal ends if nobody did. The slash needs a caller: the prover's part is the pay for it.",
);
console.log(
  `the model charges a caught seat ${x} x T prices. The contract takes ${(x * stakeCoverFactor).toFixed(2)} x T from the operator (\`_cover\`): ${x} x T goes to the payer and the caller of \`miss\` gets ${A.proverBps / 100}% of the take. An operator can call \`miss\` on its own seat from another address and take that part back, so ${x} x T is the cheater's best case and the results below are conservative; the stake locked behind each seat has a cost this model leaves out.`,
);

const passByM = (m) => (k) => k ** m; // chunks drawn with repeats allowed, a big file

table(
  "2a. Honest operator's value of a seat, T periods, by the share of the price that storing the file costs (made up). Units: prices of one period.",
  ["cost share", ...dealLengths.map((d) => `${d.label} (${d.periods})`)],
  A.costShares.map((c) => [
    c,
    ...dealLengths.map((d) =>
      num(honestValue({ periods: d.periods, cost: c })),
    ),
  ]),
);

table(
  `2b. Value of a seat to an operator that keeps only a fraction k of the file, penalty x${x}, cost share ${A.costShare}, as a multiple of the honest value (1.00 = as good as honest). Negative: loses money on average.`,
  ["deal", "m", "k=0.5", "k=0.9", "k=0.99", "k=0.999", "k=0.9999"],
  dealLengths.flatMap((d) =>
    [1, 8].map((m) => [
      d.label,
      String(m),
      ...[0.5, 0.9, 0.99, 0.999, 0.9999].map((k) => {
        const v = seatValue({
          periods: d.periods,
          q: passByM(m)(k),
          k,
          cost: A.costShare,
          x,
        });
        return (
          v / honestValue({ periods: d.periods, cost: A.costShare })
        ).toFixed(2);
      }),
    ]),
  ),
);

table(
  `2c. Least fraction kept at which a seat is worth more than nothing, and what losing a named fraction of the file adds over honest storage (negative: cheating loses). Penalty x${x}, cost share ${A.costShare}. Units: prices of one period. The best any loss can do is 0, as the loss goes to 0 (that is honest storage): for every m, every k and every deal, a seat's value is at most k x T x (pay - cost), the pay of the periods it can live through, whatever the penalty, so it never beats T x (pay - cost).`,
  [
    "deal",
    "m",
    "least kept for a profit",
    "so lost at most",
    "gain if 0.1% lost",
    "gain if 1% lost",
    "gain if 10% lost",
  ],
  dealLengths.flatMap((d) =>
    [1, 8].map((m) => {
      const kMin = breakEvenKept({
        periods: d.periods,
        passOf: passByM(m),
        cost: A.costShare,
        x,
      });
      return [
        d.label,
        String(m),
        kMin.toFixed(5),
        pct(1 - kMin, 3),
        ...[0.001, 0.01, 0.1].map((lost) =>
          gainAt(lost, {
            periods: d.periods,
            passOf: passByM(m),
            cost: A.costShare,
            x,
          }).toFixed(3),
        ),
      ];
    }),
  ),
);

table(
  `2d. What losing 1% of the file adds over honest storage when only a share of the penalty is really collected (negative: cheating loses). The penalty is paid in CREATE at what CREATE pays at the pay-out, so a fall in CREATE lowers it. Share 0 means none of it is collected: the cheater still loses the rest of its seat's pay when it is caught. Units: prices of one period; cost share ${A.costShare}; penalty x${x}. The supremum over all losses is 0 for every share, as in 2c.`,
  [
    "deal",
    "m",
    "share collected 100%",
    "share collected 10%",
    "share collected 0%",
  ],
  dealLengths.flatMap((d) =>
    [1, 8].map((m) => [
      d.label,
      String(m),
      ...[1, 0.1, 0].map((share) =>
        gainAt(0.01, {
          periods: d.periods,
          passOf: passByM(m),
          cost: A.costShare,
          x,
          share,
        }).toFixed(3),
      ),
    ]),
  ),
);
assert.equal(
  breakEvenShare({
    periods: T_MONTH,
    passOf: passByM(1),
    cost: A.costShare,
    x,
  }),
  null,
  "cheating should lose even with none of the penalty collected",
);

{
  console.log(
    "\n2e. A cheater that keeps only 300 chunks (300 KiB) and answers when it is drawn. m = 1; cost share 0.5.\n",
  );
  const rows = [];
  for (const n of [300, 1_024, 65_536, 1_048_576, 16_777_216]) {
    const k = Math.min(1, 300 / n);
    const row = [`${int(n)} (${sizeLabel(n)})`, pct(k, 4)];
    for (const t of [T_MONTH, T_YEAR]) {
      const v = seatValue({ periods: t, q: k, k, cost: A.costShare, x });
      row.push(num(v), pct(k ** t, 4));
    }
    rows.push(row);
  }
  console.log(
    `| file (chunks) | chance it passes one period | 1 month: value in prices | chance never caught | 12 months: value | chance never caught |`,
  );
  console.log("| --- | --- | --- | --- | --- | --- |");
  for (const row of rows) console.log(`| ${row.join(" | ")} |`);
  console.log(
    `(honest value: ${num(honestValue({ periods: T_MONTH, cost: A.costShare }))} for 1 month, ${num(honestValue({ periods: T_YEAR, cost: A.costShare }))} for 12 months. A file of 300 chunks or fewer is kept whole.)`,
  );
}

// ================================================================ 3. GRINDING
heading("3. WAITING FOR A KINDER SEED (closed form)");
console.log(
  "the seed is fixed by the first call of a period, and `prove` itself makes that call: an operator missing part of a file can simulate the draw",
);
console.log(
  "block after block and send its proof only in a block where every chunk drawn is one it kept. Chance it passes a period with A tries:  1 - (1 - k^m)^A.",
);
const blocksBeforeKeeper = Math.floor(A.operatorRoundSeconds / A.blockSeconds);
const blocksInPeriod = Math.floor(A.periodSeconds / A.blockSeconds);
console.log(
  `A = 1: someone calls in the period's first block; A = ${blocksBeforeKeeper}: an honest operator's program polls every ${A.operatorRoundSeconds} s (its longest wait) and calls first; A = ${blocksInPeriod}: nobody calls all period (${A.blockSeconds} s blocks)`,
);
for (const k of [0.5, 0.9, 0.99]) {
  table(
    `3a. Chance a seat that kept a fraction k = ${k} passes a period, by tries A and chunks m.`,
    ["A", ...MS.map((m) => `m=${m}`)],
    [1, 5, blocksBeforeKeeper, blocksInPeriod].map((tries) => [
      String(tries),
      ...MS.map((m) => pct(1 - (1 - k ** m) ** tries, 1)),
    ]),
  );
}
table(
  "3b. Least fraction kept at which a seat passes a period more often than not, by tries A (below it, waiting for a kinder seed rarely works).",
  ["A", ...MS.map((m) => `m=${m}`)],
  [1, 5, blocksBeforeKeeper, blocksInPeriod].map((tries) => [
    String(tries),
    ...MS.map((m) => {
      // 1 - (1 - k^m)^A = 1/2  =>  k = (1 - (1/2)^(1/A))^(1/m)
      const k = (1 - 0.5 ** (1 / tries)) ** (1 / m);
      return k.toFixed(3);
    }),
  ]),
);

{
  const rows = [];
  for (const k of [0.5, 0.9, 0.99]) {
    for (const m of [1, 8]) {
      const row = [String(k), String(m)];
      for (const tries of [1, blocksBeforeKeeper, blocksInPeriod]) {
        const q = 1 - (1 - k ** m) ** tries;
        const v = seatValue({ periods: T_YEAR, q, k, cost: A.costShare, x });
        row.push(
          `${(v / honestValue({ periods: T_YEAR, cost: A.costShare })).toFixed(2)}`,
        );
      }
      rows.push(row);
    }
  }
  table(
    `3c. Value of a 12-month seat to an operator that keeps a fraction k and waits for a kinder seed, as a multiple of the honest value (above 1.00: cheating pays). Penalty x${x}, cost share ${A.costShare}.`,
    ["k", "m", "A = 1", `A = ${blocksBeforeKeeper}`, `A = ${blocksInPeriod}`],
    rows,
  );
}

// ================================================================ 4. LENDING AND SHARING
heading(
  "4. FETCHING THE CHUNK ON DEMAND, AND ONE COPY FOR MANY SEATS (closed form, assumed prices)",
);

const depthFor = (chunks) => (chunks <= 1 ? 0 : Math.ceil(Math.log2(chunks)));
{
  console.log(
    "4a. A seat that keeps NOTHING but the file's leaf hashes (32 bytes per KiB) and fetches the drawn chunks from another operator or a public server when the period's seed is out.\n",
  );
  const rows = [];
  for (const c of A.costShares) {
    const honest = pay - c;
    const lazy = pay - c * (A.hash / A.chunk); // keeps 1/32 of the file as hashes
    rows.push([
      String(c),
      honest.toFixed(3),
      lazy.toFixed(3),
      `${(lazy / honest).toFixed(1)}x`,
    ]);
  }
  console.log(
    "| cost share | honest margin per period | fetch-on-demand margin per period | ratio |",
  );
  console.log("| --- | --- | --- | --- |");
  for (const row of rows) console.log(`| ${row.join(" | ")} |`);
  const d = depthFor(1 << 20);
  for (const m of [1, 8, 16]) {
    const bytes = m * (A.chunk + d * A.hash);
    console.log(
      `fetch for one proof, m = ${m}, a 1 GiB file (depth ${d}): ${int(bytes)} bytes, about ${usd((bytes / 1e9) * A.egressUsdPerGb)} of egress; its seat's price for a period is ${usd((A.keepRateUsd * A.periodSeconds) / A.monthSeconds)} per GiB`,
    );
  }
}
table(
  "4b. What a response window can do. The window is the time between the period's seed being fixed and the last moment a proof counts. Seconds are made up, round figures.",
  [
    "way of cheating",
    "time it needs",
    "a window shorter than this stops it",
    "possible on a chain with 12 s blocks?",
  ],
  [
    [
      "fetch m chunks from a server that is up",
      "0.05 to 2 s",
      "about 0.05 s",
      "no (one block is 12 s; a fast chain 2 s)",
    ],
    [
      "fetch the whole file again",
      "10 s (1 GiB at 100 MB/s)",
      "about 10 s",
      "no, not reliably",
    ],
    [
      "keep the file in cold storage and restore it on demand",
      "minutes to many hours",
      "a few minutes",
      "yes, at a price: honest operators must answer inside it",
    ],
    [
      "keep the file offline (a disk on a shelf)",
      "an hour or more",
      "a few minutes",
      "same",
    ],
  ],
);
console.log(
  `window now = the whole period (${A.periodSeconds / 3_600} h); the operator program's longest wait between rounds is ${A.operatorRoundSeconds} s, so a window of 15 minutes is already three of its rounds`,
);
{
  console.log(
    "\n4c. Many seats of one file held by ONE operator under several addresses, sharing ONE copy (a seat needs its own stake; nothing makes a copy different, so one proof fits every seat).\n",
  );
  console.log(
    "Per seat price 1, deal of T periods, r seats. Sharing saves the storage of r - 1 copies:  saving = (r - 1) x cost share x T.",
  );
  console.log(
    "If the one copy is lost during the deal, all r seats fail together and each is slashed. An honest operator with r separate copies loses each with the same chance p, so it also expects r x p x penalty in slashes:",
  );
  console.log(
    "  expected slashes, sharer:  p x (r x penalty);   honest with r copies:  r x (p x penalty).  The same. So the penalty does not change what sharing saves, whatever its multiple;",
  );
  console.log(
    "  it only changes how the loss arrives (all seats at once), and that part falls on the payer, who loses every copy of the file in one stroke (checked in 7g).",
  );
  console.log(
    `  The table below is a different question: against an operator whose copies NEVER fail, sharing breaks even at the yearly loss rate p = (r - 1) x cost share x 366 / (r x penalty multiple x T). Cost share ${A.costShare}.\n`,
  );
  const cap = (limit) => (limit >= 1 ? "always pays" : pct(limit, 1));
  const xs = [1, 2, 5, 10, 20];
  console.log(
    `| copies shared r | deal (T) | saving per deal, in prices | ${xs.map((xx) => `penalty x${xx}`).join(" | ")} |`,
  );
  console.log(`| --- | --- | --- | ${xs.map(() => "---").join(" | ")} |`);
  for (const r of [2, 3]) {
    for (const d of dealLengths) {
      const cells = xs.map((xx) => {
        const limit = ((r - 1) * A.costShare * 366) / (r * xx * d.periods);
        return limit >= 1 ? "always pays" : pct(limit, 1);
      });
      console.log(
        `| ${r} | ${d.label} (${d.periods}) | ${num((r - 1) * A.costShare * d.periods)} | ${cells.join(" | ")} |`,
      );
    }
  }
  console.log(
    `(read a cell as: sharing one copy still beats an operator that never loses a copy while the yearly chance of losing it is under the cell. The yearly chances in STORAGE-ERASURE.md are ${A.yearlyLoss.map((p) => pct(p, 0)).join(", ")}: a cell above 20% means sharing beats it at all of them and a cell under 2% means at none. Against an honest operator that loses copies at the same rate, sharing pays at every rate and every multiple.)`,
  );
  console.log(
    `At the contract's real take (${(stakeCoverFactor).toFixed(3)} x the penalty, if somebody else calls \`miss\`) each cell is ${(100 * (1 - 1 / stakeCoverFactor)).toFixed(0)}% lower: at penalty x${x}, 2 seats: ${dealLengths.map((d) => `${d.label} ${cap((A.costShare * 366) / (2 * x * stakeCoverFactor * d.periods))}`).join(", ")}; 3 seats: ${dealLengths.map((d) => `${d.label} ${cap((2 * A.costShare * 366) / (3 * x * stakeCoverFactor * d.periods))}`).join(", ")}.`,
  );
}

// ================================================================ 5. COST
heading("5. COST OF MORE CHUNKS PER PROOF (measured gas, then counted)");

{
  const line = GAS_LINE;
  console.log(
    `measured prove gas fit (steady state, cold, period already poked): ${Math.round(line.base)} + ${Math.round(line.slope)} x depth   (largest miss from the ${MEASURED_PROVE_GAS.length} measured points: ${worstMiss(MEASURED_PROVE_GAS, line).toFixed(4)} of the figure)`,
  );
  console.log(
    `one more chunk costs, in execution (measured on a copy of the loop): ${Math.round(EXTRA_LINE.base)} + ${Math.round(EXTRA_LINE.slope)} x depth   (largest miss from its ${MEASURED_EXTRA_CHUNK_GAS.length} points: ${worstMiss(MEASURED_EXTRA_CHUNK_GAS, EXTRA_LINE).toFixed(4)});  in calldata: ${A.chunk} + ${A.hash} x depth bytes`,
  );
  console.log(
    `on top, measured: the first call of a period (if it is the proof) adds ${int(SEED_WRITE_GAS)} to write the seed; a keeper's \`poke\` alone is ${int(POKE_GAS)}; the first proof ever paid to an operator address adds about ${int(FIRST_PAYOUT_EXTRA_GAS)} once.`,
  );
  table(
    "5a. Measured: gas of one `prove` (m = 1, execution only, steady state, cold, period already poked), by file size.",
    ["file", "chunks", "depth", "measured gas", "fit gas"],
    MEASURED_PROVE_GAS.map(([d, g]) => [
      d === 0
        ? "1 KiB"
        : `2^${d} KiB (${d >= 20 ? `${2 ** (d - 20)} GiB` : d >= 10 ? `${2 ** (d - 10)} MiB` : `${2 ** d} KiB`})`,
      int(2 ** d),
      String(d),
      int(g),
      int(line.base + line.slope * d),
    ]),
  );
  const depths = [10, 17, 20, 25];
  table(
    "5b. Calldata bytes, execution gas and whole-transaction gas of one proof, by chunks per proof m and file depth (a depth of 10 is a 1 MiB file, 17 is 128 MiB, 20 is 1 GiB, 25 is 32 GiB). Transaction gas is the larger of the usual price (16 per nonzero byte) and the calldata floor (EIP-7623, 40 per nonzero byte).",
    [
      "depth",
      "m",
      "calldata bytes",
      "execution gas",
      "usual price only",
      "with the floor",
      "which binds",
    ],
    depths.flatMap((d) =>
      MS.map((m) => {
        const t = txGas(m, d);
        return [
          String(d),
          String(m),
          int(t.bytes),
          int(execGas(m, d)),
          int(t.standard),
          int(t.total),
          t.floor > t.standard ? "floor" : "usual",
        ];
      }),
    ),
  );
  console.log(
    "\n(An L2 charges for the same calldata as bytes posted to Ethereum, a different price than gas; this model does not price that.)",
  );

  const sizes = [
    ["1 MiB", 1 << 10],
    ["100 MiB", Math.ceil((100 * 1_048_576) / A.chunk)],
    ["1 GiB", 1 << 20],
    ["10 GiB", 10 * (1 << 20)],
    ["100 GiB", 100 * (1 << 20)],
  ];
  for (const gwei of A.gweiPrices) {
    const dollarsPerGas = gwei * 1e-9 * A.ethUsd;
    table(
      `5c. Gas bill of one proof against what the seat is paid for the period, at ${gwei} gwei and ether at $${A.ethUsd} (made up). "bill / pay" is the proof's cost as a share of what the operator is paid (the price less the pot's ${fee * 100}%). A multiple above 1x means the operator loses money on every proof.`,
      [
        "file",
        "pay per period",
        "m=1 bill",
        "m=1 bill / pay",
        "m=8 bill",
        "m=8 bill / pay",
        "m=8, 12 months of proofs",
      ],
      sizes.map(([label, chunks]) => {
        const d = depthFor(chunks);
        const price =
          ((A.keepRateUsd * chunks * A.chunk) / 2 ** 30) *
          (A.periodSeconds / A.monthSeconds);
        const payPer = price * pay;
        const b1 = txGas(1, d).total * dollarsPerGas;
        const b8 = txGas(8, d).total * dollarsPerGas;
        return [
          label,
          usd(payPer),
          usd(b1),
          times(b1 / payPer),
          usd(b8),
          times(b8 / payPer),
          usd(b8 * T_YEAR),
        ];
      }),
    );
  }
  console.log(
    "\n5d. Smallest file for which one proof's gas is at most 10% of the operator's pay, per period (1-day periods):\n",
  );
  console.log("| gwei | m=1 | m=8 |");
  console.log("| --- | --- | --- |");
  for (const gwei of A.gweiPrices) {
    const dollarsPerGas = gwei * 1e-9 * A.ethUsd;
    const cells = [1, 8].map((m) => {
      // price grows with the file, the bill with its depth: find the file by doubling
      for (let d = 0; d <= 40; d++) {
        const chunks = 2 ** d;
        const price =
          ((A.keepRateUsd * chunks * A.chunk) / 2 ** 30) *
          (A.periodSeconds / A.monthSeconds);
        if (txGas(m, d).total * dollarsPerGas <= 0.1 * price * pay) {
          return d >= 20
            ? `${2 ** (d - 20)} GiB`
            : d >= 10
              ? `${2 ** (d - 10)} MiB`
              : `${2 ** d} KiB`;
        }
      }
      return "more than 1 TiB";
    });
    console.log(`| ${gwei} | ${cells.join(" | ")} |`);
  }
}

// ================================================================ 6. THE RECOMMENDATION IN NUMBERS
heading(
  "6. THE RECOMMENDED SETTING IN NUMBERS: m = 8 chunks per proof, all chunks when the file has 8 or fewer",
);
{
  const m = 8;
  table(
    "6a. A seat that lost f of a file: chance one period catches it, average periods to the catch, and chance it is caught inside 1, 3 and 12 months. Today (m = 1) beside the recommendation (m = 8).",
    [
      "f lost",
      "m",
      "per period",
      "average periods",
      "caught in 1 month",
      "caught in 3 months",
      "caught in 12 months",
    ],
    [0.01, 0.05, 0.1, 0.25, 0.5].flatMap((f) =>
      [1, m].map((mm) => {
        const pass = passWith(1e12, f * 1e12, mm);
        return [
          pct(f, 0),
          String(mm),
          pct(1 - pass, 1),
          num(expectedUntilCaught(pass)),
          ...[T_MONTH, T_QUARTER, T_YEAR].map((t) => pct(1 - pass ** t, 1)),
        ];
      }),
    ),
  );
  table(
    "6b. The smallest fraction lost that is caught at least once within W periods, 95% sure, by chunks per proof m: 1 - 0.05^(1 / (m x W)).",
    ["m", "W=1", "W=3", "W=7", `W=${T_MONTH}`, `W=${T_QUARTER}`, `W=${T_YEAR}`],
    [1, 4, 8, 16, 32].map((mm) => [
      String(mm),
      ...[1, 3, 7, T_MONTH, T_QUARTER, T_YEAR].map((w) =>
        pct(1 - 0.05 ** (1 / (mm * w)), 2),
      ),
    ]),
  );
  const d = depthFor(1 << 20);
  const t1 = txGas(1, d);
  const t8 = txGas(m, d);
  console.log(
    `\ncost, a 1 GiB file (depth ${d}), whole transaction: m = 1: ${int(t1.total)} gas, ${int(t1.bytes)} calldata bytes;  m = 8: ${int(t8.standard)} gas at the usual calldata price (${(t8.standard / t1.total).toFixed(1)}x) or ${int(t8.total)} with the calldata floor (${(t8.total / t1.total).toFixed(1)}x), ${int(t8.bytes)} bytes;  12 months, 1 seat: ${int(t1.total * T_YEAR)} vs ${int(t8.total * T_YEAR)} gas`,
  );
  const dollarsPerGas = A.gweiPrices[0] * 1e-9 * A.ethUsd;
  console.log(
    `at ${A.gweiPrices[0]} gwei and ether at $${A.ethUsd} (made up): 12 months of proofs for one 1 GiB seat cost ${usd(t1.total * T_YEAR * dollarsPerGas)} at m = 1 and ${usd(t8.total * T_YEAR * dollarsPerGas)} at m = 8 (${usd(t8.standard * T_YEAR * dollarsPerGas)} if calldata is charged the usual price only)`,
  );
}

// ================================================================ SIMULATION CHECKS
heading(
  `7. SIMULATION CHECKS (${A.trials.toLocaleString("en-US")} trials each, generator seed 0x${A.seed.toString(16)}): every closed form above is asserted against a random run`,
);

/** Draw `m` chunk indexes of `n`: with repeats allowed, or all different. */
function drawIndexes(n, m, withRepeats) {
  const picked = [];
  if (withRepeats) {
    for (let i = 0; i < m; i++) picked.push(randInt(n));
    return picked;
  }
  const seen = new Set();
  while (picked.length < m) {
    const i = randInt(n);
    if (seen.has(i)) continue;
    seen.add(i);
    picked.push(i);
  }
  return picked;
}

/** A random run passes if none of the drawn chunks is among the first `lost` (which are lost, by symmetry). */
function simulatedPass(n, lost, m, withRepeats, trials) {
  let passes = 0;
  for (let t = 0; t < trials; t++) {
    if (drawIndexes(n, m, withRepeats).every((i) => i >= lost)) passes++;
  }
  return passes / trials;
}

const checks = [];
function check(name, closed, simulated, standardError) {
  const miss = Math.abs(closed - simulated);
  const limit = 5 * standardError + 1e-12;
  const ok = miss <= limit;
  checks.push({ name, closed, simulated, ok });
  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}: closed form ${closed.toPrecision(5)}, simulated ${simulated.toPrecision(5)} (difference ${miss.toExponential(1)}, five standard errors ${limit.toExponential(1)})`,
  );
  assert.ok(
    ok,
    `${name}: closed form ${closed} and simulation ${simulated} differ by more than five standard errors`,
  );
}
const binomialError = (p, trials) => Math.sqrt((p * (1 - p)) / trials);

// 7a. one period, with repeats and all different, small and large files
for (const [n, lost, m, repeats] of [
  [64, 6, 1, true],
  [64, 6, 8, true],
  [64, 6, 8, false],
  [16, 2, 8, true],
  [16, 2, 8, false],
  [8, 1, 8, false],
  [4_096, 41, 16, true],
  [4_096, 41, 16, false],
  [1_024, 512, 4, false],
  [1_024, 10, 1, true],
]) {
  const closed = repeats ? passWith(n, lost, m) : passWithout(n, lost, m);
  const sim = simulatedPass(n, lost, m, repeats, A.trials);
  check(
    `one period: n=${n}, lost=${lost}, m=${m}, ${repeats ? "with repeats" : "all different"} (chance of passing)`,
    closed,
    sim,
    binomialError(closed, A.trials),
  );
}

// 7b. a run of periods: chance of passing P in a row, and the average number of periods a seat lasts in a deal
for (const [n, lost, m, periods] of [
  [1_024, 10, 1, 31],
  [1_024, 10, 8, 31],
  [4_096, 41, 8, 92],
  [4_096, 410, 1, 31],
]) {
  const pass = passWith(n, lost, m);
  let survived = 0;
  let lasted = 0;
  let lastedSquares = 0;
  for (let t = 0; t < A.trials; t++) {
    let p = 0;
    while (p < periods && drawIndexes(n, m, true).every((i) => i >= lost)) p++;
    if (p === periods) survived++;
    const into = Math.min(p + 1, periods); // the period it failed in still counts as one the seat lasted into
    lasted += into;
    lastedSquares += into * into;
  }
  check(
    `P=${periods} periods in a row: n=${n}, lost=${lost}, m=${m} (chance never caught)`,
    pass ** periods,
    survived / A.trials,
    binomialError(pass ** periods, A.trials),
  );
  const closedLasts = expectedLasts(pass, periods);
  const meanLasted = lasted / A.trials;
  const varLasted = Math.max(
    0,
    lastedSquares / A.trials - meanLasted * meanLasted,
  );
  check(
    `periods lasted in a deal of ${periods}: n=${n}, lost=${lost}, m=${m} (average)`,
    closedLasts,
    meanLasted,
    Math.sqrt(varLasted / A.trials),
  );
}

// 7c. the value of a seat to a cheater, played period by period with the real draw over a real set of kept chunks
for (const [n, kept, m, periods, cost] of [
  [4_096, 4_000, 1, 31, 0.5],
  [4_096, 4_000, 8, 31, 0.5],
  [4_096, 3_000, 1, 31, 0.5],
  [4_096, 4_090, 8, 92, 0.3],
  [1_024, 1_020, 1, 366, 0.8],
]) {
  const k = kept / n;
  const closed = seatValue({ periods, q: k ** m, k, cost, x });
  let sum = 0;
  let sumSquares = 0;
  for (let t = 0; t < A.trials; t++) {
    let value = 0;
    for (let p = 0; p < periods; p++) {
      value -= k * cost; // storing what it keeps, this period
      if (drawIndexes(n, m, true).every((i) => i < kept)) value += pay;
      else {
        value -= x * periods; // missed: slashed the whole penalty, and the seat ends
        break;
      }
    }
    sum += value;
    sumSquares += value * value;
  }
  const mean = sum / A.trials;
  const variance = Math.max(0, sumSquares / A.trials - mean * mean);
  check(
    `value of a seat, cheater keeping ${kept}/${n}, m=${m}, ${periods} periods, cost share ${cost}`,
    closed,
    mean,
    Math.sqrt(variance / A.trials),
  );
}

// 7d. waiting for a kinder seed
for (const [n, kept, m, tries] of [
  [1_024, 512, 1, 5],
  [1_024, 512, 4, 25],
  [1_024, 900, 8, 25],
  [1_024, 1_000, 16, 600],
]) {
  const k = kept / n;
  const closed = 1 - (1 - k ** m) ** tries;
  let passes = 0;
  for (let t = 0; t < A.trials; t++) {
    for (let a = 0; a < tries; a++) {
      if (drawIndexes(n, m, true).every((i) => i < kept)) {
        passes++;
        break;
      }
    }
  }
  check(
    `waiting for a kinder seed: keeps ${kept}/${n}, m=${m}, ${tries} tries (chance of passing a period)`,
    closed,
    passes / A.trials,
    binomialError(closed, A.trials),
  );
}

// 7e. the gas fit
{
  const worst = worstMiss(MEASURED_PROVE_GAS, GAS_LINE);
  assert.ok(worst < 0.005, `the gas line misses a measured point by ${worst}`);
  const worstExtra = worstMiss(MEASURED_EXTRA_CHUNK_GAS, EXTRA_LINE);
  assert.ok(
    worstExtra < 0.01,
    `the extra-chunk line misses a measured point by ${worstExtra}`,
  );
  console.log(
    `ok   gas lines: no measured prove point is more than ${(worst * 100).toFixed(2)}% off its line, no extra-chunk point more than ${(worstExtra * 100).toFixed(2)}%`,
  );
}

// 7f. the claims the note makes in words
{
  const honest = honestValue({ periods: T_MONTH, cost: A.costShare });
  assert.ok(honest > 0);
  // with the penalty as it is, no fraction lost beats honest storage, at every cost share the note names (the pay is
  // 0.9 of the price, so a cost share must stay under that), every deal length we use, and m from 1 to 16
  for (const cost of [...A.costShares, 0.88]) {
    for (const d of dealLengths) {
      for (const m of MS) {
        const best = bestCheatingGain({
          periods: d.periods,
          passOf: passByM(m),
          cost,
          x,
        });
        assert.ok(
          best.gain < 0,
          `cheating beats honest at m=${m}, ${d.label}, cost share ${cost}`,
        );
        // and, with NONE of the penalty collected, a seat is worth at most k x T x (pay - cost) (it earns k x (pay - cost) at
        // most in each period it lives, and lives at most T), which is less than honest: the penalty is not what stops it
        for (let i = 0; i <= 60; i++) {
          const lost = GRID_EDGE * (0.99 / GRID_EDGE) ** (i / 60);
          const k = 1 - lost;
          const v = seatValue({
            periods: d.periods,
            q: passByM(m)(k),
            k,
            cost,
            x,
            share: 0,
          });
          assert.ok(
            v <= k * d.periods * (pay - cost) + 1e-9,
            `seat worth more than k x T x (pay - cost) at m=${m}, ${d.label}, cost share ${cost}, lost ${lost}`,
          );
        }
      }
    }
  }
  // the note's claim: one chunk catches a seat that lost f with chance f
  assert.equal(1 - passWith(1e6, 1e4, 1), 1 - (1 - 1e4 / 1e6));
  console.log(
    `ok   with the penalty as it is, no fraction lost beats honest storage for m in 1..16, every deal length and cost shares ${[...A.costShares, 0.88].join(", ")}; with none of the penalty collected a seat is still worth at most k x T x (pay - cost)`,
  );
}

// 7g. sharing one copy does not change the expected slashes: one copy lost with chance p slashes r seats, r copies each lost with chance p slash r x p seats' worth
for (const [r, pd] of [
  [2, 0.1],
  [3, 0.2],
  [3, 0.02],
]) {
  const penalty = x * T_YEAR;
  let sharerSum = 0;
  let sharerSquares = 0;
  let honestSum = 0;
  let honestSquares = 0;
  for (let t = 0; t < A.trials; t++) {
    const sharer = rand() < pd ? r * penalty : 0;
    let honestLoss = 0;
    for (let i = 0; i < r; i++) if (rand() < pd) honestLoss += penalty;
    sharerSum += sharer;
    sharerSquares += sharer * sharer;
    honestSum += honestLoss;
    honestSquares += honestLoss * honestLoss;
  }
  const closed = r * pd * penalty;
  for (const [who, sum, squares] of [
    ["one copy for all seats", sharerSum, sharerSquares],
    ["a separate copy for each seat", honestSum, honestSquares],
  ]) {
    const mean = sum / A.trials;
    const variance = Math.max(0, squares / A.trials - mean * mean);
    check(
      `expected slashes, r=${r} seats, chance ${pd} of losing a copy over a 12-month deal, ${who}`,
      closed,
      mean,
      Math.sqrt(variance / A.trials),
    );
  }
}

const failed = checks.filter((c) => !c.ok);
console.log(
  `\n${checks.length} closed forms checked against a random run, ${failed.length} failed`,
);
assert.equal(failed.length, 0);
