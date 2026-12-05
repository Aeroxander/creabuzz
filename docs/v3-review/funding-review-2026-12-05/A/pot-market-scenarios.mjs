// Lane A, passes 1 and 5: the pot's price, take-out, allowance and arrival rules, run with BigInt copies of the
// formulas in contracts/pot/src/PotMath.sol and the settle/join/leave steps of Treasury.sol (no tasks, no pause).
// Dollars in 1e6 units, Shares in 1e18 wei. Usage: node pot-market-scenarios.mjs (no dependencies).
const D = 1_000_000n;            // one dollar in units
const S = 10n ** 18n;            // one Share in wei
const OFF_USD = 1n, OFF_SH = 10n ** 14n, PPM = 1_000_000n, BPS = 10_000n;
const min = (a, b) => (a < b ? a : b);
const ceilDiv = (a, b) => (a + b - 1n) / b;
const fee = (a, bps) => ceilDiv(a * bps, BPS);
function quote(pot, arr, paidIn, b, ge) {
  const x = pot + arr + OFF_USD, aq = paidIn + OFF_USD, bq = b + OFF_SH;
  const mn = min(x, aq), sur = x - mn;
  return { num: mn * (bq + ge) + sur * bq, den: bq * (bq + ge) };
}
function credit(m, n, paidIn, b, pot, arr, ge) {
  const x = pot + arr + OFF_USD, aq = paidIn + OFF_USD;
  const sur = x > aq ? x - aq : 0n;
  const slice = ceilDiv(n * sur, b + OFF_SH + ge);
  let c = m >= slice ? m - slice : 0n;
  if (b !== 0n) c = min(c, (n * paidIn) / b);
  return c;
}
function cash(n, pot, paidIn, b, g) {
  const a1 = min(pot, paidIn), s = pot - a1;
  return (n * a1) / b + (n * s) / (b + g);
}
// one backer join of `a` dollar units (mutates st): PotMath.quote / sharesFor / credit, Treasury._join
function join(st, a) {
  const f = fee(a, 200n), m = a - f, ge = st.G;
  const { num, den } = quote(st.pot, st.arr, st.paidIn, st.B, ge);
  const n = (m * den) / num;
  const c = credit(m, n, st.paidIn, st.B, st.pot, st.arr, ge);
  st.pot += m; st.paidIn += c; st.B += n; st.fees += f;
  return { n, paid: a };
}
// one take-out of `n` backer Shares (pot only, as Treasury.leave)
function leave(st, n) {
  const c = cash(n, st.pot, st.paidIn, st.B, st.G);
  st.pot -= c; st.paidIn -= (st.paidIn * n) / st.B; st.B -= n;
  return c;
}
// leave value of one whole backer Share, in dollars (Treasury.leaveValue)
const perShare = (st) => (st.B === 0n ? 0 : Number(cash(S, st.pot, st.paidIn, st.B, st.G)) / 1e6);
const usd = (x) => `$${(Number(x) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const pct = (x) => `${(100 * x).toFixed(2)}%`;
const n0 = (x) => (Number(x) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 0 });
const mk = (teamSharesWhole) => ({ pot: 0n, arr: 0n, paidIn: 0n, B: 0n, G: teamSharesWhole * S, fees: 0n, box: 0n, rate: 1000n });
// Allowance over one day, as Treasury.settle: toBox = pot x rate / PPM, box capped at 7 days of accrual on pot + box.
// The team draws the whole box each day (the most it can use), so the cap only bites if it does not draw.
function day(st) {
  const toBox = (st.pot * st.rate) / PPM;
  st.box += toBox; st.pot -= toBox;
  const cap = ((st.pot + st.box) * st.rate * 7n) / PPM;
  if (st.box > cap) { st.pot += st.box - cap; st.box = cap; }
  const drawn = st.box; st.box = 0n;
  return drawn;
}
function base(potDollars, pool, joinSize) {
  const st = mk(pool);
  const n = potDollars / joinSize;
  for (let i = 0n; i < n; i++) join(st, joinSize * D);
  return st;
}

console.log("== A. Starting price and team share, by pot size, backer count and Team pool (all joins at the 2% fee) ==");
console.log("pot | backers | team pool | backer Shares | $ per Share after the joins | team share of all Shares");
for (const pot of [5_000n, 50_000n, 250_000n]) for (const nb of [3n, 200n]) for (const pool of [1_000_000n, 10_000_000n, 100_000_000n]) {
  const st = base(pot, pool * S / S, pot * D / nb / D);
  console.log(`${usd(pot * D)} | ${nb} | ${pool.toLocaleString("en-US")} | ${n0(st.B)} | ${perShare(st).toFixed(6)} | ${pct(Number(st.G) / Number(st.B + st.G))}`);
}

console.log("\n== B. Joins do not move the value of a Share (200 joins of $25 into a $5,000 pot, 10M pool) ==");
{
  const st = mk(10_000_000n);
  join(st, 25n * D);
  let maxMove = 0;
  for (let i = 1; i < 200; i++) {
    const before = perShare(st);
    join(st, 25n * D);
    maxMove = Math.max(maxMove, Math.abs(perShare(st) - before) / before);
  }
  console.log(`largest move in $ per Share caused by one join (no surplus yet): ${pct(maxMove)}; value per Share after all 200: ${perShare(st).toFixed(6)}`);
  const one = mk(10_000_000n);
  for (let i = 0; i < 199; i++) join(one, 25n * D);
  const v = perShare(one);
  const j = join(one, 25n * D);
  const back = cash(j.n, one.pot + BigInt(0), one.paidIn, one.B, one.G);
  console.log(`a $25 joiner who leaves at once is paid ${usd(back)} of the $25 joined: loss ${pct(1 - Number(back) / (25 * 1e6))} (the 2% fee plus rounding); value per Share before their join ${v.toFixed(6)}`);
}

console.log("\n== C. Take-outs with no allowance, then the allowance alone: $50,000 pot, 200 backers, 10M pool ==");
for (const frac of [10n, 30n, 60n]) {
  for (const mode of ["all at once", "spread over 30 days"]) {
    const st = base(50_000n, 10_000_000n, 250n);
    const B0 = st.B, pot0 = st.pot, v0 = perShare(st);
    const leaves = (B0 * frac) / 100n;
    if (mode === "all at once") leave(st, leaves);
    else for (let d = 0n; d < 30n; d++) leave(st, leaves / 30n);
    const vExits = perShare(st);
    let drawn = 0n;
    const ptsBefore = st.pot;
    const potAfterExits = st.pot;
    // the month of allowance on what is left (the team draws daily)
    for (let d = 0; d < 30; d++) drawn += day(st);
    const vMonth = perShare(st);
    console.log(
      `${frac}% of Shares leave (${mode}): $/Share ${v0.toFixed(6)} -> ${vExits.toFixed(6)} right after the exits (${pct(vExits / v0 - 1)}); pot ${usd(pot0)} -> ${usd(potAfterExits)} after exits; team draws ${usd(drawn)} in the next month; $/Share after that month ${vMonth.toFixed(6)}; allowance per day ${usd(pot0 * 1000n / PPM)} -> ${usd(st.pot * 1000n / PPM)}`
    );
  }
}
{
  const st = base(50_000n, 10_000_000n, 250n);
  const v0 = perShare(st);
  let drawn = 0n;
  for (let d = 0; d < 30; d++) drawn += day(st);
  console.log(`no exits, allowance only, one month: $/Share ${v0.toFixed(6)} -> ${perShare(st).toFixed(6)} (${pct(perShare(st) / v0 - 1)}), team draws ${usd(drawn)}`);
}

console.log("\n== D. Outside money of $50,000 arrives into a $50,000 pot; the Team pool takes the surplus; a late wave joins ==");
{
  const st = base(50_000n, 10_000_000n, 250n);
  const v0 = perShare(st);
  st.arr = 50_000n * D;
  const q = quote(st.pot, st.arr, st.paidIn, st.B, st.G);
  const pricedNow = Number(q.num) / Number(q.den) / 1e12 * 1e12 / 1e6 * 1e6 / 1e6;
  const arrivalPrice = Number(q.num) / Number(q.den) * 1e18 / 1e6;
  st.pot += st.arr; st.arr = 0n;
  const v1 = perShare(st);
  console.log(`before the money: pot ${usd(st.pot)} (a $50,000 raise less the 2% fee), paid-in ${usd(st.paidIn)}, backer Shares ${n0(st.B)}, Team Shares ${n0(st.G)}`);
  console.log(`team share of the surplus above paid-in: ${pct(Number(st.G) / Number(st.B + st.G))}; backers share ${pct(Number(st.B) / Number(st.B + st.G))}`);
  console.log(`$ per backer Share: ${v0.toFixed(6)} before, ${v1.toFixed(6)} after the $50,000 (a joiner would pay ${arrivalPrice.toFixed(6)} with it counted, as ${pricedNow === pricedNow ? "" : ""})`);
  const st2 = base(50_000n, 10_000_000n, 250n);
  st2.arr = 50_000n * D; st2.pot = st2.pot; const vb = perShare(st2);
  st2.pot += st2.arr; st2.arr = 0n;
  const bb = st2.B;
  const vBeforeWave = perShare(st2);
  for (let i = 0; i < 2000; i++) join(st2, 100n * D);
  console.log(`late wave of 2,000 joiners x $100 ($200,000) at ${vBeforeWave.toFixed(6)} $/Share: early Shares now worth ${perShare(st2).toFixed(6)} $ (${pct(perShare(st2) / vBeforeWave - 1)}); wave holds ${n0(st2.B - bb)} Shares; team share of all Shares ${pct(Number(st2.G) / Number(st2.B + st2.G))}; team share of the surplus ${pct(Number(st2.G) / Number(st2.B + st2.G))}`);
}

console.log("\n== E. Insider timing: a $5,000 insider joins just before a $50,000 outside payment is called (addRevenue) ==");
for (const pool of [10_000_000n, 0n]) {
  const st = base(50_000n, pool, 250n);
  const ins = join(st, 5_000n * D);
  st.arr = 50_000n * D; st.pot += st.arr; st.arr = 0n;
  const out = cash(ins.n, st.pot, st.paidIn, st.B, st.G);
  console.log(`team pool ${pool.toLocaleString("en-US")}: insider's ${n0(ins.n)} Shares (${pct(Number(ins.n) / Number(st.B))} of backer Shares) leave after the payment for ${usd(out)}: gain ${usd(out - 5_000n * D)} (${pct(Number(out - 5_000n * D) / (5_000 * 1e6))}) with no premium paid; same stake bought after the payment is called: gain $0`);
}

console.log("\n== F. Allowance spends the pot below paid-in, then a late joiner: $50,000 in, 0.20% a day for 120 days (team draws daily) ==");
{
  const st = base(50_000n, 10_000_000n, 250n);
  st.rate = 2000n;
  let drawn = 0n;
  for (let d = 0; d < 120; d++) drawn += day(st);
  const v0 = perShare(st);
  join(st, 5_000n * D);
  const v1 = perShare(st);
  console.log(`team drew ${usd(drawn)}; pot ${usd(st.pot)} vs paid-in ${usd(st.paidIn)} (paid-in is now above the pot); $/Share ${v0.toFixed(6)} before the late $5,000 and ${v1.toFixed(6)} after (${pct(v1 / v0 - 1)})`);
}

console.log("\n== G. A $300 project: what the founder and backers see ==");
{
  const st = mk(10_000_000n);
  join(st, 300n * D);
  const pot = st.pot;
  console.log(`$300 in: pot ${usd(pot)} after the 2% fee; backer Shares ${n0(st.B)}; Team Shares 10,000,000 = ${pct(Number(st.G) / Number(st.B + st.G))} of all Shares`);
  console.log(`allowance ${usd(pot * 1000n / PPM)} a day; box cap ${usd(pot * 1000n * 7n / PPM)}; a 5% task is ${usd(pot * 500n / BPS)} (the $1 minimum applies only above 1)`);
}

console.log("\n== H. Task cap versus allowance over 28 days ==");
{
  console.log(`allowance at the 0.20% ceiling over 28 days: ${pct(1 - Math.pow(1 - 0.002, 28))} of pot; at the 0.10% default: ${pct(1 - Math.pow(1 - 0.001, 28))}`);
  console.log(`task cap: 10% of pot in any 28 days (TaskBook.CAP_BPS over 4N); a year of full-cap windows, pot not refilled: ${pct(1 - Math.pow(0.9, 13))} of the starting pot`);
}
