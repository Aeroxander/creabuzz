# The platform stake: final design
Written 2026-12-01 for the owner. This is the second version: three critics (contracts, law, money) attacked the first merged draft, and this page fixes what they found. Not legal or tax advice: **LAWYER** and **TAX** mark where an expert must confirm. No contract was built or run; every "holds" is from reading code.

Words: holders have **Shares** or **onchain ownership**. The platform's holding is "the stake". Marks: **[verified]** I opened the line myself today. **[derived]** my arithmetic (`calc/final.py` in the working folder). **[assumption]** a number I chose. **UNVERIFIED** no source I opened confirms it. File:line is in this repo (`creabuzz-v6.5`, branch `lite-plus`) unless it starts with `creabuzz/` (v7, read only).

## The design in short
1. **The rule.** Creaton gets Shares equal to 4 for every 100 of the founder's own starting Shares (4.04%), made at birth and held in one small vault contract per project. The vault cannot vote, sell or take money.
2. **Never more than 1% of what exists.** What counts is the least of three things: what has vested, what the vault holds, and 1% of the Shares that exist. In a balanced project (founder 25% at full award) that is exactly 1%. A crowd-led project pays less.
3. **Time, not events.** A quarter counts at birth. The rest counts month by month for 24 months, while Creaton hosts and lists the project. If Creaton delists, stops, or goes quiet for 90 days, vesting stops and the rest goes back to the project.
4. **Sized on the founder's start, not on the plan.** A founder cannot shrink the stake by choosing a small first budget (section 2.3).
5. **No change to the DAO.** `Moloch`, `Shares`, `AllocationVoting` are not touched. New: one vault, one small registry, one new kit (`ContributorKitV4`). "New Shares come only from awards" (D76) stays true.
6. **No revenue share, in code.** Money that reaches the vault from `Payouts` or by mistake goes to the project. Creaton's cash comes only from a sale list and a dormant take-out (section 4).
7. **Paid like everyone in a sale: no priority, no fee on top.** Public copy makes no promise that holders are paid when a project sells.
8. **Founder's split is a setting.** Founder at most 50% of founder plus first budget (kit constant), recommended ranges in the app. D79's third goes (section 6.3).
9. **The founder accepts a named letter** (its hash goes in the launch call). The hosted list shows only projects that carry the vault (section 3.3).
10. **Value.** About **$51k, $203k, $2.5M a year** (Low, Base, Upside) and **$1.6M to $19M on paper** in year 6. $1B of stakes needs **$100B to $500B of project value**. An option, not the road to $1B (section 11).

## 1. The rule, and the number
> **Creaton gets Shares equal to 4% of the founder's own, made at birth and held where they cannot vote or be sold. They count for Creaton month by month for 24 months while Creaton hosts the project, and never for more than 1% of the Shares that exist. In a sale Creaton has no better terms than anyone else: no priority, no fee on top.**

**Why 1%.**
- It is the top of what services alone have bought. Founder Institute takes 2.5% of future ownership through warrants, cut from 4% in 2022 [opened by me: https://fi.co/liquidity_pool, 2026-12-01]. Programs that pay cash take far more: YC 7% for $125,000 inside a $500,000 deal [opened by me: https://www.ycombinator.com/deal, 2026-12-01]; Techstars 5% for $20,000 [opened by an earlier run: https://www.techstars.com/investment-terms, 2026-12-01]. Creaton pays no cash (owner decision 5), so 1% is already at the ceiling for services.
- Every non-cash rate found went down over time. Pioneer and On Deck figures come from search summaries: UNVERIFIED, do not show a founder.
- **1% cannot reach $1B.** At 1% the stakes need $100B of project value (section 11). Pick the number for fairness and law.

**Pick:** cap 100 basis points of the Shares that exist; size `S = F × 4 / 99` (4.04% of the founder's start); 25% counts at birth, the rest over 24 months. All are kit constants shown in the launch record. **[assumption]**: the owner owns 4/99 and 25/75/24.

**Rejected.**
- **Flat 1% grant at birth, no vesting.** Cheapest, but charges before any service and cannot hand anything back. Weakest on "pay for services", counsel's strongest frame (`LAWYER-FEEDBACK-RESPONSE.md` row C1, via the map).
- **Top-up to 1% on every mint.** Needs a new `Shares`, so a new `Moloch`, `Summoner`, policy, budget factory and every kit, and breaks D76 (section 2.1).
- **Steps tied to events** (first outside work, sale help). Dropped after the critics: they pay for events Creaton does not perform, and the platform's own reviewers could trigger them (section 2.2).

## 2. Mechanism
### 2.1 Options compared
- **Flat grant at birth, no vesting:** cheapest, but weak on "pay for services" and cannot hand anything back.
- **Top-up to 1% on every award:** stays 1% always, but changes `Shares`, so a new `Moloch`, `Summoner`, policy, budget factory and every kit, and D76 breaks. Large audit.
- **Cut inside the work budget:** needs a new budget factory (initcode 49,093 of 49,152 bytes, map); covers awarded Shares only.
- **Paid contributor, no code:** not enforced.
- **Pick: vault, sized on the start, time vesting, 1% cap.** 1% of what exists in a balanced project until awards pass 3x the founder's start, then it dilutes. No DAO change, D76 true, small audit, an honest "time on the platform" frame.

[From `contracts-lite.md` §4 and `precedents-law.md` §8 in the working folder; I opened `mintFromMoloch` and `_checkUnlocked` myself: `contracts/src/majeur/MolochPatched.sol:1858-1877, 2033-2046`.]

**Why the vault.**
1. It does not touch the DAO. `Shares` is built into `Moloch`'s creation code, so any change re-opens the whole audit scope.
2. D76's sentence stays true: the stake exists at birth, and `mintFromMoloch` spends the DAO's own Shares before it makes new ones (`MolochPatched.sol:1862-1871`), so returned units go to people who do work.
3. A stake sized once ties no pay to later Shares sold or minted.

**Rejected:** "earned, no code" as the main path (not enforced: the founder's vote decides awards, and a reward cannot name the manager, `TreasuryMandate.sol:458` per the map). It stays as a fallback for a startup that cannot wait. A raise for a running project is impossible by design.

### 2.2 How it works (contributor projects)
1. **Size.** `S = F × 4 / 99`, rounded down. `F` is the founder's starting Shares. The kit refuses `S < 1e18` (one whole Share; `Shares.decimals` is 18, `MolochPatched.sol:1520`) and `F + S > type(uint96).max` (today a too-large budget reverts deep in `AllocationVoting.initialize` with `CapacityExceeded`, `AllocationVoting.sol:163-176`). Example: `F = 1,000` gives `S = 40.40`.
2. **Birth.** One vault clone per project, made by the kit, is a second starting holder with `S` Shares. It must be listed: `initialize` reverts unless listed balances equal supply (`AllocationVoting.sol:163-176`). The vault's address depends only on the kit and the founder's salt, never on the DAO address, so `predictDao` has no circle.
3. **What counts** (`countable`, a view anyone can read): the least of
   - `vested(t)`: `S × (25% + 75% × min(serviceTime, 24 months) / 24 months)`, per second, no keeper;
   - the vault's balance;
   - `others / 99`, where `others = totalSupply − balanceOf(DAO) − balanceOf(vault)`. That is "never more than 1% of the Shares that exist".
4. **Service time** stops at the first of: the controller calls `stop(dao)` (Creaton delists or stops hosting that project), or the registry's `beat()` has not been called for 90 days (Creaton shut down or went dark). Nobody can restart it for that project.
5. **Return.** `returnSurplus(dao)` is open to anyone once vesting is complete or service has stopped. It sends `balance − countable` to the DAO. A transfer to the DAO is allowed under the lock (`MolochPatched.sol:2043-2045`). After it the vault holds exactly what counted, and later awards dilute that, like everyone's.
6. **No refill, no top-up, no hand grants, ever** (a hand grant is a hidden switch; `docs/next-version/FOUNDER-PRICE.md:136-143` via the map). Nothing counts from Shares sold or money raised.

**Dilution, plainly.** The cap binds until `others` passes `4F` (awards past 3 times the founder's start). After that the stake is fixed at `4F/99` units and dilutes with everyone. Awards from reserves, budget and loot conversions change nothing for Creaton.

### 2.3 Why the stake is sized on the founder's start
The first draft sized it on `(F + B) / 99`, with `B` the first budget. The contracts critic showed a founder can game it at no cost: the founder is the only voter at first (the vault is excluded), so they pass a second budget alone later (lanes are 20%/66% and 10%/55%, `AllocationVoting.sol:160-161`). The founder's final share does not depend on which budget holds the work, so a smaller `S` only helps them. Also with tiny units (`F = B = 49 wei`) `S` was 0 and the read-back passed, because `_ownershipChanged` ignores amount 0 (`AllocationVoting.sol:414-415`) and the kit only checks `founderShares != 0` (`ContributorKit.sol:121`).

[derived] `F = 1,000`, plan 9,000: old rule honest `S = 90.9`, gamed (first budget 1,000, second 8,000) `S = 20.2`. New rule: `S = 40.4` whatever `B` is. Budget games do nothing.

**The price of that:** a crowd-led founder (10% at full award) ends with 0.40% for Creaton, not 1%. A founder-led one (50%) pays 1% because the cap binds. I accept it: it is honest, ungameable, and the cap keeps "never more than 1%" true for everyone. **Owner question 1.**

### 2.4 Pot projects

The pot is another stack (`creabuzz/contracts/pot/src`, read only, not deployed; about 423 bytes left in `Treasury`, UNVERIFIED until rebuilt).
- **v1: no stake.** The pot's 2% cash fee on joins stays (`Treasury.sol:44, 76`, map). Decision 4 says the pot needs one client and an audit first.
- **v2 pick: a protected Team slice in a no-exit holder**, vesting over 365 days with no cliff (`Vester.sol:21, 32`; `Launcher.sol:243-250`, map). It takes no paid-in money but shares the backers' upside (`PotMath.sol:93-96`); `MIN_GRANT = 1e18` sets a floor. Three gaps first: the slice must not be "1% of the pool" (zero if the pool is 0); `addRevenue` must count backer Shares only (`Treasury.sol:585`); decide what a Team Share becomes at the curve switch.
- **Rejected:** free backer Shares on every join (takes paid-in money); fee-in-Shares (the platform buys at full price, so the Investment Company Act counts it at cost; needs a keeper).

## 3. Exactly where it is enforced
### 3.1 Contributor projects: `contracts/`
Nothing can be upgraded: every DAO, `Shares` and policy is a clone of fixed code from an immutable `Summoner`. No project exists on a real network (`docs/sepolia-testnet.md` via the map), so nothing needs migrating.

| Piece | Where | What |
|---|---|---|
| **Registry** | New `src/StakeRegistry.sol`, one per kit version | Holds `controller`, `recipient`, the accepted letter hashes, and `lastBeat`. Controller and recipient change only after 30 days' public notice (same shape as `Payouts.announceSplit`, `Payouts.sol:166-173`). The controller is a 3-of-5 Safe on hardware keys. `beat()` is controller-only. Constructor names the operating company (section 4.5) |
| **Vault** | New `src/StakeVault.sol`: an implementation plus a minimal clone per project, address from the kit's CREATE2 | `init` (kit only, once), `countable`, `returnSurplus`, `stop`, `poke`, `announceExit`/`exit`, `sweep`, `approveRelease`/`release`. **No** vote, delegate, propose, approve, or arbitrary call. The only Share transfers: surplus or all units to the DAO, nothing else |
| **Kit** | New `src/ContributorKitV4.sol` (V1 stays) | Copy of `launch` (`ContributorKit.sol:119`) with: `launch(p, letterHash)`; `S` from `F`; `_holders` (`:239-248`) returns founder and vault; `predictDao` (`:100-111`) hashes both; a setup call `policy.setExcluded(vault, true)` on the predicted policy, the way `DaoLaunchKit.sol:377-385` does for the auction [verified]; the ceiling; the read-back |
| **Founder ceiling** | Kit, where `:130` is [verified] | Replace `p.founderShares > shareBudget / 3` with `founderShares × 10,000 > (founderShares + shareBudget) × MAX_FOUNDER_BPS`, an immutable set to 5,000. The cap does not include `S`: it is the founder's part of the plan before Creaton's. Update the mutation entry (`scripts/contracts-mutation-check.mjs:326-333`) and `test_bad_terms_are_refused` |
| **Read-back** | Kit, after `summon`, like `:189-202` | Revert `SetupNotApplied` unless: vault has code; `vault.dao() == dao`, `vault.kit() == this`; `balanceOf(vault) == S`; `S >= 1e18`; `policy.isExcluded(vault)`; the stored `letterHash` equals the one passed; `registry.letterOk(hash)`. A call to an address with no code "succeeds" silently, so the read-back is the only guard |
| **Size** | Deploy order | Measure first (`forge build --sizes`): registry, vault implementation, then the kit with both addresses as immutables. The kit must not embed vault bytecode (24,576-byte limit) |
| **Not touched** | `MolochPatched.sol`, `AllocationVoting.sol`, `TreasuryMandate.sol`, `Payouts.sol`, `scripts/check-majeur-fork.mjs` | None |
| **Deploy** | `script/DeployLaunchKit.s.sol`, `DeployV5Sepolia.s.sol`, `V5LocalFixture.s.sol`, `BackingLocalFixture.s.sol`; `scripts/sepolia-deploy.sh`, `dev-chain.sh`, `simulate-raise.sh` (map) | Registry, vault and kit entries |

**Rules inside the vault** (each is a guard with a mutation entry, section 10):
- `sweep(token)` refuses the DAO's Shares and Loot, is `nonReentrant`, and sets state before calls (the token is caller-chosen code).
- `exit` marks itself done before it calls `ragequit`, forwards what arrived (balance change) to `recipient` in the same call, and never burns an uncounted unit.
- `returnSurplus` and `stop` cannot move more than `balance − countable`.

Later kits (V2 weekly rounds, V3 backing pool) get the vault after V1 is audited. V3 has a gas cap on a launch (`ContributorKitV3.sol:62-67` via the map). In V2/V3 the market escrow holds listed Shares: they still count as "others", which is right.

### 3.2 Pot projects (v2, read only)
The holder and slice join the settings the founder signs (`Launcher.Platform`, `Launcher.sol:52-58`, `_set` `:543`, `settingsHash` `:421-432`); one protected 365-day grant in `Launcher.launch` (`:243-256`, Vester init like `Vester.sol:131`); `Treasury.addRevenue` (`:585`) counts backer Shares only; a new `PlatformStake` holder with no `leave` or transfer (`leaveTeam` only after `windDownKind() != 0`); the phone app shows the slice (`creabuzz/app/src/features/launch/launch-terms.ts` near `:85-88`, `BackSheet.tsx:204-206`).

### 3.3 Web app (`web/src/features`)
| What | Where | Change |
|---|---|---|
| **Listing gate** | `discover/lib/directory.ts:144`, `discover/ui/DiscoverCards.tsx:103-111`, `launchpad/use-contributor-provenance.ts:18-45` | Today the directory lists any DAO named in a launch receipt and only puts "Not set up the standard way" on its card; the hook reads one kit per chain. **Make provenance a gate:** list a DAO only if it came from a V4 launch, or from V1/V2/V3 launches before a fixed cutoff block (or a fixed list of the DAOs that exist now). The hook accepts more than one kit. Start offers only V4 |
| Ownership bar | `start/ui/contributor-start/SharesSplit.tsx`; math `start/lib/contributor-project.ts:575-590` | Third part "Creaton counts X% now, never more than 1%" |
| Founder ceiling | `contributor-project.ts:71, 442-447, 491, 597-605`; `from-pitch.ts:9`; `vote-control.ts:2` | Quote the ceiling and recommended ranges, not "a third". Defaults at `:66-74` (budget 90 days; founder 100,000; budget 300,000) stay |
| Before you start | `start/lib/contributor-start-copy.ts:44-55` | Line 1 gains the Creaton clause. Line 2 stays true |
| Launch record | `contributor-project.ts:884-935` | New field `platform: { vault, bps, letterHash }`, read from the chain |
| Holders, tab, chip | `launchpad/ui/HoldersCard.tsx:79-90`; `launchpad/lib/contributions.ts:214-219`; `ContributionsTab.tsx:429-492`; `ContributorStatusNote.tsx:19-60` | A fixed label from the vault address; a fifth box so the four boxes still add up; a chip. The vault is not a holder in counts |
| Platform line everywhere | Discover cards, Projects board, Home, right rail, any platform account's posts | The same line with the amount counted so far (anti-touting, section 9) |
| Copy check | `web/scripts/check-copy.mjs` | Every string in section 5 passes (I ran the repo's rules, section 5) |

### 3.4 What is off chain (nothing enforces it)
- The letter and what "hosts and lists" means. The controller must call `stop(dao)` when it delists. The contract cannot see it. The 90-day beat is the backstop.
- The sale terms, the closing list, the paying agent, the door-shut date and the 180-day look-back (no snapshot list in the lite contracts; no `exitTerms` slot in code, per the map).
- **The hosted list, the record and the tools.** This is the real moat. The contract cannot make anyone stay (section 8).
- The platform's own quarterly fair-value record (section 9).
- `docs/policies/HANDOVER-TO-COUNSEL.md:63` still says "'Creaton holding 2% of projects' appears moot too (the platform stake is dropped)" [verified]. Counsel has not been told. Fix it before counsel reads anything.

## 4. What the holding does and does not do
### 4.1 Votes: none, by code
- The vault has no function that votes, delegates, proposes or approves. A **selector-scan test** proves it from the ABI. Exclusion is honest only because the vault cannot act: `weightFor` never reads `isExcluded` (`AllocationVoting.sol:209, 526-538` [verified by the first draft]).
- A vote can un-exclude it (`setExcluded` is `onlyDAO`, `:209`). The effect: `S/(F+S)` joins voting supply, 3.9% at birth, so about 0.8 points on a 20% quorum, falling as awards come. At 1% it decides nothing anyway.
- One excluded slot per project; the list holds at most 16 (`:53`).
- Never a platform power to shut a DAO down or take tokens (`NEXT-GEN-DAO.md:420` via the map).

### 4.2 Take-out: not any day, and said honestly
Take-out cannot be switched off in a contributor DAO (D73, `DECISIONS.md:81`). `ragequit` pays treasury times units over all Shares and Loot, less the DAO's own (`MolochPatched.sol:1134`). The vault's whole balance is in that denominator until it returns the surplus: at most 3.9% of supply at birth [derived], for at most 24 months. It matters only when a project holds money; most hold none today (`contracts-lite.md` §6).

**The rule:**
- Only `countable` units can ever leave. Never an uncounted unit.
- Only when the project is dormant: `poke(dao)` records `(totalSupply, getProposalCount())` (`MolochPatched.sol:514`) and the time. The clock resets if the proposal count changed, if supply moved by more than 0.1% of the recorded value (so a 1-wei burn cannot reset it, `ragequit` refuses only zero, `:1141`), or if more than 30 days passed since the last poke. Anyone can poke; Creaton's keeper does daily. A skipped poke only delays Creaton.
- **Dormant for 365 days** means "no vote and no new Shares". A project can be busy off the chain and still look quiet on it. The copy says exactly that (section 5).
- 30 days' public notice (`announceExit`), then `exit`, which re-checks. Whole countable stake only. Controller only.
- Pot: only after a wind-down.

**Say plainly:** the vault has no take-out shield. A majority vote that spends the treasury also spends Creaton's part while others leave during the review and timelock. If everyone else leaves and the vault has not exited, the rest of the treasury has no claimant (DAO-held Shares are outside the total): rare; stated in the letter.

Why not any day: Creaton runs the server and sees payments land and teams go quiet. An instant exit is an insider's exit. **LAWYER** (rule 10b-5 applies to a redemption). The letter adds: Creaton never exits while it holds unannounced facts about the project, and does not change a project's listing or visibility within 90 days of `announceExit`.

**Rejected:** "closed or past the budget's expiry" (later budgets are not visible to the vault). A lock-guard slot (`Payouts` refuses guarded DAOs, `Payouts.sol:102-104`; D73 chose "no lock guard" for good).

### 4.3 Revenue: waived in code
`Payouts` counts every Share outside the DAO and its market (`Payouts.sol:186-188, 216`), and anyone can call `withdraw(who)` (`:155-162`), so money can be pushed into the vault. The old draft sent the earned part to Creaton: a standing share of revenue, for ever, whenever a DAO votes `Payouts` on. That is the main fact behind the partner presumption (`COMPETE-AND-EXITS.md` S36) and the profit-sharing reading, and it contradicts "No dividends or revenue share, ever, unless they contribute and earn one" (`TERMS-DRAFT.md:69`; shown at `web/src/features/launchpad/ui/widgets.tsx:198-199`, do not reword).
- **In v1 the vault never keeps money for the recipient.** `sweep(token)` sends the whole balance of any token or ETH to the DAO. The only money to `recipient` is the proceeds of `exit`, forwarded in the same call.
- One vault per project means a balance belongs to one project (the singleton draft mixed projects: revenue pushed in for project B could be swept to project A).
- Test: `Payouts.withdraw(vault)`, then `sweep`: zero to `recipient`.
- A later vault, for new projects only, may change this if counsel says yes.

### 4.4 Sale payouts: pari passu, never first, no fee on top
- The closing list counts `countable(dao)` at the door-shut date, like anyone's Shares, after the 180-day look-back. Uncounted units are not on it. **The vault never receives sale money:** the list names the registry's `recipient`, so the paying agent pays the company directly and no sale money passes through a contract Creaton controls. The platform never holds sale money (`COMPETE-AND-EXITS.md` §9 point 6).
- Same time, same net amount, pro rata, after deal costs and debts. Not first (no counsel will like it). Not last by rule (about $1,170 on a $120,000 sale: not worth a rank).
- Creaton signs the same mandate every holder signs, with no veto. No finder's or introduction fee from a buyer or seller: the accelerator role, not the marketplace role (`COMPETE-AND-EXITS.md` §6).
- Sale votes read "Shares not held by the founder or by Creaton". Say so in the sale terms.

### 4.5 Transfer, and who holds it
- Contributor Shares are locked from birth with no exempt address (`ContributorKit.sol:161-168`, D77). The vault has no `approve`, no `transfer` except the two sends to the DAO, and no call into `SecondaryMarket` or `WeeklyRounds`. Creaton's Shares are never sold into a market or an index.
- **Who holds the stake: Creaton's operating company, never project zero and never any entity whose Shares are CREATE.** D222 (`DECISIONS.md:232`) says "CREATE is its Shares, all platform fees go to its treasury", and `EARLIER-BACKERS.md` §1 gives SAFT holders CREATE Shares from a Marshall Islands DAO LLC. If the stake or its cash went there, CREATE holders would hold a claim on a basket of stakes on day one: the redeemable-fund shape (Investment Company Act s.3(a)(1), EU AIFMD Art. 4(1)(a), UK FSMA s.235). So: a new decision record says D222's "all platform fees" excludes stake proceeds until counsel answers section 7. The company is named in the registry constructor, the letter and "Technical details". The registry's `recipient` and `controller` may never be set to project zero's treasury or Safe (a written rule plus a monitor; a contract cannot check it). **Owner question 3.**
- **Agreed release** (priced rounds, section 6.4): `release(dao, termsHash)` sends the vault's whole balance to the DAO. It needs a call from the DAO (a passed vote) and the controller's `approveRelease(dao, termsHash)` made at least 30 days earlier. It is the only extra transfer path; it is selector-scanned.

## 5. What Creaton gives, and what a founder sees
### 5.1 The honest list
Two services, both live today (the live web app, per `LITE-PLUS.md`, not checked against the live site):
- **Hosting and listing:** the project page, public record, boards, work board, review tools.
- **Recording accepted work:** the record every award lands in.
No promise of buyers, raises, sale payouts or introductions. The copy never promises a service that does not exist on the day the project starts.

The click at Start is a **services letter**, the same words for every project, hash shown, naming the company (4.5). `launch(p, letterHash)` takes the hash in the founder's own transaction and the kit refuses a hash the registry does not list. A separate signature adds nothing: `msg.sender` already is the founder (smart accounts included), so the call is the founder's act. The letter also says:
- **One DAO per project.** The first cohort's test-network launch does not move; the main-network launch uses the platform kit and carries the vault, counting from that launch (no back-dating). A same-team relaunch elsewhere counts as a sale under the pivot clause (`COMPETE-AND-EXITS.md` §5 item 9). **LAWYER**: does a click bind?
- Who receives the 83(b) copy (section 9).
- Creaton never exits on unannounced facts and keeps listings steady for 90 days after an exit notice.
- A project can start without Creaton, and what it gives up there: the listing, the record, the tools.

`TERMS-DRAFT.md:61` ("We do not check, endorse or guarantee any project") needs a new section "What Creaton holds" next to "What Shares are". **LAWYER.**

### 5.2 Exact words at Start
I ran the repo's own copy rules (`scripts/check-copy-core.mjs`, `web/scripts/copy-rules.mjs`) on every string below, and all pass [verified, `calc/copycheck2.mjs`]. Do not use "earn" near "Shares" (rule `no-earn-shares`).

**Step "What do you share?", under "Your Shares":**

> **What Creaton gets**
> Creaton gets Shares equal to 4 for every 100 of your own, for the page, record, work board and review tools it hosts for you. It never counts for more than 1% of the Shares that exist.
>
> A quarter counts when you start. The rest counts month by month for two years, for as long as Creaton hosts and lists your project. If Creaton stops hosting or listing your project, or shuts down, the part not yet counted goes back to your project.
>
> Creaton's Shares do not vote and cannot be sold. Creaton has no better terms than anyone else: no priority and no fee on top. Creaton charges no fee to start a project or to award work.
>
> Creaton can take out its part of the project's money only after a year with no vote and no new Shares, and 30 days' public notice.

**The bar:** "You 24.75% · Contributors up to 74.25% · Creaton up to 1%". "Now: you hold 1,000 Shares and Creaton holds 40, of which 10 count." "Creaton counts 0.25% so far." Example line: "If all work is awarded: you 24.75%, contributors 74.25%, Creaton 1% (an example)."
**Before you start** (`contributor-start-copy.ts:44-55`): line 1 "You start with Shares of your own. Creaton starts with some too, held apart and not voting." Line 2 ("New Shares come only from awards...") **stays and stays true.**
**Technical details (collapsed):** "Creaton's Shares are held in one account for your project, shown here: 0x… . It has no way to vote, no way to sell, and no way to take out money until the project has had no vote and no new Shares for a year and 30 days' notice has been given. The 4%, the 1% limit and the 24 months are written into your project's code when it starts. Neither you nor Creaton can change them afterwards, except by agreeing to release them together."
**Project page, on notice:** "Creaton will take out its part of this project's money on {date}. Anyone can take out theirs before then." **Holders card:** "Creaton (does not vote)". **Chip:** "Creaton holds up to 1%. It does not vote."

**Removed after the law critic:** "If the project is sold, Creaton is paid by the same rule, on the same day, as everyone else", "The list of who gets paid in a sale, and paying them", and "This is instead of a fee. There is no other charge." The first two are a public "paid when it sells" promise (`COMPETE-AND-EXITS.md` §1 point 9 forbids it until counsel signs and one sale has closed) and make Creaton the payer. The last is likely to become false and hurts the Investment Company Act defence.

## 6. Exits
### 6.1 IP sale (Path 1, `COMPETE-AND-EXITS.md` §5)
1. The list is made from Shares at the door-shut date after the 180-day look-back. The vault counts `countable(dao)`. The list is fixed at door-shut.
2. Creaton signs the same mandate and the buyer's statement of total payment as any party. No veto, no side fee.
3. Its claim is a helper's: against the founder's company, as contingent pay. **Not better.** At level 1, holders still have a promise from a company one person controls (§5 of that page).
4. The paying agent needs a real ledger. Shares on Sepolia are test records. Counsel before the first real sale.
5. "Sale help" is not part of the stake. If sold at all, it is the existing flat closing pack ($500 to $1,000, `COMPETE-AND-EXITS.md` §6), which also looks less like broker pay. **LAWYER.**

**Worked example** (sale $120,000, costs $3,000, list $117,000; founder 1,000 Shares, first budget 3,000, all awarded; sold after the stake fully counts) [derived, `calc/final.py`]:

| Sale when | Creaton counts | Creaton | Founder | Founder today (no stake, 25%) |
|---|---|---|---|---|
| Month 0 | 10.1 units (0.25%) | $295 | $29,176 | $29,250 |
| Month 6 | 17.7 (0.44%) | $515 | $29,121 | |
| Month 12 | 25.3 (0.63%) | $734 | $29,067 | |
| Month 24 or later | 40.4 (1.00%) | **$1,170** | **$28,958** | |
| Month 24, crowd-led (budget 9,000, all awarded) | 40.4 (0.40%) | $471 | $11,653 (10%) | |

Acquire.com's 8% on this sale would be $9,600 [S1 in `COMPETE-AND-EXITS.md`]. The stake is about an eighth of a marketplace fee. That is the price of choosing "stake, not fee".

### 6.2 Acquihire (Path 2)
By default holders get close to nothing, and **so does Creaton**. That is correct. Do not market it ("the platform's efforts make your Shares valuable" is the "efforts of others" sentence counsel warned about, row C1). Creaton asks nothing from the buyer and does not copy the dropped "hire share".

### 6.3 The founder's split is a setting (owner decision 3)
- **Contract ceiling:** founder at most 50% of founder plus first budget (`MAX_FOUNDER_BPS = 5,000`). The founder picks any number up to it. D79's one third (`ContributorKit.sol:130`, `DECISIONS.md:87`) goes. With the vault excluded from voting supply, a founder at the ceiling holds exactly half of it: alone they pass nothing (bars 66% and 55%) and can block treasury votes (34%).
- **A default, not a guarantee.** The kit makes the budget with no reviewer bond (`ContributorKit.sol`: `reviewerBond = 0`, per the critic) and keeps only the founder's own address off the panel (`:131-133`). A founder with friendly reviewers can award themselves later. Do not call the ceiling protection.
- **Recommended ranges** (words in the app, not a rule; the owner may change them): *Crowd-led* (founder 10-20% at full award), *Balanced* (20-35%), *Founder-led* (35-50%). Say what each means: above half the votes the founder alone decides; below it, the people who did the work can outvote the founder once most of the budget is awarded.
- **The stake and the split.** `S` depends on `F` only. A balanced founder pays 1%; crowd-led pays less; founder-led pays 1% (cap). The page shows the founder's part after Creaton's (24.75%, not 25%).
- **Rejected:** no ceiling. Then the contract stops protecting contributors at all.

### 6.4 Priced rounds and company sales (the case where the stake matters)
A startup that raises a priced round or is sold as a company will be asked by investor counsel to clean up the DAO's parallel claim. A vault that can only return units would make the founder stall or route around it. So the **agreed release** (4.5) exists: on a priced round, holder conversion or company sale, the project, the company and Creaton agree terms; Creaton's countable units convert on the same class and price as contributors' into company securities held by Creaton's company off-chain; then `release` sends the units to the DAO. The rule goes in the letter. **LAWYER and TAX.** YC's 7% sits on the company's table from day one and causes no such problem [YC deal page, opened by me].

## 7. CREATE as an index of the stakes, later
**Today:** `CREATE` is a fixed-supply court and bond token with "no claim on any treasury" (D118, `DECISIONS.md:126`, `CREATE-TOKEN.md:9-14`). Owner decision 2 allows a later claim on the basket. That reverses D118, and `CREATE-BILLION-REVIEW.md` §4(b) calls it "a fund in law" (map).
- **Drop the "opt-in redeemer for CREATE holders"** from the first draft. It would give jurors and bonded reviewers a money interest in exits and award disputes, break the promise CREATE was handed out under, and make the court token a security. Any index is a **new instrument**.
- **What can be claimed is the vault's cash only** (exit proceeds and sale money paid to `recipient`). A later `StakeIndex` contract becomes `recipient` (changed after 30 days' notice) and pays that cash to a claim token. Republic's Note is the nearest precedent: a profit share on its venture portfolio, sold as a security [search: https://republic.com/blog/crypto/the-republic-note-is-a-profit-sharing-token-what-does-that-mean, 2026-12-01; whether its first pool was paid is UNVERIFIED].
- **The numbers are small.** Paper value is $1.6M to $19M in year 6 (section 11). A $1B CREATE would be 50 to 600 times that. That is a pump, not an index.
- **Who marks the basket.** The platform values its own stakes. Use an outside valuer before any instrument references the value.
- **Gates first** (all of them): (1) counsel in writing on security, investment company, adviser, EU AIF (Directive 2011/61/EU Art. 4(1)(a), https://eur-lex.europa.eu/eli/dir/2011/61/oj/eng) and UK collective investment scheme (FSMA s.235, https://www.legislation.gov.uk/ukpga/2000/8/section/235); (2) a plan for the 40% test (Investment Company Act s.3(a)(1)(C), https://www.law.cornell.edu/uscode/text/15/80a-3), counting stakes **including uncounted units at fair value with a discount**, quarterly, from the first launch (s.2(a)(41), https://www.law.cornell.edu/uscode/text/15/80a-2); a 3(c)(1)/(7) subsidiary does not remove them from the count, and 3(c)(1) ends at any public CREATE or above 100 holders; (3) real income that is not the stake; (4) at least three closed sales, with cash received and paid on, and a public ledger; (5) an audited vault v2 whose recipient is a contract; (6) no revenue through `Payouts` (already waived); (7) never market the token as a way to own projects.
## 8. Edge cases and gaming
| Case | What happens | What to do |
|---|---|---|
| **Founder avoids the stake by a small first budget, a big second one, or tiny units** | Nothing: `S` depends only on `F`, and `S >= 1e18` is checked | Section 2.3 |
| **Founder uses another kit** (V1 stays deployed and callable; also `DaoLaunchKit`, `Summoner.summon`) | The DAO has no stake | The **listing gate** (3.3): the hosted list shows V4 launches and a fixed set of earlier DAOs. A fork that hosts elsewhere owes nothing because it gets nothing. Tell founders |
| **First cohort moves from test network to a real one** | Test records do not move (`docs/sepolia-testnet.md`) | Letter clause (5.1): main-network launch uses the platform kit; stake counts from that launch. **LAWYER.** Leverage is with the startups: do not grant hand waivers; a founding-cohort deal, if any, is a public kit constant |
| **Project leaves the platform** | The DAO is fixed code; it cannot take the stake back | The moat is the list, the record and the tools. A same-team, same-code restart is a sale under the pivot clause |
| **Stake counted at 1% of nothing** (dead project) | Founder-only project after 24 months: Creaton counts 1% of 1,000 (10.1 units); the rest returned | Value is about zero; count it at fair value, not by number of projects |
| **Platform's own reviewers or staff trigger pay** | No step depends on an award now. Awards by platform-linked addresses raise `others`, and so the cap, but they dilute the founder as much | Label awards reviewed or received by platform-paid people in the app; the letter excludes them from nothing on chain |
| **Controller key lost** | Creaton's own exit, `stop`, `approveRelease` freeze; `returnSurplus` and the 90-day lapse are permissionless, so no project is hurt | 3-of-5 Safe, hardware keys, rotation with 30 days' notice, written recovery plan |
| **Controller hacked** | Can announce, wait 30 days, exit (dormant projects, countable units only), or set a new recipient after 30 days. **Cannot vote, mint, transfer or burn** | Public notice events, a monitor, a banner on every affected project. The risk is Creaton's own stake |
| **Counsel says the stake is not allowed after launch** | Existing projects keep it; nothing can switch it off | Ship V4 to real money only after counsel answers (section 9); the old kit set stays on the old rule, as D76 did |
| **Curve handover (pot v2)** | A stake minted at the switch is a jump and pays a front-runner (+$145.88 per $1,000, `RAGEQUIT-TO-CURVE.md`, map) | The slice exists from birth |

## 9. Legal and tax: where the design stands
None of this is advice. Counsel has seen only terms and weekly-sales questions, not the pot, a stake, a fee or sale proceeds (map). The questions are in "Needs a lawyer" below. How the design is built around them:
- **Pay for services, by time.** The strongest frame is work-earned Shares (row C1). The first draft's steps paid for events Creaton does not perform: step two was triggered by the first issue of the project's Shares to an outsider (which this repo reads as a sale for value, `COMPETE-AND-EXITS.md` §9 point 1), and step three was a discretionary vote. Neither is a clean forfeiture condition under Treas. Reg. 1.83-3(c)(1): rights must depend on future substantial services, or on a condition related to a purpose of the transfer; lock-ups are not enough [opened by me: https://www.law.cornell.edu/cfr/text/26/1.83-3, 2026-12-01]. Time on the platform is a service condition on Creaton itself. **TAX.**
- **Be accurate to counsel.** Nothing counts from money raised, Shares sold or a sale. **One link remains:** the 1% cap means the number of units that count moves with how many Shares exist (only downward from the vault's size). Tell counsel that.
- **No revenue share, no priority, no promise of sale payouts** (4.3, 4.4, 5.2).
- **Holder is the operating company** (4.5).
- **Anti-touting.** Securities Act s.17(b) (15 U.S.C. 77q(b), https://www.law.cornell.edu/uscode/text/15/77q, opened by a critic) makes it unlawful to publicize a security for consideration from an issuer without disclosing the consideration and its amount. Creaton holds Shares of every project and publishes pages about them. Put "Creaton holds up to 1%, and counts X% now" on every surface that describes a project (3.3). The leaderboard ranks without prices (`discover/lib/leaderboard.ts:17-24`), which helps. **LAWYER.**
- **Investment Company Act.** Creaton charges no fee to start or award, but the stake may become its largest income line. Keep at least one non-stake income line (the flat closing pack, the pot's 2% cash join fee, the paid tier, per `TERMS-DRAFT.md` and `COMPETE-AND-EXITS.md` §6); record the 3(c)(1) reliance and when it ends; keep the quarterly fair-value log including uncounted units from the first launch.
- **Tax at birth, and 83(b).** An 83(b) election must be filed within 30 days of the transfer, with no late cure, and a copy goes to the person for whom services are performed ([search] https://www.irs.gov/pub/irs-pdf/f15620.pdf; https://www.mintz.com/insights-center/viewpoints/2906/2025-07-29-new-electronic-filing-option-section-83b-elections; whether e-filing is live: UNVERIFIED). Launches through the kit happen without Creaton acting, so the build plan carries a filing pipeline (section 10, step 0). If the time vesting is not a substantial risk of forfeiture, all of `S` is taxable at birth whatever is filed.
- **A startup with value.** Take a startup worth $5M [assumption]: 1% is about $50,000 of ordinary income, owed in cash on locked Shares with no cash budget. The Shares' value at birth is the DAO's (usually empty), not the startup's; record it. If a startup brings an existing company's value into the DAO at birth, shrink the stake by choosing a project-level start only after counsel and the valuer agree, or use a right that becomes Shares only at a sale (Treas. Reg. 1.83-7, **TAX**). No hand waivers.

## 10. Build plan
Each step starts from a failing test, one commit per step (as D81 did, `DECISIONS.md:89`). Nothing touches `Moloch`, `Shares` or the policy.

### Step 0: decisions, counsel, tax pipeline (before code)
- Decision records: **the stake** (4% of the founder's start, 1% cap, time vesting, vault per project, revenue waived); **the holder** (operating company; D222 excludes stake proceeds); **the founder ceiling replaces D79's third**.
- Fix `HANDOVER-TO-COUNSEL.md:63`. Send "Needs a lawyer" to counsel.
- **Tax pipeline:** (a) a job that reads the kit's launch event and raises a 30-day alarm; (b) the letter names who gets the election copy (the founder or the founder's company); (c) a recorded value for each project at birth; (d) a rule for startups that bring value in. **TAX.**
- **Measure** with `forge build --sizes`: `ContributorKit` and the planned V4 (24,576 limit). Sizes I cite for `Moloch`, `Shares` and the budget factory are from `AUDIT-SCOPE.md` text, one build old (UNVERIFIED).

### Step 1: registry and vault
Tests that bind the production seam and fail when a guard is removed (`AGENTS.md` Review-Proven Rule 3; Rule 1 for the sweep and exit paths):
- A **selector scan**: no vote, delegate, propose, approve or arbitrary-call selector; the only Share transfers go to the DAO. **Plus** behaviour tests: `sweep(DAO shares)` and `sweep(loot)` revert; `sweep` with `Payouts` money pushed in gives `recipient` zero.
- `init` only from the kit, once. `countable` equals the least of the three terms at every step (birth, 6, 12, 24 months, a stop, a lapse, an award, a ragequit).
- `stop` only by the controller; vesting freezes; `returnSurplus` sends only `balance − countable`, and only after vesting ends or service stops.
- `exit`: reverts before 365 dormant days, before the notice, after a missed poke (more than 30 days), after a proposal; a 1-wei burn does not reset the clock; never burns an uncounted unit; forwards by balance change; marks itself done first.
- `release` needs both a DAO call and a 30-day-old `approveRelease`; it is the only other transfer.
- Controller and recipient changes only after 30 days.

### Step 2: the kit
`ContributorKitV4`:
- Births at founder-to-budget 1:1, 1:3, 1:10, and at the ceiling. A tiny `F` (`S < 1e18`) reverts; `F + S` over `uint96` reverts; a second budget cannot change `S` (it never enters).
- A wrong prediction, a missing exclusion, a wrong vault, `S` or letter hash reverts at read-back.
- The ceiling refuses one unit above 5,000 and accepts 5,000. It reproduces D79 exactly when set to 2,500.
- The mutation script gets an entry for every vault guard, the cap, the ceiling and the read-back (replace `:326-339`); re-run the whole set (172 guards today, per the map).

### Step 3: invariants and a real journey
- **A `MoneyPaths` variant built by `ContributorKitV4`.** The existing fixture calls `summoner.summon` with seven fixed holders and never uses the kit (`test/invariant/MoneyPaths.t.sol:50-66`), so invariant 14 "holds unchanged" only because it never sees a vault. The new handler's actions: `earn`-style awards, `stop`, `poke`, `returnSurplus`, `announceExit`/`exit`, `sweep` with `Payouts` money pushed in, `release`, ragequits, transfers to the DAO and a second budget.
- New invariants: `balance(vault) + returned + exited == S`; the vault's balance never grows after birth; `countable <= others / 99`; `countable <= S × vested`; the vault never holds money for `recipient`; no vault selector moves Shares except to the DAO.
- Existing ones that move: 10 (`totalCapacity == totalSupply`: holds, the vault is in the birth list), 14 (holds: no new mint path), 15/27/28 unchanged, 17 (kit terms, reworded), 24 (`Payouts` who counts: add the sweep test), 3 (take-out preview: the denominator includes the vault; run `test/ffi/exit-preview.mjs`).
- Docs: `AUDIT-SCOPE.md` §2 (add vault and registry), §4 trust (what Creaton can and cannot do), §5 invariants and the mutation count, §8 rerun steps; `CONTRIBUTOR-KIT.md`; `TOKENOMICS-*.md`; `COMPETE-AND-EXITS.md` §5 example.
- A **real journey** on a local chain: founder, helper, award, a stop, a returned surplus, a dormant exit, a release.

### Step 4: the app and copy
Section 3.3: the listing gate, the form checks (ceiling), the bar, the `contributions.ts` box, `HoldersCard`, `pnpm check:copy`, the screen audit (`scripts/web-screen-audit.sh`), and the journey in the browser.

### Step 5: pot v2 (separate, after the pot has one client and an audit)
The protected Team slice, the three gaps in 2.4, tests that the slice never takes backers' paid-in money, unchanged `Treasury` size gates and model vectors.

### What needs an audit

**Yes:** `StakeVault`, `StakeRegistry` and `ContributorKitV4` (the no-vote claim, the cap, the sweep rules, the read-back), the DAO's behaviour with a second excluded holder (small), and the pot slice (with the pot). **No:** `Moloch`, `Shares`, policy (not changed); web and copy (tests and the screen audit).

**Rough effort [assumption]:** contracts and tests 2-3 weeks (the registry and clones are new); app 1-2 weeks; audit 3-4 weeks. None measured.

### The smallest first version
The kit, registry and vault live on the test network for the first cohort (their letter binds the main-network launch, 5.1). Nothing ships to real money before "Needs a lawyer" is answered and the audit is done. If a startup cannot wait, it may use the unenforced paid-contributor route: a promise, not a rule.

## 11. Value arithmetic
Inputs are `COMPETE-AND-EXITS.md` §6's year-6 cases. All other numbers are **[assumption]**. Nothing is a forecast. Script: `calc/final.py` in the working folder.

### 11.1 What the stake is worth in a project
- In a balanced project, 1.00% of the Shares that exist once 24 months have passed and while awards stay under 3 times the founder's start. Before that it is 0.25% at birth, 0.44% at 6 months, 0.63% at 12 months (the cap does not bind there once awards come).
- Crowd-led: 0.40% at full award. Founder-led: 1.00%.
- After more budgets, it dilutes: units are fixed at `4F/99`.

### 11.2 What it pays in a year
Value-weighted rate on a sold project: **0.87%** [assumption: 70% of sales come after 24 months, of which 75% are within the cap (1.0%) and 25% are diluted (0.5%); 30% come earlier, about 0.85%]. The first draft's 0.95% assumed 80% confirmed a sale step. It also assumed all sales come at once; the Flippa average age at sale is about 2.5 years (`COMPETE-AND-EXITS.md` §4).

| Case, year 6 | Sales a year | Average price | Volume | **Stake pays** (0.87% of list, costs 2.5%) | 3% fee plus $750 pack | Stake / fee |
|---|---|---|---|---|---|---|
| Low | 30 | $200k | $6M | **$51k** | $203k | 25% |
| Base | 120 | $200k | $24M | **$203k** | $810k | 25% |
| Upside | 1,200 | $250k | $300M | **$2.5M** | $9.9M | 26% |

It replaces the sale fee; it does not add to it. Counting only projects that sell as assets with a list; an acquihire pays nothing (6.2).

### 11.3 What it is worth on paper
At an average mark of $20,000 per active project [assumption; the median asking price of a listed AI app is about $190,000 and an active project is far below a listing] and 0.8% held: 10,000 / 40,000 / 120,000 projects give **$1.6M / $6.4M / $19M**. Most of it is dust. Count at fair value, with uncounted units at a discount, not by number of projects (junk projects each give a free 0.25% at birth: do not flatter an index pitch).

### 11.4 What it takes to reach $1B
| Rate | Project value for $1B of stakes at face |
|---|---|
| 0.87% (sold projects, section 11.2) | **$115B** |
| 1.00% (the cap) | $100B |
| 0.20% (outlier, diluted by budgets and rounds) | **$500B** |

- YC says its companies are worth over $600B combined (search summary, UNVERIFIED); $115B is about a fifth of that, from a hand-picked set with cash, over about 20 years.
- As income, $1B at 5 times is $200M a year: about 80 times the Upside row.

### 11.5 One outlier, with dilution
| One project worth | Others at sale | Stake | Value |
|---|---|---|---|
| $100M | 15x founder's start | 0.27% | $0.27M |
| $1B | 30x | 0.13% | **$1.3M** |
| $1B, then one priced round halves it | 60x | 0.07% | $0.67M |
| $10B | 60x | 0.07% | $6.7M |

The first draft said $9.5M for a $1B outlier. It ignored that an outlier runs many budgets and rounds. **The honest line: an outlier pays low single-digit millions, not tens.**

### 11.6 What would make it matter
1. Outliers, and a way for Creaton's units to convert in a priced round (6.4). Without it the one case where 1% is worth money is the case where the founder routes around it.
2. Volume of real sales, not sign-ups (the sale rate, 0.3% to 1% a year, is the weakest number in `COMPETE-AND-EXITS.md` §6).
3. A repeating line that needs no sale. The revenue share was waived on purpose (4.3).

**What I would tell the owner:** at 1% and honest assumptions the stake pays **$51k to $2.5M a year** and is worth **$1.6M to $19M on paper** in year 6. It is the cleanest and cheapest line on the table and fits the thesis that exits are the proof. For the first cohort it is nearly nothing: five startups worth $0.5M to $5M, with a 3% to 5% chance of a sale in three years, give expected cash of about $560 to $9,400 in all [critic's estimate, assumption]. That does not pay for the audit. It is an option on an outlier. Do not count it toward $1B.

## What the critics said and what changed
Three critics attacked the first merged draft (contracts, law, money). 18 blockers. I fixed 16 in full, 2 in part, and declined none outright.

| # | Blocker | What changed |
|---|---|---|
| C1 | Founder avoids the stake with a small first budget; tiny units give `S = 0` | **Fixed.** `S = F × 4/99`, one-Share floor, `uint96` check (2.3) |
| C2 | Singleton vault mixes projects' money | **Fixed.** One clone per project; a registry holds controller and recipient (3.1) |
| C3 | `sweep` can move Shares | **Fixed.** Refuses the DAO's Shares and Loot, `nonReentrant`, effects first, behaviour test |
| C4 | Another kit skips the stake; the app lists any DAO | **Fixed.** Provenance becomes a listing gate with a cutoff (3.3) |
| C5 | "Dormant" means only unchanged supply | **Fixed.** Supply and proposal count, 0.1% burn floor, poke gap resets, honest copy (4.2) |
| C6 | Invariants never touch a vault | **Fixed.** Kit-built `MoneyPaths` variant, new invariants, mutation entries (step 3) |
| L1 | Start copy promises sale payouts | **Fixed.** Removed; "no better terms than anyone else" (5.2). Sale help is the flat pack |
| L2 | Holder unnamed; D222 routes it into CREATE | **Fixed.** Operating company; decision record; recipient rule (4.5) |
| L3 | Revenue share whenever `Payouts` is on | **Fixed.** Stray money goes to the DAO; test (4.3) |
| L4 | Steps pay for events Creaton does not perform | **Fixed.** Time vesting by Creaton's service; counsel told the true link (section 9) |
| L5 | Tax plan assumes zero value; no 83(b) step | **Fixed.** Step 0 pipeline (a)-(d); the "taxable at birth" warning |
| L6 | No proof the founder accepted the letter | **In part.** Letter hash in the launch call, registry must list it. **Declined: a separate signature** (5.1) |
| L7 | "No other charge" hurts the Investment Company Act defence | **Fixed.** "No fee to start or award"; non-stake income; fair-value log |
| M1 | "Up to 1%" false when the first budget is not fully awarded | **Fixed.** The 1%-of-existing cap (2.2), the critic's option (a) |
| M2 | Sale step returns before the typical sale; outlier ignores dilution | **Fixed.** Sale step dropped; section 11 restated (11.5) |
| M3 | First cohort's stake does not survive the move off the test network | **In part.** Letter clause, no waivers (5.1, 8). Code cannot bind a relaunch. **LAWYER** |
| M4 | No path for a priced round | **Fixed.** `release` with a vote, 30-day controller approval, terms hash (4.5, 6.4) |
| M5 | Platform reviewers can trigger platform pay | **Fixed.** No step depends on an award. Residual in section 8 |

**Declined and why, in plain words.**
- **Critic's option (b) for M1** (steps two and three vest pro rata to awards from the first budget): declined for option (a). It ties pay to awards, which is the event link the law critic (L4) asked to remove, and keeps the platform's own reviewers as a trigger (M5).
- **Critic's option 2 for C1** (keep `(F + B)/99` and restate the value): declined. It leaves the game open.
- **A separate founder signature** (L6): declined, reason above.
- **"Drop the first-cohort relaunch risk"**: cannot be done in code. Said, not solved.

**Optional points taken:** vault has no take-out shield (4.2); quorum figure 0.8 points (4.1); founder ceiling is a default (6.3); stranded money stated (4.2); `teamCash` upside in the pot (2.4); anti-touting line on every surface (9); insider and 90-day rule in the letter (4.2); "a project can start without Creaton" said at Start (5.1). **Not taken:** moving Start to 0.25% plus a checkable weekly update (the time vesting already does that job); a "Founder Institute-style" sale-only right in the kit (a per-project exception breaks "no hand grants"; left to TAX for a startup with value).

## Questions for the owner
1. **How big is the stake?** My pick: 4% of the founder's own Shares, never more than 1% of what exists. Balanced founder (25%): 1%. Crowd-led (10%): 0.4%. Founder-led: 1%. The alternative is 10% of the founder's start, which makes crowd-led pay about 1% too, but leaves up to 9% of supply parked in the vault for two years (a bigger hit to everyone's take-out). Which?
2. **Vesting shape.** My pick: a quarter at birth, the rest monthly for 24 months, while Creaton hosts. Or all counted at birth, with a return only if Creaton stops?
3. **Who holds the stake?** My pick: Creaton's operating company (name it), never project zero or any entity whose Shares are CREATE, until counsel answers section 7. That amends D222's "all platform fees". Agree?
4. **Keep the dormant take-out, or drop it for v1?** Keep: the vault's units have real value and do not strand a treasury, but it adds a clock, a 30-day notice and an insider-timing duty. Drop: simpler and safer, but then the vault's units sit in everyone's take-out count for ever. My pick: keep.
5. **First-cohort terms.** My pick: no waivers for anyone. If you want a founding-cohort deal, it is a public kit constant (for example, half the stake for the first N projects), shown to all. Do you want one?
6. **Founder's ceiling 50% and the three ranges** (Crowd-led 10-20%, Balanced 20-35%, Founder-led 35-50%), or a higher ceiling?

## Needs a lawyer
**LAWYER**
1. Is the stake a sale of securities needing an exemption, for a project with no company? (Rule 701 covers natural persons.) Which exemption?
2. Broker or finder: no part counts from money raised or a sale; the only link is the 1% cap, which moves the counted amount with how many Shares exist. Is that still transaction-based? Is the flat closing pack safe as a separate service?
3. Same class, same rights (17 CFR 227.300(b), https://www.law.cornell.edu/cfr/text/17/227.300, opened by an earlier run): is a holder that cannot vote, by design and not by class, fine?
4. Is Creaton an issuer, affiliate, fund or manager anywhere we operate?
5. Investment Company Act: do uncounted units count as investment securities? Which way out (s.3(b)(1), Rule 3a-1) and what records from day one?
6. "No dividends or revenue share, ever" (`TERMS-DRAFT.md:69`): the vault waives revenue in code. Does the sale payout on its own raise the same question?
7. May the platform ever take out, given what it knows as operator? Is 365 days of no vote and no new Shares plus 30 days' notice enough?
8. Partner liability: a 1% holder of an entity-less project may be presumed a partner (`COMPETE-AND-EXITS.md` S36). Hundreds of projects, same exposure.
9. Terms: `TERMS-DRAFT.md:61`. What may the platform host, moderate and say while holding Shares of every project?
10. The letter: who is the counterparty, and does a click (the hash in the founder's own call) bind? Does the main-network relaunch clause bind?
11. The SEC interpretive release of 17 Mar 2026 ([search] https://www.govinfo.gov/content/pkg/FR-2026-03-23/html/2026-05635.htm; Morgan Lewis summary, opened by a critic: https://www.morganlewis.com/fr/pubs/2026/03/crypto-clarity-sec-and-cftc-issue-comprehensive-crypto-asset-guidance-part-1): a token with economic distributions from a central party is a digital security whatever it is called. How does that bear on Shares plus a platform holder?
12. Agents: if agents are awarded Shares, do Creaton's own services raise anything new? EU and UK: are Creaton's review and award tools "arranging deals in investments" (UK)? Keep pot sales out of the EU and UK until counsel answers (`COMPETE-AND-EXITS.md` §9.2).
13. The pot: is a free Team slice pay for services, taxed on receipt?
14. CREATE as a basket: the gates in section 7.
15. Anti-touting (s.17(b)): is "Creaton holds up to 1%, counted X% now" enough on every surface?
16. Agreed release (6.4): the terms, class and price for converting the stake in a priced round.
17. Tell counsel now: `HANDOVER-TO-COUNSEL.md:63` says the stake "appears moot". Owner decision 1 reverses it.

**TAX**
18. Does an 83(b) election at birth work over a vault whose uncounted units return if service stops? If the time vesting is not a substantial risk of forfeiture, all of `S` is taxed at birth. What is the value at birth of Shares in an empty DAO?
19. Who gets the election copy for a project with no company? Is the filing pipeline enough to hit the 30-day deadline?
20. A startup with real value on day one (section 9): shrink the stake, or a sale-only right (Treas. Reg. 1.83-7)?
21. Publicly traded partnership: tradeable Shares and no company may make a project one, which loses the profits-interest safe harbor (Rev. Proc. 93-27, [search] https://wcginc.com/wp-content/documents/taxcourt/Rev.Proc.93-27.pdf).
22. If an entity-less project is a tax partnership, Creaton is a partner owed a K-1 and may be allocated income in cash-less years. Should the stake vest only into projects that have named a company?
23. Cash tax on Shares Creaton cannot sell. Withholding and identity checks on payouts to a platform entity (backup withholding 24% with no number, S50 in `COMPETE-AND-EXITS.md`).

## Sources
Opened by me today (2026-12-01):
- Treas. Reg. 1.83-3: https://www.law.cornell.edu/cfr/text/26/1.83-3 (substantial risk of forfeiture; lock-ups are not one).
- Founder Institute terms: https://fi.co/liquidity_pool (2.5%, cut from 4% in 2022; 60% of returns to local leaders and mentors).
- YC standard deal: https://www.ycombinator.com/deal ($500,000: $125,000 for 7% plus $375,000 uncapped MFN SAFE; no fees).

Opened by earlier runs or critics, same day (not re-opened by me): Techstars https://www.techstars.com/investment-terms; Securities Act s.17(b) https://www.law.cornell.edu/uscode/text/15/77q; Investment Company Act ss.3 and 2 (links in section 7); 26 U.S.C. 83 https://www.law.cornell.edu/uscode/text/26/83; 17 CFR 227.300; EU AIFMD and FSMA s.235 (section 7); pump.fun fees https://pump.fun/docs/fees; MetaDAO sale page https://docs.metadao.fi/how-launches-work/sale.md (names no platform cut; whether MetaDAO takes one elsewhere is UNVERIFIED); SEC broker guide https://www.sec.gov/about/reports-publications/investor-publications/guide-broker-dealer-registration; Juicebox https://juice-docs.vercel.app/dao/jbx.

Search results only (UNVERIFIED until opened): IRS Form 15620 and the 83(b) rules (https://www.irs.gov/pub/irs-pdf/f15620.pdf, PwC and Mintz links in section 9); SEC release of 17 Mar 2026 (Federal Register link in "Needs a lawyer"); Republic's Note (section 7); Rev. Proc. 93-27 (section 11 and "Needs a lawyer"); Pioneer, On Deck, Antler, YC's "$600B" and Dealroom's "$11.1B".

In this repo, read only: the files and lines cited in the text, and `docs/next-version/COMPETE-AND-EXITS.md` (section 0 and the sections named).

## Not verified
- **No contract was built, tested or run.** Every "holds" and "breaks" is from reading code and the map reports. I ran only arithmetic (`calc/final.py`) and the repo's copy-rule patterns on my strings.
- **Sizes** of `Moloch`, `Shares`, the budget factory and `Treasury` come from text one build old. Step 0 measures them; the new kit, registry and clones are not measured at all.
- **Whether `setExcluded` can be called through the V1 kit's setup list** the way `DaoLaunchKit` does for the auction (`DaoLaunchKit.sol:377-385`): the V1 kit needs a policy prediction like `_predictClone`; untested.
- **Whether `Payouts.withdraw` can push money to a clone with no `receive`**: the vault will have one.
- **The 83(b) point**, the value at birth, and whether e-filing is live: **TAX**, open.
- **Realised-rate assumptions** (70% of sales after 24 months; 75% within the cap; 0.87%) and the $20,000 mark are mine.
- **Whether the live server has a chain, node and account service** (`COMPETE-AND-EXITS.md` §2 caveat). If not, there are no Shares to hold a stake in yet.
- **The critics' unit tests** of "fixed in full" are design claims, not run tests.
