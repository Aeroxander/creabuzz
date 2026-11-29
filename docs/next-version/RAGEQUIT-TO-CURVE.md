# Take out at pot value, then a curve: when to switch, and what guards it

Status: a model and its results. **Nothing here is decided and no contract is touched** (contracts are frozen until the pilots; every
contract change below is labelled "after the pilots"). Written 29 November 2026 on branch `lite-plus`, for the owner and for an outside
tokenomics expert. It is not legal advice; legal points are questions for counsel (section 6). Revised the same day after a three-reviewer
pass: every window result now says which income route it uses (section 1 and 3.2), and the supply-floor defence for the guard was
withdrawn and replaced (sections 4, 5.4 and 7).

The owner's question, in his words: "I think deciding when to switch, or which setting to use, is what we need to think about, but
perhaps ragequit window that can be set for any amount of time makes most sense (and/or a DAO vote, or some other way if we can
automatically detect when it makes sense to switch), with the metaDAO idea for the market price being under the pot's value."

**How to read this page.** Words first: **Shares** are what a backer holds. **The pot** is the money backers can take out. **Taking out**
is burning your own Shares for your slice of the pot. **The treasury** is the money the team can reach (through a small daily allowance).
**A curve** is a rule that sets the price from how many Shares exist: buying lifts the price, selling lowers it. **The reserve** is the
money the curve pays sellers from. **The handover** is the part of the pot that becomes treasury on the day the curve starts. **The
floor** is the least any backer could get back. **A tribute** is a share of a trade that goes to the treasury. **Income** is money the
project earns from outside (not money backers pay in). Every number is printed by one of the scripts below; the tag beside it says which
script and which section. Every setting is marked **derived** (a result of a script), **design** (a choice we make) or **judgement** (for
the owner or the expert, not for a model).

- **Two curve shapes.** *Linear*: price = start price + slope x Shares; slope 1/4 hands 12.5% of the pot to the treasury and slope 1/2
  hands 25% (the output files call the slope "phi"). *Bancor-style*: price = reserve / (w x Shares); w = 1 is exactly today's pot pricing,
  w = 7/8 hands over 12.5% and w = 3/4 hands over 25%.
- **Rule codes.** R1 time window, R2 raised-and-held, R3 backer vote, R4 automatic sign (a number the ledger shows), R5 combinations.
  `AllOf(a, b)` means both must hold; `AnyOf(a, b)` means either is enough. G1 is a guard started by a vote, G2 an automatic guard.
- **Scenarios** (defined in 3.1): growth, hype, flat, fade, badnews, stops.
- **Other words.** *Quorum* = the share of all Shares that must vote for a vote to count. *Arbitrage* = buying where something is cheap and
  selling where it is dear. *Front-run* or *snipe* = act just before or just after a known event to profit from it. *Spoof* = fake a
  signal. *Mint* = create new Shares. Two technical terms: a *snapshot* is a record of who holds what on one day;
  *wei* is the smallest unit of an Ethereum-style token (the model's unit for Shares).
- **Where two names come from.** "Bancor" is the project that first used a price of that shape; "MetaDAO" is the project whose idea the owner
  pointed to: wind a project down when the market prices it under what it holds. Below, the second is called the wind-down guard.

| Tag | Script (in `docs/next-version/econ/`) | Output |
|---|---|---|
| [demo] | `ragequit_demo.py` | `output/ragequit_core_demo.txt` |
| [rules] | `ragequit_switch_rules.py` | `output/ragequit_switch_rules.txt` |
| [attacks] | `ragequit_attacks.py` | `output/ragequit_attacks.txt` |
| [params] | `ragequit_params.py` | `output/ragequit_params.txt` |
| [package] | `ragequit_package.py` | `output/ragequit_package.txt` |
| [guard] | `ragequit_guard_defences.py` | `output/ragequit_guard_defences.txt` |

---

## 1. The answer

**In short.** Switch by a time window the founder sets before anyone backs: it is the only switch rule here that nobody can fake or buy.
The model prefers the shortest window it was given, and a founder would pick the longest one the platform allows, so the platform's
maximum is the setting that matters (90 days; 180 only as an explicit opt-in; never a year). When the window ends, give a 30-day last call in
which taking out at pot value still works for everyone. Then start a curve at exactly the pot value per Share that hands over only 12.5% of
the pot to the treasury (25% at most), with the project's income going to the reserve, as it goes to the pot today. Do not use a backer
vote or an automatic sign to start the switch in the pilots. Put a wind-down guard on the curve: if the market price stays 20% or more
under what the project holds per Share for 30 days in a row, anyone may wind the project down and take out at that value. **Whether any
of this helps backers depends on where income goes after the switch: if it goes to the treasury instead, backers do worse than never
switching at every window length, and the model gives no backer-side reason to switch at all (third bullet).** The numbers behind each part:

- **Why a window and not a vote or a sign.** Everything the team can pay for is cheap next to what it unlocks. A bought vote costs
  about 2.7% of the money parked ($3,256 on a $500,000 pot) and unlocks 18 times that at a 12.5% handover, 72 times at half the pot
  [package §2]. A "$1 million raised" line costs the 2% fee, $16,000, on a $294,000 pot [attacks §2]. A "25 backers" sign costs two
  millionths of a dollar per fake backer [rules §8B]. A "stable inflow" sign costs $0.21 [attacks §3b]. A window has nothing to fake,
  because backers read it before they join. The only shape nobody can bring forward is "window AND something": `AllOf(window, ...)`
  fires on the window's day at the earliest, while `AnyOf(window 90, vote)` fell from day 89 to day 6 with a bought vote [attacks §11].
- **No sign told hype from growth early.** The sentiment sign (what a typical backer believes a Share is worth) fires on day 20 in the
  hype run and day 34 in the growth run; the vote at project age 30 fires on day 36 in all seven scenarios; "raised $100k" fires on day 17
  to 45 everywhere [rules §2]. A rule that cannot tell the two apart is a window under another name.
- **Where the project's income goes decides whether the switch helps backers at all, so every window result below names its route.**
  Bancor-style w=7/8 (hands over 12.5%), 30-day notice, 10% entry tribute, median of 8 seeds, mean of the seven scenarios; backers'
  change against never switching, in points of what they paid in, for windows of 7 / 14 / 30 / 60 / 90 / 180 / 365 days. *Income to the
  reserve* (backers can take it out): +13.8 / +13.4 / +12.8 / +11.7 / +10.2 / +7.1 / +0.9. *Income to the treasury* (only the team can reach
  it): -7.9 / -8.1 / -8.5 / -9.2 / -10.1 / -10.4 / -8.1. Linear slope 1/4: +16.9 / +16.6 / +15.7 / +14.2 / +12.2 / +8.2 / +0.9 against
  -8.0 / -8.2 / -8.5 / -9.2 / -10.1 / -10.4 / -8.1 [package §6]. In the growth scenario the 30-day window is +27 with income to the reserve
  and -26 with income to the treasury. With income to the treasury backers are worse off than never switching in all 28 combinations of
  four curves and seven windows, and still worse off when a dollar the team can reach counts as half a dollar to them (-4.1 to -5.4
  points on the 12.5% curves). The reason is simple: **Phase 1 already pays income to the pot, that is, to backers, so sending it to the
  treasury after the switch takes it away from them.** The recommendation in this page is therefore income to the reserve (pending
  counsel, section 6 question 2); if counsel says income must go to the treasury, the switch costs backers about 8 to 10 points at any
  window and what it buys is the team's reach (34% of all money raised against 25% never switching).
- **Window length, with income to the reserve: shorter is better, and the founder's own interest points the other way.** The ranking is
  the one above (+13.8 at 7 days down to +0.9 at a year on Bancor w=7/8; mean distance from the best day in hindsight at w=3/4, 14-day
  notice: 1.9 / 4.4 / 5.7 / 8.0 for 30 / 90 / 180 / 365 days [rules §7b]). A long window also gives the premium away for free: with a
  365-day window, buyers in the growth scenario keep a premium equal to 144% of the money raised [rules §3]. The team's reach is 11% of
  all money raised with a 7-day window, 12% at 30, 16% at 90, 19% at 180 and 25% at a year (the same as never switching); with income to
  the treasury it is 33% to 36% at every window [package §6]. So a founder paid from the treasury would choose the longest window the
  platform allows, which is the opposite of what backers gain: **plan on the platform's maximum and set that where backers' result is
  acceptable** (+10.2 at 90 days, +7.1 at 180 on Bancor w=7/8). The lower bound of 30 days is a **judgement**, not a result: the model
  has no best window inside the range it was given (it prefers the shortest, 7 days), and the one piece of evidence against short
  windows, that in a run of 14 of 20 backers the 14 leavers got 0.678 of pot value with a 7-day window and 0.651 with 90 days, is at a
  50% handover, not the recommended 12.5% [attacks §9].
- **The size of the handover matters more than the rule.** At half the pot, no rule beat "never switch" on average except one that fires
  only in growth (distance from best 0.7 against 1.9 for never; [rules §7b]). At 12.5% to 25% and with income to the reserve, never
  switching is worse than a window of 30 to 90 days (distance from best 5.8 at w=3/4 against 1.9 and 4.4; 7.8 at w=7/8 against 1.0 for a
  30-day window [rules §7b]), and with income to the treasury it is better than every window [package §6]. The worst single run against
  no switch with a 90-day window: -37 points at half the pot (14-day notice, Bancor w=1/2) [rules §6]; with the package's 30-day notice
  -7 at 12.5% and -18 at 25% [package §4].
- **The guard.** On the exact ledger the guard (margin 20%, 30 days) wound down 0 of 16 healthy years and caught 48 of 48 bad ones on the
  recommended curves (Bancor w=7/8 and linear slope 1/4), and on the first curves tried (w=3/4, slope 1/2); a hoarding team was wound down
  on day 71 to 88 and the whole treasury came back ($243,179 at slope 1/2, $121,590 at slope 1/4) [guard §1, params §6, §7]. With a 10%
  entry tribute on Bancor w=7/8, close to that curve's 12.5% limit, it wound down 2 of 16 healthy years by mistake [guard §1]. With no
  margin it would start its clock after a single backer takes out (98.5% of noisy honest years at 14 days) [attacks §7a, §7b]. **Those
  catches need an outside price that exists, is deep, and cannot be pushed down by one person.** On the curve's own price alone, which is
  all the pilots have, a hoarding team nobody sells against is never wound down (365 days checked), and after a run the guard fires only
  after 13 of 20 backers (linear 1/4) or 14 of 20 (Bancor w=7/8) have already left; one fewer and it stays silent [guard §4]. Holding a thin
  outside market under the line for 30 days costs a saboteur $3,918 (0.4% of the project's value) in a $20,000 pool and $236,680 (24%) in a
  $500,000 pool with $2,000,000 behind the price [guard §5]. **The first version of this page recommended a defence against the treasury
  raid that does not work:** counting guard days only while supply is at least 25% of its peak switches the guard off in the very years it
  is for (7 of 48 bad years caught on Bancor w=7/8, 20 of 48 on linear slope 1/4; floors of 10%, 5% and 2% catch 27, 35 and 40 of 48 on
  Bancor) [guard §1]. It is withdrawn. A candidate that keeps the guard whole: the treasury is shared only among Shares held at the last
  healthy daily reading of the price (the *register rule*): 48 of 48 bad years caught, the stranger's $1 pays $0.98 instead of $4,847.35, a
  $5,000 raider inside the bad-news world loses $1,369 instead of gaining $331, and sniping the wind-down notice loses $345 instead of
  gaining $429 (Bancor w=7/8) [guard §1 to §3]. It is a model result tried against those cases only, and it needs a contract rule after the
  pilots.
- **Two things only the owner can decide, which swing results more than any rule.** (a) How much of the pot moves at the switch: at half
  the pot the 90-day window costs backers up to 37 points in a bad run, at 12.5% up to 7. (b) Where the project's income goes after the
  switch (third bullet): it flips the sign of the whole result, and it is the nearest thing in this design to a revenue share, which the
  project's own line forbids (section 6), though Phase 1 already sends income to the pot.

---

## 2. The design in plain words

**Phase 1: take out at pot value.** Exactly the pot as designed (`JOIN-LEAVE-DESIGN.md`): you back at the price the money in the pot sets
this second (the platform keeps 2%), and you take out your slice any day, no fee, no vote, no wait. The team reaches the money only
through a daily allowance of 0.10% of the pot. Nothing changes here.

**The switch.** After the founder's window ends, a notice starts: for 30 days Phase 1 still works for everyone ("last call"). Anyone who
does not want a curve takes out at pot value. A backer who looks once a month is sure to see a notice only if it lasts 30 days (a
7-day notice reaches 23% of them, 14 days 47%, 30 days all) [params §2]. The allowance keeps running meanwhile (2.96% of the pot in 30
days).

**The window.** It runs from the day the project is created (day 0 of the model), not from the first Share; if nobody holds Shares when it
ends, the switch waits for the first backer.

**Phase 2: the curve.** Buying and selling go through the curve. It starts at exactly the pot value per Share, so nobody gains or loses
by timing the switch. Two shapes were modelled and compared: *linear* (price = start price + slope x Shares) and *Bancor-style* (price =
reserve / (w x Shares), where w = 1 is exactly pot pricing). The part of the pot that is not reserve becomes the treasury. The team
spends it through the same kind of daily allowance. A buy may carry an *entry tribute* (a share that goes to the treasury instead of
the reserve, so new money is reachable by the team) and a sell an *exit tribute*.

**The wind-down guard.** If the market price sits under what the project holds per Share, ((reserve + treasury) / Shares), for
30 days in a row by at least 20%, everyone may take out their slice of reserve plus treasury at that value. It is what returns the
handover if a team hoards or goes quiet.

### Continuity is what removes the first-mover transfer

If the curve starts above or below pot value, whoever acts just before the switch earns or loses the jump. With a trader who backs $100
at pot value on the last day of the notice and sells on the curve the day it opens (two holders of $1,000, Bancor w=1/2): at a
continuous start he gets $95.67 back (the 2% fee and the slope); if the curve starts 20% above pot value he gets $114.80 and the
treasury is $823.20 instead of $1,029.00, so the team's side pays; if it starts 20% below he gets $76.53 [demo §2]. A start only 4.7%
above pot value already pays a front-runner for sure at $1,000 (23.2% at $10,000) [attacks §1]. With a continuous start the best
result in the whole grid of front-run attempts was a loss of $33.04, and notice lengths from 0 to 90 days changed the result by under
5% [attacks §1].

### What a switch looks like: a $50,000, a $1,000,000 and a $10,000,000 project

20 equal backers back on day 0 so that the pot after the fee is the size shown; 30-day window, 30-day notice, entry tribute 0; nobody
else moves. The curve starts at the same price in every row ($0.009417 a Share on day 59, after the allowance has run) [package §1].
"Pot on the last notice day" is the pot before that day's allowance runs; "split on the switch day" is the pot after it, which is what is
divided into reserve and treasury.

| Pot after fee | Pot on the last notice day | Split on the switch day | Reserve (backers) | Treasury (team) | Last-call take-out, 1 of 20 | Team can reach by day 365 | Same year, never switching |
|---|---|---|---|---|---|---|---|
| $50,000, linear slope 1/4 | $47,134 | $47,087 | $41,201 | $5,886 (12.5%) | $2,357 | $8,799 | $15,297 |
| $50,000, linear slope 1/2 | $47,134 | $47,087 | $35,315 | $11,772 (25%) | $2,357 | $14,685 | $15,297 |
| $1,000,000, linear slope 1/4 | $942,679 | $941,736 | $824,019 | $117,717 (12.5%) | $47,134 | $175,981 | $305,930 |
| $1,000,000, linear slope 1/2 | $942,679 | $941,736 | $706,302 | $235,434 (25%) | $47,134 | $293,698 | $305,930 |
| $10,000,000, linear slope 1/4 | $9,426,789 | $9,417,363 | $8,240,192 | $1,177,170 (12.5%) | $471,339 | $1,759,808 | $3,059,301 |
| $10,000,000, linear slope 1/2 | $9,426,789 | $9,417,363 | $7,063,022 | $2,354,341 (25%) | $471,339 | $2,936,978 | $3,059,301 |

Bancor w=7/8 and w=3/4 give the same reserve and treasury as slope 1/4 and 1/2 [package §1]. Read across the rows:

- **The handover is a share, not an amount.** It is 12.5% or 25% in every size. It is money from existing backers' slices that they can
  no longer take out by selling on the curve; they get it back only in a wind-down.
- **Trading costs barely depend on the pot's size once it is big.** A $1,000 buy costs 2.3% over the Shares' worth in the $50,000 pot,
  2.1% in $1,000,000 and 2.0% in $10,000,000 (2.0% is the platform fee alone); a buy of 10% of the pot costs 3.4% at slope 1/4 and 4.6%
  at slope 1/2 in every size [package §1].
- **A run on the first curve morning** (all 20 take out one after another): at slope 1/4 the first gets 0.994 of their slice, the 10th
  0.881, the last 0.756; at slope 1/2 0.987 / 0.762 / 0.513; Bancor w=7/8 0.996 / 0.912 / 0.570; Bancor w=3/4 0.992 / 0.807 / 0.276.
  In Phase 1 everyone gets 1.000 whatever the order [package §1, attacks §6a].
- **The team's reach falls at the switch if nothing else comes in.** By day 365 the team can reach $175,981 of a $1,000,000 pot at slope
  1/4, against $305,930 if the project had never switched, because Phase 1's allowance drains the whole pot (0.10% a day) and Phase 2's
  only the treasury. New money reaches the team only through the entry tribute, or if income goes to the treasury. This is the price
  of a safer reserve and the main thing a founder who needs runway will feel.

---

## 3. The switch rules compared

### 3.1 The rules side by side

37 rules (and never switching), 7 honest scenarios, 8 seeds, 150 agents each, 540 days [rules]. The scenarios: *growth* (belief climbs to 3.7x, $12M arrives),
*growth_small* (the same at a tenth of the size), *hype* (belief to 5x by day 100, down to 0.4x by day 180, $20M arrives), *flat*,
*fade* (slow slide, no income), *badnews* (belief drops to 0.3x in three days on day 220), *stops* (the founder stops checking in on day
100). **Fires** = the day the notice would start, median over 8 seeds (a dash: never; (k/8): only k seeds). **Distance from best** =
how far the rule's result is from the best switch day in hindsight, in points of what backers paid in, counting a dollar the team can
reach as half a dollar, averaged over 56 runs (lower is better; "never switch" is the first row). **Worst** = the worst single run for
backers against never switching, at w=3/4 (hands over 25%) [rules §2, §7b].

| Rule | Fires: growth / hype / flat / badnews | Distance from best at w=1/2 | at w=3/4 | Worst at w=3/4 (14-day notice) | What it costs to force it |
|---|---|---|---|---|---|
| Never switch | - | 1.9 | 5.8 | - | - |
| **R1 window 30 days** | 29 / 29 / 29 / 29 | 6.3 | **1.9** | -6 | nothing to fake: fixed before anyone backs |
| R1 window 90 days | 89 / 89 / 89 / 89 | 10.4 | 4.4 | -16 | same |
| R1 window 180 days | 179 / 179 / 179 / 179 | 10.4 | 5.7 | -21 | same |
| R1 window 365 days | 364 / 364 / 364 / 364 | 10.3 | 8.0 | -10 | same; in badnews and stops the project is empty by then |
| R2 raised $100k held 14 days | 25 / 24 / 19 / 18 | 6.0 | 1.9 | -8 | deposit in and out the same day: the 2% fee, no money at risk |
| R2 raised $1M held 30 days (cap 365) | 110 / 44 / 364 / 82 | 13.4 | 7.5 | -16 | the same trick: $16,000 on a $294,000 pot |
| R2 balance $1M held 30 days | 108 / 44 / - / 82 | 7.8 | 5.5 | -14 | money must sit parked: 3.4% (14 days) to 4.9% (30 days) of it |
| R3 vote q20% / yes over 50%, age 30 | 36 / 36 / 36 / 36 | 6.9 | 2.2 | -7 | about 2.7% of the money parked |
| R3 same vote, project age 90 | 96 / 96 / 96 / 96 | 10.8 | 4.7 | -16 | the same |
| R3 same vote, project age 180 | 186 / 486 (5/8) / 228 (7/8) / 186 | 7.0 | 4.9 | -22 | the same |
| R4 stable inflow, tolerance 0 | 14 / - / - / - | 0.7 | 1.5 | +17 | gift the pot what the allowance takes: 1.5% of the pot over 14 days |
| R4 stable inflow, tolerance 2% | 14 / 14 / 14 / 15 | 5.2 | 1.5 | -6 | $0.06 a join; $0.21 in all |
| R4 backers at least 25 held 14 days | 113 / 34 / 107 / 52 | 7.3 | 2.7 | -10 | $0.0001 (2 millionths of a dollar each) |
| R4 backers at least 60 of $100+ | 220 / 56 / 282 (7/8) / 99 | 11.3 | 5.7 | -13 | about $3.60 a fake backer, money comes back |
| R4 runway at least 365 days | 29 / 29 / 29 / 29 | 6.3 | 1.9 | -6 | nothing: fires by itself |
| R4 market premium 10% for 7 days | never / never / never / never | 1.9 | 5.8 | - | cannot fire in Phase 1 |
| R4 sentiment premium 25% for 14 days | 34 / 20 / - / 42 | 5.1 | 2.8 | -12 | depends on a market outside the ledger |
| R5 window 90 AND vote | 89 / 89 / 89 / 89 | 10.4 | 4.4 | -16 | the vote can only delay; nothing can bring it earlier |

Costs to force from [rules §7b, §8], [attacks §2 to §4, §11]. Notes:

- **Route and notice.** Every row of this table uses income to the reserve (the core's default) and a 14-day notice; section 3.2 shows what
  the other income route does.
- **A window's results are the handover's results.** The same window gives 6.3 at half the pot and 1.9 at a quarter; the same 90 days
  gives a worst run of -37 at half the pot and -16 at a quarter.
- **R2 absolute lines do not scale with project size.** "$1M raised" never fires in the flat scenario (0 of 8 seeds), fires on day 357
  in the $1.2M project but day 94 in the $12M one; "$10M raised" fires in only 2 of 7 scenarios [rules §2]. A one-year cap turns it
  into a 364-day window.
- **R2 on cumulative raised makes "held" vacuous**: the line is crossed by a deposit that leaves the same day. The balance basis
  needs the money to sit; it costs more than the prize only at a hold of 139 days, or with every deposit aged for 133 days
  [attacks §2].
- **R3 votes**: the quorum and bar barely move when it fires (day 36 for all four settings; only a 50% quorum in flat slips to day 46)
  [rules §2]. In the model the voters are holders who believe a Share is worth more than pot value, so a vote is a 30-day window under
  another name. Only a vote with minimum project age 180 discriminates (never fires in fade and stops, day 486 in 5 of 8 hype seeds), but
  its worst run is -22 at w=3/4 and -44 at half the pot.
- **R4 stable inflow, tolerance 0** is the one sign with signal: it fires only in growth, on day 14 to 15, and was never worse than no
  switch. But it needs outside income to be told apart from the team's own money, which the ledger cannot do, and holding it up
  costs 1.5% of the pot against 33 times that unlocked at half the pot [rules §8G]. With no income at all it can never fire in
  Phase 1, because the allowance lowers the value per Share by 0.10% a day [attacks §3a]. Label: after the pilots.
- **R4 runway** is constant by construction: the allowance is a share of the pot, so runway is 1,000 days for a $50,000 and a
  $5,000,000 project alike [attacks §3a, rules §8D]. **R4 market premium** cannot fire in Phase 1: anyone can mint Shares at pot value
  and sell them on the market, so a tradable price stays under pot value / 0.98 = 102.04%; to hold a 10% premium against $1,000,000
  of arbitrage money costs $98,000 [rules §8E].

### 3.2 What the window does in the seven honest scenarios, on both income routes

Backers' money-weighted change against never switching, in points of what they paid in, median over 8 seeds; everyone takes out on day
540; 30-day notice, entry tribute 10% [package §6]. Positive: the switch helped backers. "Half-weight" counts every dollar the team can
reach as half a dollar to backers. The two routes differ only in where **income that arrives after the switch** goes: to the reserve
(backers can take it out; this is what Phase 1 does with income) or to the treasury (only the team reaches it). "Team reaches" is the
share of all money raised that the team can reach, mean over the seven scenarios (never switching: 25%).

*Bancor-style w=7/8 (hands over 12.5%), the recommended shape:*

| Window | Income goes to | growth | growth_small | hype | flat | fade | badnews | stops | mean | half-weight | team reaches |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 7 days | the reserve | +27 | +32 | -0 | +16 | +18 | +2 | +2 | +13.8 | +6.9 | 11% |
| 7 days | the treasury | -26 | -27 | -2 | -11 | +18 | -7 | -0 | -7.9 | -4.1 | 33% |
| 14 days | the reserve | +26 | +32 | -1 | +16 | +18 | +2 | +1 | +13.4 | +6.7 | 12% |
| 14 days | the treasury | -26 | -27 | -2 | -11 | +18 | -8 | -1 | -8.1 | -4.1 | 33% |
| 30 days | the reserve | +27 | +31 | -2 | +16 | +17 | +1 | +0 | +12.8 | +6.4 | 12% |
| 30 days | the treasury | -26 | -27 | -3 | -11 | +17 | -8 | -1 | -8.5 | -4.3 | 34% |
| 60 days | the reserve | +27 | +30 | -4 | +17 | +15 | -0 | -2 | +11.7 | +6.0 | 14% |
| 60 days | the treasury | -26 | -27 | -4 | -11 | +15 | -8 | -2 | -9.2 | -4.7 | 35% |
| 90 days | the reserve | +26 | +29 | -7 | +17 | +13 | -3 | -4 | +10.2 | +5.3 | 16% |
| 90 days | the treasury | -26 | -27 | -7 | -11 | +13 | -9 | -4 | -10.1 | -5.2 | 36% |
| 180 days | the reserve | +21 | +22 | +0 | +15 | +6 | -11 | -5 | +7.1 | +3.8 | 19% |
| 180 days | the treasury | -25 | -26 | +0 | -12 | +6 | -11 | -5 | -10.4 | -5.4 | 36% |
| 365 days | the reserve | +3 | +3 | -0 | +2 | -2 | +0 | +0 | +0.9 | +0.6 | 25% |
| 365 days | the treasury | -21 | -21 | -0 | -12 | -2 | +0 | +0 | -8.1 | -4.1 | 33% |

*The mean of the same runs on the other curves, income to the reserve / income to the treasury:*

| Window | Linear 1/4 (12.5%) | Bancor 3/4 (25%) | Linear 1/2 (25%) |
|---|---|---|---|
| 7 days | +16.9 / -8.0 | +9.3 / -11.4 | +12.8 / -11.9 |
| 14 days | +16.6 / -8.2 | +8.6 / -11.9 | +12.2 / -12.4 |
| 30 days | +15.7 / -8.5 | +7.1 / -13.3 | +10.4 / -13.5 |
| 60 days | +14.2 / -9.2 | +4.5 / -15.4 | +7.8 / -15.5 |
| 90 days | +12.2 / -10.1 | +1.9 / -17.5 | +4.6 / -17.6 |
| 180 days | +8.2 / -10.4 | -0.3 / -17.5 | +0.8 / -17.5 |
| 365 days | +0.9 / -8.1 | -5.3 / -14.3 | -5.3 / -14.3 |

Reading:

- **Income to the reserve:** shorter is better on every curve, a year gains almost nothing at 12.5% and loses at 25%, and the worst single
  run at 90 days is -7 (12.5%) or -18 (25%). **Income to the treasury:** backers are worse off than never switching in all 28 curve-and-window
  combinations, at half weight too (-4.1 to -5.4 on the 12.5% curves); on those curves growth is -25 to -26 at every window up to 180
  days and the whole range from 30 to 180 days is within two points (-8.5 to -10.4). With that route "shorter is better" only means "least bad".
- **The founder's side.** With income to the reserve the team's reach grows with the window (11% of money raised at 7 days, 25% at a
  year, the same as never switching), so the founder who picks the window would pick the longest allowed. With income to the treasury it
  is 33% to 36% at every window (a little higher at 90 to 180 days) and the window hardly matters to him. Under neither route does a
  founder choose the shortest window.
- At half the pot (Bancor w=1/2, notice 14 days) the 90-day window gives growth +5, hype -34, flat -11, fade -16, badnews -22, stops -31
  [rules §5]. Leaving any one scenario out keeps the order 30 < 90 < 180 < 365 days at w=3/4, with income to the reserve [rules §7c].
- **Limits.** The agents do not react to the notice, and income is a fixed share of the money held each day in each scenario, so it scales
  with the pot. The crowd's belief spread, size and trading hurdle were not varied.

### 3.3 What an early, a late and the last backer receive

Everyone takes out on day 540. *Early* and *late* are the first and last quarter of backers by entry day, leaving in waves; *last* is
the last entrant leaving after all the others, one after another (the bank-run worst case). Shares of what they paid in. Median over 8
seeds, with income after the switch going to the reserve [package §4]. Phase 1 pays everyone the same, so "never" is the comparison (linear run: growth 123% early, 106% late, 104% last;
hype 87%, 92%, 91%; flat 98%, 98%, 98%; badnews 94%, 97%, 97%).

| Scenario | Linear 1/4, window 30: early / late | Bancor 7/8, window 30: early / late / last | Bancor 7/8, window 90: early / late / last | Team can reach (window 30) |
|---|---|---|---|---|
| growth | 156% / 56% | 214% / 96% / 35% | 205% / 96% / 36% | 10% of all raised (33% never) |
| hype | 90% / 74% | 94% / 81% / 36% | 83% / 83% / 37% | 13% (11% never) |
| flat | 95% / 73% | 123% / 90% / 60% | 122% / 92% / 57% | 14% (43% never) |
| fade | 91% / 71% | 91% / 77% / 39% | 81% / 84% / 40% | 14% (30% never) |
| badnews | 106% / 72% | 116% / 84% / 62% | 100% / 85% / 81% | 12% (12% never) |

On the curve, buyers who arrive late pay for the premium that early backers capture: in growth, window 90, the first quarter gains +106
points and the last quarter loses -27 at w=3/4 (+90 and -10 at w=7/8; +78 and -57 at w=1/2) [rules §5]. Take-outs refused: **0 in every
run**; take-outs paid under value in Phase 1: at most 149 in one run, together $0.000079 (one-unit roundings); on the curve they are the
slope at work [package §4].

### 3.4 Three reasons not to read 3.2 as "the switch helps backers"

1. **Mostly it moves money between backers and the team.** Backers plus what the team can reach moves by +2.9 points on average
   (linear 1/4, window 30), against +15.7 for backers alone [package §4]. A backer's gain is largely the team's reach falling: 33% of
   all raised in growth never switching, 10% with a 30-day window.
2. **Where income goes decides the sign.** Section 3.2 shows both routes: linear slope 1/4, window 30, income to the reserve gives growth +26,
   flat +36, badnews +1; income to the treasury gives growth -26, flat -11, badnews -8, and the team's reach goes from 10% to 56% of all
   raised in growth [package §6]. The Phase 1 pot already collects income for backers, so sending it to the treasury after the switch is a
   change of rule that takes it from them, not a detail.
3. **Hype looks the same as growth for the first hundred days**, so a short window gets one of them right: at w=3/4 a 90-day window
   gains 22 points in growth and loses 18 in hype; at w=7/8 it gains 26 and loses 7 [package §4]. The handover bounds the loss; no
   rule removes it.

The first yardstick tried, an "ideal switch day" (premium of at least 25% for 14 days, 5% of the pot paid in, lasting 28 more days) found
an ideal day in only 14 of 56 runs, and the rules' ranks swung wildly across 96 definitions (rank correlation with the plain regret
table: median 0.50, from 0.00 to 0.85) [rules §3, §7]. **No recommendation here rests on it.**

### 3.5 Combinations, and the vote the owner mentioned

- `AnyOf(window 90, vote)` is as weak as the vote: day 89 became day 6 once a vote was bought for $6,000 on a $19,600 pot.
  `AnyOf(window 90, stable inflow)` became day 40 with a $10 deposit. `AllOf(window 90, vote or sign)` stayed at day 89 in every
  attack: a cheap attack only decides whether it fires at the window's end [attacks §11].
- **If a vote is wanted** (the owner's "and/or a DAO vote"), the safest shape in these runs is "window, then backers confirm" (AllOf).
  A vote that can bring the switch forward (AnyOf) needs weights that count only Shares held through the vote, held for 30 days
  before it, and not funded or controlled by the team: weights counted live let a holder buy, vote and sell back at 2.00% of the
  money; held-through-the-vote costs 2.68%, seasoned 30 days 5.66%, and borrowing an apathetic whale's Shares passes a live or
  snapshot vote (one that counts Shares held on a fixed day) for $0 [attacks §4a, §4b]. A longer vote does not help (240 days: $687.60 against a prize of $7,654.23) and a higher
  quorum only raises how much is parked (60%: $22,500) [attacks §4c, §4d]. Nothing makes a vote unbuyable by price.
- **For the pilots: no vote.** The model gives it no information the window lacks, and it is the cheapest thing to force.

### 3.6 "Some other way if we can automatically detect when it makes sense"

No. Of the five kinds of sign tried: stable inflow with a tolerance and the backer count can be forced for almost nothing ($0.21;
$0.0001); runway fires by itself; market premium cannot fire in Phase 1; sentiment premium depends on a price the project does not
control; and stable inflow at tolerance 0, the one with signal, needs a distinction the ledger cannot make (above). Raising the cost
helps only slowly: 100 backers of $500 or more held 30 days, re-checked at the end of the notice, is the first setting where the prize
is smaller than the cost (0.6 times), and it shuts out small backers [attacks §3b]. A
market price read as a day average instead of a closing price multiplies the spoof cost about 72 times ($326 to $23,447 at a $20,000
pool) [attacks §3c]. If automatic detection is wanted later, build it on the day-average price and label it after the pilots.

---

## 4. The attacks, as scenarios

Every attack has who does what, amounts, and the result. The headline curve in [attacks] is Bancor w=1/2 unless stated; the
conclusions hold at the recommended 12.5% to 25% handover (the cost is the same, the prize shrinks in proportion, [package §2]).

| Attack | Scenario | Result | What closes it |
|---|---|---|---|
| **Front-run the switch** | 20 backers of $1,000 (w=1/2). A backs $10,000 at pot value on the last notice day, sells on the curve after, with $20,000 of honest demand. | Front-running gets $3,390.87, less than buying on the curve first ($4,649.38); with no honest demand A is down $1,880.91 [attacks §1]. | Continuity (start at pot value). Notice length does not matter; a closed join door does not help. |
| **Force the switch with a bought vote** | 100 backers of $10,000 (pot $1,000,000), quorum 20%, 25% of honest holders vote no. A buys $242,610 on the day it proposes, votes yes, takes out when the vote closes. | A is out $6,512 (0.65% of the pot, 2.7% of the money parked); the switch hands the treasury $58,203 on a $500,000 pot at 12.5% for a $3,256 attack (18x), $232,812 at half the pot (72x) [rules §8F, package §2]. | Count only Shares held through the vote, for 30 days, not funded by the team (cost 5.66%); better, `AllOf(window, ...)`. |
| **Threshold gaming** | A "$1M raised" rule on a real $294,000 pot (30 x $10,000). F washes $100,000 in and out eight times the same day. | Cost $16,000 (the 2% fee); the switch fires on day 7 and creates a treasury of $144,955.32 at half the pot (9.1x) [attacks §2]. | Count the balance, never cumulative; age every deposit; even then prize beats cost until a 133 to 139-day hold. Better: do not use a dollar line. |
| **Fake an automatic sign** | Flat project, 20 backers of $1,000. One $10 deposit on day 40. | "Stable inflow, tolerance 2%" fires on day 41 for $0.21 against a $9,340 prize (44,521x). 80 fake backers of $55 fire "100 backers" for $122.03 (76x) [attacks §3b]. | Do not use signs. |
| **Wait out the notice and exit** | 19 backers of $1,000 plus one holder with 50% of the Shares. | On the first curve morning that holder gets 25.1% less at w=1/2 (12.6% at slope 1/2) than on the last notice day; a 5% holder loses 2.6%; a small backer next to a 50% holder loses 1.41% [attacks §5a]. | The notice is a last call for large holders; it is the reason it must be 30 days. |
| **Join in the notice** | B joins $20,000 on the last notice day at pot value and sells the first curve day with no demand. | B gets back 73.0% at w=1/2 (56.5% at w=1/3): taxed like everyone by the handover [attacks §5c]. | Nothing to close. |
| **Time income around the switch** | $20,000 of outside money arrives; where it goes decides who gets it. | One day before the switch: backers' reach $19,433.85; one day after into the reserve: $29,443.85; into the treasury: $9,443.85 (a 3x swing). An insider who backs $20,000 just before $20,000 lands earns $9,600 in Phase 1, $13,096.83 on the curve [attacks §5d, §5e]. | A fixed rule for where income goes, and streaming it over 7 days as the contract does (the model delivers it at once). |
| **Run on Phase 1** | 20 backers of $1,000 all take out in random order. | Everyone gets 1.000 [attacks §6a]. A run on day 40 with no cap empties the pot at once and freezes team spending at $769; a 10% a day cap leaves $9,958 after 5 days [attacks §6c]. | A cap buys time, not value. |
| **Run on the curve** | The same 20, after the switch. | First / median / last get 0.975 / 0.525 / 0.025 at w=1/2, 0.987 / 0.725 / 0.149 at w=2/3, 0.987 / 0.762 / 0.513 at slope 1/2 [attacks §6a]. | No setting removes the first-mover edge; an exit tribute lowers everyone equally; a daily cap helps only if a buyer arrives while the queue drains (last seller 0.463 against 0.025). Keep the handover small. |
| **Buy the discount, then wind down** | Price sits 20% under value; A buys $6,593.70 and waits five days. | A takes out $7,114.60 (+$520.90, 7.9%); profit turns positive at about 4.1% under value; stayers' value per Share falls from $0.010094 to $0.009891 [attacks §7c]. | This is the guard working as designed (arbitrage pulling the price back). The vote version is stopped by a quorum above the 18.4% A can buy. |
| **Treasury raid on an emptied curve** (not in the brief) | 10 backers of $1,000; 9 sell on the first curve day, or all 10 and a stranger buys $1. | The stranger gets $4,847.35 for $1.00 from the whole treasury ($4,846.37), by the automatic guard or a vote he wins alone; the last holder's $1,000 returns $4,894.83. A 30% margin does not stop it [attacks §7f]. A supply floor stops it but mutes the guard in bad years (25%: 7 of 48 caught; 10%: 27; 5%: 35; 2%: 40, Bancor w=7/8); a raider who buys $980 of Shares to pass a 2% floor takes $5,806 [guard §1, §2]. With the register rule the stranger gets $0.98 and 48 of 48 bad years are still caught [guard §1, §2]. The last holder still takes the treasury: that is the guard working as written, a design question (everyone who sold gave up their claim to it). | The register rule: the treasury goes only to Shares held at the last healthy daily reading (candidate; after the pilots). Not a supply floor. |
| **Snipe the wind-down notice** (not in the brief) | Guard announces a wind-down; price 20% under value; the curve is still open. | A buys $2,000 and gets $2,336.04 (+$336.04); $10,000 earns $352.83 [attacks §7g]. In the guard's own bad-news world +$429 (Bancor w=7/8) and +$513 (linear 1/4); with the register rule -$345 and -$152 [guard §3]. | Register rule, or close buying from the day the wind-down is announced: refused, profit 0. After the pilots. |
| **Kill switch on a thin outside market** (not in the brief) | The guard reads an outside price. A saboteur sells Shares into a thin pool to hold the price at 0.79 of value for 30 days while arbitrageurs with capital K buy under 0.95. | His cost is $3,918 (0.39% of the project's value) at pool depth $20,000 and K $20,000; $9,467 (0.95%) with more capital; $47,336 (4.7%) at depth $100,000 and K $500,000; $236,680 (24%) at depth $500,000 and K $2,000,000. Backers get value back, but the work stops and the treasury is handed out [guard §5]. | A minimum depth for the outside market, or a price averaged over the day; or read only the curve's own price (much weaker, see 5.4). After the pilots. |

**A founder who picks a very short or a very long window** [attacks §9]. Run of 14 of 20 backers on day 100, Bancor w=1/2 (a 50% handover): with a 7-day
window the 14 leavers got 0.678 of pot value and the project held $7,672 on day 365; with a 3,650-day window they got 1.000 and the
project held $4,081 (30% of its pot). A short window turns a run's loss onto the leavers and keeps the project alive; a long one lets
leavers take everything and starves the project (team spent $3,105). In the scenario tests a 365-day window fired into an
empty project in badnews and stops (nothing to switch) [rules §6]. Hence a floor and a ceiling, not "any amount of time".

**Attacks tried that found nothing.**
- Dust and rounding: 0 of 12,010 take-out cycles in Phase 1 and 0 of 20,000 curve cycles (5 curves x 4,000) returned more than was paid;
  a first join of 1 unit is refused, of 2 units mints and pays back 1 [attacks §8a to §8c].
- Donate to an empty pot to cheat the next joiner: the donor loses ($1: -$0.50; $1,000,000: -$97.98 against a $100 joiner who gets
  $195.98 back) [attacks §8d].
- The team washing $10,000 through a 50% entry tribute: out exactly the 2% fee, $200.00 [attacks §10a].
- A 40-backer dust run: nothing refused, nothing slipped [attacks §8e].
- The founder holds back all income until the curve is live (income to the treasury, window 30): it moves backers' result by -0.2 (growth), -0.7
  (growth_small), -1.9 (flat) and under 0.8 elsewhere; small because income is a share of the money held each day and only about two months of
  it can be held [package §7].

---

## 5. Curve and guard settings

### 5.1 The floor and the price of trading

100 equal backers of $10,000 (pot about $980,000) all take out on the same day, one after another. The last gets this share of their slice
[params §1]:

| Curve | Reserve / handover | 1st | 50th | 90th | 100th (the floor) | Treasury kept |
|---|---|---|---|---|---|---|
| Pot pricing (w=1) | 100% / 0% | 1.000 | 1.000 | 1.000 | 1.000 | $0 |
| Linear slope 1/4 | 88% / 12.5% | 0.999 | 0.876 | 0.776 | **0.751** | $122,500 |
| Bancor w=7/8 | 88% / 12.5% | 0.999 | 0.907 | 0.725 | 0.453 | $122,500 |
| Linear slope 1/2 | 75% / 25% | 0.998 | 0.752 | 0.552 | **0.502** | $245,000 |
| Bancor w=3/4 | 75% / 25% | 0.998 | 0.796 | 0.472 | 0.162 | $245,000 |
| Bancor w=1/2 | 50% / 50% | 0.995 | 0.505 | 0.105 | 0.005 | $490,000 |
| Bancor w=1/3 | 33% / 67% | 0.990 | 0.255 | 0.011 | 0.000 | $653,333 |

A linear curve has a real floor of about one minus the slope; a Bancor curve below w=1 has none. Cost of a trade over the Shares' worth,
2% fee included, linear slope 1/4 / Bancor w=7/8 [params §3]: $1,000 into a $1M pot 2.1% / 2.0%; $100,000 3.3% / 2.7%; in a $10M pot
$100,000 costs 2.2% / 2.1%. A $50,000 pot is thin: $10,000 costs 4.5% / 3.4% and $100,000 22.8% / 11.3%. A buy then an immediate sell loses
exactly the fee plus tributes plus exit tribute: 2.00%, 11.80% at a 10% entry tribute, 6.90% at a 5% exit tribute [params §4].

### 5.2 Linear or Bancor-style

At the same handover the two agree on trading cost to within a point or two [params §11]. Linear has the floor above and needs only a
square root in a contract; Bancor with w=3/4 needs a fourth root and w=7/8 an eighth. Against linear: its price rises faster as the
project grows (supply x10: price x5.50 against x2.15 for Bancor w=3/4) and less of it is backed (63% at supply x3, 55% at x10) [params §11].
**It also has a defect in the core model:** outside money paid in after the switch goes to the last seller. 10 backers of $1,000, then
$10,000 of income into the reserve: backers 1 to 9 get 0.96 down to 0.56 of what they paid in and the last gets 10.51; with income into
the treasury the last gets 0.51 [package §3]. In the scenario runs this makes the last-backer figure for linear unreadable (+20,035 points against no switch in
growth at slope 1/2) [rules §5]. So: linear needs a fixed rule that income goes to the treasury, or a re-based price; Bancor does not.
**Judgement:** Bancor w=7/8 with income to the reserve is the combination whose results hold up (package §4, §6). Linear slope 1/4 needs
income to the treasury or a re-based price, and with income to the treasury the switch costs backers (3.2). With income to the reserve a
linear curve also winds down a healthy project by mistake when the guard reads the curve's own price: with income of 0.10% of the money held a
day it fired on day 364, at 0.15% on day 241; Bancor w=7/8 never did, and neither did linear with income to the treasury [guard §4c]. The model
does not decide between the floor (0.751 linear against 0.453 Bancor) and the simpler maths; it does say that linear's floor comes with a rule
about income the owner may not want.

### 5.3 Entry and exit tribute, and the team's spend

- **Entry tribute f is what makes new money reachable by the team.** With f=0 a project whose Shares the market values at three times
  still has only its first treasury ($279,862 of reach on a $1M pot over a year); with f=10% the reach was $477,822 [params §9].
  It is paid by buyers (a late buyer's take-out falls: 0.83 against 0.98 in growth). **Judgement:** 0 to 10%.
- **A hard limit: f must not exceed 1 - w (Bancor) or slope/(1 + slope) at the start (linear: 20% at 1/4, 33% at 1/2)** if the guard reads the
  curve's price: above it the treasury grows faster than the reserve, price reads "under value", and a healthy project is wound down (f=40% and
  50% at w=3/4 wound a healthy growing project on day 209 and 277) [params §4, §9; attacks §7d]. **Derived.**
- **Exit tribute e:** 0 to 2%; it taxes leavers and slows a run. The guard's margin must be at least e, or a healthy project is wound down
  14 days after the market settles (e=5% fires at margins 0 and 2%, not at 5%) [attacks §7e].
- **Team spend on the treasury.** The same dollars a day as Phase 1 on day one needs 0.80% of the treasury a day at slope 1/4 and 0.40%
  at 1/2 [params §2]. A team that burns 1% a day is only partly stopped by the guard: wound down on day 101 to 103, $89,011 left of $243,179,
  the early backer gets 0.78 to 0.81 [params §12].

### 5.4 The guard

**False triggers.** The market price sits above or below value because of mood. Typical mood (5% a day) on a healthy project the market
values 16% above its holdings [params §5A]:

| Margin \ days | 7 | 14 | 30 | 60 |
|---|---|---|---|---|
| 0% | 72.5% | 22.6% | 0.8% | 0.0% |
| 10% | 9.5% | 0.6% | 0.0% | 0.0% |
| 20% | 0.0% | 0.0% | 0.0% | 0.0% |

(share of years the guard fires by mistake). With the market centred exactly on value, margin 0 fires in 99.6% of years at 14 days
and 68.3% at 30; wild mood (10% a day) with margin 20%, 30 days still fires in 3.6% of healthy years [params §5A]. On noisy honest years
in the attacks script margin 0 and 14 days fired in 98.5%, margin 10% and 14 days in 13%, margin 20% and 7 days in 0% [attacks §7b].
Ordinary net selling alone starts the clock at margin 0: after 5% of backers take out on w=1/2 the price is 0.9488 of value, and the
smallest margin that never fires equals the sell-off the project should survive (5.12% for 5%, 21.95% for 20%) [attacks §7a].

**Catching a bad project.** Exact ledger, linear slope 1/4, seed 1, guard margin 20% and 30 days against no guard (early backer's cash
as a multiple of what they paid in) [params §6]: bad news (price falls to 0.15 at once) wound down day 138, early 1.03 against 0.72;
idle team day 87, 1.04 against 0.72; hoarding team day 88, 1.05 against 0.72 (the treasury of $121,590 comes back); a team burning 1%
of the treasury a day day 91, 0.97 against 0.72. Over 8 seeds: 48 of 48 bad years caught and 0 of 16 healthy years wound down (growth, and a
25-day dip to 26% under value) on Bancor w=3/4 and on linear slope 1/2 [params §7], and the same on the recommended curves, Bancor w=7/8
and linear slope 1/4 (with a 10% entry tribute Bancor w=7/8 wound down 2 of 16 healthy years) [guard §1]. Median day after the switch:
bad news 130 to 131, idle team 80 to 83, hoarding 75 to 78, slow fade 130 to 184 [guard §1]. The 48 of 48 comes from scripted market
falls: it shows the guard reads a price, not that it can tell why the price fell. A guard that is **twitchy** costs real money: margin
10% and 14 days wound down the healthy project in the dip on day 114 and handed back $217,183 of treasury; the early backer got 0.96
instead of 1.11 [params §5b]. Nobody loses principal in a wind-down, since it pays value; what is lost is the market's premium and the
team's runway.

**Which price the guard reads.** All of the above reads an outside market price. That price must exist, be deep, and not be movable by one
person. With only the curve's own price (the pilots' case): a hoarding team that spends nothing, with nobody selling, is never wound down
(365 days, both curves), because the curve's price sits at value until someone sells; after a run on the first curve day (20 backers of
$50,000, 30-day window and notice) the guard fires only once 13 of 20 (linear 1/4) or 14 of 20 (Bancor w=7/8) have left, and those leavers
got 0.994 down to 0.844 of their slice (0.996 down to 0.852), with one fewer leaver it stays silent [guard §4]. So on the curve's own price it
is a much weaker fallback. Against an outside price, a saboteur can hold a thin market under the line (section 4, kill switch; [guard §5]).

**The treasury raid, and why a supply floor is not the answer.** After a run the Shares left over are worth (reserve + treasury) / Shares,
far above the curve price, so the guard pays the treasury to whoever is left, and a stranger who buys $1 on the emptied curve becomes the
whole claim (section 4). Counting guard days only while supply is at least a set share of its peak ends that raid at 5% or more (the raider's
own buying lifts the price over the line), but the supply in these worlds swings widely from day to day (arbitrageurs move up to a quarter of the
reserve a day), so the floor hides counting days long before the undefended guard fires (bad news: from day 103, guard on day 130) and the clock
never completes [guard §1]:

| Defence | Bad years caught of 48 (Bancor w=7/8 / linear 1/4) | Healthy years wound down of 16 | Stranger's $1 on an emptied curve | $5,000 raider in the bad-news world: profit (Bancor / linear) |
|---|---|---|---|---|
| None | 48 / 48 | 0 / 0 | takes $4,847.35 | +$331 / +$1,235 |
| Floor 25% of peak | 7 / 20 | 0 / 0 | $0 | no wind-down at all |
| Floor 10% of peak | 27 / 40 | 0 / 0 | $0 | no wind-down / +$1,235 |
| Floor 5% of peak | 35 / 40 | 0 / 0 | $0 | +$452 / +$1,235 |
| Floor 2% of peak | 40 / 48 | 0 / 0 | $0 (but $980 passes it and takes $5,806) | +$331 / +$1,235 |
| **Register rule** | **48 / 48** | **0 / 0** | **$0.98** | **-$1,369 / -$386** |

The register rule changes who is paid, not when the guard fires: the machine remembers who held what at the moment the curve starts and at
each daily reading at which the price was not under the line (frozen once a wind-down is announced); at a wind-down everyone gets their slice
of the reserve, and the treasury is shared only among Shares that were in the register (an account's claim is the smaller of its Shares now
and then). Shares bought after the price fell under the line get only the reserve, which is less than they paid. If nobody in the register is
left, the treasury stays with the team. It has the side effect that a buyer who rescues a falling price after the clock has started is not
rewarded with a treasury claim, so arbitrage into the wind-down is weaker than in the first version of this design. **A model result, tried
against the cases above only; an expert should attack it before a contract is derived from it. After the pilots.**

**A bank run on the curve and the guard.** After a panic of 30% of backers at w=3/4, a stayer who waits seven days for the wind-down gets
1.011 against 0.888 selling now; at 10% the very first seller beats waiting (0.998 against 0.992) [params §1]. A guard that the market believes puts a
floor under the price near value x (1 - margin). One it does not believe hands the treasury to whoever stays: in bad news at w=3/4 the
early backer takes out 2.46 of what they paid in against 0.97 when the market prices the wind-down in [params §8].

**Vote or automatic.** An automatic guard (G2) needs a price; a vote (G1, D=14, margin 10%, quorum 20%, yes above 60%) is about ten days
faster and wound down 1 of 16 healthy Bancor years, but it can be bought: an attacker needs 16.7% of all Shares if 3 in 10 holders
turn out, 37.6% at quorum 33% and yes above 66% with 6 in 10 out [params §12, §10]. **Judgement.** For the pilots: automatic.

**The value the guard compares with** includes the treasury, so a wind-down moves tribute from the late buyers who paid it to whoever
holds Shares that day. **Judgement for the expert:** compare with the reserve alone, or return the treasury to the buyers who funded it
[params §12].

### 5.5 Settings left to the owner and the expert, and why

- **Handover (12.5% to 25%)**: **judgement.** The model shows the cost of each step (section 3.1 and 5.1), not which is right.
- **The 30-day notice and the 30-day, 20% guard**: the notice length is **derived** from the monthly-checker case; the guard numbers are
  derived from a mood assumption (typical 5% a day, wild 10%) that an expert should calibrate against real small-cap Share markets.
- **A daily cap on take-outs on the curve**: with no buyer the payouts do not change (last seller 0.025) and it only buys time; with a
  buyer who arrives on day 3 the last seller gets 0.463 [attacks §6b]. **Judgement**; not recommended for the pilots.

---

## 6. What the model does not cover, and what building it would take

**Simplified exactly like this** (`ragequit_curve.py` header, and `contracts/pot/model/pot_ext.py` is the full model):
- **Team Shares, vesting, forfeits and the burn queue are dropped** (Shares the team holds, earned over time, given up when someone leaves
  early, and Shares waiting to be destroyed; see `JOIN-LEAVE-DESIGN.md`). The price is exactly (pot + 1 unit) / (Shares + 1e14 wei); the
  two-tier cash rule (paid-in first, surplus shared with Team Shares) changes nothing without them.
- **The allowance box is dropped.** The daily slice goes straight to "spent"; the contract's 7-day cap on the box and the draw step are
  not modelled, so "team can reach" is an upper bound on what a runner draws.
- **Tasks, locked money and exit notes are dropped.** A taken task would set money aside and a leaver would get a note for it.
- **Check-in rules are dropped** (rules that shut the door if the team stops checking in). The door does not shut after two time units without a check-in, and nobody can wind up after 26; the
  only wind-down is the guard.
- **Outside money arrives at once**; the contract streams it over 7 days. The model's join-around-a-payment trick (earns $9,600 on
  $20,000 in Phase 1, [attacks §5e]) is closed in the contract and must stay closed on the curve.
- **Time is whole days.** The model is day-stepped; the contract uses seconds.

**The crowd is simple.** 150 agents check weekly, buy when they believe a Share is worth at least 5% more than its price including fee,
and sell when they believe it is worth 5% less; beliefs follow a skewed bell curve (a few believe much more than most); the market path and the income of each scenario are fixed in
advance, not caused by the project. Agents **do not react to a switch notice** (nobody uses the last call because of it), so 3.2 is what
happens to backers who are not watching. Voters are holders who believe a Share is worth more than pot value, so votes always pass
when a vote can fire. Phase 2's team spend is calibrated so day-one dollars equal Phase 1's allowance. Demand on the curve is
exogenous: arbitrageurs supply whatever money the price path needs ($10,563,043 on a $1M project in one run), so "team reach" that depends on
growth depends on that assumption [params §9]. The outside market in the guard tests is a stand-in (a noisy mood around fundamentals
plus a simple automatic exchange pool, in which the two sides' product stays fixed, for the cost of holding a price down).

**Not modelled at all.** Real network behaviour: fees, delays, and the power of whoever orders transactions in a block to put theirs first (so
intra-block sandwiches on the curve are not tested; the front-run is tested at day resolution), a real outside market and its true depth
([guard §5] prices one stand-in), demand that responds to the price, how humans panic or coordinate, tax, and law. The crowd's
variants (belief spread, number of agents, the hurdle to trade) were not re-run for the window ranking; only leaving out one scenario at a
time was (3.2). The tie to the contract model `pot_ext.py` is exact only for the first join and an instant take-out; later steps are compared
within that model's own tolerance, so a contract built from this must re-check the vectors exactly. There are no
contract tests of the curve phase, because there is no curve contract.

**What the model's rules got wrong, found by the scripts (these are defects in the model, and would be defects in a contract copied from it):**

| Where | Defect | Source |
|---|---|---|
| Linear curve | Last seller takes all outside money paid in after the switch | [package §3] |
| `RaisedAndHeld(cumulative)` | "Held" is vacuous: crossed by a same-day in-and-out | [attacks §2] |
| `StableInflow`, `Runway` | Tolerance 0 can never fire in Phase 1; runway is constant | [attacks §3a] |
| Seasoning by account | A top-up of an old account inherits its age (a $10 deposit on day 0 plus $737,760 on day 31 counted in full); age every deposit | [attacks §2] |
| `VoteProcess` | A live or snapshot weight lets a holder borrow Shares for $0; quorum is a share of a tiny supply on an emptied curve | [attacks §4b, §7f] |
| Guard | No margin floor against ordinary selling; the treasury goes to whoever is left (the raid; a supply floor does not fix it, the register rule might); buying stays open in the wind-down notice (snipe) | [attacks §7a, §7f, §7g; guard §1 to §3] |
| Guard on the curve's own price | Never sees a hoard nobody sells against; fires only after about two thirds of backers have left; on a linear curve with income to the reserve it can wind down a healthy project | [guard §4] |
| `notice_days = 0` | The switch happens the same day: there is no last call | [params, core notes] |
| `Machine.arbitrage` | Ignores the fee and tributes and has no size limit (booked $100M on a $1M project); the scripts use their own fee-aware arbitrage | [params, core notes] |

**What building it would take (after the pilots; not estimated here).** A new treasury contract with four states (open, notice, curve,
wound) and separate reserve and treasury balances; the curve maths in integers (a square root for linear, a fourth or eighth root for
Bancor) with rounding that always favours those who stay, checked against this model's exact results the way `contracts/pot` is checked
against `pot_ext.py` (the vectors would come from here); a guard that reads a price (an outside price feed or the curve's own), with the
register rule (a record of who held what at the last healthy daily reading, frozen once a wind-down is announced), buying closed from the
announcement if wanted, and a wind-down snapshot (a record of who holds what at that moment); if a vote is wanted, a vote contract with held-through
weights and per-deposit age (storage the contract does not have today); income streaming and a fixed income route; platform-set bounds
on window, notice and handover; tests that check the money rules always hold and tests with random inputs; an independent audit; and new app screens that show what taking out would
pay in each phase.

**Questions for counsel (not legal advice).**
1. A curve is a price-setting market. Does moving a project from pot-value exits to a curve change how its Shares are classified, and
   does a platform fee on every curve trade (2%) plus a tribute to the team's treasury change it again?
2. Income reaching holders (to the reserve) is the nearest thing here to a revenue share, which the project's own line forbids; but
   Phase 1 already sends income to the pot, so the question exists today. Income to the treasury is cleaner but changes the result by
   about 52 points in growth and turns a mean of +12.8 into -8.5 at a 30-day window [package §6].
3. A guard-triggered wind-down pays holders at value out of money the team holds. Is that a distribution?
4. A backer vote to start the switch or the wind-down: is that "governance" in the project's own sense?

---

## 7. Settings table

Tag: D = derived from a script, S = design choice, J = judgement for the owner or expert. "Direction of risk" is what goes wrong if the
setting is pushed the wrong way.

| Setting | Suggested value or range | Who sets it | Direction of risk | Tag and source |
|---|---|---|---|---|
| Where income goes after the switch | To the reserve (as Phase 1 does with income), pending counsel | Platform, fixed rule | **Treasury: backers lose 8 to 10 points at any window (mean, Bancor w=7/8: -8.5 at 30 days against +12.8 with the reserve; growth -26 against +27) and never switching beats every window.** Reserve: income reaches holders (the revenue-share question) | D [package §6]; J (counsel) |
| Window length | Founder's choice between the platform's limits; plan on the maximum (90 days; 180 only as an explicit opt-in; never a year) | Founder, inside platform limits | Longer: worse results for backers with income to the reserve (Bancor w=7/8: +13.8 at 7 days to +0.9 at 365) and a premium given away (144% of raised in growth at 365); a founder is better off with a long one (reach 11% to 25%) | D [package §6, §4, rules §3] |
| Window platform limits | min 30 (judgement: the model prefers shorter), max 90 (180 opt-in) | Platform | A min too low makes a curve almost at once (7 days: leavers 0.678 in a run at a 50% handover); a max too high strands the project in Phase 1 (project keeps 30%) and is the founder's favourite | J [attacks §9, package §6] |
| Notice (last call) | 30 days (14 to 60) | Platform minimum | Too short: a monthly checker misses it (7 days reaches 23%). Too long: the allowance keeps draining the pot (2.96% in 30 days, 5.83% in 60) and the team waits | D [params §2] |
| Handover share of the pot | 12.5% (linear slope 1/4, Bancor w=7/8); 25% at most (slope 1/2, w=3/4) | Platform | Higher: forced-switch prize 18x to 72x its cost; worst run -7 (12.5%), -18 (25%) with a 90-day window and the package's 30-day notice, -37 at 50% (14-day notice); first/last backer spread widens | D effect [package §2, §4, rules §6]; number J |
| Curve shape | Bancor w=7/8 with income to the reserve | Platform | Linear: with income to the reserve the last seller takes the outside money and the curve-price guard can wind down a healthy project (day 364 at 0.10% income a day); with income to the treasury the switch costs backers. Bancor: floor 0.453 against 0.751 | J [params §1, package §3, guard §4c] |
| Curve start | Exactly the pot value per Share (continuity) | Platform, fixed | A start above or below pays a front-runner or a sniper: +$145.88 per $1,000 at 6/5 | D [attacks §1, demo §2] |
| Entry tribute f | 0 to 10%, never above 1 - w or slope/(1 + slope) | Founder inside a platform cap | Higher: more reach for the team, round trip costs 11.80% at 10%; above the limit the guard misfires (at 10% on Bancor w=7/8, near its 12.5% limit, 2 of 16 healthy years wound down) | D limit [params §4, §9; guard §1]; range J |
| Exit tribute e | 0 to 2% | Platform | Higher: slows a run but lowers everyone; the guard margin must be at least e | J [attacks §7e] |
| Team spend rate on treasury | Up to 0.80% a day (slope 1/4), 0.40% (slope 1/2) | Founder inside a cap | Higher: treasury burnt inside the guard's wait (1% a day: $89,011 left of $243,179) | D [params §2, §12] |
| Backer vote to start the switch | Off for the pilots; if on: window AND vote, or a held-through, 30-day-old, team-excluded weight | Platform bound; founder turns it on | Bought for 2.0% to 5.66% of money parked; prize 18x to 161x | D [attacks §4a] |
| Raised or backer-count or inflow signs | Not used | - | Cost to force $0.0001 to the 2% fee | D [rules §8] |
| Guard type | Automatic (G2) | Platform | A vote is faster but buyable at 16.7% of Shares with low turnout | J [params §10, §12] |
| **Where the guard's price comes from** | An outside market price that is deep and averaged over the day; the curve's own price only as a much weaker fallback | Platform | Outside, thin: held under the line for 0.4% to 24% of the project's value. Curve's own: never sees a hoard nobody sells against, fires after 13 to 14 of 20 backers have left | D [guard §4, §5]; depth and averaging J |
| Guard margin | 20% (10% with 60 days for more caution); at least the exit tribute | Platform | Lower: false triggers (0% margin: 98.5% of noisy years) | D [params §5, attacks §7b] |
| Guard days | 30 | Platform | Fewer: a 25-day dip winds a healthy project down | D [params §5b] |
| Who the guard pays the treasury to | The register rule: only Shares held at the last healthy daily reading (frozen once a wind-down is announced) | Platform | A supply floor instead mutes the guard (7 of 48 bad years caught at 25%); none: $1 takes the treasury ($4,847.35) and a sniper earns $429 | D [guard §1 to §3]; contract rule after the pilots |
| Close buying from the wind-down announcement | Optional with the register rule; yes without it | Platform | Open and no register rule: +$336.04 on $2,000 | D [attacks §7g]; after the pilots |
| What the guard compares with | Reserve plus treasury (today); expert to decide on reserve alone | Owner and expert | A wind-down moves tribute from late buyers to holders on the day | J [params §12] |
| Daily cap on take-outs | None | Platform | A cap buys time only; last seller 0.463 only if a buyer arrives | J [attacks §6b] |
| Platform fee | 2% on money in (as today) | Platform | A round trip on the curve costs 2.00% + f + e | D [params §4] |

---

## Files, and how to regenerate everything

All from the repository root, `python3 -I`, Python 3 standard library only, deterministic (seeded). Running a script twice gives
byte-identical output files: run times go to the error stream, not to the saved files. The committed outputs were made with Python 3.15.2
on a 10-core Mac; other Python versions were not tried (seeded `random` has changed between versions before). Small files (the largest
output is 117 KB). Wall-clock times below are on 10 cores. Three scripts run in parallel and need real CPU: 347 CPU-seconds for the rules
script, 323 for the package and 240 for the guard-defences script, so they take about 90, 80 and 60 seconds on 4 cores and about 3 minutes
each on 2 cores; the params script is a single process (52 seconds).

```
python3 -I docs/next-version/econ/ragequit_demo.py > docs/next-version/econ/output/ragequit_core_demo.txt                 # 0.04 s
python3 -I docs/next-version/econ/ragequit_switch_rules.py                  # 46 s     -> output/ragequit_switch_rules.txt (writes itself)
python3 -I docs/next-version/econ/ragequit_attacks.py > docs/next-version/econ/output/ragequit_attacks.txt                # 2.3 s
python3 -I docs/next-version/econ/ragequit_params.py  > docs/next-version/econ/output/ragequit_params.txt                 # 52 s
python3 -I docs/next-version/econ/ragequit_package.py                       # 43 s     -> output/ragequit_package.txt (writes itself)
python3 -I docs/next-version/econ/ragequit_guard_defences.py                # 33 s     -> output/ragequit_guard_defences.txt (writes itself)
python3 -I docs/next-version/econ/test_ragequit_curve.py -v                 # 71 tests, 2.4 s
python3 -I docs/next-version/econ/test_ragequit_switch_rules.py -v          # 18 tests, 7.5 s
python3 -I docs/next-version/econ/test_ragequit_package.py -v               # 17 tests, 12 s
python3 -I docs/next-version/econ/test_ragequit_guard_defences.py -v        # 15 tests, 0.5 s
```

| File | What it is |
|---|---|
| `ragequit_curve.py` | The exact model: whole-number money (dollars in millionths, Shares in wei, the smallest unit of an Ethereum-style token), no floats in the ledger, day-stepped; conservation checked after every action. Header lists what it drops. |
| `ragequit_demo.py` | 0.02-second demonstration: continuity, a jump at the switch, a bank run, a hoarding team and the guard. |
| `ragequit_switch_rules.py` | The crowd, seven scenarios, 37 rules, the scorecard and the cost of faking each trigger. Each rule is watched on one shared Phase 1 history and the world forked on its fire day (the fork equals a from-scratch run, tested). |
| `ragequit_attacks.py` | Front-run, threshold gaming, fake signs, vote buying, the notice and its cliff, bank runs, the guard (and two attacks not in the brief), dust, the founder's window. Defences the core has no hook for are built in this file and labelled. |
| `ragequit_params.py` | The floor, team reach, price impact, tribute limits, the guard on a seeded market and on the exact ledger, vote buying to wind down, Bancor against linear. |
| `ragequit_package.py` | The recommended package end to end: the worked example, the forced-switch prize at 12.5% and 25%, the linear defect, windows of 7 to 365 days on four curves, the notice sweep, the income route (both routes, full sweep, half-weight score, the founder's reach) and an income-deferral attack. |
| `ragequit_guard_defences.py` | The guard's test world with each defence on (supply floors, the register rule): bad years caught, healthy years wound down, the treasury raid, a raider and a sniper inside the bad-news world, the guard on the curve's own price, and the price of a kill switch on a thin outside market. |
| `test_*.py` | 121 tests in all. Each binds a number to the production path (fork equals scratch; package equals the rules script's variant; the defence machine equals the core when unarmed), and the refusal, limit, rounding and guard-margin rules each have a copy with the rule removed that must fail. |
