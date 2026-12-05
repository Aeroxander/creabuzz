# Lane D: auction, rounds and market (contracts/src, with the kit, the app's launch planner and the weekly sale)

Worktree: `/Volumes/ExternalSSD/Applications/creabuzz-v6.5` (branch `lite-plus`). No file under `contracts/` was edited;
no forge test was written (see "Chain check" below). Nothing under `web/`, `app/` or the other docs was edited.

## Scripts (node, no dependencies; run from this folder)

| Script | What it computes | Printed (summary) |
|---|---|---|
| `auction-clearing-model.mjs` | Uniform-price clearing of the kit's sale (6M of 10M Shares, team 25% locked, reserve 15%), a $50k and a $250k target, 20 and 200 honest bidders, honest demand 0.5x / 1x / 3x the target, and the founder's minimal self-bid (4x top price) to graduate | Honest demand at 0.5x: founder must bid 50% of the target (25,000 or 125,000), gets 3.0M of 6.0M sold, holds 64.7% of votes with the team, leaves with the same money back (net 0). At 1x: graduates alone at the floor. At 3x: clears at 1.86-1.99 x floor, treasury 150,000 or 750,000 |
| `launch-control-and-exit.mjs` | §1 full-lane vote share at launch; §2 control after a failed sale; §3 milestone counts the kit accepts; §4 day-one team exit with no lock; §5 floor after each unlock; §6 lock reading; §7 weekly sale listing below the leaving value | §1 team = 29.4% of voting supply (25/60/15), 36.8% (35/60/5), 25% (25/75/0); team alone clears the 20% quorum in all three. §2 after failure: voting supply 2,500,000, team 100%, DAO holds 7,500,000. §3 0 and 1 milestones refused, 2 and 4 accepted. §4 team free: team takes 14,706 of 50,000, buyers left with 35,294 (-29.4%). §5 floor per Share 0.008333 -> 0.006897 (-17.2%) after one 50% unlock -> 0.005882 (-29.4%) after both. §7 seller at 0.001 gets 100 per 100k Shares, buyer leaving gets 833 (+733) |
| `minimum-raise-check.mjs` | The smallest raise the kit accepts (target = floor x sale; no other size rule) across three unit counts and four floors | 1M units at $0.00001 -> $6; at $0.01 -> $6,000. 10M units at $0.01 -> $60,000. 1B units at $0.00001 -> $6,000. Nothing at 100,000 |
| `weekly-rounds-settle-floor.mjs` | Whether a funding tranche at its lowest step passes WeeklyRounds' settle check, for every micro-USDC floor from $1.000000 to $1.100000 (R3 status) | 99,000 of 100,001 floors fail (99%). Example: floor 1,000,001 gives lowest price 1,020,001, needs 1,020,002 |

## Settings table (lane D: auction, rounds, market)

| Setting | Value | Where | Who can change it |
|---|---|---|---|
| Sale share | at least 60% of all Shares | DaoLaunchKit.sol:460; daoLaunch.ts:396 | fixed |
| Team share | at most 35% | DaoLaunchKit.sol:461 | fixed |
| DAO reserve | at most 20% | DaoLaunchKit.sol:462 | fixed |
| Milestones (team present) | 2 to 8, each at most 50%, summing to exactly 100% | DaoLaunchKit.sol:464-473; daoLaunch.ts:41-51, 492-507 | fixed |
| Team with 0 or 1 milestone | refused | DaoLaunchKit.sol:467; daoLaunch.ts:492 | fixed |
| Raise target | at least floor x sale Shares | DaoLaunchKit.sol:479; daoLaunch.ts:559 | fixed |
| Minimum raise | none (D227's 100,000 is in contracts/next/src/Launcher.sol:178 only) | — | — |
| Bid top price | none in the kit (validation hook null); web default 2x floor, editable (RecordBidDialog.tsx:94-103); 4x cap in app/market (market-calls.ts:27) and contracts/next MinBid.sol:22 | auctionPlan.ts:494; daoLaunch.ts:599 | — |
| Auction release | straight line over the sale window (uniformAuctionSteps) | auctionPlan.ts:241-260 | fixed by the plan |
| Governance opens | at the sale's claim block | DaoLaunchKit.sol:445 | fixed |
| Full lane (lane 0) | 20% quorum of voting supply; 66% yes of votes cast; 48h review; 12h hold; used for treasury-scale actions | AllocationVoting.sol:39-41, 160 | a vote, 5-60% quorum, 50.01-90% approval |
| Bounded lane (lane 1) | 10%; 55%; 24h; 6h | AllocationVoting.sol:161 | a vote |
| Voting supply | total less the DAO's Shares and excluded holders (sale, auction, burn) | AllocationVoting.sol:526-537 | — |
| Transfer lock | on from the start; lifting needs a vote and 30 days' notice | MolochPatched.sol:1615-1650 | a vote |
| Leaving | always on; kit DAO has no exit fee (no FundingTerms published) | D73; DaoLaunchKit.sol (no terms) | — |
| Yearly issuance cap (kit) | 10% of exit Shares; a vote can lower it | DaoLaunchKit.sol:166 | a vote, lower only |
| Failed sale | every bid refunded; the unsold sale Shares go to the executor, then `recoverFailedLaunch` (callable only by the treasury, the DAO) sends them to the DAO | GraduationExecutor.sol:347-372 | — |
| Weekly sale (SecondaryMarket) | bidding 3 days, settle 2 days, every 7 days; price levels at most 64, set per round by the DAO; fee 0; no treasury floor | SecondaryMarket.sol:59, 69-73, 228-238; header line 29 | the DAO, by vote |
| Old weekly rounds (WeeklyRounds, deprecated, D185) | 3 days bidding, 2 days settle, 1,024 steps of max(1% of floor, minStep), cut 20% of gain, funding bids at least 2 steps above floor | WeeklyRounds.sol:90-102, 255-256, 241-246, 501 | deprecated; not in the manifest (DeployLaunchKit.s.sol:17) |
| minStep | one cent per whole unit (not re-verified: scripts/sepolia-deploy.sh no longer names it; the old rounds contract is not deployed) | — | — |
| Funding notice | 30 days; exit fee at most 5%, waived under notice | FundingTerms.sol (publish 117-127; exitFeeOf) | fixed; fee lower only |

## Auction mechanics, checked against the code

- Graduation is `currencyRaised >= requiredCurrencyRaised` (ContinuousClearingAuction.sol:167-168); every filled bid counts, the founder's included.
- If the sale does not graduate, every bid is refunded in full (`exitBid`, ContinuousClearingAuction.sol:499-501) and the sweep returns all sale Shares to the tokens recipient (:693-699), which is the executor; `recoverFailedLaunch` then sends them to the DAO (GraduationExecutor.sol:347-372).
- Uniform clearing: the price solves sum(amount / p) over bids with max >= p = sale Shares; bids above it fill whole, bids below it are not filled. The model in `auction-clearing-model.mjs` uses that rule. It ignores the block-by-block release (the real CCA clears each block against that block's release), so late-bid price impact is not modelled. The release is 1/n of the sale per block (n blocks for the window; uniformAuctionSteps), so a bid placed late can only fill against the last blocks' supply. This is a reasoned limit, not a computed number.
- The kit sets the auction's validation hook to zero (auctionPlan.ts:494 via `hook: null`, daoLaunch.ts:703-707). There is no per-wallet cap and no closing window. contracts/src/hooks has AllowlistHook.sol and TrustGatedHook.sol; neither is wired into the kit.
- Founder and team wallets may bid: the kit refuses only the DAO, executor, auction and kit as team seats (DaoLaunchKit.sol:456); nothing refuses a team wallet as a bidder.

## Previous findings, status today

| Finding (2026-10-31 review) | Status | Evidence |
|---|---|---|
| R1 1-wei ETH voids a round | still open (for the rounds on the FundingTerms path) | FundingTerms.sol `_oneAsset` (275-282): `dao.balance != 0` reverts; called at opening and settling (216, 240) |
| R2 a token made up by a buyer blocks every tranche | still open | FundingTerms.sol `flag` (170-177): only a non-zero balance of Shares or Loot is needed |
| R3 funding round cannot settle at its lowest step | still open in code; the path is deprecated | WeeklyRounds.sol:255-256, 368-370; verified by `weekly-rounds-settle-floor.mjs` (99% of floors from $1.00 to $1.10) |
| R4 one-cent step too coarse | still open in code; the setting is not in the current manifest | WeeklyRounds.sol:255-256; DeployLaunchKit.s.sol:17 |
| R5 Loot holders have no way out in the app | still open | web RagequitPanel.tsx:425, 550, 695 (`lootToBurn: 0n`) |
| R6 awards uncapped after money comes in | still open (contributor path) | ContributorKit.sol NO_CAP (:86); the kit's 10% cap is only for the raise kit |
| R7 a limit raise waives the fee for 30 days, even over a round already selling | still open | FundingTerms.sol `publish` (117-127): any raise sets `activeFrom = now + NOTICE`; `exitFeeOf` (268-271) returns 0 before it |
| R8 money waiting outside the treasury is outside the price check | still open | Payouts.sol `distribute` (129-139) anyone-called; settle checks only the treasury's balance (WeeklyRounds.sol:368-370) |
| R9 holders' rounds price against cash only | still open | WeeklyRounds `open` (209-223) does not call the one-asset check; `_oneAsset` is used only by funding (216, 240) |
| R10 accepting a token accepts any later amount | still open | FundingTerms.sol `accept` (159-164) |
| D1 founder limits apply to one wallet | still open, and worse: D218 (owner, 16 Nov) allows one reviewer with quorum one | ContributorKit.sol:130 (founder at most a third), :132 (not the founder's own address), :121-122 (one reviewer allowed) |
| D2 one vote can end later decisions | still open | MolochPatched.sol:1234-1240 (`setMinYesVotesAbsolute`, `setQuorumAbsolute` unbounded); `setQuorumBps` at most 10,000 only (:1229-1232) |
| D3 voting no can make a decision pass | still open | AllocationVoting.sol:489 (quorum counts yes, no and abstain) |
| D4 founder decides alone longer than the docs say | still open | AllocationVoting.sol:160 (full lane 20% quorum, 66%); this lane adds D2 below |
| D5 reviewers risk nothing | still open | ContributorKit.sol: no bond field; D218 also removed the second reviewer |

Overtaken: the weekly sale moved to SecondaryMarket (D179, D185; DeployLaunchKit.s.sol:17). FundingTerms names a rounds contract
through `reserve`, `settle` and `currency` (FundingTerms.sol, IFundingRounds); SecondaryMarket has none of them (`grep reserve` finds nothing),
so a funding sale has no live rounds contract today. R3, R4 and R9 apply to WeeklyRounds only.

## Findings (lane D ids in the report)

- **D1 founder self-bid graduates a raise with their own money**: `auction-clearing-model.mjs`, rows 0 and 3 (50% demand) and 6 and 9.
- **D2 team alone passes a treasury-scale vote from governance start**: `launch-control-and-exit.mjs` §1; AllocationVoting.sol:39-41, 160, 489, 526-537.
- **D3 failed raise hands the team every vote**: `launch-control-and-exit.mjs` §2; GraduationExecutor.sol:347-372; MolochPatched.sol:1615-1650.
- **D4 milestones: zero or one refused; the lock protects early exit only; progress dilutes after unlocks**: `launch-control-and-exit.mjs` §3-§6; DaoLaunchKit.sol:464-473; ShareVesting.sol exists and is not used.
- **D5 no minimum raise**: `minimum-raise-check.mjs`; DaoLaunchKit.sol:479; daoLaunch.ts:559; Launcher.sol:178 (contracts/next only).
- **D6 previous findings still open**: the status table above.
- **D7 weekly sale can clear below leaving value**: `launch-control-and-exit.mjs` §7; SecondaryMarket.sol:25-29, 59, 228-238.
- **D8 auction price discovery: caps, closing window and the pot comparison**: see the comparison below.

## Pot comparison (brief, owner's question)

- Exit any day: the kit DAO lets every holder leave at the pro-rata floor any day (D73, no fee), but the floor moves with
  every spend, and treasury-scale spends pass on the team's votes alone in about 60 hours if holders do not vote (D2).
  The pot's design (JOIN-LEAVE-DESIGN, as summarised in PLAN-V2's header) has no votes; contracts/pot was not re-read in this lane.
- Revenue: in the kit, money reaches holders only through the treasury, pro-rata leaving or a vote; Payouts.sol splits
  revenue when someone calls `distribute` (R8).
- Founder control: in the kit the team holds 25-35% and votes from governance start (D2); the self-bid can add 50% of the
  sale (D1). The pot has no sale, so the price cannot be bought by a bid.
- Simplicity for a non-crypto person: the kit needs a sale, a clearing price, a notice, a vote and a claim; leaving is one button.

## Chain check

Not run. The fundraising kit needs the Uniswap CCA, the GraduationExecutor, the launch factory and the summoner on a fork; the
setup is heavy, and the instructions say to write the scenario as a proposed test when the setup fails. Proposed test (not
written, not run):
1. Deploy the kit with a $50k target, floor $0.00833, 6M sale Shares, team 2.5M (2 milestones), reserve 1.5M.
2. Founder wallet bids 25,000 at max 4x floor; honest wallet bids 25,000 at max 2x floor.
3. Assert: sale graduates; founder holds 3,000,000 sale Shares; voting supply is 8,500,000 (team 2.5M plus sold 6.0M); team plus founder hold 5,500,000 of it (64.7%); founder's exit after claim returns 25,000 (no fee).
4. Founder proposes a transfer of the treasury to a team wallet in the full lane; assert it passes with no other votes after 60 hours.
5. Failure variant: honest bid 10,000 only; assert the sale refunds, `recoverFailedLaunch` moves 6,000,000 to the DAO, and the team holds 100% of votes.

## Questions for the expert (from lane D)

1. Should a raise's target count money from the founder and team wallets? If not, what per-wallet cap or allowlist (AllowlistHook.sol) is sound?
2. What notice should a treasury-scale spend have while holders can leave at the floor (today 48h review plus 12h hold, lane 0)?
3. Time vesting for team Shares (ShareVesting.sol) instead of a milestone hold-back: does it match "progress is only a signal"?
4. What is the smallest raise a kit should accept (D227 says 100,000)?
5. Should the weekly sale's listing have a floor at leaving value, and who sets it?
