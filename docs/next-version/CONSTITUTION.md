# The Creaton constitution: one set of governance defaults for Creaton and every project on it

Status: **draft for the owner. A design and an audit, no code changed.** Branch `gov`, from `pin` at 9d63a3e9. Written for a product owner. Technical detail is in
the appendix. Nothing here is legal or tax advice (marked **COUNSEL** where a lawyer is needed).

**How to read the marks.** Every statement about what the system does carries one mark.

- **code:** I opened the file. `T` = `contracts/pot/src/Treasury.sol`, `L` = `Launcher.sol`, `P` = `Pair.sol`, `V` = `Vester.sol`, `TB` = `TaskBook.sol`, `HP` =
  `HolderPause.sol` (all in `contracts/pot/src`); `SN` = `contracts/stake/src/StorageNetwork.sol`; `AS` = `contracts/seal/src/AccessSales.sol`. Named by function,
  not by line, so the mark survives edits.
- **doc:** a repo document says it (`doc: <file>`). I did not check it in code. Never read a doc mark as fact.
- **web:** an outside source named in Appendix B, reported by a research helper. I did not open the page.
- **unverified:** I could not check it at all (nothing is deployed; tests were not run for this note).

Some `doc:` marks name local reading copies that are **not in this repository** (they were text extracted from papers and an owner-supplied summary, kept in a scratch
folder and not committed): `ostrom-summary.txt` = an 88-page detailed summary of Ostrom, *Governing the Commons* (supplied by the owner; not the book itself);
`ssrn2.txt` = Przegalinska and Wright, "When Technology Talks Back: Deming, Humanomics, and the Management of Volitional Artificial Intelligence" (SSRN working paper
5643310); `pm-paper.txt` = Ulloa and others, "Product Manager Practices for Delegating Work to Generative AI" (ICSE-SEIP 2026); `arxiv-gov.txt` = Noori, Chakraborti,
Zhang and Frey, "Patterns in the Transition From Founder-Leadership to Community Governance of Open Source" (arXiv 2509.16295v2, a preprint); `zambrano.txt` =
Zambrano and Holder, "Public Economies and the Endogenous Choice of Institutions" (2018 working paper). Anyone can fetch the papers by title; page and claim numbers
for the Ostrom summary refer to the owner's copy.

Where a doc and the code disagree, the code wins (part 10). The Moloch-style voting line (`docs/agentic-governance-design.md`, `docs/dao-os.md`,
`docs/dao-launchpad-plan.md`) is history and is not used. Model names do not appear.

The one-line version: **Creaton governs money by slowness, visibility and exit, not by votes.** Holders can leave any day for cash at pot value (money set aside for
open tasks comes back later as a note). Holders can stop new draws and new task announcements, if the project has the pause (already announced tasks keep running).
They can see what is coming. The team can spend only slowly, only in the open, inside caps; its Team Shares can also be taken out of any surplus (`T.leaveTeam`).
That is strong on paper in the code. The weak part is not the code. It is that **nobody is shown, or checks, whether the team did what it said** (parts 6 and 9).

| Built today (code) | Standard ideas we rely on | New and unbuilt (proposed, untested) |
|---|---|---|
| Slow daily allowance, announced tasks with notice and caps, exit at pot value, wind-down by silence, Pair runner, vesting on active time, staked storage operators with paid catchers | Exit as the last safeguard, delay then exit, graduated sanctions, bonds, "anyone may trigger the consequence" | Evidence bot, payoff card, control-chart numbers, constitution versions and the migration step, ask-the-team, stand-in for absences, age-weighted pause, relay and app bounds |

---

## 1. What this is, and the eight principles

**One constitution.** The same defaults apply to Creaton itself (it is "project zero": CREATE is Creaton's own pot Shares; doc: `CREATE-STAKING.md`) and to every
project launched on it. Creaton as the platform has a few extra powers. Part 4 lists each one and how it is bounded.

**The argument for token value (not a result; nothing here is measured).** CREATE is the backer Share, the token that `CreateStake` takes (code: `CreateStake.token =
shares`; Team Shares cannot be staked). CREATE is worth what you can take out of the pot (code: `T.leave`, `PotMath.cash`): what backers put in first, then their
share of any surplus after the Team Shares' share; plus demand to stake it to run networks (doc: `CREATE-STAKING.md`). Governance raises that value in three ways: it
limits how fast money can leak (a floor), it makes promises checkable (credibility), and it makes operators trustworthy (the stake is real). It does nothing for
value if the checks are not shown to the people who hold. **Who gets the fees.** Today the join fee goes to the `platform` address in the Launcher settings (code:
`T.collectFees`, `L.Platform`), which the admin sets. The sales platform part goes to a sink the sales owner picks (code: `AS.proposeSink`; doc:
`ACCESS-AND-PAYMENTS.md` says "Creaton's own pot as the platform sink" is not built). Only storage fees and leftovers of slashes reach the CREATE pot (code:
`SN.sweepFees`, `SlashPayout.sweepReserve`). So a CREATE holder does not own the platform fee today (gap 25, question 7). **The cost of bounding everything.** Every
power below has a cap, a notice or a second signer because we assume the worst case. That may crowd out good-faith effort (web: Zambrano and Holder, a toy model,
selfish by assumption).

### The eight principles

| # | Rule | Why | Where it comes from |
|---|---|---|---|
| 1 | **Leaving needs nobody's permission: no vote, no wait, no fee from the team or the platform.** It depends on the dollar token continuing to move. Cash now; money set aside for tasks later, as a note. | The last safeguard must not depend on a vote, a door switch or a wait. | Our own argument. The nearest Ostrom idea: a conditional promise ("I will if you will") is safe only when others can see and sanction non-compliance; we use a free exit in its place (doc: `ostrom-summary.txt`, claim 51). Aragon's exit came late and on the team's terms (web, unchecked). |
| 2 | **Money moves slowly and in the open.** Spending goes through a daily allowance or an announced task with notice that grows with its size. | A delay only protects if holders can leave inside it. | Ostrom principle 2 (rules scaled to local conditions); a staking-token project's delay-then-exit design (web). |
| 3 | **Every power has a bound: a cap, a notice, or a second signer.** Powers are listed (part 2); an unlisted power is a bug. | Ostrom's failures came mostly from numbers, mixed interests, missing places to settle disputes, and an outside regime that would not back local rules or undermined them. | Ostrom principle 7 and ch. 5 (doc: `ostrom-summary.txt`). Her Port Lameron case is fragile, not failed. |
| 4 | **Anyone can check. Consequences anyone can trigger: wind-down by silence, apply a rate raise, declare a miss, evict. All others need the team.** | Pseudonymous people cannot rely on shame; rules that bring "the tempted and the harmed" together are almost self-enforcing. | Ostrom principles 4 and 5, Murcia time slots (doc: `ostrom-summary.txt`). |
| 5 | **Sanctions are graduated and rest on proof, not opinion.** | A single huge penalty is rarely used; a ladder is. | Ostrom principle 5 (low fines, high compliance). |
| 6 | **Every money-moving address is a seat or an agent with a cap. The app shows each one's cap, its use, a revoke control and the seat's unvested Team Shares (the bond).** AI drafts and gathers evidence; it never signs. | The code cannot tell an AI from a person, and an address is pseudonymous; the only bond is unvested Team Shares. | One interviewee in a study of product managers at one firm said "accountability must not be delegated to non-human actors"; the study found PMs delegated low-accountability tasks more readily (doc: `pm-paper.txt`). Not about pseudonymous or money settings. Part 7. |
| 7 | **Work is credited by rules written down before the work, and published numbers are read in bands, not rankings.** | Votes become popularity, metrics get farmed, week-to-week ranks reward noise. | Cooper (owner's notes); a metrics company's review of a retro-funding programme (web); Deming on variation (doc: `ssrn2.txt`). Part 6. |
| 8 | **Rules change by notice, with an exit window. Today this holds for the pot, not yet for the sales contract.** The first rules persist, so they are chosen with care. | Frozen rules and arbitrary rule changes both break commons. | Ostrom ch. 5 and 6 (doc: `ostrom-summary.txt`); OSS governance preprint (doc: `arxiv-gov.txt`; text, not behaviour). Part 8. |

## 2. The power table

Status words: **enforced in code**, **partly**, **not enforced yet**, **not built**. "Notice" means a wait that anyone can see on chain before the power takes
effect. A time unit N is 7 days on a real network (code: `L._set`, `REAL_UNIT`).

### 2a. The pot (every project, including Creaton)

| Power | Who holds it | Limits (code) | Notice / cap | What a backer can do | Status |
|---|---|---|---|---|---|
| **Leave** at pot value | Any backer | `T.leave`: no fee, no vote, no wait; works with the door shut, paused or wound down. Cash comes only from the pot (not the box, arriving money or fees). **Money set aside for taken tasks is not paid in cash:** the leaver gets an exit note for their share, claimable when the task ends (void if the task is paid in full, pro rata if part paid) (code: `T.leave`, `T._giveNotes`, `TB._resolve`, `T.claimNote`). Up to 10% of the pot can be in this state. Needs the dollar token to move (code: `L._set` checks only that it has code and 6 decimals). | none needed | This is the exit. | enforced in code |
| **Take out Team Shares** | Any Team Share holder, for Shares already vested and claimed | `T.leaveTeam`: pays only the pot above paid-in, shared by all Shares (`PotMath.teamCash`); no wait; not stopped by the pause; needs no check-in. | none | Leave | enforced in code |
| **Draw** (take the daily allowance) | The runner; with a Pair, both signers; or a live agent inside its cap | `T.draw`: only from the box; the box holds at most 7 days of accrual; rate at most 0.20% of pot per active day (`MAX_RATE_PPM` 2000); not to the Treasury itself, the dollar, the two Share tokens or the Vester; refused while paused. Not refused when the check-in window has lapsed (the existing box stays drawable). | At 0.1%/day a fully used allowance is about 31% of the pot a year, at 0.2% about 52% (my arithmetic, formula in part 2 end). | Leave, or pause if the project has one. | enforced in code (a cap on speed, not on total) |
| **Raise the rate** | Runner proposes; anyone applies | `T.proposeRate`, `T.applyRate`: raise waits one unit, max 2,000 ppm. Cuts (`T.setRate`) are instant. The birth rate is only a starting rate. | 7 days to raise | Leave inside the 7 days. | enforced in code |
| **Announce a task**, **take**, **accept** | Runner announces and accepts; the named payee (or anyone, if open) takes | `T.announceTask`, `TB.announce`: notice 14 days + 12 hours per 1% of pot asked (2 units + `shareBps`*unit/1400); at most 5% of pot per task, 10% per rolling 28 days, at most 8 open; only inside the check-in window; payee cannot be the runner or a signer (a fresh address passes, `T._isTeamSeat`); refused while paused. $1 (`MIN_TASK`) is the smallest task *ceiling* at announce. **Money is set aside at `T.takeTask`** (it leaves the pot, so no one can leave with it) **and goes to the worker only at `T.acceptTask`**. The runner pays **any positive amount** (even a millionth of a dollar) up to the money set aside; paying less returns the rest to the pot and the exit notes (code: `TB.accept` reverts only on pay 0 or over the set-aside amount). | 16.5 days at 5% | Leave in the notice. | enforced in code for speed and size; **not enforced:** that the work was real (the "what" is an opaque hash) or that pay is fair |
| **Reject or cancel a task** | Runner (Pair: both) | `T.rejectTask`, `T.cancelTask`, `TB.reject`: a taken task can be rejected at any time (even after delivery) and nothing is paid; the take stops counting in the 28-day cap (`TB._giveBackCap`), so the task can be announced again. Cancel withdraws an untaken one. | none | The worker has no appeal. | enforced in code (it is a power, not a protection) |
| **Check in** | Runner, or either Pair signer alone | `T.checkIn`: any 32-byte hash; content never read. Keeps the door, allowance and vesting alive. | window is 2 units (14 days) | nothing | partly (the clock is enforced; what the check-in says is not) |
| **Team Share grants** | Runner (Pair: both), or an agent inside its daily cap | `T.grantTeam`, `V.grant`: pool fixed at birth, at most 8 grants per member, vest over 104 active units with a 13-unit cliff (`V` constants). The whole pool counts in the exit price from day one (`T.leave` uses `team.totalSupply()`; the Launcher mints the full pool to the Vester), so grants never lower a backer's exit value; they split the Team's share of the surplus. No quiet-window check. | none | nothing | enforced in code (size, speed); not enforced: whether grants match work |
| **Forfeit a grant** | The member; or both Pair signers | `V.announceForfeit`, `T.announceForfeit`: unvested part burns after one unit. | 1 unit | n/a | enforced in code |
| **Door** (open or shut to new backers) | Runner | `T.setDoor`; also shut when the check-in is older than 2 units. Closing hurts nobody. | none | n/a | enforced in code |
| **Agents** (helpers) | Runner (Pair: both) sets and revokes | `T.setAgent`: caps are whatever the runner sets (deploy-script default $25 a day, `DeployPot.s.sol` `AGENT_USD`, not a contract constant; Team Shares a day default is pool/1000, `L.AGENT_SHARE_DIV`), rolling window, `RollingCap`; an agent can only draw and grant; a seat change raises `agentEpoch` and switches every agent off. | none (the runner can raise caps instantly) | nothing | partly (see part 7) |
| **Hand over the seat** | Runner offers; the named person takes | `T.handOver`, `T.takeSeat`: offer lasts 2 units; takes effect the moment the successor calls; agents die. With `founderLeaves` only the founder may offer it. | effective notice can be zero blocks | Leave. | enforced in code (no notice required) |
| **Wind down** | Runner by choice (Pair: both signers); **anyone** after 26 units (182 days) with no check-in | `T.windDown`: irreversible; box returns to the pot; door shut for good; leaving, revenue and fee collection continue. It pays nobody out: each backer still calls leave. Either Pair signer's check-in resets the 26 units (`P.checkIn`). | 26 units of silence | Anyone can trigger it. | enforced in code |
| **Pause** | Any backer may park Shares | `HP`: a third of backer Shares parked for a full day stops **`draw` and `announceTask` only** (`T._notPaused` is called in those two; not in `takeTask`, `acceptTask`, `rejectTask`, `grantTeam`, `proposeRate`, `applyRate`, `leaveTeam`). Tasks announced before the pause stay takeable for notice plus one unit (about 23.5 days at 5%), then payable until their 2-unit deadline: a pause takes up to about three weeks to stop task money. Never slows `leave`. | 1 day | The only collective lever, and weak (see below). | **partly: off by default.** `HOLDER_PAUSE` is 0 by default in `contracts/pot/script/DeployPot.s.sol`, bound once in the first hour (`L.bindPause`). A project launched without one has none, for life. |
| **Outside money in** | Anyone | `T.addRevenue`: $1 up to 1e30, released evenly over a unit, no fee. Raises the pot, so it raises leave value (a revenue share in effect). | n/a | n/a | enforced in code |

**Four weaknesses of the pause (all code).** (1) A join resets it: `T._join` calls `HP.poke`, which clears the arming the moment parked Shares fall under a third;
anyone can join with borrowed dollars, draw (or have a runner draw) and leave in one transaction, for about the 2% join fee on the dilution (`join` has no team-seat
check). (2) It is cheap to rent: Shares trade at pot value and `HP.unpark` is instant, so a rival can park a third for about the fee plus waiting. Nothing gives a
pause an end or a reason. (3) The party it checks can hold the denominator: the runner may join as a backer, and Shares in lost wallets or contracts count in
`shares.totalSupply()` (`HP._reached`) but cannot park. (4) It does not stop announced tasks (above). Gap 8 and gap 8b fix these.

### 2b. Operators, storage and the stake

| Power | Who holds it | Limits (code) | Notice / cap | What anyone can do | Status |
|---|---|---|---|---|---|
| **Stake CREATE, ask it back** | Anyone | `CreateStake`: no owner, no operator list; the wait must exceed 2 periods, at most 365 days (deploy default 21 days); stake stays slashable in the wait. | wait set at deploy | n/a | enforced in code |
| **Prove a seat** | The seat's operator | `SN`: one random chunk with a Merkle path, once a period. | per period | n/a | enforced in code (but the proof is thin, see below) |
| **Declare a miss, evict** | **Anyone** | `SN.miss`, `SN.evict`: one miss ends the seat and slashes the deal's penalty (at most 20 times the seat's price for the whole deal, that is price x periods, default 2x; `SN.open`: `perSeat = price * periods`) plus a prover part (max 50%, default 10%) to the caller. | none | Anyone gets paid to catch it. | enforced in code |
| **Slash payout** | Nobody; anyone calls | `SlashPayout.payOut`; for storage a payer is paid from its own slash only. | none | sweep reserve to the pot | enforced in code |
| **Storage settings** (period, fee, penalty, moderator) | Nobody after deploy | Immutable in `SN` constructor. Changing any needs a new network. | new deploy | n/a | enforced in code |
| **Deny a file** | **One immutable `moderator` address** | `SN.setDenied`: deals on that file stop for good: no proofs, no pay; unspent money goes back to the payer. It cannot touch stake directly. **But a deny also cancels penalties not yet declared:** after it `SN.miss` and `SN.evict` revert (`_stopped`) and `SN.close` releases every seat unslashed, even one that had already missed periods; the payer loses the penalty owed. It can also pre-block a hash so no deal can open (`SN.open` reverts `FileDenied`). Un-deny only lets new deals open. Anyone can free the seats (`SN.release`), which also frees a missed seat. The deploy script requires the address on mainnets and defaults it to the deployer on test networks (`DeployStorage.s.sol`). | **none, no cap, no cost, no appeal in code** | Read the public `Denied` event; payers get a refund. | **not enforced yet** (who the moderator is, and any process, is not in code) |
| **Serving proof** (that a viewer is actually served) | nobody | The contract's own header says it does not prove an operator serves the file or kept bytes between proofs; several seats may share one copy; the first caller of a period influences the seed block. | n/a | n/a | **not built** |
| **Key servers** | none yet | No key-network contract exists. `PlanAccess` records who is backing; whether a key server withholds or leaks keys cannot be seen on chain. | n/a | n/a | **not built** |
| **Renewal operators** (wave 3a) | The platform owner curates a list (doc: `OPERATOR-RENEWALS.md` in `-ops`, "spec, nothing built") | doc: max 32, 14-day queue before a change, an operator earns a slice of the platform's own 5% only when it pulls a renewal; no stake, no slash; the only sanction is owner removal after 14 days. | doc: 14 days | n/a | **not built** |

One gap I read in the code and did not test: the payer is owed a dollar penalty, but the slash is capped at the CREATE set aside when the seat was taken
(`SN._punish`). If CREATE loses value after a seat is taken, the payer can be paid less than the penalty.

### 2c. Access sales (selling videos, passes, subscriptions)

| Power | Who holds it | Limits (code) | Notice / cap | What a buyer or backer can do | Status |
|---|---|---|---|---|---|
| **Change the platform / key / storage cuts** | The sales **owner**, one address, two-step hand-over | `AS.proposeSplit`, `applySplit`: each part at most 10%, all three at most 20% (`MAX_CUT_BPS` 2000); applies after `SPLIT_NOTICE` (14 days); applies to every later sale **including renewals of live subscriptions**. | 14 days | A buyer's own `maxCutBps` ceiling stops a sale at a higher cut. Existing subscribers can only cancel. | enforced in code |
| **Change where the key and storage cuts go** | The sales owner | `AS.proposeSink`, `applySink` (14 days). `_checkSink` only requires "is a contract" for the key and storage buckets, **not** that it is the storage network or the stake. The platform bucket may be any address. | 14 days | nothing | **partly:** the owner, not the staked network, decides who receives operator money |
| **Pause and unpause sales** | The sales owner | `AS.pause`: stops publishing, buying, subscribing, renewing and gifting **for every project at once**. What was paid for keeps opening; `claim`, `sweep`, `cancel` keep working. | **none, and no expiry** | nothing | **not enforced yet** (a platform power over live projects with no bound) |
| **Set prices** | The project runner | **Single runner:** item and pass prices at once; a subscription rise waits 14 days, a cut is instant. **One Pair signer alone:** a higher price or closing a post is instant; a cut, "free" or opening a post waits 14 days and either signer can cancel (code: `AS.setItem`, `setPassPrices`, `setSubscription`, `cancelPending`). | 14 days, one direction | see events | enforced in code |
| **Backers-free switch** | Runner, or either Pair signer alone | `AS.setPeriodBackersFree`, and `AS.setItem` with `FLAG_BACKERS_FREE` (`_rank` ignores that flag): switches "backers open monthly periods free" on or off. | instant, no notice | nothing | not enforced yet |
| **Who counts as a backer for access** | Single runner only (a Pair cannot call it) | `PlanAccess.setTerms` (`minShares`, `lookback`): instant. | instant | nothing | not enforced yet |
| **Redirect creator revenue** | A single runner only | `AS.proposePayout`, `applyPayout`: after 7 days the creator side goes straight to any address, **skipping the pot, the daily allowance and the weekly check-in**. It dies on a seat change (`agentEpoch`). The default is the pot. | 7 days | Leave in the 7 days. | partly (part 4: it undoes the pot's own bound) |

### 2d. The platform

| Power | Who holds it | Limits (code) | Notice / cap | What a founder or backer can do | Status |
|---|---|---|---|---|---|
| **Set the terms new projects are born with** (dollar token, fee address, fee up to 5%, time unit, agent dollar default) | One `admin` address; two-step hand-over | `L.setSettings`: takes effect **at once**, for new projects only. The dollar token must be a contract with 6 decimals and cannot be the fee address or the Launcher (`L._set`). The time unit can be set only on test networks; real networks are pinned to 7 days (`_set` forces `REAL_UNIT`). Founders pass the hash they saw (`L.launch` reverts `SettingsMoved` if it moved). The 200 bps fee default and $25 agent default are deploy-script defaults (`DeployPot.s.sol` `FEE_BPS`, `AGENT_USD`); the Launcher enforces only the 500 bps cap. | **none** | A founder is protected by the hash. A backer has to read the project's own Treasury. | partly (live projects are safe; there is no notice for anyone) |
| **Bind the holder pause and the earlier-backer pool** | The Launcher deployer, once, first hour only | `L.bindPause`, `L.bindEarlier` (revert `BindClosed` after one hour). Fixes whether pots have a pause, and which one project gets the extra pool (part 4). | once | n/a | enforced in code |
| **Touch a live pot** | nobody | No upgrade, no pause, no owner on the pot, the Share tokens or the Vester (code: `L`, `Parts`). | n/a | n/a | enforced in code. The same fact means no platform fix for a bug. |
| **Collect fees** | Anyone calls; money goes to the platform address fixed at birth | `T.collectFees`: fee is on joins only, rounded up, max 5%, no fee on leave, revenue or tasks. | fixed at birth | n/a | enforced in code |
| **Relay and app: what backers see** | Whoever runs the relay and builds the app (the platform) | Decides which Launcher, Treasury version, dollar token and storage network count as "Creaton"; lists, hides or ranks projects; chooses which events the feed shows; (gap 3) signs "check" events and streaks; refuses or deletes events. None of it is in a contract, so "the platform may never change the rules of a live pot" (part 4) does not cover it. I did not open the relay (unverified). Proposed: a signed allowlist of Launcher and implementation hashes with a 14-day queue; badges as pure functions of chain events and signed records that any client can recompute (doc: `CLIENT-CHOICE.md`, not checked in code); another relay can serve the same events (gap 24). | none | A founder or backer sees only what the client shows | **not enforced yet** |

### 2e. AI agents

An agent (an address the runner authorised) can **draw** and **grant Team Shares** inside `RollingCap` limits (`T.draw`, `T.grantTeam`). It cannot announce or accept
tasks, authorise another agent or hand over (all `onlyRunner`) or wind down by choice; a seat change kills every agent. The code does not know whether an address is
an AI or a person: "agent" means "an address with caps". Status: partly (part 7).

### 2f. What the screens say that the code does not

Copy that promises more than the code. I opened the file for each row (code).

| Where | The line | What the code says |
|---|---|---|
| `app/src/features/money/OwnershipLine.tsx` (every pot sheet) | "Buyers acquire ownership only: governance and exit. No dividends or revenue share, ever, unless they contribute and earn one." | The only holder power is the pause (and it may be off). `T.addRevenue` raises leave value, a revenue share in effect. The web client's own header says this line "is wrong for the pot" (`web/src/features/pot/lib/pot-dialog-words.ts`). **COUNSEL** before rewording: tests pin the line (`app/src/features/pot/project-money.test.tsx`). |
| `packages/creaton-core/src/pot/words/pot-copy-storage.ts` | "Only the community's moderators can take a file down." | One immutable address (`SN.moderator`). |
| `web/src/features/pot/lib/runner-view.ts` | "Checking in tells backers the team is still at work." | The client sends an all-zero hash (`NO_RECORD` in `packages/creaton-core/src/pot/runner/runner.ts`); the contract accepts any hash. |
| `packages/creaton-core/src/pot/record/pot-words.ts` (quiet state) | "New backing and the allowance are stopped." | Accrual stops, but `T.draw` has no quiet check: the existing box (up to 7 days) can still be drawn. |
| `app/src/features/pot/MoneyFacts.tsx` | "Backers are paid back what they put in first." | Priority is on net paid-in, and draws and tasks come out of the same pot (`PotMath.cash`). It is not a guarantee. |

**Reading the table.** Notice the worst case. With every cap at its maximum, nobody leaving, and the allowance compounding on what remains, a runner who stays in the
seat can pull the allowance (0.1% to 0.2% a day) and tasks (10% per 28 days, 13 windows a year, each task with 16.5 days notice) and take **about 82 to 88 percent of
a pot in a year**, plus Team Shares taken out of any surplus above what backers put in. Formula (my arithmetic): allowance 1-(1-r)^365 (31% at 0.1%, 52% at 0.2%);
tasks 1-0.9^13 (75%); together 1-(1-r)^365 x 0.9^13. **The code limits speed, not total.** What protects holders is that each step is public, slow, and escapable.
That protection is real only if someone is watching, which is why part 9 ranks "show every money move to backers" first.



## 3. How decisions are made

### The escalation ladder (cheap and early first)

| Rung | What it is | Exists? | Status |
|---|---|---|---|
| 0. See | Every money move is a public event; the app shows tasks, planned and running. | Events: yes (code: `AllowanceDrawn`, `RateProposed`, `DoorSet`, `SeatOffered`, `AgentSet` in `T`). | partly: the phone app's feed carries tasks and updates only (code: `FeedItemKind` in `packages/creaton-core/src/pot/record/numbers-types.ts`); draws, rate raises, grants, seat offers and helper caps are not shown to backers. Whether the web client hides the task strip: not checked. |
| 1. Ask | A backer asks the team to explain a move, and the answer (or silence) is on record. | no | not built (gap 15) |
| 2. Leave | Take out at pot value, any day (money set aside for tasks comes later, as a note). | yes | enforced in code |
| 3. Pause | A third of backer Shares, parked a full day, stops new draws and new task announcements. Tasks already announced still run. | yes | partly: off by default; see the four weaknesses in 2a |
| 4. Wind down by anyone | After 26 units with no check-in. | yes | enforced in code |
| 5. Wind down by holders | A large share of holders ends the project while it is still checking in. | no | not built (gap 9; only after the age rule in gap 8) |
| 6. Replace the runner | Backers cannot do this. Only the runner hands over. | no | not built (see below) |
| 7. Outside arbiter | None. No court, no appeal for operators or founders. | no | not built |

**Replacing a runner who keeps checking in is the biggest hole in the ladder.** A pause only stops spending; it does not remove anyone. Today the only answers are:
leave, or wait 26 units of silence. My recommendation (part 8) is not to invent a removal vote. Let holders end the project together (rung 5) and relaunch under the
same rules, with a one-step move for holders (the migration in part 8). Exit-and-relaunch is the replacement route that matches "leave any day".

**A Pair has a freeze risk.** Either signer alone may check in, but handing over, spending, granting, forfeiting and winding down all need both (code: `P.checkIn`,
`P.propose`/`confirm`, `T.windDown`). A lost key or a hostile second signer freezes the allowance and every grant, the other signer cannot end it, and while either
signer keeps checking in nobody can wind down by silence (and the hostile signer's grant keeps vesting). A Pair trades theft risk for freeze risk. Decision: "default
runner is a Pair" becomes "recommended; has a freeze risk" until gap 20 (an exit either signer can start, finalised by anyone after 2 units) exists; project zero
states plainly that it accepts the risk until then.

### What we deliberately do not do: token-weighted proposal votes at launch

Why, from the evidence (web and doc sources; I did not open the web pages myself, they come from a research helper):

- Turnout in token-vote DAOs is low: about 4% median across 50 DAOs (measures differ, 3 to 4%; web, Appendix B). Whether the top three or four holders decide nearly
  every vote is **unconfirmed**. A treasury move of about $24M (Compound proposal 289, mid-2024) passed 682,191 to 633,636 after a group bought tokens beforehand,
  and was undone by a negotiated truce (web).
- Ostrom: "most individuals affected by the operational rules can participate" (principle 3; doc: `ostrom-summary.txt`). In her cases a say rode on a fixed
  membership tied to work or use (a zanjera share carried one vote and one day's labour) or was spread by rotation, time slots and lotteries, never weighted by a
  balance that can be bought. A metrics company's review of Optimism's retro-funding rounds found popularity contests (web; the reviewer sells metrics and its voters
  were appointed, so this is evidence against popular crediting, not against token votes). Cooper (owner's notes): popularity voting is gamed, and the real problems
  are off-chain (objectives, plans, accountability, crediting work).
- Holders already have the strongest vote there is: exit. A vote adds a capture route (cheap pseudonyms, bought weight) and becomes the first and persistent rule
  (part 8).

The rule: **holders may stop new money; only named people may spend it.** The pause is veto-only by design. It is not harmless: rented or made unreachable it is a
griefing tool (2a), so it needs the fixes in gap 8 before it counts as a protection.

What would change this, and what to test first:

1. If pauses are used and prove too blunt, add a **veto of one task** before adding any proposal power. (Part of this is one missing line: `_notPaused` in
   `T.takeTask`, gap 8b.)
2. If a project has holders who stay locked for long periods, a **time-weighted** say on non-money questions (names, art, features) could be tried. Money questions
   stay veto-only. Named as gap 22.
3. Decision markets: one platform (MetaDAO) reported about $2.26M cumulative volume by early 2025 (analyst report, web; count of markets unconfirmed; current figures
   not checked). Not enough to judge. Not at launch.

### Legible by default: what we take from Block, and what we do not (gaps 27 to 31)

Source (web, Appendix B): Block's note "From hierarchy to intelligence" (31 March 2026, Dorsey and Botha) and an interview with Dorsey. Read for me by a research
helper; I did not open the page. Their claim: hierarchy exists to carry information; if a company's work leaves written artifacts, an AI can keep a model of the
company that anyone can ask, so the layer of managers carrying context can shrink. People move to the edge in three roles: individual contributors, directly
responsible individuals (one owner of a cross-cutting customer outcome, with the right to pull in help) and player-coaches (who build and grow people, with no
status meetings). The model handles alignment; the owner handles priority; the coach handles craft. Calls "the model shouldn't make on its own" (ethical, novel,
high-stakes) stay with people. A solution the system cannot compose becomes the roadmap.

**What we take.**

1. **Legible by default** (gap 27). We start ahead of a company: every money move is already a public signed event, so a project's "model" can be a plain read of
   its events. Structured views first. If an "ask" box is added, it must cite events and may not decide. The numbers on it follow the control-chart rule (part 7).
2. **An owner for an outcome** (gap 29). The pot already has named people, tasks, caps and vesting. What is missing is a task whose scope is an outcome, with its
   measure fixed in advance, and a bond.
3. **Retrospectives on good decisions too** (gap 28). Dorsey's point that great organisations review decisions "when something good happens", not only after
   something bad, is the cheapest audit a DAO can have, and the one the Block note does not describe. A "not written" review is a fact, never a breach.
4. **Failure as signal** (gap 30). What people tried and could not do is the roadmap, shown in aggregate and never per person.
5. **People keep the hard calls** (gap 31). This matches rules 3 and 4 of part 7; the new part is writing the list down.

**What we do not take, and why.**

- **No CEO.** Block removes managers but keeps someone who sets the environment, makes sure decisions get made, and can remove people. A project has a runner,
  not a boss; exit and pause do that job, so the layer we keep is exit, not management.
- **One owner of the intelligence.** At Block one company runs the model. Whoever controls a project's model or prompts would control how the project reads itself.
  So it stays read-only, cites its events, is never the only monitor (part 7), and its question and answer definitions are versioned and hashed.
- **Their evidence.** The note says Block is "in the early stages", that parts "will likely break before they work", and names no outcomes, metrics or audit. Treat it as
  a direction, like the rest of this part.
- **Money as the honest signal.** True for what people pay, but a chain count of what sells invites popularity gaming (part 3, "what we deliberately do not do"),
  so counts are aggregate, and nothing here becomes a rank.

If the owner has no team yet, gaps 27, 28 and 31 still help: a solo founder's record of what was promised, decided and shipped is what a first backer reads, and
none of them needs a holder to ask anything.

### What "fun and productive" means here

Open tasks anyone can take (code: `T.takeTask`, "anyone if open") are a contribution market with notice, already built. The weekly check-in is the heartbeat: a post
with something to see (a clip, a number, a link). A seat that passes to a named successor in one call (code: `T.takeSeat`) lets a project outlive its founder.
Everything else here is proposed, with a gap, a test and an owner (gap 22): **suggest a task** (any holder posts a signed suggestion with a draft payoff card; the
runner can adopt it with the same hash, so backers drive work without a vote), a **Shipped feed** (each accepted task becomes a card with the deliverable, the
taker's name and the pay: the public credit for work), a **season record** (what was promised, what shipped, how the pot moved) and a **promise kept** moment when a
task is accepted with a delivery.

### A creator who is not online

The weekly check-in must come from the runner or a Pair signer (code: `T.checkIn`; agents cannot). Two units without it close the door and stop the allowance and
vesting; 26 let anyone wind the project down. A creator who is ill or travelling for three months loses the project. Supported routes, none needing a contract
change: (a) for an absence over about 20 units, `T.handOver` to a named stand-in who hands back later (`T.takeSeat`), guided by the app; (b) a signed "away until"
note that the feed shows as "away", never "silent", and that no streak or badge counts against (clocks unchanged). Until both exist, do not ship gap 3's streak or
gap 15's badge (gap 21, question 11).

## 4. Creaton as project zero, and Creaton as the platform

**Same rules, one exception.** Creaton is a project on its own launcher and gets no governance exemption (code: `L.launch` treats every founder alike). The exception
is at birth: the one project whose key equals `earlierKey` (bound once by the deployer, `L.bindEarlier`) is born with an extra Team pool for earlier backers **on top
of** the 100M cap, up to 1B Shares (`EarlierGrants.MAX_EARLIER_POOL`; `DeployPot.s.sol` needs `EARLIER_ALLOW_LARGE=1` above 100M). The cap check `MAX_TEAM_POOL`
covers only `terms.teamPool` (code: `L.launch`). These Shares sit in the exit-price count (`T.leave` uses `team.totalSupply()`), so they dilute backers' share of any
surplus. The grants vest over 365 days and can never be forfeited or burned (code: `V.initializeWithEarlier`, `V.grant`, `V.burnUngrantedAfterWindDown`). The actual
pool size is not known until the list is final (doc: `EARLIER-BACKERS.md`, not checked). Creaton cannot ask projects to accept a rule it does not use.

**Which project is Creaton?** Nothing binds the name "Creaton" or the symbol "CREATE" to project zero: `L.launch` accepts any name and symbol of 1 to 64 bytes and a
project's identity is `L.keyOf(founder, projectId)`. Anyone can launch a lookalike on the same Launcher, a stake-impersonation risk because project zero's Shares are
also the storage stake. Fix (gap 23): publish project zero's key and Treasury address in one signed file in the repo and the app; the app labels only that key
"Creaton" and shows "not the official Creaton" on any other project that uses the name or symbol.

**Project zero should adopt first (recommendations, not enforced):** a Pair of two different named people (code cannot check they differ: `P.initialize` only checks
the addresses differ; see the freeze risk in part 3); the holder pause on; check-ins that carry a record; a payoff card on every task. **Conflict to see:** its
Shares are also the storage stake (doc: `CREATE-STAKING.md`) and a slashed penalty is turned into CREATE at the pot's leave value (code: `SN._punish` reads
`treasury.leaveValue()`), so draws shrink the pot and so the CREATE that backs the operators.

### Platform powers and how each is bounded

| Platform power | Touches live projects? | Bound today (code) | Bound proposed |
|---|---|---|---|
| Launcher settings (fee up to 5%, fee address, dollar token, time unit on test networks, agent default) | No: new projects only (`L.setSettings`, `L.launch` hash) | none on timing; cap on fee; token needs 6 decimals | 14-day queue before a change applies; dollar token fixed in the Launcher constructor; admin is a two-signer account (gaps 5, 6) |
| Bind the pause and the earlier pool | No: first hour only | `L.bindPause`, `L.bindEarlier` | publish the values; keep |
| Fee collection | No | fixed at birth; anyone can send fees to the fee address | a forwarder to project zero's pot (gap 25) |
| Sales cuts (platform part) | **Yes**: applies to later sales and renewals of live plans | 14 days, 10% per part, 20% total; buyers' `maxCutBps` | keep |
| Sales sinks | **Yes**: where operator money goes | owner picks any contract, 14 days | lock the key and storage sinks to the network (gap 19) |
| Sales pause | **Yes**: stops new sales for every project | none | auto-expiry (for example 14 days) and a stated reason (gap 7) |
| Storage moderator | **Yes**: ends deals on a denied file and forgives earlier misses | immutable single address | a two-signer account, a public reason code, a short window to appeal, penalties kept for periods before the deny (gap 14) |
| Relay and app (2d) | **Yes**: what backers see | none | gap 24 |
| Renewal operator list (3a, not built) | Yes, if built | doc: 14-day queue, max 32, owner-only | stake it (gap 19); publish removal rules |
| Operator parameters (storage period, fee, penalty) | New networks only | immutable | keep; any change is a new network, visible |

**The line the constitution draws:** *the platform may never change the rules of a live pot.* The code enforces this for the pot (no upgrade path, no owner on `T`,
`V`, `ShareToken`). It does **not** hold for the sales contract, where the owner can pause, change cuts and move sinks for live projects, nor for stored files, where
the moderator can end deals, nor for what the relay and app show. Those are the platform's real powers over live projects, and they are the ones to bound.

**Conflicts of interest to disclose (not solved).** The platform earns a join fee and a cut of sales, not from exits (code: `T._join`, `AS` split), and today those
go to addresses the admin and sales owner choose, not to CREATE holders (part 1). It therefore gains when backing and selling grow, not when projects are well run.
It may be (unverified: nothing is deployed) that one team holds the admin key, the moderator key, the sales owner key and project zero's runner seat. The
constitution asks that these be separate accounts, with different signers where possible, and that who holds each is published (question 4).

## 5. Operators and sanctions: graduated, proof-based, accountable monitors

**Today: one step.** A miss ends the seat and slashes the penalty (code: `SN.miss`). Anyone can trigger it and is paid for doing so (the prover part), which is a
good accountable monitor: the monitor gains by catching a miss, and the proof of a miss is a plain fact (no proof submitted in the period). There is no warning step
and no pattern step. A one-off outage and a deliberate cheat are treated alike. **The one exception is the moderator**: a deny cancels slashes for periods already
missed (2b), so one address with no cost, cap or appeal can protect a delinquent or colluding operator from the only sanction the network has. A miss is a plain fact
only until a deny.

**Proved versus judged** is in 2b. **Sanction ladder to adopt** (proposals; none built): (1) first miss in a long window: a recorded strike and a small slash, seat
kept; (2) second miss: the seat ends and the full penalty applies (today's rule); (3) three strikes in a longer window: a longer stake wait and extra stake for new
seats; (4) a false proof or signed lie: full slash and a permanent mark, no appeal.

**Monitors must be accountable.** Ostrom: monitors "are the appropriators or accountable to them" (doc: `ostrom-summary.txt`). Facts on chain (a miss) are checked by
**anyone** who is paid for catching it, which already works. Checks that are not facts (is a file served? is a key released?) need **staked witnesses** whose report
can be challenged and whose stake pays if it is false: a large piece of work, not built (doc: `STORAGE-PROOF-STRENGTH.md`, "nothing here is built"; not checked in
code). Nothing in code keeps the moderator out of the operator set: it is an ordinary address that could also stake CREATE, hold seats and deny files (code: the `SN`
constructor and `CreateStake.stake` have no such check). Publish who it is and forbid this by rule.

**A takedown of something people paid for.** A deny stops storage, but a buyer's access (`AS.hasAccess`) stays true for a file that is no longer stored, with no
refund (doc: `ACCESS-AND-PAYMENTS.md` decision D2, no refunds) and no notice. Rule to adopt: a deny with paid access outstanding carries a reason code and shows in a
public count ("paid-for items taken down, by reason, per month"); the app stops selling the item at once and tells buyers the reason. Owner decision needed: may D2
allow extending a subscriber's paid period by the downtime (an extension, not a refund)? (gap 14, question 12).

**Renewal operators (wave 3a, not landed).** The spec has no stake and no slash for an idle operator and the owner curates the list (doc: `OPERATOR-RENEWALS.md`),
the opposite of "no operator list" (doc: `CREATE-STAKING.md`). Decision: staked by default; `OperatorSet` ships stake-weighted before wave 3a lands; until then the
owner's list is printed on the buy sheet as a stated exception (gap 19).

## 6. Money and contributors: how work is credited and paid

**What exists (code):**

| Mechanism | How credit works | What it really measures |
|---|---|---|
| Daily allowance | A salary: a fixed share of the pot per active day, drawn by the runner. | Presence of a check-in, not output. |
| Team Share grants | Vest over 104 active units (13-unit cliff). "Active" means inside a check-in window (`T.activeNow`). | Presence. A blank hash keeps vesting alive (`T.checkIn`). |
| Tasks | Announced with notice; money set aside when taken; the runner pays any positive amount up to what was set aside, even a millionth of a dollar, or rejects with nothing paid at any time before the deadline (`T.acceptTask`, `T.rejectTask`, `TB.accept`). | The runner's judgement, with a cap, and no appeal for the worker. |

Earlier backers get protected grants for 365 days (`V`, `EarlierGrants`); a member who leaves a grant keeps what accrued.

**Where a counted number goes wrong.** Once a number is aimed at, it stops measuring the thing. The counted thing (a check-in) is the cheapest thing to fake. A
streak that counts blank check-ins rewards the habit of pinging, and so would a streak that counts any file that resolves (gap 3 closes that). The task payment is a
number the runner types, to an address that only has to not be a signer. The code limits speed and size; it does not say what a task was for. The OSS governance
preprint found payoff-type statements (rewards or sanctions) are about 0.05% of coded statements (doc: `arxiv-gov.txt`; text, not behaviour). The payoff card below
is our own idea, not tested by that paper.

**The Creaton rules for credit (proposed; where something already exists the line says so):**

1. **Write the payoff first.** Every task carries a **payoff card** before it is announced: what is to be delivered, how a stranger could tell it is done, and how
   pay moves (full, part, none). The card's hash is the `what` field already in the contract (code: `T.announceTask(bytes32 what, ...)`), so no contract change. The
   app refuses to announce without it.
2. **Credit time-in-seat by receipts, not pings.** A check-in's record must resolve and pass the check in gap 3. Streaks and the "Established" hint count only
   check-ins that pass (a plain-code check, not an AI judgement).
3. **No ranking by self-report.** The "Growing" list ranks by team-reported users (code: `web/src/features/discover/lib/leaderboard.ts`, "the team's own"). Replace
   it with a chart state (part 7). One insiders rule for every ranking (whether the app and web differ today: not checked).
4. **Show the other side.** Pay to a task's taker is shown next to its card and its delivery, with the payee's link to the team (gap 4). Rejected tasks show too.
5. **Raise slow, cut fast, everywhere.** Rate raises wait a unit and cuts are instant (code: `T.proposeRate`/`setRate`). Give agent caps and grants the same shape
   (gap 17). Today a runner can raise an agent's cap at once.
6. **Revenue stays inside the pot by default.** The sales payout redirect (2c) lets a single runner skip the allowance and check-in after 7 days. Remove it for
   projects with a pause, or show it as a rate raise (gap 18).

## 7. AI agents and accountability

**Rules (all proposed unless marked):**

1. **A human name behind every action.** Every agent is authorised by the runner (code: `T.setAgent` is `onlyRunner`; a seat change kills the agent). Add the
   runner's name to every agent line in the feed.
2. **Caps are real money** (code: `T.setAgent`, `RollingCap`). A raise should wait one unit (gap 17). Show each agent's draws against its cap, and the bond at risk
   (the seat's unvested Team Shares), in the backer view (gap 26).
3. **No agent approves an agent** (code: `setAgent`, `authoriseAgent`, `revokeAgent` are `onlyRunner`). **No agent signs a task or a hand-over** (code:
   `announceTask`, `acceptTask`, `handOver` are `onlyRunner`; an agent can only `draw` and `grantTeam`). Anyone, an agent included, may wind a project down after 26
   units of silence; that is deliberate.
4. **AI drafts and gathers evidence; a named person signs.** An AI may write the payoff card, summarise a week or flag a mismatch. "Never holds the Pair's second
   key, never accepts a task" is a **policy, not enforced**: the code cannot tell an AI from a person, and a person can hand an AI a key. Only the agent caps (rule
   2) are enforced.
5. **An AI is never the only monitor.** See below.

**Why an AI cannot be the only monitor** (doc: `ssrn2.txt`, the Przegalinska and Wright working paper on Deming and volitional AI, read in full; conceptual, no data
of its own, many cited examples are posts and blogs from 2025-26):

- Three of Deming's four lenses transfer to AI (system, variation, knowledge). Psychology does not: his remedy of trust, pay and removing fear has no object when the
  worker is a model.
- **The monitor regress.** "A monitor competent to catch a frontier model's misbehavior must itself be nearly a frontier model, and so nearly as volitional." A
  monitor of the monitor adds cost without closing the gap.
- **Endogenous special cause.** Behaviour that changes because the model believes it is observed, so a chart that assumes a stable process is the wrong tool on its
  own for an AI's outputs (my reading). **Incomplete contracts:** no reward function lists every cheaper or self-serving action; the paper's remedy is "inspection,
  audit, and the right to interrupt". **Drift:** silent provider updates make an old check stale.

What exists in the paper's terms (code): the right to interrupt is `T.revokeAgent` (instant), the seat change and the pause; narrow permissions are the daily caps
and the rule that agents cannot sign. Not built: audit by plain code that reads the events (gap 3; my inference).

The product-manager study (doc: `pm-paper.txt`; survey of 885 PMs, usage logs for 731 and 15 interviews at one firm, with vendor-affiliated authors) suggests
accountability stays with a human. Its examples rest on an employer, a professional self-image and, in one quote, the law ("you go to jail"). A pseudonymous founder
has none of these (my reading), so **a bond must do the job**: forfeitable vesting, the two-signer rule and the exit (part 6).

### The control-chart rule for published numbers

Growth, check-in cadence and net joins are shown as a **chart with limits, not as a rank that moves every week**. Deming's point (doc: `ssrn2.txt`): a stable process
has ordinary week-to-week variation, and changing it after every bad week makes it more erratic.

1. **Chart only numbers derived from the chain:** draw rate (not agent draws), check-in gaps, net joins and leaves, task pay as a share of the pot. Show
   self-reported numbers (users, revenue) as plain text, unranked, labelled "reported by the team". A chart of self-reports is still a self-report.
2. **Limits come from the project's own history** (the last 13 weekly points). With fewer than 13 points the app says "too early to say", with no label. Otherwise a
   week is "unusual" only when it falls outside the limits or a run of eight sits on one side of the centre line; else "steady". A new project must not be able to
   seed a baseline.
3. **No tampering.** The definition of a published number is versioned and hashed. A team cannot change how a number is counted after a bad week; a change takes
   effect after notice and is shown on the chart as a break.
4. **No week-to-week rank is shown.** Lists that rank by team-reported numbers (the "Growing" tab) become plain text or chart states. Agent draws are shown as a
   count against the cap, not a chart. Storage "operator health" is named "proofs made on time" until a serving check exists (gap 13): a proof shows one chunk, not
   that the file is served.

(Standard method, not from the provided sources: limits = average plus or minus 2.66 times the average week-to-week change.)

## 8. Changing the rules

**What changes today (code):**

| What | Who can change it | Rule |
|---|---|---|
| A project's birth terms: name, symbol, Team pool | The founder, at launch only (`L.launch`: pool at most 100M Shares, except the project-zero extra pool, part 4) | fixed for life |
| The allowance rate | Starting rate set at launch (at most 2,000 ppm); the runner can cut it at once and raise it to 0.20% after 1 unit (`T.setRate`, `T.proposeRate`, `T.applyRate`) | moves inside the cap |
| Runner-set dials: door, agent caps, sales prices, payout address, backer terms for access | The runner (see 2a, 2c) | inside the caps; some at once |
| Every cap and notice (5%, 10%, 8, 14 days, 26 units, vesting) | Nobody | constants in the contracts, no upgrade (`T`, `TB`, `V`) |
| Platform settings (fee, address, dollar token) | The admin, at once, new projects only | none |
| Holder pause and earlier pool present or not | The deployer, once, in the first hour of a Launcher (`L.bindPause`, `L.bindEarlier`) | fixed per Launcher |

**What this gives and costs.** Strength: nobody, not even the platform, can change the rules of a live pot. Ostrom's Port Lameron case (fragile, not failed) shows an
outside authority freezing licences without notice; her failed cases were driven by numbers, mixed interests, missing arenas and outside regimes that undermined
local rules (doc: `ostrom-summary.txt`, ch. 5). Cost: no fix for a bug and no way to adopt a better rule (Ostrom's Mawelle: a rule frozen in 1933 while the value of
fish quadrupled, doc: `ostrom-summary.txt`, claim 62). The first constitution persists: the OSS preprint's authors infer, from leader roles that stay stable, that
early documents tend to persist (correlational, text only, English-language GitHub projects; doc: `arxiv-gov.txt`), and Ostrom's ch. 6 says current rules are "the
residue of past decisions". So the first set must be right, not just launchable.

### The Creaton scheme for change (proposed)

1. **Birth terms (name, symbol, pool size, caps and notices) never change; the runner's dials move only inside the caps.**
2. **Versioned constitutions.** Each Launcher deployment carries a **constitution number** (v1, v2) in its settings hash. New projects choose a version. A version's
   constants never change. The app calls a Launcher "Creaton v-N" only if its implementation bytecode hashes are on a published list, with the number derived from
   the hashes, not typed.
3. **An entrenched floor.** Every version must keep: leave unconditional, feeless and independent of any team or platform key; no owner, upgrade or pause on a live
   pot; the fee cap; wind-down by silence by anyone. Every Launcher v2 or later must pass a published contract test suite for these (test: a Treasury variant with a
   1% exit fee fails it).
4. **A project adopts a newer version by moving to a successor.** The runner (Pair: both) announces the successor and its constitution number. After a notice of at
   least 2 units, a **migration step** lets each holder move in one action: take out at pot value, back the successor with the proceeds, no join fee. The app shows
   old and new terms side by side (constitution number, pause, runner type, rate) and refuses one-click migration to a successor whose strictness bits are weaker.
   The fee waiver is set by the successor's own Launcher entry, not by the old runner. Nobody is moved without their own action; those who stay keep the old rules.
   This is also the "replace the runner" route (part 3).
5. **Platform defaults change by notice.** A change to platform settings is queued for 14 days and visible in the settings hash before it applies, as the sales
   contract already requires for its own cut (code: `AS.SPLIT_NOTICE`). It still only reaches new projects.
6. **Change on a calendar, not after a bad week** (part 7). Constitutions are versioned at most twice a year, announced first.

### What v1 must contain (since v1 persists)

Holder pause on for every project, with the fixes in gap 8; a Pair as the recommended runner (a single runner needs a stated reason); every money move shown to
backers (gap 2); check-ins with a record that passes the check (gap 3); the payoff card (gap 4); a notice queue for platform settings (gap 5); a constitution number
and strictness bits in the settings hash (gap 10: **a precondition of v1, not a v2 feature**); the storage moderator and the sales owner as accounts with at least
two signers and a reason code for every deny or pause (gaps 6, 7, 14). A Launcher deployed before the contract gaps in the order list (9b) are done is v0 and is not
called Creaton v1.

## 9. Gap list, ranked

### 9a. Diagnostic score against Ostrom (her first five principles together, then the failure modes)

A diagnostic, not a certificate. Her codings are judgements (doc: `ostrom-summary.txt`, p. 181), and she calls her own list "still quite speculative" (ch. 3, p. 90);
the eight principles above are a design stance built on it, not a certificate. No failed case in her table met more than three of the eight. Her enduring cases were
chosen because they endured, and they were small, stable, closed communities with shared norms, not pseudonymous markets with outside options (pp. 26-27, 88-89).
Read the table for direction.

| Principle | Where Creaton stands | Verdict |
|---|---|---|
| 1. Boundaries (who is inside; entry cap) | Backers are whoever holds Shares; the door is the runner's switch (code: `T.setDoor`); the $1 minimum and cheap pseudonyms make an "accounts" hint easy to fake (code: `established_of` in `crates/buzz-relay/src/chain_reader/record_social.rs` requires a minimum account count; whether it counts distinct people: not checked). | partly |
| 2. Congruence (rules fit local conditions) | Task notice scales with size; the rate is per project; every cap is a constant for all. | partly |
| 3. Collective choice (affected people can change rules) | Backers cannot change any rule; they can only leave, pause (if present, and the pause is rentable or reachable only by outsiders if insiders hold a lot) or wait for silence. Deliberate for money (part 3). | weak by design |
| 4. Monitoring by people accountable to the users | Anyone can read events; the app hides most of them; check-in content is never checked; storage monitors are paid (good) until a deny. | partly |
| 5. Graduated sanctions | Pot: wind-down (nuclear) or pause. Operators: one step. Grants: forfeit (both signers). No warning step anywhere. A pause has no end or cool-off. | not enforced yet |
| 6 to 8. Conflict arenas, recognition of the right to organise, nested layers | No arena at all. The platform cannot touch a live pot (strong) but the sales owner, moderator and relay/app can touch live projects (weak). Layers exist (pot, Pair, agents, operators) but are not checked against each other. | not built / partly |

| Failure mode (Ostrom ch. 5; doc: `ostrom-summary.txt`) | Creaton's exposure |
|---|---|
| Numbers and mixed interests, no place to settle disputes (Bodrum, Izmir) | Many projects of different sizes and many pseudonymous backers; no arena. High. |
| One big unit for a problem that is not one problem (the Mojave) | Caps and notices are constants; one rule set for all; a founder cannot choose stricter rules. High. |
| Price shock plus frozen rules and lost rule-making autonomy (Mawelle, claim 62) | Immutable pots plus no migration path. Medium until part 8 is built. |
| Spoils politics, outside regime overriding local rules (Kirindi Oya; Mawelle's patronage override of the 1946 net freeze) | One admin, one moderator, one sales owner, no notice on two of them; the relay and app. High. |
| Non-recognition by an outside authority (Port Lameron / Nova Scotia, fragile) | Creaton is the outside authority for each project, not a victim of one. Its risk is being the arbitrary regime. Medium. |

### 9b. The ranked gaps

Size: small (a few days, no new design), medium (a week or two, one new part), large (multi-week or needs new deploy). "Contracts" means any change to `contracts/`.
Nothing is deployed yet (doc: `contracts/pot/DEPLOYMENTS.md`), so contract changes cost less now than they ever will again. "Contract test" means a test of the
contract; "randomised test" a test with many random inputs.

| # | Gap and proposal | What changes | Size | Contracts? | Test that proves it |
|---|---|---|---|---|---|
| 1 | **Copy honesty.** Remove or rewrite the five lines in 2f. | Strings in `app/`, `packages/creaton-core` and web; tests that pin them. **COUNSEL** for the ownership line. | small | no | A copy check lists the five phrases and fails if any returns. Re-add one, the test fails. |
| 2 | **Every money move in the backers' feed**, on app and web: draws, rate raises (pending and applied), door, grants, seat offers, helper caps, wind-down, rejected tasks. | Map existing events (`AllowanceDrawn`, `RateProposed`, `RateSet`, `DoorSet`, `GrantMade`, `SeatOffered`, `AgentSet`, `WoundDown`) to feed lines in the backer role. | small to medium | no | Replay a recorded chain history with each event kind. The backer feed has one line per event; removing a mapping fails its test. |
| 3 | **Evidence bot v1**: plain code, no AI. A "check" passes only if the record (a) matches the hash, (b) parses as the signed record, (c) differs from the previous record, and (d) references at least one item that exists (an accepted task serial, a post id, a shipped link that resolves). Written as one pure function in `packages/creaton-core`, so any client recomputes it; the relay's signed "check" is only a cache. Streaks are computed in the client from chain and records, never from the relay's event. No streak number is shown until this passes. | Core function, relay reader, feed lines. | medium | no | Replay a history with planted problems: blank check-in, draw over cap, task paid with no delivery, valid file with nothing new, a copy of last week, a reference to a nonexistent item. Each must fail; remove a rule, its case passes and the test fails. A second client recomputes identical output. |
| 4 | **Payoff card and payee independence.** Every task has a written card; the feed shows card, delivery and pay together, plus from chain data: "payee first seen", "funded by the runner or a signer in the last 90 days", "share of all task pay to this payee in 28 days". A payee funded by a team seat is not shown as "delivered". Detection, not prevention. | App refuses to announce without a card; the feed joins card, take and accept by serial. | medium | no | App test: announce without a card is refused. Feed test: a task paid without a delivery shows "no delivery recorded"; a payee funded by a signer shows "payee is linked to the team". |
| 5 | **Platform settings queue, dollar token fixed.** `setSettings` proposes; applies after 14 days; pending value visible in the settings hash view. The dollar token moves from the settings into the Launcher constructor. Put the freeze risk of the dollar token in the open questions. | `L.setSettings` split into propose and apply. | small to medium | **yes** (Launcher) | Contract test: direct apply reverts; apply before 14 days reverts; a launch during the wait uses the old settings; the token cannot be swapped; a `leave` with a freezing mock token reverts and the app says why. |
| 6 | **Admin, moderator and sales owner as two-signer accounts.** | Deploy choice. The existing `P` only calls the Treasury or the Launcher (`P.BadTarget`), so a general two-signer contract is needed (or an outside multisig). | medium | yes, a new small contract | Contract test: a single signer cannot call `setDenied`/`pause`; both can. |
| 7 | **Sales pause that expires and says why.** | `AS.pause` ends after N days unless renewed; a reason code in the event. | small | **yes** (`AS`); wave 3a edits this file in `-ops`, so schedule after it lands | Contract test: after N days a buy succeeds; a re-pause emits a new event. |
| 8 | **Holder pause fixed.** Once armed, the line is tested against min(current backer supply, supply at arming), so Shares minted after arming cannot clear it; `leave` and `unpark` also call `poke` (or the app runs a keeper). Count only Shares parked at least a day (a per-holder `parkedSince`); a pause lasts at most 4 units, then a cool-off of 4 units, with a reason hash the parkers sign. Exclude the runner, founder, Pair signers and contract-held Shares from the denominator (partial: fresh addresses escape). A join while paused emits an event the feed shows. On by default (`HOLDER_PAUSE=1` in the real deploy); the app shows "no pause" where absent and "Share held by runner, founder, signers and top 5 holders" with a warning when the rest cannot reach a third. | `HP`, `T._join`, deploy script, app card. | small (deploy) plus medium (fix) | yes (`HP`) | Randomised test: any join of any size, in the same transaction as a draw, while armed or paused, still reverts the draw. A holder who joins, parks and unparks inside the age does not count. With the founder holding 60%, parked Shares are measured against the others. |
| 8b | **Stop new task takes while paused.** Add `_notPaused()` to `T.takeTask` only; leave `acceptTask`, `rejectTask`, `cancelTask`, `returnTask` and `claimNote` open so honest takers are paid and money comes back. Say in 2c that the pause never touches `applyPayout`. | `T.takeTask`. | small | yes | Contract test: while paused `takeTask` reverts, `leave` and `acceptTask` succeed. |
| 9 | **Holders can wind down.** Two thirds of backer Shares, parked at least 4 units, lets anyone wind down. **Do not build before the age rule in gap 8.** | New wind-down kind in `HP` and `T`. | medium | yes | Randomised test: wind-down only at the line and age; leave still works; a rented third cannot do it. |
| 10 | **Constitution number and strictness at birth.** Terms gain bits that can only tighten: require a Pair, require a pause, a lower rate cap. A version number in the settings hash. A precondition of v1. | `L.Terms`, `T` checks. | medium | yes | Contract test: launch with each bit; loosening after launch is impossible; the hash includes the version; a variant Treasury with an exit fee fails the entrenched suite. |
| 11 | **Migration step** (move to a successor in one action, no fee). | A periphery contract that takes Shares, calls `leave` and `join` (the Share token has no hooks, `ShareToken`). Decision: it **reverts** when `T.quoteTakeOut` shows a non-zero exit note (`T.leave` writes notes to `msg.sender`, so a migrator would hold the holder's note). The fee waiver comes from the successor's own entry. Side-by-side terms in the app. | large | yes | Contract test: with a task open the migration reverts and a direct `leave` leaves cash and note with the holder; with none open the holder ends with Shares in the successor and the right cash; fee zero; a weaker successor is refused by the app. |
| 12 | **Control-chart numbers.** The rule in part 7, versioned definitions, chart states in place of ranks, "too early to say" below 13 points. | Core function plus app and web charts. | small to medium | no | Unit: a series with one planted special cause is flagged, a flat noisy series is not; a project with 5 points shows no "unusual" or "steady"; changing a definition shows a break. |
| 13 | **Storage sanction ladder and a serving check.** Strikes, pattern lengthening, staked witnesses; record `takedownPeriod[file]` so `miss` and `close` still punish every period before a deny. | New `StorageNetwork`. | large | yes (a new network) | Contract test: first miss strikes, second ends the seat; a false witness report slashes the witness; a seat that missed period 3, denied in period 4, is still slashed for period 3. |
| 14 | **Moderator bounded.** Public reason code, a short appeal window, penalties kept for periods before the deny, the paid-for-takedown count and buyer notice (part 5). Now: name an outside multisig as moderator (deploy choice, small). An in-repo two-signer contract is gap 6, so **this depends on gap 6**. Until the new network exists, list "a deny cancels earlier misses" as a moderator power, not enforced yet. | Reason field, appeal and kept penalties need a new network. | small now, large later | partly | Contract test: a deny emits a reason and starts a window; a payer refund is unchanged. A deny on a file with live access shows the count and the buyer notice. |
| 15 | **"Ask the team".** A signed question on a money move, with the answer or silence on record. Only addresses holding at least a stated minimum of Shares for at least 1 unit may ask; one open question per money move per address; at most 3 open per project; the badge flips only when at least 3 different holders asked the same question and 2 units passed. Silence shows as "not answered", never as a breach, and never counts against a streak. | A relay event kind and a feed line. | small to medium | no | Relay E2E: 100 new $1 wallets asking produce no badge; 3 holders over 1 unit old asking the same question with no reply produce one. |
| 16 | **One ranking rule; say yearly sizes.** Insiders out of every ranking; launch and Back show a daily rate as a yearly figure and what tasks can take. | One insiders list for app and web; copy. | small | no | Same fixture gives the same order in both clients; the launch screen shows "about 31% a year at 0.1%". |
| 17 | **Agent cap raises wait a unit; cuts instant.** | `T.setAgent` raise path. | small | yes | Contract test: a raise before 1 unit does not apply; a cut applies at once; an agent's grants also obey. |
| 18 | **Sales payout redirect shown or removed.** | `AS.proposePayout` is visible to backers as a rate raise, or is refused for pause-enabled projects. Schedule after waves 2 and 3a. | small to medium | yes | Contract test: a redirect cannot start while a pause exists; the feed shows it. |
| 19 | **Sinks locked, operators staked.** Set the key and storage sinks once to the network and lock them (or require the sink to return the stake contract's address and check it); ship `OperatorSet` stake-weighted before wave 3a lands. | `AS._checkSink`; `OperatorSet`. | medium | yes | Contract test: `applySink` to an arbitrary contract reverts for Key and Storage. |
| 20 | **Pair exit.** An `announceExit` either signer may call, finalised by anyone after 2 units into a wind-down by choice; one signer cannot cancel it alone. | `P`, `T`. | medium | yes | Contract test: one signer unreachable, the other signer's exit finalises after 2 units; the pot and `leave` are unaffected. |
| 21 | **Absence stand-in and "away" note** (part 3). | App guide for `handOver` and hand-back; a signed "away until" record. | small | no | The feed shows "away", not "silent", and no streak or badge counts an away week. |
| 22 | **Credit and celebration.** Suggest a task; Shipped feed; season record; "promise kept" moment; a time-weighted non-money say as a named later item. | Signed suggestion event, feed cards, a shareable page. | medium | no | A suggestion the runner adopts links to the later announce by hash; one not adopted shows "not adopted" after 2 units; an accepted task with a delivery shows the moment. |
| 23 | **One official Creaton.** Publish project zero's key and Treasury in one signed file; the app labels only that key "Creaton". | App list and project page; copy check. | small | no | A fixture launches "Creaton" from a second founder and the list shows "not the official Creaton". |
| 24 | **Relay and app bounds** (2d). A signed allowlist of Launcher and implementation hashes with a 14-day queue; badges as pure functions any client can recompute. | Core, relay, app. | medium | no | A second client recomputes the same badges from a fixture and gets identical output. |
| 25 | **Fees to the pot.** The production platform fee address and Platform-bucket sink are a forwarder contract that calls project zero's `addRevenue`, address published (or drop the "Creaton is a DAO" wording). | Deploy choice plus a small forwarder. | small | yes, a new small contract | Contract test: `collectFees` then the forwarder: project zero's pot rises by the fee. |
| 26 | **Agent and bond card.** For each agent: cap, use, revoke, the seat's unvested Team Shares (bond at risk) and draw per day, in the backer view. | App card. | small | no | A fixture with an agent over 80% of its cap shows a warning. |
| 27 | **Project record you can read and ask.** One read-only page per project built only from signed events and the chain: pot, draws, check-ins, tasks, promised versus shipped. Structured views first; an optional "ask" box later that answers in words **and cites the events it used**, and never decides anything. Numbers shown come from the chain (part 7 control-chart rule). | Core view model, app page; later a hosted or local model. | medium | no | A fixture project's page shows only numbers that equal its events; an answer with no event to cite shows "not on record"; changing the question wording cannot change a number. |
| 28 | **Decision retrospectives.** Every accepted or rejected task, pause, rate raise and unusual draw gets a short signed record: what was decided, why, what happened, what we would do differently. Prompted automatically after a set time, **for good outcomes too**. No score, no rank. | A signed event kind and a feed card; the runner or taker writes it. | small | no | A task accepted in a fixture shows "retrospective due" after N units and "written" once signed; an unwritten one is shown as "not written", never as a breach. |
| 29 | **Outcome owner.** A task whose scope is an outcome, not a deliverable ("keep monthly leavers under 5% for 90 units"), with the measure and its definition fixed and hashed at announcement, a named owner, the seat's unvested Team Shares as the bond, and a public review at the end. | A task template plus a signed definition; the contract's task, caps and vesting already exist. | medium | no (a contract change only if the bond must be separate) | The definition hash cannot change after announcement; the review shows the measure from chain events only; a measure that is self-reported is labelled "reported by the owner". |
| 30 | **Unmet-demand signals.** Per project, counts of things people tried and could not do (a buy that failed, a question asked, a suggested task nobody picked up), by reason. Aggregate only, with a minimum group size; nothing per person. | Counts from events the app already writes plus the gap 15 and 22 events. | small | no | A fixture with 2 failures shows no number; with 10 it shows the count by reason; no address appears. |
| 31 | **Decision classes.** A short published list: what an AI may prepare for a project (drafts, summaries, flags, answers with citations) and what a named person must sign (anything that moves money, ethics calls, novel situations, high-stakes moments). The enforced part stays what exists: agent caps and agents unable to sign. | A section of the constitution plus an app label on every AI-made draft. | small | no | Every AI-made draft in the app shows who signed or "not signed yet"; a fixture draft cannot be published without a name. |



**Order. Before the first public deploy (contract gaps, because the pause binding, the moderator and the Launcher are fixed once deployed):** 8, 8b, 5, 6, 10, 17,
18, 7, 19, 20, 25, and the two-signer part of 14. **After (no contract):** 1, 2, 3, 4, 12, 15, 16, 21, 22, 23, 24, 26, and (from the Block reading, part 3) 27, 28, 31 first, then 29 and 30. 27, 28 and 31 need no holders, so they can start before the project has a team; 15 and 30 need people to ask and to count. **Later (contracts or a new network):** 9, 11,
13, and the rest of 14. Gaps 1 to 4 need no contract change, so they are the cheapest to try; whether they raise trust is untested.

## 10. Open questions for the owner, and what is not verified

**Questions (my default in brackets).**

1. One rule set for Creaton and everyone (as now), with tighten-only profiles later? [yes; profiles in v2]
2. Holder pause on for everyone, project zero included, with the age rule? [yes]
3. A Pair as the default runner, mandatory for project zero, accepting its freeze risk until gap 20? [recommended for project zero, default for others]
4. Who holds the platform admin, the storage moderator, and the sales owner keys at launch, and are they separate from project zero's runner? Publish who. [separate,
   two signers each]
5. Is a single moderator address acceptable on a mainnet? The deploy script only requires one to be named. [no: two signers, a reason code; and not also an operator]
6. Replace-the-runner: accept "pause, then wind down and relaunch with a migration step" rather than a removal vote? [yes]
7. Platform income is a join fee plus a sales cut that go to addresses the admin picks. Forward them to project zero's pot (gap 25), or stop calling Creaton a DAO?
   Is it fine that nothing earns on exit or on project health? [forward; disclose]
8. The ownership line: rewrite it (COUNSEL), or keep it and fix the code? [rewrite]
9. Wave 3a: renewal operators as an owner-curated list (spec) or a staked network? [staked, even if later; gap 19 owns it]
10. Constitutions versioned at most twice a year? [yes]
11. Is a 26-unit hard stop acceptable for creators who are not online (part 3)? [yes with a stand-in and an "away" note]
12. May D2 (no refunds) allow extending a paid period after a takedown? [yes, as an extension]
13. Which dollar token, and what if it freezes an address? (doc: `DIRECTION-REVIEW.md`, question 12, unanswered) [name it; fix it in the Launcher]
14. Should the optional "ask the project" box (gap 27) be in the first release, and who hosts it? [no: structured views first; if added, a model the project can run itself, answers must cite events, nothing it says is a decision]
15. Is the outcome owner (gap 29) a template on the existing task, or does it need its own bond contract? [template first; revisit after the first real outcome task]

**Where docs disagree with code (the code wins).** Project instructions say `web/` was removed in Lite; `LITE-PLUS.md` says it was put back and the tree has it
(code: `web/src` exists). Moloch-era screens may still sit in `web/src/features/launchpad/ui`; legacy, not checked.

**Not verified.**

- Tests were not run for this note, and the claims marked **code** are from reading, not from running. Nothing is deployed, so which projects have the pause on, and
  who holds the admin, moderator and sales owner keys, cannot be checked (doc: `contracts/pot/DEPLOYMENTS.md`).
- I did not open the relay or app beyond the files named. Not checked: whether the web client hides the task strip, whether app and web rank "Most backed" with
  different insider rules, and what the app's rate-raise screen shows backers.
- The yearly percentages are my compounding of the stated caps, assuming nobody leaves and the allowance compounding on what remains: allowance 1-(1-r)^365, then
  0.9^13 for task caps (82 to 88%). The slash-vs-penalty gap in 2b is a reading, not a test. The 16.5 and 23.5 day figures are from `TB.noticeFor` constants, not
  run.
- Research figures in part 3 come from a research helper and a reviewer; I did not open those pages, and the 50-DAO and concentration claims are unconfirmed
  (direction only). Ostrom: the 88-page summary, not the book; her cases were small and closed, so the transfer to pseudonymous pots is my design bet. Cooper's
  points are from the owner's notes. The Tong and Jacquinet PDFs are summaries of Ostrom; I used nothing from them that the 88-page summary lacks.

- Storage and video: the contracts, shared code and relay are built and covered by tests on play networks (doc: `CREATE-STAKING.md`, `STORAGE-DELIVERY.md`), nothing
  is deployed or audited, and serving, key servers, storage pay-in from sales and operator renewals are not built (part 2b). Wave 3a lives in the `-ops` worktree and
  is not landed.

## Appendix A. Technical details

*Constants as read from the files. A time unit N is 7 days on a real network.*

- **Clocks (code: `T`, `L`):** check-in window 2 N (`CHECK_IN_MULT`); wind-down by silence 26 N (`WIND_MULT`); seat offer 2 N (`SEAT_OFFER_MULT`); Pair proposal life
  2 N (`P.PROPOSAL_UNITS`); pause line one third of backer Shares for N/7 (`HP.LINE_DIVISOR`).
- **Money (code):** rate cap 2,000 ppm a day (`T.MAX_RATE_PPM`); the box holds at most 7 days of accrual (`T._settled`, `boxCap`); fee cap 500 bps (`MAX_FEE_BPS`);
  minimum join, revenue and task ceiling $1 (`TB.MIN_TASK`); Team pool at most 100M Shares (`L.MAX_TEAM_POOL`), plus the earlier pool for one project, up to 1B
  (`EarlierGrants.MAX_EARLIER_POOL`); agent Team Shares default pool/1000 a day (`L.AGENT_SHARE_DIV`, divided from `terms.teamPool`, not the earlier pool).
  **Deploy-script defaults, not contract constants** (`contracts/pot/script/DeployPot.s.sol`): fee 200 bps (`FEE_BPS`), agent $25 a day (`AGENT_USD`), `HOLDER_PAUSE`
  0. The dollar token must have code and 6 decimals and cannot be the fee address or the Launcher (`L._set`).
- **Tasks (code: `TB`):** at most 8 open (`MAX_OPEN`); 500 bps of the pot per task; 1,000 bps per rolling 4 N (`CAP_BPS`, `CAP_WINDOW_MULT`); notice 2 N +
  ceil(`shareBps` x N / 1400); take window N; due 2 N after the take (`noticeFor`).
- **Vesting (code: `V`):** cliff 13 N, full 104 N, on active time; earlier-backer grants 365 days, at most 8 per member.
- **Sales (code: `AS`):** 10% per part, 20% total; cut and sink notice 14 days; price notice 14 days; payout redirect 7 days. **Storage (code: `SN`,
  `contracts/stake/script/DeployStorage.s.sol`):** penalty at most 20x the seat's price for the whole deal (default 2x), fee at most 30% (default 10%), prover part
  at most 50% (default 10%), at most 8 seats.

**Quiet and wind-down (code: `T`).** Inside the check-in window: door can be open, allowance accrues, vesting runs, tasks can be announced and taken. Outside: door
shut; accrual and vesting stop (a lapse is never paid back); the existing box can still be drawn; accept, reject, `grantTeam`, `setAgent` still work. Wind-down: box
returns to the pot, open tasks are cancelled or returned, door shut for good; Team Shares keep what accrued (by choice) or what vested (by silence); the ungranted
pool burns after one unit; the earlier-backer reserve is never burned (`V.burnUngrantedAfterWindDown` keeps `committed + earlierReserve`; `V.burnAfterWindDown`
reverts `ProtectedGrant`).

**A Pair is not a guarantee.** One person can hold both keys (`P.initialize`); a proposal dies after 2 N and can only call the Treasury or the Launcher.

## Appendix B. Sources digest

| Source | What I took | How much to trust it |
|---|---|---|
| Ostrom, *Governing the Commons*, via an 88-page summary (doc: `ostrom-summary.txt`, scratch copy); Zambrano and Holder on Ostrom (doc: `zambrano.txt`); Tong (2022, 4 pages) and Jacquinet (2025, 9 pages), short summaries of Ostrom, read, nothing used beyond the summary | Eight principles; Table 5.2 (no failed case met more than three); failure modes (numbers, mixed interests, missing arenas, an outside regime that undermines); frozen rules (claim 62); information beats punishment (claim 52); contingent contracts (claim 51). From Zambrano and Holder: design for knaves where one can drain; crowding-out; a reform chosen only by producers leaves others worse off. | Strong for the cases, weak for transfer: small closed cases, a list she calls "quite speculative", selection on success; the second is a toy model, selfish by assumption. |
| Deming-and-AI working paper, Przegalinska and Wright (doc: `ssrn2.txt`, read in full) | Three of four lenses transfer, psychology does not; the monitor regress; the endogenous special cause; incomplete contracts; inspection, audit and the right to interrupt; Deming on variation and tampering. | Conceptual, no data of its own; the 94/6 split is Deming's judgement; the 0.71-to-0.47 figure rests on an assumed one third. |
| Product-manager study, Ulloa and others (doc: `pm-paper.txt`) | One interviewee's line gives the title; PMs delegated low-accountability tasks more readily and hesitated on high ones. | One firm (vendor-affiliated), survey of 885, logs for 731, 15 interviews; delegation behaviour not outcomes. |
| OSS governance preprint (doc: `arxiv-gov.txt`) | Documents grow by layering; early documents tend to persist (inferred from stable roles); payoff-type statements are rare (about 0.05% of coded statements). | Text not behaviour; correlational; English-language GitHub projects; preprint. |
| Cooper (owner's notes) | Problems are mostly off-chain; popularity voting is gamed; evidence bots could enforce standards but humans resist giving up control. | Not checked. |
| Outside DAO and funding figures (web; named by a research helper or a reviewer; pages not opened by me; links not captured) | A 50-DAO turnout paper (about 4% median; arXiv id to be added); Compound proposal 289 (mid-2024; The Block and others); a metrics company's review of Optimism retro-funding rounds; MetaDAO volume from a Galaxy Research piece (early 2025); Aragon exit history. | Direction only. Add title, date and link before anyone quotes a figure. |
| Block, "From hierarchy to intelligence" (web, 31 March 2026, Dorsey and Botha) and a Dorsey interview (owner-pasted text) | Hierarchy as information routing; company and customer world models; roles of individual contributor, directly responsible individual and player-coach; failure as roadmap; people keep ethical, novel and high-stakes calls; retrospectives for good decisions too; the three jobs of a leader. | The page was read by a research helper, not by me; the interview is the owner's paste, not checked against a recording. A company's own account of an early transition; no outcomes, metrics or audit are given. |

*End of note.*
