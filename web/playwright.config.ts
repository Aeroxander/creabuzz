import { defineConfig, devices } from "@playwright/test";

// The preview's port, and optionally a build folder of its own: lets the mocked specs run beside a journey script that
// holds :4173 and web/dist. Specs take the port from tests/e2e/mock-relay.ts (PREVIEW_PORT, COMMUNITY_HOST).
const PORT = process.env.E2E_PORT ?? "4173";
const DIST = process.env.E2E_DIST;

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // The built app registers a service worker (public/sw.js). Requests a worker handles skip page.route, so the mocked
    // specs run without it; install.spec.ts turns it back on to test it.
    serviceWorkers: "block",
    screenshot: "only-on-failure",
    trace: "on-first-retry",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "smoke",
      testMatch: [
        "**/smoke.spec.ts",
        "**/launchpad.spec.ts",
        "**/voting-allocation.spec.ts",
        "**/launchpad-dao-launch.spec.ts",
        "**/launchpad-challenge.spec.ts",
        "**/launchpad-work.spec.ts",
        "**/launchpad-milestone.spec.ts",
        "**/launchpad-record.spec.ts",
        // Asking to join from a project's link and the founder's one-press Accept (next-version milestone 0).
        "**/project-join.spec.ts",
        "**/launchpad-presets.spec.ts",
        "**/community-create.spec.ts",
        "**/community-access.spec.ts",
        "**/channel-edit.spec.ts",
        // The community screen audit's fixes (2026-10-30).
        "**/community-shouldfix.spec.ts",
        // `/c/<another host>` shows that community's card, never the connected server's rooms under its name.
        "**/community-other-host.spec.ts",
        "**/report.spec.ts",
        // The full moderation dashboard at /admin, signed with this app's own sign-in.
        "**/admin-dashboard.spec.ts",
        "**/chat-removal.spec.ts",
        // DM threads only under Messages; the server's room notes as sentences.
        "**/room-notes.spec.ts",
        // A room's author names from their profiles, the room list's title, and the phone's message actions.
        "**/room-names.spec.ts",
        // One centred page on wide screens, the rail only from 1024 px, and Rooms always the rooms list.
        "**/shell-layout.spec.ts",
        "**/social-safety.spec.ts",
        // A founder's new followers at the top of Notifications, and a failed check said instead of hidden.
        "**/your-launches.spec.ts",
        // A post's page reads its thread on two sockets at most, however deep the reply.
        "**/social-thread-load.spec.ts",
        // The social audit's should-fix items (D143), one spec per area.
        "**/social-shouldfix-*.spec.ts",
        // The contributor-project audit's fixes (D144), one spec per area.
        "**/launchpad-shouldfix-*.spec.ts",
        "**/launchpad-empty.spec.ts",
        "**/social-mention.spec.ts",
        // A mention picked in a room's composer, and read failures said as failures (not as "nothing here").
        "**/room-composer-mentions.spec.ts",
        "**/social-read-errors.spec.ts",
        "**/invite-join.spec.ts",
        "**/error-report.spec.ts",
        "**/launchpad-decisions.spec.ts",
        "**/launchpad-discussion.spec.ts",
        "**/launchpad-journey.spec.ts",
        "**/launchpad-paid-work.spec.ts",
        "**/contributor-project.spec.ts",
        // The five steps of starting a contributor project: order, focus, validation, drafts, sign-up, the phone's bar.
        "**/contributor-start-steps.spec.ts",
        // One reviewer is enough, and a server with no network says so (D218).
        "**/contributor-reviewers.spec.ts",
        "**/contributor-journey.spec.ts",
        "**/post-bounty-journey.spec.ts",
        "**/secondary-trading.spec.ts",
        "**/social-cashtag.spec.ts",
        "**/funding-status.spec.ts",
        // Overlay stacking: the header's blur must not trap popups behind page
        // content. One assertion, but it is the whole bug.
        "**/stack-check.spec.ts",
        "**/feed.spec.ts",
        "**/dao-os.spec.ts",
        "**/responsive.spec.ts",
        "**/responsive-surfaces.spec.ts",
        "**/a11y.spec.ts",
        "**/a11y-pilot.spec.ts",
        "**/a11y-phone.spec.ts",
        "**/sandbox.spec.ts",
        "**/multi-user.spec.ts",
        "**/browser-agent.spec.ts",
        "**/passkey.spec.ts",
        "**/passkey-safety.spec.ts",
        // The passkey screens in a production build: no dev stand-in, real WebAuthn, dialogs that hold focus.
        "**/passkey-production.spec.ts",
        "**/payment-wallet.spec.ts",
        "**/screenshots.spec.ts",
        "**/usernames.spec.ts",
        "**/org-chart.spec.ts",
        "**/org-setup.spec.ts",
        "**/polling-bounds.spec.ts",
        "**/first-run.spec.ts",
        "**/start-project.spec.ts",
        "**/helpers.spec.ts",
        "**/board.spec.ts",
        "**/board-moderation.spec.ts",
        "**/board-reports.spec.ts",
        // The Boards page: a list of rows to search, join and open, and a board's calm page with Create a post.
        "**/boards-directory.spec.ts",
        "**/mute-everywhere.spec.ts",
        "**/unread-rooms.spec.ts",
        "**/access-refused.spec.ts",
        "**/live-scope.spec.ts",
        "**/home-timeline.spec.ts",
        "**/social-mvp.spec.ts",
        "**/terms-again.spec.ts",
        "**/signup-terms-paths.spec.ts",
        "**/home-checklist.spec.ts",
        "**/projects.spec.ts",
        "**/repo-refs.spec.ts",
        "**/discover.spec.ts",
        "**/signing-recovery.spec.ts",
        "**/task-planning.spec.ts",
        "**/board-ideas.spec.ts",
        "**/launchpad-ip-record.spec.ts",
        "**/launchpad-revenue-pledge.spec.ts",
        "**/portfolio.spec.ts",
        "**/tour.spec.ts",
        // Phase A review: the project front page as one story (one next action, honest window dates, failed reads).
        "**/v5-project-story.spec.ts",
        // The weekly update and the help it can ask for: post, see, offer, reply, Help found.
        "**/weekly-update-help.spec.ts",
        // Being built or live, chosen at Start; a live project's numbers, each said to be reported by the team.
        "**/project-growth.spec.ts",
        // The goal, the promises updates make and answer, the record, and starting a project alone.
        "**/project-goal-record.spec.ts",
        // A new project's first week: the welcome, the first-week list, no empty cards, the recovery key and the agent line.
        "**/project-first-week.spec.ts",
        // A person alone: the first screen, "Add what you did" in two presses, a try that stops and is carried on.
        "**/solo-first-week.spec.ts",
        // The solo path from Home to the first piece of work done: at most 8 presses and 4 typed fields.
        "**/solo-path-guard.spec.ts",
        // The founder's check of an agent's work reads the same on the project page and on Home when agents are on the team.
        "**/agents-same-everywhere.spec.ts",
        // Start in one press: sign up from the form and land on the live project, made once.
        "**/start-one-press.spec.ts",
        // Tasks with a finish line: made from an offer, handed in, sent back, confirmed by someone else; the profile.
        "**/project-tasks.spec.ts",
        // The checkable finish line: how work was checked, reported numbers, run records, a sharper "Done means", the Work page filter.
        "**/tasks.spec.ts",
        // The moment between making a task and reading it back, on a server that is slow to answer.
        "**/project-tasks-slow-read.spec.ts",
        // Which projects are listed (one rule for every list), and a founder's "Not listed yet".
        "**/project-listing.spec.ts",
        // The list of every project is read a page at a time, apart from news; a failed page keeps what was read.
        "**/project-list-paging.spec.ts",
        // The Team section: add a person, their yes or no, a team member's update and check, and removal on the record.
        "**/project-team.spec.ts",
        // Home's Updates tab: a feed of project records, yours or everyone's, paged, from who may sign them.
        "**/home-record-feed.spec.ts",
        // Home on a quiet server: a project's start, "Just started", the update-day rail, the week in review, cheers, "See a record".
        "**/home-alive.spec.ts",
        // "Your projects": what you started, help and follow, with the record and what needs you in each.
        "**/your-projects.spec.ts",
        // Home's next step: one line, one action, from facts read off signed records.
        "**/home-next-step.spec.ts",
        // Four places, one bell with one read state per server and account, and the older addresses.
        "**/app-nav.spec.ts",
        // Work: open requests across every listed project, and what waits on you.
        "**/work.spec.ts",
        // The Work board: lanes by state, a yes and an offer from the card, the phone's tabs, reads said as failed.
        "**/work-board.spec.ts",
        // Agent accounts: labelled from their own profile, and not offered what the server refuses them.
        "**/agent-account.spec.ts",
        // Projects as a scoreboard: streaks, kept promises, open requests; nothing a founder can inflate by re-saving.
        "**/project-board.spec.ts",
        // "Growing" on the scoreboard, and "Followed by …, who you follow" on a row and a project's page.
        "**/project-board-growing.spec.ts",
        // The project's money on its page, from the server's record of its pot; nothing from anyone else's.
        "**/project-pot.spec.ts",
        // Finding AI projects: the category chip, and the order that pairs weeks in a row with kept promises.
        "**/discover-ai-projects.spec.ts",
        // The weekly rhythm: due and late words, the pre-filled update dialog, the note after posting, sharing.
        "**/weekly-rhythm.spec.ts",
        // The update loop: draft from the record, the update day, the weekly calendar reminder, the AI limit's own words.
        "**/weekly-update.spec.ts",
        // A project's public scorecard at its own short address.
        "**/scorecard.spec.ts",
        // The record's words: done, checked by the founder, apart from accepted; Not answered; share pictures; profile tab.
        "**/record-honesty.spec.ts",
        // The share picture for a project, a kept promise and accepted work: download, share sheet, post to Home.
        "**/share-card.spec.ts",
        // The newcomer's welcome on Home: three ways in, once.
        "**/newcomer-welcome.spec.ts",
        // Browser notifications: asked for only from a button, shown by count while the page is hidden.
        "**/browser-notifications.spec.ts",
        // Home's goal box into Start, Start's short words, and the sign-up dialog's buttons and width change.
        "**/solo-start-home-goal.spec.ts",
        "**/signup-resize.spec.ts",
        // Installable: the manifest and icons, the service worker, and the page opening offline.
        "**/install.spec.ts",
        // Posting a video: prepared in the browser, every file uploaded and checked, then the post; Cancel; the original.
        "**/video-post.spec.ts",
        // What goes wrong while posting a video, and the way back: a drop while busy, leaving, a failed upload, holds.
        "**/video-recovery.spec.ts",
        // Private video: sealed in the browser with a free opening, the creator watches it, a stranger gets the opening and one calm sentence.
        "**/video-private.spec.ts",
        // Letting people watch a private video: found by the creator, let in from the people they follow, taken off; a lying server and a wrong key refused; a public video unchanged.
        "**/video-watch.spec.ts",
        // The quality choice on a posted video: Auto by default and showing its size, one size kept, remembered, with the keyboard, and for a private video.
        "**/video-quality.spec.ts",
      ],
      use: {
        ...devices["Desktop Chrome"],
        // Escape hatch for machines whose Chromium is older than the build the
        // pinned Playwright wants (never `playwright install` for this), or
        // whose sandbox needs GPU-less headless (PW_CHROMIUM_EXTRA_ARGS, e.g.
        // `--disable-gpu`).
        ...(process.env.PW_CHROMIUM_PATH
          ? {
              launchOptions: {
                executablePath: process.env.PW_CHROMIUM_PATH,
                args: [
                  "--no-sandbox",
                  ...(process.env.PW_CHROMIUM_EXTRA_ARGS?.split(" ") ?? []),
                ],
              },
            }
          : {}),
      },
    },
    {
      // Opt-in only: gated on E2E_SPONSORED_OPS=1 + ZERODEV_API_KEY and NEVER
      // part of the default smoke — it spends real sponsorship (see
      // tests/e2e/sponsored-op.spec.ts for the runbook).
      name: "sponsored-op",
      testMatch: ["**/sponsored-op.spec.ts"],
      use: {
        ...devices["Desktop Chrome"],
      },
    },
    {
      // Needs a build with a chain configured (VITE_ZERODEV_CHAIN_ID, VITE_CHAIN_RPC_URL), so it cannot share the default
      // smoke build: run it with scripts/web-passkey-wallet-e2e.sh.
      name: "passkey-wallet",
      testMatch: ["**/passkey-wallet.spec.ts"],
      use: {
        ...devices["Desktop Chrome"],
      },
    },
    {
      // The live-video test page (/live-test) and its option to go live on the server, against a stubbed server. The page is in
      // a build made with VITE_LIVE_TEST=1 only, so this has its own build folder and port: E2E_LIVE_TEST=1 E2E_PORT=4290
      // E2E_DIST=<that folder> pnpm exec playwright test --project=live-video. Anywhere else the spec skips itself.
      name: "live-video",
      testMatch: ["**/live-watch.spec.ts"],
      use: {
        ...devices["Desktop Chrome"],
      },
    },
    {
      // The pilot build (VITE_CONTRIBUTOR_ONLY=1) against a stubbed server, from a build folder and port of its own: run it
      // with scripts/web-pilot-e2e.sh. Anywhere else it skips itself, since the default build offers what it checks is gone.
      name: "pilot",
      // The listing spec holds in both builds, so it runs here too.
      testMatch: [
        "**/pilot-build.spec.ts",
        "**/stage1-surfaces.spec.ts",
        "**/project-listing.spec.ts",
        "**/app-nav.spec.ts",
      ],
      use: {
        ...devices["Desktop Chrome"],
        ...(process.env.PW_CHROMIUM_PATH
          ? {
              launchOptions: {
                executablePath: process.env.PW_CHROMIUM_PATH,
                args: ["--no-sandbox"],
              },
            }
          : {}),
      },
    },
    {
      // Investing, in two builds of its own (the switch on, and the addresses named with the switch unset), against a
      // stand-in chain node: run it with scripts/web-investing-mock-e2e.sh. Anywhere else it skips itself.
      name: "investing",
      testMatch: [
        "**/investing.spec.ts",
        "**/investing-shots.spec.ts",
        // The old pool's groups only where a project in view has one.
        "**/investing-old-pool.spec.ts",
        "**/backing-chain.spec.ts",
      ],
      use: {
        ...devices["Desktop Chrome"],
        ...(process.env.PW_CHROMIUM_PATH
          ? {
              launchOptions: {
                executablePath: process.env.PW_CHROMIUM_PATH,
                args: ["--no-sandbox"],
              },
            }
          : {}),
      },
    },
    {
      // A project's pot, in three builds of its own (the pot with the agent wallet's network, E2E_POT_BUILD=1 and
      // E2E_PQ_BUILD=1; the pot with none, 1 and 0; and one with no pot at all, 0 and 0), against a stand-in for that
      // network and its wallet: run it with scripts/web-pot-mock-e2e.sh. The pot specs skip anywhere else; the Money card's
      // spec also runs in the default smoke build.
      name: "pot",
      testMatch: [
        "**/pot-gate.spec.ts",
        "**/project-pot.spec.ts",
        "**/pot-back.spec.ts",
        "**/pot-play-dollars.spec.ts",
        "**/pot-takeout.spec.ts",
        "**/pot-your-shares.spec.ts",
        "**/pot-open.spec.ts",
        // The account that runs a project checks in and draws the allowance.
        "**/pot-runner.spec.ts",
        // Money a person who took out is owed from a task: found by looking back, and claimed.
        "**/pot-claims.spec.ts",
        // The old kit steps aside on a pot project's page, and stays whole on an old one.
        "**/pot-project-page.spec.ts",
        // Start in one press, in both pot builds: "Let people back this" after Start only where a pot can be opened.
        "**/start-one-press.spec.ts",
        // The old kit's other ways in (the launchpad's sale, an idea's sale steps, the board's contributor card).
        "**/pot-old-doors.spec.ts",
        // Keeping a posted video stored: the price before anything is sent, one deal per file, the "Kept" line; none in plain.
        "**/keep-stored.spec.ts",
        // Keeping stopped part-way and finished without paying twice; a changed server copy, a lost copy, a failed read.
        "**/keep-stored-recovery.spec.ts",
        // The cases a review found: copies of another file, an earlier request still open, a failed read, a narrow screen.
        "**/keep-stored-guards.spec.ts",
        // After keeping, each file goes straight to the servers that announced they take it; the keep is never held up by it.
        "**/keep-stored-send.spec.ts",
        // The "Kept" line under a page of posts: read together and a little before it is seen, a failed read honest with Try again.
        "**/keep-stored-feed.spec.ts",
        // Your Shares across projects on the portfolio page, each row read from the chain, with Take out on it.
        "**/pot-portfolio.spec.ts",
        // The agent wallet on a founder's page, against a stand-in for its contracts that checks every signature (the pot build
        // names the network, E2E_PQ_BUILD=1); pq-nothing also runs in the pot build with none and in the plain build.
        "**/pq-nothing.spec.ts",
        "**/pq-create.spec.ts",
        "**/pq-partway.spec.ts",
        "**/pq-fund.spec.ts",
        "**/pq-grant.spec.ts",
        "**/pq-payments.spec.ts",
        "**/pq-revoke.spec.ts",
        "**/pq-recovery.spec.ts",
        // What a review found: an address with other code, a refusal in the wallet's own words, a private key file, the address.
        "**/pq-checks.spec.ts",
        // The creator's Selling card (prices, passes, payout, earnings), in the build that names a sales contract
        // (E2E_SELL_BUILD=1, scripts/web-pot-mock-e2e.sh ONLY=sell); it skips in every other build.
        "**/selling.spec.ts",
        // The buyer's side (buy sheet, gift, library, subscription), in the same sales build with key servers named.
        "**/buying.spec.ts",
        // The creator's side: pricing a private video in the composer, one confirm, the post after the sale, "Finish posting",
        // and a second browser that buys and watches it (same build; skips elsewhere).
        "**/selling-video.spec.ts",
        // Money on project rows from the server's signed records, and the scoreboard's "Most backed".
        "**/pot-board.spec.ts",
        // What people you follow back (Home, project rows, the project's page), and Back from a row.
        "**/pot-social.spec.ts",
        // "Backs" on a profile, the offer to show a Back there, and hiding them.
        "**/pot-profile.spec.ts",
        // Back and Take out with a passkey account: one prompt, the fee paid, and a step that timed out looked up.
        "**/pot-passkey.spec.ts",
        // The same steps on a real local chain and the real server: run only by scripts/web-pot-e2e.sh (E2E_POT_CHAIN=1).
        "**/pot-chain.spec.ts",
        // A posted video kept stored on a real local chain, the real server and two real operators: run only by
        // scripts/web-keep-e2e.sh (E2E_KEEP_CHAIN=1).
        "**/keep-stored-chain.spec.ts",
      ],
      use: {
        ...devices["Desktop Chrome"],
        ...(process.env.PW_CHROMIUM_PATH
          ? {
              launchOptions: {
                executablePath: process.env.PW_CHROMIUM_PATH,
                args: ["--no-sandbox"],
              },
            }
          : {}),
      },
    },
    {
      // The last step of starting a contributor project on a network that can start one (signed out, no wallet), against a
      // build of its own that names a contributor kit: run it with web/scripts/start-kit-e2e.sh. Anywhere else it skips itself.
      name: "start-kit",
      testMatch: ["**/contributor-start-kit.spec.ts"],
      use: {
        ...devices["Desktop Chrome"],
      },
    },
    {
      // A contributor project from passkey accounts on a Sepolia fork (D139), with a build of its own: run it with
      // scripts/web-passkey-contributor-e2e.sh.
      name: "passkey-contributor",
      testMatch: ["**/passkey-contributor.spec.ts"],
      use: {
        ...devices["Desktop Chrome"],
      },
    },
  ],
  webServer: {
    command: `pnpm exec vite preview --port ${PORT} --strictPort --host 127.0.0.1${DIST ? ` --outDir ${DIST}` : ""}`,
    cwd: ".",
    reuseExistingServer: !process.env.CI,
    url: `http://127.0.0.1:${PORT}`,
  },
});
