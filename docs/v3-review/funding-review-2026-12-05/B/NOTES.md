# Lane B: pot ownership and money paths, including revenue

Reviewer B, 2026-12-05. Worktree: `creabuzz-v6.5`, branch `lite-plus`. Contracts were read only and not edited. No forge test was
written or run (see "Not done").

## What was read (the code is the truth)

| What | Where | Used for |
|---|---|---|
| Price, credit, cash, team cash | `contracts/pot/src/PotMath.sol` (`quote`, `credit`, `cash`, `teamCash`, `paidInCut`) | every number in the scripts |
| Join, take-out, Team take-out, revenue, allowance, arrival, wind-down | `contracts/pot/src/Treasury.sol` (`join` 344, `leave` 395, `leaveTeam` 435, `settle`/`_settled` 469 and 916, `draw` 516, `addRevenue` 582, `_windDown` 729) | the money paths |
| Team pool, grants, vesting, burns | `contracts/pot/src/Vester.sol` (`grant` 158, `claim` 195, `_vested` 334, `burnAfterWindDown` 250), `ShareToken.sol` (`initialize` 54, mints the pool to the Vester) | who can claim what, when |
| Launch limits and defaults | `contracts/pot/src/Launcher.sol` (`Terms`, `MAX_TEAM_POOL`, `MAX_RATE_PPM`), `contracts/pot/script/DeployPot.s.sol` | settings table |
| App copy | `app/src/features/launch/launch-terms.ts` (defaults at lines 18-19; team-pool copy line 88; allowance copy line 81); `app/src/features/launch/launch.test.tsx:198` | what backers are told |
| Design claims | `docs/next-version/JOIN-LEAVE-DESIGN.md` (2.2, 2.4, 2.5, worked numbers), `docs/next-version/MVP-PLAN.md` (lines 90-95, 174) | claims checked against code |
| Earlier review | `docs/v3-review/FUNDING-REVIEW-2026-10-31.md` | not repeated (it predates the pot; the pot is `contracts/pot`, not the kit) |

Searches: no "Stripe" in `app/src` or `web/src`. `addRevenue` is callable by anyone, has no fee, and needs an approve first.
Decision rows: the pot's join/leave design has no row in `DECISIONS.md`; D137 (contracts frozen until the pilots) and D78/D122 (revenue
pledge and payouts) are the nearest rows. The pot itself is the step-1 build in `contracts/pot/README.md`.

## Scripts (all `python3 -I`, stdlib only; each prints its own inputs)

- `pot_model.py`: integer-exact transcription of the pot's money rules (`quote`, `credit`, `cash`, `teamCash`, join, leave,
  team leave, `addRevenue` stream, settle with allowance box and cap, Vester vesting clock). Self-test: `python3 -I pot_model.py`.
  **Prints PASS against the design doc's own worked numbers**: worked leave (1M backer Shares leave with 11,111; 1M Team Shares with
  1,111); worked quote (100 paid gives 11,501.80 Shares exact; the doc rounds to 11,502, the contract floors to 11,501; a presentation
  difference only); first dollar gives 98 Shares after the 2% fee.
- `timing_trader.py`: a trader joins 1 second before, or 1 second after, a $2k / $10k / $25k payment into a $50k pot, then leaves at
  once, at 3.5 days, or at 7 days. Team pool 0 and 10,000,000; rate 0.10% a day; weekly check-ins.
- `revenue_split_12m.py`: $50k at launch, 0.10%/day allowance drawn weekly, founder holds the whole pool and claims what vests;
  12 payments of $2,000 (days 15, 45, ... 345) on chain vs kept off chain vs no revenue. Pools 10M, 40M, 100M. Read at day 365.
- `premium_and_stages.py`: a $10k backer joins at day 365 (premium and team gain); ownership table by stage.
- `team_split_and_wash.py`: (A) revenue split once backers are whole and the pool is fully vested and claimed, raises $5k, $50k,
  $250k; (B) a founder sends their own $50k as "revenue" in launch and after-a-year states.
- `settings_and_drain.py`: settings table (values with file references) and the allowance drain with no revenue.
- `quiet_wind_down.py`: check-ins to day 180 then silence; burn of unvested Team Shares.

## Settings built (pass 1, the lane's part)

| Setting | Value | Set where, by whom | Note |
|---|---|---|---|
| Allowance rate | 0.10% a day (1,000 ppm) default; ceiling 0.20% (2,000) | Launch sheet (`launch-terms.ts:19`); founder, once at launch | a 0.10% rate drains 30.6% of the pot a year with no revenue |
| Allowance box cap | 7 days of accrual on pot + box | fixed | box returns to pot on wind-down |
| Join fee | 2% (200 bps); ceiling 5% | platform, for new projects | fee is held in `feesOwed`, not in the pot |
| Team pool | 10,000,000 default; ceiling 100,000,000 | founder once at launch | counted in `G` from birth, claimed or not |
| Vesting | 13-unit cliff, 104 units linear, on active time | fixed | at 52 weeks, 50% vested |
| Check-in | window 2 units; wind-down by anyone after 26 quiet units | fixed | quiet wind-down burns unvested Team Shares |
| Outside money | evenly over 1 unit (7 days); joiners pay it at face; leavers paid on what has arrived | fixed | a leaver before the end forfeits the rest to stayers |
| Take-out fee | none | fixed | |
| Team take-out | only claimed Team Shares, on the pot above paid-in | fixed | |

Drain with no revenue (`settings_and_drain.py`): 0.02% a day = 7.04% a year ($3,520 on $50k); 0.10% = 30.59% ($15,297 on $50k);
0.20% = 51.84% ($25,922). The 0.02% row is a lower example for comparison, not an app value.

## Ownership by stage (`premium_and_stages.py`, $50k raise, 10M pool, 0.10%/day)

| Stage | Backer Shares | Team pool counted | Pot | Paid-in | Backers' cash if all leave | Founder's claimable |
|---|---|---|---|---|---|---|
| Launch | 32.9% | 67.1% | 49,000 | 49,000 | 49,000 | 0 |
| Day 90, no revenue | 32.9% | 67.1% | 50,547 | 49,000 | 49,509 | 0 |
| Day 180, allowance only | 32.9% | 67.1% | 51,961 | 49,000 | 49,974 | 478 |
| Day 365, $24k revenue on chain | 32.9% | 67.1% | 54,159 | 49,000 | 50,697 | 1,731 |
| Day 365, no revenue | 32.9% | 67.1% | 33,972 | 49,000 | 33,972 | 0 |

Percentages are of Shares counted (backer Shares plus all Team Shares, unclaimed pool included). Money goes by paid-in first,
then surplus shared by backer Shares plus all Team Shares counted.

## Money paths (pass 3, who gains and loses, and whether they can see it)

| Path | Who triggers | Who gets it | Effect on a holder | Can a loser see it in time? |
|---|---|---|---|---|
| Join | anyone | pot (backers), fee to platform | new Shares priced at pot/Shares plus surplus slice | yes, but a join is not a loss to holders (checked: `premium_and_stages.py`, Part 1: team gain one unit, immediate take-out returns the amount paid less the fee) |
| Allowance (weekly draw) | runner or agent | runner (team), out of pot | pot falls at 0.10% a day; the cut takes surplus first, then paid-in (with no surplus, as in the no-revenue case, it takes paid-in directly) | yes (rate is public, the box is visible); a leaver cannot get box money, so a leaver bears their share of the accrual only |
| Take-out (leave) | any holder | leaver, out of pot | leaver paid paid-in plus surplus share; stayers keep the rest pro rata | yes, any day, no fee, no wait |
| Team take-out | Team holders | Team holder, out of surplus over paid-in only | takes g/(B+G) of surplus | visible in the pot and the Vester balance |
| Outside money (addRevenue) | anyone | pot over 7 days | pro-rata to Shares at the time it arrives; leavers during the stream forfeit the unarrived part | visible (event with the end time), but a 7-day window is open to a trader who joins before the call |
| Wind-down | anyone after 26 quiet units; or runner | box to pot; unvested Team Shares burned after one more unit | backers' share of future surplus rises | yes, the check-in gap is public |
| Tasks, notes | runner, payees | out of pot, locked | not in this lane's focus | |

## Findings and their scripts (summary)

1. Default allowance drains the backers' money by about 31% a year before any revenue; the first ~$15k of revenue goes 100% to backers
   (refilling paid-in). `settings_and_drain.py`, `revenue_split_12m.py` (no-revenue column). Copy for Team Shares says they "can never
   take a backer's money" (`launch-terms.ts:88`), true for the Team Shares but not for the allowance, whose annual size the copy does not
   state.
2. Routing revenue on chain costs the founder: $24k in 12 monthly payments into a $50k pot; founder ends $18,456 worse on chain than
   keeping the cash; backers gain $16,724. Nothing in contracts or app requires routing (no Stripe path in code).
3. The team's share of revenue depends on the raise size, because the pool is fixed at birth: 95.3% at $5k, 67.1% at $50k, 29.0% at
   $250k (fully vested, claimed). At 12 months only 7% of revenue is claimable.
4. Faking revenue: a founder who holds the whole pool sends $50k of their own money through `addRevenue` and gets back $47,632 on a
   $5k raise (cost $2,368), $33,327 on $50k (cost $16,673), $13,996 on $250k (cost $36,004).
5. Timing trader: joining 1 second before a $10k payment into a $50k pot and leaving 1 second after loses 2.00 per 100 (the fee); holding
   through the 7-day arrival gains 14.65 per 100 with no team pool and 4.53 per 100 with the 10M pool. Leaving at 3.5 days gains about half.
6. Quiet wind-down: after 26 quiet units anyone can wind down; the unvested pool (7,335,165 of 10,000,000 in the case) burns and backers'
   share of future surplus goes from 32.9% to 64.8%.

## Holds (checked, and they hold)

- Premium pricing: a $10k backer who joins above paid-in is charged the per-share surplus value, so the team's claimed Shares gain
  zero (`premium_and_stages.py`: team gain 1 unit at the 10M pool, 0 at 40M; an immediate take-out returns the $9,800 paid after the fee).
  The team cannot claim a joiner's premium at the moment of joining.
- Team Shares only claim above paid-in: `teamCash` uses `max(pot - paidIn, 0)`; the allowance and wind-down paths keep paid-in first.
- The box returns to the pot on wind-down (`_windDown`), so runner's undrawn allowance is not kept by the team.
- Conservation in `revenue_split_12m.py` (ON-CHAIN): $49,000 + $24,000 - $18,787 drawn = $54,159 in the pot, with the rest in the box.
- Design worked numbers (leave, quote) reproduce in `pot_model.py`.

## Reproduce

```
cd docs/v3-review/funding-review-2026-12-05/B
python3 -I pot_model.py && python3 -I timing_trader.py && python3 -I revenue_split_12m.py
python3 -I premium_and_stages.py && python3 -I team_split_and_wash.py && python3 -I settings_and_drain.py && python3 -I quiet_wind_down.py
```

## Not done, and limits

- No forge test was written or run. The Python is a transcription of the contract formulas, checked against the design doc's worked
  numbers, not against the chain. A confirming test would be: in `contracts/pot/test/`, launch with `Launcher`, join $50k, weekly
  `checkIn` and `settle`, draw the box, `addRevenue` $2k monthly, `claimable`/`claim` the vested Team Shares, and compare the pot after 365
  days with `revenue_split_12m.py` ON-CHAIN ($54,158.89 pot, $1,731.17 founder claim). Propose it as an after-pilots test (D137 freeze).
- The "theory" column in `timing_trader.py` is a rough pro-rata marker, not used in any finding.
- Assumptions: door always open (weekly check-ins), no tasks (no locked money), no agents, no forfeits, no price moves in the Shares market
  (Shares are plain tokens, so a secondary price can differ from leave-value).
- The Shares market is not modelled: a holder who sells Shares at a market price (possibly above leave-value) is outside these numbers.

## Fixes (for the owner and the expert, not applied)

- Setting: lower the launch-sheet allowance default (`launch-terms.ts:19`); at 0.02% a day the no-revenue drain is 7% a year.
- App copy: state the yearly drain beside "a share of what is left" (`launch-terms.ts:81`), and say the team's share of revenue depends
  on the pool size against the money raised.
- Deploy/app setting: size the default Team pool to the raise (a pool that is a fixed share of backer Shares), instead of 10M for every raise.
- Contract change after the pilots (D137): a founder reward for routed revenue or a revenue-linked clock (the design rejects a clock
  that can be washed, `JOIN-LEAVE-DESIGN.md` 2.4), and a rule that new Shares earn arriving money only after one unit of holding.
- App/copy: "revenue" means dollars received, not verified customers; show who sent the money. A simulation case for a founder's wash.
