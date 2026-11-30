# Fundraising mechanisms for ownership projects: what to use, borrow or skip

Status: research and a recommendation. **Nothing here is decided and no contract is touched** (contracts are frozen until the pilots; every
contract change below is labelled "after the pilots"). Written 29 November 2026 for the owner and for an outside tokenomics expert. Not legal
advice; legal points are questions for counsel (section 6). I read primary sources where I could; the last section lists what could not be
opened. Many numbers come from press, analysts or promotional pages, and each row says so with a tag: **[checked]** means the load-bearing
claim was read on an official page, file or primary document; **[not checked]** rests on a summary, a secondary report or an unopened page.

The owner's questions, in his words: "Would a uniswap v4 pool help with the fitting of the curve/ragequitting? https://mosh.trade/docs wasnt
good either?. Do more research on what would make sense for a next-gen novel fundraising mechanism for onchain ownership projects".

**Words.** *The pot* is the money backers can take out. *Take out* (the old name is ragequit) is burning your Shares for your slice of the
pot. *Pot value* `v` is what one Share would get if taken out now. *Phase 1* is the pot as designed: join at pot value (platform keeps 2%),
take out any day with no fee, vote or wait, team reaches money only through a 0.10% a day allowance and noticed tasks
(`JOIN-LEAVE-DESIGN.md`). *Phase 2* is the modelled curve that could follow a founder-set window (`RAGEQUIT-TO-CURVE.md`). *Notice*: a warning
before a large spend; *check-in*: a regular team report. *A hook* is code attached to a Uniswap v4 pool that can change how its trades work;
*address mining* is searching for a contract address with the right built-in permissions. *Band*: the price range a pool can stay in. *LP*:
someone who puts money in a pool. *Arbitrage*: buying where a thing is cheap and selling where it is dear. *Sandwich*: trading either side of
your trade to profit. *Register rule*: the treasury pays only the Shares held at the last healthy daily reading. *CCA*: Uniswap's continuous
clearing auction, an auction-style token sale. *Futarchy*: deciding by trading on predicted results. *DUNA*: a US legal form for online
groups. Doppler, Umia, Flying Tulip and MetaDAO are launch platforms (section 2). Design choices are tagged **derived** (a result from our
scripts or arithmetic from our rules), **design** (a choice we make) or **judgement** (for the owner or the expert, not tested).

---

## 1. The short answers

**A Uniswap v4 pool or hook: not for the pilots, and not as the home of the pot (judgement).** In plain words:

- **A plain pool beside the pot adds almost nothing while taking out and joining are both open.** Anyone can buy below pot value and take out;
  anyone can join at pot value and sell above. With nothing locked for tasks and no money arriving, our rules hold the pool price between
  about 0.99 to 0.9995 x `v` and about 1.021 to 1.031 x `v`, a band 2.1% to 4.1% wide depending on the pool fee (derived). Money locked for
  tasks (up to 10% of the pot) or still arriving counts at face in the join price but not in take-out, so the band is wider by about that
  share (derived). It cannot show a discount, and it cannot reward a good project with a real premium while joining is open. It also lets a
  buyer buy from a holder near `v` and skip our 2% (derived). The pool needs outside money to sit in it: about $2M spread across all prices
  for a $10,000 buy at 1% average cost, or about $20,000 concentrated in the band, used up by about $10,000 of buys (derived, standard pool
  arithmetic). Those LPs also hold Shares that the allowance spends down, so with no trades the price reaches the top edge of the band in
  about 20 days, after which arbitrage holds it there at the LPs' expense (derived). We cannot stop anyone from making such a pool, so the
  proposed rule is: let them, show the pool price beside take-out value (display only, not built), and let nothing in Phase 1 read it.
- **A hook can be the curve on paper, but it is the wrong place to start.** A hook can take over the swap maths and hold a reserve, and three
  such curve hooks were listed in Uniswap's published hook list in September 2026. I found none that does pro-rata take-out at backing value,
  and the three have no audit, volume or incident record I could find. What a hook would add over a plain curve contract is routing and
  discovery (not guaranteed) and Uniswap's pool-manager contract, which its docs list on Sepolia and Base Sepolia (not checked on chain). What
  it costs: address mining, a hook-specific attack surface (Cork lost about $12M in May 2025, a Trail of Bits and press figure (its
  post-mortem gives 3,761 wstETH), to an access-control gap and a pricing flaw despite four named audits; Bunni about $8.4M in September 2025
  to a rounding bug in idle-balance accounting, audit status not confirmed), and no deep outside price for the wind-down guard.
- **If a v4 presence is wanted later, make it a thin facade.** Either a vanilla pool anyone runs, or a hook that aligns the pool price with
  the pot's own take-out value at each rebalance (the pattern of Arrakis Price Convergence). Both are after-the-pilots, counsel-gated choices.
  Our curve and its reserve stay in plain contracts we control (judgement).

**mosh.trade: no, you read it right.** Backers fill an all-or-nothing "bundle". They can be refunded only before launch. After launch they
cannot withdraw or transfer, they get no token, only a share of creator fees (80% goes to the bundle, less any team share) that "can be
nothing at all", and AI market-making agents trade the locked money under contract limits. Its audits page says "soon", its docs describe the
contracts as unverified on the explorer (I could not open the explorer to check), and the one result I could read (BUN, 8.06x to the funder)
comes from a report whose author holds BUN. It is close to the opposite of the pot: no exit after launch, as its docs describe it, with a
bounded trader, where we give an open exit with a bounded spender. Three ideas are worth borrowing (section 3).

**What would make sense overall.**

1. **The pot may be new as a combination.** Across 12 months of launches (CCA, Doppler, MetaDAO, Umia, Flying Tulip) I found no live design
   that gives a backer a take-out at *current* pot value with no vote and no wait. The nearest are Flying Tulip (take out at your original
   price, funded from a yield-earning reserve) and MetaDAO and Umia (a market-priced vote can liquidate). Honest caveat: each piece is old.
   Pro-rata take-out is Moloch (2019) and Baal; open entry with a cash-out is Juicebox; a rate-limited team draw is the Aragon tap. The new
   part is the combination, with no vote and an open join at pot value (section 2, row "our pot").
2. **Do not add a curve, a pool, a hook or a market vote in the pilots.** The evidence for a curve phase is our own model only; the one large
   curve case I found (Token Engineering Commons, below; third-party analysis, not checked) was wound up by a vote.
3. **For the later audited raise, consider one thing: a refundable start that turns into the pot** (candidate C; it reverses the owner's
   no-minimum, no-deadline, no-stage choices, so it is his decision). The rest is price discovery, which the pot does not need.

---

## 2. Every mechanism researched

Columns: **Exit** = can a backer take out at a value they can compute? **Delivery** = does the team reach money only as it delivers? **Fit** =
fit with the pot. Verdict: **use** (adopt as is), **borrow** (take the idea, build our own), **skip**.

| Mechanism | Solves | Breaks for us | Exit | Delivery | Track record | Fit | Verdict | Evidence |
|---|---|---|---|---|---|---|---|---|
| **Our pot** (baseline) | Fast join, personal exit, bounded team reach | Income into the pot may be a revenue share (counsel); protection needs backers to look (15 of 100 lost in 30 days to a founder using every limit, simulated) | Yes, `v`, any day | Yes: 0.10% a day, noticed tasks, caps | None live; model and tests only | - | baseline | [checked] repo |
| Plain v4 pool beside the pot | A price on screens, a trading place | Pinned to a 2.1-4.1% band (derived); leaks the 2% fee; thin LPs lose to the allowance | Via the pot, not the pool | No | None found for a pool pinned by redeem-at-backing | Harmless, adds little | skip building | [checked] rules; band derived |
| v4 hook as the curve (OfficialFloorHook, SUKO, Floor; OpenZeppelin base) | A curve with a reserve behind a standard swap interface | Mined address, hook exploits (Cork about $12M, Bunni about $8.4M), no deep price for the guard, hook cannot be swapped later | Only if coded; none found | No | Three hooks merged Sep 2026, no outcome data | Facade at most | skip now | [registry summaries only; section 7] |
| Arrakis Price Convergence (v4 hook) | Pool price aligned with an outside reference at each rebalance | Only as tight as the rebalance cadence; not an oracle | Pool tracks reference | n/a | No audit or outcome data read; live use not shown | Reference could be pot take-out value (trustless) | borrow | [checked] |
| mosh.trade bundles | A pooled seat in a launch plus a fee share | No exit after launch, no token, fee income may be zero, no audit | No | No: team never gets operating money, backers get fees | One bundle result I could read (BUN, single funder, author holds BUN); others not checked | Opposite of the pot | skip | [checked] docs |
| mosh vault limits | Per-window trade caps with no operator withdrawal path | Bound protects the vault from the operator, not backers from the creator; AI discretion; limit numbers only in team statements | No | Partly: a bounded trader | No audit; no docs page opened gives limit numbers | Same shape as the allowance | borrow | [checked] docs; numbers [not checked] |
| mosh one-sided v4 ranges (sell only above a start price) | Team supply sold up a staircase | Ranges hold LP positions, not cash; thin pools ($10K within 2% of price on BUN) | No | n/a | Docs example only; chain not opened | Possible build for team-held supply | borrow (not for backers' reserve; judgement) | [not checked] |
| MetaDAO sale (minimum or refund, founder-set cap, one price) | A raise with a hard minimum and a clean refund | Cap and pro-rata reintroduce early bonus; wasted commitments (Rip Cars: $250,000 asked, about $32.0M committed) | Before sale only | Monthly budget at most 1/6 of the minimum raise | 23 sales offered about $624.7M and accepted about $45.4M; one refunded (Hurupay); 4 of 10 priced coins above sale price | Later raise only | borrow (minimum or refund) | [checked; Rip Cars from Alea] |
| MetaDAO treasury and budget | Team cannot withdraw directly | Admin override keys (unused), no personal exit | No, group liquidation only | Yes | No drain through the budget reported | Same shape as allowance; our 0.10% a day is about 3% of the pot in 30 days | borrow | [checked] |
| MetaDAO decision markets (pass and fail prices) | Approve spends and issuance by market | Thin: median about 12 traders per decision, one proposal passed with two traders (Alea); other thin-vote figures [not checked] | No | Yes, as a gate | One theft attempt defended (Umbra, secondary report) | Poor: take-out already pins price (judgement) | skip as a gate | [checked: median and two-trader vote only] |
| MetaDAO liquidation by proposal | Group wind-down returns treasury pro rata | Needs a proposer and a thin market; discounts of about 7% (Loyal) to 36% (HiveBits) under treasury value were reported (01resolved); I found no liquidation executed [not checked] | Group, after a vote | n/a | Ranger: more than $5M returned (about $0.84 per dollar raised in one source; per-token figure unconfirmed), staff and vendors unpaid | Our take-out does this per person | skip | [checked] |
| MetaDAO bid wall | Standing buy-back at net asset value minus 1% | Small, runs out, deprecated after one use | Partly | No | Used once (docs); no fee figures found | Closest relative of take-out; ours is funded by the pot | skip (idea confirmed) | [checked] |
| MetaDAO team package (tranches at 2x to 32x sale price) | Team paid only if price rises | A price multiple on a thin market can be pushed; ours keys on pot value | n/a | Yes, by price | No unlock found | Team Shares already do this | borrow (long averaging) | [checked] |
| Futardio / Backable (open version) | Open raises with refunds | 12 of 95 listed raises funded (5 Oct 2026) | Before only | Budget cap | Top three raises about two-thirds of funded money | Supports "no raise first" | borrow (minimum or refund) | [checked] |
| Umia (CCA sale, treasury allowance, markets, liquidation) | Team draws fixed monthly amount, bigger spend gated | No personal exit; audit not confirmed; holders can propose liquidation through the market | No, liquidation by market | Yes: $120,000 a month for UMIA | First sale 26 Aug to 2 Sep 2026, $6.11M; no later data | Closest on the team side | borrow | [checked] press |
| Uniswap CCA and Liquidity Launcher | Auction-style sale with a minimum raise and full refund | One-shot; team sweeps proceeds; LBPStrategy positions go to a configured recipient with no lock described (InstantLaunchStrategy locks them permanently; a timelock recipient exists); final price easy to manipulate if few tokens sell at the end | Before only | No: `fundsRecipient` sweeps all | Aztec about $59M from about 17,000 bidders; later price path [not checked] | Price discovery adds little to a pot whose price is set by the pot (judgement) | borrow (minimum and refund) | [checked] |
| Doppler (static, dynamic, multicurve) | Curves written as v4 positions; swap-back into the pool at average price if minimum missed (not a refund) | BUSL licence; early-buyer pricing, a multisig for hooks and a 5% fee share are [not checked] (not in Doppler.sol) | Partly, pre-sale | No | Usage claims only | Poor | skip | [checked: source file only] |
| Balancer / Fjord LBP | Price steps down toward demand | No redeem; proceeds to owner; a Balancer wind-down proposal in Sep 2026 [not checked] | No | No | Vendor figures only | Poor | skip | [checked] |
| Legion, Echo/Sonar, Coinbase sales, Buidlpad, Kaito | Vetting, allocation rules, short refund window (Legion: 14 days) | Refund ends before any work; KYC gating | Before only | No | About 85% of 118 tokens launched in 2025 were below opening value (secondary) | Poor | not assessed; borrow "fill small buyers first" | [not checked] |
| Dutch and batch auctions (CoinList, Gnosis) | One clearing price | Issuer takes all at close | No | No | Old, no price paths found | Poor | skip | [not checked] |
| pump.fun-style curves | Nobody holds the money | No funding; 0.63% of tokens graduated (preprint) | Sell to curve before graduation | n/a | 98.6% of tokens under $1,000 of liquidity (Solidus) | Opposite | skip | [checked] |
| Flaunch, Zora coins, Clanker | Fee income for creators | No exit; Zora fee income reportedly collapsed | No | No | Press snippets only | None | not assessed | [not checked] |
| Moloch, Baal, Majeur (ragequit) | Pro-rata take-out | Entry by proposal; live-balance exit bugs; no cap on the grace period in Moloch | Yes (Baal: no lock) | By vote | Moloch since 2019; no mass-exit data found | Ancestor of Phase 1 | borrow (bug list) | [checked] |
| Party Protocol | Host-set exit window | Host can move the window (finding M-04); income and exit interact (H-01) | Within the window | By vote | One 2023 audit contest | Bug checklist | borrow | [checked] |
| Nouns fork | Exit by splitting off | 20% signal threshold; one-off | Yes, pro rata, once | n/a | One fork, Sep 2023: 472 of 846 tokens, about 16,757 ETH | None | skip | [checked] |
| Juicebox (cash-out) | Open entry, redeem surplus | Payouts reserved first so holders can be locked out of redemption; a tax that pays the last leaver most (first 0.876, last 1.68 at 12.5%, researcher arithmetic from sequential cash-outs with the retained tax left in the pot) | Yes, on surplus only | Payout limit per cycle | In use since 2021; ConstitutionDAO refund worked mechanically | Nearest relative | borrow (payout carve-out idea) | [checked] formula |
| Commons Stack curve (Token Engineering Commons) | Raise, then a curve with tributes to a funding pool | Entry tribute about 22% pushed buyers to a cheaper outside market; 398 buys against 2,217 sells; price down 88% from peak; reserve drained | On the curve, at curve price | Pool by vote | Wound up by vote 4 Nov 2025 (third-party analysis) | Our Phase 2 shape | skip unless re-modelled | [not checked] |
| Aragon Fundraising (batched curve, tap) | One price per batch against sandwiches; tap with 30-day buffer on a rise | Batch shows an estimate, not an exact number | On the curve | Tap | No usage data read | Allowance prior art | borrow (batching idea) | [checked] |
| Fixed-rate redemptions (DigixDAO, Aragon, Tribe) | Close a gap between price and treasury | Needed a vote; Digix claim-bug detail [not checked]; Aragon kept $11M back; claims with deadlines | Yes, after a decision | n/a | DGD traded at a 60% discount to treasury, rose about 17% in a day after approval | Shows a price can sit far under redemption value while exit needs a decision | borrow (no-deadline claims) | [checked; bug detail not] |
| Bancor, Olympus, Fei | Reserve curves, "floor" stories | Bancor insurance death spiral (June 2022); Olympus backing is not redeemable; Fei curve had no sell-back | No | No | See sources | Cautions | skip | [checked] |
| DAICO tap and kill vote | Tap plus refund vote | Needs a majority; fixed tap keeps drawing while holders leave | By vote | Yes | Own posts only | Allowance is a better tap | skip | [checked] |
| Flying Tulip (put at the sale price) | Exit at par, no deadline, no fee | Exit price is the original price, not pot value; reserve in lending markets; withdrawing forfeits the put | Yes, at a fixed price | Deposits not paid to the team | Trading since 23 Feb 2026 near $0.10 [not checked]; no exercise data | Closest on exit | borrow (watch its data) | [checked] |
| Debt-aware floor curves (preprint) | A curve with a rising floor | Borrowing loops, no live product | Floor price | n/a | None | None | skip | [checked] |
| Dominant assurance (refund bonus) | Makes early pledging safe | Lab evidence only; may look like a guaranteed return | Before launch | n/a | Lab: early-only bonuses raised success by 50% or more | After a threshold exists | borrow, later | [checked] |
| Milestone escrow and grant tranches | Pay on checked delivery | Verification is the weak point: Arbitrum projects completed 70.1% (season 1) and 49.3% so far (season 2); clawbacks rarely used | Partly | Yes | Real programmes | Task book is this already | borrow (optional second reader) | [checked] |
| Streams (Sablier, Drips) | Cancelable payouts | Cancel power sits with the funder, here the team | n/a | Yes | Wide use | Fits Team Shares vesting | borrow | [checked] |
| Optimistic veto (Moloch grace, oSnap) | Dispute window before money moves | Needs a dispute oracle; one holder can grief | Moloch: yes | Yes | Moloch live since 2019 | Our notice already does this | skip | [checked] |
| Bonded teams (Lido bond) | Deposit slashed for faults | Only measurable faults are slashed, none for "did not ship" | n/a | Partly | Live for validators | Founder-locked Shares are a bond | borrow | [checked] |
| Retro funding, Hypercerts | Pay after judged delivery | Optimism says it lacks data that it works; gamed by splitting | n/a | After | Large rounds, no proven gain | Not from backers' pot | skip | [checked] |
| Futarchy grants outside MetaDAO | Markets pick grants | One small ambiguous pilot | n/a | Gate | Optimism pilot; Uniswap pilot, no result found | Poor | skip | [checked] |
| Refund-window launchpads | Money back for a few days | Windows shrank to hours; Printr refunded after its CEO left | Before only | No | 11 of 16 sampled sales traded under sale price in the window (author sells a rival model) | Poor | not assessed | [not checked] |

Reading the table:

- **Almost nothing keeps a refund after the sale settles.** CCA, Legion, MetaDAO, Backable and Doppler all end the refund when the sale
  settles; the team then reaches the money. The exceptions are Flying Tulip (exit at the sale price) and the older take-out designs (Moloch,
  Baal, Juicebox); none pays current pot value with no vote.
- **The track record on the buyer side is poor, on two different measures.** About 85% of 118 tokens launched in 2025 sat below their opening
  value (secondary report); 4 of 10 priced MetaDAO coins trade above their sale price.
- **Price discovery tools do not touch exit value.** A pot's price is set by the money in it; an auction finds a price we do not need.

---

## 3. What to borrow from mosh

1. **Per-window caps in the contract with no function that sends money to the operator.** Same idea as our allowance and task caps. A second
   independent design to read when writing allowance tests (its docs; numeric limits only from team statements).
2. **A running-total-per-share accumulator for income.** Collecting never changes what others are owed (its fees page; the contract was not
   read). Useful only if income is ever paid to Shares, which our no-revenue-share line forbids (counsel question 3).
3. **All-or-nothing refund before launch, fee taken only at launch.** A clear escrow model in its docs (not tested). It is C's model.
4. Not borrowed: the permanent lock, the AI-agent trader, a one-sided range for backers' money (judgement), and the unclear chain ("secured by
   0G" in its footer against Robinhood Chain in its addresses page; unresolved).

---

## 4. Candidate designs

All four start from the pot. None needs a change before the pilots. "New?" says plainly what is new.

### Candidate A. The pot alone, with an optional pool beside it for traders

Who does what, when:
1. Backers join at pot value and take out any day (Phase 1, unchanged) (design).
2. Anyone may open a Shares/USDC pool. Creaton does not fund it, does not read its price for any rule, and shows its price next to take-out
   value on the project page (designed, not built; display only, fed by the page, an indexer or a user-supplied pool).
3. Optionally, later, the pot exposes its take-out value on chain and a hook pins a pool to it (no arbitrage, right number on screeners;
   judgement).

- **New?** No. The pot alone is a known combination (section 1). A pool pinned to a redeemable value is a small variation on a known hook.
- **How it could be attacked.** (a) Fee leak: buyers buy from holders near `v` and skip the 2% (derived); a pool pinned at `v` is in effect a
  router calling join and leave, so it adds only discovery and conflicts with the fee model unless its hook charges its own fee; the size
  depends on how much joining moves to the pool, which no run measures yet. (b) Thin pool read by something: a guard that reads a thin outside
  price was held under its line for $3,918 (0.4% of project value) at $20,000 depth, $236,680 (24%) at $500,000 depth with $2,000,000 behind
  the price (model result, `RAGEQUIT-TO-CURVE.md` guard section 5). So nothing reads it. (c) Liquidity providers lose to the allowance drift
  and leave, leaving a stale price (derived). **New runs needed:** a pool-band model with fees (2% leak, LP exit speed); a pinned-hook model.
- **Contract work after the pilots.** Plain pool: none. Pinned hook: a new hook at a mined address with a Cork and Bunni class of risk (caller
  checks, one allowed pool key, round-trip and conservation tests bound to the production seam), a new audit, one deployment per chain.
- **Stage.** Nothing for social MVP or contributor projects. Optional at the audited raise.

### Candidate B. Window then curve, as modelled

Who does what, when:
1. Phase 1 runs for a window the founder sets before anyone backs, within platform limits (30 to 90 days; 180 only as an opt-in) (judgement).
2. A 30-day last call follows. All can still take out at pot value (derived: a monthly checker sees a 30-day notice for sure; a 7-day one
   23%).
3. A Bancor-style curve starts at exactly pot value per Share (curve weight w = 7/8), handing 12.5% of the pot to the treasury; income after
   the switch goes to the reserve (pending counsel) (design).
4. A wind-down guard: if the outside price stays 20% or more under what the project holds per Share for 30 days, anyone may take out at that
   value; the treasury goes only to Shares held at the last healthy daily reading (the register rule) (design, model-only).

- **New?** Mostly known parts. The curve shape is Bancor's and Commons Stack's; take-out is Moloch's; the wind-down guard borrows only
  MetaDAO's premise that a price under holdings closes a project. What is ours: the curve starting exactly at pot value so the switch cannot
  be front-run, the founder-set window as the only switch rule that cannot be faked or bought, and the register rule. All three, and the
  guard's automatic trigger, are tested only in our model; MetaDAO's own discounts of 7% to 36% lasted, a risk to the guard.
- **How it could be attacked (model results, all at a 10% entry tribute, so a round trip costs 11.8%; the 0% case is not in the window
  table).** Backers gain only if income goes to the reserve: with w = 7/8 and a 30-day window the mean change against never switching is +12.8
  points with income to the reserve and -8.5 with income to the treasury; backers lose in all 28 combinations of four curves and seven windows
  on the treasury route. Much of the gain moves money from the team (its reach falls from 25% of money raised to about 12%). The guard wound
  down 2 of 16 healthy years by mistake. A run on the curve pays the first leaver most and the last least (floor 0.453 at w = 7/8, 0.751 for
  the linear curve), where Phase 1 pays everyone 1.000. A bought vote, a threshold or an automatic sign can force an early switch cheaply, so
  only the window is allowed. A thin outside price is cheap to push (above). **New runs needed**, from the real-world record: (1) an outside
  market that buyers can choose, because Token Engineering Commons lost buyers to a cheaper outside price at a 22% entry tribute and our crowd
  cannot do that; (2) block-level sandwiches or a batched price (Aragon, Bancor needed a gas cap); (3) the run-incentive sign: Juicebox pays
  the last leaver most and we pay the first most, so test returning the withheld handover to remaining backers instead of the team; (4) income
  streaming over 7 days on the curve, because Majeur and Party exits read live balances and both had income findings; (5) a guard price
  source.
- **Contract work after the pilots.** A new treasury contract with four states (open, notice, curve, wound), integer curve maths with rounding
  that favours those who stay, the register rule, a price source, platform bounds on window and handover, an audit. If it were built as a v4
  hook, add the hook costs under A and keep the reserve in a separate immutable treasury behind a thin hook (the OfficialFloorHook shape) so
  the money is outside the hook's code surface (judgement). Window and switch day must be immutable and one-way (Party finding M-04).
- **Stage.** The audited raise at the earliest. The weakest evidence of the four (our model only; the one real curve case found, Token
  Engineering Commons, points against it, third-party analysis).

### Candidate C. A refundable start that turns into the pot (and then the pot's own guards)

Who does what, when:
1. The founder opens a project with a minimum amount and a deadline, inside platform limits (design; this adds a stage and reverses the
   owner's no-minimum, no-deadline, no-stage choice in `JOIN-LEAVE-DESIGN.md`, so it is his decision).
2. Before activation, backers' money sits in escrow. The allowance and tasks are off. Any backer may take back all, including the 2% (design).
3. If the minimum is reached by the deadline, the escrow becomes the pot, the platform takes its 2%, and every rule of the pot applies from
   then (join at pot value, take out any day, allowance, noticed tasks, vesting Team Shares). If it is missed, everyone is refunded in full
   (design; as in CCA, MetaDAO).
4. The allowance is the release: a rate of what is left, with raises noticed for 7 days; the pot's check-in rule shuts the door after two time
   units without a check-in (derived from `JOIN-LEAVE-DESIGN.md`). A lower rate in the first weeks is a design question with no run yet.
5. Optional, later: a team-funded refund bonus if the minimum is missed (dominant assurance; judgement, lab evidence; counsel Q6).

- **New?** The minimum-or-refund step is old (CCA, MetaDAO, Kickstarter). Flying Tulip keeps a par refund after the sale, which is stronger; I
  found no other design that puts a refundable start in front of a standing take-out at current value (a negative search is not proof). Known
  pieces; the new part is only that gate in front of a pot. What it prevents: a first backer paying the 2% to leave, and a few days of the
  0.10% allowance. The price pre-activation backers get at activation is not yet designed.
- **How it could be attacked.** A threshold can be faked: in our model a "$1 million raised" line cost only the 2% fee to force ($16,000 on a
  $294,000 pot). Here the prize is smaller, because activation only turns the allowance and tasks on and the backers keep take-out, but a team
  could still fund its own project to "activate" and withdraw. Count only money held for a stated number of days (the model's balance-held
  rule still lost to a patient attacker at hold periods under 133 to 139 days, so name the limit to backers instead of pretending).
  Oversubscription is not a problem (no cap), and a CCA adds nothing to a pot whose price is already the same for everyone (judgement). **New
  runs needed:** threshold gaming with the 2% refunded before activation; how many backers leave in the first notice windows after activation.
- **Contract work after the pilots.** A pre-activation escrow state with a refund path that returns the fee, a deadline rule, a switch into
  the pot, tests that the refund and take-out totals reconcile, an audit. Small compared with B.
- **Stage.** The audited raise. It also gives the contributor stage a possible pre-step, though those projects have no raise.

### Candidate D. A market signal for large spends, advisory only

Who does what: a task above the notice threshold opens an optional pass and fail market beside its notice. The result is shown to backers and
binds no one; take-out stays the veto (design).

- **New?** MetaDAO and Umia use such markets as a gate; using them as advice under an open take-out is a new combination, untested.
- **How it could be attacked.** Real markets are thin: median about 12 traders per decision, one proposal passed with two traders (Alea). A
  new wallet tried to move 62% of one treasury and failed only because about four wallets defended; the attacker lost about $4,600 (secondary
  report). With take-out open, prices in both branches are pinned near a floor, so there may be little left to say (judgement, untested).
  **New run needed:** how far pass and fail prices can differ under an open take-out.
- **Contract work and stage.** A conditional-token vault and an AMM (no audited EVM version of MetaDAO's design found; Umia's audit is
  unconfirmed). After the audited raise, if ever. Verdict: do not build.

---

## 5. Recommendation

**Run the pilots (here: the play-dollar test network and the contributor stage) on the pot alone (candidate A without any build). Then
consider candidate C for the audited raise (the owner's decision). Keep B as a research option and do not build D.**

Reasons:

1. **The pot is what sets us apart in this search, and the model says it can run on its own; no live project has tested it.** Every launch
   sale I read ends the refund when the sale settles; the nearest exceptions are Flying Tulip (exit at the sale price) and the older take-out
   designs (Moloch, Baal, Juicebox), none of which pays current pot value with no vote. Reported cases are mixed: DigixDAO's token sat at a
   60% discount until a redemption was approved and then rose about 17% in a day, and MetaDAO coins sat 7% to 36% under holdings, so gaps last
   when exit needs a vote. Our claim that an open take-out holds a price near value rests on the model only (derived, not shown live).
2. **A curve has not earned its place.** The model's own reading (3.4 there) is that most of the backers' gain is the team's reach falling,
   and the gain flips to a loss if income goes to the treasury. The one large curve case I found (Token Engineering Commons; third-party
   analysis, not checked) was wound up by a vote. After the switch, take-out at pot value ends, 12.5% of every slice leaves backers' reach and
   a run pays the last leaver 0.453. Never switching is the baseline to beat; B needs the five new runs first.
3. **v4 does not fix what hurts.** The hard problems for B (a guard that needs a deep outside price, income routing, run incentives) are not
   things a pool or a hook supplies. A hook adds a proven class of loss (Cork, Bunni) on the one contract that would hold the reserve.
4. **C is small and useful, and I found no live version of it (a negative search is not proof).** It reverses the owner's no-minimum,
   no-deadline, no-stage choices, so it is his call. It adds the one protection the pot lacks before a project has anyone in it (a first
   backer loses the 2% if they leave), reuses a known pattern, and keeps the standing take-out afterwards.
5. **The market vote does not fit.** Markets are thin and take-out already pins prices (judgement).

**What the pilots should measure.** Play dollars say nothing about whether real people will join and the platform fee is zero there, so only
the last bullet needs a real-money, audited raise; the others show early signs only.
- How many backers take out, and when, against notices and the allowance; whether notices are read (the share who open the app inside 7, 14
  and 30 days). Our protection depends on people looking.
- Pot value per Share against the allowance over time, and how many founders can run on 0.10% a day (smallest working pot).
- Whether founders ask for more money than the allowance and tasks can reach, and what they would give up for it (the demand for a curve).
- Real-money only: whether anyone makes a pool and where its price sits against take-out value, how much join volume moves off the platform
  (the fee leak), how many first backers leave early and lose the 2%, and a small backer's network fees ("no fee" means our fee only).

---

## 6. Questions

**For the tokenomics expert.**
1. With take-out open, how far can a pool or market price sit from pot value, and is a band of 2.1% to 4.1% (nothing locked, nothing arriving;
   wider with up to 10% locked for tasks) acceptable, or does the owner want an earlier premium channel (closing join, not adding a pool)?
2. If a pool is allowed, should the 2% fee stay on join only, or be reconsidered because buyers can buy from holders near `v`?
3. Where does a guard get a deep outside price after a switch? Is a lagging, delayed average (MetaDAO's design) enough, or should the guard
   read only the curve's own price plus the register rule?
4. Should a withheld handover go back to remaining backers (Juicebox-style) so a run is not a first-leaver game? What does the model say?
5. Is a batched or per-block price needed on a curve, and does it break "exact number shown first"?
6. For C: what activation threshold, deadline and holding rule, and does the pre-activation refund of the 2% invite fake activations?
7. Should a team grant unlock on pot value per Share (redeemable) rather than a market price multiple, and over what averaging?
8. If a hook is ever built: reserve as claim tokens inside the pool manager, or in an immutable treasury behind the hook? Which tests cover
   Cork and Bunni?
9. Wind-down: should open tasks and a legal reserve be paid first (Ranger's staff went unpaid; Aragon held $11M back), and how do claims avoid
   a deadline (Digix)?

**For counsel (not legal advice).** What the sources say is listed so counsel can check it.
1. **Take-out.** Does a pro-rata cash claim on a team-run pot, open any day with no fee or vote, give a Share a security's economic
   characteristics? The SEC's March 2026 interpretation describes its non-security categories as lacking "rights to future income, profits, or
   assets" and says label is irrelevant. The 2017 DAO Report treated DAO tokens as investment contracts; counsel should check how it treats
   its approximately 46-day split exit. ESMA's example of a no-vote token redeemable for a share of a portfolio is a fund-like unit. Utah's
   DAO Act (in force 1 Oct 2026) names "withdrawable capital" and "redeem".
2. **The proposed US offering rules** (Release 33-11434, comments closed 20 Oct 2026, not final) cover only a token that is not itself a
   security, and say their scope would exclude dividend- or interest-bearing assets. Does a Share with a take-out claim qualify? Does the $5M
   over four years cap and the one-use-per-similar-asset rule fit a platform that mints the same design many times?
3. **Income reaching holders**: could it read as a revenue share, which our own line forbids? Phase 1 already sends income to the pot.
4. **A pool.** Does allowing, funding or listing a public pool for Shares make Creaton an operator of a trading venue? Does a hook fee change that?
5. **A v4 hook licence.** Search results say v4 source is under a business source licence until 15 June 2027; does our own hook need a grant?
6. **A refund bonus** (candidate C, optional step): does it read as a guaranteed return?
7. **Our words.** Peers disclaim: MetaDAO's EU white paper says its token confers no ownership or revenue entitlement. Our design gives a
   Share a claim on the pot; do "ownership", "Shares" and "take out" match the contract in every country?
8. **The wrapper.** Who owes the take-out (a project entity, a Creaton company, a DUNA, a Utah DAO, a Marshall Islands LLC, a foundation) and
   which wrapper may lawfully pay it and receive customer income? A wrapper does not decide securities status.
9. **Play-dollar network.** What exactly changes at the first real-money launch, including contributor projects that give Shares for work?
10. **Insolvency.** If the pot owes tasks or vesting, can early leavers be paid in full without harming later ones or creditors?

---

## 7. Unverified, or only partly checked

Nothing was checked on chain. Items marked "search summary" were read only as a search result.

**v4 and hooks.** Uniswap v4 licence terms (the support page returned 403; only snippets seen). Whether Uniswap routing needs manual
allowlisting for custom-accounting hooks (summary only). What the pool's price and quotes show when a custom curve takes the swap (inferred,
not tested). Whether v4 has a built-in price history a guard could read (not found). The source code, audits and volume of the three listed
curve hooks (only the registry's bot summaries were read); whether `$01` is a hook. Cork's USD figure (its post-mortem gives wstETH only);
whether Bunni was audited; Doppler's multisig, early-buyer pricing and 5% fee share (not in its source file; the docs page opened did not
state them). Doppler mechanics beyond one source file (docs page not found); Flaunch mechanics (secondary). Bunni's own post-mortem and the 0x
claim that 54.2% of 84,163 hooks were malicious (an interested router's figure). Whether the deterministic deployer exists on Sepolia and Base
Sepolia (not checked). The band, fee-leak, depth and drift figures in section 1 are my arithmetic, not measured.

**mosh.** Everything on chain (the explorer returned 403): vaults, locker, safe signers. No public source code. What "secured by 0G" means;
the 10% per swap and hour limit (team statements); whether claims can move (a transfer function is listed though the docs say shares do not
move); first-generation bundle terms; platform figures (AUM $9.3M, 101 bundles) and who runs it. A post claiming 76.65 ETH back on 8 ETH (not
opened).

**MetaDAO and Umia.** Whether any automatic price trigger for liquidation exists: none found in docs or in the liquidation program's
initialise code. Audit reports in the repository (not read). Umia's audit (a search summary says Certora, April 2026). Umbra attack figures
(sources differ); Ranger's sale price, size and per-token payout (sources differ); any Umia platform veto (not in the two sources read);
discounts under treasury value are one analyst's estimate. Anything after about 1 November 2026.

**Redeemable designs.** Whether any Moloch or Baal DAO has had a documented mass take-out (none found). Vendor claims of "$10M" and "$1B" have
no source. Token Engineering Commons: the figures come from a third-party analysis; no official post-mortem opened. Aragon's final redeemed
total; Digix's bug disclosure (search summary); Fei facts (search summaries); Juicebox docs (mostly unreachable; formula read from source);
Bancor v3's current status. **Two sentences in `JOIN-LEAVE-DESIGN.md` are not supported by what I opened:** the Nouns fork was "with buyers
below book value" (the page I read does not say so), and a "Tribe redemption at 1.07 FEI" (could not be confirmed). Reword or re-source them.

**Launch tools.** Aztec: any price path after the sale (the pages cited have none; an earlier "20% under" figure was one search snippet and is
dropped), and whether its auction ran with no minimum (one third-party page). Legion's docs (403), Sonar (unreachable), Buidlpad (no results
found), the Balancer wind-down proposal and its vote result, Zora, Flaunch and Clanker figures, pump.fun 2026 figures, Flying Tulip's trading
price. The 2025 launch count (118 tokens, about 85% under opening value) is from press quoting a research firm; the original was not opened.

**Milestones and legal.** Kickstarter delivery rates; ConstitutionDAO refund totals; mtnCapital terms; why MetaDAO retired its bid wall; any
live onchain milestone crowdfund handling a real failure (none found). Wyoming DUNA and Marshall Islands statutes (law-firm and search
summaries only); Juicebox's legal opinion letter; Syndicate; the CLARITY Act vote count and later status; the SEC innovation exemption order;
any 2026 ESMA Q&A on redeemable tokens. That nobody has built a take-out at pot value for an ownership project: none found (not proof).

---

## 8. Sources

Our own: `docs/next-version/JOIN-LEAVE-DESIGN.md`, `docs/next-version/RAGEQUIT-TO-CURVE.md`, `docs/next-version/LITE-PLUS.md`.

**Uniswap v4, hooks and launch tools**
- https://raw.githubusercontent.com/Uniswap/v4-core/main/src/libraries/Hooks.sol
- https://raw.githubusercontent.com/Uniswap/v4-core/main/src/libraries/Pool.sol
- http://developers.uniswap.org/llms.mdx/docs/protocols/v4/guides/hooks/hook-deployment
- http://developers.uniswap.org/llms.mdx/docs/protocols/v4/concepts/hooks
- http://developers.uniswap.org/llms.mdx/docs/protocols/v4/deployments
- https://developers.uniswap.org/hook-allowlist
- https://docs.openzeppelin.com/uniswap-hooks/api/base
- https://github.com/Uniswap/hooklist/pull/7623 (also /8657 and /7009)
- https://blog.trailofbits.com/2026/07/30/building-secure-uniswap-v4-hooks/
- https://www.cork.tech/blog/post-mortem
- https://www.theblock.co/post/369564/bunni-smart-contract-rounding-error
- https://docs.arrakis.finance/price-convergence
- https://raw.githubusercontent.com/Uniswap/continuous-clearing-auction/main/docs/TechnicalDocumentation.md
- https://raw.githubusercontent.com/Uniswap/liquidity-launcher/main/docs/TechnicalReference.md
- https://blog.uniswap.org/aztec-cca
- https://research.auditless.com/p/want-to-win-the-aztec-sale-study
- https://raw.githubusercontent.com/whetstoneresearch/doppler/main/src/initializers/Doppler.sol
- https://docs.balancer.fi/concepts/explore-available-balancer-pools/liquidity-bootstrapping-pool/liquidity-bootstrapping-pool.html
- https://arxiv.org/html/2602.14860v1
- https://www.soliduslabs.com/reports/solana-rug-pulls-pump-dumps-crypto-compliance
- https://docs.zora.co/coins

**mosh**
- https://mosh.trade/docs/risks
- https://mosh.trade/docs/bundles
- https://mosh.trade/docs/fees
- https://mosh.trade/docs/custody
- https://mosh.trade/docs/swarm
- https://mosh.trade/docs/liquidity
- https://mosh.trade/docs/launchpads/pons
- https://mosh.trade/docs/addresses
- https://github.com/DefiLlama/DefiLlama-Adapters/pull/21429
- https://members.delphidigital.io/feed/the-bundle-that-makes-the-market

**MetaDAO, Umia and ownership coins**
- https://docs.metadao.fi/how-launches-work/sale.md
- https://docs.metadao.fi/how-launches-work/create.md
- https://docs.metadao.fi/how-launches-work/bid-wall.md
- https://docs.metadao.fi/governance/twaps.md
- https://docs.metadao.fi/governance/proposals.md
- https://docs.metadao.fi/benefits/ownership-coins.md
- https://docs.metadao.fi/mica.md
- https://github.com/metaDAOproject/programs
- https://alearesearch.substack.com/p/raise-in-public-spend-in-public
- https://01resolved.com/research/metadao-reallocates-1-9m-from-ownership-capital-to-an-ecosystem-fund-and-rip-cars-closes-its-1-5m-round/
- https://sorenarchive.xyz/articles/futarchy
- https://solanafloor.com/news/ranger-finance-winds-down
- https://solanacompass.com/news/metadao-renames-futardio-as-backable-its-permissionless-fundraising-platform-on-solana
- https://blockworks.com/token-transparency/filing/metadao
- https://theblock.co/news/business/2026-10-05-umia-raises-6-1-million-at-18-million-fdv-to-help-crypto-projects-launch-tokens-417717
- https://research.4pillars.io/en/research/umia-a-new-way-to-build-crypto-projects
- https://www.flyingtulip.com (docs: https://docs.flyingtulip.com/guides/sale-process/)
- https://eprint.iacr.org/2026/483

**Redeemable treasuries and curves**
- https://raw.githubusercontent.com/MolochVentures/moloch/master/contracts/Moloch.sol
- https://raw.githubusercontent.com/HausDAO/Baal/main/contracts/Baal.sol
- https://raw.githubusercontent.com/z0r0z/majeur/main/README.md
- https://code4rena.com/reports/2023-05-party
- https://decrypt.co/197400
- https://raw.githubusercontent.com/Bananapus/nana-core-v5/main/src/libraries/JBCashOuts.sol
- https://gitea.jeffemmett.com/jeffemmett/TEC-analysis/raw/branch/dev/docs/synthesis.md
- https://blog.aragon.org/introducing-aragon-fundraising/
- https://blog.aragon.org/a-new-chapter-for-the-aragon-project/
- https://www.theblock.co/news/markets/2020-01-21-digix-likely-to-distribute-64m-in-eth-to-dao-token-holders-via-smart-contract-says-rep-53524
- https://gov.bancor.network/t/ratification-of-emergency-actions-taken-on-sunday-19th-june-utc/3714
- https://blockworks.com/insights/olympus-data-dashboard-primer
- https://ethresear.ch/t/explanation-of-daicos/465

**Milestones and delivery**
- https://gitcoin.co/mechanisms/dominant-assurance-contracts
- https://researchportal.bath.ac.uk/en/publications/early-refund-bonuses-increase-successful-crowdfunding/
- https://forum.arbitrum.foundation/t/recommendations-for-improving-the-dao-s-grant-programs/28645
- https://gov.optimism.io/t/lessons-learned-from-two-years-of-retroactive-public-goods-funding/9239
- https://gov.optimism.io/t/futarchy-v1-preliminary-findings/10062
- https://docs.sablier.com/concepts/cancelability
- https://operatorportal.lido.fi/modules/community-staking-module

**Legal (questions for counsel, not answers)**
- https://www.sec.gov/files/rules/interp/2026/33-11412.pdf
- https://www.sec.gov/files/rules/proposed/2026/33-11434.pdf
- https://www.sec.gov/litigation/investreport/34-81207.pdf
- https://www.sec.gov/newsroom/speeches-statements/peirce-statement-crypto-vaults-lending-strategies-072226
- https://le.utah.gov/xcode/Title16/Chapter22/C16-22_2026050620261001.pdf
- https://www.esma.europa.eu/sites/default/files/2025-03/ESMA75453128700-1323_Guidelines_on_the_conditions_and_criteria_for_the_qualification_of_CAs_as_FIs.pdf
- https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32023R1114
- https://www.davispolk.com/insights/client-update/sec-proposes-regulation-crypto-assets-meaningful-offering-framework-though
