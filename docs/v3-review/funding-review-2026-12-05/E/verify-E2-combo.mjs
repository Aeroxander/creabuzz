// Skeptic check for E2: does a fresh-wallet join just before outside money arrives (the E4 pattern) add anything
// for a founder who holds the whole Team pool? Compares each case with the same money arriving and no trader.
// Uses the exact replica in pot_model.mjs. Founder claims all Team Shares at the end (leaveTeam on all of them).
import { newProject, join, leave, leaveTeam, dollars } from "./pot_model.mjs";
const D = (x) => BigInt(Math.round(x * 1e6));
const WEI = (x) => BigInt(x) * 10n ** 18n;

// money: outside money arriving (any sender); trader: fresh-wallet join of the founder before it arrives
function run({ teamPool, seed, money, trader }) {
  const p = newProject(200n, WEI(teamPool));
  join(p, "seed", D(seed));
  if (money > 0) p.arriving = D(money);
  let tShares = 0n;
  if (trader > 0) tShares = join(p, "founderFreshWallet", D(trader));
  if (p.arriving > 0n) { p.pot += p.arriving; p.arriving = 0n; }
  let traderCash = 0;
  if (trader > 0) traderCash = dollars(leave(p, "founderFreshWallet", tShares));
  const teamCash = dollars(leaveTeam(p, "founder", p.g));
  return { founderGross: traderCash + teamCash, paid: trader };
}

const rows = [];
for (const teamPool of [10_000_000, 100_000_000]) {
  for (const seed of [5_000, 50_000]) {
    const money = 50_000;
    const noTrader = run({ teamPool, seed, money, trader: 0 });       // outside money arrives, founder takes no part
    const withTrader = run({ teamPool, seed, money, trader: 100_000 }); // founder's fresh wallet pays 100k before it arrives
    const noMoneyNoTrader = run({ teamPool, seed, money: 0, trader: 0 });
    rows.push({
      teamPool, seed,
      // founder's gain from money arriving, no trader (Team side share of 50k)
      founderFromMoneyNoTrader: +(noTrader.founderGross - noMoneyNoTrader.founderGross).toFixed(2),
      // extra the founder gets from the trader, net of the 100k paid: negative means a loss
      traderIncrementalToFounder: +(withTrader.founderGross - noTrader.founderGross - 100_000).toFixed(2),
    });
  }
}
console.table(rows);
