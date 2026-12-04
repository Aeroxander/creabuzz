# Creaton Lite-plus

Status: the `lite-plus` branch, cut from `lite` on 29 November 2026. The full line before any cut is the tag `v6.5-full`.
Money is play dollars on a test network. Nothing here is legal or tax advice.

## What this branch is

`lite` plus the parts of `v6.5-full` that a DAO launchpad with social features needs, where anyone can start their own
community. Put back:

- The old web app (`web/`) and the moderation dashboard (`admin-web/`), with `packages/creaton-core` in full.
- The earlier contract lines (`contracts/src`, `contracts/next`, their tests, scripts and deployments, and the library
  submodules they use) and the scripts for the raise flows, simulations and Sepolia deploys.
- The server side for them: the HTTP admin API, operator provisioning, self-serve communities, the communities list, the
  `/buzz/v1` read-state API (unread markers), wallet sign-in routes, GIF search and the NIP-IA identity archive.
- Their wiring: Justfile recipes, CI jobs, lefthook lanes, workspace entries and the keeper's service units in `deploy/ovh`.

`app/` and `contracts/pot` are exactly as on `lite` and still work.

## What is still cut

- The desktop app, the mobile app, push delivery to devices (NIP-PL; browser push alerts stay in code, off), huddle audio, the tunnel, the inter-relay mesh and the SDK broker.
- The 19 agent and tooling crates (`buzz-acp`, `buzz-agent`, the backends and the rest) and the `buzz-cli` commands for the
  launchpad, team, projects and org chain. The shell journeys `cli-milestone-e2e.sh` and `cli-no-raise-e2e.sh` need those
  commands, so they stayed cut too.
- The desktop-only scripts, the virtua patch (only the desktop used it), `normative-corpus.json`, `model-capabilities.json`
  and `e2e-git-perms.sh`.
- Server parts that need cut crates: the mesh demo echo and the push and huddle-audio settings.
- Docs for all of the above. Many older docs still name `desktop/` and `mobile/` as history.

## Which client the image serves

Since 4 December 2026 the default is the web app (the owner chose `web/` as the launch client). A plain `docker build .`,
the `runtime` target and the `runtime-web` target serve `web/` and `admin-web/` (the dashboard stays off until
`BUZZ_ADMIN_HOST` is set). `--target runtime-creaton` serves the phone-first app from `app/`, with the admin dashboard off.
The `runtime-debug` target still carries `app/`. Compose (`deploy/compose/compose.creaton.yml`) builds `runtime-web`
unless `CREATON_IMAGE_TARGET=runtime-creaton` is set in `.env`; it passes both apps' `VITE_*` settings, and each target
ignores the other's (Docker may warn about unused build arguments).

## Checked on this branch

Everything that needs no database and no browser passes, apart from the one flaky test below: `cargo fmt`, `cargo check` and `clippy -D warnings` over the
workspace; Rust library and binary tests (4,033 pass, 1,246 ignored because they need Postgres, 1 flaky, see below); `app`
(2,113), `web` (3,500, 2 skipped) and `creaton-core` (1,281, 2 skipped) tests; type checks and Biome for `app`, `web`, `admin-web` and `creaton-core`; knip; the root
script tests. The web and admin bundles also build from only the files the Dockerfile copies.

**Since then (4 December 2026):**
- The whole mocked web smoke project passed on the day's last commit: 1,010 passed, 41 skipped, none failed (32 minutes).
- The hosted social suite (`scripts/web-social-hosted-e2e.sh`, the Stage 1 gate) passed three runs in a row on the
  last commit (24 passed, 2 skipped each), after two causes of earlier intermittent failures were fixed:
  - **Sending a message:** your own copy was sent only after the recipient's was confirmed, so leaving the page in
    between lost it from your side. Both copies now go at once, and a message reads "Sending…" until stored.
  - **The founder's follower news:** the project page marks the follower count it shows as seen. A slow first read
    on a cold server answered after the follow and counted it as seen. The test now waits for the page's own count
    first; when it fails, it says why.
  - A failing suite keeps the server log in `target/web-social-relay.log`.
- **Installed on an iPhone (simulator, iPhone 17, iOS 26):** Safari's Add to Home Screen picks up the name, icon and
  full-screen mode. Faults found and fixed:
  - **Blank when opened offline.** The first page loaded its scripts before the worker took it over, so the worker
    never kept them; the next offline open found the page but no scripts. The page now names the files it loaded to
    the worker (those are kept first), and, opened from a home screen, asks for the whole build: scripts, styles,
    fonts and the wiki's database engine. The build writes that list to `/assets/build-files.json` (266 files, about
    2.2 MB compressed), so even a screen never opened online opens offline. A browser tab keeps only what it loaded.
    Checked on the simulator twice: a fresh install, and an installed app picking up a new build. Each time, after
    one online open, every listed file was kept, and with the server stopped Home and Projects open (Projects says
    the server didn't answer). The install browser test now follows the same path and needs the Home page, not just
    any content, offline. The bundle check fails when a built file is missing from the list.
  - **Tab bar under the home indicator.** The page now reaches the screen's edges (`viewport-fit=cover`), the phone
    tab bar keeps the home indicator's height free below it, and the side drawer and the notification prompt keep
    clear of the edges too (those two were not seen on the simulator).
  - Not covered by the simulator: passkeys and a real https address. Those still need a real phone.
- **Passkeys on a real server:** signing up with a passkey and signing in with it again after a reload
  (`web/tests/e2e-real/passkey-sign-in.spec.ts`, Chrome's virtual authenticator standing in for Touch ID) passes on the
  pilot build against a real server with an open community (`SPECS=… scripts/web-social-e2e.sh`). Its usual runner,
  `web-restricted-holder-e2e.sh`, needs the chain world this branch does not deploy. In the invite-only hosted run it
  cannot pass as written: the new account and the test's own reader are not members. A phone's own passkey (Face ID,
  iCloud Keychain) over https is still the hand test left.
- **The server's database tests** (CI's Postgres lane, `scripts/postgres-test-run.sh`, against local Postgres and
  Redis): all 1,231 passed after two fixes. Both failures came from the cuts, not from the server:
  - A test that a server which missed a community's closing still closes its strangers relied on a huddle-audio
    socket to make the community visible to the periodic check. Its sockets now register as real ones do, with one
    control each, and the test fails if the check stops enforcing members-only.
  - A board moderation test ran out of stack (2 MiB, debug build). The event ingest now keeps its inner work in a
    box, which halves the stack every caller uses (the deepest test now needs about 1.35 MB; a debug server's event
    task about 1 MB). Release builds were never near the limit.
  - One later full run, made while a Docker build loaded the machine, failed a partition-lock timing test that came
    with the upstream code; it passed alone five times out of five. One suspected cause was ruled out: a failed
    maintenance transaction does not keep its advisory lock (Postgres drops a transaction's locks when it aborts, and
    `pg_locks` showed none), and a change built on that idea made no difference. It did not come back in 40 runs of
    that test with the processor fully loaded, nor in 10 runs of all 52 partition tests at once: one failure in about
    1,800 runs, seen only while a Docker build loaded the disk. In it the other table (`delivery_log`) was left for
    later without an error naming it; the next scheduled maintenance tries again, and partitions are made months
    ahead, so a server loses nothing. The cause is still unknown.
- **The server's end-to-end tests** (CI's relay list, a debug server on port 3001): all pass, 122 tests (persona,
  teams, interop, threads, projects, invites, membership snapshots, room notes, departures, org graph, media). Three
  media tests named `localhost:3000` instead of the configured server and now use it. The media tests ran four at a
  time: all at once, a debug server answers some uploads with its "too many uploads at once" limit.
- **The invite-only journey** (`scripts/web-invite-only-e2e.sh`, a real server with self-serve communities): all 12
  pass (private communities, invites, bans, reports, board ideas to tasks, removing a message and a board post). Two
  specs still clicked the starter-boards button, which now lives on a project's page; they make the board from the
  sidebar instead, and the owner's open board shows the member's post under "1 new post" as designed.
- **The other server-backed web journeys** that need no chain, all on the day's last commit:
  - the hosted social suite again after the server changes above: 24 passed, 2 skipped (the sale tests, which the
    hosted build hides);
  - the social suite on the default build (the one that offers raises): 25 passed, 1 skipped. Its two sale tests were
    out of date: a founder's rooms card and idea steps now sit under "More to set up", and a project's record also
    names its own board. The tests open the section and expect the board;
  - starting your own community (`web-self-serve-e2e.sh`): 2 of 2; error reporting (`web-error-report-e2e.sh`): 2 of
    2; the pilot build with a stubbed server (`web-pilot-e2e.sh`): 12 of 12.
- **The dev chain** (`scripts/dev-chain.sh`) deploys the launch and contributor kits again, as on `v6.5-full`, plus
  the pot (step 6f, skipped on a rerun while its Launcher still has code). Up, a second idempotent run and `status`
  all pass, and so does `scripts/dev-chain.test.mjs` (6 of 6). On it the contributor journey passes in both builds,
  the pilot one and the default one (2 of 2 each).
- **The screen audit** (`scripts/web-screen-audit.sh`, about 26 minutes): 143 stops passed, 1 skipped (the check
  that only applies to the hosted build), 297 pictures, no two alike where they should differ. Stops that had gone stale now follow
  the app as it is: the shorter update dialog (one note, title under More options, help behind "Ask for help"), Quick
  start's three questions, a founder's "More to set up", and sign-up on a phone (Sign in, then "Create an account").
  "Draft from the record" is only offered with an AI service, which the audit's server does not run, so that stop
  now shows More options and checks the button is absent. The dark pictures were the light ones: the app starts
  light whatever the system says, so the audit now picks dark as a person does, in the saved theme setting.
- **A project's whole loop** (`scripts/real-loop-e2e.sh`, three browsers, the `buzz` command line and a stranger
  against a real server): open server 12 of 12; invite-only 11 passed, 1 skipped; invite-only with public project reads
  11 passed, 1 skipped. The skipped one is a stranger asking to join from a project's link, which needs an open server.
- **The pot's journeys on a real server and chain:** the holder room and seasons (`scripts/room-loop.sh`): 55 of 55
  checks; the join-and-leave loop in the browser (`scripts/pot-full-loop.sh`, seven worlds: a project from its start to
  a Take out, tasks and exit notes, the room, seasons, push alerts, pausing the team's spending, earlier grants): all
  pass, 5,885 checks.
- **The contract tests** (as CI runs them, solc 0.8.37): `contracts/pot` 737 of 737; `contracts` (the launch and
  contributor kits and the earlier lines) 1,117 passed, 2 skipped; the shared-core graduation artifact and the web
  claim selectors match that build.
- **`app/`'s browser suite** (`pnpm test:e2e`): 162 passed, 1 skipped. Two tests lagged behind deliberate copy that
  their unit tests already followed: the launch sheet names Creaton (the brand constant), and a payee in a sentence is
  the short address (`shortAddress`). They now expect those.
- **Against a fork of Sepolia** (a local anvil on the public node, nothing public changed):
  - the contributor journey (`web-contributor-e2e.sh --sepolia-fork`): 2 of 2. On a fork the award's transaction links
    to Sepolia's explorer, as it would for real; the spec expected the local chain's "no link" and now checks each
    case. The founder's largest transaction is 7.9M gas, under Sepolia's cap of 16,777,216 for one transaction;
  - the deploy rehearsal (`sepolia-deploy.sh`, no `--broadcast`): every contract checked, the largest deploy
    transaction 13.9M gas;
  - the raise journey (`web-sepolia-fork-e2e.sh`): 1 of 1, after it opens "More to set up" for the founder's rooms;
  - the launch kit's fork test (`SepoliaLaunchForkTest`): 2 of 2. It skips without a fork, so it had missed the fair
    terms rules (D74, D75, D77) and still launched a 60% founder with a fifth never locked and sent unlocked Shares
    between wallets. It now launches 200 to the founder against a sale of 400, all locked in two halves, shows a freed
    half by leaving with it, and expects a backer's exit over the 400 sold (locked Shares take no part in exits).
    **A raise launch is near the per-transaction cap, and the app offers launches that could never be sent.** Measured
    on the fork (`test_launch_gas_by_size`, at most, as one transaction): 1 seat, 2 milestones, 1 reviewer 15.27M (91%);
    2 seats, 4 milestones, 8 reviewers 16.08M; 3 seats, 2 milestones, 1 reviewer 16.07M; 3 seats, 8 milestones 16.91M
    (over); the app's own limits, 16 seats, 8 milestones and 32 reviewers, 26.9M (over by 60%). A seat costs about
    0.4M, more with each milestone; the cost is inside the summoner, which is frozen with the audit scope (D137).
    **Needs the owner's decision before the raise (not before the MVP: the image creaton.io runs is contributor-only, has no raise kit and offers no sale):** lower what the launch form offers (about 2 seats and 4 milestones
    fit with room), or make a seat cheaper in the contracts as part of the audit. Until then the app no longer lets a
    founder sign a launch that cannot be sent: it asks the network what the launch costs first, and one over the cap
    (a number above 16,777,216, or a node's "gas required exceeds allowance", which is what a public Sepolia node says
    for a 17.2M call; anvil on Osaka returns the number) stops with "Go back and name fewer team members, milestones or
    reviewers", nothing sent. A launch the network would refuse and a node that gives no answer each stop with their
    own words, so nothing reaches the wallet unchecked. The contributor launch the MVP uses is
    not affected: its heaviest form (8 first projects, 32 reviewers, the longest names) needs at most 9.55M, 57% of the
    cap, now held to 5% spare by `test_gas_the_largest_launch_the_app_offers_fits_one_transaction`;
  - the Majeur fork check's own test: 9 of 9.
- **An open server's owner is recognised by their own app.** A client learns who owns a community from its member
  list, but a server that does not require membership never published that list for its own community: the owner
  set by `RELAY_OWNER_PUBKEY` was recorded without one, so their app never offered "Set up community" and template
  setup refused them. The startup pass that publishes missing lists now runs on every server; the minute-by-minute
  repair stays with invite-only ones. creaton.io requires membership and already had the list. The audit's server
  now has the seed's dev identity as its owner, and its community-setup stop (e07) fails without this change.
- **The image** (`docker build --target runtime-web`, 377 MB) builds from the checkout and, run against local
  Postgres, Redis and MinIO, serves the web app on the community's address: the home page, deep links such as
  `/projects`, the manifest, the service worker and the build list. Deep links need `BUZZ_WEB_SPA=full`, which the
  compose file sets; a bare `docker run` without it answers 404 for them.

## Next steps

1. Decided 4 December 2026: `web/` is the launch client (social first, then contributor projects, then an audited
   raise), and the image serves it by default. `app/` stays buildable with `CREATON_IMAGE_TARGET=runtime-creaton`.
2. Run the journeys that were not run (list below), then test join and leave with a passkey on a real phone.
3. creaton.io runs this branch since 29 November 2026 (image target `runtime-web`, so it serves the old web app),
   last deployed 4 December 2026 at 20:10 UTC from 96386a3fc: the server healthy, migrations applied, no errors in
   its log, and the site, a deep link, the service worker, the manifest, the build list and the admin address all
   answering. The
   moderation dashboard and self-serve communities are built but off: they need DNS records and a Cloudflare token
   (`deploy/compose/README.md`, "Admin dashboard and self-serve communities").
4. Before a second cut, apply the rule on `lite`: features come out only after the journeys pass.

## What was not run

- `just test` as one command (its parts ran: the Postgres lane and the relay end-to-end list above).
- The `runtime-creaton` image (the phone-first app), and the image through `deploy/compose` with TLS.
- A real Sepolia deploy (`sepolia-deploy.sh --broadcast`): it needs the owner's key.
- `scripts/ci-selection.test.mjs`: it needs the pinned paths-filter action bundle (`PATHS_FILTER_ACTION`).

## Things to know

- `app/`'s pot browser tests start their own fresh chain and refuse a build made for another. Build for the addresses a
  fresh chain always gives (the dollar is the first account's first contract, the Launcher its third):
  `CREATON_DEPLOYMENTS_FILE=<file> pnpm build`, the file holding
  `{"chainId":31337,"launcher":"0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0","quote":"0x5FbDB2315678afecb367f032d93F642f64180aa3"}`.

- Run the web journeys with Hermit active (`. ./bin/activate-hermit`). Without it a shell may find an older Node, and
  the journeys fail before any test: `node:sqlite` is missing for pnpm, or `--experimental-strip-types` is refused.

- The `buzz-cli` test `an_escaping_symlink_refuses_the_snapshot` used to fail now and then in parallel runs: it looked
  for any `buzz-check-artifact` folder in the shared temp directory while sibling tests made them. It now makes its
  snapshot under a temp folder of its own (`snapshot_in`).
- The web file-size ratchet (`just file-size-check`) compares against `origin/main`. This repository's `origin/main` is old, so
  it reports two `web/` files as new and over the limit. Set `CHECK_FILE_SIZES_BASE=v6.5-full` to compare like for like.
- `docs/next-version/LITE.md` lists the unread markers as a gap; on this branch the `/buzz/v1` API is back.
