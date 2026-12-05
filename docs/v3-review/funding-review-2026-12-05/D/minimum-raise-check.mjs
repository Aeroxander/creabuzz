// Lane D: the smallest raise the fundraising kit accepts, and what graduating it costs a founder who bids their own money.
// Run: node minimum-raise-check.mjs
// Sources: DaoLaunchKit.sol:479 (raise target must be at least floor x sale, the only size rule in the kit),
// packages/creaton-core/src/launchpad/daoLaunch.ts:559 (the same rule in the app), :553-556 (target above zero);
// no minimum raise appears in either (D227 asks for 100,000; that rule is in contracts/next/src/Launcher.sol:178 only).
// Graduation counts every filled bid, including the founder's (CCA: requiredCurrencyRaised vs currencyRaised), and a
// founder bid is refunded by leaving pro rata when no leaving fee applies (no terms published, FundingTerms not used).
const cases = [
  { name: "1M units, sale 60%", total: 1_000_000 },
  { name: "10M units, sale 60%", total: 10_000_000 },
  { name: "1B units, sale 60%", total: 1_000_000_000 },
];
const rows = [];
for (const c of cases) {
  const sale = c.total * 0.6;
  for (const price of [0.00001, 0.0001, 0.001, 0.01]) {
    const target = price * sale;
    rows.push({ case: c.name, floorPerUnit: price, saleUnits: sale, smallestAcceptedRaise: Math.round(target),
      founderOwnMoneyToGraduate: Math.round(target) });
  }
}
console.log("Smallest raise the kit accepts = floor x sale Shares (no other size rule). Founder bids own money to graduate.");
console.table(rows);
