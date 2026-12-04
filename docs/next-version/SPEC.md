# Creaton product spec, as it is today

Branch `lite-plus`, first read at 3e4cc71e0 on 2026-12-03 and brought up to date at bc1d6b504 on 2026-12-05 (the web app installs and opens offline, messages show "Sending…", the test runs of 4 December, the open server's owner fix, the raise size check). This describes what the code and docs in this worktree say. Nothing was built, run or tested to write it; test results are quoted from `docs/next-version/LITE-PLUS.md`. Where a claim rests on a doc or a commit message rather than on code, it is marked. Source paths are in section 10, relative to `/Volumes/ExternalSSD/Applications/creabuzz-v6.5/`.

## How to read the states

- **BUILT-ON**: in code and enabled in the launch configuration described in section 2.
- **BUILT-OFF**: code exists but a build flag, environment variable or gate hides or disables it. Turning it on needs a build or operator change.
- **PLANNED**: described in docs, not in code.
- **DECISION**: an owner decision is recorded. It may not be built.
- **OPEN**: sources disagree, or the fact could not be confirmed.

## 1. What Creaton is

Creaton is a fork of block/buzz, a Nostr relay that uses NIP-29 groups. It is for small projects that want to state a goal, do the work in the open, and let anyone see whether the promises were kept. The owner's direction of 2026-11-10 puts the record first: shares follow the record and are not the point (BUILT-ON as a stated direction; `docs/v3-review/DIRECTION.md`).

What exists today:

- a social layer: a timeline, boards, rooms, communities, direct messages, notifications, search;
- a work record: project pages, updates, promises kept or missed, a Work board of requests and tasks, a public scorecard;
- contributor projects, in which people can earn Shares for accepted work. These need a chain, and the pilot build does not configure one (section 6).

Money exists in code but is off in every build a public visitor would use. The "pot" in the phone app runs only on a local test chain, with play dollars, and is not deployed anywhere. Contributor-project and N-series contracts are deployed on Sepolia (`contracts/deployments/*.json`) and are off in the pilot build unless `VITE_*` settings name them. Revenue today is zero: no built fee path runs on any public network (section 6).

Intended users (owner direction, `docs/v3-review/DIRECTION.md`):

- founders of real side projects who accept being held to a goal;
- helpers who want clear tasks and a record;
- supporters who want to tell delivering projects from talking ones.

The first run is planned as Pilot A: three to five founders, no chain, weekly updates (DECISION, `docs/v3-review/PILOT-RUNBOOK.md`). Whether it starts is still the owner's call (OPEN).

## 2. Launch scope

### 2.1 Which build is the launch build

One Dockerfile builds two client images. creaton.io runs `runtime-web`.

- **Default target `runtime-web`** (also `runtime`, the last stage) serves `web/`, the social and project app, plus `admin-web/`. The Dockerfile itself sets `VITE_CONTRIBUTOR_ONLY=1` for this build, which hides every raise, sale and backing entry point. It became the default on 4 Dec 2026, after the launch-client decision. creaton.io has run it since 29 Nov 2026; the deploy of 4 Dec 2026 (96386a3fc) was checked on the live site: the server healthy, the site, a deep link, the service worker, the manifest and the build list answering.
- **Target `runtime-creaton`** (`CREATON_IMAGE_TARGET=runtime-creaton` in compose) serves `app/`, the phone-first Creaton app. Its money screens are off unless the build names a network (section 6).

The launch client is `web/` (decided by the owner on 4 december 2026: social web first, then contributor projects without a raise, then an audited raise). Section 2.2 uses it. `app/` is listed separately.

### 2.2 Scope table

**BUILT-ON (in the launch configuration)**

| Item | State | Notes |
|---|---|---|
| Relay: WebSocket NIP-01 and NIP-42 auth, NIP-29 groups, HTTP `/events`, `/query`, `/count` | BUILT-ON | `crates/buzz-relay/src/router.rs` |
| Photo and media uploads (Blossom) | BUILT-ON | Uploads by new accounts are disabled in the Creaton env (`BUZZ_NEW_ACCOUNT_MEDIA_UPLOADS=false`). |
| Read state, unread markers (`/buzz/v1`) | BUILT-ON | Needs `BUZZ_V1_ENABLED=true`, which `compose.creaton.yml` sets. |
| Social timeline, votes, reposts, quotes, replies, photos | BUILT-ON | `web/` |
| Explore, boards with moderation, rooms and communities, DMs, notifications, bookmarks, search, profiles | BUILT-ON | `web/` |
| Sign-up with passkey or recovery key | BUILT-ON | `web/src/features/identity/ui/OnboardingDialog.tsx` |
| Testnet tag on every build without mainnet | BUILT-ON | `web/src/app/TestnetTag.tsx` |
| Terms and 18+ box at sign-up | BUILT-ON | Terms and privacy text are drafts (section 7). |
| Sign-up by invite | BUILT-ON | creaton.io requires membership: people join by invite. `.env.creaton.example` still sets open sign-up (section 7). |
| Install on a phone's home screen; opens offline | BUILT-ON | `web/` manifest and service worker. Checked on an iPhone simulator, not on a real phone (section 8). |
| Quick start: publish a project page with no money | BUILT-ON | `web/src/features/start/ui/QuickStartForm.tsx` |
| Project pages, updates, promises, track record, public scorecard `/p/$slug` | BUILT-ON | `web/` |
| Work board (five lanes) | BUILT-ON | Works on the server, with no chain needed. |
| Invite pages and invite minting | BUILT-ON | `web/src/app/routes/invite.$code.tsx` |
| Community access: open or invite-only | BUILT-ON | `web/src/features/communities/lib/access.ts` |
| Public project reads (anonymous read of public project records) | BUILT-ON in example env | `BUZZ_PUBLIC_PROJECT_READS=true` in `.env.creaton.example` |
| Audit log (per-community hash chain) | BUILT-ON | `BUZZ_AUDIT_ENABLED` defaults true |
| Product feedback, kind 42000 | BUILT-ON | `crates/buzz-relay/src/handlers/product_feedback.rs` |
| Encrypted backups, Caddy TLS | BUILT-ON | Run by the operator. |
| Operator CLI `buzz-admin`, `./run.sh` pilot commands | BUILT-ON | Operator tools, not visitor features. |

**BUILT-OFF (code exists; hidden or disabled)**

| Item | Switch that keeps it off |
|---|---|
| Contributor projects with chain (DAO, Shares, budgets, claims) | `VITE_CONTRIBUTOR_KITS` not set; the Creaton example does not set it. |
| Contributor start path (the publish step) | Same. Without kit addresses the app cannot start a contributor project. |
| Projects board, code browsing, AI helpers view, helper budgets view | `notContributorOnlyBuild` in the `web/` build. |
| Raises: auction, backing pool, launch sale, weekly sale, trading | `raisesOffered()` is false when `VITE_CONTRIBUTOR_ONLY=1`. |
| CREATE token, work bounties, open bounties, court, payouts, remix bonds, forecasts | Each has a `VITE_` flag left empty by the Dockerfile. |
| Investing (backing pool) | `VITE_INVESTING` unset; `BUZZ_INVESTING=false`. |
| Pot money screens in `app/` (Back, Take out, Give Shares, check-in, allowance, tasks, Launch) | `VITE_CREATON_CHAIN_ID` and `VITE_CREATON_LAUNCHER` (and `VITE_CREATON_DOLLAR`) not set. |
| Legacy money screens in `app/` | `VITE_CREATON_LEGACY_SCREENS` off. |
| Earlier backers' claim page | Needs all `EARLIER_*` deploy settings and `VITE_CREATON_EARLIER_*`. |
| Holders' pause (park-a-third) | `HOLDER_PAUSE=0`. |
| Self-serve communities | `BUZZ_SELF_SERVE_COMMUNITY_DOMAIN` unset. The web create dialog shows OFF when the server says so. |
| Admin dashboard `/admin` and admin HTTP API | `BUZZ_ADMIN_HOST` unset. The admin bundle is served only by `runtime-web`. |
| Wallet and passkey sign-in on the server (SIWE, on-chain signature checks) | `BUZZ_EVM_AUTH` commented out. |
| Client passkey account (ERC-4337) | `VITE_CREATON_PASSKEY_ACCOUNT` unset. |
| Chain reader, sponsor, web push | `BUZZ_CHAIN_RPC_URL`, `BUZZ_SPONSOR_UPSTREAM_URL`, VAPID keys unset. |
| AI helpers and AI manager draft | `BUZZ_LLM_PROXY_URL`, `BUZZ_LLM_API_KEY`, `BUZZ_LLM_MODEL` unset. |
| Agent sign-in (NIP-OA) | `BUZZ_ALLOW_NIP_OA_AUTH=false`. |
| Browser error reporting (web only) | `VITE_ERROR_REPORT_URL` unset. |
| Desktop hand-off (`/link-device`) | `VITE_DESKTOP_APP` not set. |
| Wallet sign-up option | Needs `raisesOffered()` and a browser wallet. |
| Mainnet network presets | `VITE_ENABLE_MAINNET` unset. No mainnet deployment exists. |

**PLANNED or DECISION (not built)**

| Item | State |
|---|---|
| Platform stake, about 1% of each project | DECISION (owner, 2026-12-01: take about 1% as the starting point). Design only: `docs/next-version/STAKE-DESIGN.md`. No vault or V4 kit in code. |
| Agreed-quantity awards (contract fixes the Share amount on acceptance) | PLANNED. Dev spec only, not deployed. |
| Real-money terms document | PLANNED. Required before any money or Shares are sold. |
| Desktop layout for `app/` from 1024 px | PLANNED as an option. The owner has not chosen (OPEN). |
| Founder-set round prices (333,333 floor, 50M cap) | PLANNED. Not found in code on this branch. |
| Paid hosted tier | PLANNED, price OPEN (section 10). No billing code. |

**Not on this branch (cut)**

Desktop app, mobile app, push delivery (NIP-PL), device pairing, huddle audio, tunnel, inter-relay mesh, SDK broker, and the agent harness crates (buzz-acp, buzz-agent, buzz-dev-mcp, sprig and others). Source: `docs/next-version/LITE-PLUS.md`.

The exit market (LBAMM) is evaluation only: its app, indexer and scripts were removed in D150 (`docs/v3-review/STATUS.md:400`). Nothing is deployed.

## 3. People and roles

Roles are partly inferred from the code. The labels are not a defined role model in the docs.

| Role | What it can do today | State |
|---|---|---|
| Visitor (signed out) | Read Explore, public boards, the Work board's open requests, public scorecards, invite pages, the community directory. Sees a welcome on Home. Cannot post. | BUILT-ON |
| Member (signed in) | Post, reply, vote, repost, quote, join boards, use DMs, rooms, bookmarks, search. Newcomers see a one-time welcome. Depends on the server's access mode. | BUILT-ON |
| Founder | Starts a project, edits its settings (Manage), posts updates, records promises, runs milestones. Gets the team tabs for the project. | BUILT-ON for the social and record parts. Treasury and check-in for the pot are BUILT-OFF. |
| Contributor (helper) | Offers help on a work area, accepts, hands in work, submits a claim. The docs use "helper" and "contributor" for the same person. | BUILT-ON for the Work board. Shares for accepted work need the chain: BUILT-OFF in the pilot build. |
| Reviewer | Judges a claim. Reviewers are chosen at project start (step 3). Approval releases the stake and reserved payout only on a quorum. | Contract logic built; BUILT-OFF in the pilot build. |
| Holder | Holds Shares. Votes on awards of Shares and on lifting a project's transfer lock (30-day notice). A backer in the pot takes out any day with no vote. | DAO votes: BUILT-OFF. Pot take-out: BUILT-OFF. |
| Board moderator | Pins, locks, mutes on a board, removes content with a public reason, edits rules, sees reports (not reporter identity). Appointed by board owners or admins. Board actions are logged publicly. | BUILT-ON |
| Community owner or admin | Mints invites, sets access (open or invite-only), changes roles, removes members by signed record. | BUILT-ON |
| Server owner (operator) | Runs the server, backups, takedowns, escalated-report review, operator community routes (restricted to `RELAY_OPERATOR_PUBKEYS`). Admin dashboard is BUILT-OFF. | BUILT-ON (command line); admin UI BUILT-OFF |
| Agent | AI helpers and NIP-OA agent sign-in are off. Agent event kinds remain defined. No live agent role. | BUILT-OFF |

## 4. Surfaces, page by page

Routes are from `web/` unless noted. In the contributor-only build, `/projects` redirects to `/discover`, and `/launchpad` redirects to `/discover`.

**Home (`/`)**
- Purpose: one timeline. Tabs Everyone, Following, Updates. Updates shows project records: updates, promises kept or missed, goals, help wanted, work accepted, for projects the reader follows or helps.
- Do: signed-in people post from one composer (to General or a board, with a photo picker). Everyone has sort pills Hot, New, Top. Hot, New and Following show a "new posts" bar.
- Rules: votes on Home are reactions, unweighted. Signed-out visitors see a welcome and, on Following, a sign-in prompt.

**Explore (`/social/explore`)**
- Posts (trending, default), People, Hashtags. Public, no sign-in needed.

**Boards (`/boards`, `/b/$boardId`)**
- List with All and Joined. One board at `/b/$boardId`, with an open post in `?post=`. Post order: Active, New, Top; filter All or Proposals.
- Anyone in the community can read boards. Anyone can start one. Limit: 5 new boards per person per day by default (`BUZZ_BOARDS_PER_PERSON_PER_DAY`).
- Board votes are board-scoped and unweighted.

**Board moderation (inside a board)**
- Moderators get the Moderation panel: moderators, moderation log, rules, mutes, reports. Others see "Moderators and log".
- Thread actions: pin or unpin, lock or unlock (with confirm), mute an author on this board for a chosen number of days with a reason, remove with a public reason.
- Reports list the reason and author, never the reporter. A moderator can remove reported content, close a report, or dismiss it.

**Messages (`/social/messages`, `/social/messages/$peer`)**
- Direct messages using NIP-17 gift wraps. New message dialog. Signed-in only.
- The sender's copy and the recipient's go at once. A message reads "Sending…" until the server stores it.

**Rooms and communities (`/rooms`, `/c`, `/c/$host`)**
- Rooms are chat channels. `/c` is the community directory with Start a community (BUILT-OFF unless self-serve is enabled).
- A community has views: channels, wiki, work (shown as Tasks), org (BUILT-OFF), fleet (BUILT-OFF), people.
- Access: open (anyone with the address can join; may be listed) or invite-only (joined by an owner's or admin's invite link). The owner sets access with a signed record (kind 9034).

**Notifications (`/social/notifications`)**
- Tabs All and Mentions. The bell count combines social notifications and new room activity.

**Bookmarks (`/social/bookmarks`)**
- Signed-in only.

**Profile (`/u/$pubkey`)**
- Name, about, website. For yourself: Edit profile, and the profile menu.
- The profile menu has: Name and About, recovery key (or Save a recovery key), Appearance (System, Light, Dark), Text size (Smaller, Default, Larger), passkey actions (set up, sign in, remove passkey sign-in), wallet line with Disconnect, and Sign out.
- The payment-wallet card and the money card are BUILT-OFF.
- The app has no separate settings page in the findings. Settings live in the profile menu.

**Search (`/social/search?q=`, header search)**
- People and posts, including board posts. Postgres full-text search, scoped per community (`crates/buzz-search`). Hashtags at `/social/tag/$tag`.

**Projects (`/discover`)**
- In the contributor build: one list of contributor projects and ideas. Filter chips are removed. Raise projects are hidden from listings but reachable by direct link, with no button to put money in.
- The Projects board (`/projects`) and code browsing (`/repos`) are BUILT-OFF.

**Start (`/start`)**
- Quick start: three answers (name, one-sentence goal, how everyone will know it worked). Publishes a public project page with no Shares, no money and no reviewers. Sign-up is asked for when the button is pressed.
- Build with contributors (`/start/contributor`): steps What, Work, Reviewers, Shares, Review. The publish step is BUILT-OFF without kit addresses.
- The start checklist: set up a place to work, share your idea, raise money, run it together. The contributor build removes the workspace, raise and run steps, leaving the idea step.

**Project page (`/launchpad/$id` and related)**
- Contributor project tabs: Overview, Contributions, Decisions, Work, Discussion, Boards, Updates, Treasury (labelled Funds), Manage. Decisions, Work and Track record appear only with a DAO (BUILT-OFF in the pilot build). Milestones appear only with milestone unlocks. Updates, Boards and People & agents appear once used, and always to the founder.
- Idea page tabs: Overview, Discussion, Boards, Updates, Manage.
- Manage is a small edit-or-remove panel, not a sale panel.

**Work (`/work`)**
- A board of requests and tasks in five lanes: Open, To accept, In progress (includes sent back), In review, Done. A strip at the top shows what needs the signed-in person. Each lane loads with its own retry. A lane that failed is not drawn as empty.
- Signed out: the open requests as a grid, with one line saying where tasks would show.
- Each card has one action: offer, open, accept, hand in, hand in again, or check.

**You (`/portfolio`)**
- Label "You". Heading "Your projects" (build-specific: "Your work"). Shows the person's projects and record. Appears in navigation only when raises are offered or someone is signed in.

**Invites (`/invite/$code`)**
- Claims an invite in the browser and offers app download links. The app navigation is hidden on invite pages.

**Admin (`/admin`)**
- For people who run the server. Requests are signed with the signed-in passkey. Others are told what is missing (not signed in, not an operator, no admin API, passkey locked) and given the next step. BUILT-OFF in the default configuration.

**Public scorecard (`/p/$slug`)**
- Readable signed out. Made to be shared.

**Sign-up and sign-in dialogs**
- Opened by window events. Does nothing if an identity already exists in the browser.

**Layout, phone and desktop (`web/`)**
- Below 768 px: a top bar with logo, search icon and bell, and a bottom tab bar with Home, Projects, Start (centre), Work, You. Lists "More places" links on Home (Explore, Boards; Messages, Bookmarks, Rooms when signed in).
- From 768 px: a top bar with the logo, a search box (from 768 px, the `md` breakpoint), the sections Home, Projects, Work and You (You only when raises are offered or someone is signed in), the bell and Messages (signed in only), a Start button, and the account menu. On social pages (Home, Explore, Boards, Messages, Notifications, Bookmarks, Profile, Search, threads) a side menu sits right beside a centred timeline, holding Explore, Boards, Rooms, Bookmarks and Post (Post signed in only). From 1280 px a right rail of projects, trends and people to follow sits beside it. Projects, Work, You and Start use the full centred width, with no side menu.
- The default look is light. The dark violet look and System are settings, under Appearance in the profile menu. The owner chose the light look again on 3 Dec 2026, after trying violet as the default.

**Layout, `app/`**
- Phone-first. A desktop layout from 1024 px is a PLANNED option, not built, and not chosen by the owner (OPEN; `docs/next-version/CLIENT-CHOICE.md`).

## 5. Core flows

**5.1 Sign up with a passkey (BUILT-ON)**
1. Open Sign up. Enter a required Name and an optional About.
2. Tick Terms of use and the age box (18+).
3. Choose Create with a passkey (labelled Recommended where the device supports it).
4. The passkey account is created. A recovery-key offer appears at the app root.
5. Name and About are saved.
- Passkey sign-in works only in the browser where it was set up. On another device, the recovery key is needed.
- Passkeys cannot be created over plain http (section 8).

**5.2 Sign up without a passkey (BUILT-ON)**
1. Choose Create without a passkey. The key is made in this browser and the name is saved. The page reloads.
2. The contributor build notes: "You'll need a passkey to be paid for work."
- When a no-passkey account is nudged to save its recovery key is OPEN. The nudge is in the profile menu and the recovery banner; timing was not traced.

**5.3 Sign in with a recovery key (BUILT-ON)**
1. Open Sign in. Paste the 64-character hex key the app showed, or an `nsec1` key from another app.
2. Agree to terms and confirm the age box if required.
- A new browser with no account needs this key.

**5.4 First post (BUILT-ON)**
1. Signed-in Home shows the composer. Choose General or a board.
2. Optionally add a photo. It is uploaded and its link is put on its own line (a markdown image on boards).
3. Post. Limits for accounts under 24 hours old (default): 20 posts per hour and 60 project records per day (`crates/buzz-relay/src/config.rs`).

**5.5 Join a board (BUILT-ON, step wording OPEN)**
1. Open Boards, then a board. Anyone in the community can read it.
2. The Joined filter lists the boards the person has joined. The findings do not confirm a separate join button; treat the exact action as OPEN.

**5.6 Start a contributor project (BUILT-OFF in the pilot build)**
1. Start, then Build with contributors. Steps: What, Work, Reviewers, Shares, Review. A project from the Projects board can be started with `?project=&author=`.
2. Publishing creates a DAO in one transaction (ContributorKit). The founder is the only holder. The first work budget is Shares-only (no money, no reviewer bond). The transfer lock is set. The contract reads everything back and reverts on any mismatch.
- Without kit addresses in the build, the app cannot start one. For a no-chain project, use Quick start (section 4, Start (`/start`)).

**5.7 Offer help and get Shares for accepted work (BUILT-ON for the record; Shares BUILT-OFF in the pilot build)**
1. A contributor offers help on a work card and accepts the task.
2. Work is handed in as a claim against a work area in the project's budget.
3. Reviewers judge the claim. A reviewer approval quorum releases the stake and the reserved payout. An objection quorum slashes the stake.
4. Holders vote the award of Shares on the lighter vote (about 2 days per `docs/v3-review/CONTRIBUTOR-KIT.md`; not a code constant).
- Marking a task done does not move USDC. Task rewards are contribution points (`docs/contributor-payments.md`).
- A contribution story shows the date, the transaction, the reviewers and verified evidence.

**5.8 Weekly updates, promises and track record (BUILT-ON)**
1. The founder posts an update on the project's Updates tab.
2. Promises are kept or missed; a milestone challenge flow exists for projects with milestone unlocks.
3. Outcomes appear in the Home Updates tab, on the You page, and on the public scorecard `/p/$slug`.
- An AI draft of the weekly "What happened" line exists on the server (`/llm/manager/draft`) and is BUILT-OFF. Its UI wording is not confirmed in the app code.

**5.9 Moderation (BUILT-ON)**
1. Any signed-in reader can report content. Board reports go to moderators with the reporter hidden.
2. A board moderator can lock, pin, mute for a set number of days with a reason, remove with a public reason, edit rules, and close or dismiss a report. Actions are written to the public board log (kind 45004).
3. Operators review escalated reports with `./run.sh reports` (no staffing rota is defined; section 10). Takedown steps are in `docs/operator-takedown-and-data-requests.md`.

## 6. Projects and money

**6.1 Two money products share the repo**
- The **pot** (phone app `app/`, contracts `contracts/pot`): backers join a project's pot for Shares. Team spending runs through a capped allowance and a two-signer pair. Work is paid through a task queue. The pot runs on play dollars on a test chain.
- **Contributor projects** (web client `web/`, contracts `contracts/src`, ContributorKit V1, V2, V3): a DAO is created with the founder as the only holder. Shares are awarded for accepted work. No money moves in this path.
- They use different contract stacks. The pot uses Treasury, Pair, TaskBook and Vester. Contributor projects use a patched Majeur DAO, TreasuryMandate and ClaimStake.

**6.2 Shares**
- Contributor Shares are awards only, with no yearly issuance cap. Transfers between wallets are locked at birth. In V2 the market is the one transfer-exempt address (`contracts/src/ContributorKitV2.sol`); all other transfers stay locked.
- Lifting a project's transfer lock needs a vote, announced 30 days ahead (V2).
- Pot Shares: a backer buys in at the price the pot sets that second. Founder Team Shares follow the ordinary grant rule (13-unit cliff inside 104 units of vesting). Only the earlier backers' claim grants are protected, for 365 days (Vester `PROTECTED_LENGTH`, EarlierGrants).

**6.3 Budgets and claims**
- A budget is a Shares-only work budget. Work is split into work areas. A claim is judged by reviewers (6.1 and 5.7).
- Agreed-quantity awards are PLANNED only.

**6.4 The pot (BUILT-OFF in every public build; BUILT-ON contracts on a local chain)**
- A backer joins and pays dollars. The platform keeps a join fee of 2% by default; the ceiling is 5% (`MAX_FEE_BPS 500`).
- A backer can take out any day. Taking out burns the backer's Shares for a slice of the pot, with no vote, even when the door is shut. If money is set aside for a taken task, the backer is paid cash without it and gets a note for the rest, settled when the task ends.
- Team spending: a daily allowance moves a founder-set share of the pot into a box. The rate is capped at 0.20% per period, default 0.10%. The box holds at most seven days' worth. The runner, or an agent within its limit, draws from it.
- Pair: every money call needs both signers of a two-signer runner. Either signer may check in alone. No single-signer spend.
- Check-in: a weekly check-in is required. Two missed units shut the door and stop allowance and vesting. After 26 units of quiet, anyone may wind the project down. On a real network the time unit is exactly 7 days; test networks allow any multiple of 168 seconds.
- Task queue (TaskBook, one per project): a task names a payee or is open, has a dollar maximum of up to 5% of the pot, and waits a notice of 14 days plus 12 hours per 1%. It is then taken (money leaves the pot) and paid in full, in part, rejected, or returned at its deadline. Caps: at most 10% of the pot taken in any 28 days; at most 8 open tasks.
- Team pool (Vester): a grant has a 13-unit cliff inside 104 units of vesting. Forfeit needs one unit of notice. The Team pool is capped at 100,000,000 Shares.
- The play dollar (PlayDollar) is test-only. It pays 1,000 once per account and refuses to deploy off a test chain.
- Holders' pause (park-a-third) is built and off by default. When on, a third of backer Shares parked for a day blocks draws and task announcements. Take-outs are never blocked.
- Every pot money sheet states: "The contracts behind these screens are new and have not been audited."

**6.5 Raises and trading (BUILT-OFF)**
- Raise by auction (DaoLaunchKit, Uniswap CCA, GraduationExecutor). Off in the launch build. Needs `VITE_DAO_LAUNCH_KITS`.
- Backing pool (BackingPool, BackingPoolFactory): a constant-product curve, one pool per project. Backing units are a ledger, not Shares. A buy pays a fee of up to 5% (`feeBps`, capped at 500), owed to the project's DAO treasury and never to an operator; sells carry no fee (`contracts/src/BackingPool.sol:50-51, 80, 282, 487`). Built and tested locally; not deployed; not audited.
- Weekly sale of existing Shares (SecondaryMarket): works only in a trial build with a market factory and `VITE_TRADING_TRIAL=1`. The pilot build leaves both out.
- Other N-series contracts (work bounty, open bounty, CREATE token with no payout, court, payouts to holders, remix bonds) each sit behind their own empty `VITE_` switch. Their contracts say "for test networks".

**6.6 Platform fees and the platform stake**
- The pot's join fee (2% default, 5% ceiling) is built but off. No platform fee was found in ContributorKit V1, V2 or V3.
- The backing pool's buy fee (up to 5%, section 6.5) is owed to the DAO treasury, not to the platform.
- A raise fee of 3% and an exit fee of up to 10% exist in `contracts/next` (not in the launch build).
- The platform stake (about 1% of each project, held in a vault that cannot vote or sell) is PLANNED. Its design is in `docs/next-version/STAKE-DESIGN.md`.
- The fee plans in the docs conflict (OPEN; section 10).

**6.7 Networks**

| Network | What is there | State |
|---|---|---|
| Local chain 31337 | Pot contracts (Launcher, play dollar) via `scripts/dev-chain.sh`; `contracts/pot/deployments/pot-31337.json` | BUILT-ON, local development only |
| Sepolia 11155111 | Contributor kit V1 and a V5 set, work bounty, payouts factory, court and others, per `contracts/deployments/*.json` and `docs/sepolia-testnet.md` | BUILT-ON deployments; off in the pilot build unless `VITE_CONTRIBUTOR_KITS` names them. The V5 set's date is not recorded. Weekly-rounds copy unused. |
| Base 8453, Base Sepolia | Presets only. Base is marked mainnet and needs `VITE_ENABLE_MAINNET=1`. | BUILT-OFF |
| Mainnet | Nothing deployed. | Not started |

The pot is not deployed on Sepolia or mainnet.

**6.8 Audit and gates**
- No contract line has an external audit. `docs/v3-review/AUDIT-SCOPE.md` covers the raise path only. It does not cover `contracts/pot`, which carries the join and leave money the app uses.
- Gates before any real money (PLANNED): an outside audit of the pot and any later batch; counsel answers; a frozen contract batch; caps in code; the numbers record checked against the chain; one full cohort cycle; then a small, capped real-money pilot with named people (`docs/next-version/MVP-PLAN.md` section 9).
- Owner rule (DECISION, `docs/v3-review/BEAR-MARKET-MONEY.md`): Creaton never holds anyone's money. Money moves from payer to payee, or into a contract nobody at Creaton controls.

**6.9 Business numbers in the docs (not product facts)**
- Revenue today: zero. The pot's join fee is the only built path that pays the platform, and the pot is not deployed; the contributor kits carry no platform fee.
- The "130M to 210M" range is company value at 3 to 5 times Upside income (about 42.2M a year of fees in that case), not a fee total (`docs/next-version/COMPETE-AND-EXITS.md` section 6).
- The owner's stated goal is a platform worth at least 1B dollars (2026-12-01). How the stake gets there is open (section 10).
- Counsel has given no written view on sale payouts, the no-dividends line, or whether Shares are securities.

## 7. Server and hosting

**What runs**
- Relay: `buzz-relay`, a Rust server. The workspace has 22 crates on this branch (`Cargo.toml`).
- Postgres 17 (migrations 0001 to 0076, auto-migrate off in `compose.yml`, on in `.env.example`).
- Redis 7 (password required). Not backed up.
- S3-compatible storage: Silo or MinIO, path style. Holds the media bucket (`buzz-media`).
- A git data volume for git smart HTTP.
- Caddy (optional, `compose.caddy.yml`) for TLS when `BUZZ_COMPOSE_TLS=true`.
- Container ports: 3000 (HTTP, host port `BUZZ_HTTP_PORT`), 8080 (health), 9102 (metrics).

**Required settings** (`crates/buzz-relay/src/config.rs`, `deploy/compose/README.md`): `DATABASE_URL`, `REDIS_URL`, S3 settings, `BUZZ_RELAY_PRIVATE_KEY` (must stay stable), `BUZZ_GIT_HOOK_HMAC_SECRET`, `RELAY_URL`, `RELAY_OWNER_PUBKEY` (64 hex), `BUZZ_CORS_ORIGINS`, `BUZZ_DOMAIN`.

**Endpoints (summary)**
- Nostr bridge: `/events`, `/query`, `/count` (POST), NIP-98 signed; `/query` routes NIP-50 search to Postgres full text.
- Metadata and health: `/info`, NIP-11 at `/`, `/.well-known/nostr.json`, `/health`, `/_liveness`, `/_readiness`.
- Media: `/upload`, `/media/upload`, `/media/{sha256_ext}`.
- Git: smart HTTP under `/git/{owner}/{repo}`; policy hook at `/internal/git/policy`.
- Invites and access: `/api/invites` (mint, list, revoke, claim), `/api/join-policy`, `/api/invites/accept-policy`.
- Community: `/communities` (directory, off by default), `/self-serve/communities` (off), `/operator/communities*` (operator keys only).
- Read state: `/buzz/v1/me/sidebar` and `/buzz/v1/me/read-state` (needs `BUZZ_V1_ENABLED=true`).
- Moderation reads: `/moderation/reports`, `/moderation/audit`, `/moderation/restricted`.
- Off unless configured: `/llm/*` (AI), `/gifs/*` (needs a KLIPY key), `/sponsor`, `/push/web`, `/auth/siwe/*`, `/api/admin/v1` (needs `BUZZ_ADMIN_HOST`).

**Access**
- Sign-up mode: `BUZZ_REQUIRE_RELAY_MEMBERSHIP` defaults false in code. `.env.example` sets it true. `.env.creaton.example` sets it false. The README (First start step 8) says "Nobody gets in without one." This is OPEN (section 10).
- Per-community invite-only is possible on a self-serve server.
- Authentication: NIP-42 on WebSocket; NIP-98 for HTTP; the server does not parse passkeys. Passkey checks happen on chain, only when `BUZZ_EVM_AUTH` is on (BUILT-OFF).
- Age box: `BUZZ_AGE_ATTESTATION_REQUIRED`, on in `compose.creaton.yml`.

**Limits** (defaults, then Creaton env)
- Human WebSocket events: 10 per second; Creaton 40 per second.
- Human messages: 60 per minute; Creaton 300 per minute.
- Human API calls: 300 per minute. GIF searches: 30 per minute.
- Boards: 5 per person per day.
- New accounts (under 24 hours): 20 posts per hour; 60 project records per day; media uploads off in the Creaton env.
- Self-serve communities: 30 creates per hour per signer by default.
- There is no per-account storage quota. The env file says so.

**Moderation and operator tools**
- Moderation kinds: reports (1984), resolutions (9044), bans and timeouts (9040 to 9043), board moderation (9045 to 9053), public board log (45004).
- Operator command line: `buzz-admin` (add and remove members, generate keys, migrate, storage snapshot, partition audit, product feedback, reports, communities, deletions, reconcile channels).
- Pilot commands: `./run.sh daily`, `due`, `founders`, `reports`. Tested against seeded records per the gate doc.
- Takedowns: `docs/operator-takedown-and-data-requests.md`, log template, community deletion doc.

**Data and privacy**
- Audit log: per-community hash chain, on by default. Records NIP-42 auth success and failure. Docs say to turn it off only where the deployment does not need it.
- Backups: `deploy/compose/backup.sh` runs while the server is up. It dumps Postgres first, then copies the media bucket, git data and settings. Output is encrypted to an age public key (`BUZZ_BACKUP_AGE_RECIPIENT`); the server keeps only the public half. Redis is not backed up. A restore refuses if `.env` has a different relay private key. A plain folder needs `BUZZ_BACKUP_ALLOW_UNENCRYPTED=true`.
- A restore rehearsal is required before inviting people. The record shows it as not done (PILOT-REPORT.md, blank row).
- Logs rotate at 5 files of 10 MB per service.
- Terms and privacy: drafts in `docs/policies/` with about 50 and 56 bracketed lines. They say counsel has not reviewed the changes. The compose start guard refuses files that still contain brackets.
- Public project records: readable without sign-in on an invite-only server when `BUZZ_PUBLIC_PROJECT_READS=true` (cache 30 s; shared budget 300 per minute; 120 per address per minute). On an open-sign-up server it changes nothing, because everyone can already read (`deploy/compose/.env.creaton.example`; `crates/buzz-relay/src/config.rs:686-689`).
- Browser error reports: off. The Creaton phone app (`app/`) has no error-report module (grep found none).

**Hosting and monitoring**
- Hosted by `deploy/compose`. The provider, server size and domain for the pilot are not specified in the repo. `deploy/ovh` and `deploy/local` were not reviewed.
- Uptime checks (external): `/health` returns 200 with text "ok"; `/info` returns 200 with keyword "access". The alert test is blank in the pilot record.

## 8. Quality

**Recorded checks (not re-run for this spec)** (`docs/next-version/LITE-PLUS.md`, "Checked on this branch" and "Since then")
- cargo fmt, cargo check, and clippy with warnings as errors: clean.
- Rust tests: 4,033 pass, 1,246 ignored (they need Postgres). The flaky `buzz-cli` symlink test now uses its own temp folder.
- The server's database tests (CI's Postgres lane): 1,231 passed. One partition-lock timing test failed once in about 1,800 runs, only while a Docker build loaded the disk; cause unknown, no data lost.
- The server's end-to-end tests: 122 passed.
- Unit tests: app 2,113; web 3,574; creaton-core 1,286 (5 Dec 2026).
- Type checks, Biome and knip: clean.
- Browser suites: the mocked web smoke project 1,010 passed, 41 skipped; the hosted social suite three runs in a row at 24 passed, 2 skipped; `app/`'s suite 162 passed, 1 skipped; the screen audit 143 stops passed, 1 skipped.
- Journeys on a real server: invite-only 12 of 12; a project's whole loop on an open server 12 of 12 and invite-only 11 of 12 (1 skipped); self-serve communities 2 of 2; error reporting 2 of 2; the pilot build 12 of 12; the pot's room 55 of 55 checks and its full loop 5,885 checks.
- Contracts (forge, solc 0.8.37, as CI runs it): `contracts/pot` 737 of 737; `contracts` 1,117 passed, 2 skipped.
- Against a fork of Sepolia: the contributor journey 2 of 2, the raise journey 1 of 1, the launch kit's fork test 2 of 2, the deploy rehearsal (no `--broadcast`) clean.
- The `runtime-web` image builds (377 MB) and serves the web app against local Postgres, Redis and MinIO.

**Not run on lite-plus, per its own report**
- `just test` as one command (its parts ran); the `runtime-creaton` image; the image through `deploy/compose` with TLS; a real Sepolia deploy (`sepolia-deploy.sh --broadcast`, needs the owner's key); `scripts/ci-selection.test.mjs`.

**Test inventory (counted at bc1d6b504)**
- `web/tests/e2e`: 147 mocked specs. `web/tests/e2e-real`: 19 real-server specs. 166 Playwright specs under `web/`.
- `app/`: 44 `*.spec.ts` files and 231 unit test files.
- `contracts/pot/test`: 71 Solidity test files, including invariant and fuzz tests. A mutation script exists.

**Gates**
- `scripts/mvp-gate.sh`: PILOT = app-real-loop-e2e, pot-full-loop. LATER = eight journeys. OUTSIDE = empty.
- About 30 `*-e2e.sh` scripts are in no set. The web social, pilot, contributor, invite-only, passkey and work journeys are among them. The runner prints a warning for each on every run. `scripts/test-mvp-gate.sh` fails while any exists (static reading; not run).
- Nightly and manual CI (`.github/workflows/mvp-gate.yml`) runs only one job: `just pot-full-loop`. It does not run any web suite.
- The hosted social suite (`scripts/web-social-hosted-e2e.sh`, the Stage 1 gate) passes but is not in `scripts/mvp-gate.sh`.
- Chain journeys on the web client run on `scripts/dev-chain.sh`, which deploys the launch kit, the contributor kit and the pot. The contributor journey passes on it in both builds (2 of 2 each).

**Known gaps**
- No real phone test by anyone. The installed web app was checked on an iPhone simulator (iPhone 17, iOS 26), which cannot test passkeys or a real https address. The passkey path on a real phone is the hand test left. Android is not tried.
- Passkeys cannot be created over plain http. The web passkey page checks for a secure context. `app/` does not. Photo upload over http was fixed by bundling SHA-256 (commit 3e4cc71e0; verified on a LAN server, not on a phone).
- The phone passkey account path is proven only on a local chain with a software passkey and stand-ins for bundler and sponsor (`docs/next-version/PHONE-PATH-REPORT.md`).
- The pot has no external audit or internal review beyond its tests and mutation script.
- The pot's join and leave path has not been used by a person.
- Moderation has no defined staffing, hours or response time.
- The docs describe a pilot gate (`web-pilot-e2e`, `web-restricted-holder-e2e`, `web-passkey-contributor-e2e`, `web-work-e2e`). On this branch only `web-pilot-e2e` was run (12 of 12); `web-restricted-holder-e2e` needs a chain world this branch does not set up.
- A raise launch at the form's largest sizes (16 team seats, 8 milestones, 32 reviewers) needs about 26.9M gas, over the 16,777,216 cap for one transaction. The app now asks the network first and refuses an over-cap launch before the wallet signs. The contributor launch fits (at most 9.55M). Section 10, item 21.
- `LAUNCH-READINESS.md` is not on this branch. The copy on the v7 checkout describes a different line (Council and Launcher).
- Error reporting: browser-only, off, and not wired into `app/`.

## 9. Not in scope now

- Raises, auctions, backing pools, weekly sales, trading, investing (all BUILT-OFF; no audit, no deployment on mainnet).
- The CREATE token and any pairing of projects with it (owner decision, section 10).
- Court, payouts to holders, remix bonds, forecasts, open bounties (BUILT-OFF).
- The desktop app, the mobile app, push delivery to devices (NIP-PL, kind 30350), huddle audio, device pairing, tunnel, mesh, SDK broker, agent harness (cut). Browser push alerts stay in code, off until `BUZZ_WEB_PUSH_*` is set.
- AI helpers and the AI manager draft (BUILT-OFF until the operator sets keys).
- Projects board, code browsing, helper budgets (BUILT-OFF in the contributor build).
- Passkey wallet sign-in on the server (BUILT-OFF).
- Platform stake and any platform fee on contributor projects (PLANNED).
- Paid hosted tier (PLANNED; no billing code).
- Earlier backers' claim page, holders' pause, legacy money screens (BUILT-OFF).

## 10. Open questions

1. **Which image creaton.io runs.** Settled: `runtime-web`, checked on the live site at the 4 Dec 2026 deploy.
2. **Invite-only or open sign-up.** creaton.io requires membership (invite-only). `.env.creaton.example` still says open, so a new server from the example starts open.
3. **Chain settings on creaton.io.** Whether `VITE_CONTRIBUTOR_KITS`, `VITE_CREATON_LAUNCHER` and related values are set decides whether contributor projects are on. No env with values is in the tree.
4. **Which launch order.** Decided on 2026-12-04: the 2026-10-19 order (social, then contributor projects without a raise, then a raise after audit). The 2026-12-02 pot-first plan is marked superseded on this point.
5. **Which client is the one client.** Decided on 2026-12-04: `web/`. The Docker default target is now `runtime-web`, which serves it.
6. **Whether the pot ships at all.** MVP-V6-5 and LITE-PLUS describe the pot as the line. The launch plan does not settle it.
7. **CREATE.** The owner's 2026-12-01 decision is no pairing. NEXT-VERSION-PLAN makes CREATE the project-zero token. MVP-PLAN takes CREATE out of the invite build.
8. **Fee model.** The sources give: 2% join fee only (MVP-PLAN); 3% raise cut, 1% pool trades and 5% exit fee (NEXT-VERSION-PLAN); 3% sale fee, 2% pot fee parked, 5% on cash-for-work (COMPETE-AND-EXITS). The code also has a backing pool buy fee of up to 5% to the DAO treasury (`contracts/src/BackingPool.sol`). Not decided by a decision row.
9. **Paid tier price.** 25 dollars a month, 300 dollars a year, or 20 to 30 dollars a month, depending on the document.
10. **Founder split.** The owner says each founder sets it within a range. The kit's one-third cap must become a setting. The docs also cite 25% and a 50% kit constant.
11. **Bear-year income.** About 50,000 dollars (NEXT-VERSION-PLAN) or 27,830 dollars (DIRECTION-REVIEW).
12. **Platform stake mechanics.** One-off grant or share of each mint; 1% of what; visibility to invited founders before counsel.
13. **The owner's 1B goal.** The owner's stated goal (2026-12-01) is a platform worth at least 1B dollars; no document yet shows how the numbers reach it.
14. **Theme default.** Settled: light (owner, 3 Dec 2026). LOOK-AND-TEXT-PLAN still describes violet as the default and needs updating.
15. **"Draft from the record" wording.** Found in docs only, not in `app/src`.
16. **Moderation staffing.** Not defined anywhere.
17. **Legal.** Counsel view on sale payouts, the "no dividends, ever" line (which conflicts with sale proceeds if added), and whether Shares are securities. Counsel has seen only terms and weekly-sale questions.
18. **Pilot A.** Whether the owner runs it; the yes line may still change.
19. **Public project reads on open servers.** Resolved in the source: on an open-sign-up server `BUZZ_PUBLIC_PROJECT_READS` changes nothing (section 7).
20. **Founder-set round prices.** Described as built on another branch; no matching code here.
21. **Raise size limits.** The launch form offers up to 16 team seats, 8 milestones and 32 reviewers, about 26.9M gas, over the 16,777,216 cap for one transaction. Owner decision before any raise: lower what the form offers (about 2 seats and 4 milestones fit with room), or make a seat cheaper in the contracts during the audit. Not needed for steps 1 and 2.

## Sources

Paths are relative to `/Volumes/ExternalSSD/Applications/creabuzz-v6.5/`.

- **Product direction and decisions:** `docs/v3-review/DIRECTION.md`; `docs/v3-review/DECISIONS.md` (D137, D200, D223); `docs/v3-review/STATUS.md`; `docs/v3-review/STATUS-2026-10-22.md`; `docs/v3-review/SOCIAL-MVP-ROADMAP-2026-10-19.md`; `docs/v3-review/BEAR-MARKET-MONEY.md`; `docs/next-version/LITE-PLUS.md`; `docs/next-version/LITE.md`; `docs/next-version/MVP-PLAN.md`; `docs/next-version/MVP-V6-5.md`; `docs/next-version/COMPETE-AND-EXITS.md`; `docs/next-version/DIRECTION-REVIEW.md`; `docs/next-version/CLIENT-CHOICE.md`; `docs/next-version/STAKE-DESIGN.md`; `docs/next-version/LOOK-AND-TEXT-PLAN.md`; `docs/NEXT-VERSION-PLAN.md`.
- **Web client (`web/`):** `web/src/app/AppNav.tsx`; `web/src/app/lib/build-gates.ts`; `web/src/app/TestnetTag.tsx`; `web/src/app/routes/*.tsx`; `web/src/features/launchpad/lib/raises-offered.ts`; `web/src/features/launchpad/lib/contributor-only.ts`; `web/src/features/launchpad/lib/launch-tabs.ts`; `web/src/features/launchpad/chain-config.ts`; `web/src/features/social/ui/SocialHomePage.tsx`; `web/src/features/social/ui/SocialShell.tsx`; `web/src/features/board/ui/BoardModeration.tsx`; `web/src/features/board/ui/BoardModerationPanel.tsx`; `web/src/features/start/ui/StartPage.tsx`; `web/src/features/start/ui/QuickStartForm.tsx`; `web/src/features/work/lib/work-board.ts`; `web/src/features/identity/ui/OnboardingDialog.tsx`; `web/src/features/identity/ui/ProfileMenu.tsx`; `web/src/features/communities/lib/access.ts`; `web/src/features/communities/use-self-serve.ts`; `web/src/features/moderation/ui/AdminDashboardPage.tsx`; `web/src/shared/lib/error-report.ts`.
- **Phone app (`app/`) and pot UI:** `app/src/lib/pot-network.ts`; `app/src/lib/legacy.ts`; `app/src/features/pot/pot-words.ts`; `app/src/features/pot/TakeOutSheet.tsx`; `app/src/features/launch/LaunchSheet.tsx`.
- **Relay and config:** `crates/buzz-relay/src/router.rs`; `crates/buzz-relay/src/config.rs`; `crates/buzz-relay/src/tenant.rs`; `crates/buzz-relay/src/api/self_serve.rs`; `crates/buzz-relay/src/api/invites.rs`; `crates/buzz-relay/src/api/manager/mod.rs`; `crates/buzz-relay/src/handlers/product_feedback.rs`; `crates/buzz-core/src/kind.rs`; `crates/buzz-auth/src/rate_limit.rs`; `crates/buzz-audit/src/lib.rs`; `crates/buzz-search/src/query.rs`; `crates/buzz-admin/src/main.rs`; `Cargo.toml`; `migrations/`.
- **Deployment:** `Dockerfile`; `deploy/compose/compose.yml`; `deploy/compose/compose.creaton.yml`; `deploy/compose/compose.caddy.yml`; `deploy/compose/.env.example`; `deploy/compose/.env.creaton.example`; `deploy/compose/README.md`; `deploy/compose/backup.sh`; `deploy/compose/run.sh`; `scripts/dev-chain.sh`.
- **Contracts:** `contracts/pot/README.md`; `contracts/pot/DEPLOYMENTS.md`; `contracts/pot/src/Launcher.sol`; `contracts/pot/src/Treasury.sol`; `contracts/pot/src/TaskBook.sol`; `contracts/pot/src/Vester.sol`; `contracts/pot/deployments/pot-31337.json`; `contracts/src/ContributorKit.sol`; `contracts/src/ContributorKitV2.sol`; `contracts/src/ClaimStake.sol`; `contracts/deployments/dao-launch-kit-11155111.json`; `contracts/deployments/v5-sepolia-11155111.json`; `contracts/next/src/Launcher.sol`; `docs/sepolia-testnet.md`; `docs/contributor-payments.md`; `docs/v3-review/AUDIT-SCOPE.md`; `docs/next-version/PHONE-PATH-REPORT.md`; `docs/next-version/TRY-IT.md`.
- **Quality and gates:** `scripts/mvp-gate.sh`; `scripts/test-mvp-gate.sh`; `.github/workflows/mvp-gate.yml`; `docs/v3-review/PILOT-RUNBOOK.md`; `docs/v3-review/PILOT-REPORT.md`; `docs/v3-review/MVP-GATE-CI.md`.
- **Policy and operations:** `docs/policies/TERMS-DRAFT.md`; `docs/policies/PRIVACY-DRAFT.md`; `docs/policies/README.md`; `docs/operator-takedown-and-data-requests.md`; `docs/error-reporting.md`.
