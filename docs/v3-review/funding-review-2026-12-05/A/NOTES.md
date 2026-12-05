# Lane A: pot settings and market conditions (2026-12-05)

Scope: `contracts/pot` at branch `lite-plus` (worktree `creabuzz-v6.5`, clean tree). Passes 1 (settings table) and 5
(market conditions), plus the parts of 3 and 6 that the pot's price and money rules need. Contracts were read, not edited.
No forge test was written or run (the optional chain check was skipped to keep the lane inside its budget; the arithmetic
below is from BigInt copies of the formulas and should be confirmed by a forge test before the expert pass, see "Proposed
forge cases").

Files in this folder:
- `pot-settings-table.mjs` prints the settings table (values read from the contract constants) and the day-counts on a real
  network and on test networks.
- `pot-market-scenarios.mjs` runs joins, take-outs, the allowance, revenue arrival, insider buys, spend-down and the $300
  project (BigInt copies of `PotMath.quote/credit/cash` and `Treasury.join/leave/settle`).
- `pot-tasks-drain-and-burn-notice.mjs` runs the yearly draw ceiling (allowance plus task cap) and the Team-burn notice week.

Run with `node <file>` (no dependencies). Dollars are 6-decimal units; Shares are 18-decimal wei.

## 1. Settings table (every number that shapes ownership or money in the pot)

Read from `contracts/pot/src` at this commit. "Who" is who can change it after birth.

| Setting | Value | Where set | Who can change it |
|---|---|---|---|
| Platform fee on a join | 2% default (`FEE_BPS` 200); ceiling 5% (`Treasury.MAX_FEE_BPS` 500) | Launcher `Platform.feeBps`, copied into each Treasury at birth | the platform admin (`Launcher.setSettings`) for projects launched after the change; a founder sees `settingsHash` and is refused if it moved |
| Fee rounding | up to 1 unit (`PotMath.fee`) | code | none |
| Smallest join | $1 (`MIN_JOIN` 1e6) | code | none |
| Smallest / largest outside payment | $1 / 1e30 units (`MIN_REVENUE`, `MAX_REVENUE`) | code | none |
| Price of the first Share | about $0.01 (`PotMath.OFFSET_USD` 1 unit, `OFFSET_SHARES` 1e14 wei) | code | none |
| Allowance rate | founder sets at launch, 0 to 2,000 ppm a day (0.20%); app default 0.10% (1,000 ppm) | `Launcher.Terms.ratePpm` | the founder: lower at once (`setRate`); raise by proposal, applied after one unit (`proposeRate`/`applyRate`) |
| Allowance box cap | 7 days of accrual on pot plus box (`Treasury._settled`) | code | none |
| Allowance accrues only inside the check-in window | last check-in + 2N | `Treasury.activeEnd` | derived |
| Check-in window | 2 units (14 days) | `CHECK_IN_MULT` 2 | none; the check-in is a hash the runner posts, the contract checks no content |
| Quiet wind-down (anyone may) | 26 units with no check-in (182 days) | `WIND_MULT` 26 | none |
| Team pool | founder sets once, 0 to 100,000,000 Team Shares; app default 10,000,000 | `Launcher.Terms.teamPool`; `MAX_TEAM_POOL` 100e24 | the founder, once |
| Earlier-backer reserve (deploy option) | up to 1,000,000,000 Shares in the Team supply from birth, never burned; script refuses above 100M unless `EARLIER_ALLOW_LARGE=1` | `EarlierGrants.MAX_EARLIER_POOL`, deploy `EARLIER_TOTAL` | the deployer, once, first hour |
| Vesting | 104 units of active time (728 days), cliff 13 units (91 days) | `Vester.VEST_MULT`, `CLIFF_MULT` | none |
| Protected (earlier) grant | 365 calendar days, no cliff, never forfeited | `Vester.PROTECTED_LENGTH` | none |
| Forfeit notice | 1 unit before the burn; a member's own exit keeps the accrued part | `Vester._announce` | none |
| Grants per member | 8 ordinary, 8 protected; minimum 1 Team Share | `Vester.MAX_GRANTS_PER_MEMBER`, `MIN_GRANT` | none |
| Team take-out | only the part of the pot above paid-in, shared over backer plus Team Shares (`leaveTeam`) | code | none |
| Backer take-out | any day, no fee, no vote; paid on the pot only (not the box, not arriving money) | `Treasury.leave` | none |
| Outside money arrival | released evenly over 1 unit; joiners pay at face; leavers paid on the pot only | `Treasury.addRevenue` | none |
| Task notice | 2N + 1 unit per 1,400 ten-thousandths: 14.5 days for a 1% task, 16.5 days for 5% | `TaskBook.noticeFor` | none |
| Task take window | 1 unit (7 days) after the notice | `TaskBook.noticeFor` | none |
| Task deadline after take | 2 units (14 days) | `TaskBook.DUE_MULT` | none |
| Task size | up to 5% of the pot; minimum $1 | `TaskBook.MAX_SHARE_BPS`, `MIN_TASK` | none |
| Task cap | 10% of the pot taken in any 28 days (4 units) | `TaskBook.CAP_BPS`, `CAP_WINDOW_MULT` | none |
| Tasks open at once | 8 | `TaskBook.MAX_OPEN` | none |
| Who may not take a task | the runner and Pair signers only (`_isTeamSeat`); any other wallet may take an open task | `Treasury.takeTask` | none |
| Runner pays a task | runner chooses the amount up to what was set aside (`acceptTask`) | `Treasury.acceptTask` | the runner |
| Holder pause (deploy switch, default off) | one third of backer Shares parked for a full day stops `draw` and `announceTask` | `HolderPause.LINE_DIVISOR` 3; deploy `HOLDER_PAUSE` | the deployer, at deploy time |
| Agent daily dollar limit | $25 default | deploy `AGENT_USD`; `Launcher.setSettings` for new projects | admin |
| Agent daily Team limit | pool / 1000 | `Launcher.AGENT_SHARE_DIV` | none |
| Time unit N, real network | exactly 7 days (`REAL_UNIT`); the Launcher refuses anything else off a test network | code | none |
| Time unit N, test network | any multiple of 168 s on chain 31337 or 11155111 | `Launcher._set` | the deployer or admin on test networks only |
| Raise target, minimum, failure state | none in the contract | n/a | n/a |

Day-counts on a real network (N = 7 days): check-in window 14 days, quiet wind-down 182 days, cliff 91 days, vesting 728
days, 1% task notice 14.5 days, 5% task notice 16.5 days, take window 7 days, deadline after take 14 days, task cap window 28
days, allowance "day" 1 day.

Day-counts on a test network with N = 168 s (the smallest allowed): check-in window 336 s; allowance "day" 24 s; 5% task
notice 396 s; 7 days of box cap fills in 168 s. See finding 7.

## 2. Ranges tried (pass 1 extremes)

- Pot sizes: $5,000, $50,000, $250,000 (gross raise; the 2% fee leaves 98% in the pot). Backers: 3 and 200. Team pool:
  1M, 10M (app default), 100M (contract ceiling). Allowance: 0.10% and 0.20% a day. Fee: 2% (and 5% by arithmetic).
- Output: `pot-market-scenarios.mjs` sections A to H; `pot-tasks-drain-and-burn-notice.mjs` sections 1 and 2;
  `pot-settings-table.mjs`.

## 3. Printed results (the numbers the findings use)

Section A (first-join price and team share of all Shares, 2% fee):

| Pot | Backers | Team pool | Backer Shares | $ per Share | Team share of all Shares |
|---|---|---|---|---|---|
| $5,000 | 200 | 1M | 490,000 | 0.010000 | 67.11% |
| $5,000 | 200 | 10M | 490,000 | 0.010000 | 95.33% |
| $5,000 | 200 | 100M | 490,000 | 0.010000 | 99.51% |
| $50,000 | 200 | 1M | 4,900,000 | 0.010000 | 16.95% |
| $50,000 | 200 | 10M | 4,900,000 | 0.010000 | 67.11% |
| $50,000 | 200 | 100M | 4,900,000 | 0.010000 | 95.33% |
| $250,000 | 200 | 1M | 24,500,000 | 0.010000 | 3.92% |
| $250,000 | 200 | 10M | 24,500,000 | 0.010000 | 28.99% |
| $250,000 | 200 | 100M | 24,500,000 | 0.010000 | 80.32% |

The price per Share is the same for 3 and 200 backers and for every pool: the first-Share price is set by the offset, not
by the team pool. The pool only changes who gets the surplus above paid-in.

Section B: 200 joins of $25 into $5,000 move $/Share by 0.00% per join (max); a $25 joiner who leaves at once gets $24.50.

Section C (50,000 raise, 200 backers, 10M pool, 0.10% a day): take-outs of 10%, 30%, 60% of Shares, all at once or
over 30 days, leave the value per Share at $0.010000 (0.00% move). The month of allowance alone moves it to $0.009704
(-2.96%). Pot after the exits: $44,100 (10%), $34,300 (30%), $19,600 (60%). Team draws in the next month: $1,304, $1,014,
$580 (with the allowance on what is left), against $1,449 with no exits. Allowance per day: $49 falls to $42.8, $33.3, $19.0.

Section D (a $50,000 raise, then $50,000 of outside money arrives, released): before $49,000 in the pot, paid-in $49,000.
Team share of the surplus (above paid-in) 67.11%, backers 32.89%. Value per backer Share $0.010000 before, $0.013355
after. A late wave of 2,000 joiners at $100 ($200,000) at $0.013355 leaves early Shares at -0.01%; the wave holds 14.7M
Shares.

Section E (insider): a $5,000 insider joins just before a $50,000 payment is called. With the 10M pool: 490,000 Shares
(9.09% of backer Shares) leave for $6,492, a gain of $1,492 (29.8%) with no premium. With no Team pool: $9,445, a gain of
$4,445 (88.9%). Bought after the payment is called: gain $0.

Section F (spend-down): $50,000 in, 0.20% a day for 120 days, the team draws every day: team draws $10,465, pot $43,436
against paid-in $53,900 (paid-in is above the pot). Value per Share falls from $0.010000 to $0.007864 (-21.4%). A late $5,000
joiner pays $0.007864 and the value after is unchanged (0.00%).

Section G ($300): pot $294 after the fee, backer Shares 29,400, Team Shares 10,000,000 = 99.71% of all Shares. Allowance
$0.29 a day, box cap $2.06, a 5% task $14.70.

Section H: allowance at the 0.20% ceiling over 28 days 5.45% of pot; at 0.10% 2.76%. Task cap 10% per 28 days.

`pot-tasks-drain-and-burn-notice.mjs` section 1 (pot not refilled, allowance drawn daily, a 10% task cap taken every 28
days; same for $5k, $50k, $250k):
- 0.10% a day: 82.4% of the starting pot gone in a year (allowance $912 / tasks $3,206 at $5k; $9,117 / $32,061 at $50k;
  $45,587 / $160,307 at $250k).
- 0.20% a day: 87.8% gone (at $50k: allowance $16,055, tasks $27,825, $6,120 left).
- Tasks alone at the cap: 25.4% of the start left after 13 windows (74.6% out).

`pot-tasks-drain-and-burn-notice.mjs` section 2 (Team-burn notice week; $49,000 paid-in, $100,000 pot after the arrival,
4.9M backer Shares, 10M Team Shares, 5M announced to burn):
- One backer Share: $0.013422 on the leave price during the notice; a joiner's price $0.015152; $0.015151 once the burn has run.
- A 1,000,000-Share holder leaving in the notice week is paid $13,423; the same Shares after the burn: $15,152. The notice
  week moves $1,729 to those who stay.
- A joiner who pays $15,152 in the notice week for 980,031 Shares and leaves at once is paid $13,259 (the $303 fee is part
  of the gap).

Settings sanity (from the code, not a script): fee ceiling 5%; rate ceiling 0.20% a day; unit must be a multiple of 168 s and
exactly 7 days on a real network; no check of the pot against any target; no one can reduce a Team pool after birth.

## 4. Checks that hold

- Joins do not dilute earlier backers. Each join is priced at the leave value; the credit to paid-in is capped at n x paid-in /
  backer Shares (`PotMath.credit`). Verified by section B (0.00%) and section D (-0.01%, rounding), and section F (0.00%).
- Take-outs do not move the value per Share for those who stay. Verified by section C (0.00% at 10%, 30%, 60%, all at once
  or spread). The formula keeps paid-in per Share and surplus per Share constant under a leave (the algebra is S' = S(1 -
  nB/(B+G)), B' = B(1-f)).
- An early backer is not rewarded for being early beyond the value they hold: the first Share is $0.01, and every join prices at
  the current value. There is no price grid to cap a large wave (the pot uses exact integer maths).
- The allowance cannot draw from the box of a leaver (box is outside `leave`), and the box is capped at 7 days (section H and
  `_settled`).
- Platform settings change only for new projects, and a founder is refused if the settings moved (`settingsHash`).
- The one-dollar minimum join and the 2% fee leave the 98% in the pot (section G).

## 5. Findings (also in the structured result)

1. Team pool default: the team holds 95% of Shares at $5,000 and 67% at $50,000, and takes 67% of any money above paid-in at
   $50,000. The design (JOIN-LEAVE-DESIGN section 2.4) says the page shows the team's share as a percentage of anything above
   paid-in; `app/src/features/launch/launch-terms.ts` `poolForBackers` does not, and says only "they only ever claim money above
   what backers put in". Defect in the copy; the default is a design question.
2. Buying before a payment is called: section E. A $5,000 insider joins before a $50,000 payment and leaves with 30% (10M pool) or
   89% (no pool) on top of the stake, because the payment is priced in only after `addRevenue` lands. A founder who bridges
   Stripe receipts knows the payment before it lands and can join from another wallet (no seat check in `join`).
3. The team's draw ceiling is large: allowance plus tasks drain 82% to 88% of the starting pot in a year with no refill (section 1
   of the second script). Task payees may be any wallet that is not the runner or a Pair signer (`Treasury.takeTask`,
   `_isTeamSeat`), so an open task can be taken by a second wallet the team owns. The pot README says the team "reaches the money
   only through the daily allowance", which is stale after step 2.
4. The Team-burn notice week: leaving pays on all Team Shares, a join is priced without the announced burn. A holder who leaves in
   that week is paid $1,729 less per 1,000,000 Shares than after the burn; a joiner in that week loses about 12.5% at once (the
   fee is 2%).
5. No target, no minimum: a $300 project is fully live (allowance $0.29 a day, box $2.06, a 5% task $14.70), the team holds
   99.7% of Shares, and nothing in the contract or the launch flow says the project is too small to run.
6. A run of exits starves the team and leaves value per Share alone: 60% of Shares leaving takes the allowance from $49 to $19
   a day (-61%); the value per remaining Share does not move. Design question about runway, not a formula defect.
7. Test networks run on compressed time: with N = 168 s a "day" of allowance is 24 s, so the box (7 "days") refills in 168 s, the
   team can draw 0.7% of the pot per 168 s, and the check-in window is 336 s. Pilot numbers from such a chain do not describe
   the 7-day design. The documented Sepolia command uses N = 7 days, so this is a risk if anyone sets `UNIT=168`.
8. Platform fee: 2% now; the platform admin can raise it to 5% for new projects with no vote, and a joiner loses the fee at once
   (section B: $25 back of $25 less rounding at 2%; at 5% a $25 joiner loses $1.25).

## 6. Proposed forge cases (not written; contracts are frozen, D137)

- Insider: a $5k join, then `addRevenue($50k)` by another wallet, one unit later `leave` by the insider; assert the insider's
  gain equals the surplus share n/(B+G) of $50k (30% with a 10M pool), so the test pins finding 2.
- Notice week: announce Z = 5M with the Vester, join during the notice, leave at once; assert the joiner's loss and the
  leaver's `leave` value on G (not G - Z), pinning finding 4.
- Task drain: two 5% tasks on a $50k pot with a second wallet as payee; accept each in full every 28 days for a year, with the
  allowance drawn daily; assert about 82% of the pot leaves, pinning finding 3.
- Test-network time: N = 168 s, a join, one hour of time; assert the box reaches the 7-"day" cap (0.7% of the pot) within 168 s.

## 7. Settings and copy to check against (not contract changes)

- `app/src/features/launch/launch-terms.ts`: default rate "0.10" (1,000 ppm), default pool "10,000,000". `poolForBackers`
  copy has no percentage (finding 1). `allowanceForBackers` says the allowance "shrinks as money goes out" (correct).
- The pot README's Treasury row: "The team reaches the money only through the daily allowance" is stale (task queue is step 2).
- `DEPLOYMENTS.md` documents Sepolia at N = 7 days and the local chain at N = 1680 s; the Launcher allows 168 s on Sepolia.

## 8. Questions for the expert (sharpened by this lane)

1. Should the Team pool be sized against the money raised (for example, a share of backer Shares), rather than a fixed 10M
   default? At $5k the default gives the team 95% of Shares; at $50k, 67% of anything above paid-in.
2. With Stripe receipts bridged on chain, what stops a founder's other wallet buying before a payment is called? Is a join
   lock, a notice on payments, or a disclosure the right fix, given that backers can leave any day?
3. Is a team draw of 10% of the pot per 28 days through tasks (about 75% of the pot in a year at the cap), on top of the
   allowance, the intended ceiling when backers can only leave?
4. When a Team burn is announced, should leavers be paid on the Team Shares that remain after the burn?
5. Given "progress is only a signal", should a project with a $300 raise show its runway in days on the launch and funding
   pages, and should there be no minimum at all?
