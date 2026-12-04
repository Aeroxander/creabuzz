# Creaton Business Plan

Status: draft for the founder, early team, advisors and angel investors.
Written 2026-12-03 from the lite-plus worktree (branch lite-plus, HEAD 3e4cc71e0); test evidence, push alerts, the hosted suite and the ruled-out money paths brought up to date at bc1d6b504 on 2026-12-05.
This plan is based on reading the repository and its documents. Nothing was built, run or tested for it.

Conventions used throughout:

- Paths are relative to `/Volumes/ExternalSSD/Applications/creabuzz-v6.5` unless shown as absolute.
- Three states are kept separate. **On** means reachable in the launch build as the repo describes it. **Built, off** means code exists but is hidden, flagged off, or not deployed. **Planned** means it exists only in documents.
- Numbers are tagged **[docs]** (stated in a repo document, source given) or **[assumption]** (a model input that the repo does not establish).

---

## 1. Summary

Creaton helps a small project state a goal, show its work in the open, and let anyone check whether it kept its promises. Backers and helpers can see the record. Shares, where they exist, follow the record. [docs: docs/v3-review/DIRECTION.md]

Today the product is a social app and a relay. The social app (`web/`) has a timeline, boards with moderation, rooms, direct messages, contributor-project pages and a five-lane work board. The Rust relay runs on Postgres, Redis and an S3-compatible bucket. Sign-up uses a passkey, no passkey, or a recovery key. The launch build of the web app sets `VITE_CONTRIBUTOR_ONLY=1`, which hides every raise. Investing and trading are off by default, each behind its own switch. A separate phone-first app (`app/`) carries a "pot" money model. Its contracts are deployed only on a local test chain. No money moves anywhere. No contract has an external audit. By the repo's own account, revenue is zero.

The business idea has three parts. The platform takes a stake of about 1% in each project. This was an owner decision on 1 December 2026, and its mechanism is not designed or built. The platform also takes fees, but the documents disagree on the fee schedule. Finally, the documents say that fees alone cannot reach the owner's 1 billion goal. Only the stake scales with outlier outcomes, and that is design-only. [docs: docs/next-version/COMPETE-AND-EXITS.md section 0 and 6; docs/next-version/STAKE-DESIGN.md]

The sequence is settled. Decided by the owner on 4 December 2026: the social web app (`web/`) launches first, then contributor projects without a raise, then an audited raise. This is the 19 October order; the 2 December MVP plan's pot-first order is superseded, and the pot stays a candidate for the raise stage. [docs: docs/v3-review/SOCIAL-MVP-ROADMAP-2026-10-19.md; docs/next-version/MVP-PLAN.md] The next 90 days should run a two-week pilot with three to five founders on the social web app and clear the safety gates (restore test, real-phone test, counsel, audit scope) before any money moves.

Correction to the brief: the figure of about 130 to 210 million dollars is not fee income in the documents. The documents give 127 to 211 million as company value at 3 to 5 times Upside income. Upside fee income is about 42.2 million a year. [docs: docs/next-version/COMPETE-AND-EXITS.md section 6]

---

## 2. Problem

- **Projects do not show whether they kept their promises.** The owner's direction is that a project states a goal, works in the open, and anyone can see whether it delivered. [docs: docs/v3-review/DIRECTION.md, 2026-11-10]
- **Backers cannot tell delivering projects from talking ones.** Supporters who want that distinction have no shared record to read. [docs: docs/v3-review/DIRECTION.md, "Who it is for"]
- **Small raises are unprotected.** The pitch in the repo is that a backer of a small project can take unpaid money back on any day, with no vote. The memo's own aim is "the speed of pump.fun and the anti-rug protection of MetaDAO", and it later says to drop "speed of pump.fun" from the pitch. [docs: docs/next-version/DIRECTION-REVIEW.md lines 6-8 and 247] A third-party figure cited there says 49.9% of 18,202 graduations in 1 to 28 August 2026 happened in the creation minute, and 1.8% graduate. These figures were not verified. [docs: docs/next-version/DIRECTION-REVIEW.md section 2]
- **Helpers want clear tasks and a record.** People, and later agents, want work they can see and be credited for. [docs: docs/v3-review/DIRECTION.md]
- **The owner's thesis is only partly supported.** Starting a project is easier with AI, and less capital is needed. The docs find that "aim for higher exits" is not supported. A cited source says median solo revenue fell 23% in 2025. [docs: docs/next-version/COMPETE-AND-EXITS.md section 7]
- **There is no evidence yet that anyone pays for this.** The repo has zero closed sales and no contributor has assigned work. [docs: docs/next-version/COMPETE-AND-EXITS.md section 0 item 9, section 5]

---

## 3. Solution: what Creaton is today

### 3.1 Real, and what is planned

The launch client is `web/`. Decided by the owner on 4 December 2026. `docs/next-version/LITE-PLUS.md` says the Docker target `runtime-web` serves `web/` and that creaton.io has run it since 29 November 2026 (not checked against the live site). The 2 December MVP plan had picked `app/`; it is now behind the decision. The default Docker target followed the same day: `runtime-web` (and so `runtime`) serves `web/`, and `runtime-creaton` serves `app/` only when asked for. [docs: Dockerfile, last stages; deploy/compose/compose.creaton.yml, `target:`; docs/next-version/MVP-PLAN.md]

| Capability | State | Where |
|---|---|---|
| Home timeline (Everyone, Following, Updates), votes, reposts, quotes, replies, photo uploads | On (web build) | web/src/features/social/ui/SocialHomePage.tsx; PostCard.tsx |
| Boards: lists, posts, rules, reports, moderator appointments, public moderation log | On (web build) | web/src/features/board/ui/BoardModeration.tsx; BoardModerationPanel.tsx |
| Messages (NIP-17), rooms, notifications, bookmarks, search, hashtags | On (web build) | web/src/app/routes/social.*.tsx; web/src/features/social/ui/SearchPage.tsx |
| Start a project (short form) and contributor-project form (What, Work, Reviewers, Shares, Review) | On (UI). Creating a contributor project also needs a chain and kit configured | web/src/features/start/ui/StartPage.tsx; web/src/features/launchpad/chain-config.ts:123-128 |
| Project pages with contextual tabs (Overview, Contributions, Decisions, Work, Discussion, Boards, Updates, Funds, Manage) | On, with some tabs shown only when used | web/src/features/launchpad/lib/launch-tabs.ts |
| Work board (Open, To accept, In progress, In review, Done) | On | web/src/features/work/lib/work-board.ts |
| Public scorecard at `/p/$slug` | On | web/src/app/routes/p.$slug.tsx |
| Sign-up: passkey, no passkey, recovery key | On | web/src/features/identity/ui/OnboardingDialog.tsx |
| Testnet tag on every non-mainnet build | On | web/src/app/TestnetTag.tsx |
| Light theme is the default; violet stays a setting (the owner asked for the old light gradient, 3 Dec 2026) | On | web/src/shared/theme/ThemeProvider.tsx:37 |
| Community directory; self-serve community creation | Directory on; self-serve Built, off unless the server enables it | web/src/features/communities/use-self-serve.ts; deploy/compose/README.md |
| Relay: NIP-29 groups, NIP-42 auth, Blossom media, git smart HTTP, `/buzz/v1` read state | On (`BUZZ_V1_ENABLED=true` in compose) | crates/buzz-relay/src/router.rs; deploy/compose/compose.creaton.yml |
| Public project reads | On in the example env | deploy/compose/.env.creaton.example:106 |
| Encrypted backups; Caddy TLS overlay | On as configuration. Restore not rehearsed | deploy/compose/backup.sh; deploy/compose/compose.caddy.yml |
| Abuse limits (boards per person per day, new-account caps, rate limits) | On | crates/buzz-relay/src/config.rs:508-530; crates/buzz-auth/src/rate_limit.rs |
| Raise, auction, CREATE, bounties, court, payouts, remix bonds, forecasts | Built, off (`raisesOffered()` is false in the contributor-only image; their VITE flags are empty in the image) | web/src/features/launchpad/lib/raises-offered.ts; Dockerfile:144-175 |
| Investing (backing on projects, Home cards, positions under You) | Built, off by default. On with `VITE_INVESTING=1` and a pool factory, or with `BUZZ_INVESTING=true` on the server, which wins in both directions with no rebuild. The contributor-only image does not block it. Live server setting not checked | web/src/features/launchpad/lib/investing-offered.ts; Dockerfile:144-175; deploy/compose/.env.creaton.example:158 |
| Trading (weekly market card) | Built, off by default. On with a market factory plus `VITE_TRADING_TRIAL=1`, or with the server setting. Does not depend on raises | web/src/features/launchpad/lib/trading-offered.ts; Dockerfile:199-201 |
| Pot money in `app/` (join, take out, allowance, two-signer Pair, task queue, vesting) | Built, off (needs `VITE_CREATON_CHAIN_ID` and `VITE_CREATON_LAUNCHER`). Contracts deployed only on local chain 31337 | contracts/pot/DEPLOYMENTS.md:3; app/src/lib/pot-network.ts |
| Passkey wallet sign-in (SIWE), client passkey account, server sponsor | Built, off | crates/buzz-evm-auth; deploy/compose/.env.creaton.example:124-149 |
| AI helpers and the founder's weekly draft | Built, off (needs LLM keys) | crates/buzz-relay/src/api/llm_gateway.rs; api/manager/mod.rs |
| Admin dashboard at `/admin` | Built, off (only in `runtime-web`, and only with `BUZZ_ADMIN_HOST`) | web/src/app/routes/admin.tsx; crates/buzz-relay/src/router.rs:300 |
| Browser error reporting | Built, off (web build only, needs `VITE_ERROR_REPORT_URL`). None in `app/` | web/src/shared/lib/error-report.ts; docs/error-reporting.md |
| Backing pool (investing) | Built, off, not deployed | contracts/src/BackingPool.sol; docs/v3-review/BACKING-POOL.md |
| Weekly secondary sales | Built, off, not deployed | contracts/src/SecondaryMarket.sol; docs/sepolia-testnet.md |
| Platform stake (about 1% per project) | Planned | docs/next-version/STAKE-DESIGN.md. No vault or ContributorKitV4 in code |
| Paid workspace tier | Planned. No billing code | docs/next-version/COMPETE-AND-EXITS.md section 6 |
| Agreed-quantity awards | Planned (spec only) | docs/v3-review/AWARD-MECHANICS-SPEC.md |
| Exit via a founder-owned company that sells assets and pays holders | Planned | docs/next-version/COMPETE-AND-EXITS.md section 5 |
| Desktop app, mobile app, push delivery to devices (NIP-PL), huddle audio, device pairing, most agent crates | Cut from this branch | docs/next-version/LITE-PLUS.md "What is still cut" |
| Browser push alerts (tasks planned, taken or ended on a project) | Built, off for people: sent only to accounts that proved a wallet holding the project's Shares, and the web client waits for wallet linking | crates/buzz-relay/src/web_push/; docs/next-version/LITE-PLUS.md "Since then" |

Plainly: the **real** product is the social, board, project-page and work surfaces in the web build, running on a relay with open or invite-only sign-up configuration. It has no money. The **money** products exist as code (the pot, the DAO kits, the backing pool) but are off in the launch build, and the pot is deployed only on a local test chain. The **platform stake**, the paid tier and the exit mechanics are documents only.

### 3.2 Test evidence (recorded, not re-run for this plan)

Recorded on the branch: Rust 4,033 passing with 1,246 ignored (the ignored tests need Postgres); the database lane 1,231 passed; the server's end-to-end tests 122 passed; app 2,113 tests; web 3,574; creaton-core 1,286. Browser suites: the mocked web smoke 1,010 passed, 41 skipped; the hosted social suite three runs in a row at 24 passed, 2 skipped; `app/`'s suite 162 passed; the screen audit 143 stops passed. Journeys on a real server, the contract tests (pot 737 of 737; kits 1,117 passed, 2 skipped) and the Sepolia fork runs all passed, and the `runtime-web` image builds and serves. Not run on this branch: `just test` as one command (its parts ran), the `runtime-creaton` image, the image through compose with TLS, and a real Sepolia deploy (`sepolia-deploy.sh --broadcast`, which needs the owner's key). [docs: docs/next-version/LITE-PLUS.md "Checked on this branch" and "What was not run"]

---

## 4. Who it is for, and the first users

- **Founders with a real side project** who accept being held to a stated goal. [docs: docs/v3-review/DIRECTION.md]
- **Helpers**, people first and later agents, who want clear tasks and a record. The exit plan assumes about 300 helpers. [assumption: docs/next-version/COMPETE-AND-EXITS.md section 3]
- **Backers and supporters** who want to tell delivering projects from talking ones, and who want their money protected before a market opens. [docs: docs/next-version/DIRECTION-REVIEW.md section 1 (a memo judgement)]

**First cohort.** The owner decided on 1 December that the first cohort is a few real startups, replacing a plan of 60 hand-recruited projects. The owner also has no cash budget to pay helpers. [docs: docs/next-version/COMPETE-AND-EXITS.md section 0 items 5 and 6] The pilot plan named in the operator runbook is "Pilot A": three to five founders, two weeks, no chain, weekly updates. [docs: docs/v3-review/PILOT-REPORT.md; docs/v3-review/DECISIONS.md row D200] Whether to run Pilot A at all was still the owner's call at the time of writing. [docs: docs/v3-review/PILOT-RUNBOOK.md, "Pilot A" decision note]

**Exit-plan segments (all assumptions, to be recruited by hand).** Forty-five small teams of two to four people with no paperwork. Fifteen sellers with at least 1,000 dollars a month in revenue. Thirty micro-buyers for products priced between 20,000 and 500,000 dollars. [assumption: docs/next-version/COMPETE-AND-EXITS.md section 3]

No one pays Creaton today.

---

## 5. Why now

The case rests on four claims. Each is a hypothesis, and each has evidence against it.

1. **Starting is cheap now.** Supported. The owner's thesis says that starting a project is easy with AI and less capital is needed. The docs support both halves. [docs: docs/next-version/COMPETE-AND-EXITS.md section 7]
2. **Small raises have demand.** MetaDAO is reported at 624.7 million dollars offered across 23 curated sales to 18 September 2026 (reported; 45.4 million kept). This comes from a reported source and was not verified. If the figures hold, it suggests demand, and it also shows a well-funded rival. The owner chose to rival MetaDAO rather than supply the same thing. [docs: docs/next-version/DIRECTION-REVIEW.md section 3; docs/next-version/COMPETE-AND-EXITS.md section 0 item 4]
3. **Exits can happen through marketplaces or acquihires.** Acquire.com, Flippa and TrustMRR already run exit marketplaces. The docs give their fees and buyer counts as unverified claims. Holder payout on sale is the missing piece. The repo found no case where a small holder-owned project sold to an outside buyer and holders were paid as of right. [docs: docs/next-version/COMPETE-AND-EXITS.md sections 3 and 5]
4. **Regulation may be easing, but nothing is settled.** Cited context, not advice: a proposed SEC startup exemption dated 18 August 2026 (not final); a CLARITY Act that stalled in the Senate; and an EU MiCA rule that public offers must come from a legal person. [docs: docs/next-version/DIRECTION-REVIEW.md section 9]

Evidence against the exit thesis: median solo revenue fell 23% in 2025, per a cited source. [docs: docs/next-version/COMPETE-AND-EXITS.md section 7]

---

## 6. Product and launch stages

The order is Stage 1 social, then Stage 2 contributor projects without a raise, then Stage 3 an audited raise (decided by the owner on 4 december 2026). The 2 December plan's pot-first order is superseded; the pot is described under Stage 3 as one candidate for the raise.

### Stage 1: social launch (web build on the hosted server)

**Needs before invites:**
- A restore rehearsal, recorded. The runbook requires it and the pilot report row is blank. [docs: docs/v3-review/PILOT-RUNBOOK.md "Before it" step 2; docs/v3-review/PILOT-REPORT.md]
- An external uptime monitor on `/health` and `/info`. Documented; not set up. [docs: deploy/compose/README.md "Uptime check"]
- The hosted social suite wired into the gate. It passed three runs in a row on 4 December (24 passed, 2 skipped each) after the message-sending and follower-news fixes; `scripts/mvp-gate.sh` does not run it yet. [docs: scripts/mvp-gate.sh; scripts/web-social-hosted-e2e.sh]
- Final terms and privacy. The drafts still have bracketed fields and carry a note that counsel has not reviewed them. [docs: docs/policies/TERMS-DRAFT.md]
- The operator's own example project live, with a first update and a promised weekly post. [docs: docs/v3-review/PILOT-RUNBOOK.md "Before it" step 5]
- A person using passkey sign-up on a phone. Nobody has done this. [docs: docs/next-version/TRY-IT.md "Not tried by anyone"]

**How we know it worked (the pilot's own yes line):** at least three founders post a third weekly update, with at most one of those after a message from the owner. [docs: docs/v3-review/PILOT-REPORT.md "What counts as a yes"] The return rule: if fewer than 25% of signed-up builders post a second weekly update unprompted, the loop is not running. [docs: docs/next-version/COMPETE-AND-EXITS.md section 12]

### Stage 2: contributor projects without a raise

**Needs:**
- A chain and contributor-kit addresses in the build (`VITE_CONTRIBUTOR_KITS`). The compose example does not set them, so the operator must. Sepolia kit records exist. [docs: web/src/features/launchpad/chain-config.ts:123-128; docs/sepolia-testnet.md]
- The owner's 16 November decision (D223) says to drop current Sepolia projects and contracts. Whether any Sepolia kit is still live is therefore unclear. [docs: docs/v3-review/DECISIONS.md row D223]
- A tested claim-and-vote path: reviewers judge a claim, a stake is released or slashed, and holders vote the award. [docs: contracts/src/ClaimStake.sol; contracts/src/VerifierSet.sol]
- A real-person run of the contributor path.

**How we know it worked:** the gates in COMPETE-AND-EXITS.md section 12. Week 2 gate: fewer than 10 of 30 builders sign a letter of intent (K1). End-of-cohort kill criteria at week 14: fewer than 100 accepted items from 40 non-founder humans across 20 projects (K2); fewer than half of 30 buyers bid without discount (K3); counsel says a sale payout cannot be offered (K4). [docs: docs/next-version/COMPETE-AND-EXITS.md section 12]

### Stage 3: audited raise (the pot is one candidate)

**Needs, and every item is a gate:**
- An external audit of `contracts/pot`, which has none, and of the raise path. The audit scope covers the raise path only, its freeze has not been done, and no firm is named. [docs: docs/v3-review/AUDIT-SCOPE.md; contracts/pot/README.md]
- Counsel's written answers on sale payouts, the no-dividends line, and whether Shares are securities. [docs: docs/next-version/COMPETE-AND-EXITS.md section 9; docs/policies/HANDOVER-TO-COUNSEL.md]
- A frozen contract batch. The MVP plan lists helper grants vesting at accept, the platform stake grant, a door lock, pot and join caps, and the size split. [docs: docs/next-version/MVP-PLAN.md section 9.1]
- Numbers on the record checked against the chain; one full cohort cycle; then a small, capped real-money pilot with named people. [docs: docs/next-version/MVP-PLAN.md section 9.4]
- Mainnet stays off until an audit replaces the "unaudited" notice. [docs: docs/v3-review/AUDIT-SCOPE.md]

**The pot, as the 2 December plan described it (superseded as a first step; kept as a raise candidate):** pot with play dollars in `app/`, invites in about 8 weeks (range 6 to 10), first cohort of three to five projects in week 7, cutover to the app target after a real-phone test. Sales and any real money stay out of the invite build. [docs: docs/next-version/MVP-PLAN.md sections 1, 6.2, 8] The owner also decided that a raise for small projects is in scope, so the pot needs one client and an audit. [docs: docs/next-version/COMPETE-AND-EXITS.md section 0 item 4] Whether the pot becomes the raise product is open (section 13). [docs: docs/next-version/MVP-PLAN.md section 8]

**How we know it worked (pot cohort, play dollars):** the 60-day tests in MVP-PLAN section 10. They are the author's guesses, and play dollars test usability and habits, not money behaviour. If any backer in the phone tests cannot take out unaided in two minutes, stop. Fewer than three of the first five founders check in at least three weeks in four. Fewer than 10 accepted tasks from five non-founder helpers. Fewer than one in five notices gets a reaction. [docs: docs/next-version/MVP-PLAN.md section 10]

---

## 7. Business model

### 7.1 What comes in today

Nothing. The only built path that pays the platform is the pot join fee (2%, section 7.2), and the pot is off and deployed only to a local test chain. The backing pool is built, off and not deployed. Its 1% fee goes to the project's treasury, not to Creaton. [docs: docs/v3-review/BACKING-POOL.md:30; docs/v3-review/BEAR-MARKET-MONEY.md section 1] NEXT-VERSION-PLAN.md section 4 gives a different split of that 1% (half platform, half project). That conflict is open; see section 13. The owner's rule is that Creaton never holds anyone's money. Money moves from payer to payee, or into a contract that nobody at Creaton controls. [docs: docs/v3-review/BEAR-MARKET-MONEY.md "Rules for the words, first" item 4]

### 7.2 Revenue lines, as the documents state them

The documents do not agree. The table shows every line as written, with its status.

| Line | Rate in the docs | Status | Source |
|---|---|---|---|
| Platform stake | About 1% of each project. Design: Shares equal to 4/99 of the founder's starting Shares, capped at 1% of Shares, held in a vault that cannot vote or sell, 25% at birth and the rest over 24 months while Creaton hosts | Planned. Owner decision 1 Dec. Grant or share of each mint is open | docs/next-version/STAKE-DESIGN.md; COMPETE-AND-EXITS.md section 0 item 1 |
| Pot join fee | 2% default, 5% ceiling in code, paid to the platform address | Built, off; deployed only to local chain 31337, not on any public network | contracts/pot/DEPLOYMENTS.md:3; contracts/pot/src/Launcher.sol:69 |
| Sale fee | 3% after counsel (COMPETE). Backer take-out: no fee (MVP-PLAN section 4.1). MVP-PLAN sets no sale fee; sales are out of the invite build (sections 1 and 6.2) | Planned | COMPETE-AND-EXITS section 6; MVP-PLAN sections 1, 4.1, 6.2 |
| Raise fee | 3 per 100 at raise | Planned; conflicting | docs/NEXT-VERSION-PLAN.md section 4 |
| Pool trade fee | 1% of pool trades (NEXT-VERSION-PLAN). Trade fees rejected in BEAR-MARKET option D | Conflicting | as above |
| Exit fee | 5% (NEXT-VERSION-PLAN). Exit fee up to 10% in an older contracts line | Conflicting | docs/NEXT-VERSION-PLAN.md; contracts/next/src/Launcher.sol:191-195 |
| Paid work fee | 2.5% on the payer (NEXT-VERSION-PLAN); 5% on cash paid for work (COMPETE); 3 to 5% on funded work (BEAR-MARKET option A) | Planned; conflicting | as above |
| Paid tier | 25 dollars a month (COMPETE lines); 300 dollars a year (COMPETE three cases); 20 to 30 dollars a month with one project in ten paying (BEAR-MARKET option B) | Planned; no billing code | as above |
| Sponsored seasons | 5 to 10% handling fee | Planned (BEAR-MARKET option C) | docs/v3-review/BEAR-MARKET-MONEY.md |
| Closing pack | 500 to 1,000 dollars a sale | Planned, "later" | COMPETE-AND-EXITS section 6 |

No platform token is planned. [docs: docs/next-version/COMPETE-AND-EXITS.md section 6]

### 7.3 Ruled out, and what the documents say

- **CREATE token pairing.** The owner decided on 1 December: no pairing for now, and projects are not priced in CREATE. The docs record that CREATE could become a claim on a basket of platform stakes, after counsel. This conflicts with NEXT-VERSION-PLAN section 4, which still gives CREATE a role. MVP-PLAN section 6.2 takes CREATE out of the invite build. [docs: docs/next-version/COMPETE-AND-EXITS.md section 0 item 2; docs/NEXT-VERSION-PLAN.md section 4; docs/next-version/MVP-PLAN.md section 6.2]
- **A cash budget for helpers.** The owner decided there is none. The pilot cannot pay helpers in cash. Creaton expects to pay its own costs during pilots. [docs: docs/next-version/COMPETE-AND-EXITS.md section 0 item 5; docs/v3-review/BEAR-MARKET-MONEY.md] The COMPETE-AND-EXITS.md section 12 plan still budgets about $300 per project, about $18,000 in total, for helpers and reviewers [assumption; owner decides]. That conflicts with the owner's no-budget decision; see section 13.
- **Trade fees.** Rejected in BEAR-MARKET option D. [docs: docs/v3-review/BEAR-MARKET-MONEY.md section 1]
- **Real money before an audit.** Ruled out by the audit and counsel gates. [docs: docs/next-version/MVP-PLAN.md section 9]
- **Card-to-token through Stripe Connect or Crossmint.** Ruled out: Stripe prohibits ICOs and restricts crowdfunding and investment services, and Crossmint refuses tokens with a financial use. The card buys USDC into the person's wallet; the app buys the tokens in the same tap. [docs: docs/next-version/ONBOARDING-MONEY.md section 2]
- **Token sales in a store app.** Ruled out: Apple guideline 3.1.5 limits sales of securities-like tokens to approved institutions. Launch as a web app that installs on a phone; stages 1 and 2 may go to the stores later, and the raise stays on the web. [docs: docs/next-version/ONBOARDING-MONEY.md section 4]
- **A no-ID card top-up outside the US.** Not available at a useful size: Banxa allows EUR 500 on the first purchase only, and Stripe asks every EU buyer for a photo ID. [docs: docs/next-version/ONBOARDING-MONEY.md section 1]

### 7.4 Numbers the documents give

| Case (year 6) | Income per year | Company value at 3 to 5 times income |
|---|---|---|
| Low | 1.2 million | 4 to 6 million (3 times 1.2 million is 3.6 million; the doc's low end is 4 million) |
| Base | 5.8 million | 17 to 29 million |
| Upside | 42.2 million | 127 to 211 million |

Source: docs/next-version/COMPETE-AND-EXITS.md section 6, with the working assumptions stated there. Sale lines are 14 to 23% of income. 70 to 76% comes from the pot fee and the work fee, which the thesis itself expects to shrink. 77 to 86% is all income other than sale lines, and includes the paid tier.

Stake value from STAKE-DESIGN: about 51 thousand, 203 thousand and 2.5 million dollars a year (Low, Base, Upside). On paper in year six, 1.6 to 19 million. The design says 1% cannot reach 1 billion. [docs: docs/next-version/STAKE-DESIGN.md]

The 1 billion goal needs about 200 million dollars of income at 5 times, or about 333 million at 3 times. No fee line reaches that on sourced numbers. The docs name three unsourced routes: stakes in outliers, payments through projects, and hot-market paper value. The goal itself is an open question to the owner, not a decision. [docs: docs/next-version/COMPETE-AND-EXITS.md section 6 and section 13 item 1]

### 7.5 Illustrative model (assumptions labelled)

The docs' option A (90 to 150 dollars a month at 10 projects, 900 to 1,500 at 100) implies about 300 dollars of funded work per project per month. [assumption derived from docs/v3-review/BEAR-MARKET-MONEY.md section 1] The table uses that figure.

| Projects | Funded work a month [assumption: 300 per project] | Fee at 3% a month | Fee at 5% a month | Fee at 3% a year | Fee at 5% a year |
|---|---|---|---|---|---|
| 10 | 3,000 | 90 | 150 | 1,080 | 1,800 |
| 100 | 30,000 | 900 | 1,500 | 10,800 | 18,000 |
| 1,000 | 300,000 | 9,000 | 15,000 | 108,000 | 180,000 |

Reading the table: the fee lines alone are small compared with the docs' Upside case (42.2 million a year). The Upside case needs a volume and a stake outcome that the repo does not establish. The 300-dollar figure should be replaced with real pilot data.

Stake illustration [assumption]: if one project sold for 5 million dollars and Creaton's stake were 1% of the proceeds, Creaton would receive 50 thousand dollars. The docs do not establish that the stake pays out in proceeds. The mechanism is open and needs counsel. [docs: docs/next-version/COMPETE-AND-EXITS.md section 0 item 1]

What the model leaves out, because the repo has no figure: audit fees, counsel fees, hosting costs, and any team wage. The bear-year income also differs by document. NEXT-VERSION-PLAN gives about 50 thousand dollars. DIRECTION-REVIEW gives 27,830 dollars, with about 14,000 spendable and no wage. [docs: docs/NEXT-VERSION-PLAN.md section 4; docs/next-version/DIRECTION-REVIEW.md section 5]

---

## 8. Market and competition

The competitor set comes from the repo's documents. Market figures are reported or summarised claims. None was re-checked for this plan.

| Competitor | What it does (per the docs) | Creaton's stated difference | Figures in the docs (unverified) |
|---|---|---|---|
| MetaDAO | Curated sales, Apps Program, Backable (reported to have added some moderation about 10 Nov 2026; date unverified, single outlet) | A backer who never votes, and protection before a market opens | 624.7M offered and 45.4M kept across 23 curated sales to 18 Sep 2026 (reported) |
| pump.fun | Launch a token in one form, trade in minutes | Protection: unpaid money can be taken back on any day | 49.9% of graduations in the creation minute; about 37,500 launches a day; 1.8% graduate (third party) |
| Fomo | Social trading app | Sells no ownership. Creaton is not a trading app | 3.2 to 3.6M registered; 94M raised; revenue fell from 32.5M (Sep) to 7.9M (Nov) |
| Acquire.com, Flippa, TrustMRR | Exit marketplaces for small businesses | Creaton keeps a project's record and holder rights on one page | Acquire fees 8% under 250k, 7% to 1M, 6% above; about 650 deals a year |
| Bedrock | Per-project legal company and buyout rule | Named as a design comparison | Not given |
| Superteam Earn | Sponsored bounties | Paid work tied to a record | About 281,000 sign-ups and 2,860 sponsors (1 Dec 2026) |
| Kickstarter (style reference) | Pledge-based crowdfunding | Not analysed in the repo as an equity comparison | 8.71 billion pledged; 277,302 funded projects (April 2025, secondary) |
| Snapshot, Safe, Aragon, Tally | DAO governance tools | Creaton's kit is a DAO with a record and a claim process | Not given |
| Virtuals, Believe, Zora, Bags, Clanker, Kaito | Token launch and social-token platforms | Virtuals is an analogy only. No data in the repo | Not given |

Sources: docs/next-version/COMPETE-AND-EXITS.md sections 2, 3, 4 and 15; docs/next-version/DIRECTION-REVIEW.md sections 1 to 3; docs/v3-review/NEXT-GEN-DAO.md.

**Gaps.** The repo does not compare the social side with general platforms such as Reddit, X or Discord. That comparison needs its own work before any claim is made. The repo also does not analyse Kickstarter or Wefunder-style equity crowdfunding as a direct competitor.

**Honest read of the difference.** The stated edge is narrow: a backer who never votes, protection before a market opens, and a public record that shares follow. MetaDAO has a far larger record and far more money behind it. pump.fun wins on speed. Creaton has zero closed sales. The protection feature sits in the pot, which is unaudited and off in the launch build.

---

## 9. Go-to-market

- **First cohort.** A few real startups, not 60 hand-recruited projects. [docs: docs/next-version/COMPETE-AND-EXITS.md section 0 item 5]
- **Pilot A.** Three to five founders, two weeks, no chain, weekly updates, with a pre-set yes line (section 6). [docs: docs/v3-review/PILOT-REPORT.md]
- **Before inviting anyone.** Restore rehearsal, uptime alert, hosted gate green, Creaton's own example project with a first update, and the owner's weekly post. Operator posts are excluded from metrics through `BUZZ_PILOT_EXCLUDE` or `RELAY_OWNER_PUBKEY`. The pilot commands `./run.sh founders`, `due` and `daily` exist. [docs: docs/v3-review/PILOT-RUNBOOK.md; deploy/compose/README.md "The owner's pilot commands"]
- **Founder test (planned, from a 17 November memo on an older branch).** Ten solo AI builders, passkey sign-up, pledges up to 100 dollars. Measure sign-up failures, second updates and stranger backers. Stop money work if more than two of ten fail sign-up or fewer than five post a second update. The thresholds leave a gap: the memo says to change course at 20 or more stranger backers across five projects, and go ahead as written below 10, but says nothing for 10 to 19. [docs: docs/FIRST-PRINCIPLES-CHECK.md section 6]
- **Community.** Boards, rooms, invite links made by an owner or admin, and communities that are open or invite-only. [docs: web/src/features/communities/lib/access.ts]
- **Channels and budget.** The repo names no marketing channel, no community manager and no spend. This is a gap to fill before the cohort.
- **Price to users.** None. Starting a project is free, and the sale and real-money paths are out of the invite build. [docs: docs/next-version/MVP-PLAN.md section 6.2]

---

## 10. Operations and team needs

- **Hosting.** A Docker Compose stack: relay, Postgres 17, Redis 7, MinIO or Silo for media, and an optional Caddy TLS front. The repo does not name a provider, server size or domain for the pilot. [docs: deploy/compose/compose.yml; deploy/compose/README.md "Production notes"]
- **Backups.** Nightly, age-encrypted, with a prune example at 14 days. Redis is not backed up. A restore rehearsal is required and not recorded as done. [docs: deploy/compose/README.md "Backups"; docs/v3-review/RESTORE-REHEARSAL.md]
- **Monitoring.** External monitors on `/health` and `/info` are documented, not set up. Error reporting is off in the launch build, and `app/` has none. [docs: deploy/compose/README.md; web/src/shared/lib/error-report.ts]
- **Moderation.** Tools exist: removal that hides a post and tells the author, escalated reports through `./run.sh reports`, board reports, moderator appointments, and bans and timeouts. No document defines who reads reports, the hours, or a response time. [docs: docs/operator-takedown-and-data-requests.md; deploy/compose/README.md "Escalated reports"]
- **Keys and recovery.** The relay private key must stay stable. A recovery key is the route into a new browser. Passkey sign-in works only in the browser where it was set up. Passkeys do not work over plain http. [docs: deploy/compose/README.md "First start"; docs/next-version/TRY-IT.md lines 51-54]
- **Audit.** None for the pot. The raise path has a scope from 19 October and no named firm, and the repo gives no quote. [docs: docs/v3-review/AUDIT-SCOPE.md]
- **Legal (needs counsel; this plan gives no legal conclusion).** Terms and privacy drafts need final text and removal of the change note. A separate real-money terms document is required before any money or Shares are sold. The 18+ age box is on in the Creaton compose stack. Counsel has seen only terms and weekly-sales questions. Open questions include sale payouts, the no-dividends line, whether Shares are securities, and the status of two share classes: work-earned Shares as a non-transferable contingent right, and bought Shares with no sale-proceeds promise. Counsel's preliminary view favours the work-earned class. [docs: docs/policies/README.md; docs/policies/HANDOVER-TO-COUNSEL.md; docs/next-version/COMPETE-AND-EXITS.md sections 5, 9 and 14]
- **Licensing of code.** Two strategy files are BUSL-1.1. Counsel must say whether a compiled strategy can be deployed. [docs: docs/NEXT-VERSION-PLAN.md]
- **Team.** The repo names an owner, an operator who runs the pilot commands, counsel and an auditor. It gives no headcount, roles or hiring plan. [assumption: at least one person on operations and one on moderation cover during pilots]

---

## 11. Risks and mitigations

| Risk | Evidence in the repo | Mitigation |
|---|---|---|
| No person has used the phone path | TRY-IT says the real-phone passkey path is "Not tried by anyone"; the phone path is proven only on a local chain with a software passkey | Real-phone test (PILOT-TEST-GUIDE step 11) before any invite |
| Unaudited money contracts | No audit of `contracts/pot`; raise audit not frozen | Keep money off until the audit and the gates in section 6 |
| Securities and payout questions unanswered | No written counsel view on sale payouts or share classes | Counsel engaged first; no sale terms published until answered |
| Zero revenue and an undecided fee model | Seven fee lines, several conflicting | Owner picks one schedule for the pilot; costs paid by the owner in pilots |
| Strategy drift | Client and order now decided (4 Dec 2026), but CREATE, fee and split conflicts remain between docs | One decision log; superseded plans marked as such |
| Demand is unproven | No closed sale; no contributor has assigned work | Pilot A yes line; return rule; week-14 kill criteria |
| Moderation capacity | No staffing or rota in any doc | Define who reads reports before invites |
| Gate does not cover the product | `scripts/mvp-gate.sh` runs two pilot and eight later journeys; about 30 e2e scripts are in no set; CI runs only `pot-full-loop`; docs name journeys the branch does not run | Map each journey to a gate or retire it, before calling anything "green" |
| Sign-up openness contradicts itself | `.env.creaton.example` sets `BUZZ_REQUIRE_RELAY_MEMBERSHIP=false`; README and PILOT-RUNBOOK say invite-only | Decide, then set the value to match |
| Restore and backup untested | Restore rehearsal blank; Redis not backed up | Rehearse before the pilot; record it |
| Single operator, single point of failure | No second operator named | Name a second person who can run the pilot commands |
| Market and rival figures unverified | Reported or summarised; none re-checked | Verify before any investor or public use |
| Price display conflicts | 10 Nov direction removes price from most surfaces; 16 Nov decision D223 says price everywhere | Owner decides which |
| Unknown live state | Whether creaton.io runs `web/` or `app/`, and which env values, was not checked | Check the live deployment and record it |

---

## 12. Milestones for the next 3, 6 and 12 months

Dates are approximate. The 3-month window is counted from the 2 December plan start. The MVP plan gives invites in 6 to 10 weeks, so invites fall roughly between mid-January and mid-February 2027. [docs: docs/next-version/MVP-PLAN.md section 8]

**By about March 2027 (3 months)**
- Sign-up openness set to match the config; the fee schedule for pilots set; moderation rota defined.
- Restore rehearsal done and recorded; uptime monitor live; the hosted social suite run, and its journeys mapped into the gate scripts.
- A person completes passkey sign-up and a join on a real phone.
- Creaton's own example project live with a first update.
- Pilot A run for two weeks with three to five founders; yes line checked.
- Counsel engaged with the questions in `docs/policies/HANDOVER-TO-COUNSEL.md`.

**By about June 2027 (6 months)**
- First cohort of three to five projects running, with the 60-day tests measured.
- Audit scope extended to `contracts/pot`; firm engaged; scope frozen.
- Written counsel answers on sale payouts, share classes and the no-dividends line.
- Platform stake mechanism and fee schedule decided in writing.
- Week-14 kill criteria review scheduled for the cohort.

**By about December 2027 (12 months)**
- Audit completed on the contracts in use, with findings fixed and re-audit where code changed.
- One full cohort cycle complete; kill criteria evaluated and recorded.
- A small, capped real-money pilot only if every gate in MVP-PLAN section 9.1 is met, with named participants.
- Mainnet only after an audit. The docs say mainnet stays off until then. [docs: docs/v3-review/AUDIT-SCOPE.md]

---

## 13. Open decisions for the founder

1. **Which client is the launch client.** Decided: `web/` (decided by the owner on 4 December 2026). `runtime-web` is now the deploy default. Left to do: check the live site.
2. **Launch order.** Decided: social web first, then contributor projects without a raise, then an audited raise (4 Dec 2026). MVP-PLAN.md is marked superseded on this point.
3. **Sign-up.** Open (example env) or invite-only (README, PILOT-RUNBOOK).
4. **Fee schedule.** Which of the lines in section 7.2 apply to pilots and to launch, and at what rate.
5. **Platform stake.** One-off grant or share of every mint; base (team pool or all Shares); whether invited founders see it before counsel. MVP plan recommends a protected Team grant at birth.
6. **CREATE.** Owner decided no pairing on 1 Dec. NEXT-VERSION-PLAN section 4 still gives it a role; MVP plan section 6.2 takes it out of the invite build. Decide and remove the other.
7. **Founder split.** The owner says it is set by each founder within a range. The kit has a fixed one-third cap (D79), STAKE-DESIGN keeps a 50% constant, and COMPETE quotes 25%. Pick the one that applies.
8. **Pot holders' pause.** Built and off. MVP plan recommends it stay off for invites.
9. **Whether to build the pot at all.** The owner decided a raise for small projects is in scope, and that the platform should rival MetaDAO. Decide whether the pot is the raise product.
10. **Audit.** Which firm, which scope first (pot or raise path), and the budget. The repo gives no quote.
11. **Counsel.** Engage now, and send the handover questions.
12. **Moderation.** Who reads reports, and at what hours.
13. **Hosting.** Provider, server size and domain for the pilot.
14. **Price display.** The 10 Nov direction removes price from most surfaces; D223 of 16 Nov says price everywhere.
15. **Paid tier price.** 25 a month, 300 a year, or 20 to 30 a month.
16. **Bear-year income.** 50 thousand or 27.8 thousand dollars. The two plans disagree.
17. **The 1 billion goal.** Does it shape the plan, or is it an aspiration? The repo treats it as open.
18. **Backing pool split.** NEXT-VERSION-PLAN section 4 gives the pool's 1% as half platform, half project. BEAR-MARKET-MONEY section 1 and BACKING-POOL.md say the whole 1% goes to the project's treasury. Decide which applies.
19. **Cash budget.** The owner decided there is no cash budget (COMPETE-AND-EXITS section 0 item 5). COMPETE-AND-EXITS section 12 still budgets about $18,000 for helpers and reviewers. Decide whether any cash is paid, and to whom.

---

## Evidence gaps (for the reader)

- Nothing was run for this plan: no build, test, server or browser check.
- The live creaton.io configuration, the env values in use, and whether Sepolia kits are still live were not checked.
- Market, competitor and legal figures are doc claims from reports and summaries.
- "Stage 1" means the social launch of the web app, the first step of the 19 Oct order the owner confirmed on 4 Dec 2026.
- The 1 billion goal, the 130 to 210 million figure and the 50 thousand bear-year figure are each treated here as open, not decided.
- Several documents are written for other branches (STATUS for v4-governance-rework; LAUNCH-READINESS is only on the v7 checkout).
