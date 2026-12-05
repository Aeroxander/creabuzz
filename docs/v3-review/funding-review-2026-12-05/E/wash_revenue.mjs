// Wash revenue, marked to the pot: a founder sends their own dollars to the pot as "outside revenue" (addRevenue:
// no fee, counted at face in joins, paid to leavers only once in the pot). New backers then join at the price that
// counts that money, and every holder is valued at the same settled pot (cash() for backers, teamCash() for Team
// Shares, as leave() and leaveTeam() pay). Compared with a no-wash baseline with the same backers.
// Exact integer replica: pot_model.mjs (contracts/pot/src/PotMath.sol and Treasury.sol). Node, no dependencies.
import { newProject, join, cash, teamCash, dollars, shares } from "./pot_model.mjs";

const D = (x) => BigInt(Math.round(x * 1e6)); // dollars -> micro-dollars
const WEI = (x) => BigInt(x) * 10n ** 18n;     // Shares -> wei

function scenario({ teamPool, fee = 200n, seed = 50_000, joiners = 100_000, wash = 0, washWhen = "before", vested = 1 }) {
  const p = newProject(fee, WEI(teamPool));
  const sn = join(p, "seed", D(seed));
  if (wash > 0 && washWhen === "after") { p.pot += D(wash); }
  if (wash > 0 && washWhen === "before") { p.arriving = D(wash); }
  const jn = join(p, "joiners", D(joiners));   // joiners pay the wash at face while it is still arriving
  if (p.arriving > 0n) { p.pot += p.arriving; p.arriving = 0n; } // settled: the wash is now in the pot
  const gf = (p.g * BigInt(Math.round(vested * 1e6))) / 1_000_000n; // founder's claimed Team Shares
  const b = p.b, g = p.g, paidIn = p.paidIn, pot = p.pot;
  const seedValue = dollars(cash(sn, pot, paidIn, b, g));
  const joinerValue = dollars(cash(jn, pot, paidIn, b, g));
  const founderValue = dollars(teamCash(gf, pot, paidIn, b, g));
  const restValue = dollars(pot) - seedValue - joinerValue - founderValue; // left for unclaimed Team Shares
  return { seedValue, joinerValue, founderValue, restValue, pot: dollars(pot), paidIn: dollars(paidIn), sharesJoiner: shares(jn), sharesSeed: shares(sn) };
}

const teamPools = [1_000_000, 10_000_000, 100_000_000];
const rows = [];
for (const teamPool of teamPools) {
  for (const vested of [1, 0.5]) {
    const base = scenario({ teamPool, vested, wash: 0 });
    for (const washWhen of ["before", "after"]) {
      const w = scenario({ teamPool, vested, wash: 50_000, washWhen });
      rows.push({
        teamPoolShares: teamPool, claimedTeamShare: vested, washWhen,
        founderWashCost: -50_000,
        founderValueBaseline: +base.founderValue.toFixed(0),
        founderValueWithWash: +w.founderValue.toFixed(0),
        founderNetGain: +(w.founderValue - base.founderValue - 50_000).toFixed(0),
        joinersPaid100k: 100_000,
        joinersValueWithWash: +w.joinerValue.toFixed(0),
        joinerNetWithWash: +(w.joinerValue - 100_000).toFixed(0),
        seedNetGain: +(w.seedValue - base.seedValue).toFixed(0),
      });
    }
  }
}
console.log("Inputs: 2% fee; seed backer $50,000 first; wash $50,000 (no fee); joiners pay $100,000 after the seed;");
console.log("founder holds the whole Team pool; claimed share as shown; values are the settled pot split by cash(), teamCash().");
console.log("'before' = joiners join while the wash is still arriving (counted at face); 'after' = wash already in the pot.\n");
console.table(rows);
