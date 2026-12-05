# Funding review: the pot, the auction and the market, against the 5 December direction (2026-12-05)

Run with the `funding-review` skill. Five reviewers worked in parallel:

- **A**: the pot's settings and market conditions;
- **B**: who owns what and how money moves, with revenue;
- **C**: what founders, backers and outsiders can do;
- **D**: the auction, rounds and market in `contracts/src`, and the 31 October findings;
- **E**: revenue, analytics and what people are told.

Each of their 37 findings then went to a separate checker. The checker re-read the cited code and reran the numbers. It refuted 5 findings and corrected most of the rest, mainly the labels and the line references. Where a checker corrected a number, this report uses the corrected one; the lane notes in [funding-review-2026-12-05/](funding-review-2026-12-05/) are the reviewers' first drafts.

The scripts are in the same folder. They are `node <script>` or `python3 -I <script>`, with no dependencies. Two temporary forge tests confirmed contract behaviour and were then deleted from `contracts/`; copies are in `C/` and `E/`. No contract, app or web file was changed, because the contracts are frozen until the pilots (D137). Money is play money on test networks. Nothing here is legal advice.

## The question

On 5 December the owner set this direction for the money stage:

- Founders do not have to set milestones.
- Projects show their growth (users, revenue) and a pitch.
- Progress is a signal, not a gate.
- Backers can take their share out any day.
- Revenue should mostly arrive on chain, so it can be checked, with Stripe allowed and shown beside it.

The question for this review: do the built money mechanisms work under that direction, and which one fits?

There are two candidates for the raise stage:

- **The pot** (`contracts/pot`, designed 19 November in [JOIN-LEAVE-DESIGN.md](../next-version/JOIN-LEAVE-DESIGN.md)).
  - Backers join at the price the money in the pot sets, and take out any day with no vote.
  - The team is paid through a small daily allowance, plus tasks announced with a notice period.
  - Money sent in from outside, such as revenue, arrives in the pot over one week.
- **The fundraising kit** (`contracts/src`).
  - It runs an auction for the sale.
  - Team Shares are locked behind 2 to 8 milestones.
  - Leaving takes your share of the treasury.
  - It includes weekly selling (the secondary market), funding terms and a payouts module.

## Summary

**The pot already matches the direction.** The checks that hold:

- Taking out works any day, with no vote and no fee, in every state the reviewers tried: paused, quiet, wound down, and while money is set aside for a task. `Treasury.leave` never reads the pause or the door.
- A join never dilutes earlier backers. It is priced at what taking out pays: value per Share moved 0.00% for one join and −0.01% (rounding) for a late wave of 2,000 joiners (`A/pot-market-scenarios.mjs`, sections B and D).
- Take-outs of 10%, 30% or 60% of Shares, at once or over 30 days, leave the value of the Shares that stay unchanged (section C).
- The team's Shares can only take out what the pot holds above what backers paid in.
- There is no target, no minimum and no milestone. Progress is shown by check-ins and records, not enforced.

**The fundraising kit does not match it.**

- It refuses a launch with fewer than 2 milestones whenever the team holds Shares (D4).
- The founder's own wallets can bid in its auction to reach the target, and get the money back by leaving (D1).
- The 19 November design already dropped the auction, the 100,000 minimum and the bid cap (JOIN-LEAVE-DESIGN section 9).

**Recommendation:** plan the raise on the pot, and keep the kit only as history and for test networks.

**What matters most before the pot takes real money.** All five are design questions, not bugs. All have fixes in settings or copy now; contract changes would come after the pilots.

1. **The team's share of revenue is fixed at launch by the size of its pool, not by how much was raised (P1).** With the default pool of 10 million Team Shares, the team takes the following share of every dollar above what backers paid in:

   | Raised | Team's share |
   |---|---|
   | $5,000 | 95% |
   | $50,000 | 67% |
   | $250,000 | 29% |

   If backers are to judge projects by revenue, this ratio is the number they most need. Today it is picked by a default, not by the founder.

2. **How much the team can take while nothing is checked (P2).**
   - The default allowance alone draws 30.6% of a $50,000 pot in a year with no revenue.
   - With tasks paid to a second wallet at the cap, 82% leaves in a year if no backer reacts.
   - Check-ins are not verified; any hash keeps the project active.
   - Backers' protection is that they see it and leave. The pages do not yet give the yearly figure, the task cap, or that check-ins are not verified.

3. **Stripe revenue reaches backers only if the founder sends it in, and sending it costs them (P3).** On a $50,000 project, sending $24,000 of Stripe revenue in over a year moves about $16,700 of it to backers. Nothing links Stripe to the pot, and the revenue pledge (D78, D82) is voluntary.

4. **Someone who knows a payment is coming can join first and keep a share (P4).** Example: $10,000 joins a $50,000 pot one second before a $10,000 payment and stays the 7 days the payment takes to arrive. It gains $453 with the default pool and $1,465 with no Team pool. This is known (JOIN-LEAVE-DESIGN 2.5) and is a counsel question.

5. **"Revenue" can be faked with the founder's own money (P5).** Its cost to the founder is the backers' share of the Shares. That is cheap only for a small raise with a large Team pool: 0.5% of the fake amount at $5,000 raised with a 100 million pool, against 71% at $250,000 with a 10 million pool.

**Defects found** (things that contradict the code, a decision, or the design's own words):

- The pot's README said the team reaches money only through the allowance; tasks are a second way (fixed the same day).
- "Two people run it" was shown when two keys sign, and those can be one person's (fixed the same day, P6).
- From the 31 October review:
  - revenue waiting in the payouts module is still outside the floor (R8);
  - 1 wei of ETH still blocks funding settles (R1);
  - Loot still has no way out in the app (R5).

  All three are on paths the product no longer offers (D185).

## Findings, most important first

### P1. The team's share of revenue is fixed at launch, so it depends on how little was raised

**Design question; matters before a raise; needs the expert.**

**Scenario.**
- A founder launches with the app's default pool of 10,000,000 Team Shares (`app/src/features/launch/launch-terms.ts:19`).
- 200 backers put in $5,000 and get 490,000 Shares at about $0.01.
- Once outside money comes in, the team's side takes 10M ÷ 10.49M = 95.3% of everything above what backers paid in.
- The split is set in `PotMath.cash`/`teamCash` (surplus shared over backer plus Team Shares) and `Treasury._price` (`Treasury.sol:885-896`).

**Numbers.** `A/pot-market-scenarios.mjs` section A and `B/team_split_and_wash.py` part A:

| Raised | Backer Shares | Team's share of money above paid-in (10M pool) |
|---|---|---|
| $5,000 | 490,000 | 95.3% |
| $50,000 | 4,900,000 | 67.1% |
| $250,000 | 24,500,000 | 29.0% |

- With a 100M pool at $50,000 the team's share is 95.3% (section A).
- $50,000 of outside money into a $50,000 pot moves the value of a backer Share from $0.010000 to $0.013355. The team's side takes about $33,557 of the $50,000 (section D).
- These shares apply once the Team Shares are vested and claimed. Vesting takes 728 days, with a 91-day cliff (`Vester.sol`). Until then, the unvested part stays in the pot.

**What is shown.**
- The project's money page states the percentage (`MoneyFacts.tsx:100-104`, `TeamSharesSection.tsx:43-44`).
- The launch sheet, where the founder picks the pool, does not (`LaunchSheet.tsx:157-159`, `launch-terms.ts:85-88`).
- MVP-PLAN 4.4 already plans that the founder gives the team's side as a percentage and the app picks the pool. That is "owner decision 3", still open. It is planned, not built.

**Why it matters now.** If revenue is what backers judge, the line they need is "of each dollar that comes in above what backers paid, X goes to backers and Y to the team". Today Y is set by a default the founder may never look at.

**Fix options.**
- App now: the founder sets the team's side as a percentage of Shares, the pool is computed from it, and the launch sheet shows "backers X%, team Y% of anything above what backers put in".
- After the pilots: a contract cap on the pool relative to backer Shares (D137).

**Decision rows:** none. The doc trail is JOIN-LEAVE-DESIGN 2.4 and C8, and MVP-PLAN 4.4.

### P2. What the team can take while the only check is that backers watch

**Design question; matters before a raise; needs the expert.**

**Scenario.**
- A founder runs a $50,000 project alone. A Pair (two-key runner) is optional, and the default is none (MVP-PLAN 129, 292).
- They check in every week. A check-in is any 32-byte value; nothing checks its content (`Treasury.sol:506`).
- They draw the whole allowance at the app's default of 0.10% of the pot a day.
- They also announce two 5% tasks every 28 days, paid to a second wallet they control. Taking a task bars only the runner and the Pair signers (`Treasury.sol:649`). The cap is 10% of the pot in any 28 days (`TaskBook.sol:63-75`).

**Numbers.**
- Allowance alone, no revenue, $50,000 pot (`B/settings_and_drain.py`, `B/revenue_split_12m.py`): after a year the pot is $33,972 and paid-in is still $49,000, so backers have lost 30.6%. At the 0.20% ceiling the loss is 51.8%. At 0.02% it is 7.0%.
- Allowance plus tasks at the cap, nobody leaving (`A/pot-tasks-drain-and-burn-notice.mjs` section 1):

  | Allowance | Share of a $50,000 pot gone in a year |
  |---|---|
  | 0.10% | 82.4% |
  | 0.20% | 87.8% |

  On a $250,000 pot at 0.10% (`C/pot_drain_schedule.mjs`), 18.3% is left: $159,897 to the payee and $44,377 by allowance.
- The first money that later comes in refills what backers paid, 100% to backers, before the team's side gets anything (`PotMath.cash`).

**What protects backers.**
- A 5% task waits 16.5 days before it can be taken, so backers can leave first.
- Two weeks without a check-in stop the allowance.
- An optional holder pause exists, off by default.

JOIN-LEAVE-DESIGN 2.3(b) already tables this worst case and calls depending on backers' attention "the worst remaining weakness". The code matches the design.

**What is missing.** The pages do not say:
- the yearly figure ("if nothing comes in, the team can draw about 31% of the money in a year");
- that check-ins are not verified;
- the 10%-per-28-days task cap.

A search of `app/src` and `web/src` found none of these.

**Fix options.**
- Copy now: the three lines above.
- Owner decision: the default rate. 0.10% is fixed in JOIN-LEAVE-DESIGN line 407, so a change needs the owner.
- After the pilots: a cap per payee, or payees limited to people with a record on the project.
- `contracts/pot/README.md:15` said the team reaches the money "only through the daily allowance". That was the one plain defect here; it now names both ways (fixed the same day).

### P3. Stripe revenue reaches backers only if the founder sends it, and sending it costs them

**Design question; matters before a raise; needs the expert.**

**Scenario.**
- A $50,000 project with the 10M pool earns $2,000 a month through Stripe for 12 months, $24,000 in all.
- Kept off chain, the founder has $24,000 in cash plus the allowance drawn ($14,994).
- Sent in each month as outside money, backers gain $16,724 (69.7%). That first refills what they paid, then gives them their share above it.
- The founder gets back $3,793 of extra allowance (15.8%) and a $1,731 claim on the vested half of their Team Shares (7.2%). Another $1,731 (7.2%) waits in the pot for the unvested half.

**Numbers.** `B/revenue_split_12m.py`.

- Counting the founder's remaining claim, sending it in costs the founder about $16,724 of the $24,000. That equals what backers gain.
- With a 40M pool the cost is about $15,591; with a 100M pool, about $15,269.

**What exists.**
- No Stripe code anywhere: `app/`, `web/`, `crates/` and `scripts/` all lack it.
- On fundraising-kit projects, the web app's "Money that came in" card reads payments into the DAO from the chain, with sender, day and link (`MoneyInCard.tsx`, D82).
- The pledge card is a sentence the author can edit at any time. It shows no "paid in so far" and no date of change (`RevenuePledgeCard.tsx`; D78 and D82 made the pledge voluntary).
- On pot projects, the app reads the outside-money total (`numbers-read.ts:343`) but does not show it.

**Why it matters now.** The owner expects many projects to earn through Stripe. Under the current design, a founder who sends Stripe revenue in is doing backers a favour at their own cost, so most will not. Backers then judge on Stripe figures the founder reports.

**Fix options.**
- Analytics now: label every revenue number by source.
  - "Arrived in the pot" or "paid to the project" (anyone can check).
  - "From Stripe": typed by the team today, so labelled "reported by the team". A read-only Stripe connection could raise it to "read from Stripe"; which connection to use is not yet checked.
  - "Reported by the team".
- Pledge card: show "paid in so far" from the chain, the date it last changed, and that the author can change it.
- Owner decision: is sending Stripe revenue in expected at all? If yes, what makes it worth doing? Options:
  - a published pledge whose kept part shows on the record;
  - a founder reward for revenue sent in. The design's revenue-based clock was rejected as washable (JOIN-LEAVE-DESIGN 2.4); a reward would need the same check.

### P4. Someone who knows a payment is coming can join first and keep a share

**Design question; matters before a raise; counsel question (JOIN-LEAVE-DESIGN 12.5).**

**Scenario.**
- A $50,000 pot is about to receive a $10,000 payment.
- A trader puts $10,000 in one second before the payment is sent, and stays the 7 days it takes to arrive. Outside money is released evenly over one week (`Treasury.sol:582-600`). Taking out pays on the pot only, not on money still arriving.

**Numbers.** `B/timing_trader.py`:

| When the trader takes out | No Team pool | 10M pool |
|---|---|---|
| At once | −$200 (the 2% fee) | −$200 |
| After 3.5 days | +$627 | +$143 |
| After 7 days | +$1,465 | +$453 |

- A trader who joins after the payment is sent pays face value for it and loses $204.
- The design doc's own case gives +2.90 per 100 over the week for a pot-sized join before a 10% payment. The script reproduces it at +2.98.
- An insider wallet of the founder that buys $5,000 ahead of a $50,000 payment, with the 10M pool, is worth $6,492 a week later (`A/pot-market-scenarios.mjs` section E).

**Why it matters now.** Stripe revenue sent in by the founder is exactly a payment the founder knows about in advance.

**Fix options.**
- Process: founders and team do not buy into their own project, and revenue is sent in on a published schedule.
- Copy for joiners: "money that arrives after you join is shared by everyone who holds when it arrives". Leavers are already told; joiners are not.
- After the pilots: new Shares earn arriving money only from one week after purchase. That is untested and needs a simulation first.

**Decision rows:** none. JOIN-LEAVE-DESIGN 2.5, section 4 "Remain", and question 12.5.

### P5. Outside money can be faked with the founder's own money

**Design question; matters before a raise.**

**Scenario.**
- A founder with a $5,000 seed backer sends $50,000 of their own money as outside money from a fresh wallet. It carries no fee.
- A $100,000 joiner then pays face value for it and keeps what they paid, less the 2% fee.
- The founder's Team Shares pay most of the $50,000 back. The founder's real cost is the backers' share of the Shares times the fake amount.

**Numbers.** `E/wash_scale.mjs`, confirmed by forge (`E/FundingReviewE.t.sol`: $243.81 and $2,335.56). Founder holds all Team Shares, vested and claimed:

| Raised | 100M pool | 10M pool |
|---|---|---|
| $5,000 | $244 (0.5%) | $2,336 (4.7%) |
| $50,000 | $23,356 (4.7%) | $164,430 (33%) |
| $250,000 | $491,968 (20%) | $1.78M (71%) |

- With half the Team Shares vested, the founder's cost at a 100M pool is about $26,000, not $2,300 (`E/wash_revenue.mjs`).
- No sequence found gives the founder a profit.

**Why it matters now.** A revenue chart is what the owner wants backers to trust. It is cheap to fake exactly when the Team pool is large against the raise (P1).

**Fix options.**
- Copy and analytics: never call outside money "revenue" without its source. The pot app already says "outside money" (`BackSheet.tsx:237`). List each payment with its sender, and mark senders that are team addresses (runner, signers, agents, Team Share holders). Say that a fresh wallet cannot be linked.
- Fixing P1 (a pool sized to the raise) also makes faking costly.

### P6. The project page overstates the two-key runner

**Defect (copy). Fixed the same day.**

- `app/src/features/project/project-top-words.ts:164-165` showed "Two people run it" and "One person runs it". The contract checks only that the two addresses differ (`contracts/pot/src/Pair.sol:72`), so two signers can be one person, and a solo runner is allowed and is the default (`Treasury.sol:979-984`). The rows now say "Two signers run it." and "One signer runs it. Not yet: it needs two." ("needs two" is the Established hint's rule, not the contract's.)
- `app/src/features/team/TeamTop.tsx:216` promised that "the page says so" when a second signer is the same person with two accounts. No page says it. The sentence now reads "A second signer can be the same person on a second account."

**Corrected after the review.** The reviewers also flagged `TeamTop.tsx:207-208`, 282 and `PairCard.tsx:80`, which say either signer can "spend up to 500 dollars in any 7 days alone". That is wrong for `contracts/pot`, but this screen is reached only from the legacy project page (`app/src/legacy/LegacyProjectTop.tsx`), which runs on `contracts/next`. There the Pair does allow it (`contracts/next/src/Pair.sol:18-19`, `ALONE_CAP` 500 dollars, and `spend` at :76-77). The sentence is true and stays.

The same caution applies to the rest of this review. `app/` has two money paths: `features/pot` and `features/tasks` call `contracts/pot`, and `features/team`, `features/market` and the `*-v1` money files call `contracts/next`. The copy findings in P1, P2 and P5 cite the pot screens (`MoneyFacts`, `LaunchSheet`, `BackSheet`, `TakeOutSheet`, `launch-terms.ts`), which are on the `contracts/pot` path.

### P7. The earlier-backers reserve, when switched on, takes most of backers' share of revenue

**Design question; deploy parameter.**

- With the earlier-backers reserve set to 100M Team Shares and nobody yet claiming, backers own 36.7% of money above paid-in instead of 86.4%. After a wind-down they get 38.9%.
- This only applies when all six `EARLIER_*` deploy settings are set.
- Source: the forge run of `test/EarlierMoney.t.sol`: 8,643, 3,667 and 3,891 basis points.
- **Fix:** keep `EARLIER_TOTAL` small or zero on a real network, and keep `EARLIER_ALLOW_LARGE` at 0. After the pilots: count unclaimed rows only once they are claimed. The owner decides how much the earlier backers should hold (STEP4-PLAN 3.3).

### P8. The fundraising kit's auction and milestone lock do not fit the direction

**Design questions for the owner; settle before any raise on the kit.**

- **Milestones are required (D4).** The kit refuses 0 or 1 milestone whenever the team holds Shares: it needs 2 to 8, each at most 50% (D11, D75).
  - Without the lock, the team could take $14,706 of a $50,000 raise on day one (`D/launch-control-and-exit.mjs` section 4).
  - The lock only delays the dilution. Once all team Shares are released, the floor is 29.4% below what buyers paid, whatever the schedule (section 5; D72 says so on purpose).
  - The plan of record (PLAN-V2 section 4, D224) already moves founder Shares to time vesting.
- **The founder can buy their own raise (D1).**
  - Honest bidders put in $25,000 of a $50,000 target. The founder's wallets bid $25,000, the sale graduates at the floor, and the founder's side holds 64.7% of the votes.
  - Leaving then returns the $25,000, so the founder's bid cost nothing (`D/auction-clearing-model.mjs` rows 0 and 3).
  - Nothing in the decisions forbids team wallets from bidding. A protocol fee, if set, would lower the refund slightly; that was not checked.
- **The team can pass a treasury-sized vote from the first day if buyers do not vote (D2).**
  - The team's 2.5M Shares are 29.4% of the voting supply. Quorum is 20%.
  - Buyers who vote against stop it, because voting against is free.
  - If they do not vote, the proposal passes in about 2 days and money can move in about 3 (`AllocationVoting.sol`, `MolochPatched.sol:465`).
  - The protection is the accepted one (D13, D43). The pages do not give the hours.
- **No minimum raise (D5, refuted as a defect).** D227's 100,000 minimum was superseded by the 19 November design: "no funding target", "No minimum raise".

**Recommendation.** Do not plan the raise on the kit. If it is ever used, the fixes are in lane D's notes (`D/NOTES.md`): a per-wallet cap or team-wallet exclusion, a longer notice for treasury-sized spends, and time vesting in place of the milestone lock. Note that `D/NOTES.md` still says 1.86x and 60 hours; the checked figures are 1.89x and about 2 to 3 days.

### P9. The 31 October findings: where they stand today

Checked against today's code by lane D (finding D6):

| 31 Oct finding | Status today |
|---|---|
| R1: 1 wei of ETH blocks funding settles | Still in code (`FundingTerms.sol:275-282`). The path was removed (D185). Fix before rounds come back. |
| R2: a cheap flag stops every sale | Decided (D136(1)). A design question about griefing cost. |
| R3: rounds cannot settle at their lowest price on most floors | Still in code. 99,000 of 100,001 floors fail (`D/weekly-rounds-settle-floor.mjs`). The contract is deprecated (D185). |
| R5: Loot has no way out in the app | Still true (`RagequitPanel.tsx:425, 550, 695` burn no Loot). Loot only comes from funding terms, which are removed. |
| R7: raising the limit waives the fee for 30 days | Decided (D133, D135). |
| R8: revenue waiting in the payouts module is outside the floor | **Still a defect.** $60,000 waiting on $200,000 lets a buyer of 20% at the floor gain $12,000 (`E/payouts_waiting.mjs`). Same class as D134(2). On a removed path today. |
| D1: the founder takes the first budget through other wallets | One reviewer is now allowed (D218, owner's call). A founder's second wallet as that reviewer is still undetectable. |
| D2: minimum-yes and turnout setters have no bounds | Design, with disclosure (D153). |
| D5: reviewers risk nothing | The bond is optional (D39); the contributor kit passes none. |

### P10. Smaller items

All design questions unless marked.

- **No minimum or target (A5).** A $300 project is fully live, with an allowance of $0.29 a day. That fits "progress is a signal". Showing runway in days would help.
- **A joiner pays face value for money set aside for a task (C4).** That is about 3.5% extra during a 5% task, going to the holders already in. This is the design's choice (JOIN-LEAVE-DESIGN 2.4(c)), because the alternative gives joiners a windfall when a task is returned.
- **The holder pause stops draws and new tasks, but not tasks already announced (C1).** That is documented (STEP4-PLAN 1.4). The switch is off by default.
- **Announcing a burn of Team Shares moves value from leavers to stayers during the notice week (A4).** About $1,729 per 1M Shares in the example. Documented at `Treasury.sol:132`. A bot that joins before the announcement gains (C8; a known gap in `KnownGaps.t.sol`).
- **One platform key can raise the join fee to 5% for new projects (A8).** Existing projects keep their fee from launch, and a founder is refused if the settings moved before they launched. Owner question: a multisig or a published change window.
- **On test networks the shortest time unit makes an allowance "day" 24 seconds (A7).** That is an ops note for test journeys.
- **The weekly sale (secondary market) has no floor at what leaving pays (D7).** A seller who sets their lowest price at the listing minimum can sell below it. Leaving would have paid them more. The listing form does not show "what leaving pays" (`TradingListingForm.tsx`). The absence of a floor is written into the market's design (`SecondaryMarket.sol:29`).
- **A quiet project's last week of allowance can still be drawn after the check-ins stop (C6, refuted as a defect).** The checked amount is the 7-day cap at the stop date: $1,715 on a $245,000 pot.
- **Copy and defaults in `web/` assume milestones (E7).** `quick-sale.ts:42-50` and `wizard.ts:284` default to milestone unlocks. "Not locked" exists but is the third choice. This only matters if the kit stays.
- **The back sheet's take-out figure excludes money still arriving (E3).** The design puts that line behind Details on purpose (JOIN-LEAVE-DESIGN 2.8).

**Refuted:**
- B4: fake revenue on a small raise. It used Team Shares the founder could not yet hold; P5 has the checked version.
- C6: the quiet-project draw, as a defect.
- D3: a failed raise sends unsold Shares to the team. `MolochPatched.sol:1982-1985` blocks it.
- D5: no minimum, as a defect.
- D8: auction price rules, as a live defect.

## Settings table (the pot)

Read from `contracts/pot/src` at this commit (from lane A, `A/NOTES.md` section 1). "Who" is who can change it after launch.

| Setting | Value | Where set | Who can change it |
|---|---|---|---|
| Platform fee on a join | 2% default; ceiling 5% (`MAX_FEE_BPS` 500) | Launcher settings, copied into each pot at launch | platform admin, for projects launched after the change; a founder is refused if it moved |
| Smallest join | $1 | code | none |
| Smallest outside payment | $1 | code | none |
| Price of the first Share | about $0.01 | `PotMath` offset | none |
| Allowance rate | 0 to 0.20% of the pot a day; app default 0.10% | founder at launch | founder: lower at once, raise after one unit's notice |
| Allowance box cap | 7 days of allowance | code | none |
| Check-in window | 14 days; the check-in is not verified | `CHECK_IN_MULT` 2 | none |
| Quiet wind-down (anyone may) | 182 days with no check-in | `WIND_MULT` 26 | none |
| Team pool | 0 to 100,000,000 Team Shares; app default 10,000,000 | founder, once | none after launch |
| Earlier-backer reserve | off by default; up to 1,000,000,000 (script refuses over 100M unless allowed) | deploy settings | deployer, once |
| Vesting | 728 days of active time, 91-day cliff | `Vester` | none |
| Forfeit notice | one unit (7 days) | `Vester` | none |
| Team take-out | only what the pot holds above paid-in | code | none |
| Backer take-out | any day, no fee, no vote; paid on the pot only | code | none |
| Outside money | released evenly over 7 days; joiners pay face value | code | none |
| Task notice | 14.5 days for a 1% task, 16.5 days for 5% | `TaskBook` | none |
| Task size and cap | up to 5% of the pot each; 10% of the pot in any 28 days; 8 open at once | `TaskBook` | none |
| Who may not take a task | the runner and Pair signers only | `Treasury.takeTask` | none |
| Holder pause | one third of backer Shares parked for a day stops draws and new tasks; off by default | deploy switch | deployer |
| Agent limits | $25 a day default; Team Shares pool ÷ 1,000 a day | deploy and code | admin, for new projects |
| Time unit | exactly 7 days on a real network; a multiple of 168 s on test networks | code | none on a real network |
| Raise target, minimum | none | n/a | n/a |

The full table, with the extremes tried at $5,000, $50,000 and $250,000, is in `A/NOTES.md` sections 1 to 3.

## Questions for the expert

Sharpened by what was found; also added to the brief ([TOKENOMICS-REVIEWER-BRIEF.md](TOKENOMICS-REVIEWER-BRIEF.md), Appendix A).

1. **Team share of revenue.** Should the team's pool be a share of backer Shares, set by the founder as a percentage, instead of a fixed default? What range would you allow? Today 10 million Team Shares give the team 95% of revenue above paid-in on a $5,000 raise and 29% on $250,000 (P1).
2. **Allowance and tasks.** With no progress gate and only backers' attention as protection, is 0.10% of the pot a day the right default? It draws 31% in a year with no revenue. Should the 10%-per-28-days task cap stay, given that with the allowance it can empty 82% of a pot in a year (P2)?
3. **Stripe revenue.** Should founders be expected to send Stripe revenue into the pot? What would make it worth their while, given that today sending $24,000 in costs them about $16,700 (P3)?
4. **Known payments.** Is it acceptable that a buyer who joins just before a known payment and stays a week gains a share of it? Or should new Shares earn arriving money only after a week (P4)?
5. **What counts as revenue.** Is listing outside money by sender, with team addresses marked, enough for a revenue figure holders can trust, given fresh wallets (P5)?
6. **Is an auction still wanted** now that the pot is the money model? If yes, should it count money from team wallets toward its target (P8)?
7. **Payouts.** On the fundraising kit, should revenue waiting in the payouts module count in the floor, or should every sale and exit pay it out first (P9, R8)?

## Not covered

- The platform stake (STAKE-DESIGN), CREATE, the court, forecast pools and remix bonds were out of scope.
- `contracts/next` (plan version 2) and `BackingPool.sol` were read only where a finding touched them.
- The take-out window then curve (RAGEQUIT-TO-CURVE) was not re-modelled.
- No scenario was run on a public test network.
