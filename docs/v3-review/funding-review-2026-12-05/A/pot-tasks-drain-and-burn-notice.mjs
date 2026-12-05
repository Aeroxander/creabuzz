// Lane A, pass 5 (team money out, and the Team-burn notice week). BigInt copies of PotMath.cash / quote / credit, with the
// task cap from TaskBook (10% of pot in any 28 days, computed on the pot at take time) and the allowance from
// Treasury.settle (0.10% and 0.20% a day). Usage: node pot-tasks-drain-and-burn-notice.mjs (no dependencies).
const D = 1_000_000n, S = 10n ** 18n, OFF_USD = 1n, OFF_SH = 10n ** 14n;
const min = (a, b) => (a < b ? a : b);
const ceilDiv = (a, b) => (a + b - 1n) / b;
const usd = (x) => `$${Number(x).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const pct = (x) => `${(100 * x).toFixed(1)}%`;
function cash(n, pot, paidIn, b, g) { const a1 = min(pot, paidIn), s = pot - a1; return (n * a1) / b + (n * s) / (b + g); }
function quote(pot, arr, paidIn, b, ge) {
  const x = pot + arr + OFF_USD, aq = paidIn + OFF_USD, bq = b + OFF_SH, mn = min(x, aq), sur = x - mn;
  return { num: mn * (bq + ge) + sur * bq, den: bq * (bq + ge) };
}
function credit(m, n, paidIn, b, pot, ge) {
  const x = pot + OFF_USD, aq = paidIn + OFF_USD, sur = x > aq ? x - aq : 0n;
  const slice = ceilDiv(n * sur, b + OFF_SH + ge);
  let c = m >= slice ? m - slice : 0n;
  if (b !== 0n) c = min(c, (n * paidIn) / b);
  return c;
}
// a join on state st, pricing with `ge` Team Shares (Treasury._price uses G - Z); returns Shares minted
function join(st, a, ge) {
  const f = (a * 200n + 9999n) / 10000n, m = a - f;
  const q = quote(st.pot, 0n, st.paidIn, st.B, ge);
  const n = (m * q.den) / q.num;
  st.paidIn += credit(m, n, st.paidIn, st.B, st.pot, ge); st.pot += m; st.B += n;
  return n;
}

console.log("== 1. Money the team can draw in a year (pot not refilled): allowance and task cap together ==");
for (const pot of [5_000, 50_000, 250_000]) {
  for (const rate of [0.001, 0.002]) {
    // each day: allowance = rate x pot; every 28 days tasks may take 10% of the pot (paid in full)
    let p = pot, drawnAllow = 0, drawnTasks = 0;
    for (let day = 0; day < 365; day++) {
      const a = p * rate; p -= a; drawnAllow += a;
      if (day % 28 === 27) { const t = p * 0.10; p -= t; drawnTasks += t; }
    }
    console.log(`pot ${usd(pot)}, allowance ${rate * 100}% a day: team takes ${usd(drawnAllow)} by allowance and ${usd(drawnTasks)} by tasks in a year; ${pct(1 - p / pot)} of the starting pot gone; ${usd(p)} left`);
  }
}
console.log(`task cap alone (no allowance): 13 windows of 10% of the pot -> ${pct(Math.pow(0.9, 13))} of the start left`);

console.log("\n== 2. The Team-burn notice week: leave pays on all Team Shares, a join is priced without the announced burn ==");
{
  // $50,000 in (49,000 paid-in after the 2% fee), then $50,000 of outside money is in the pot (released)
  const st = { pot: 100_000n * D, paidIn: 49_000n * D, B: 4_900_000n * S, G: 10_000_000n * S };
  const Z = 5_000_000n * S; // half the Team Shares announced to burn (one unit of notice)
  const vNow = Number(cash(S, st.pot, st.paidIn, st.B, st.G)) / 1e6;
  const q = quote(st.pot, 0n, st.paidIn, st.B, st.G - Z);
  const vJoin = Number(q.num) / Number(q.den) * 1e18 / 1e6;
  const vBurn = Number(cash(S, st.pot, st.paidIn, st.B, st.G - Z)) / 1e6;
  console.log(`one backer Share: ${vNow.toFixed(6)} $ on the leave price during the notice; a joiner's price during the notice ${vJoin.toFixed(6)} $; ${vBurn.toFixed(6)} $ once the burn has run`);
  const hold = 1_000_000n * S;
  const leaveNow = Number(cash(hold, st.pot, st.paidIn, st.B, st.G)) / 1e6;
  const leaveAfter = Number(cash(hold, st.pot, st.paidIn, st.B, st.G - Z)) / 1e6;
  console.log(`a holder of 1,000,000 Shares who leaves in the notice week is paid ${usd(leaveNow)}; after the burn the same Shares would be paid ${usd(leaveAfter)}; the notice week moves ${usd(leaveAfter - leaveNow)} to those who stay`);
  // a joiner who buys 1,000,000 Shares in the notice week and leaves at once (the join is applied to the state first)
  // a joiner pays $15,152 (gross, 2% fee taken inside join) in the notice week, priced without the burn, then leaves at once
  const jj = { pot: st.pot, paidIn: st.paidIn, B: st.B };
  const paid = 15_152n * D;
  const nJoin = join(jj, paid, st.G - Z);
  const back = cash(nJoin, jj.pot, jj.paidIn, jj.B, st.G);
  console.log(`a joiner who pays ${usd(paid / D)} (the 2% fee of $303.04 is inside that) for ${Number(nJoin / S).toLocaleString("en-US")} Shares in the notice week and leaves at once is paid ${usd(back / D)}`);
}
