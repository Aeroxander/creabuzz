# MVP plan: slow money, open exit

> **Superseded on launch order (4 December 2026).** The owner decided: the social web app (`web/`) launches first, then
> contributor projects without a raise, then an audited raise (the 19 October order). This plan's pot-first order and its
> choice of `app/` as the one client no longer apply. The pot design below stays as one candidate for the raise stage.
> See `BUSINESS-PLAN.md` section 6.

Written 2026-12-02 for the owner. This is the one page that says what to build before invites. It picks one spine from three proposals, keeps what six critics said survived, and drops what they refuted. Nothing was built, run or edited to write it. Not legal advice: **LAWYER** marks questions for counsel.

Marks: **UNVERIFIED** = nobody opened a primary source. **[assumption]** = a number I chose. **[derived]** = my arithmetic. **[critic]** = a figure a critic took from cached build output or ran in a small model; it may be stale. Words: holders have **Shares** or **onchain ownership**. I opened no web page myself. Every outside claim comes from four map reports and six critiques written today, which opened those pages on 2026-12-02. I did read the lite-plus pot code and the exit chapter of `COMPETE-AND-EXITS.md` read-only to check the constants used here.

---

## 1. The answer in 10 lines

1. **Build the pot, with no proposals.** Governance here is *slow money and an open exit*: take your part out any day at pot value, the founder spends only inside a limit, every bigger spend is posted at least 14 days ahead, and a quiet founder loses the keys. It needs no turnout, and nobody can outvote anybody.
2. **Refactor, not rewrite.** One client (`app/`, phone first, from branch `lite-plus`), one contract set (`contracts/pot`), the relay as it is. Freeze `web/` and the old contracts. `web/` is 194k lines and 101k of them serve the old money line.
3. **Zero contract changes for invites.** The pot deploys as tested, with the holders' "park a third" pause **off**. All three critics of the mechanism showed it can be lifted for $2 to $102 on a $10,000 pot and does not stop a task already posted. The app drops that promise.
4. **Conviction Markets stays as three ideas, not a machine.** Money against evidence (tasks), a floor for backers (Team Shares claim only what is above what backers paid in), and time as a display ("held since"). The paper has no formula, and our own conviction code lived one day (D3).
5. **Sales are out of the invite build.** The pot cannot make a buyer pay it. A public sale notice with the door open lets insiders buy in cheap. The page says: "What happens if this project is sold is not set yet." The first real sale goes through the paper path in `COMPETE-AND-EXITS.md` section 5 with counsel.
6. **Invites are a usability test on play dollars.** Run and attention behaviour cannot be tested with free money. Real-money behaviour waits for an audit, counsel, and a small capped pilot.
7. **8 weeks to invites, range 6 to 10**, one developer with AI agents, if week 1 to 2 clears its gate (Sepolia deploy, bundler, a real phone). Nobody has used `app/` on a phone yet.
8. **12 screens, 7 sheets, 10 deployed contract files (about 2,980 lines), 0 new contracts.** The old line is about 20,600 lines of contracts. The audit is one sixth of that.
9. **Honest limit, printed on the page:** this protects the cash, not the IP. Leaving does not protect you from a cheap sale. No page says "paid when it sells".
10. **Before any real money:** outside audit of the pot plus one batch of changes (helper grants, platform stake, door lock, size split), one counsel round, caps in the audited code, and a clean cohort run.

---

## 2. What we learned from the past

### 2.1 Conviction Markets in this repo

| Date | What happened | Where |
|---|---|---|
| 2026-08-10 | First launchpad built straight from the Outlier Ventures paper: problem stacks, curators, sponsors, verifiers, Participation Tokens by time x capital x contribution, graduation into a Moloch DAO. Six contracts "implemented + tested". | side branches `dao-launchpad`, `dao-launchpad-social`; **never merged** |
| 2026-09-09 | Rewrite. The conviction math and the Participation Token were dropped. The paper stayed as "a mental model" and six design principles. | `docs/dao-launchpad-plan.md` section 10 |
| 2026-09-14 | What survived into code: `VerifierSet.sol` (panels), `ClaimStake.sol` (stake to claim). | still in `contracts/src` |
| 2026-10-07 to 08 | `ConvictionVoting.sol` (accrual, half-life) built, then deleted a day later for `AllocationVoting.sol` ("support must hold for N hours"). D3: "real conviction returns later as funding pools." Never built. | `docs/v3-review/DECISIONS.md` D3, PLAN.md F7 |
| 2026-10 to 11 | Milestone panels became "unlock unless holders object" (D56). The pot (Nov) started with no vote at all. A holders' pause and a Council were added behind switches that are off. | `contracts/pot`, v7 |
| 2026-12-02 | The paper's own status: 11 pages, March 2026, no formula, no code. Its GitHub org has 0 public repos. "Part 2" was still "forthcoming" in April. Its fund now lists it as one sub-item. | `conviction.md` map, S1 to S9 |

### 2.2 Why it was dropped, in plain words

- **The paper is a manifesto.** Its own text says the mechanism design is open. Its text could not be extracted by any of us, so what we know of it is from its site and our own notes (**UNVERIFIED**).
- **The obvious formula goes wrong.** Written down (map section 8.4), "time x money x work" gives 70% to the sponsor who put money in early and sat still, and 19% to the two builders. Every fix is a number someone must defend.
- **Time did little.** Our own simulation: the 48-hour review dominated every half-life. A hold time did the same job "in two lines" (D3, F7). Accrual was most of the contract's 435 lines.
- **Its cousins failed at small size.** Giveth ended its conviction garden after 1.5 years with zero proposals (forum, 2024-02-07). The Token Engineering Commons voted to shut down on 4 Nov 2025; 13% of holders staked and the top 10 held 65% (secondary source, **UNVERIFIED**).
- **Voting needs turnout, and turnout is thin.** MetaDAO's median decision has about 12 traders and one passed with 2 (Alea Research, 2026-09-18). At 30 holders, 3 to 6 act.
- **Any per-person weight that pays is farmable** with fake accounts (our own synthesis, G3). It may sort or show. It may not decide money.

### 2.3 Four lessons that shape this plan

1. **No governance piece in either tree has been used by real people.** The pilot report is an empty template. "Worked" has always meant "tests pass". So this plan ships the smallest rule set and measures it before adding the next piece.
2. **The repo replaces mechanisms within days.** ConvictionVoting lived 1 day. The Council was removed and re-added in 3. D219 to D230 reversed three earlier decisions in one sitting. The cure is one short page that says what is in and out. This is that page.
3. **The newest line already answers the owner's question.** The pot has no proposals. That was built and tested (1,065 forge tests on v7, 735 test functions on lite-plus). It was designed, not yet used.
4. **Complexity is the real risk.** Two money lines coexist. Shipping one is worth more than any new mechanism.

---

## 3. The governance mechanism

### 3.1 In plain words

One rule sits over everything. **Turnout may add information. It must never be needed for safety, and it must never reduce the safety of people who did not turn out.**

The founder runs the project. Nobody asks permission for the weekly work. Money can leave the pot in three ways only:

1. a small daily allowance;
2. a task, which is posted days before any money moves;
3. a backer taking out their own part.

Every way has a clock. The clocks are long enough for a backer who looks once a week. If you do not like what you see, you take your part out. No vote, no fee, no wait. If the founder goes quiet, spending stops after 14 days, and after 26 weeks anyone can wind the project down.

**What a backer can lose before they can react [derived].** A backer who looks weekly always has at least 7 days to leave before any task money moves. Only the allowance moves with no notice. The worst case for a hostile founder who uses every limit:

| Window | At the default rate (0.10% a day) | At the ceiling (0.20% a day) |
|---|---|---|
| Any 14 days | about 2% of the pot | about 4% |
| 28 days, allowance plus tasks | about 13% | about 16% |

On a $20,000 pot that is about $20 a day and $2,000 of tasks per 28 days. A watching backer leaves long before the pot halves.

### 3.2 The rules exactly

Constants are in `contracts/pot/src` on lite-plus. The time unit N is 7 days on a real network and on the invite network. All dollars have 6 decimals.

| Right | Who | Rule | Source |
|---|---|---|---|
| Back | anyone | pay dollars, get Shares at the pot value that second; 2% to the platform; no early bonus | `Treasury.join`, `PotMath.sol` |
| Take out | any holder | burn Shares for the slice of the pot; no fee, no vote, never blocked by a closed door or a wind-down; paid on what has arrived (outside money arrives over one unit) | `Treasury.leave` |
| Allowance | the runner (one account, or a Pair; an agent inside a daily limit) | at most 0.20% of the pot a day (`MAX_RATE_PPM = 2000`), default 0.10%; at most 7 days pile up in the box; a rate rise waits one unit, a cut is at once | `Treasury.draw`, `proposeRate` |
| Task | the runner posts; a named payee takes; the runner accepts or rejects | at most 5% of the pot each, at most 10% of the pot taken in any 28 days, at most 8 open; notice is 2N plus 12 hours per 1% (16.5 days at 5%); money is set aside at the take; a task not done 2 units after the take returns | `TaskBook.sol` |
| Exit notes | a leaver during a taken task | a claim on that task's money if it comes back | `TaskBook`, `Treasury.claimNote` |
| Check-in | the runner or either Pair signer | weekly; no check-in for 2 units shuts the door, stops the allowance and vesting, refuses new tasks; at 26 units anyone may wind down | `CHECK_IN_MULT = 2`, `WIND_MULT = 26` |
| Team Shares | the runner grants from a pool fixed at birth | claim only what the pot holds **above what backers paid in**; vest on active time, 13-unit cliff inside 104 | `PotMath.teamCash`, `Vester.sol` 28-30 |

**Switched off for invites:** `HolderPause` (Park a third), `Council`, `HolderVote`, `EarlierGrants`. The deploy setting `HOLDER_PAUSE` stays at its default 0. The project record then says `contracts.pause = null` (`RECORD-V2.md` section 13), and the app must hide the Park screens. Check that in week 1.

### 3.3 Why the pause is off

Three critics read the code and agree.

1. **It is cheap to lift.** The line is a live ratio of backer Shares. A founder batches `join, draw, announceTask, leave` in one passkey transaction. Cost: 2% of the margin above a third, so $2, $20 or $102 on a $10,000 pot at margins of 1%, 10% or 50% (`STEP4-PLAN.md` row 16). On play dollars it costs nothing.
2. **It does not stop what you object to.** It gates only `draw` and `announceTask` (`Treasury.sol` 522 and 628). `takeTask`, `acceptTask` and `grantTeam` read no gate. A task already posted still gets paid. A founder expecting a pause can post 8 tasks first.
3. **It is an extortion lever at 5 holders.** One holder with a third can freeze the allowance forever, at no cost, and the frozen allowance stays in the pot, so holding is a net gain after about three weeks (`STEP4-PLAN.md` rows 3 and 17). A founder with two thirds of backer Shares makes it impossible.

Turning it off costs zero code, takes 185 lines out of the audit, and removes the Park sheet and its copy. If you want a stop later it must be built differently: count only Shares present when the notice was posted, gate `takeTask`, add a time limit. That is a new slice with its own attack review. It is not an MVP item.

### 3.4 How it handles the five cases

**Spending the treasury.** Small and routine: the allowance, no ask. Bigger: a task with notice and caps. A backer who dislikes a notice has one strong move: take out. The page says so. For small paid work the founder can pay from the box (built: `app/src/features/tasks/PayFromBox.tsx`), which needs no notice and is capped by the box.

**Changing the founder or the plan.** The plan is the weekly update and the posted tasks. The founder can hand over the seat (`handOver`). A backer cannot replace a founder by vote in this MVP. The page says: "The founder cannot be removed by backers." Their tools are leave, the quiet-founder shutdown, and silence. Reason: `HolderVote` and `Council` add about 1.2k Solidity lines and 3.4k app lines, and no project has asked.

**A sale offer (IP sale or acquihire).** Not in the MVP. The chain sees only money paid into the pot (`addRevenue`). See section 3.6.

**Disputes.**
- *Helper against founder.* A reject needs a written reason on the public record. A rejected task returns its money to the pot. There is no appeal in the MVP. The helper's protection is a public count of the founder's record (accepted, part-paid, rejected, lapsed). The money set aside at the take only stops the founder spending it elsewhere. It does not force payment. Say both on the task card.
- *Backer against founder.* Leave.
- *Backer against backer.* None. Nobody can take another's slice.
- *The platform.* It does not arbitrate. It can delist a project. It cannot touch money. **LAWYER** on this stance.

**An absent or bad founder.** *Absent:* no check-in for 14 days stops everything but leaving; at 26 weeks anyone winds down. *Bad but present:* leave. The most a founder can reach is the table in 3.1, and a task payee may be a second wallet of the founder. So the page shows who was paid and whether that account holds Shares.

### 3.5 What came from where

| Source | Kept | Dropped, and why |
|---|---|---|
| **Free** (leave first) | The core: leave, allowance, notice, caps, check-in. Conviction as display only. No proposals. Faucet per invite. Count invited people only. No Pair default. | Park a third (3.3). The sale letter with the founder's "X%" (a promise that binds nobody). Agree/Object tally weighted by Shares now (fakeable: join, tap, leave for 2%). "Pay the pot" address (money sent there is stranded: `Treasury.unaccounted()`). |
| **Exit as voice** | The leash in dollars, the printed worst case, the three-line rights card, the notice board, "founder acts by default". Honest sale limits. | The sale notice and sale preview (a profit story; invites insiders). "Exit page hosted anywhere" (a passkey only signs on our domain). The AI summary (first to cut). |
| **Conviction** ("Back it") | The design rule in 3.1. No Council, no HolderVote. Build on lite-plus. "Held since" as a display. | `Backing.sol` and the fast take: one holder with a quarter can cut everyone's notice to about zero, it holds Shares so a bug could block take-out, and `Treasury` has no room. |

### 3.6 The sale, honestly

The pot gives holders a claim on the pot, not on the IP or the company. If a buyer pays into the pot, backers are paid their paid-in first, then everyone shares the surplus. That is all the chain does.

What breaks if we add a sale flow to the pot now (all from the critics, checked against code):

- **Money stranded.** A plain transfer to the Treasury is never counted. Only `addRevenue` counts.
- **The wrong order pays the wrong people.** While the unvested Team pool is unburned, backers who take out first are paid on a diluted surplus. The map's worked case is $243,713 against $329,427 (`COMPETE-AND-EXITS.md` section 5, "A trap found in the pot").
- **Insiders buy in cheap.** The join price ignores the coming sale. A friend joining $11,840 before a $60,000 sale takes $12,667 from the original backers (the exit critic's model). The founder holds the door switch, and a public notice turns a private edge into a public one.
- **Leaving is not an objection at a sale.** A leaver gives up their share of the coming surplus, and the Team side gains $11,333 if half the backers leave (same model).
- **A public 14-day window scares real buyers** and a buyer will not promise anything to non-parties (`COMPETE-AND-EXITS.md` section 5, item 8).

So for invites: the project page says "What happens if this project is sold is not set yet. Nothing here pays you on a sale." The founder terms say: "When you start talking to a buyer, shut the door. Do not join your own project after that." That is copy, not code. The first real sale uses "Exit pilot v0": the founder's own company sells, an escrow pays it, a paying agent pays named people against tax forms, counsel reads everything first. Before any sale through the pot, these contract changes come first and are audited: a door that cannot reopen while an offer is open, a look-back list, vesting acceleration, a "wind down, wait for the burn, then pay" order. **LAWYER.**

---

## 4. Fundraising and how it ties to governance

### 4.1 How money comes in

- **No target, no deadline, no minimum.** A project holds what people keep in it. The founder can shut the door (`setDoor(false)`). That never blocks leaving.
- **Backers join at pot value** (the pot plus money still arriving, per Share). The first Share costs about one cent. 2% to the platform on the way in. Nothing on the way out. A backer who leaves at once gets about 98 of 100 back, and the Back sheet shows that in dollars first.
- **Fits a raise of $0 to about $100,000.** At the default rate a $20,000 pot gives the founder about $20 a day. That fits a cheap AI-built project. It does not fit a founder who wants to hire a team. The cohort will tell us.
- **Invites are play dollars on Sepolia** (`PlayDollar.sol` refuses any other chain). The faucet is public, once per address, so for invites the app hides the faucet button and the admin mints play dollars to invited accounts. Every 60-day measure counts invited people only.

### 4.2 How money leaves, and what governance rides on it

| Money out | Governance step it carries |
|---|---|
| Allowance, at most 0.20% a day | a rate rise waits 7 days; a quiet founder stops it; a leaver is never blocked |
| Task, at most 5% each, 10% per 28 days | 14+ days of notice, public record, leave first; paid only on accept; named payee only |
| Team Share grant | public on the project page, including grants to the founder's own seat (`grantTeam` has no notice, and a single runner can grant to itself) |
| Take-out | none |

### 4.3 Helpers, with no cash budget (owner decision 5)

An empty pot cannot pay dollars. `TaskBook` refuses a task under $1, so a pure Shares task cannot go through it. Two task kinds, both written into the app and its copy:

1. **Dollar task:** through `TaskBook`, 14-day notice, paid from the pot or from the box.
2. **Shares task:** a relay record, no notice. On accept the founder grants Team Shares (`grantTeam`). The grant shows publicly beside the accepted task.

Say this first on every offer: **Team Shares pay only if money comes in from outside, and only above what backers paid in. They vest over two years, with the first part after 13 weeks.** During the test they are a record, not a wage. The invite network cannot show a cliff pass (91 days against a 60-day test). A helper may hold at most 8 ordinary grants per project (`Vester.MAX_GRANTS_PER_MEMBER`), so the app gives one growing grant per helper per project, or says the limit.

### 4.4 The founder split and what backers are shown

The founder picks the Team pool (default 10,000,000 Shares) and the allowance rate. Backer Shares start near one cent, so the team's part of any surplus is large when the raise is small: about 91% at $10,000 raised and about 51% at $100,000 [critic, with the default pool]. A backer who reads "everyone takes their slice" will expect far more. So every project page shows one live line: **"Of any money that comes in above what backers paid, backers get X% and the team Y% today. It changes as people back."** That is a rule, not a price forecast. Showing "if sold for $Y you get $Z" is a profit story and the repo's own copy rule forbids it before counsel (`COMPETE-AND-EXITS.md` section 10). **LAWYER.**

Start asks the founder for the team side as a percent at a target raise, and the app picks the pool from it, with a recommended range (owner decision 3). The range itself is the owner's call.

### 4.5 The platform stake (about 1%, owner decision 1)

- **Invites:** no contract. It is a line of intent in the terms, marked "not binding during the test". **LAWYER** (a real company signs it).
- **Before real money:** a protected Team grant at birth, built in the pot, not as `ContributorKitV4` on the old line (that would keep the old line alive and double the audit). It uses the protected grant the Vester already has: 365 calendar days, no cliff, never forfeited. It claims only above the backers' floor, so it can never cost a backer paid-in money. Three gaps from `STAKE-DESIGN.md` section 2.4 must close first, and "1%" must be defined (of the Team pool, or of all Shares). **Disclose** that the platform, like the team, gains when backers leave before a sale.

### 4.6 How the two reinforce each other

1. **Exit raises the first dollar.** A small project with no brand can say "take it back any day". That sentence is the pitch.
2. **Spending in public builds the next raise.** Each kept notice, each check-in and each accepted task is a record. The next backer reads it before backing.
3. **Raising gives governance something to govern.** With no pot, only the check-in exists.
4. **Work pays in the same unit.** A helper who does more tasks holds more Team Shares, and they pay out of the same surplus.
5. **Early backers.** Everyone pays pot value, so there is no early bonus and no pump motive. A late joiner can earn more per dollar than a backer who paid for the work: in the map's case, 2.44 against 4.12 per dollar after a $50,000 sale with no Team pool, and 1.09 against 1.83 with the default pool [critic]. I keep today's rule. The pot's event ledger can rebuild who held Shares when each task was paid, so a "funded the work" credit can be computed later. Promise none. **LAWYER.**

---

## 5. What is unique

**Said plainly and kept small.** Built, tested in code, not yet used by people.

| | This MVP | MetaDAO | Plain DAO tools (Snapshot, Safe, Aragon, Tally) |
|---|---|---|---|
| Fits | $0 to about $100k, no minimum | curated sales with a minimum; $624.7M committed and $45.4M kept across 23 sales to 2026-09-18 | none: they sit on an existing treasury |
| A spend is decided by | notice, caps, and your right to leave | pass and fail markets on a price average, plus a monthly budget the team spends freely | a token vote |
| Needs turnout | no | traders; median about 12; one decision passed with 2; markets open on 5.4% of days | voters |
| One holder's remedy | take out at pot value, any day | a group liquidation proposal | sell or fork |
| What helpers get | dollars from the pot, or Team Shares above the floor | nothing in the product | nothing in the product |
| Sale to an outside buyer | not set yet (paper path with counsel) | one insider take-private found; no outside sale found | none |
| Weak at | the IP; attention; a sale | thin markets; little for tiny projects | turnout; a whale decides |

Sources for the MetaDAO column: Alea Research 2026-09-18 and MetaDAO docs, listed in section 13.

**What is truly different:** no proposals, a personal exit as the main protection, every spend posted two weeks ahead, and Shares for accepted work, in one phone product aimed at projects under about $100k. The monthly-budget idea is MetaDAO's own day-to-day control. Our allowance copies it. Our difference is that we skip the market for the rest.

**What is not unique.** The screens. A rival copies them in weeks. A public record of kept and missed promises. Optimistic governance (act, wait, veto), which Lido and Aragon run at large scale.

**What cannot be copied fast:** a count of projects that ran 60 days with no vote and kept their backers, and a count of closed sales that paid helpers. We have zero of each. Do not say "better than MetaDAO". Do not say "paid when it sells". The owner's thesis (AI makes projects cheap, raises are small, exits are an IP sale or an acquihire) is half served: the pot serves the first two. The exit is a paper path until a real sale closes.

---

## 6. In and out of the MVP

### 6.1 In

**Screens: 12.** Sign-up and sign-in (passkey, or recovery key). Home. Start (three answers). This week. You. Person. Post or thread. Project with five tabs: Updates, Tasks, People, Money, Room.

**Sheets: 7.** Back. Take out. Check in. Plan a task (founder, named payee only). Hand in and accept (one flow, with a reason on reject). Give Team Shares. Report.

**New app pieces, all small:**
1. A three-line "your rights" card on Money: *Spending is slow and capped. Every task is posted at least 14 days before money moves. You can take your part out any day.* Plus: *You get pot value, not what you put in. The founder cannot be removed by backers. If you lose every device that holds your passkey, we cannot recover your Shares.*
2. A "your limits" card for founders, in dollars for their own pot.
3. A founder record on the page: check-ins kept, tasks accepted, part-paid, rejected, lapsed, grants made (including to self), who was paid.
4. A plain line on each task notice, written by a template from the record: "asks $800, 4% of the pot, for X; the last four tasks were Y." No AI model.
5. The live "backers get X%, team Y%" line (4.4).
6. A "show who held Shares at the notice" line is cut. "Held since" for your own holding is already built (`app/src/features/pot/held-since.ts`).
7. Alerts: push and in-app for notices, plus an "Add to Home Screen" step in the backer's first ten minutes, because iPhone web push works only for a web app on the Home Screen (WebKit, 2023-02-16). The relay has no email path.
8. An invite link and code, an admin script that mints play dollars to invited accounts, an invite-only server page, a hand-made list of cohort projects instead of Discover.

**Cut first if time runs short:** a signal under each notice (a comment thread with the commenter's Shares beside the name; no tally, no power).

**Contracts: 10 files, about 2,980 lines deployed, 0 new, 0 changed.** `Launcher` 410, `Treasury` 1,068, `TaskBook` 535, `Vester` 360, `ShareToken` 122, `Pair` 135, `Parts` 33, `PotMath` 103, `RollingCap` 46, `Interfaces` 167. Per project: 5 clones (Treasury, backer ShareToken, Team ShareToken, Vester, TaskBook), 6 with a Pair. Per network: the Launcher, Parts, and `PlayDollar` (test networks only, 53 lines). In the tree but not deployed: `HolderPause` 185, `EarlierGrants` 159.

**Server:** the relay as it is (rooms, auth, media, push, sponsor, chain reader, signed numbers record kind 39009, `launch_update_authority.rs`).

### 6.2 Out, on purpose

1. Any proposal vote, token-weighted or not.
2. `HolderPause` in use, `Council`, `HolderVote`, seat elections (v7 only).
3. A sale notice, a sale letter, a "pay the pot" address, a sale preview.
4. A cross-project Work board, public Discover, separate boards, Messages, Saved, topic pages, Search, Season, Earlier backers screens (hidden, code stays). The Work board comes after day 30 of the cohort if helpers cannot find work.
5. Decision markets, conviction voting, quadratic voting, reputation scores, retro rounds, AI voting, a trading layer, Participation Tokens.
6. The old line: `contracts/src`, `contracts/next`, the launchpad in `web/`, CREATE, weekly rounds, bounties, courts, remix bonds, forecasts, boards.
7. The platform stake as code. A contract-level pot cap. A Pair by default.
8. Real money, any main network, desktop and native apps.

**For your worry about complexity:** 12 screens, 7 sheets, 10 contract files, 5 rights (leave, limit, notice, check-in, record), 0 votes, 0 new contracts.

---

## 7. Refactor or rewrite

**Decision: refactor.** This is option (b) in `code-shape.md`. `app/` is the one client. `contracts/pot` is the one contract set. The relay stays. A new thin client (option c) costs 10 to 14 weeks and re-does `app/`. Keep it only as the fallback if the real-phone test in week 1 shows `app/` is wrong at its roots (cost: about one week lost).

**Why `app/` and not `web/`:**
- `app/`: 51,210 production lines, 2,113 tests, built for a phone (360 px and 44 px press budgets in tests, 450 KB bundle budget). It reads only the pot (70 files import `core/pot`).
- `web/`: 193,583 production lines. 101,273 are the launchpad for the old contracts and 127 files outside it import that. It reads the chain by browser log scans. Its project tabs start 990 to 2,411 px down a phone screen.
- The data under both is the same: a project is a kind 37001 record; updates, tasks and help requests are kind 47003 records with the same tags, checked once in `crates/buzz-relay/src/handlers/launch_update_authority.rs`.

**Base:** branch `lite-plus`, not v7. It carries the v7 fixes that matter (`MVP-V6-5.md`: unaudited line, check-in press, recovery-key sign-up). Do not merge v7's Council. Port small v7 fixes one at a time.

| | Paths |
|---|---|
| **Keep** | `crates/buzz-relay` (do not cut more before invites; switch routes off by config). `contracts/pot/src/*` minus `EarlierGrants`. `app/src/features/{money,pot,tasks,team,project,room,posts,feed,home,week,you,account,alerts,notifications,safety,profile,start,launch}`. `packages/creaton-core/src/{pot,aa,account,social,client,project}`. The quality gates `app/scripts/check-*.mjs`. |
| **Move into core (later, only if the Work board returns)** | `web/src/features/work/lib/*`, `web/src/features/launchpad/lib/{tasks,help-request,weekly-update}.ts`. Pure and node-tested. |
| **Freeze, tag, keep serving creaton.io until cutover** | `web/`, `contracts/src`, `contracts/next`, their tests, scripts and 7 library submodules. No `ContributorKitV4`. |
| **Delete after cutover** | `packages/creaton-core/src/launchpad` except the files `app/` imports (ABI helpers, log-topic helper, the project-chain link, wallet errors, the earlier-backers claim), `core/org`, `core/templates` (about 26k lines). Relay: `org_grant_enforcement.rs`, `budget_enforcement.rs`, `crates/buzz-evm-allowance`, `api/dao_json.rs`, `api/evm_auth.rs` (about 10k lines). `web/src/features/launchpad` and its 127 importers. Old contracts after the old projects' founders are told. |
| **Stay off by flag** | `app/src/legacy`, market, earlier, season (about 4.5k lines). Cut after launch. |
| **Docs** | This page is the one MVP page. Put a banner on the other 232 Markdown files: "history, not a rulebook" (D55 says so itself). |

**Cutover:** point creaton.io's image target at the app (`runtime-creaton`), keep the frozen `web/` image on a subdomain for a while, put a read-only note on the old contributor projects, and tell their founders about the clean break (D223 accepted it).

---

## 8. Week by week to invites

One developer with AI agents. Counsel and the audit are not in the count. They run beside the build and set the date for real money. Dates assume week 0 starts Monday 7 Dec 2026 with no holiday break [assumption].

| Week | What | Done when |
|---|---|---|
| 0 (3 days) | Owner answers section 12. Branch from `lite-plus`. Mark the other docs as history. Book the auditor and a lawyer. | This page is agreed. Auditor and lawyer have dates. |
| 1 to 2 | **The gate.** Deploy the pot to Sepolia with a 7-day unit and `HOLDER_PAUSE=0` (`DEPLOY-TEST-NETWORK.md`, never yet run). Start the chain reader, sponsor and bundler. Build the Docker image once. Run the 90 pot journeys skipped on this line (`scripts/pot-full-loop.sh`) and the 1,246 relay tests that need Postgres. **Real-phone test 1**: 3 people sign up with a passkey, back, take out. Test passkey sync on iPhone and Android. Check that the app hides Park when the project has no pause, and whether a signed-out visitor can read a project. Counsel session 1. | Every pot journey green on Sepolia. Three people take out on a phone. **If not, the date moves or we switch to option (c).** |
| 3 | Founder side: Start with the founder's limits card in dollars and the team side as a percent. The rights card. The live "backers X%, team Y%" line. Plan a task with a named payee only. No Pair default (a Pair has no path for a missing signer except check-in). | A founder starts a project and posts a task in under 10 minutes. |
| 4 | Notices: template line on each notice, founder record, grants on the page, a reason on every reject, push alerts and the Home Screen step. The Shares task kind and the grant on accept. The accept-terms click **only with counsel's words**; until then the founder and helper agree on paper. | A helper does a Shares task and a dollar task end to end on Sepolia. |
| 5 | Invite plumbing: invite code, admin mint script, hide the public faucet, invite-only server page, hand-made cohort list, week-one runbook. Copy check (plain words, "server" not "relay", "Shares" or "onchain ownership" for what holders have). | A person with an invite signs up and backs in 10 minutes. |
| 6 | **Real-phone test 2**: 5 people, all three first-10-minute paths. Screen audit of `app/` using the method of `scripts/web-screen-audit.sh`. Fix the top findings. The signal under notices if time allows. | Audit list has no blocker. |
| 7 | Cutover (section 7). Invite the first cohort, 3 to 5 projects. | Cohort projects live. You can see check-ins and notices in one list. |
| 8 | Buffer. Onboard by hand. Write the 60-day queries (section 10) before day 1. | Queries run on a test project. |

**Smaller cut, 6 weeks:** no signal, no Home Screen step beyond a line of copy, no founder record beyond check-ins and accepted tasks. I would not cut the two phone tests or the week 1 to 2 gate.

**What makes 8 weeks believable and not 5:** the pot has never been deployed to Sepolia, the app has never been used on a phone, the Docker image has never been built, and 1,246 relay tests have not been run on this line. All four are week 1 to 2 work.

---

## 9. Before real money

Invites need no audit. Play dollars on a test network are the safe place to learn. Every money sheet already says the contracts are unaudited.

### 9.1 Contract batch, decided in week 2 and frozen before the audit

Do not change the contracts under a live cohort. New projects are born with new clones. Each item is from a failing test.

1. **Helper pay.** Grants for accepted work vested at accept and never forfeited, or a cliff of 0 to 2 units. Reason: a helper who delivers in week 1 and a founder who goes quiet in week 4 keeps about 6% of a 52-unit grant (vesting runs on the founder's check-ins).
2. **Platform stake** as a protected Team grant at birth (4.5).
3. **Door lock:** a door shut for a sale cannot reopen until the money arrives or the notice lapses.
4. **A pot cap** per project and a join cap per account, in the audited code. Suggest $10,000 and $500 [assumption].
5. **Size.** `Treasury` has about 496 bytes under the 24,576 limit and `Parts` about 342 under 49,152 [critic, from cached builds on lite-plus; the 999 bytes in `STEP4-PLAN.md` is stale]. Any of the changes above may break a limit. Budget a split of `Parts` as its own audited step, and measure first.
6. **A second signer on the passkey account** so the recovery key or a second device can move Shares (a Kernel validator). Today the recovery key only signs you in, and a passkey signs only on our domain, so the "exit must not need us" claim is false.

### 9.2 Audit scope (outside, not developer weeks)

- `contracts/pot` at the frozen commit, about 3,000 lines plus the batch. The map's guess is 3 to 4 weeks of auditor time [assumption from `STAKE-DESIGN.md`].
- The passkey account and sponsor path (`core/aa`, `core/account`, paymaster limits, bundler and sponsor hot keys).
- The server-signed numbers (kind 39009). The app trusts the relay for the "take out now" number. For real money the app checks it against the chain, or the server key joins the trust base. (The take-out sheet already reads the contract's own quote and sends a minimum-cash guard.)

### 9.3 Counsel (LAWYER)

1. Take-out at pot value as a redeemable or collective interest (US; UK FSMA s.235).
2. Shares and Team Shares as securities; MiCA, since Shares transfer with no lock; whether "no proposals" counts as governance at all.
3. Team Shares as pay for helpers (tax at vesting, worker status).
4. The platform stake and the 2% fee (issuer, adviser or broker?), and its conflict.
5. Who owns accepted work: assignment or licence; German law lets authors only license, and UrhG s.32a gives a later claim that cannot be waived in advance. Ownership passes only on full pay, or on a part-pay the helper signs to accept.
6. Whether naming real startups with Shares on a public test network is already an offer, even with play dollars.
7. **Before invites, one session:** the work-terms click, the terms of use and privacy note (holders, objections and EU personal data), and the stake line.

### 9.4 The gate to real money

All of: audit done and findings fixed; counsel's answers received; the batch frozen; caps in code; the numbers record checked against the chain; one full cohort cycle with no unexplained pot number; a first small capped real-money pilot with named people. Start small: one chain, caps raised in steps.

---

## 10. What would prove it wrong in 60 days

With play dollars and a 7-day unit, the cohort can test **usability and habits**, not money behaviour. It cannot test runs, attention under real loss, attacks, the cliff (91 days), wind-down (182 days) or a sale. Say that to the cohort and to yourself. The thresholds are my guesses [assumption]. Set yours before invites go out. Count invited, distinct people only (the public faucet gives free money to anyone). Write the queries before day 1.

1. **People cannot find the way out, or do not look.** If any backer in either phone test cannot take out unaided in 2 minutes, stop. At day 30, if fewer than half of backers can answer "what money can move in the next two weeks?" from the app, or fewer than 30% open a notice within 7 days of it being posted (measure opens, not a survey), then silence-is-consent is empty. If under half add the app to the Home Screen, that fails by design, not by behaviour. Next step then: a named reviewer for large tasks, or a refundable start, not a vote.
2. **Founders do not stay.** If fewer than 3 of the first 5 founders check in at least 3 weeks in 4 for two months, or two or more say they cannot run on 0.10% a day and a 14-day notice, the limits are wrong for real founders. Loosening them weakens the promise to backers. Then the pot is not the right shape, or the cohort is not the right users.
3. **Helpers do not come back.** If fewer than 10 accepted tasks come from at least 5 helpers who are not founders, or fewer than 3 in 10 helpers do a second task, paying in Team Shares above the floor does not pull work. With no cash budget this is the most likely failure, and it may be by design (Shares are worth nothing without outside money). Ask each helper "did you press it, why or why not".
4. **Do backers want a say at all?** If the signal is built and fewer than 1 in 5 notices gets any reaction, nobody wants a vote and none should be built. If two or more cohort projects ask "can we replace the runner?", add `HolderVote` then, behind its switch, as its own audited slice. I would add it only if two founders were bad, present, and refused to hand over, and backers said leaving was not enough.

Two conversations can disprove the sale story without a sale: one counsel call on the sale terms, and one buyer's lawyer reading them. If either says it cannot work, the sale story needs a legal company per project (as MetaDAO uses), and the pitch to founders weakens.

---

## 11. What the critics still doubt

Three proposals, six critiques, all "wounded". These are open after the cuts above.

1. **Exit is not a voice for the thing that matters most.** At an IP sale a leaver gives up their share of the surplus and the team gains. Exit protects cash. It does not protect against underselling, an off-chain sale to a friend, or an acquihire paid as salary. This plan states it on the page and does not fix it.
2. **Silence is consent only if the notice reaches people.** Protection depends on someone looking. A backer who never opens the app has none. Push needs the Home Screen on iPhone. There is no email.
3. **The passkey is a single point of loss.** Lose every device with it and nobody can sign for the Shares. Sync across devices has never been tested. The take-out also depends on our domain, bundler and sponsor. A second signer comes before real money (9.1).
4. **The leash is the best feature and is still leaky.** A founder can pay a second wallet inside the caps (about 13% a month). A record of "accepted n of m" can be farmed with the founder's own wallets. A junk check-in keeps the allowance running for a founder who is present and idle. `grantTeam` has no clock. The page shows who was paid, grants including to self, and check-ins without an update. It does not stop them.
5. **A Pair can become a zombie.** Either signer alone may check in, which blocks the 26-unit wind-down for ever if the other dies. Hence no Pair default.
6. **Open tasks can be front-run** and a rejected task is final. Hence named payee only.
7. **The helper loop may be dead on arrival.** Zero cash, Team Shares worth nothing without outside money, a 13-week cliff, a limit of 8 grants, and a 14-day notice before a dollar task can start. A helper's first ten minutes may end with "come back later".
8. **The founder's pitch is weak.** With no outside money Team Shares are worth nothing, and the only way a founder's ownership becomes money is a sale, which we do not support in the pot.
9. **Early backers are not rewarded** and the team side is large when the raise is small (4.4, 4.6).
10. **The time estimate.** Four never-done things sit in weeks 1 to 2. The first real-phone test may move every number. Any contract change risks the size limits.
11. **Is it a new way of governing?** It is a good, simple MVP. It is "slow money, open exit", not a veto. It is not yet a new way for the decision that matters most. Do not market it as one until a real-money pilot has tested a sale.
12. **Law.** Redemption at pot value, the platform stake, Team Shares as pay, who owns the work, and whether no proposals counts as governance are all open. A holder veto is the fallback if counsel says no-vote is not governance (`JOIN-LEAVE-DESIGN.md` section 12). The Park pause is not that fallback as built.

---

## 12. Questions for the owner

1. **Pause off for invites?** The "park a third" button (D228) comes out of the invite build and the pitch. Reason: it can be lifted for $2 to $102 and does not stop a task already posted (3.3). My pick: yes. If you want it on, the minimum is to gate `takeTask` too and change the copy to "a third can stop the allowance and new plans; tasks already posted still go ahead".
2. **Are the first startups fine joining with no sale rule?** The page says "not set yet", and the first real sale goes by paper with counsel. Founders get Team Shares that pay only on outside money. Name the startups and say what you have told them.
3. **Will you pay for counsel and an audit now, and is play-dollar invite a good enough first step?** I would book both in week 0. The cohort then tests habits, not money. Real-money behaviour needs a small capped pilot after both. Caps suggested: $10,000 a pot, $500 a join [assumption].
4. **Helper pay contract fix before or after invites?** My pick: after, in one batch before the audit (helper grants vested at accept, stake grant, door lock), and invites run with the pot as tested, with plain copy about the cliff. The alternative is to cut the cliff constant before invites. That is size-neutral but changes tests and reopens scope.
5. **Early backers: keep "everyone equal at pot value"?** My pick: yes, with no promise of a "funded the work" credit until counsel. And recommended founder split ranges: show the team side as a percent at a target raise. Which ranges?
6. **The 1% platform stake:** 1% of the Team pool, or of all Shares? A grant at birth or a share of each join? My pick: a protected Team grant at birth in the audit batch, and a "not binding during the test" line for invites. Should invited founders see it at all before counsel?

No question needed on the old Sepolia contributor projects: D223 already accepted the clean break. I will write the note in week 7.

---

## 13. Sources

I opened none of these myself today. They come from the maps and critiques, which opened them on 2026-12-02 unless a date says otherwise.

**Outside**
- Outlier Ventures, "Conviction Markets", 11 pages, PDF created 2026-03-11: https://convictionmarkets.io/Conviction-Markets-OV-Final.pdf and https://convictionmarkets.io. Text not extracted by anyone. Content is the repo's notes plus the site. **UNVERIFIED.**
- Alea Research, "Raise in Public, Spend in Public", 2026-09-18 (MetaDAO median 12 traders, one decision with 2, markets open 5.4% of days, $624.7M offered, $45.4M kept across 23 sales): https://alearesearch.substack.com/p/raise-in-public-spend-in-public
- MetaDAO docs (monthly budget, larger spends need a proposal): https://docs.metadao.fi/how-launches-work/sale.md ; governance overview https://docs.metadao.fi/governance/overview.md (pages undated)
- Giveth forum, "Ending the GIVgarden", 2024-02-07: https://forum.giveth.io/t/ending-the-givgarden/1320
- TEC retrospective (unnamed author, personal server, data to March 2026): https://gitea.jeffemmett.com/jeffemmett/TEC-analysis/raw/branch/dev/docs/synthesis.md. **UNVERIFIED** against TEC's own records.
- Lido dual governance guide: https://docs.lido.fi/guides/dg-guide (undated). Aragon optimistic governance: https://blog.aragon.org/optimistic-dual-governance-a-new-governance-design-leveraging-aragon-osx-plugins/ (undated).
- Gitcoin GG24 retrospective, 2025-11-28 (20% upfront, milestones verified): https://gitcoin.co/case-studies/gg24-solutions-development-grants-retrospective
- WebKit, "Web Push for Web Apps on iOS and iPadOS", 2023-02-16: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- W3C Web Authentication Level 3, 2026-08-25 (a passkey is bound to its origin): https://www.w3.org/TR/webauthn-3/. Related-origins section not read in full.
- Optimism, "Futarchy v1 Preliminary Findings", 2025-06-24: https://gov.optimism.io/t/futarchy-v1-preliminary-findings/10062

**Repo, read only**
- `creabuzz-v6.5` (`lite-plus`): `docs/next-version/{COMPETE-AND-EXITS,STAKE-DESIGN,MVP-V6-5,LITE-PLUS,DEPLOY-TEST-NETWORK,JOIN-LEAVE-DESIGN,STEP4-PLAN,RECORD-V2,FUNDRAISING-MECHANISMS,DIRECTION-REVIEW}.md`; `docs/v3-review/DECISIONS.md` (D3, D55, D56, D218, D219 to D230); `contracts/pot/src/*.sol` (line counts, `MAX_RATE_PPM`, `CLIFF_MULT`, `MAX_GRANTS_PER_MEMBER`, `MIN_TASK`, `_notPaused` at `Treasury.sol` 522 and 628, `PlayDollar.faucet` and `mint`); `contracts/pot/script/DeployPot.s.sol`; `app/src/app/router.tsx`; `app/src/features/pot/held-since.ts`.
- `creabuzz` (`v7`), read only: `docs/next-version/{JOIN-LEAVE-DESIGN,STEP4-PLAN,LAUNCH-READINESS}.md`, `contracts/pot/DEPLOYMENTS.md`.
- Working files for this page, in the session scratchpad `mvp/`: maps `history.md`, `conviction.md`, `alternatives.md`, `code-shape.md`; proposals `proposal-free.md`, `proposal-exit-as-voice.md`, `proposal-conviction.md`; six critiques `critique-*.md`; a small model `calc/pot.py` (reproduces the map's $24,390 and $41,210).

**Not checked by anyone:** the live site's build flags; any browser run; the Docker image; the 1,246 Postgres relay tests on lite-plus; whether signed-out visitors can read a project in `app/`; how a passkey account exits without our bundler; the related-origins part of WebAuthn.
