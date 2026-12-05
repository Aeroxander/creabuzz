// Scale of the wash: what a founder pays (net of what their Team Shares give back) for "revenue" of 10x the money raised,
// at three raise sizes and two Team pool sizes. Founder holds the whole Team pool; Team Shares count fully vested.
// Net = Team cash on the settled pot minus the wash. Seed backers raise the money at the start; new backers join after
// the wash at the price that counts it. Exact integer model: pot_model.mjs. Node, no dependencies.
import { newProject, join, cash, teamCash, dollars, shares } from "./pot_model.mjs";
const D = (x) => BigInt(Math.round(x * 1e6));
const WEI = (x) => BigInt(x) * 10n ** 18n;
const out = [];
for (const raised of [5_000, 50_000, 250_000]) {
  for (const teamPool of [10_000_000, 100_000_000]) {
    for (const withJoiners of [false, true]) {
      const wash = raised * 10;
      const p = newProject(200n, WEI(teamPool));
      join(p, "seed", D(raised));
      const base = (() => { const q = structuredClone({ ...p, log: [] }); return q; })();
      // baseline: same backers, no wash
      const pb = newProject(200n, WEI(teamPool)); join(pb, "seed", D(raised));
      if (withJoiners) join(pb, "joiners", D(raised));
      const baseTeam = teamCash(WEI(teamPool), pb.pot, pb.paidIn, pb.b, pb.g);
      // wash: founder's money arrives in the pot (the wash is known to the founder, fee-free)
      p.pot += D(wash);
      if (withJoiners) { join(p, "joiners", D(raised)); }
      const teamWash = teamCash(WEI(teamPool), p.pot, p.paidIn, p.b, p.g);
      const founderNet = dollars(teamWash) - dollars(baseTeam) - wash;
      out.push({
        raisedUSD: raised, washUSD: wash, teamPoolShares: teamPool, newBackersAfterWash: withJoiners ? raised : 0,
        backerSharesNow: +shares(p.b).toFixed(0),
        founderNetCostUSD: +(-founderNet).toFixed(0),
        costPerDollarOfFakeRevenue: +((-founderNet) / wash).toFixed(4),
      });
    }
  }
}
console.log("Inputs: 2% fee; founder holds the whole Team pool; wash = 10 x the money raised; Team Shares fully counted.");
console.table(out);
