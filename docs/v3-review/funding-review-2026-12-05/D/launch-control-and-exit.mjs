// Lane D: who holds the votes and what leaving pays through a fundraising-kit launch, and what a failed sale leaves.
// Run: node launch-control-and-exit.mjs
// Sources: DaoLaunchKit.sol:159-166 (limits), :460-473 (split and 2-8 milestones of at most 50%), AllocationVoting.sol:160
// (full lane 20% quorum, 66% approval, 48h review, 12h hold), :526-537 (voting supply = total less DAO and excluded
// holders), GraduationExecutor.sol:347-372 (failed sale returns the sale Shares to the DAO), MolochPatched.sol:1615-1650
// (lifting the transfer lock takes a vote and a 30-day notice), D72 (locked team Shares left out of the exit total).
const TOTAL = 10_000_000, SALE = 6_000_000, TEAM = 2_500_000, DAO_RES = 1_500_000;
const RAISE = 50_000;
const floor = RAISE / SALE; // kit minimum target = floor x sale
const fmt = (x) => (typeof x === "number" ? Math.round(x * 10) / 10 : x);

console.log("== 1. Who can pass a full-lane vote (quorum 20% of voting supply, 66% yes of votes cast) ==");
for (const [team, sale] of [[0.25, 0.6], [0.35, 0.6], [0.25, 0.75]]) {
  const t = team * TOTAL, s = sale * TOTAL, dao = TOTAL - t - s;
  const voting = t + s; // DAO-held and excluded holders do not vote
  const teamShare = t / voting;
  const quorumOk = t >= 0.2 * voting;
  console.log(JSON.stringify({ teamPct: team * 100, salePct: sale * 100, daoPct: dao / TOTAL * 100,
    teamShareOfVotingAtLaunch: fmt(teamShare * 100), teamAloneClearsQuorum: quorumOk, teamAloneApproval: "100% of votes cast if buyers abstain" }));
}

console.log("\n== 2. After a failed sale (every bid refunded; sale Shares return to the DAO, GraduationExecutor.sol:347) ==");
{
  const t = TEAM, dao = DAO_RES + SALE; // DAO holds reserve + unsold sale Shares
  const voting = t;
  console.log(JSON.stringify({ votingSupplyAfterFailure: voting, teamShareOfVoting: 100, daoHeldUnits: dao,
    treasuryAfterRefunds: 0, stepsToOwnEverything: ["vote 1: announce lifting the transfer lock (30-day notice, MolochPatched.sol:1617)",
      "vote 2 after the notice: lift the lock and send the DAO's Shares to the team", "about 6 to 7 weeks in all at the default timings"] }));
}

console.log("\n== 3. Milestones: the kit's rule (2 to 8, each at most 50%; zero or one refused, DaoLaunchKit.sol:467-473) ==");
for (const n of [0, 1, 2, 4]) {
  const refused = n < 2 && TEAM > 0;
  console.log(JSON.stringify({ milestones: n, teamSharesPresent: TEAM > 0, kitAccepts: !refused }));
}

console.log("\n== 4. Team Shares with no lock (counterfactual: team free on day one) ==");
{
  const outside = TEAM + SALE; // team free, sale Shares, DAO excluded
  const teamLeaves = TEAM / outside * RAISE;
  const buyersLeftAfter = RAISE - teamLeaves;
  console.log(JSON.stringify({ treasury: RAISE, teamLeaveValueDayOne: fmt(teamLeaves), buyersPaid: RAISE,
    buyersLeftWithIfTeamLeaves: fmt(buyersLeftAfter), buyerLossPct: fmt((1 - buyersLeftAfter / RAISE) * 100) }));
}

console.log("\n== 5. Locked team Shares with two milestones (50/50): the floor after each unlock (D72) ==");
{
  const perUnlock = TEAM * 0.5;
  const paidPerShare = RAISE / SALE;
  const rows = [];
  for (const unlocked of [0, perUnlock, TEAM]) {
    const outside = SALE + unlocked;
    const floorNow = RAISE / outside;
    rows.push({ teamUnlockedShares: unlocked, outsideShares: outside, floorPerShare: Number(floorNow.toFixed(6)),
      buyerExitVsPricePaidPct: fmt((floorNow / paidPerShare - 1) * 100),
      unlockedTeamLeaveValue: fmt(unlocked / outside * RAISE) });
  }
  console.table(rows);
}

console.log("\n== 6. Reading the lock: what it protects (day one) ==");
console.log(JSON.stringify({ lockedTeamShares: TEAM, dayOneTeamExitWithLock: 0, dayOneTeamExitWithoutLock: fmt(TEAM / (TEAM + SALE) * RAISE) }));

console.log("\n== 7. The weekly sale (SecondaryMarket) has no treasury floor: a seller can take less than leaving pays ==");
{
  // SecondaryMarket.sol: the DAO sets min and max price per lot, levels <= 64 (MAX_LEVELS, :59), no floor check (header).
  const shares = 100_000, floorNow = RAISE / SALE, minListing = 0.001, maxListing = 0.02, levels = 64;
  const step = (maxListing - minListing) / levels;
  console.log(JSON.stringify({ lotShares: shares, leavingValuePerShare: Number(floorNow.toFixed(6)),
    listingMinPerShare: minListing, sellerGets: Math.round(shares * minListing), buyerLeavesWith: Math.round(shares * floorNow),
    buyerGainOnOneLot: Math.round(shares * (floorNow - minListing)), priceGridStepPerShare: Number(step.toFixed(6)),
    gridStepAsPctOfFloor: Number((step / floorNow * 100).toFixed(1)) }));
}
