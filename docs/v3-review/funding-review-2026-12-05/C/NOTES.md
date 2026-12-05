# Funding review 2026-12-05, lane C: pot actors and attacks

Scope: `contracts/pot` (Treasury, TaskBook, Pair, Launcher, HolderPause, EarlierGrants, Vester, PotMath), read as code.
Contracts were not edited. One temporary forge test was run, copied here as evidence, and deleted from `contracts/pot/test`.
Forge ran with its output and cache in the session scratch folder (not in the repo).

## Files in this folder

| File | What it computes | Run |
|---|---|---|
| `pot_drain_schedule.mjs` | Task and allowance drain over one year at $250k; the whale-freeze cost | `node pot_drain_schedule.mjs` (output in `pot_drain_schedule.out.txt`) |
| `FundingReviewC.t.sol` | C1 to C5 on the real stack (PauseBase, StackBase) | copy to `contracts/pot/test/`, then `forge test --match-path test/FundingReviewC.t.sol -vv` from `contracts/pot` |

Existing tests re-run for figures (no edits): `test/EarlierMoney.t.sol` (prints the backers' surplus share), `test/KnownGaps.t.sol`. Both pass.

## Settings table (lane C numbers, read from code)

| Setting | Value | Where | Who changes it, which way |
|---|---|---|---|
| Allowance rate (ppm of pot a day) | founder picks 0 to 2,000 at launch; doc says 1,000 is the default | `Launcher.sol:52`, `Treasury.sol:74` (MAX_RATE_PPM 2000) | Founder raises only after a one-unit wait (`applyRate`); cut at once (`setRate`) |
| Box cap | 7 days of accrual on pot plus box | `Treasury._settled` | fixed |
| Share of pot per task | at most 5% (500 bp), at least $1 | `TaskBook.sol:63`, `:67` | fixed |
| Task cap | 10% of pot taken in any 28 days (rolling, 16-take ring) | `TaskBook.sol:65,:75,:259` | fixed |
| Open tasks | 8 | `TaskBook.sol:61` | fixed |
| Notice for a task | 2N + N/1400 per basis point: 16.5 days at 5%, 14.5 days at 1% | `TaskBook.noticeFor` (printed by script) | fixed |
| Take window | N = 7 days after the notice | `TaskBook.noticeFor` | fixed |
| Due after take | 2N = 14 days | `TaskBook.noticeFor` | fixed |
| Check-in window | 2N = 14 days (quiet after); wind-down by anyone at 26N = 182 days | `Treasury.sol` CHECK_IN_MULT, WIND_MULT | fixed |
| Check-in content | a 32-byte hash, not checked by any contract | `Treasury.checkIn` (line 506) | n/a |
| Holder pause | a third of backer Shares, armed 24 hours (N/7), gates `draw` (line 516) and `announceTask` (line 620) only | `HolderPause.sol`, Treasury | any holder can park; unpark has no condition |
| Pair proposal life | 2N | `Pair.sol` PROPOSAL_UNITS | fixed |
| Pair signers | only `first != second` and both non-zero (`Pair.sol:72`) | Pair | n/a |
| Runner default | the founder's own address, one signer; a Pair is opt-in | `Treasury.initialize`, `_isRunnerBothSigned` | founder |
| Team pool | up to 100M Team Shares at launch | `Launcher.MAX_TEAM_POOL` | founder |
| Agent Team limit | pool / 1000 a day | `Launcher` AGENT_SHARE_DIV | fixed |
| Earlier-backers pool | 100M in the EarlierMoney test; claim contract cap 1e9; deploy default off | `EarlierGrants`, `DEPLOYMENTS.md` | deploy script |
| Platform fee on join | 2% in tests; at most 5% | `Launcher.MAX_FEE_BPS` | admin, new projects only |
| Leave | no fee, no vote, no wait; pays on the pot only | `Treasury.leave` (line 395) | n/a |

## Scripts and what they printed

`pot_drain_schedule.out.txt` (pot $250,000; daily steps; runner draws the whole allowance each day; two 5% tasks on the
first day each notice ends (day 17), then every 28 days):

- Notice for a 5% task 16.5 days; for a 1% task 14.5 days.
- 0 ppm (tasks only): payee $184,120; pot left 26.4% after a year.
- 1,000 ppm (0.10% a day): payee $159,897; allowance $44,377; pot left 18.3%.
- 2,000 ppm (0.20% a day): payee $140,176; allowance $78,099; pot left 12.7%.
- Allowance alone at 1,000 ppm: 30.6% of the pot leaves in a year; at 2,000 ppm 51.8%.
- Box cap: 0.70% of the pot at 1,000 ppm ($1,750); 1.40% at 2,000 ppm ($3,500).
- Whale freeze: a third of the Shares needs a join of about half the pot: $127,551 at a $250k pot (fee $2,551); $25,510 at $50k.

## Forge test (FundingReviewC.t.sol), all pass

- C1 (pause does not stop a task already announced): $250k joined; a 5% task announced; a third parked; 2 days later
  `paused()` is true; `draw` reverts `Paused`; 17 days after the announcement the payee takes the task and the runner accepts.
  Pot at start $245,000; $12,164 set aside and paid to the payee while `paused()` stayed true.
- C2a/C2b (a joiner during a set-aside task): $100,000 join.
  - Joins while $12,164 is set aside, stays until the task is paid in full: 9,865,630 Shares; cash $94,507; net -$5,492.
  - Joins after the payout: 10,384,683 Shares; cash $97,999; net -$2,000 (the 2% fee).
  - The extra loss of $3,492 (3.5% of the join) is a transfer to the holders already in. It follows from `PotMath.quote`
    counting `stay` at face (`Treasury._price`, `s.arriving + s.stay`).
- C3 (leave in every state): leave works while paused ($24,451 for 10% of Alice's Shares), while quiet ($24,333), and
  after a runner wind-down ($24,517). Promise holds.
- C4 (quiet, box): after 6 days of accrual, the box is $1,470; after three time units with no check-in the box still reads
  $1,470 (accrual stopped) and the runner draws all of it. `draw` has no door or quiet check (Treasury line 516).
- C5 (leave while set aside): Alice leaves with $12,164 set aside: cash $231,205 on the pot, exit notes $12,164. After the
  task is paid in full, the notes owed are $0. Leave works; the note is worth nothing if the task pays out.

## EarlierMoney (existing test, re-run)

Backers hold about 63M Shares ($650,000 in). Backers' share of the surplus above paid-in:
- founder's 10M Team pool only: 8,643 bp (86.4%);
- plus 100M unclaimed earlier pool: 3,667 bp (36.7%);
- after a wind-down with 100M unclaimed: 3,891 bp (38.9%);
- after a wind-down with no earlier pool: 10,000 bp.
The earlier pool counts from birth whether or not anyone claims (DEPLOYMENTS.md line 63 says the owner must see this before
a real network).

## KnownGaps (existing test, re-run)

`test_joiningOneTransactionBeforeAForfeitAnnounceCapturesPartOfTheBurn_knownGap` passes. Its comment gives a gain of about
$53,483 on a $1,000,000 join (5.3%) with 9M of the 10M pool unvested and burning. The test asserts the gain is above 0 and
below $60,000. I did not re-derive the $53,483 figure.

## Actors (best move, does it pay)

| Actor | Best move and the numbers | Pays? |
|---|---|---|
| Founder, solo runner | Draws the allowance (up to 0.2% a day), announces tasks paid to a second wallet of their own (up to 5% a task, 10% in 28 days). Script: 18.3% of the pot left after a year at the default rate, if no holder leaves. The only brake is leaving during the 16.5-day notice. | Yes, if backers do not watch. Design question |
| Founder, with a puppet second signer | A Pair confirms its own calls with two keys of one person. `Pair.sol:72` checks only that the two addresses differ. JOIN-LEAVE-DESIGN C18 accepts this: the second signer is a team control, not a backer protection. | Yes; copy matters (see finding) |
| Founder, check-ins | A check-in is any 32-byte hash from the runner (`Treasury.checkIn`). Nothing checks it. Weekly check-ins keep the door open and the allowance running with no work shown. Stopping check-ins gets the door shut and the allowance stopped, but the box can still be drawn (C4), and an outsider can wind down only after 26 units. | Yes, the signal can be faked at no cost |
| Founder, grants | A solo runner grants Team Shares from the pool with no notice (MVP-PLAN line 164 says so). Grants vest over 13 and 104 units (README). A forfeit needs both Pair signers (`announceForfeit`). | Grants: yes; forfeit: only with a puppet |
| Team member | `leaveTeam` pays only what the pot holds above paid-in (`PotMath.teamCash`, Treasury line 435), shared over all Shares including the unclaimed earlier pool. Backers' paid-in priority holds. | Holds. The earlier pool dilutes them (finding) |
| Early vs late backer | Late backers buy at a price that counts stay and arriving money at face; C2 shows the cost of joining during a set-aside task. Early backers leave on the pot share and pay no fee beyond the join's. | Late backers in a set-aside task lose about 3.5% |
| Timing trader around outside money | Arriving money is priced at face and leavers get only what has arrived (`quoteTakeOut` gives `arrivingLeftBehind`). A trader who joins just after revenue and leaves early pays the fee and the left-behind part. Not run in forge. | No gain beyond the fee in the design. Not tested on chain |
| Large backer (one-third holder) | Parks a third: draws and new tasks stop after 24 hours; cost is the 2% fee, about $2,551 for a $250k pot (script). Unpark is at any time. Cannot touch others' money. | Freezes the team cheaply. Design question |
| Outsider | Dust joins are refused below $1 (`MIN_JOIN`). A fake token cannot join (`onTransferReceived` needs `msg.sender == quote`). Money sent straight to the pot address is never redistributed (`unaccounted()` has no payout path): lost to the sender, harms nobody else. Anyone can call windDown only after 26 units quiet. | No gain |

## Promise check: take out any day

Holds in C3 (paused, quiet, wound down) and C5 (set aside). `leave` never reads the pause (Treasury line 395 has no gate),
never checks the door, and `HolderPause.unpark` has no condition. Risk not tested: a USDC-style blacklist on the holder's
address would block `_pay` (outside contract scope).

## Known gaps that matter for the owner's direction

- The forfeit front-run (KnownGaps): matters only with big unvested Team grants that are announced to burn. It is a
  bounded transfer, not a drain. Minor for the owner's direction.
- The earlier pool dilution is not a known gap; it is a stated design (DEPLOYMENTS.md) and is the largest number in lane C.

## Findings (for the structured result)

See the structured output. Fixes are labelled: setting, deploy parameter, app copy, or contract change after the pilots (D137).
