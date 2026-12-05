// Lane D: uniform-price clearing model of the fundraising kit's auction (contracts/src/DaoLaunchKit.sol with the
// Uniswap CCA upstream), plus a founder who bids their own money. Run: node auction-clearing-model.mjs
// SIMPLIFICATION (stated, not hidden): the real CCA releases the sale block by block and clears each block against
// that block's release; here the whole sale clears once against all bids. Price impact of late bids is therefore
// overstated in this model; the mechanics that matter for the findings (no per-wallet cap, self-bids count toward the
// target, uniform price, refund when not reached) are the same.
// Inputs: total Shares 10,000,000; sale 60% (kit minimum, DaoLaunchKit.sol:460); team 25% locked (not sold, not in
// the exit denominator, D72); DAO reserve 15%. Raise target T = floor x sale (kit minimum, DaoLaunchKit.sol:479).
// Bids: honest bidders with lognormal sizes (seeded) summing to D x T; each honest max price uniform in [1x, 4x] floor.
// Founder bid: max 4x floor (the app's cap; the kit itself sets no cap: validationHook is zero, planDaoLaunch hookPerWalletCap null).

const TOTAL = 10_000_000;
const SALE = 6_000_000;
const TEAM = 2_500_000;
const DAO_RES = 1_500_000;

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function normal(r) { return Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r()); }

function honestBids(N, demandDollars, floor, seed) {
  const r = rng(seed);
  const raw = Array.from({ length: N }, () => Math.exp(normal(r) * 1.0));
  const s = raw.reduce((a, b) => a + b, 0);
  return raw.map((x) => ({ amount: (x / s) * demandDollars, max: floor * (1 + 3 * r()), who: "honest" }));
}

// Uniform clearing. Active bids at price p are those with max >= p; they demand amount/p tokens each. The clearing
// price solves demand(p) = SALE, i.e. p = (sum of amounts of bids active at p) / SALE, found by walking bids from the
// highest max down. If that price is below the floor, everything bid at or above the floor fills at the floor.
function clear(bids, floor) {
  const sorted = [...bids].filter((b) => b.max >= floor).sort((x, y) => y.max - x.max);
  let cum = 0;
  let price = null;
  for (let k = 0; k < sorted.length; k++) {
    cum += sorted[k].amount;
    const p = cum / SALE;
    const nextMax = k + 1 < sorted.length ? sorted[k + 1].max : 0;
    if (p <= sorted[k].max && p >= nextMax) { price = Math.max(p, floor); break; }
  }
  if (price === null) price = floor;
  const demandAt = (p) => bids.reduce((acc, b) => (b.max >= p ? acc + b.amount / p : acc), 0);
  const sold = Math.min(SALE, demandAt(price));
  return { price, sold, raised: price * sold, demandAt };
}

function fillOf(bids, price) {
  return bids.map((b) => (b.max >= price ? b.amount / price : 0));
}

function minimalFounderBid(honest, floor, target) {
  // Smallest self-bid at 4x floor that reaches the target (bisection on dollars).
  const base = clear(honest, floor).raised;
  if (base >= target) return 0;
  let lo = 0, hi = 10 * target;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const bids = [...honest, { amount: mid, max: 4 * floor, who: "founder" }];
    if (clear(bids, floor).raised >= target) hi = mid; else lo = mid;
  }
  return hi;
}

const rows = [];
for (const target of [50_000, 250_000]) {
  const floor = target / SALE;
  for (const N of [20, 200]) {
    for (const D of [0.5, 1.0, 3.0]) {
      const honest = honestBids(N, D * target, floor, 7 + N + Math.round(D * 10));
      const c = clear(honest, floor);
      const graduatesAlone = c.raised >= target;
      const B = graduatesAlone ? 0 : minimalFounderBid(honest, floor, target);
      const bids = B > 0 ? [...honest, { amount: B, max: 4 * floor, who: "founder" }] : honest;
      const cc = clear(bids, floor);
      const fills = fillOf(bids, cc.price);
      const founderTokens = B > 0 ? fills[fills.length - 1] : 0;
      const teamAloneQuorum = TEAM >= 0.2 * (TEAM + cc.sold);
      const honestTokens = fills.slice(0, N).reduce((a, b) => a + b, 0);
      const honestMoney = honest.reduce((a, b) => a + b.amount, 0);
      const treasury = cc.raised; // all money paid at the clearing price stays in the DAO treasury (no reserve, D74)
      const outside = cc.sold; // units that can leave: sold Shares (team locked units excluded, D72; DAO units excluded)
      const founderLeave = outside > 0 ? (founderTokens / outside) * treasury : 0;
      const votesFounderSide = TEAM + founderTokens;
      const votingSupply = TEAM + cc.sold;
      rows.push({
        target, floor: floor.toFixed(5), bidders: N, demandXTarget: D,
        clearingXfloor: (cc.price / floor).toFixed(2), soldPct: ((cc.sold / SALE) * 100).toFixed(1),
        graduatesWithoutFounder: graduatesAlone,
        founderSelfBid: Math.round(B), founderBidPctOfTarget: ((B / target) * 100).toFixed(1),
        founderTokens: Math.round(founderTokens), treasury: Math.round(treasury),
        honestMoney: Math.round(honestMoney), honestTokensFilled: Math.round(honestTokens),
        founderLeaveValue: Math.round(founderLeave), founderNetCostIfLeaves: Math.round(B - founderLeave) || 0,
        votesSharePostSaleFounderSide: ((votesFounderSide / votingSupply) * 100).toFixed(1),
        teamAloneVoteShareAtLaunch: ((TEAM / votingSupply) * 100).toFixed(1),
        teamAloneClearsFullLane: teamAloneQuorum,
        honestMoneyAtRiskIfSpent: graduatesAlone ? Math.round(honestMoney) : 0,
      });
    }
  }
}
console.log("Inputs: total 10,000,000 Shares; sale 6,000,000 (60%); team 2,500,000 locked (25%); DAO reserve 1,500,000 (15%).");
console.log("Target = floor x sale (the kit's minimum). Founder self-bid at 4x floor, no cap (kit has no per-wallet cap).");
console.table(rows);
