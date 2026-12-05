# Lane E: revenue, analytics and what people are told (5 Dec 2026)

Worktree: `/Volumes/ExternalSSD/Applications/creabuzz-v6.5` (branch `lite-plus`). Nothing under `contracts/` was edited;
the one forge test was run from `contracts/pot`, copied here, and deleted from the contracts tree (another lane's untracked test file was not touched). Build outputs went to `/tmp/fr-E-out` and `/tmp/fr-E-cache`.

## Scripts and what they print

| File | What it computes | Output file |
|---|---|---|
| `pot_model.mjs` | Exact BigInt replica of `PotMath.sol` (quote, credit, cash, teamCash, fee) and the join, leave, leaveTeam paths of `Treasury.sol`. Library only. | none |
| `wash_revenue.mjs` | Founder's own $50k sent as outside money (no fee), then $100k of joiners, marked to the settled pot. Team pool 1M/10M/100M, claimed share 100% or 50%, joiners before or after arrival. | `outputs_wash_revenue.txt` |
| `wash_scale.mjs` | Founder's net cost of a wash of 10x the raise, for raises of $5k, $50k, $250k and Team pools of 10M and 100M. | `outputs_wash_scale.txt` |
| `arrival_timing.mjs` | T1: backer who takes out during the 7-day arrival window. T2: backer who joins before an outside payment is sent and takes out after it arrives. T2 control: joins after arrival. | `outputs_arrival_timing.txt` |
| `payouts_waiting.mjs` | DAO kit (Payouts + WeeklyRounds floor): a buyer at the pre-distribution floor, then `distribute()`. Four cases. | `outputs_payouts_waiting.txt` |
| `team_share_and_box.mjs` | The Team's side share of surplus (as `teamPartPercent` in `app/src/features/pot/pot-words.ts` computes it), backers' cut of $50k of real revenue, and the allowance box a take-out does not pay. | `outputs_team_share_and_box.txt` |
| `FundingReviewE.t.sol` | Forge confirmation of wash (E1, E2), arrival-window take-out (E3) and pre-announcement gain (E4) on the real Treasury. 4/4 pass. | `forge test` output below |

Forge (run from `contracts/pot`, isolated build dirs): `E1 founder net cost of a 50,000 wash = 243,805,354` micro-dollars
($243.81, the model gives $244); `E2 = 2,335,557,674` ($2,335.56, model $2,336); `E3 backer paid 100,000 and took out at once
= 81,501,683,501` (loss $18,498.32, model $18,498.32); `E4 trader paid 100,000, takes out after arrival = 117,838,056,680`
(gain $17,838.06, model $17,838.06). The model and the contract agree to the cent.

## Settings table (revenue-relevant, from code)

| Setting | Value | Where set, who can change | Note |
|---|---|---|---|
| Join fee | 2% (200 bps); max 5% | Launcher `terms` at birth; DeployPot `FEE_BPS` default 200 (`Launcher.sol:45,69`, `Treasury.sol:76`) | Paid by joiners only. Outside payments pay no fee (`addRevenue`, `Treasury.sol:582-600`). |
| Outside payment minimum / maximum | $1 / 1e30 units | constants (`Treasury.sol:80,85`) | Anyone may pay in, the founder included. Refused while nobody holds a Share (`NoOwner`). |
| Arrival window | one time unit = 7 days (real network) | `REAL_UNIT` (`Launcher.sol:75`) | Joiners pay the arriving money at face (`_price`, `Treasury.sol:891-893`); leavers are paid on the pot only (`leave`, `:395-410`). |
| Allowance rate | default 0.10% a day (1000 ppm); max 0.20% | founder via `proposeRate` (one unit notice), `Launcher.sol:52,71`, `Treasury.sol:74,537-553` | Box cap = 7 days of accrual on pot + box (`_settled`). Take-outs do not pay the box. |
| Team pool | founder chooses, max 100,000,000 Shares | `Launcher.sol:53,73` | Team Shares count in the price denominator from birth (`_price`: `team.totalSupply() - Z`). |
| Team Shares vesting | cliff 13 units, vests over 104 units | `Vester.sol:27-30` | Team Shares are free ShareTokens once claimed; no lock (`ShareToken.sol:6`). |
| Wind-down | 26 quiet units; check-in window 2 units | `Treasury.sol:89-91` | Take-outs still work after wind-down. |
| Payouts split (DAO kit, test networks) | 0 to 100%; change by vote, 30 days' notice; `applySplit` by anyone | `Payouts.sol:47,166-180` | Revenue counts only when sent to the module address (`Payouts.sol:19-23`). |
| Payouts floor | treasury balance over units only | `WeeklyRounds.sol:269-278` | Money waiting in the Payouts module is not in the floor (finding 1). |
| RoyaltyDistributor shares | buyback + treasury < 100% | `RoyaltyDistributor.sol:168` | Contributor pool only; holders are not paid from it. |
| Revenue pledge | 1 to 100%, month/quarter/year, optional end date | `web/src/features/launchpad/lib/revenue-pledge.ts` (app-side record field) | Not enforced; editable by the author at any time. |
| Stripe | none | no code in `app/`, `web/`, `crates/`, `scripts/` | Docs only (`docs/next-version/ONBOARDING-MONEY.md`). |

## Money paths (pass 3, revenue only)

| Path | In or out | Triggered by | Pays | On chain | Holder can verify | Founder can skip |
|---|---|---|---|---|---|---|
| Outside payment to the pot (`addRevenue`) | in | anyone (founder, friend, customer) | pot after 7 days; joiners pay face | yes | the amount and sender, not what it was for | yes, by not sending it (nothing says it must) |
| Join fee (2%) | out of joiner money | joiner | platform `feesOwed` | yes | yes | no |
| Team Shares take-out | out | claimed Team Shares holder | cash of surplus above paid-in, shared with backers | yes | yes | n/a |
| Allowance draw | out | runner or agent inside the daily limit | team box | yes | yes | n/a (team spends) |
| Task payouts | out | runner with a Pair | workers | yes | yes | n/a |
| `Payouts.distribute` (DAO kit) | in to holders and treasury | anyone, after money is sent to the module address | holders (split) and treasury | yes | yes, the amounts are on chain | yes, route revenue elsewhere |
| `Payouts.declare` (DAO kit) | out of treasury to holders | DAO vote | holders pro rata | yes | yes | n/a |
| `RoyaltyDistributor.fund` / `settle` | in and out | treasury or payer; `settle` permissionless | buyback, treasury, contributor royalties | yes | yes | yes, by not funding it |
| `TreasuryMandate` | out | budget payments by agreement | contributors' work budgets | yes | yes | not holder revenue |
| `BackingPool` | in | backers' purchases | fees and released tranches to the DAO treasury | yes | yes | not holder revenue (not read in depth) |
| RevenuePledge | none (text) | team | none, a statement | no | no, only the team's word | yes, and the card can be overwritten |

## Analytics: what can be shown, and how (pass 6)

Verified today from chain (relay-side, identity-checked): pot balance, paid-in, joins (`totals.joined`), fees, take-outs
(`tookOut`), allowance draws (`drawn`), outside money in (`outside`), task payouts (`paidToWorkers`), note claims
(`noteClaims`), arriving money. The identity `joined + outside = fees + tookOut + drawn + paidToWorkers + noteClaims + pot +
box + arriving + locked + owed` is checked in `crates/buzz-relay/src/chain_reader/record.rs:902-934`.
The app reads them (`app/src/features/money/numbers-read.ts:338-349`), but `outside` is not rendered by any component
(grep of `app/src`); the pot pages show only the take-out and join figures plus the Team's side percentage.

Not verifiable: "revenue". `addRevenue` takes money from any address; the chain cannot say what it was for, and a
founder can send from a fresh address (no link to the team on chain). Team-linked senders can be flagged only where the
address is known (runner, Pair signers, agents from `setAgent`, Team Share holders).

Stripe: not built. Any Stripe figure is typed by the team, so it is self-reported. A Stripe wash would cost the card fee
on each charge (assumption: about 3% plus 30 cents at the usual US card rate; not in the repo, not checked here), and
gross counts include refunds unless netted.

## Gaming, with numbers (from `outputs_*`)

- Wash revenue: the founder's cost is backers' share of Shares (b/(b+g)) of the wash. $50,000 wash, $5,000 raise, Team
  pool 100M: $244 net cost (0.5% of the wash). Same with a 10M pool: $2,336 (4.7%). $50,000 raise: $23,356 (4.7%, 100M)
  to $164,430 (33%, 10M). $250,000 raise: $491,968 (20%, 100M) to $1.78M (71%, 10M). Joiners who pay face for the wash end
  with their money back (marked value $98,000 on $100,000 after the 2% fee). The founder gains nothing directly in any
  sequence; the wash moves money to earlier backers and buys a signal.
- Pre-announcement buyer (insider timing): a $100,000 backer who joins before a $50,000 payment is sent and takes out after
  it arrives gets $117,838 (+$17,838). A control that joins after arrival gets $98,000 (fee only). Who pays: the earlier
  backers and the Team's side pro rata.
- Arrival-window take-out: a $100,000 backer who takes out during the 7 days gets $81,502 (−$18,498), and the $50,000 still
  arriving stays for those who stay. The take-out sheet states the arriving amount (`TakeOutSheet.tsx:233-238`); the back
  sheet states it only inside a collapsed "Details" (`BackSheet.tsx:226-240`), beside an unexplained "Taking out right now
  would give you" figure (`BackSheet.tsx:172-173`).
- Team's side of surplus: a $5,000 raise with a 100M Team pool gives the Team's side 99% of any money above paid-in (the
  project page shows this as "the Team's side gets X%", `app/src/features/pot/TeamSharesSection.tsx:41-46`), and backers
  0.49%: a $50,000 real revenue gives backers $244. The join sheet does not show it.
- Box: a full allowance box at the default rate holds 0.70% of the pot ($350 on $50k, $1,750 on $250k) and take-outs do not
  pay it; the take-out sheet does not mention the box.

## Still open in the code (carried from the 31 Oct review, R8)

Revenue waiting in the Payouts module is outside the DAO's floor. `WeeklyRounds._perUnit` (`WeeklyRounds.sol:274-278`) is
`currency.balanceOf(dao) / units`, and `Payouts.distribute` (`Payouts.sol:129-139`) moves money to the treasury only when
someone calls it. A buyer at the floor who then calls `distribute` collects u/U of everything waiting, whatever the split
(`payouts_waiting.mjs`: 20% of units with $60,000 waiting gives +$12,000 on a $40,000 buy). The 31 Oct review's contract
numbers (+$7,367 at a premium price) were not rerun here. No decision row fixes it (D134 fixed other items).

## Pass 6: what people are told

- Back sheet (`app/src/features/pot/BackSheet.tsx`): the headline numbers are honest, but the arriving-money reason and the
  box are not on the headline. The banner (`TAKE_OUT_BANNER`, `pot-words.ts:21`) says "You can take your money out any time.
  Nothing here promises a profit." True; it does not say that take-outs are paid on the pot only.
- Take-out sheet: arriving money is stated plainly; the allowance box is not mentioned; task money set aside is stated
  well (`takeOutTaskWords`, `pot-words.ts:259-269`).
- Revenue pledge card (`web/src/features/launchpad/ui/RevenuePledgeCard.tsx`): "The team pledges X% of the project's net
  receipts"; "net receipts" is defined as what is left after the team's costs, which the team sets. The card says the
  contracts do not enforce it and nothing is paid automatically. It does not say the author can change or remove it at any
  time (the Edit button overwrites the record via `useCreateLaunch`).
- Milestones: the quick sale defaults to milestone unlocks with the product template (`web/src/features/launchpad/lib/quick-sale.ts:3-5, 41-46`).
  The launch review fields say "How your milestones unlock" and "Bond you put down with each milestone… Leave empty for 1%
  of your raise target" (`LaunchReviewFields.tsx:70, 124-150`). Owner wants milestones optional.
- Weekly "Before you buy" (`web/src/features/launchpad/lib/trading-copy.ts:674-681`): true lines; none mention that the
  floor excludes money waiting in the payouts module.

## Not checked in depth

BackingPool and TreasuryMandate were read only at their headers and fund routing; the revenue question for them is answered
as "not holder revenue". The social and task copy outside the pot screens was not read.
