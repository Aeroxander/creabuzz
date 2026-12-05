// Lane D: does a funding tranche in WeeklyRounds.sol ever fail its own settle check at its lowest step? (R3 status)
// Run: node weekly-rounds-settle-floor.mjs
// Sources: WeeklyRounds.sol:255-256 (step = floor x STEP_BPS / 10000, floored, at least minStep), :241-246 (a funding
// tranche's lowest step is at least two steps above the floor), :368-370 (settle refuses a price below 1.02 x floor
// now: priceAt x 10000 < floorNow x (10000 + 100 x 2)), :422-425 (priceAt = floor + step x stepIndex).
// Units: micro-USDC per whole unit (6 decimals). WeeklyRounds is deprecated (D185), but FundingTerms still names any
// rounds contract, so the check is reported as code status.
const STEP_BPS = 100n;
let fails = 0, total = 0;
const examples = [];
for (let F = 1_000_000n; F <= 1_100_000n; F++) {
  total++;
  const step = (F * STEP_BPS) / 10_000n; // floored, as the contract does (minStep is 10,000 micro-USDC, a cent, deployed)
  const stepUsed = step > 10_000n ? step : 10_000n;
  const priceLowest = F + 2n * stepUsed;
  const settleOk = priceLowest * 10_000n >= F * (10_000n + STEP_BPS * 2n);
  if (!settleOk) {
    fails++;
    if (examples.length < 3) examples.push({ floorMicroUSDC: F.toString(), lowestPriceMicroUSDC: priceLowest.toString(), neededMicroUSDC: ((F * 10_200n + 9_999n) / 10_000n).toString() });
  }
}
console.log(JSON.stringify({ floorsChecked: "1.000000 to 1.100000 USD, every micro-USDC", total, failsAtLowestStep: fails,
  failSharePct: Number((fails / total * 100).toFixed(2)), examples }));
