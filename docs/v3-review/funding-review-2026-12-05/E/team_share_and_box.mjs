// Two numbers a backer is shown or not shown: (1) the Team's side's share of any money above what backers put in,
// as app/src/features/pot/pot-words.ts teamPartPercent computes it (teamCounted / (backers + teamCounted)), for a raise
// bought at the opening price; (2) the allowance box cap at the default rate: Treasury._settled caps the box at
// (pot + box) x rate x 7 days (ratePpm default 1000 = 0.10% a day, max 2000), which a take-out does not pay (leave() pays pot only).
// Node, no dependencies. Opening price from pot_model.mjs (exact join at the first Share).
import { newProject, join, dollars, shares } from "./pot_model.mjs";
const D = (x) => BigInt(Math.round(x * 1e6));
const WEI = (x) => BigInt(x) * 10n ** 18n;
const rows = [];
for (const raised of [5_000, 50_000, 250_000]) {
  for (const teamPool of [10_000_000, 100_000_000]) {
    const p = newProject(200n, WEI(teamPool));
    join(p, "seed", D(raised));
    const b = shares(p.b), g = teamPool;
    rows.push({ raisedUSD: raised, teamPoolShares: teamPool, backerSharesAfterRaise: Math.round(b),
      teamSideSharePct: Math.floor((g * 100) / (b + g)), backersShareOfRevenuePct: (100 * b / (b + g)).toFixed(2),
      backersCutOf50kRevenueUSD: (50_000 * b / (b + g)).toFixed(0) });
  }
}
console.log("(1) Team's side share and backers' share of a 50,000 USD surplus, by raise and Team pool:");
console.table(rows);
const cap = [];
for (const pot of [50_000, 250_000]) {
  const rate = 1000; // ppm a day (default)
  const boxCap = pot * rate * 7 / 1_000_000; // cap = (pot+box) x rate x 7 at steady state, box ~ pot x 0.007
  cap.push({ potUSD: pot, ratePctPerDay: 0.1, boxCapUSD: boxCap.toFixed(0), boxCapPctOfPot: (rate * 7 / 10000).toFixed(2) });
}
console.log("(2) Allowance box that a take-out does not pay (full box, default rate):");
console.table(cap);
