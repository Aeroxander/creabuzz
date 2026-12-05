// Revenue waiting in the Payouts module is not in the DAO's floor (WeeklyRounds._perUnit reads only the treasury's balance,
// WeeklyRounds.sol:269-278). Payouts.distribute() credits splitBps to holders and sends the rest to the treasury (Payouts.sol:129-139),
// and anyone may call it. Pro-rata model: a buyer who buys u units at the pre-distribution floor T/U and then calls distribute()
// (or waits for someone else to) collects u/U of everything waiting, whatever the split.
// Inputs printed with the results. Node, no dependencies.
const cases = [
  { name: "brief example", U: 100_000, T: 200_000, R: 60_000, split: 0.2, u: 20_000, premium: 0 },
  { name: "same, 10% split", U: 100_000, T: 200_000, R: 60_000, split: 0.1, u: 20_000, premium: 0 },
  { name: "$250k treasury, $100k waiting, 25% split, 5% of units", U: 1_000_000, T: 250_000, R: 100_000, split: 0.25, u: 50_000, premium: 0 },
  { name: "$5k project: $3k waiting, 20% split, 10% of units", U: 500_000, T: 5_000, R: 3_000, split: 0.2, u: 50_000, premium: 0 },
];
const rows = cases.map((c) => {
  const floor = c.T / c.U;                 // pre-distribution floor per unit (treasury only)
  const paid = c.u * floor * (1 + c.premium);
  const holders = c.R * c.split;           // credited pro rata to counting units
  const treasuryIn = c.R - holders;        // goes to the treasury, and is then part of the floor
  const treasuryAfter = c.T + treasuryIn;
  const credit = holders * (c.u / c.U);    // the buyer's own credit
  const leaveAfter = (c.u / c.U) * treasuryAfter; // leaving pays treasury / units, pro rata
  const value = leaveAfter + credit;
  return {
    case: c.name, unitsBought: c.u, paidAtFloor: paid.toFixed(0), valueAfterDistribute: value.toFixed(0),
    buyerGain: (value - paid).toFixed(0), shareOfWaiting: (c.u / c.U).toFixed(3),
    checkUOverU_times_R: ((c.u / c.U) * c.R).toFixed(0),
  };
});
console.log("Each case: units U, treasury T, waiting R, split s, units bought u at floor T/U; distribute() then runs.");
console.table(rows);
