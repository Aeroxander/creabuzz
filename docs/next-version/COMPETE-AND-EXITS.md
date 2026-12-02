# Compete and exits: Fomo, MetaDAO, and how a project gets sold

Written 2026-12-01 for the owner. Five strategies were drafted (Sonnet 5.5, high effort) and each was attacked on law, market and money (Fable 5.2, high effort). All five came back "wounded". This page keeps what survived the attacks and drops what did not. It is not legal or tax advice. **LAWYER** marks every place where counsel must confirm.

Words: people who hold a project's Shares have **Shares** or **onchain ownership**. Nothing here says a holder owns the IP.

Marks:
- **[S#]** is a source in the last section, with a URL and a date.
- **[repo]** is a file in this tree (`creabuzz-v6.5`, branch `lite-plus`), read only.
- **UNVERIFIED** means no one could confirm it from a source they opened.
- **[assumption]** is a number I chose. **[derived]** is my arithmetic on sourced numbers.
- The shared web-search budget was used up. I opened three pages myself today (Acquire.com pricing [S1], MetaDAO's news list [S20], DefiLlama fees for Fomo [S11]). Everything else comes from earlier runs, which opened their pages on 2026-12-01 unless a date says otherwise.
- **Corrected 2026-12-01** after a fact check and a re-read of the repo. Changed: the Fomo and Pump.fun claim, the ZKFG case, the year-6 range, the founder's share in the worked example, the burn promise, the sale-terms guards, the plan's timing, and the new sections 2 (hybrid) and 8 (keep, hide, park). Claims that could not be re-checked now say UNVERIFIED.

---

## 0. Owner decisions, 2026-12-01 (after reading this page)

These override the picks below where they differ. Not yet designed or built.

1. **The platform takes a stake.** About 1% of each project is the starting point. Open: a one-off grant or a share of every new mint (which keeps it at 1%); whether it is earned for services; the counsel questions in section 9.6.
2. **No CREATE pairing for now.** Pricing projects in CREATE, as Virtuals prices agent tokens in VIRTUAL, ties every project to one token both ways. Open: CREATE could instead be a claim on the basket of platform stakes (an index). Counsel first.
3. **The founder split is set by each founder, with a recommended range** shown at Start and on the project page. The kit's fixed one-third cap (D79) must become a setting.
4. **Rival MetaDAO, not supply it.** This reverses this page's "park the pot": a raise for small projects is in scope, so the pot needs one client and an audit.
5. **No cash budget.** The pilot cannot pay helpers in cash. A few startups want to join and are the first cohort, in place of the 60 hand-recruited projects in section 12.

---

## 1. The short answer

1. **Better than both at once: no, not today, and not on every measure.** Fomo wins on trading, polish and reach. MetaDAO wins on money raised, brand and legal wrapper. We win nothing on those. Two built things already differ (a public record of kept and missed promises; a personal take-out any day), but both have limits and neither was chosen as the unique thing (section 2).
2. **Better on one question: yes, possibly.** What happens to the people who helped a small project when it is sold or its team is hired? No platform has a tested answer. I found no MetaDAO sale to an outside buyer, only an insider take-private (ZKFG, June 2026), but the search was narrow [S20]. Fomo has no projects at all. Backers do not yet choose on sale terms: 227 wallets put $7.9M behind a raise where the team holds 87.1% and no sale rule exists (MetaDAO research, [S19], UNVERIFIED beyond the $7.9M).
3. **Unique: only after a sale closes.** The thing we can build is a work record where every accepted piece has a signed owner on paper from day one, so a project is sale-ready as a side effect. A rival can copy the screens in weeks. It cannot copy a count of closed sales that paid helpers. We have zero such sales.
4. **Compete with Fomo: no.** Take its first-minute bar. Its feed mechanic does not transfer at our size (section 4). It is not a likely buyer: its one deal was $17M for its own vendor's IP and three engineers on 31 Aug 2026 [S13], which says nothing about buying a $200,000 crowd-owned app.
5. **Compete with MetaDAO: partly.** We meet it at "small, vetted projects". It leads. Its only sale-like case is an insider take-private [S20], and Bedrock already ships a legal story for acquisitions [S22].
6. **$1B: no, on numbers I can source.** After the attacks, the honest range for year 6 is **$4M to $211M** of company value (Low $4M to $6M, Base $17M to $29M, Upside $127M to $211M). $1B needs a line we cannot source yet: outlier projects we hold a recorded stake in, or repeating income not tied to sales (section 6).
7. **The owner's thesis is half right.** Starting is cheap, raises are small or zero: yes. Exits are higher: no. They are more varied and mostly small (section 7).
8. **Exits are the proof, not the income.** In every corrected case, sale fees are 14% to 23% of income (section 6).
9. **Today the exit claim is empty.** No project has been sold, no contributor has assigned work, no contract pays sale money by a snapshot [repo]. Do not say "paid when it sells" in public until counsel signs the words and one sale has closed.
10. **Yes, under four conditions:** counsel says a lawful form of sale payout exists; helpers come back for a second task when paid partly in cash; one buyer's lawyer accepts the split; one real small sale closes and pays people other than the founder. The plan tests these in that order (section 12).
11. **The hybrid is a cost today, not an advantage.** The two halves are not assembled in one client, and the plan parks the capital half (section 2).
12. **This plan makes the product a rival of Acquire.com, Flippa and TrustMRR,** a field with no $1B company (section 11).

---

## 2. Where we stand today

All three are judged by what is verifiable on 2026-12-01.

| | **Creaton (live web app)** | **Fomo** | **MetaDAO** |
|---|---|---|---|
| What it is | A web app: Home timeline with votes, boards, rooms, a Work board, contributor projects that pay Shares for accepted work, a public record, an IP record. Contributor-only build live since 29 Nov 2026 per `LITE-PLUS.md` (not checked against the live site) [repo] | A social trading app: every trade is a public post with profit or loss; follow, alerts, leaderboards, clans [S12] | Three doors for raising money on Solana: a curated launchpad, an Apps Program for small consumer apps (from 4 Nov 2026), and Backable, an open door now moderated [S17] [S18] [S19] |
| People | No stranger has used it [repo: `vision-docs` point 14 via report] | About 3.2M to 3.6M registered, 1.5M monthly traders, about $32B volume. Company-reported, not checked [S9]. Onchain counts look lower [S12] | 2,407 backers on the open door by 5 Oct 2026 [S17]. One raise drew $7.9M for a $100,000 round (79 times over), but about 0.6% of a public commitment became tokens [S19] |
| Money | Play dollars. No contract audited or deployed outside a local chain or Sepolia [repo] | Raised about $94M; last round $75M at $550M (22 Jun 2026) [S10]. DefiLlama fees: $100.6M in the last year, $8.1M in the last 30 days [S11]. Revenue peaked at $32.5M in September and fell to $7.9M in November (report, DefiLlama) [S11] | $624.7M committed, $45.4M kept across 23 curated sales to 18 Sep 2026 [S16]. Protocol revenue about $0.5M a quarter (report, UNVERIFIED) |
| Best at | Honest plain words; the Work board; a record that reads without an account [repo, ui-audit] | First action: Apple login, Apple Pay from $5, one cash balance (DataWallet 15 Nov 2026, Privy; URLs not recorded, UNVERIFIED). Daily heartbeat [S12] | Money raised on vetted small raises (large wallets chasing a token with a known pop, section 7); a legal wrapper per project; real treasuries [S16] [S21] |
| What holders get when a project is sold or its team is hired | Nothing enforced. The IP record is a statement [repo] | Nothing. It sells no ownership in anything | Treasury cash back, or one insider take-private (ZKFG, June 2026: $0.15 a token, IP moved from the DAO's LLC to the founder's side; approved, payment UNVERIFIED). No holder paid from a sale to an outside buyer found [S20]. Its own docs say there is no legal document saying holders own anything [S21] |
| Polish | Tidy, calm. Upload exists for posts, avatars and headers, but sign-up and Start never ask for a picture. Project tabs start 990 to 2,411 px down. 19% of a phone screen is chrome. Nothing pulls a person back [repo, ui-audit] | Dark, phone-first, faces, share cards | One row per company, three numbers, a founder on video |
| Where we are behind | Everything above except honesty and the work layer | Reach, polish, daily pull, money | Money, brand, lawyers, a tested wrapper, vetting |

What each rival is weakest at, and where a gap really exists:
- **Fomo:** independent studies say 90% or more of its Solana wallets lost money [S12] (secondary). Its revenue fell 76% in two months [S11]. It has no work, no projects and no sale path.
- **MetaDAO:** decision markets are thin (median about 12 traders, one passed with 2) (report, Alea [S16]). Its protection is "get the treasury back", which is worth little on a $100,000 raise. A founder is an at-will contractor, so an acquihire is not covered (report, [S21]).
- **Not an empty field.** Bedrock (a legal company per project and a buyout rule) is live [S22]. Acquire.com and Flippa hold the buyers of small businesses [S1] [S4]. TrustMRR already shows verified revenue and "for sale" tags [S48]. The strategy drafts that said "nobody has a sale path" were wrong on this.

Live-site caveat: contributor projects that pay Shares need a chain, a node and an outside account service. The repo does not say whether the live server has them. If not, the live site has only quick-start projects with no Shares. Check this before the pilot relies on Shares [repo: app-features, LITE-PLUS.md].

### What is already different, and why it is not the unique thing

- **Kept and missed promises on a public record.** The audit says neither rival has it [repo: ui-audit]. Limit: as built the record can be back-dated (section 3), and a rival can copy it.
- **A personal take-out at pot value, any day, no vote.** The MetaDAO research says this fits raises under about $1M better than decision markets (8 traders released one project's $250,000; no URL, UNVERIFIED). Limits: unaudited, local chain only, in `app/` which the plan parks. MetaDAO still documents a Bid Wall (sell back at net asset value less 1%), used once (same research, UNVERIFIED).

### The hybrid, judged

The owner's word is "hybrid": talk plus capital in one product. Facts:
1. It is not assembled. The live `web/` has the timeline, boards and work but no pot. The pot is in `app/`, which has no boards, votes, Work board or IP record [repo: app-features, app-v7].
2. The one thing that makes it a hybrid is not on the first screen [ui-audit].
3. The landscape report's case for the hybrid was "the full life of a small project in one place", and it said each part alone has a graveyard. It also said the timeline and boards should carry project facts and "should not try to be a general social network", and the comps report rates the talk loop "weak" (no URL, UNVERIFIED).
4. This plan parks the capital half and reduces the social half to acceptance cards.

Verdict: **today the hybrid is a cost, not an advantage.** It doubles what must be built, and its payoff (a project's whole life in one place) needs a sale or a raise to show.

Not reviewed: `app/` (the phone-first pot app and v7's Council) was not screen-audited; all 231 screenshots are of `web/`. Verdicts for every large built part are in section 8.

---

## 3. The position

**One sentence.** Creaton is where a small project finds the few people who will help it, and where those people earn recorded Shares for accepted work, with a written rule for what happens if the project is sold (**LAWYER** on the last clause).

Not in that sentence: "and get paid when it is sold." That clause waits for counsel and for one real sale. The honest line for a project with a pot is: *if the team leaves, you can take out your part of what is left, and the code stays.* For the pilot's type (a no-raise contributor project) the treasury is empty, so "your part of what is left" is a part of nothing. "The code stays" is true only where the IP record names an open licence or a named entity; where the founder holds the IP personally, nothing keeps it. Say both on the page [repo: `docs/project-ip.md`, app-features §4].

**The first users (assumptions, to be recruited by hand).** The attacks showed that "builders with something nearly sellable" is the wrong first group: they can already list on Acquire.com for 8% [S1] and gain nothing from sharing the price. So two groups, for two different tests.

| Group | Count | Who | Why they come | Test they serve |
|---|---|---|---|---|
| A. Small teams already building together | 45 projects | Two to four people (hackathon teams, open-source maintainers, a builder and a designer) with no paper between them | A free split, a signed assignment and a leaving rule solve a problem they have this week | The work loop |
| B. Sellers with revenue | 15 projects | Founders with at least $1,000 a month who say they want to sell | A data room, a clean title pack, a buyer's lawyer who has read the terms | The exit |
| Helpers | about 300, admitted only as open requests allow | Designers, testers, writers, early-career builders, people who run labelled agents | Cash on each task, Shares as the record | Return rate |
| Buyers | 30 named | Indie acquirers and small funds that buy $20k to $500k products; not the big AI labs | One mock listing, shown before any code | Buyer tolerance |

Why not the big labs: the 67 repeat buyers in the AI market are venture-backed companies that find targets through customers and investors, and a price was disclosed in only 12 of 195 deals [S5]. Buyers of $50k to $500k products are individuals and small funds on Flippa (123,022 active buyers) and Acquire.com [S4] [S3].

**The one unique thing.** *Every project here is sale-ready by default, and the record shows it.* That means: each accepted piece of work carries the contributor's signed transfer or licence; Shares for work cannot be traded; the sale terms are fingerprinted in the existing IP record; and the data room is built from the public record with no extra work.

Honest limits:
- It is a time lead, not a technical one. At 60 projects it is a feature. Rivals ship features like this in weeks: Pump.fun rolled out a social trading feature on 7 Aug 2026 that Crypto Briefing called a direct response to Fomo [S14], and its Squads were spotted eleven days after Fomo's Clans [S12].
- **As built, the record can be forged.** Dates are the signer's own and the server does not stamp when it received a record, so a week can be back-dated. A founder can delete their own records. A solo founder may check their own work. Promises and their answers are the founder's alone. "A record cannot be backfilled" is false in the current code [repo: `leaderboard.ts` lines 7-15; critique]. First fix: stamp server receipt time on every record (section 8, item 0).
- GitHub already keeps a dated public history, and CLA tools already collect assignments at pull-request time [S43 note]. We import that history on day one; we do not claim to have invented it.
- It becomes an asset after about three closed sales with paid helpers and buyers who return. Until then it is a claim.

**What we do not say in public:** "better than Fomo and MetaDAO", "you own the IP", "you get paid when it is sold", "nobody has an exit path". The repo's own allowed claim is "may be stronger" [repo: vision docs, via report].

---

## 4. The flywheel

Two loops. The attacks showed the first draft had only the long one, and it turns about once in two and a half years (Flippa's average age at sale of an AI app) [S4].

### Short loop (target: one turn in 30 days)

1. **A small team starts a project** in about a minute and posts three requests, each with "Done means" and a stated reward in cash, Shares or "thanks only".
2. **A helper takes one.** Some requests are for users, not skills: "use it for a week and report", "be one of my first ten paying users", "test this build". Customers are the top problem for 32% of builders; hiring is 4% [S6]. Google even requires 12 testers for 14 days before a new developer account can publish [S49].
3. **Work is handed in. Someone other than the doer, not picked by the founder, accepts it** (the target; as built the founder names the panel and a solo founder may check their own work, section 8 item 7). The contributor signs the transfer or licence for that piece. Cash is paid from the cohort budget. Shares are awarded.
4. **The acceptance is announced.** First as one weekly email per followed project. A Home card (face, project, what, who confirmed, what was paid) only when volume can fill a stream. Fomo's feed runs on 151 million trades [S9]; the reader of an acceptance card must do hours of work for an unpriced reward; our own K2 (100 accepted items) is about one or two cards a day. So Fomo's mechanic does not transfer at this size (market critics).
5. **The project's record grows**: weeks posted, promises kept and missed, work accepted. It is public and reads without an account.
6. **More helpers and more founders come.** A returning helper with three accepted items is worth more than ten sign-ups.

### Long loop (years)

7. **A buyer reads a private data room** built from the record. An asset sale or a team hire happens.
8. **The sale pays people by the written rule.** A receipt is posted, with consent.
9. **Paid helpers and founders start or join the next project.** Buyers who closed once send the next target.

### What starts it from zero

Hand recruitment and a small funded cohort, not an open door. The open door failed elsewhere: on MetaDAO's open venue 12 of 95 raises funded [S17]. Superteam Earn works because sponsors with budgets post real work: about 281,000 talent members and about 2,860 sponsor sign-ups on 1 Dec 2026, about 98 per sponsor. These are sign-up counts, not active users, and "paying" sponsors is UNVERIFIED [S43]. Several contributor and DAO tools died or shrank: Coordinape, Tally (a voting tool), Gitcoin's tools, POAP (attendance badges) [S54]. So the first cash on tasks comes from a budget we fund, and we say so.

### What compounds

- Accepted work confirmed by someone other than the doer, tied to a person ("independently" is not enforced today). It does not reset in a down market.
- Returning founders and helpers.
- Closed sales: precedent, templates, buyers who return. Not yet.

### Where it stalls, most likely first

| Stall | Why | Early sign | Response |
|---|---|---|---|
| Shares are worth about nothing to a helper | At a 0.3% yearly sale rate, a 5% holder of a $200,000 project expects about $30 a year [derived]. On a test network Shares are worth exactly zero | Helpers do one task and leave | Cash on every task. Show "what a Share is worth today: probably nothing; here is the rule if it sells" |
| Nothing pulls people back | No email, no push; weekly rhythm only [repo] | Return rate under 25% | Email digest and web push before recruiting |
| Founders with good projects sell elsewhere | Acquire.com costs 8%; through a split the founder keeps less (section 5) | Founders list on Acquire and skip the terms | Make the title pack worth having alone; do not rely on lock-in |
| Wash work | Accounts are free; a founder and a friend can mint Shares; an agent makes "accepted work" for cents | Many items from one reviewer | Independent, paid reviewers; show who named the reviewer |
| Buyers refuse a crowd | Axelar, Tensor and Padre buyers paid the company and skipped holders [S28] [S29] [S30] | Buyer's lawyer asks to strip the split | One seller, one signer; Shares never appear in the deal paper |
| Counsel says no | Sale payout may make Shares a security (section 9) | Written view | Stop; section 12 |

---

## 5. Exits

### What is true before any design

1. **A buyer pays whoever holds title to what it wants, and whoever it wants to hire.** Where the valuable things sat in a company the token holders did not control, holders got nothing: Axelar [S28], Tensor and Vector [S29], Padre [S30]. Where holders were the seller and voted, they set the price: Stargate [S27].
2. **I found no case, in any system, where a small holder-owned project was sold to an outside buyer and holders were paid as of right.** Not at MetaDAO [S20], not at Bedrock [S22]. This path is unproven. That is the gap and the warning.
3. **No contract binds a buyer who is not a party.** Nothing onchain makes an outside buyer pay holders.
4. **Small sales are small.** The largest small-business marketplace closed about $200,000 a deal (5,000+ deals, $1B+, since 2019) [S2]. Flippa's first 14 "AI apps and tools" sales averaged $535,714 [S4]. Plan for $20,000 to $500,000. Base44 ($80M from Wix, about $25M of it staff retention) is the outlier [S24].

### Path 1: sell the assets (the workable one)

A sale of code, brand, domains, accounts and data. One seller signs. People money (jobs, retention) is separate and goes to the people.

**Who is the seller.** The founder's own ordinary company, formed the day sale terms are signed (not a holder-owned company). Three law critics converged on this: with no entity the founder is the seller, debtor and taxpayer in person, and US law treats copyright made by the seller's own effort as ordinary income, not a capital asset [S35] (**LAWYER**, **TAX**). A few hundred dollars a year for a Delaware LLC is one user's report (UNVERIFIED).

**The critics split.** Two other law critics said the opposite on who contributors assign to: it must be something the founder does not control alone (a project entity, an escrow or a trustee), because a chain of title that ends at the founder makes a sale easier for the founder, not safer for holders. This page uses the founder's company (level 1) and lists the cost as a limit. It also **reverses two recorded repo decisions**: no gate that blocks without an entity ("a gate would read as having vetted the project", D38) and no default legal wrapper (OAv2 4.8). Owner question 5. (The repo also rejected "an exit fee" meaning a fee on take-out; this page's fee is a **sale fee**.)

**The sale terms** (one page, plain words; counsel writes it once; the founder fills in a few numbers; fingerprinted in the IP record's new `exitTerms` slot [repo: `ip-record.ts`]):

1. **Seller of record** is the founder's company. Holders' claim is against it.
2. **Reserve price.** Founder-set, shown on the page. A sale to an unrelated buyer at or above it needs no vote. Below it, or to a related buyer, a majority of Shares not held by the founder must say yes, and any holder may match the price within 7 days. **This guard is empty at the start** (economics critic): the founder sets and can lower the reserve, a fresh buyer cannot be shown to be unrelated, and a match right deters rival bids. His fixes are not yet in the terms: a floor on the reserve, a resale clause that shares a quick resale gain, a yes vote for sales under a multiple of what the project raised or earned.
3. **Sale mandate.** Each holder accepts at join: the seller may sell at or above the reserve with no vote; the holder takes their share of the price as full payment and releases seller and buyer. (**LAWYER**: whether a click binds.)
4. **Door shut at the first written offer.** No new Shares to the founder or accounts tied to the founder. Shares minted in the 180 days before the offer share in that sale only if holders other than the founder approve. This closes the "dilute before the snapshot" hole.
5. **Buyer's statement of total payment.** The standard sale agreement has the buyer list everything it pays the seller and the seller's people for 24 months. This is how we try to stop "cheap IP, big consulting fee". It binds only a buyer who signs it (**LAWYER**).
6. **Late payments** (holdbacks, earn-outs) go to the closing list, never to whoever holds Shares later.
7. **Title follows the payout** (idea from the economics attack, not tested): each helper licenses work to the project on acceptance, and the full assignment completes when sale money reaches the payout list. A careful buyer then cannot get clean title without the split. Buyers dislike hold-up rights, and it does not reach domains, accounts or revenue. **LAWYER.**
8. **Disclosure after signing, not before.** The attacks showed a public 14-day window with a topping rule scares the buyers we want, and a buyer will not accept promises to non-parties. The market check is done before signing: a private data room plus a published reserve. No public "open to offers" tab (section 8).
9. **Pivot clause.** If the same team, code or brand carries on as a new project or token, it counts as a sale of the old one. ZKFG's team built a new, profitable product under a new token while first holders got a fixed $0.15 (MetaDAO research citing Solana Compass, 20 Jun 2026; not re-opened). **LAWYER.**
10. **A named holders' representative** with standing to enforce and to sign a release (three critics asked), and **a shared claims reserve** so the founder, who gives every promise to the buyer, is not worse off for sharing (two asked). Neither is built; the paying agent in step 2 below cannot enforce. **LAWYER.**

**How holders are paid, step by step** (the first version is paper plus a list):

1. The buyer signs a sale agreement with the seller's company.
2. The seller appoints a paying agent in the sale terms. A regulated escrow pays the seller; standard escrow instructions pay the seller, not a crowd [S42].
3. The agent computes the **closing list** from Shares at the door-shut date, after the 180-day look-back. The list is exported from the app. **Which ledger?** Contributor projects need a chain, and Shares on Sepolia are "test records" that "will not move to a real network automatically" [repo: `docs/sepolia-testnet.md`]. Paying real money from a testnet ledger needs counsel before the first sale.
4. Each payee gives a tax form and passes a name check. US backup withholding is 24% where there is no number [S50]. Minimum payout set so a $190 payment is not eaten by a $200 cost.
5. The agent pays by bank transfer or stablecoin. Order of payment: deal costs, the project's unpaid debts (accepted work not yet paid), then the list.
6. A "Sold" receipt posts only for escrowed closes, showing what share reached people other than the founder and whether the buyer is independent. Price and amounts appear only with consent. Receipts where outsiders got under 20% of the price do not count in totals.

**Worked example** [derived, [assumption] inputs]. Sale $120,000. Deal costs $3,000. No platform fee in the pilot. $117,000 to the list. A helper holding 5% gets $5,850. A helper holding 0.5% gets $585. On Acquire.com alone the founder pays 8% and keeps $110,400 [S1]. The founder's share is capped by the built kit: it refuses founder Shares above one third of the first work budget (D79), so a founder holds **at most 25%** once that budget is awarded, and less after each later budget [repo: `ContributorKit.sol` lines 128-130]. At 25% the founder keeps **$29,250**, which is $81,150 less than on Acquire.com. At 67% (possible only while most of the budget is unawarded) the founder keeps $78,390, still $32,010 less. **The split costs the founder money unless the helpers lifted the price,** and at 25% the pull to route around the terms is much stronger than a 67% example shows. Either the kit cap must change or this plan must say it expects founders to route around it. The founder's starting Shares are not work-earned, so the "work-earned" legal frame does not cover them.

### Path 2: the team is hired (acquihire)

Be plain: **by default holders get close to nothing.** The buyer hires people and pays them. OpenAI took Convogo's three founders and no IP [S25]. Base44's buyer paid about a third as staff retention [S24]. Windsurf's investors got about half of $2.4B only because the **company** held stock and granted the licence [S23]. Inflection was paid $620M for a licence and $30M for a release of claims [S26]. Part-time helpers are not hired.

What a holder can honestly be promised:
1. **Take out your part of what is left, the same day.** Built in the contributor DAO and the pot [repo]. In a no-raise contributor project the treasury is empty, so this is a part of nothing (section 3).
2. **The contracts let unvested Team Shares burn** if the founder hands over or the project is wound down. Nothing forces either. The burn happens only if the founder offers the seat with `founderLeaves` set and the new runner takes it, both Pair signers announce a forfeit, or the project is wound down (by the runner, or after 26 time units with no check-in). `Vester.exitAll` covers only the founder's grants. A hired founder who keeps pressing the weekly check-in keeps vesting [repo: `Treasury.sol` 846-869, 715-722; `Vester.sol` 224]. Pot line only; it does not apply to the pilot, which has no Team Shares.
3. **The code stays**, or goes under a named open licence that takes effect if the team leaves (a "springing" licence). This is the one real lever: a buyer who wants the code exclusive must deal with the title holder. Untested (**LAWYER**). Caveat: the thesis says code is cheap to rebuild with AI, so a buyer who hires the team can rebuild it, and one critic said to drop the licence for closed-source projects.
4. **If the seller's company holds title and signs a licence or a release, what the buyer pays for it follows the sale terms.** That works only when a company, not a person, holds title. Without it, there is nobody who can grant the release.

Dropped: the "hire share" (a fixed 10% of the team's hire pay owed to holders). The legal attack found it weak (a share of someone's job pay looks like a penalty in places like California), taxed twice on the person, easy to dodge by moving pay into "market salary", and its worked example was wrong. If the founder or their new employer wants the project's assets, make it a related-party sale at a formula in the terms, voted by Shares not held by the founder.

Windsurf does not transfer to a pure person-level hire. Say that on the page.

### The wrapper ladder

| Level | What | Cost and speed | Use |
|---|---|---|---|
| 0 | No entity. Founder holds the IP personally | Free | Only a project with no money in it and nothing to sell. Holders have a promise from one person |
| 1 | **Founder's own ordinary company**, holds IP, domain, accounts, contracts | Hundreds of dollars a year (UNVERIFIED) | **Default from the day sale terms are signed.** Contributors assign or license to it |
| 2 | A for-profit entity formed for the project: Marshall Islands DAO LLC ($9,500 standard, from $3,000 under $250k, $2,000 to $5,000 a year, +$10,000 for 24 hours) [S41], or Delaware | 2% to 10% of a $100k to $500k sale [S41] | Deals above about $250,000, or if a buyer's lawyer insists |
| 3 | One shared parent with a cell per project (MetaDAO's Cayman setup) | Five figures (UNVERIFIED) | Not by default. It puts the platform in the middle of every sale; it may look like an issuer, manager or broker (**LAWYER**) |

Wrong tools: a Wyoming DUNA cannot pay holders (nonprofit). Forming an entity when the offer arrives is the worst time, for tax and for the buyer's lawyer (law attack).

### Two classes of Shares, never one right

- **Work-earned Shares.** Not transferable (the contributor kit already locks them [repo: `ContributorKit.sol`]; make the lock permanent for this path). The founder's starting Shares are not work-earned. The right is written as contingent pay owed by the seller's company if a sale closes, or as the contributor's price for assigning their own work. This is counsel's strongest position (preliminary) and may take Shares outside MiCA, which covers assets that "can be transferred" [S34] (**LAWYER**).
- **Bought Shares (the pot).** No sale-proceeds promise and no "paid $X per $100" cards until counsel has seen the pot and an exemption is final. The proposed US startup exemption is not final [S31].

### The pilot: "Exit pilot v0" (no new money contract)

1. **Dry run on the test network** with play dollars and a volunteer buyer. Measures screens, not the market.
2. **One real small sale** ($5,000 to $50,000) of a project with fewer than ten named contributors: the founder's company sells; an escrow pays the seller; a paying agent pays named people against tax forms. Each contributor is a seller of their own work, which is what a buyer's lawyer wants. Called a case study, not a flywheel. Counsel reads everything first.
3. **A pot sale only after** an outside audit, counsel's answers and a sale lock in the Treasury.

Contract changes for later, in order, each needing an audit: a sale lock in `Treasury` (the door cannot be enforced today: `setDoor` is the runner's switch); a snapshot or look-back list; vesting acceleration so a sale does not punish the team; a "sale note" for holders who leave during an offer; tranche claims for holdbacks. `Payouts.sol` credits by a running total at the moment of crediting, is flagged "for test networks", and has no snapshot [repo].

A trap found in the pot (not only in a sale): a holder who leaves before the unvested Team Shares burn gets paid on all of them. In the worked example the same backers would get $243,713 instead of $329,427 if they leave before the 7-day burn (report, hand calculation, no contract test). Two critics rejected a warning on the take-out sheet as "a thin answer to a 26% gap". The worse case: if the runner never winds down, the burn never happens, the team side keeps about $85,714 more [derived] and can still grant itself ungranted Team Shares. The fix the critics gave: wind down, wait for the burns, then pay; or pay by a look-back list and not through `addRevenue`.

### Honest limits (print them on the page)

- At level 0 holders have a promise from one person. A pseudonymous founder is bound in name only.
- Payment goes to the seller first. After that, "paid by rule" is the seller's signed promise plus a named agent, not a contract.
- Only a buyer who signs the standard statement is bound by it.
- A rival with a legal seller can copy all of this.
- Tax and identity checks slow payout. "Any holder takes out any day" and "identity check at payout" cannot both be absolute.
- AI-written code may have thin or no copyright [S39]. What is sold is the repo and history, brand, domains, accounts, data and know-how.
- At level 1 holders still have a promise from a company one person controls.
- **The founder is paid not to sell.** A project earning $150,000 a year pays the founder every year if kept and holders nothing; helpers are paid only on an event the founder gains by avoiding. One option the product's own legal line allows: a capped share of revenue for helpers through the existing Payouts module (test networks, behind a flag), which the "unless they contribute and earn one" exception permits. Not in this plan's lines. **LAWYER**; owner question 10.
- Germany: copyright cannot be assigned, only licensed [S38]. Say which one each contributor gave. A German author paid strikingly little against later proceeds can demand more, the buyer is directly liable, and it cannot be waived in advance (UrhG s.32a) [S38]. A helper paid a few hundred dollars leaves a claim the buyer inherits. **LAWYER.**

---

## 6. How the platform makes money, and the path to $1B

### What $1B needs

At late-2026 public prices, $1B that holds needs about $333M of yearly income at 3 times, $200M at 5 times, $100M at 10 times (comps report). Comparables: Pump.fun about 2 to 5 times, Upwork 1.3 times, Reddit 6 times (comps report; no URL, UNVERIFIED). A paper $1B in a hot market is easier: Fomo's June round was about 27 times trailing fees [S11]. It does not hold. I use 3 to 5 times.

The two rivals' own values: Fomo $550M at the June round [S10], with revenue down 76% since [S11]; MetaDAO's token about $57M on about $2.1M of yearly income (comps report; no URL, UNVERIFIED). Neither is worth $1B. Talk alone would reach $1B at about 7M daily visitors at Reddit's price (comps report, UNVERIFIED). I do not count it: reach and daily pull are where we are furthest behind (section 10).

### The lines

| Line | Rate | State |
|---|---|---|
| Closing pack, paid by the seller | $500 to $1,000 a sale, flat | Later. Nothing before the first sale |
| Sale fee | 3% of the asset price | Only after counsel. Acquire.com charges 8% under $250k, 7% to $1M, 6% above, escrow free [S1]. The attacks said: no fee on the first sales, no rate card before one sale closes |
| Fee on money joining a pot | 2% | Parked with the pot |
| Fee on cash paid for accepted work | 5% | Shrinks as AI makes work cheap |
| Paid tier for the workspace | $25 a month | Small, repeats |
| Platform stake in each project | 2% to 3% of Shares | **Not counted.** Fund, broker and "work-earned" questions (**LAWYER**); dilutes with later awards |
| Trading fee | none | Trading fees vanished for Believe, Zora, Virtuals and Clanker (comps report; no URL, UNVERIFIED) |
| Platform token | none | Launchpad tokens are 77% to 99% below highs (comps report; no URL, UNVERIFIED) |

Pick one role with counsel: a marketplace (fee from the seller, no Shares) or an accelerator (Shares, no brokerage fee). Not both.

### Three cases, year 6 (all [assumption]; arithmetic checked)

| | Low | Base | Upside |
|---|---|---|---|
| Active projects (one accepted item in 90 days) | 10,000 | 40,000 | 120,000 |
| Sale rate a year | 0.3% | 0.3% | 1% |
| Sales a year | 30 | 120 | 1,200 |
| Average price | $200k | $200k | $250k |
| Sale volume | $6M | $24M | $300M |
| Sale fee (3%) plus pack ($750) | $0.2M | $0.8M | $9.9M |
| Money into pots (share of projects x size) | $20M | $120M | $720M |
| Fee on pots (2%) | $0.4M | $2.4M | $14.4M |
| Cash work through platform | $10M | $40M | $300M |
| Fee on work (5%) | $0.5M | $2.0M | $15M |
| Paid tier ($300 a year; 4%, 5%, 8% of active) | $0.1M | $0.6M | $2.9M |
| **Income** | **$1.2M** | **$5.8M** | **$42.2M** |
| Value at 3x to 5x | **$4M to $6M** | **$17M to $29M** | **$127M to $211M** |
| Sale lines as share of income | 17% | 14% | 23% |

How to read it:
- **The sale rate is the number that matters, and it is the weakest.** The drafts used 2% to 4%. The critics bounded it at 0.1% to 0.6% from two sources: about one Acquire listing in three sells in a year, and about 10.7% of builders on the largest AI builder report any revenue [S46] [derived: 10.7% x one third, about 3.5%, before the price filter]. Upside uses 1%, which is above their range. No one has measured it. **UNVERIFIED.**
- **Even Upside needs 1,200 sales a year.** Acquire.com averages about 650 deals a year since 2019 (5,000+ over 7.7 years) [S2] [derived]. Venture-backed AI companies bought 195 AI startups in nine months of 2026 [S5]. AI acquihires were 322 in 2025 (PitchBook via SimpleClosure, secondary; no URL, UNVERIFIED). So Upside is about two Acquire.coms.
- **And it needs $720M into pots a year**, about 13 times MetaDAO's pace (about $46M in ten months) (report, [S16]). US regulated crowdfunding: the research disagrees. One report has $139.5M in H1 2026, about $280M a year (Crowdfund Insider, Sep 2026; no URL, UNVERIFIED); another says $0.4B to $0.5B. Range $0.3B to $0.5B a year.
- **77% to 86% of the table's income is not from sales, and 70% to 76% is the pot fee and the work fee** [derived], the two lines the thesis shrinks and this plan parks. The sale lines are the proof, not the income.
- **$1B** needs $200M of income at 5 times: about **4.7 times the Upside case**, or about 570,000 active projects at Upside rates [derived]. For scale, Stripe Atlas formed about 23,000 companies in 2025 [S52] (secondary). No fee line above gets there.
- **What could.** Three things not yet sourced: (a) a stake in outlier projects that survive and grow (at a 3% stake, $1B at face needs about $33B of project value [derived]); (b) a repeating line that grows with project count and does not depend on sales, such as taking payments from a project's own customers (untested idea from the economics attack; **LAWYER** whether it sits outside the "no revenue share" line); (c) a hot-market paper value. I count none of them.
- **Before any exit exists the income is near zero.** At 60 projects and a 0.3% sale rate, expected sales are about 0.2 a year [derived]. The first receipt will come from a project chosen because it wants to sell, not from the base rate.

### The weakest assumption

**That a meaningful share of small projects (0.3% to 1% a year) sell to outside buyers at about $200k to $250k, and that the sale pays the people who helped by the written rule.**

For: Fomo's $17M deal for its own vendor [S13]; Wix's Base44 [S24]; Stargate paid holders [S27]; AI acquihires doubled [report]. Against: a price was disclosed in 12 of 195 AI deals, which usually means little to announce [S5]; Flippa's AI sample is 14 sales in six months [S4]; median asking prices are about $190,000 at about 2 times revenue [S47] (secondary, UNVERIFIED on re-check); median solo revenue fell 23% in 2025 while the top tenth rose [S7]; and no case anywhere pays holders as of right.

**Second weakest:** that helpers work in volume for Shares and a little cash. **Third:** that the platform may lawfully hold a stake or take a sale fee.

---

## 7. The owner's thesis

> "Starting a project is so easy now with AI, less capital is needed, so people will raise a little and aim for higher exits."

| Part | Verdict | Evidence |
|---|---|---|
| Starting is easy | **Supported** | 61% of surveyed startups have mostly AI-written code [S6]. 63% of new Stripe Atlas C corps in Q2 2026 had no cofounder [S7] |
| Less capital is needed | **Supported** | Funding is the third problem (13%) behind customers (32%) and product-market fit (14%); hiring is 4% [S6]. The useful raise is about $25k to $250k. MetaDAO opened a $100,000 track on 4 Nov 2026 [S18] |
| People will raise a little | **Partly.** Many will raise nothing | Only a minority will raise at all. Vetted small raises were 79 to 127 times over while the open door funded 12 of 95 [S17] [S19]. That is not proof of demand for trusted small projects: in the 79-times raise 227 wallets committed $7.9M (average $34,900, largest $1.31M), and 77% of another raise came from wallets of $100,000 or more. Large wallets chased a liquid token with a known pop (MetaDAO research, [S19]; wallet counts UNVERIFIED). The pot offers no day-one market, so do not count backers in the first cohort |
| Aim for higher exits | **Not supported** | Median solo revenue fell 23% in 2025; the top tenth earns about 61 times the median [S7]. Typical asking price about $190,000 [S47] (UNVERIFIED on re-check). Exits will be more varied and mostly small. A small sale is still a good result when little was raised and little was given away |
| IP sale and acquihire are the two easiest legal paths | **Half right** | An asset sale is straightforward for a seller with title. An acquihire is easy for the buyer, and pays the team. Neither pays holders by default (section 5). On an IP sale, the thesis itself says code is cheap to rebuild with AI, so a buyer who hires the team can rebuild: the springing licence is weak for closed-source projects (**LAWYER**) |

What this means for the product:
- **The scarce thing is trusted projects, customers and working helpers, not capital.** Sell that.
- **Backing is a floor, not a return.** On the drafts' own numbers backers as a class get back 60 to 80 cents per dollar unless 26% to 28% of funded pots sell at about three times what they raised (economics attack, derived). Do not sell the pot on exits.
- **"Raise a little and aim higher" is the wrong promise.** The right one: start cheap, keep the record, and if it ends, end well and fairly. That is the exit's real value: it is the reason a helper or a small backer trusts a project with no brand.

---

## 8. Product changes, ranked

Ranked by how much they unblock the loop. The live client is `web/`; `app/` and `contracts/pot` hold the pot. **Run the pilot on `web/`** (it has the Work board, contributor projects, DAO votes, IP record and boards; `app/` has none of them) [repo, app-v7 report]. Two clients is the open question 4.

| # | Change | Exists today [repo] | Missing |
|---|---|---|---|
| 0 | **Stamp server receipt time on every record.** Cheap; the assignment timeline in item 2 depends on it | Dates are the signer's own (`leaderboard.ts`) | The server stamp; show it beside the signer's date |
| 1 | **Cash and a reward on every request.** A small cohort budget the founder can spend only on accepted work, plus Shares as the record. Request types for getting users | Work board (`work/ui/WorkPage.tsx`, `HelpRequestCard.tsx`); server tasks with "Done means" (`lib/tasks.ts`, `TaskRow.tsx`); chain claims (`WorkTab.tsx`, `FileClaimCard.tsx`) that can already ask to be paid from a work budget holding money (test networks; `scripts/web-paid-work-e2e.sh`) | A reward on server tasks and help requests (cards show a size, not a reward); a real-money payout path (and the ledger question in section 5); request types that bring users; one work item in the helper's eyes, not three task systems (server tasks, chain claims, the community task board) |
| 2 | **Assignment or licence on acceptance, on both task systems**, with the confirmer shown | IP record (`IpRecordCard.tsx`, `ip-record.ts`, pure and tested); `ContributionsTab`; `docs/project-ip.md` lists "each contributor accepts terms on claim" as not built; today's platform terms give a licence, not an assignment (`docs/policies/TERMS-DRAFT.md`) | The accept step; where law forbids assignment (Germany), an exclusive licence; counsel's templates; fingerprint per item |
| 3 | **Reach outside the tab:** email digest, then web push | Bell and in-tab alerts only. Relay `api/web_push.rs` exists; `app/` has a service worker and push | Email; push for `web/`. A precondition for recruiting, not a feature |
| 4 | **Turn on Shares from a quick-start project** when it has about three accepted items from two or more people; the IP card on every project; a line saying which company holds the IP | Quick start (`start/ui/QuickStartForm.tsx`, no chain). Contributor start (`ContributorStartPage.tsx`, five steps, needs a chain). `ContributorKit.sol`. IP card not shown on quick-start projects | A merged start; counted contribution converted to starting Shares by a public rule; permanent transfer lock; the seller company note |
| 5 | **A weekly email per followed project first; acceptance cards on Home only when event volume can fill them** (section 4) | Home timeline with votes (`SocialHomePage.tsx`); Updates feed with work-accepted events | The email; later cards with a face; default tab; one strip in place of four small blocks |
| 6 | **Sale terms and the closing list, run by hand.** Exit terms template, reserve, buyer's statement, door shut at offer, 180-day look-back, closing list export, receipt. A form and a spreadsheet are enough for the first five | `exitTerms` slot would join the IP record; DAO decisions (`DecisionsTab.tsx`); `Payouts.sol` (test networks only) | Everything about an offer. Build the screens only after three real offers. Follow the repo rule: model it as an event, not a new endpoint (`AGENTS.md`) |
| 7 | **Wash-work defences** shown on the record | Kit: the founder is barred from the panel and a claimant cannot judge their own claim (`ContributorKit.sol`). New-account limits are relay rules (D39). The founder still names the panel; reviewer pay is not built | "Reviewer named by the founder" label on every award; a rule against a solo founder checking their own work; outside paid checker; rate limit on the budget; agents' accepted work counted apart |
| 8 | **Private data room** (buyer account and an NDA click) and a public "Sale-ready" mark that says only how much of accepted work has a signed owner | Public scorecard (`scorecard/ui/ScorecardPage.tsx`), track record, contributions, holders card, IP record | The roll-up, asset list (repo, domain, brand, accounts), later verified revenue |
| 9 | **Fix the project page:** tabs under the header, no scroll reset, ownership bar, three numbers, a status chip ("Sale-ready", "Offer under review", "Sold") | `LaunchDetailPage.tsx`; ownership bar picture on Start step 4 | See UI list |
| 10 | **Import history** (GitHub commits and CLA signatures) so a project does not start at zero | Nothing | Importer; label imported items |
| 11 | **Agents as labelled contributors with a cap** per operator; Shares go to the operator | `agent_label.rs`, "Open to agents" filter, `buzz-cli` loops (`docs/agents/WORKER-LOOP.md`) | The rule for who receives an agent's Shares (owner question 8); cap; operator record |
| 12 | **Pot as an optional later step** for a project with a record. Park for the whole plan except to choose the client | Pot, take-out any day, allowance, tasks (`contracts/pot`, `app/`); a backing pool flag in `web/` | One client; a real network; an audit; counsel's view |

### What to cut, hide or not build

Hide from new users: the communities directory, wiki, community tasks in the sidebar, "Advanced: open a community on another server" (live in both builds), the "Payment wallet" box on every profile, "Score 15" with no meaning [repo, ui-audit]. Default (developer) build only, already hidden in the hosted contributor-only build: the "Repositories" button (wrapped in `raisesOffered()`) and the "Launchpad" back link (reads "Projects" there) [repo: `CommunityDirectoryPage.tsx` 306-322; ui-audit 4.3, 7]. Shrink "TEST VERSION" to a small tag (it also tells a stranger this is not real).

Keep off. Flags: backing pool, weekly market, court, remix bonds, payouts, bounties, forecasts, CREATE token. Developer build only (not flags): raise by auction, in-tab helper, org chart, budgets [repo].

**Verdict for every large built part** (my call; none was re-audited except as noted):

| Part | Verdict |
|---|---|
| Boards and their moderation | Keep as built; do not extend. They carry the talk loop |
| Rooms; communities directory; self-serve communities | Keep rooms. Hide the directory and self-serve creation. Rename "Communities" to "Rooms" and drop the upstream chat sidebar (ui-audit) |
| Messages; agent command line | Keep; no new work. The command line serves labelled agents (item 11) |
| Wiki | Hide |
| Passkey accounts | Keep, but fix sign-up (section 10, item 11) |
| DAO votes and take-out | Keep votes. Hide take-out in no-raise projects (empty treasury) |
| Scorecard and Discover | Keep; the buyer view builds on them |
| In `app/`: pot, holder room, seasons, Established badge, Council | Park for the whole plan except choosing the client (item 12). `app/` was not screen-audited |

Do not build:
- The price curve after the pot (a model only, not decided).
- The Council on v7. Parked.
- A platform token, trading fees, a shared Cayman parent.
- A treasury floor bid on the first projects. It buys receipts, not proof, invites projects built to be bought, and makes the platform a dealer. Spend the money as cash on tasks.
- A public "Open to offers" tab. It tells customers a product may be shut, and the early listers will be the stalled ones. TrustMRR hides sellers behind "Confidential Startup" for this reason [S48].
- The hire share, the public 14-day window with a topping rule, a matching pot for new projects.
- Merging `web/` and `app/` before the first sale.

One conflict to settle with counsel before launch: the product says "Buyers acquire ownership only... No dividends or revenue share, ever, unless they contribute and earn one" and tests in both clients (`web/` and `app/`) say it must never be hidden [repo: `widgets.tsx` 198; `OwnershipLine.tsx` 3]. The line is about buyers and carries an exception: work-earned holders are the exception. The conflict is with **bought** Shares if they were paid sale proceeds.

---

## 9. Law and tax, in one place (what shaped the design)

All are questions for counsel. Counsel has seen only terms and weekly-sales questions, as relayed in the repo. It has not seen the pot, a stake, a fee or sale proceeds.

1. **US securities.** A Share with a stated right to sale money is close to a "profit-sharing" certificate in the statute. The SEC's 17 Mar 2026 release keeps its airdrop relief for people who give no "money, goods, services or other consideration" [S32]. In 2018 tokens given for promotion were treated as sold because the issuer got value [S33]. Working for Shares is still an exchange. Counsel's preliminary view was that work-earned Shares are the strongest position and bought Shares the weakest, and that the facts cutting hardest are the resale market and the treasury exit right tied to others' work (repo, relayed). A rule 701-type exemption needs an entity and natural persons giving real services [S40].
2. **EU and UK.** Offering a crypto-asset to the public needs a legal person, and giving work is a non-monetary benefit, so it is not a free offer (MiCA Art. 4, ESMA rulebook; page URL for Art. 2 only [S34]). MiCA excludes assets that are financial instruments. A pooled pot with a manager can look like a collective scheme under UK FSMA s.235 (report, general). Keep pot sales out of the EU and UK until counsel answers.
3. **Partnership.** Two or more people carrying on a business for profit can be a partnership whether or not they intend it, and a person who receives a share of profits is presumed a partner [S36]. A court treated a DAO as a liable "person" in 2023 [S51]. The repo already warns of this.
4. **Tax.** Copyright made by the taxpayer's own effort is not a capital asset [S35]. Shares given for work may be taxed when they vest, with no cash [S35]. Backup withholding is 24% without a number [S50].
5. **Title.** A transfer of US copyright must be in writing and signed [S37]. A hash on a chain is not notice in the Copyright Office's sense. German authors cannot assign, only license [S38]. Output from prompts alone is not protected [S39].
6. **The platform's role.** A success fee for introducing buyers can be broker activity; a stake in many projects can raise fund questions; holding sale money can make it a money transmitter. It never holds sale money, but it does pay the cohort budget (section 12). Acquire.com says it is not a broker, and a separate brokerage entity is named in its terms (law attack, not re-opened).
7. **Workers.** Counsel deferred worker classification until real money. Real money starts in the cohort (section 12): the platform pays cash for accepted work and pays reviewers, so the deferral ends there. Counsel must answer before the Work board pays anything of value: who pays the cash and how, worker status of helpers and reviewers, tax forms, and (EU) platform-work rules. Shares for work may also mean employment-law duties in some countries.

---

## 10. UI changes, ranked

From the audit of 231 screenshots of `web/` and both rivals' public pages (`ui-audit` report); `app/` was not audited. Scores out of ten: first five seconds 5, visual quality 5, density 4, phone 5, reason to open daily 3. **Strengths to keep:** quick start in 8 presses and 4 fields; empty states 7/10; visitor to first action 7/10.

1. **A first screen that proves something.** One sentence ("Do real work for small projects. Get Shares when it is accepted." once counsel approves the words), two equal actions (**Find work**, **Start a project**), three live numbers (work accepted this week, people holding Shares, projects posting), three open requests with the reward on each card, a strip of recent acceptances with faces. Show names, not numbers, if a number is tiny. Nothing about raising money.
2. **Fix the project page.** Tabs directly under the header and kept in view; no jump to the top on a tab press; the founder's working blocks into one "This week" tab. Tabs start 990 px down for a visitor, about 2,000 for a founder and 2,411 on a phone today. Add an ownership bar ("You 25%, contributors up to 75%", as the Start step 4 picture shows), three numbers (weeks in a row, promises kept, people who earned Shares), and a status chip. The built kit caps the founder at 25% once the first budget is awarded (D79); if that rule changes, change the picture (section 5).
3. **Reward on every Work card**, a sort by reward, a "your open work" lane, and a "Needs you" line on Home.
4. **Faces and pictures.** Profile photo at sign-up in place of "About you", logo and cover at Start, link previews, share cards, acceptance cards with a face. No project page shows the product today.
5. **One navigation, one stream.** A bottom bar of five on a phone (Home, Projects, Work, Inbox, You); remove the top row of seven unlabelled icons; fix the wrong highlighted tab on Boards and Rooms; Home default is the mixed stream with acceptances in it; remove the 304 px empty band at 1440 px. Today 19% of a phone screen is chrome and a signed-in user sees zero posts on the first screen.
6. **You as a work and ownership page.** Shares held and accepted work first (today Shares are the last section and ask for a wallet), a "paid out" line later, one inbox of "needs you" and "news" with the action in the row.
7. **Say what a Share is worth today, in plain words, on every reward.** "Probably nothing today. Here is the rule if the project is sold." No per-$100 sale estimates before counsel (they read as a profit story, section 9).
8. **A buyer view per project**, behind a buyer account and an NDA click. It states the IP standing in the IP card's own derived words, which never claim more than the documents support.
9. **Loading and failure states.** One "Some of this page could not be loaded" bar in place of three or four lines; grey placeholders in place of "Loading..."; text above buttons under 480 px (the squeezed "waiting for your check" bar); no raw network error text appended to a sentence.
10. **Names, not addresses.** A server address used as a community's name, wallet addresses as people, "Launchpad" as a back link (default build only). **Review the existing dark theme with real pictures, then decide which theme to lead with.** It follows the system setting and has a switch in the profile menu [repo: `ThemeProvider.tsx`]; both rivals are dark by default.
11. **Sign-up.** Two creation buttons, no Apple or Google sign-in, a passkey tied to one browser, never tried on a real phone. This is the first-minute bar we say we take from Fomo (section 1).
12. **Smaller audit items.** Project cards (blur and an unexplained "0"); Rooms called "Communities" with the upstream chat sidebar.

---

## 11. What the critics still doubt

Do not skip this section. These points were not answered by the changes above.

1. **Nothing here is unique until a sale closes, and a rival can copy it in weeks.** MetaDAO, Bedrock, Pump.fun, Superteam, Lovable all have more money, brand or supply [S14] [S22] [S43]. A work record helps hygiene and speed; it creates no reason for a buyer to say yes. GitHub and CLA tools already do much of it for code.
2. **The founder is paid to go around the rule.** A $220,000 sale [derived, $3,000 deal costs]: sell on Acquire.com and keep $202,400 (92%). Sell under the terms and, at the kit's 25% cap, keep $54,250; at 67%, $145,390. At 25% the price must rise to about $813,000, 3.7 times, for the founder to break even. (The critic's own figures, $139,700 and $127,900, did not reproduce from stated inputs and are dropped.) Our fixes (title follows the payout, reserve, small fee) are untested and buyers dislike hold-up rights. The reserve guard is empty (section 5, term 2).
3. **Helpers are paid in something worth close to zero** and the cash market for helpers is deep: Superteam has about 281,000 talent sign-ups [S43]; Lovable says 800,000 people and agencies build for clients with it (market attack; no URL, UNVERIFIED); Replit's own bounties page redirects to a freelance marketplace (same, UNVERIFIED). Putting cash on tasks fixes demand but turns the pilot into a funded cohort program that must be paid for.
4. **The thesis undercuts the work loop.** If AI replaces helpers, founders need fewer of them. A designer, tester or translator does not fix distribution. Request types that get users are the answer, and they are untested.
5. **The sale payout may be a security** in the form we describe, and working for Shares still counts as a sale (section 9). The only mitigations are non-transferable Shares and framing it as contingent pay. Counsel has not seen either.
6. **A buyer's lawyer may strip the split.** The buyer pays the seller, not a crowd; sanctions rules do not excuse a payer who did not check. The release needs a signer, and holders are not parties.
7. **The acquihire half pays holders about nothing**, and the buyer-stock part of any team package often cannot be sold or transferred. The owner named acquihire as one of two paths; on the evidence it is mostly the team's path.
8. **Real assets sit outside the record.** Revenue, the payment account, the domain and social accounts sit with the founder, and AI-written code may have thin copyright [S39]. Signatures on code reach the part of the asset worth least.
9. **The flywheel is a line until a sale closes.** With 60 projects and a 0.3% yearly sale rate, the expected number of sales is 0.2 a year. The first receipt will be hand-picked, and a $585 receipt is an anti-advert.
10. **The kill criteria can be passed without learning.** Seeded agents, projects built to be bought, and offers that Flippa would have produced anyway all pass a naive test. Count only offers that would not have arrived without us.
11. **Rivals move on the money.** MetaDAO and its fund can buy or skim the best of our pilot with a $100,000 check; the work record leaves with the project. Bedrock and Acquire already hold the legal story and the buyers.
12. **One thing three attackers agree on:** no fee line reaches $1B at sourced exit sizes. The honest top is $127M to $211M in the Upside case.
13. **We would be a rival of Acquire.com, Flippa and TrustMRR,** a field with no $1B company. Backers today do not choose on sale terms (section 1, item 2), and Fomo's one deal was for its own vendor, which is no sign it would buy a crowd-owned app.
14. **Supply MetaDAO instead of rivalling it?** One market critic said "graduate to an Apps raise" may be worth more to a project for the next 12 months than an unaudited pot, and flagged the tension with the owner's wish to beat both. Owner question 9.
15. **The platform's stake is split.** Two market critics said decide the platform's holding before the first builder signs, or the pilot trains projects for someone else. The legal critics said the stake is the weakest line. This page picks "no stake" without settling the disagreement. Owner question 6.

### What was dropped, and why

| Dropped | From | Reason |
|---|---|---|
| The $1B table as printed ($1.0B to $1.4B at 6x) | exit-first, work-first, free | Counted 6 to 8 times; used a 2% to 4% sale rate; the corrected High cases were $340M to $630M |
| "Nobody has a sale path" | exit-first, free | Bedrock, MetaDAO's legal pack, Acquire.com and TrustMRR exist [S22] [S21] [S1] [S48] |
| "Paid at source by escrow" to unnamed wallets | exit-first | Standard escrow pays the seller [S42]; a buyer will not wire to unknown payees |
| Public 14-day Sale Window with topping rule and a 1% break fee | exit-design | Buyers do not run public auctions for small teams; gives their lawyer nothing |
| Floor bid from our own treasury | exit-first | Buys receipts, not proof |
| Platform stake counted in the money table | work-first, social-capital | Fund and broker questions; weakens the work-earned position |
| Entity formed when an offer arrives | exit-first, free | Worst time for tax and for the buyer's lawyer |
| Pot as the engine; matching money from income | social-capital, free | Backers lose money as a class at real sale sizes; matching is farmable (repo already rejected it) |
| "Better than Fomo and MetaDAO" in public copy | all | Not supported |

---

## 12. The plan, with kill criteria

Assumptions in the numbers are mine. State them to the owner before day 1. The earlier 90-day shape had three contradictions, fixed here: builders cannot sign in weeks 0 to 2 if counsel must answer first; the cohort cannot start before assignment-on-acceptance, rewards and email exist (a cohort first would create the title defect the plan means to fix); an imported sale through an existing marketplace is by definition an offer that would have arrived without us. The plan is now about 20 weeks; the kill review sits at the end of the cohort.

### Weeks 0 to 2: the gate and the no-code tests

- **Check the live server's chain, node and account-service settings** (section 2). Without them the pilot has no Shares.
- **Counsel, in writing, before any founder signs terms.** Questions: (1) can sale money be paid to non-transferable work-earned Shares, framed as contingent pay, in the target countries (US plus one of UK, Germany, Netherlands)? (2) the founder-company seller, the assignment or licence wording per country, the sale mandate, the paying agent; (3) tax on the founder, on contributors at vesting, and withholding; (4) the "no dividends or revenue share" line against sale payout; (5) the platform's role: fee or stake, not both; (6) the cash budget: who pays and how, worker status of helpers and reviewers, tax forms, EU platform-work rules; (7) which ledger a real closing list comes from. **If the answer is "security, no exemption fits", the pilot runs with the weaker "contingent pay" wording or does not run.**
- **Founder demand test.** Ask 30 builders cold for a signed **letter of intent**: they would sign terms that give at least 10% to outside helpers once counsel has approved them. Pass at 10 letters. Real terms are signed only after the gate.
- **Buyer tolerance test.** Show 30 micro-buyers one mock listing with the terms and the split. Ask: would you bid, and at what discount? Two weeks, no code.
- Start buyer conversations for group B in week 1.

### Weeks 0 to 6: build only what the loop needs

Product items 0, 1, 2, 3, 5 and 7, with email first. Five strangers through sign-up on a real phone before recruiting. No offer flow, no buyer board, no data room code until a letter of intent exists.

### Weeks 6 to 14: run the cohort (only after the build above)

45 teams and 15 sellers, hand-recruited. About 300 helpers admitted only as open requests allow (a waitlist is honest and creates pull). A cash budget of about $300 per project, about $18,000 in total [assumption; owner decides], spendable only on accepted work. Reviewers paid a small cash fee per check. Agents' accepted work counted apart and never counted toward a kill criterion.

### Weeks 10 to 16: one real small sale

One imported case: a project that already has several contributors and revenue, sold through an existing marketplace, with the split paid by a list the app produces (section 5 pilot step 2). **It is an offer that would have arrived without us, so it tests the payout list only and does not count toward the target below.** A case study, not a flywheel. Publish the receipt only with consent and only if people other than the founder received at least 20% of the price.

### Kill criteria (at the end of the cohort, week 14)

| # | Test | Stop if | Then |
|---|---|---|---|
| K1 | Founder demand | Fewer than 10 of 30 builders sign a letter of intent (week 2), or fewer than 10 sign real terms once counsel has approved them, for at least 10% to outside helpers | Drop "paid when sold". The product is a work and record platform, worth far less |
| K2 | Helper loop | Fewer than 100 accepted items by at least 40 distinct non-founder humans across at least 20 projects, with reviewers not named by the founder; or fewer than 30% of helpers whose first item was accepted in the first 4 cohort weeks do a second within 30 days | Stop work-first as the front door. Fix supply with cash or stop |
| K3 | Buyer tolerance | Fewer than half of 30 buyers would bid without a discount, or one real buyer's lawyer requires the split removed | Drop "paid by rule". Sale terms become a courtesy |
| K4 | Counsel | Written view that sale payout to Shares holders cannot be offered without registration or a licence | Hard stop for any real-money version; no mainnet |

Target, not a kill: at least **one closed small sale with a receipt by week 20**, other than the imported case above. Count only offers that would not have arrived without us. If none by week 20 despite offers, find out why before spending more.

Also read: return. If fewer than 25% of signed-up builders post a second weekly update unprompted, the loop is not running whatever the sale tests say.

---

## 13. Questions for the owner

1. **Is $1B the goal that decides, or is a business worth $17M to $211M (Base to Upside; Low is $4M to $6M) acceptable while we look for the outlier line?** On sourced numbers this plan does not reach $1B. If it must, say what line you will add (a stake in outliers, payments through projects, something else).
2. **Will you fund counsel before any public sale terms, and stop promising "paid when sold" if the answer is no?** Which countries first? And will you reconcile the "No dividends or revenue share, ever" line (it excepts holders who "contribute and earn one") with paying sale proceeds to bought Shares?
3. **Will you fund a small cash budget** (about $18,000 for 60 projects) so helpers are paid in cash as well as Shares? Without it the helper test is untestable.
4. **Which client carries the pilot?** My pick: `web/`, with the pot and the Council parked. The other view (the app-v7 report) is that `app/` is the better phone base and the IP record and DAO would have to be ported. Choosing wrong costs months.
5. **Will you accept, in the app and in writing, that holders have a contract claim against the founder's company and not title to the IP,** until a pilot shows buyers want more? And require a founder's own company from the day sale terms are signed? That **reverses D38 and OAv2 4.8**. The critics split: two wanted the assignee to be something the founder does not control alone.
6. **Platform role: a fee from the seller (marketplace) or Shares (accelerator)?** My pick for the first stretch: neither. No fee and no stake until one sale has closed and counsel has answered. Two market critics said decide the holding before the first builder signs; the legal critics called the stake the weakest line.
7. **Who are the 15 sellers with revenue and the 30 micro-buyers you can reach by name?** Without them the exit is not tested.
8. **May an agent's operator earn Shares for an agent's accepted work,** or are agents limited to help with no ownership? It decides how much of the Work board agents may fill and how human helpers feel.
9. **Supply MetaDAO or rival it?** "Graduate to an Apps raise" may be worth more for 12 months than an unaudited pot. It conflicts with your wish to beat both.
10. **Should helpers get a capped share of a project's revenue** through the Payouts module (test networks, behind a flag), so the founder is not paid only for never selling? **LAWYER.**
11. **Do you want the hybrid finished (pot in `web/`) or the social and work half first?** Today it is not assembled and the plan parks the capital half (section 2).
12. **Does the live server have a chain, a node and an account service set?** If not, the pilot has no Shares until it does.

---

## 14. Not verified, and where a lawyer must confirm

### Not verified

- Whether the live site's settings match `LITE-PLUS.md` (chain, node, account service, AI key, push, admin host). I did not open it.
- Any measured yearly sale rate for small AI-built projects. All rates here are assumptions.
- Fomo's users, volume and "monthly active traders": company-reported, and onchain counts look lower [S9] [S12]. The Fomo 90% to 94% loss figure is from a secondary study.
- **No MetaDAO sale to an outside buyer.** The news list [S20] holds only 10 items, the oldest 16 Sep 2026, so it cannot show that nothing happened in the 17 months before. Whether ZKFG's $0.15 buyout was paid (approved 20 Jun 2026, a 7-day escrow window) is UNVERIFIED. MetaDAO totals after 9 Nov 2026 are not checked.
- **CLARITY Act tally.** The cloture failure on 15 Sep 2026 is confirmed [S31]; the "49 to 50" count is not in the cited source and is UNVERIFIED.
- Superteam's count is sign-ups, and "paying" sponsors is UNVERIFIED [S43]. The BigIdeasDB median could not be opened on 1 Dec 2026 (HTTP 429) [S47]. Kickstarter totals are from April 2025 [source line].
- Without a URL or a primary source (comps and research reports): MetaDAO token value and yearly income; Reddit's 7M daily visitors to $1B; the 77% to 99% launchpad drop and the four vanished trading-fee lines; the 322 AI acquihires; the crowdfunding totals; Lovable's 800,000 builders; Replit's bounty redirect; the 227-wallet and 87.1% figures; the Bid Wall and the 8 traders' $250,000; DataWallet and Privy for Fomo's Apple login. Fomo's and Pump.fun's moves are as dated in [S12] and [S14].
- Bedrock: how many projects, any sale. TrustMRR: fees and closed deals. Whether Lovable, Replit or Bolt has a "sell this project" button.
- Whether any regulated escrow pays a contract address or many payees; paying-agent cost on a small deal; the cost of a Delaware LLC or a Cayman cell.
- The proposed startup exemption's final form and who it covers [S31].
- Whether Circle's Interop Labs deal closed, and the result of Across' vote (exits report).
- Acquire.com's own figures disagree: homepage "2,000+ sold, $500M+" against its blog "5,000+ deals, $1B+" [S2] [S3].
- The pot's behaviour in a sale: the numbers follow the formulas by hand. No contract test covers a sale, a join before a sale, or a sale without a wind-down.
- Lovable's 60 million projects, the Redwerk revenue share and the Stripe Atlas count are secondary.
- Not re-searched because the budget was used up: events after the research files were written.

### Needs a lawyer or a tax adviser

1. Is a right to sale proceeds on non-transferable work-earned Shares a security (US) or a financial instrument (EU)? Is "contingent pay" a safe frame? Does a changing group of holders have standing to enforce a founder's company's promise?
2. Does a click-through sale mandate, release and assignment bind a holder? Does a conditional assignment (title completes when money reaches the list) hold, and where?
3. Assignment wording by country; exclusive licence where assignment is not possible (Germany); the German claim for strikingly low pay (UrhG s.32a); AI-written code; agents as assignors.
4. Does a springing open licence work, and is it worth anything on closed-source code a buyer can rebuild?
5. Partnership status of holders; what the platform's role makes it (broker, issuer, manager, money transmitter); the Investment Company Act question for a stake; state business-broker licences.
6. Tax: the founder's company on sale; contributors at vesting; a founder who passes money to holders; paying agent withholding and forms; the Marshall Islands 3% gross revenue tax on a sale (UNVERIFIED).
7. Whether a buyer's statement of total payment is enforceable between private parties, and whether a related-party formula is a penalty.
8. Market abuse around an unannounced sale (Tensor ran over 500% in the week before its news [S29]).
9. Payment in buyer stock or a note: who may hold it for holders.
10. Employment and worker classification for people paid in Shares, and for helpers and reviewers paid cash by the platform.
11. The pivot clause (same team, new project or token); a holders' representative and a claims reserve.
12. A capped revenue share for work-earned holders through Payouts, against the "unless they contribute and earn one" line.
13. Paying real money from a testnet Shares ledger.

---

## 15. Sources

"Opened" means the page was read. [me] = opened by me on 2026-12-01. [run] = opened by an earlier research or attack run on 2026-12-01. [report] = taken from a research report in the working folder without re-opening. Secondary = a summary or another outlet. **No date recorded:** S1, S3, S6, S27, S28 (DL News part), S49; S33's date is from memory; S34's Art. 3 and Art. 4 URLs were not recorded; treat all of these as UNVERIFIED as to date.

**Market and rivals**
- **S1** Acquire.com seller pricing, 8% under $250k, 7% to $1M, 6% above; listing $25, $50, $100 a month; escrow free. https://acquire.com/seller-pricing/ (undated) [me]
- **S2** Acquire.com blog, 5,000+ deals and $1B+ since 2019, 2,200+ listings, AI businesses 10.5% of submissions. https://blog.acquire.com/business-acquisitions-2026-webinar/ (4 Sep 2026) [run]
- **S3** Acquire.com home, 500k+ buyers, 2,000+ sold, $500M+. https://acquire.com/ (undated) [run]
- **S4** Flippa H1 2026 report, 14 AI sales averaged $535,714, 123,022 active buyers, 43 days median to sell at $200k to $250k. https://flippa.com/blog/the-new-era-of-digital-ma-flippas-h1-2026-insights-report/ (24 Jul 2026) [run]
- **S5** Crunchbase News, 195 AI startups acquired by venture-backed AI companies to 29 Sep 2026, price disclosed in 12, 67 repeat buyers about 42%. https://news.crunchbase.com/ma/ai-startup-acquisitions-legal-healthcare-openai/ (6 Oct 2026) [run]
- **S6** Supabase, State of Startups 2026, customers 32%, product-market fit 14%, fundraising 13%, hiring 4%, 61% mostly AI-written code. https://supabase.com/state-of-startups [run]
- **S7** Stripe, 63% of Atlas C corps in Q2 2026 had no cofounder, median solo revenue fell 23% in 2025, top tenth about 61 times the median. https://stripe.com/blog/top-solo-founder-traits (28 May 2026) [run]
- **S9** Fomo company-reported users and volume. https://www.manilatimes.net/2026/11/04/tmt-newswire/globenewswire/fomo-reports-approximately-32-million-users-as-it-builds-a-broader-social-finance-platform/2461451 (4 Nov 2026); https://www.manilatimes.net/2026/11/12/tmt-newswire/globenewswire/fomo-surpasses-151m-trades-and-32b-in-trading-volume-highlighting-growth-in-social-trading-and-asset-discovery/2467778 (11 to 12 Nov 2026) [report]
- **S10** Fortune, Fomo Series B $75M at $550M. https://fortune.com/2026/06/22/fomo-series-b-fundraise-index-ventures-union-square-ventures/ (22 Jun 2026) [report]
- **S11** DefiLlama fees for Fomo: last year $100.6M, last 30 days $8.1M. https://api.llama.fi/summary/fees/fomo (2026-12-01) [me]. Monthly revenue figures ($32.5M in September, $14.1M in October, $7.9M in November; $94.0M last 12 months) are from the fomo report using DefiLlama's revenue series [report]. The 27 times trailing fees at the June round is from the comps report [report].
- **S12** Four Pillars, public profit and loss feed, clans, wallet losses; "pump.fun's version, Squads, was spotted eleven days after FOMO's" (Clans launched 10 Aug, so about 21 Aug; "spotted", not "shipped"). https://research.4pillars.io/en/research/the-dawn-of-public-pnl (9 Sep 2026) [report]. Yellow.com, 28 Aug 2026, for the 90% loss figure [report, secondary].
- **S13** AlleyWatch, Fomo buys Mobula's software and IP and hires three people for $17M. https://alleywatch.com/2026/08/fomo-acquisition-mobula-on-chain-data-crypto-trading-infrastructure-web3-price/ (31 Aug 2026) [report]
- **S14** Crypto Briefing: on 7 Aug 2026 Pump.fun "rolled out a new social trading feature, essentially a direct response to Fomo's growth". The page does not name the feature, call it a feed or a copy, or mention squads. https://cryptobriefing.com/fomo-pumpfun-solana-memecoin-competition/ (10 Aug 2026) [report]
- **S16** Alea Research, 624.7M committed, 45.4M kept, 23 curated sales, thin decision markets. https://alearesearch.substack.com/p/raise-in-public-spend-in-public (18 Sep 2026) [report]
- **S17** Solana Compass, Futardio renamed Backable, 12 of 95 raises funded, 2,407 backers. https://solanacompass.com/news/metadao-renames-futardio-as-backable-its-permissionless-fundraising-platform-on-solana (5 Oct 2026) [report]
- **S18** Solana Compass, Apps Program, 1609SAT $100,000 round. https://solanacompass.com/news/metadao-launches-apps-program-for-consumer-app-raises-starting-with-1609sats-100000-round (4 Nov 2026) [report]
- **S19** Solana Compass, 1609SAT closes 79 times oversubscribed with $7.9M committed. https://solanacompass.com/news/metadaos-1609sat-raise-closes-79x-oversubscribed-with-79m-committed-as-mori-finance-raise-opens (9 Nov 2026); Backable moderation, https://solanacompass.com/news/metadaos-backable-removes-percolator-raise-and-drops-permissionless-for-platform-moderation (9 Nov 2026) [report]
- **S20** Solana Compass, MetaDAO project page, opened 1 Dec 2026: the news list holds 10 items, the oldest 16 Sep 2026, so it cannot show that no sale happened earlier. https://solanacompass.com/projects/metadao [me]. ZKFG-008, 20 Jun 2026: "a structured take-private onchain". A group holding about 65% of the circulating float, filing with Zinc's founder, funded a buyout at $0.15 USDC a token through a 2-of-3 escrow (projected $450,000 to $585,000); "All intellectual property transfers from Turbine Cash DAO LLC" to Zinc's operator, who may wind the LLC down; the protocol keeps running. Approved, not yet paid at that date. https://solanacompass.com/news/metadaos-futarchy-just-executed-its-first-onchain-take-private-as-zkfg-008-passes [run]
- **S21** MetaDAO docs, "no legal document saying that tokenholders own anything", sale of key assets by the market. https://docs.metadao.fi/benefits/ownership-coins.md (2026-12-01) [run]
- **S22** Pine Analytics, Bedrock: a BVI company per project, a foundation, a buyout rule at 30%. https://pineanalytics.substack.com/p/what-is-bedrock-the-ownership-gap (27 Mar 2026) [run]
- **S43** Superteam Earn, a live counter: "Join 281,250+ others" (talent) and "Join 2,860+ others" (sponsors) on 2026-12-01; the sponsor pitch says 280,000+. Sign-up counts, not active or paying users. https://superteam.fun/earn/ [run]. CLA assistant, https://cla-assistant.io/ [run]
- **S46** Redwerk, 10.7% of surveyed Lovable users report revenue. https://redwerk.com/blog/vibe-coding-report/ (11 Aug 2026) [report, secondary]
- **S47** BigIdeasDB, median asking price about $190,000 at about 2 times revenue. https://bigideasdb.com/state-of-saas-valuations-2026 (2026) [report, secondary]. **UNVERIFIED on re-check 2026-12-01**: the page returned HTTP 429 on four tries. TrustMRR's front page showed for-sale listings at about 2.2 and 3.8 times revenue, the same range but not a median [S48].
- **S48** TrustMRR, verified revenue and "for sale" tags. https://trustmrr.com/ (2026-12-01) [run]
- **S49** Google Play Console help, closed test of 12 testers for 14 days. https://support.google.com/googleplay/android-developer/answer/14151465 [run]
- **S52** Stripe, Atlas startups in 2025. https://stripe.com/blog/stripe-atlas-startups-in-2025-year-in-review (18 Dec 2025) [report, secondary]
- **S54** Tally wind-down https://cointelegraph.com/news/tally-winds-down-citing-lack-of-viable-market-for-dao-tooling ; POAP shutdown https://www.theblock.co/news/ecosystems/2026-08-03-proof-of-attendance-protocol-is-shutting-down-after-5-years-410482 (3 Aug 2026) ; Gitcoin https://www.theblock.co/news/markets/2025-04-25-ethereum-public-goods-funding-protocol-gitcoin-winding-down-its-software-division-352055 (25 Apr 2025) [report]
- Comparables: Upwork 3Q26, https://www.sec.gov/Archives/edgar/data/1627475/000162747526000053/upwork3q26-pressrelease_3q.htm (2 Nov 2026); Kickstarter: $8.71B pledged, 277,302 funded projects as of April 2025 (about 20 months old; Wikipedia, secondary; Kickstarter's own stats page gives no current all-time total), https://en.wikipedia.org/wiki/Kickstarter [run, secondary]

**Exits and precedents**
- **S23** TechCrunch, Windsurf: investors got about half of Google's $2.4B. https://techcrunch.com/2025/08/01/more-details-emerge-on-how-windsurfs-vcs-and-founders-got-paid-from-the-google-deal (1 Aug 2025) [run]
- **S24** TechCrunch, Base44 sold to Wix for about $80M, about $25M staff retention. https://techcrunch.com/2025/06/18/6-month-old-solo-owned-vibe-coder-base44-sells-to-wix-for-80m-cash (18 Jun 2025) [run]
- **S25** TechCrunch, OpenAI hires Convogo's three founders, no IP. https://techcrunch.com/2026/01/08/openai-to-acquire-the-team-behind-executive-coaching-ai-tool-convogo (8 Jan 2026) [run]
- **S26** Walter Counsel, Inflection $620M licence and $30M release. https://waltercounsel.com/the-merger-that-wasnt-the-acquihire-playbook-and-the-antitrust-reckoning/ (22 Jun 2026) [run]
- **S27** The Block, Stargate holders voted and were paid. https://www.theblock.co/post/368040/stargate-dao-approves-layerzero-acquisition-despite-last-minute-interest-from-wormhole-axelar-and-across [report]
- **S28** Circle on Interop Labs, https://www.circle.com/blog/circle-signs-agreement-to-acquire-interop-labs-team-intellectual-property (15 Dec 2025); DL News on Axelar holders left out, https://www.dlnews.com/articles/defi/axelar-investors-cry-foul-as-circle-interop-labs-acquisition-cuts-out-axl-token/ [report]
- **S29** The Block, Tensor and Vector, token ran over 500% before the news. https://www.theblock.co/post/379964/coinbase-vector-fun-tensor-solana-everything-exchange-vision (21 Nov 2025) [report]
- **S30** DL News, Padre holders paid only after backlash. https://www.dlnews.com/articles/defi/pump-fun-placates-padre-tokenholders-with-airdrop-promise/ (28 Oct 2025) [report]

**Law and tax** (all [run]; secondary where marked)
- **S31** Proposed Regulation Crypto Assets, 91 FR 54510, startup exemption up to $5M over four years, proposed not final. https://www.federalregister.gov/documents/2026/08/21/2026-17183/regulation-crypto-assets (21 Aug 2026). CLARITY Act failed a Senate cloture vote on the motion to proceed on 15 Sep 2026 (60 votes needed; Collins, Hawley and Moran voted no with the Democrats); the DLA Piper article is dated 22 Sep 2026; the "49 to 50" tally is not in it and is UNVERIFIED. https://www.dlapiper.com/en/insights/publications/2026/09/senate-fails-to-advance-the-clarity-act
- **S32** Orrick on the SEC's 17 Mar 2026 interpretive release. https://www.orrick.com/en/insights/2026/04/sec-issues-interpretive-guidance-on-crypto-asset-classification (Apr 2026, secondary)
- **S33** SEC, Tomahawk Exploration, Release 33-10530. https://www.sec.gov/litigation/admin/2018/33-10530.pdf (14 Aug 2018; date from memory)
- **S34** ESMA rulebook, MiCA Art. 2(4). https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/mica/article-2-scope . Art. 3(1)(5) and Art. 4 on the same site (URLs not recorded)
- **S35** 26 U.S.C. 1221(a)(3) https://www.law.cornell.edu/uscode/text/26/1221 ; 67(h) https://www.law.cornell.edu/uscode/text/26/67 ; 83 https://www.law.cornell.edu/uscode/text/26/83
- **S36** 6 Del. C. 15-202. https://delcode.delaware.gov/title6/c015/sc02/index.html
- **S37** 17 U.S.C. 204(a) https://www.law.cornell.edu/uscode/text/17/204 ; 205 https://www.law.cornell.edu/uscode/text/17/205
- **S38** German copyright act, English text, s.29 and s.31. https://www.gesetze-im-internet.de/englisch_urhg/englisch_urhg.html
- **S39** US Copyright Office, AI report part 2 (29 Jan 2025). https://www.copyright.gov/newsnet/2025/1060.html
- **S40** 17 CFR 230.701. https://www.law.cornell.edu/cfr/text/17/230.701
- **S41** MIDAO pricing, $9,500 standard, from $3,000 under $250k, $2,000 to $5,000 a year, +$10,000 for 24 hours. https://www.midao.org/pricing (2026-12-01)
- **S42** Escrow.com fee calculator https://www.escrow.com/fee-calculator ; general escrow instructions (revised 19 Oct 2020) https://www.escrow.com/escrow-101/general-escrow-instructions
- **S50** IRS backup withholding, 24%. https://www.irs.gov/businesses/small-businesses-self-employed/backup-withholding (reviewed 10 Oct 2026)
- **S51** CFTC v. Ooki DAO. https://www.cftc.gov/PressRoom/PressReleases/8715-23 (8 Jun 2023)

**Repo files read** (`creabuzz-v6.5`, read only, by the research and attack runs): `docs/project-ip.md`, `docs/policies/TERMS-DRAFT.md`, `docs/policies/LAWYER-FEEDBACK-RESPONSE.md`, `docs/next-version/LITE-PLUS.md`, `MVP-V6-5.md`, `JOIN-LEAVE-DESIGN.md`, `HYBRID-DIRECTION.md`, `FUNDRAISING-MECHANISMS.md`, `contracts/src/Payouts.sol`, `contracts/src/ContributorKit.sol`, `contracts/pot/src/Treasury.sol`, `PotMath.sol`, `Vester.sol`, `web/src/features/launchpad/lib/ip-record.ts`, the Work, Start, Scorecard and Home feature folders, and the relay handlers `launch_update_authority.rs` and `agent_label.rs`. I did not open `/Volumes/ExternalSSD/Applications/creabuzz`.
