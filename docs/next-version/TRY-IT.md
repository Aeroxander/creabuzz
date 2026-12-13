# Try it: your own test world, on a phone and a laptop

This is the one guide for trying the new join-and-leave app yourself. Everything runs on your computer with play dollars: nothing
here is real money, and nothing leaves your network. Where a step could not be tried by anyone yet, it says
**not tried by anyone yet**. Words in double quotes are the app's own words, copied from the screen; if your screen says
something else, that is a finding: write down the step and what the screen said.

Time: the ten-minute look takes ten minutes. The full test takes about an hour and a half. Part 1 is done once.

## 1. Install once

You need a Mac or a Linux computer. Do these in a terminal, in this repository's folder.

| What | Why | How |
|---|---|---|
| Node and pnpm | the app | `. ./bin/activate-hermit` (each new terminal), then `pnpm install` once |
| The libraries in the repository | the contracts | `git submodule update --init --recursive` once |
| Foundry (`anvil`, `cast`, `forge`) | the local chain | `curl -L https://foundry.paradigm.xyz \| bash`, then `foundryup` |
| `psql`, `redis-cli`, `jq`, `openssl`, `python3`, `curl` | the script's tools | Mac: `brew install libpq redis jq openssl python curl` then `brew link --force libpq`; Ubuntu: `sudo apt install postgresql-client redis-tools jq openssl python3 curl` |
| A Postgres and a Redis | the server | `docker compose up -d postgres redis` gives exactly what the script expects (any Postgres and Redis you run work too: set `POSTGRES_ADMIN_URL` and `REDIS_URL`) |
| The contracts, built | the chain | `scripts/ensure-solc.sh 0.8.37`, then `forge build` in `contracts/pot` |
| The server and the `buzz` command | the server, and the season command | `cargo build -p buzz-relay -p buzz-cli` once (the script never builds) |

(Only the full run, `scripts/pot-full-loop.sh` with no argument, also needs Playwright's Chromium: `pnpm exec playwright install
chromium` in `app/`.) The script checks all of this first and says in one sentence what is missing and how to get it. On a Mac it needs neither `timeout`
nor `hostname -I`.

## 2. Start your world

```
. ./bin/activate-hermit
SERVE_HOST=<this computer's address> scripts/pot-full-loop.sh --serve
```

It takes about two minutes, then prints the app's address, the chain's address and the steps. **Leave the window open**; Ctrl-C
stops everything and removes it. Use a network you trust: the chain's accounts are public.

To start a season with a key of your own, put it in the environment first (`OPERATOR_KEY=<64 hex characters>`): the server's operator
is then that key's account, and the key is read from the environment, never written to a file and never printed. Without one the
script makes up a key for this world and prints the whole season command (step 4.3).

Which address to give `SERVE_HOST` depends on where you will open the app:

- **A laptop browser with a wallet extension (the easiest way, nothing else needed):** `SERVE_HOST=localhost`. The page is
  "secure" on this computer, so everything works except what needs a real certificate (part 5).
- **A phone on your home network:** `SERVE_HOST=` your computer's address on that network (Mac: `ipconfig getifaddr en0`, or System
  Settings, Wi-Fi, Details; Linux: `hostname -I`). The script finds it itself when it can and asks for it when it cannot.
- **An Android phone on a cable:** `SERVE_HOST=localhost`, then `adb reverse tcp:<app port> tcp:<app port>` and the same for the
  chain's port, and open `http://localhost:<app port>` on the phone. **Not tried by anyone yet.**

**On a home network the page is plain `http`.** I opened it that way here and the browser says so: a passkey cannot exist there, the
Copy press cannot copy, alerts cannot be turned on, and a phone wallet may refuse a chain address that is not `https`. What you see:
sign-up says "The passkey did not work in this browser. Try again, or create without a passkey." and its press is "Create without a
passkey"; the Share sheet's "Copy link" says "Your browser would not copy it. Select the link above and copy it." If your phone's wallet
will not take the chain address, use a wallet that allows it, or the Android cable above, or use the laptop with its extension and
keep the phone as a visitor (it needs no wallet to look).

### The wallet

Add the network the script prints: name `Local test network`, the chain address, chain id 31337, symbol ETH. A wallet that has not
heard of it is offered it by the app (see step 3.2). Then import accounts from anvil's public development accounts. **They count from
0.** Use **2, 3, 6, 8, 9**; do **not** use 0, 1, 4, 5 or 7 (the contracts, the demo project's first backer and worker, and the server's
helper use them). The key of account 2 is printed by

```
cast wallet private-key --mnemonic "test test test test test test test test test test test junk" --mnemonic-index 2
```

(change the last number for another account). These keys are public and worth nothing: never import a real account's key anywhere
near this.

**People.** In the full test each person is a browser profile with its own wallet account (a Chrome profile each; a private window
works if your wallet extension is allowed in it):

| Person | Account | Browser | Does |
|---|---|---|---|
| Fay, the founder | 2 | profile 1 | starts and runs the project |
| Abe | 3 | the phone (a fifth profile if the app is on `localhost`) | backs first with no sign-up, then signs up |
| Bea | 6 | profile 2 | backs with the room box ticked, takes out later |
| Cy | 9 | profile 3 | a third backer (only the season needs him) |
| Wes, the worker | 8 | profile 4 | takes the tasks |

Each account can use the faucet once, so a second Back by the same account uses the play dollars it already has.

## 3. The ten-minute look (on the phone, with the demo project "Lantern")

1. Open the printed app address on the phone, in its ordinary browser first. **Working:** the project's name, "Lantern", then "The
   project's money", "This can go up or down. It is not a return.", "This is a test network. The dollars are play money, not real
   money." and "You can take your money out any time. Nothing here promises a profit." A browser with no wallet shows, where the Back
   box would be: "Open this page in a browser with a wallet to back this project."
2. Open the same address in the wallet's own browser. **Working:** "Connect your wallet to back this project." and a press
   "Connect your wallet". Press it and the wallet asks for the account (import account 3 on the phone for Abe). If the wallet is on
   another network the Money tab says "Your wallet is on another network. Switch it to this project's test network to see your
   Shares." and has the press "Switch network"; a wallet that does not know the network is asked to add `Local test network` with the
   chain address and ETH, and you say yes in the wallet.
3. Open the **Money** tab. **Working:** "Your Shares", "Play dollars you hold", "Get play dollars". Press it, then the sheet's
   "Get 1,000 play dollars". The wallet asks once.
4. Type 25 in "How many dollars?" and press "Back". **Working:** a sheet "Back Lantern" with "You pay", "Fee to the platform, part of
   that", "You get" and "Taking out right now would give you", and, because you have no account, "To write in this project's room you
   need an account first. You can back now without one." Press "Back with 25 dollars". The wallet asks once. "You hold" shows about
   2,450 Shares.
5. Press "Take out", then the sheet's button. **Working:** "Take out of Lantern", one wallet question, then "Taken out. The money is
   in your wallet." and "You hold no Shares in this project yet. Back it to get some."
6. Under the project's money read the demo's planned task. **Working:** "A planned task", "The team plans to pay up to 2 dollars to Demo
   worker for “Paint the lamp shades”", "You can take your money out before then. 2 dollars is the most; it can be less if people take
   out first." and "This task cannot be taken unless the team checks in before". Lantern is for looking only: its team is a key nobody
   holds, so nobody can plan, take or pay its tasks (the full test below uses a project of your own).

## 4. The full test, on a project you launch

Name the project **Beacon**. All clock moves below are made from your computer with the chain address the script printed, followed by
two seconds of waiting for the next block. A "week" in this world is a real week.

**Side effects of moving the clock (all expected).** The server's record and the page keep their own clocks, so after a move the
record reads as old: the page says "as of ... This may be out of date: the server has not refreshed this project since." and Back
waits ("The door to new backing is shut right now. Look again in a moment.") until the team checks in again and the server has read the
block (up to a minute). The feed rounds to 100 dollars, so small Backs read "Some amounts were too small to show, so there is no
total." After a move the **This week** card can also say "No check-in yet." and an old "Last check-in" date for a short while after a
check-in (the page's own clock, and the old record). The terms and privacy note this world serves are the operator's drafts with
bracketed items for counsel: that is expected on a test world. Never move the clock when a step does not ask for it.

### 4.1 Launch (Fay, profile 1)

1. Open the app address, then `/welcome`, and sign up (name Fay, the two boxes "I am 18 years of age or older." and "I agree to the
   Terms of use and have read the Privacy note. Posts and votes are public.", then "Create without a passkey" on plain http).
2. Press **Start**. **Working:** "Start a project" and "Three answers. You can change them later, and nothing costs anything." Name it
   Beacon, answer "What will you make?" and "How will people know it worked?", press "Start".
3. On Beacon's page press "Connect your wallet" (account 2). The card headed "Open Beacon to backers" then has the press "Launch".
   **Working:** the sheet "Launch Beacon" with "Daily allowance, percent a day" (0.10) and "Team pool, Team Shares" (10,000,000).
   Press its button "Launch Beacon"; the wallet asks once.
   **Working:** "It is on the network. Tying your page to it now." and then "Your project is open to backers." Until the server has read
   the block the Money tab says "No numbers yet" and shows no figure.

### 4.2 Backers, and the room both ways

The other profiles find Beacon on **Home**, where the new project is listed (or paste the address from Fay's address bar).

1. **Abe, on the phone, signed out:** open Beacon's address, Money tab, connect account 3 (he already has play dollars from part 3: the
   faucet gives them once per account), Back 10. (Two presses are called "Back" on a project's page: the one with the arrow at the top left
   goes to the last page; the one you want sits under "How many dollars?".) **Working:** no box in the sheet, only "To write in this project's room you need an account first. You can back now without one."
2. **Bea, profile 2:** sign up, open Beacon, connect account 6, "Get play dollars", Back 100. In the sheet the box "Let me write in
   this project's room" starts unticked, with "This links your wallet to your account. Anyone on this server can see the link, and so
   can see how many Shares that wallet holds." Tick it and press "Back with 100 dollars". **Working:** the wallet asks twice (the Back,
   then once more to confirm the account is the wallet's); the Room tab then offers "Write to the people who back this" under "Posts
   and votes are public."
3. **Cy, profile 3:** sign up, connect account 9, "Get play dollars", Back 20 (tick or not). Three people now back it.
4. **Abe's one press in the room:** on the phone sign up (name Abe), open Beacon's Room tab. **Working:** "To tell that you back this
   project, the server needs this account confirmed." and the press "Confirm this account backs the project". Press it, sign once in
   the wallet, and "Write to the people who back this" opens. Write "Hello" and press "Post".

### 4.3 Check-in and the season

1. **Fay:** **This week**. **Working:** "Ten minutes a week: say what you did, and check in." Press "Post this week's update and check in",
   write a line, press "Post and check in" and sign once. "Updated today" shows.
2. **Start a season** with the command the script printed under "To start a season" (run it in this folder, in a second terminal). If
   you gave the script an `OPERATOR_KEY` in the environment, the command names `$OPERATOR_KEY` and the key is never printed: set
   `OPERATOR_KEY` again in the second terminal before you run it (`export OPERATOR_KEY=<the same 64 hex characters>`); if not, the
   script made up a key for this world and printed the whole command. **Working:** it prints "Season 1", three dates, and
   `{"accepted":true,...`.
3. **Fay:** Home. **Working:** "Season 1 is open. Projects can enter until demo day on" a date six weeks away, and "Enter Beacon". Press it.
   "Beacon is in." If it says "At least 3 people have to back this project first.", three people do not hold it yet (do this step
   before anyone takes out).

### 4.4 Two tasks, planned with their notice

1. **Fay**, Tasks tab: "Post a task", "What needs doing" `Translate the stall guide`, "It pays (dollars)" 4, "Post". Again:
   `Paint the shop sign`, 3.
2. **Wes, profile 4:** sign up, connect account 8, open Beacon's Tasks tab and press "Take this task" on each. **Working:** each
   reads "Being worked on" and "You have it." and the card offers "Hand in the work".
3. **Fay**, Tasks tab, press "Plan the pay of 4 dollars". **Working:** the sheet "Plan the pay for “Translate the stall guide”" says
   "Nothing moves yet. Holders get notice first.", who is paid ("Pay to", Wes's address), "Up to 4 dollars", the notice ("Holders get 15
   days"), "If nobody takes it within 7 days, it lapses and nothing moves.", "Once taken, it is due 14 days later." and "The last
   check-in counts until" a date. Press "Plan this task"; the wallet asks once. Do the same for the 3 dollars. The notice is two weeks
   plus a little for the size of the task; keep each task under 6% of the project's money so one clock move covers it.
4. **Bea**, Beacon's page: above the tabs **working:** "A planned task", "The team plans to pay up to 4 dollars to Wes for “Translate
   the stall guide”", "You can take your money out before then. 4 dollars is the most; it can be less if people take out first.",
   "4 dollars would be set aside today (a share of the project's money). This can go up or down. It is not a return." and a press
   "Take out before" the date. On **You**: "NEWS ABOUT YOUR PROJECTS" with a row for each plan. Signed out, the same two lines show.
5. **Abe takes out before the notice ends:** Money tab, "Take out", the sheet "Take out of Beacon" ("All of it", "Half", "A quarter"),
   "Take out" with the amount. One wallet question. **Working:** "You hold no Shares in this project yet. Back it to get some." Then
   Abe's Room tab says "You took out" and a date, then "You can write here for 7 days more, then this room is read only for you."

### 4.5 The clock moves: the worker, the allowance, the note

1. Move the clock past the notice (this is a little over 17 days, which covers both plans):
   `cast rpc --rpc-url <the chain address> evm_increaseTime 1500000`, wait two seconds.
2. **Look at what the pages say now (all expected):** the project page says "as of" a December date with "This may be out of date: the
   server has not refreshed this project since." and "The door to new backing is shut right now. Look again in a moment." Abe's room
   still shows the writing box (the page judges the week by its own clock), and a post is answered "Not ready yet. Try again in a
   minute." The room goes read only for someone who took out only after a real week of the page's clock: that cannot be tried by hand.
3. **Fay:** **This week**, "Check in only", sign once. Wait up to a minute for the server to read it.
4. **Wes**, Tasks tab: **working:** "Can be taken now, until" a date, then the press "Set the money aside" on each task. Press it; the
   sheet "Set the money aside for “Translate the stall guide”" says "You are named for this task: 4 dollars at most.", "Set aside now,
   about", and the box "Take it only if the whole 4 dollars is set aside" ("Nothing is taken if less would be set aside."). The wallet
   asks once. **Working:** "Taken, due" a date 14 days away and "4 dollars are set aside for it." Do both tasks. **On the second task, untick the box** "Take it only if the whole 3 dollars is set aside": the first one
   lowered the project's money a little, so the whole 3 dollars is no longer available (the sheet says "about 2.93 dollars today", the
   amount follows from your numbers), and with the box ticked the app answers "The project's money moved, so only 2.93 dollars would
   be set aside, less than the 3 dollars you asked for. Nothing was taken. Look again and press again." every time. Unticked, it
   says "2.93 dollars are set aside for it." (about; yours follows from the project's money). Press "Hand in the
   work" on the first, write what you did under "What you did", and send it.
5. **The allowance draw (Fay):** Money tab, section "The allowance", whose first line says what the team can take a day and how much the box "holds"
   now. Press "Draw from the box". **Working:** the sheet "Draw from the allowance box" with "The box holds about ... now.
   You can draw up to that". Put your own address (account 2) in "Draw to which account?" and an amount clearly under what the sheet says
   the box holds, and under "The box holds at most" on the Money tab (0.5 is safe; money set aside for tasks has just lowered that
   cap), in "How many dollars?". The press then reads "Draw" and the amount (for 0.5, "Draw 0.50 dollars"); press it and sign once:
   "Drawn from the allowance box." If you type more than the box holds, the sheet says "The box holds about ... dollars now. Draw that
   or less." and the "Draw" press stays disabled, so nothing can be sent. The box fills at 0.10% a day of the project's
   money and stops at a cap, so it never holds more than the Money tab says.
6. **Bea takes out while money is set aside:** Money tab, "Take out". **Working:** besides the usual sheet, "Part of the project's money
   is set aside for a task, for up to 14 days. You get ... dollars now, and up to ... dollars more if the task is not paid in full." and
   "Where you claim it". Press the button, sign once. Her Money tab then lists "Money you can claim".
7. **Pay part (Fay):** Tasks tab, on the first task press "Pay for the work". **Working:** the sheet "Pay for the work on “Translate the
   stall guide”": "Pay to", "Set aside", "How much to pay": "Pay all 4 dollars" or "Pay part". Choose "Pay part", write 3 in "Amount to
   pay, in dollars" ("At least 1 dollar and at most 4 dollars."), and read "What is left goes back to the project and to the people
   who took out while it was set aside. 1 dollar goes back." Press "Pay 3 dollars". One wallet question. If the page says "This task was
   paid on the network, but the record on the team's list does not say so yet." press "Save that it was paid" (nothing is paid twice).
8. **Bea claims (exit note):** Money tab, "Money you can claim": "you took out while 4 dollars were set aside for it. The task is
   ended." and the press "Claim" with an amount. Press it. **Working:** the sheet "Claim" with the amount for “Translate the stall guide”, with "Set aside
   when you took out", "Came back from it", "Your part of what came back", then "Claimed. The money is in your wallet." (The press reads "Claim" and an amount: her part of what came back. In one walk it was about 0.50 dollars, in another about
   0.83; yours follows from who still held Shares, so do not expect these figures.)

### 4.6 The task that runs out

Nobody pays the second task ("Paint the shop sign"). Move the clock past its due date (14 days after it was taken):
`cast rpc --rpc-url <the chain address> evm_increaseTime 1300000`, wait two seconds. **Bea's Money tab:** either "This task ran out. You can
claim 1.50 dollars now; claiming returns the money first." with the press "Claim 1.50 dollars", or, if the server's helper has already
returned the money, "The task is ended. You can claim 2.44 dollars now." with "Claim 2.44 dollars" (the amounts are from two walks; yours
follow from who still held Shares, so read them as "about"); press it and sign once. **Fay's Tasks
tab** says "“Paint the shop sign” ran out. Nothing was paid; the money went back." and under "Ended plans" the first one:
"Paid 3 dollars of the 4 dollars set aside; the rest went back." (The server's helper also returns the money by itself about a minute
and a half later, with nobody pressing: the full run, `scripts/pot-full-loop.sh pot-tasks.spec`, proves that.)

### 4.7 Demo day

1. Home reads the season's dates when it opens, so reload it after the next step. Move the season's dates so that demo day is two
   minutes away: the same command as in 4.3, with `--replace --starts "$(python3 -c "import datetime as d;print((d.datetime.now(d.timezone.utc)-d.timedelta(seconds=86400-120)).strftime('%Y-%m-%dT%H:%M:%SZ'))")" --days 1` added after `--number 1`.
2. Wait two minutes and reload Home. **Working:** "Demo day: 1 project shows what it made." and the link "See demo day".
3. Press it. **Working:** "Season 1", "PROJECTS SHOWING WHAT THEY MADE", Beacon's card with "Open project", and "Being on this page is
   not advice and is not a promise."

### 4.8 The holders' pause (a world made for it)

The pause is **off unless the world is made with it**. Stop the world (Ctrl-C) and start it again with the switch in front of the
same command: `WORLD_KIND=pause SERVE_HOST=<this computer's address> scripts/pot-full-loop.sh --serve` (the script runs the deploy
script with `HOLDER_PAUSE=1`). Then do 4.1 to 4.3 again (Beacon, Abe, Bea, Cy) and come back here. Nothing below can be seen in a
world made without the switch: the page then says nothing about a pause at all, and that is correct.

1. **Fay, in 4.1, before she signs the launch:** the sheet "Launch Beacon" has the sentence "On this network holders can pause the
   team's spending when a third of Shares are parked. You cannot turn this off for your project." (Said before she signs, because the
   project is born with it for good.)
2. **Cy, Money tab:** a card headed "Holders can pause the team's spending." says: "If a third of all backers' Shares are parked, the
   team's daily allowance and new task plans pause one day later, for as long as that much stays parked. Parking does not move anyone's
   money. You can take your money out any time.", then "None of backers' Shares are parked. A third is needed." with a meter, and
   "More Shares joining can lower the parked share and end a pause." Under **Your Shares** there is the press **Park Shares**.
3. **Cy presses "Park Shares".** **Working:** the sheet "Park Shares": "Parked Shares count toward pausing the team's spending. They
   stay yours: take them back or take them out any day.", then (on a wallet) "Your wallet is asked twice: first to let the project hold
   them, then to park." (on a phone with a passkey account: "In one press." and "Your passkey is asked once."), the choice "All of it",
   "Half", "A quarter", and "You park 1,960 Shares. After this, 15.3% of backers' Shares are parked. At a third, the team's allowance
   and new task plans pause one day later." (your numbers follow from what you backed with). Press "Park", sign twice. **Working:**
   "Parked. You can take them back or take them out any time from Your Shares." and the line "1,960 of your 1,960 Shares are parked."
   Your Shares still reads 1,960 Shares: **parked Shares are still yours**, and Take out still offers them.
4. **Abe parks all of his, then Bea parks "A quarter" of hers.** After Bea's press the record needs up to a minute; reload the Money
   tab. **Working:** "A third is parked. The team's allowance and new task plans pause on <a date and time> if it stays there." The
   word "stopped" is not said yet. **Fay's Money tab, "The allowance":** "Holders have parked a third of all Shares. Your allowance and
   new task plans pause on <the same time> if it stays there. Until then you can draw what the box holds." and "Draw from the box" still
   works.
5. **Move the clock past the day:** `cast rpc --rpc-url <the chain address> evm_increaseTime 87000`, wait two seconds, then up to a
   minute for the server. **Working (Cy's card):** "Paused since <time>. The team cannot draw its allowance or plan new tasks while a
   third stays parked. Tasks already planned go on. Everyone can still take their money out. It ends when <n> fewer Shares are
   parked." **Fay's allowance card:** "Paused by holders since <time>. You cannot draw the allowance or plan a new task until fewer
   than a third of Shares are parked. You can still check in, finish tasks already planned, grant Team Shares and hand over." and the
   press "Draw from the box" is off, with that sentence as its description. In a plan's sheet the press is off with the same sentence.
   (If a stale page lets a press through anyway, the chain refuses and the page says "The team's spending is paused by holders. Try
   again when parked Shares fall below a third.")
6. **Take back, one press:** Cy's Your Shares has **Take back**. Press it: no sheet opens, the line "Take back 1,960 Shares to your
   wallet. Nothing is charged." appears with **Take back** and **Cancel**. Cancel sends nothing; Take back asks the wallet once.
7. **Take out with Shares parked, one press:** Abe's Take out: the sheet says "You hold 980 Shares (980 parked).", "Taking out takes
   your parked Shares back first, in the same press." and (on a wallet) "Your wallet is asked twice." Press the button once: his parked
   Shares come back and are taken out. It works while the pause is on. **Working:** the parked share falls. With the walk's numbers it
   is still above a third after Abe's take-out (4,410 of 11,760 are still parked), so the card still says "Paused": **Cy then takes
   his parked Shares back** (step 6), and once the share is under a third the card says "<n>% of backers' Shares are parked. A third
   is needed." and Fay's "Draw from the box" is back (the server needs up to a minute).
8. **The warning day that did not start (only if you see it):** if the share parked is at a third but no warning day is running (a
   join cleared it, or others took out, and nobody has parked or taken back since), the card says "A third is parked, but the
   warning day has not started. Press "Start the day" and, if it stays there, the team's allowance and new task plans pause one day
   later." with the press **Start the day**. Anyone may press it; it moves no money. It is hard to make on purpose in this walk
   (a join that lowers the parked share clears the day, and a later take-out by others brings it back to the line); the app's tests
   make it.

**Not tried by anyone:** this on a real phone with a passkey account (the loop proves the one-press batch with a software passkey,
`scripts/phone-loop.sh`); the same with real people over days; any real money. **Walked at 360 x 640** by the loop's journey
(`scripts/pot-full-loop.sh pot-pause.spec`, checked for anything sticking out sideways and for the named parts being on the screen)
in Chromium.

### 4.9 The earlier backers' claim (a world made for it)

Also **off unless the world is made with it**: `WORLD_KIND=earlier SERVE_HOST=<this computer's address> scripts/pot-full-loop.sh --serve`.
The script makes an **invented** list of four rows from the chain's public accounts (no real person is in it, and nothing of it is
kept after Ctrl-C), deploys with the six `EARLIER_*` settings, builds the app with the claim page's three settings and leaves the
project "Project zero" on the chain. It prints a link `.../earlier-grant#...`: that is the link of account number 3's row (2,500
Team Shares). Open it on the phone with the wallet on account 3.

1. **Account 3:** **Working:** "Your grant: 2,500 Team Shares.", "They unlock evenly over 365 days counted from the day the project
   began, with no waiting period at the start.", "Taking Team
   Shares out pays only what the project holds above what backers put in. That can be nothing.", "The text you accept has the
   fingerprint 0x....", "0 of 4 grants claimed." and the banner. The press "Accept the text and claim" is **off**.
2. Tick "I have read the text with this fingerprint.": the press is still off ("Open the text first. The claim is offered once you have.").
   Untick it, press **Read the text** (it opens the text in another tab: "An invented text for the test network ..."), tick the box again:
   the press is on. Under it: "This records the fingerprint you name, from your account, on the network."
3. Press it, sign once. **Working:** "Claimed. Your Team Shares unlock over time." The grant is then in the list of your Team Share
   grants on the Project zero's Money tab, as a protected grant (it has no "give up" press): it counts from the project's birth, so
   part of it may be unlocked at once.
4. **A person with no row (account 6):** open the same link with account 6. **Working:** "This link is not for the account you are
   using. Open it with the account it was made for." and no press. The link is a row's: it never shows another person's row, and
   the page lists none.
5. **Open the link again with account 3:** "This grant is already claimed. You can see it in Your Shares." and "1 of 4 grants claimed."
6. **Without the settings:** the address `/earlier-grant` of any other world (and of the real app's own build) is the app's plain "not found".

**Not tried by anyone:** the page on a real phone; counsel's text and words (the sentences about the text, the box and what the grant
is are a provisional neutral placeholder in `app/src/features/earlier-grant/earlier-grant-consent.ts`); any real list. **Walked at
360 x 640** by the loop's journey (`scripts/pot-full-loop.sh pot-earlier.spec`).

## 5. What cannot be tried without an `https` address

A passkey, alerts when the app is closed, and the Copy and Share presses need a real certificate (the address of a test deployment:
`docs/next-version/DEPLOY-TEST-NETWORK.md`). A laptop browser on `http://localhost` is secure enough for alerts in principle. Tried
here, in Chromium with no connection to a push service: you sign up, back with the room box ticked (or press "Confirm this account backs the project" in the room: alerts are offered only to an account
linked to its wallet; before that the **You** page says "To tell which projects you back, the server needs this account confirmed."), open **You** (the server has a push key when you start the
script with `WORLD_PUSH=1 SERVE_HOST=localhost`), and under "Alerts when you are away" press "Turn on alerts". **What I saw:** the
press ended with "Alerts could not be turned on. Try again." because a test browser has no push service. In a desktop Chrome with a
connection it is **not tried by anyone yet**. The server's side of alerts (the message, its encryption, the three fixed sentences) is
proved by `scripts/pot-full-loop.sh pot-push.spec`, which uses a local stand-in for the push service.

## 6. When a step fails

- **The page says "The server didn't answer." or "No numbers yet":** wait a minute and reload; the server reads a block about every
  two seconds and signs a record about every half minute.
- **"Your wallet is on another network.":** press "Switch network".
- **The wallet is asked and says no, or you close it:** nothing was sent; press again.
- **A press is missing after a clock move:** the team has to check in again ("This week", "Check in only") and the server needs up to a
  minute.
- **Back says the door is shut:** same cause; check in, wait, reload.
- **The script stopped or the chain restarted:** everything in that world is gone; start again from part 2 (browser profiles keep
  their old account: use fresh ones).
- **Anything else:** the server's last lines are in the script's window; copy them with the step and what the screen said.

## 7. The web app on the same world (a laptop browser with a wallet extension)

The web app backs and takes out through the same contracts and the same server as the phone app. Start a world with the web app
built for it:

```
. ./bin/activate-hermit
scripts/web-pot-e2e.sh --serve
```

It needs everything in part 1, and runs `scripts/pot-full-loop.sh --serve` itself on this computer (`SERVE_HOST=localhost`), so
**do not start part 2 as well**. After about three minutes it prints "READY", the web app's address on Lantern's page
(`http://127.0.0.1:4191/launchpad/lantern?author=…`; `WEB_POT_PORT` picks another port), the chain's address and the phone app's
link to the same project. **Leave the window open**; Ctrl-C stops everything.

In the wallet extension add the network it prints (`Local test network`, the chain address, chain id 31337, ETH) and import one of
anvil's accounts, **2, 3, 6, 8 or 9** (the key is printed by the command in part 2, "The wallet"). Leave 0, 1, 4, 5, 7 and **10**
alone: the automatic run uses 10. Each account can take play dollars once.

1. Open the printed web address. **Working:** the Money card with "Play money", "The project's money" about "49 dollars" (the demo's
   first backer's 50, less the 2% fee), "What one Share gives if taken out now", "Where it stands" "Open" and "This can go up or
   down. It is not a return." A browser with no wallet extension says, under "Back this project", "Open this page in a browser with
   a wallet to back this project." With the extension but not connected the Back box says "Connect your wallet to back this
   project." and has the press "Connect your wallet"; press it and the wallet asks for the account once. If the wallet is on another
   network the box says "Your wallet is on another network. Switch it to this project's test network to back this project." with
   "Switch network".
2. **Working:** "You hold 0.00 play dollars." and "Get 1,000 play dollars". Press it; the dialog "Get play dollars" says "You get
   1,000 play dollars, once for this account. Play dollars are for trying the app: they have no value outside it." Press "Take 1,000
   play dollars". The wallet asks once. Then "You have your play dollars.", "You hold 1,000 play dollars." and "This account already
   took its play dollars. Each account can take them once."
3. Type 25 in "How many dollars?" and press "Back" (or Enter). **Working:** the dialog "Back this project" with "25 dollars", the
   fee, the Shares you get (2,450 Shares on a fresh world), "This can go up or down. It is not a return." and the play-money line
   once. Escape closes it and puts you back on "Back"; open it again and press "Back with 25 dollars". The wallet asks once. Then
   "Backed. Your new Shares show on this page." and under "Your Shares" the same number of Shares the dialog said.
4. Wait up to a minute without reloading. **Working:** "The project's money" goes up by 25 dollars less the fee (from about 49 to
   about 73.49): the server has read the block and signed a new record. Until then the card may say "The server has not read your
   last step yet, so these figures are from before it." with "Check again".
5. Under "Your Shares" press "Take out", choose "Half". **Working:** the dialog "Take out" shows the Shares you take out, what you
   get in dollars (about 12.24 for half of 2,450 Shares) and what you keep; "Details" says the least you would be paid ("If what you
   are paid would be less than … dollars when this lands, nothing is taken. There is no fee for taking out."). Press "Take out …
   Shares". The wallet asks once. Then "Taken out. The money is in your wallet."; "Your Shares" shows the other half, and the
   wallet's play dollars went up by what the dialog showed.
6. Wait up to a minute without reloading. **Working:** "The project's money" goes down by what you took out.
7. Open the phone app's printed link in another browser (or the phone, part 2): it shows the same project and the same figures.

The automatic version of steps 1 to 6 is `scripts/web-pot-e2e.sh` with no argument (it signs with account 10 and checks every figure
against the chain itself): run by an agent on 9 December 2026, where it saw the figures above. Step 1's no-wallet sentence and the
figures were seen in a browser against `--serve`. **Steps 1 to 7 by a person, with a wallet extension: not tried by anyone yet.**

## 8. The agent wallet (test networks only, not audited)

A founder gives an AI agent a wallet that can pay only inside a grant: who it may pay, the most for one payment, the most in all,
and until when. What it is, who holds which key and what it does not claim is in `docs/next-version/PQ-AGENT-WALLET.md`; setting up
the agent's side is `docs/next-version/PQ-AGENT-SETUP.md`. It is for a project **you run alone** and only on a test network.

### What an agent tried

Run by an agent in this repository, with these results (each is a command you can run again):

- **The money path on real contracts, with no page:** `bash scripts/pq-loop.sh`. It starts its own local chain, deploys the pot and
  the wallet's contracts, makes a wallet, funds it from the project's allowance, gives a grant, pays under it with the agent's
  program, is refused where it should be, takes grants back, takes money out and recovers the wallet. It ends with
  "N checks passed, 0 failed". The agent's run passed.
- **The page, in a browser, against a stand-in for the contracts:** `bash scripts/web-pot-mock-e2e.sh` (three builds of the web app,
  one after another; `ONLY=pot` runs the one with the card). The stand-in checks the signature of every call the page sends, so a
  page that signs the wrong thing fails. It covers making the wallet, moving money in, giving a grant, the list of grants and
  payments, taking back, recovery, a step that stops part-way, and who sees nothing. The agent's run passed.
- **The cryptography and the contracts:** `cd contracts/pq && forge test`, and the core tests in `packages/creaton-core`.

### What nobody has tried yet

- **The page against the real contracts.** No script starts a world with the wallet's contracts and a web app built for them: the
  loop uses the real contracts but no page, and the browser specs use a page but a stand-in. **Not tried by anyone yet.**
- **The page by a person**, with a real wallet extension and a real sign-in (including a passkey that is locked, and a recovery file
  you save and choose yourself). **Not tried by anyone yet.**
- **An agent that pays through its own program**, set up from `PQ-AGENT-SETUP.md` by a person other than its author. **Not tried by
  anyone yet.**

### What you can check yourself now

1. Run `bash scripts/pq-loop.sh` (it needs Foundry, node 22 or newer, jq, python3 and solc 0.8.30; the first line says what is
   missing). **Working:** it prints `N checks passed, 0 failed` after about half a minute and prints no key.
2. Watch the page work against the stand-in: `export PW_CHROMIUM_PATH=<a Chromium>` and
   `ONLY=pot SPEC=tests/e2e/pq-grant.spec.ts bash scripts/web-pot-mock-e2e.sh --headed`. **Working:** a browser opens on a
   founder's project page. Under "Run the money" there is **Agent wallet**, first saying "Test only. The agent wallet is not
   audited and works only on test networks with play money." Then you see "Create the agent wallet", "Move money in" and "Give an
   agent a grant". Nothing on the card says "quantum-safe" or shows a hash; the technical words are under "Technical details"
   (closed). The test ends green and the browser closes.
3. Read the card's limits as a person would: **Working:** the card says what the grant allows in dollars and dates ("You are about to
   sign: Up to $20 in all, at most $5 each time, only to these 2 addresses, until the end of …"), says the most you can give right
   now ("Most you can give right now: $40"), and refuses a grant above it with "You can give an agent at most $… right now. Give
   less, or draw more of the allowance first." Nothing is sent when it refuses.
4. Run `bash scripts/web-pot-mock-e2e.sh` with no argument. **Working:** three runs, each ending in passed with no failures
   (the plain and the no-network builds show no "Agent wallet" at all).

When a person has done a full run on a phone or a laptop against a real test network, say so here, with the date and what they saw.

## 9. Keeping a video stored (the web app, a wallet extension and two storage operators)

Post a video from the web app and pay the storage network to keep it, on a local test chain with play dollars. Two storage
operators run on your computer: they fetch the video's files from the server, check them and take their places, as the program in
`contracts/stake/README.md` does for anyone. Start the world:

```
. ./bin/activate-hermit
scripts/web-keep-e2e.sh --serve
```

It needs everything in part 7, plus the storage contracts built (`forge build` in `contracts/stake`), a server built from **this**
checkout (`cargo build -p buzz-relay`: a server from before the stored-video files were added refuses the video's files, and the
page then says the server did not take the file), and the server's **media store**: the server keeps a video's files in MinIO on
`localhost:9000`, which `docker compose up -d minio minio-init` starts. The script stops at once, saying so, if it is not
answering. It runs `scripts/pot-full-loop.sh --serve` itself, so **do not start part 2 or part 7 as well**. It then launches
Creaton's own pot, deploys the storage network for it, has two operators stake and start, and builds the web app for all of that
(reading the storage network from the deploy script's file, as a hosted build does). After about three minutes it prints "READY",
the web app's address (`WEB_KEEP_PORT` picks another port than 4192) and the two operators' logs. **Leave the window open**; Ctrl-C
stops everything, the operators included.

What is real here, and what is not: the chain, the contracts, the server, the files and what the operators do with them are the
real thing, on a test chain. The money is play money; the period is a day, so the operators take their places at once but the
first proof is due a day later (the chain's clock is not moved, and nobody reports an operator that misses a proof: no watcher
runs); and the price is set high (50 play dollars for a gigabyte kept a month, per copy) so a short clip costs a few cents.

Add the network the script prints to the wallet extension and import anvil's account **6, 8 or 9** (part 7 says how). Leave 0, 1,
4, 5, 7, 10, 11 and 12 alone.

1. Open the web app's address. Sign up with a recovery key ("Use a recovery key instead") and accept the terms if they are asked.
   **Working:** the feed, with "Add a video" in the box at the top. Nothing about keeping shows yet.
2. Open Lantern's page on this web app once (part 7, step 1), connect the wallet and press "Get 1,000 play dollars" (part 7, step
   2). Each account can take play dollars once. Go back to the feed.
3. Write a few words, press "Add a video" and choose a short video file from your computer (a clip of a few seconds is enough).
   **Working:** the box says what it is doing while it prepares the video ("Preparing your video…", then "Uploading… 1 of N"), then
   "Your video is ready." This is done in your browser and takes about as long as the clip plays. Press "Post".
4. **Working:** the post shows in the feed with its video, and the box offers "Keep it stored". Press it. The dialog "Keep this
   video stored" shows "How long" (1 month, 3 months, 12 months) and "Copies" (2 or 3), the price in play dollars with the date it
   stays kept until, "This video is N files." and how many times the wallet will ask ("twice for each file"). Nothing has been sent.
5. Choose 1 month and 2 copies and press "Keep stored for $…". **Working:** a line says which file it is on ("Keeping file 1 of N:
   confirm in your wallet"); confirm each prompt in the wallet (two for each file). Then "Kept by the storage network until …" and
   "N files paid for now." The wallet's play dollars went down by the price shown.
6. Close the dialog. **Working:** within about ten seconds the line under the post says "Kept by the storage network until …: 2
   copies held now." (Before that it may say "Paid to be kept by the storage network until …; no copy is held yet."; reload the page
   to read it again.) The two operators' logs, whose paths the script printed, show a line for each file they fetched and for each
   place they took.
7. Press the author's button "Keep video stored" under the post. **Working:** "Every file of this video is already kept, until …
   at least. There is nothing to pay." and a press that is greyed out. Nothing is sent to the wallet.

The automatic version is `scripts/web-keep-e2e.sh` with no argument. It signs with account 10, adds the short test clip in
`web/tests/fixtures`, posts it, keeps it for a month with two copies, and checks the chain itself: one deal per file, each for two
copies, each opened by that account, the play dollars that left the wallet equal to what the deals hold and (to the cent the
dialog rounds up to) the price the dialog showed, no leftover permission for the network to take more, two different operators
on every deal, and then the line under the post and the author's button (steps 3 to 7, apart from the dialog's wording). It is
not part of CI, because it needs the server's media store.

Seen by an agent on 10 December 2026: the automatic run passed in about 45 seconds (after a world that took about two minutes to
start). That machine could not run MinIO (no Docker, no download), so the server's media store was **a small S3 stand-in written
for that run and not kept**: the server, the chain, the contracts and the operators were the real ones. Run it against MinIO
before relying on it. **Steps 1 to 7 by a person, with a wallet extension: not tried by anyone yet.**

## 10. Sending a file straight to a storage operator (a local chain, no browser)

Part 9 has operators that fetch a video's files from the server. This part is the other road
(`docs/next-version/STORAGE-DELIVERY.md`): the uploader hands the file to an operator **that cannot reach any server holding it**,
and that operator takes the place and proves. It needs only the tools of the storage loop (`anvil`, `cast`, `forge`, `jq`,
`python3`, node 22 or later); no server, no wallet, no browser.

```
. ./bin/activate-hermit
ONLY=push scripts/storage-loop.sh          # about 30 seconds; without ONLY it runs the whole loop first (about two minutes)
```

What you should see, step by step (each line starts with `ok`; the first wrong figure stops the run with `MISMATCH`):

1. Two operators, D and E, stake. A payer opens one deal of two copies for a file of 1.5 MB.
2. D's program runs with a receiver and says where it listens. "Accepted D's announcement": it posted a signed, expiring note to
   the community's server (a stand-in that checks the signed request and the record as the real one does, and that holds no file).
3. Three hostile pushes to D (a deal that does not exist, bytes that are not the file, a body with no length) are answered 404,
   400 and 411, and D's folder holds nothing afterwards, not even half a file.
4. The uploader's side (the shared code the web app uses) reads the announcements, checks D's stake on the chain, and sends the
   file. It says **"Sent to 1 of 2 servers; the rest will fetch it themselves."** A second operator that announced but has no stake
   is never sent to.
5. D's program takes the seat for the file it was sent, and D's folder holds the file byte for byte. E, which receives nothing,
   fetches the other copy from a file server and takes the other seat.
6. In each of two periods D (from the pushed bytes: no server it knows has the file) and E prove; the last proof frees the seats; no
   claim is made. The last line is `storage loop (push to an operator): 9 steps, 49 checks, all passed`.

To run the same steps against a **real community server** (the Rust relay) instead of the stand-in, start the relay with a
Postgres, a Redis and a community for `127.0.0.1:<its port>` (see part 7 for what it needs; the media store is not needed for this,
set `BUZZ_GIT_CONFORMANCE_PROBE=false`), then:

```
ONLY=push COMMUNITY_URL=http://127.0.0.1:<its port> scripts/storage-loop.sh
```

The run then posts and reads the announcements through the relay's own `/events` and `/query` (with the signed requests the real
tools send), and says "the page finds N announcements that count on the real server" (records of earlier runs stay there until they
expire).

Seen by an agent on 10 December 2026: `ONLY=push scripts/storage-loop.sh` passed with 49 checks, and the same run against the relay
built from this checkout (an open community, Postgres 16 and Redis, schema from `pgschema`) passed with 46 (the stand-in's own counts
are not read there). **Not tried by anyone:** the browser's own push to an operator on a real address (the browser spec uses stand-ins
for the operators), an operator behind an https address, and a community that is not open (a member list), where an operator's Nostr
key would have to be allowed to post.

## 11. Private video, and letting people watch it (the web app, no chain, no wallet)

Post a video that only the people you choose can watch in full, as one person, and watch it as another. There is no chain and
no money in this part: it needs the community's server and its media store (the same one part 9 uses), the web app, and two
browser profiles (the second can be a private window).

```
. ./bin/activate-hermit
just services && just relay            # the server; leave it running
./scripts/dev-community.sh             # once, so the web app can connect to it
docker compose up -d minio minio-init  # the server's media store, as in part 9
just web                               # the web app; it prints its address
```

Open that address in two profiles. Call the first one Ana, the one who posts, and the second Ben. In each, sign up with a
recovery key ("Use a recovery key instead") and accept the terms if they are asked. Give each a name on their profile so you can
tell them apart. Ana presses "Follow" on Ben (search for him, or open his profile).

An account made with a browser extension to sign, or a passkey whose key this browser cannot read, cannot post or open private
videos here: the page says "This account signs in a way that doesn't let this browser keep private-video keys" and to use an
account made with a recovery key (or to post an ordinary video). Use a recovery key for this part.

1. As Ana, write a few words, tick **Private video**. **Working:** a menu "Free opening" with "None", "4 seconds" and longer, and
   the lines "Only people you let watch can see all of it, though they could still record or share it. Everyone sees the cover
   picture and the free opening." and "The key to a private video is kept only in this browser. If you clear this browser's data
   or use another device, you won't be able to open your private videos or change who can watch." Choose "4
   seconds", then press "Add a video" and choose a clip of about ten seconds or more (a video no longer than its free opening is
   refused, and says so before anything is sent).
2. **Working:** the box says what it is doing ("Preparing your video…", then "Uploading…"), then "Your private video is ready. The
   first 4 seconds are free for everyone." followed by the same line about the key being kept only in this browser. This takes
   about as long as the clip plays. Press "Post".
3. **Working:** the post shows in Ana's feed and plays all the way, with sound, as it would for any video. Under it is a button
   "Let people watch" (only Ana sees it).
4. As Ben, open the feed. **Working:** the post's picture and the first 4 seconds play, then the video stops and the picture
   is replaced by "Private video" and "This video is private. The creator can let you watch." It is a calm note, not an error.
   It has no "Try again" press, because trying again would change nothing.
5. As Ana, press "Let people watch" under the post (the Enter key works too). **Working:** a sheet "Let people watch" says "No one
   yet. Search for someone below." and, under "Videos you have already posted stay open to people you let watch", what removing
   someone does, that people you let watch can also record or share what they see, that other people can find out who is on the
   list, and that the list is kept only in this browser. Search for Ben (his name, or his profile link) and press his name.
6. **Working:** "Ben can watch your private videos now." and Ben under "People who can watch". If Ben had never opened one of
   Ana's private videos in step 4, it says instead "Ben can't be let in yet. Ask them to open one of your private videos here
   once, then try again." and nothing is changed: do step 4 as Ben, then try again. Escape closes the sheet and puts you back on
   the "Let people watch" button.
7. As Ben, reload the feed. **Working:** the same post now plays past the free opening, to the end, with sound. The seek bar and
   the size choice work as in any video.
8. As Ana, open the sheet again and press the button "Remove Ben from the people who can watch". **Working:** "Ben is off your list.
   Private videos you post from now on are closed to them. The ones you already posted stay open to them." Close the sheet and post
   a second private video as in steps 1 to 3.
9. As Ben, reload. **Working:** the second video shows the free opening and then "This video is private. The creator can let you
   watch."; the first video still plays in full. This is on purpose, and the sheet says so: a key someone has been given cannot be
   taken back, so taking Ben off closes what Ana posts from now on and cannot close what Ben already could watch.
10. Post one ordinary video as Ana (leave "Private video" off). **Working:** Ben plays it at once, with no note and no sheet; it
    is the same as before this part existed.

What the app keeps, and where: Ana's keys for her private videos, and her list of people, are kept locked in the browser she posts
from, under a key made from her account. They are **not** copied to the server, so another browser or phone of hers cannot show
her private videos in full or change her list, and clearing this browser's site data loses them. Ben's key to a video is kept locked
in his browser once it has opened that video, so the video still plays if Ana's file of keys is later removed. The server holds
only what it must: the sealed pieces of the video, one small file that only the people on Ana's list can open, and two small public
notes (Ben's public key, and which file is Ana's list). The file does not list names, but anyone who already knows a person's
public key can check whether that person is on the list, and the size of the file shows about how many people are on it: do not
treat the list as private. After Ana takes someone off, the older file that still lists them stays on the server.

Two limits worth trying: open Ana's own private post in a second browser signed in as Ana, or in the same browser after clearing
its site data. **Working:** the post says "This is your private video, but its key isn't in this browser. Open it in the browser you
posted it from." (and not that the creator can let you watch). If Ana had already let someone watch, that second browser also
refuses to start a new private video ("Your private videos' keys are in another browser, or were cleared from this one") rather
than make a second first key that would shut those people out. Two tabs of the same browser share the keys safely.

What this is not: nobody pays anything, there is no subscription, and "who can watch" is just Ana's own list. Someone who can
watch can also record their screen or share what they saw; the app cannot prevent that, and the sheet and the post box say so.

The browser specs are `web/tests/e2e/video-private.spec.ts` and `video-watch.spec.ts` (run with Playwright, `pnpm build` first). They
use a stand-in for the server and the file store, and cover steps 1 to 10 above, a server that sends a different file of keys than
the one Ana named, and a key that does not open the video (both end in the calm note and never past the free opening).

Seen by an agent on 11 December 2026: those specs passed against the stand-ins. **Not tried by anyone:** this part against the real
server and MinIO, and steps 1 to 10 by a person.

## 12. Choosing a video's size (the web app, no chain, no wallet)

Every posted video can be watched on **Auto** (the player picks a size from how fast the connection is) or on one fixed size you pick.
You need a video that was posted with at least two sizes. A short clip posted from a laptop usually has two.

1. Post a video from the post box, and a second one with **Private video** ticked (free opening 4 seconds).
2. Scroll a post into view. It starts muted, and a small button in the top right corner reads "Auto (360p)" (it may say just "Auto" for a
   moment before the first piece is on screen).
3. With the keyboard, Tab to that button and press Enter or Space. **Working:** a menu opens with "Auto" ticked, then each size the video
   has, and no others. Arrow keys, Home and End move; Escape closes it and puts focus back on the button.
4. Pick "720p". **Working:** the button now reads "720p", the video keeps playing from the same spot (no restart, no flicker), and from the
   next piece on it stays at 720p. In your browser's developer tools (network tab) you can see only the 720 file being asked for.
5. Slow the network down in developer tools ("Slow 3G") and pick a size that is too big. **Working:** one calm line appears under the
   button: "This size may pause now and then on your connection." It does not appear for the smallest size or for Auto.
6. Pick "Auto". **Working:** the button reads "Auto (720p)" while a 720p piece is on screen, then follows what Auto chooses.
7. Reload the page. **Working:** your last choice is still there (it is kept on this device only).
8. Private video, as its creator: pick a fixed size. **Working:** it plays past the free opening at that size. Open the same post in a
   browser with no key and the same saved choice: it plays only the free opening, shows the calm private-video sentence, and nothing
   past the opening is asked for.
9. On a phone: **Working:** the button and the menu items are easy to tap, and the open menu stays inside the video (it scrolls if the
   video is small) and never sits over the post's action buttons.

What this is not: no manual choice for live video (there is none yet), and nothing is paid or measured per second.

The browser spec is `web/tests/e2e/video-quality.spec.ts` (9 tests; run with Playwright, `pnpm build` first). It uses a stand-in for the
server and the file store. Seen by an agent on 11 December 2026: it passed. **Not tried by anyone:** steps 1 to 9 by a person, Safari or
an iPhone, touch use of the menu, and a real slow connection.

## 13. Keeping a file as pieces, and getting it back with some lost (a local chain, no browser)

`STORAGE-ERASURE.md` describes a cheaper way to keep a big file safe: cut it into 10 parts, work out 5 spare ones, and give each of the
15 parts to a different operator. **Any 10 of the 15 bring the whole file back.** This part runs that on the real storage network (the
same contract part 9 and part 10 use; each part is just a file with one copy), and then breaks it on purpose. It needs only the tools of
the storage loop (`anvil`, `cast`, `forge`, `jq`, `python3`, node 22 or later); no server, no wallet, no browser.

```
. ./bin/activate-hermit
ONLY=pieces scripts/storage-loop.sh        # the one command; about 40 seconds (without ONLY it runs the whole loop first, a few minutes)
```

For a smaller group (3 parts and 2 spares, the same steps with 7 operators): `ONLY=pieces PIECES_K=3 PIECES_M=2 scripts/storage-loop.sh`. Any other `ONLY`, and a shape that needs more operators than anvil has accounts for (k + 2m over 37), is refused at once with exit 2.

What working looks like, step by step (each line starts with `ok`; the first wrong figure stops the run with `MISMATCH`):

1. 20 operators (15 for the parts, 5 for the repairs later) stake. A made-up file of about 30 KB is kept as 10 data parts and 5 spare
   ones: "the network keeps 45015 bytes for it, 1.50 times the file (three whole copies are 3 times)".
2. A short text, the file's "record", is written and read back; it names the file and every part.
3. One deal for each part, each on an operator of its own: "no operator holds more than one piece: none". Every operator proves its
   part in the next period, and no proof is missed.
4. The file is read back: the bytes equal the original, and "only the data pieces were used" (the 5 spare parts are not even asked for
   while nothing is lost).
5. **Five operators are lost on purpose:** three are stopped, and on two others one byte of the stored part is changed. The file is read
   again and still equals the original; the changed parts are "caught by their roots and set aside", never used.
6. **One more operator is stopped (6 lost, more than the 5 spares cover).** The read fails, says so in words ("9 of the 10 pieces
   needed could be read; did not come: ...; wrong bytes, set aside: ..."), the error is `too-few-pieces`, and **no bytes at all** come
   back: never a file with a hole in it.
7. That operator comes back. An audit names the 2 damaged parts missing and the 3 stopped operators' parts *unreachable* (it could not
   find out, which is not the same as lost); a second audit still cannot reach those 3, so all 5 are worked out again from the 10 good ones (and each is checked
   against the record before anything is paid for), a new deal is opened for each on a new operator, and each takes its seat.
8. An audit finds all 15 parts good, the repaired ones are read from their new operators, and the file is read once more. The last line is
   `storage loop (10 + 5 pieces): 11 steps, 88 checks, all passed`. The record was never changed by the repair.

What this is not, and what nobody has tried:

- It is **not in the web app**: posting, playing and keeping a video work exactly as before with whole copies, which are still the
  only way the app keeps a file. Nothing here is metered or charged to a person.
- The operators here do not serve reads; the loop puts a small server over each operator's folder to stand in for that.
- The operators that were lost are not slashed in this run (part 9's watcher does that on whole-copy deals), and **who pays for a repair is
  still undecided**: here the payer who kept the file pays.
- Nothing yet makes sure the 15 operators are really separate people, companies or places; the loop just uses 15 keys.
- Seen by an agent on 11 December 2026: `ONLY=pieces` passed, and so did the whole loop with it at the end (24 + 5 + 9 + 11 steps). **Not tried by anyone:** it by a person, a file of more than a few
  KB, a real network of operators, and anyone reading the file while the repair is under way.

## 14. Going live, and watching it (the web app, no chain, no wallet, a stand-in server)

`LIVE-VIDEO.md` describes live video: the stored-video pipeline played while it grows. This is its first slice, on one computer, with a
**stand-in server** (`scripts/live-standin.mjs`, plain Node, nothing to install) that holds the pieces and carries the signed
"notes" to viewers. It is not the real server and not in the app's menus: it is a test page, clearly labelled, at `/live-test`
(shown in a dev build; a production build shows it only when built with `VITE_LIVE_TEST=1`). Nothing is metered or charged.

```
. ./bin/activate-hermit
node scripts/live-standin.mjs                 # the stand-in server on http://127.0.0.1:8787 (leave it running)
cd web && pnpm install && pnpm dev            # the app; open http://localhost:5173/live-test
```

What working looks like, step by step:

1. The page says "Live video test", "Go live (test)", a helper address (already `http://127.0.0.1:8787`), a picture (the test picture
   with a clock, or your camera), a piece length (1 or 2 seconds) and a size. Press **Go live (test)**. It says "You are live",
   shows pieces sent and a **Link for watchers**.
2. Press **Watch in this window**, or open the link in a second window. After about 2 to 5 seconds (the delay is the piece length
   times 2.5) the picture plays. The test picture has a clock and a row of black and white squares; **Seconds late by the clock in the
   picture** reads about 2.5 with 1 second pieces. **Pieces received** goes up, **Pieces refused** and **Pieces lost** stay 0.
3. **A late joiner:** wait 15 seconds, open the link in a third window. It starts at the edge ("Started at piece" is near the
   newest, not 1), not at the beginning.
4. **Make the helper lie.** To see the fallback, type `http://127.0.0.1:8787,http://localhost:8787` in **Helper address** before you
   press Go live (step 1), so there are two addresses. Then open the watch view (press **Watch in this window**, or open the link):
   it has a link, **Helper controls (test only)**, that opens `http://127.0.0.1:8787/`. Press "Change one byte of the next piece
   read" there, then open a new watch window with the link: that piece is **refused** (the counter goes to 1) and the picture still
   plays, from the other helper. With one helper address only, a watcher that is lied to gets "This live can't be read from the
   helper right now" and shows nothing wrong. Press "Drop the next head (a number is skipped)": the next note after it is refused
   ("Notes refused" 1), the watcher asks the helper to start the notes again and carries on. "Be honest again" ends it.
5. **Pause and come back:** pause the picture for ten seconds; "Seconds behind the newest piece" grows. Press **Back to live**: it
   drops to about 2 seconds and the picture jumps to the edge.
6. **End the live** on the creator page: it says "Ending the live." and then "The live has ended." A watcher in this window (from
   **Watch in this window**) and one in another window both end with "The live has ended." If the last piece or the last note
   cannot be sent, the creator page says so ("The helper didn't answer, so the live ended...") and never "The live has ended."
7. **A helper that goes away:** stop the stand-in for a few seconds while a watcher is open. The watcher says "This live can't be
   read from the helper right now" if it could not read the opening parts, asks again by itself (a little later each time), and
   picks up when the helper is back. A link whose helper never answers says "Waiting for the live to start.", then "Live may
   have stopped." after 15 seconds and "This live has stopped." after 60.

The same, by itself, in a headless browser (needs Playwright and Chromium; the proof starts its own stand-in and web server):

```
NODE_PATH=/opt/node-tools/node_modules:$PWD/node_modules PLAYWRIGHT_CHROMIUM=/path/to/chromium node scripts/storage-live-proof.mjs
```

It goes live, plays, joins late, changes a byte (refused and counted), skips a note (refused, and the picture carries on),
presses Back to live, reads the seconds behind, ends a live that is watched in the same window, runs a camera live with the fake
camera, and then **breaks the hash check and the note-order check on purpose, and checks that the very assertion that watches
each fails** (and fails the run if the broken check never reached the page). The rules (head, viewer, creator, sender, pace, stream, stand-in) have node tests: `node --test scripts/live-standin.test.mjs`, and
the `live-*.test.mjs` files under `packages/creaton-core/src/storage` and `web/src/features/video/lib`. The numbers in `LIVE-VIDEO.md` section 4 come from
`scripts/storage-live-measure.mjs`, run the same way.

What this is not, and what nobody has tried:

- It is **not a real server**: pieces sit in the stand-in's memory (bounded: 600 pieces, 256 MB, 4 lives, 64 watchers; change a limit
  with `--max-bytes N` and the like, a value that is not a whole number stops it at start), it does not
  check who signs a note, and it lies on request. The real one is step 2 of `LIVE-VIDEO.md`; no new kind of event or relay
  code exists yet (the notes carry a placeholder kind, 24401, not registered anywhere).
- **No sound** (the note format has room for it; the creator sends the picture only), no account key signing for the live (the
  watcher is given the live's own key in the link), and no second server pulling from the first.
- The delay table is from a container and one picture; **a phone, a camera on a phone, a real uplink and a mid laptop's CPU are not
  tried**. Seen by an agent on 11 December 2026: the proof passed, and its two broken-guard runs failed as required. **Not tried by
  anyone:** it by a person in two real windows, or with a real camera. A live ends by itself, cleanly, a few seconds before the most a note can name
  (6 hours of 1 second pieces); that is tested by driving the piece count, not by waiting six hours.

## 15. Going live on the server, and ending it as a moderator (the web app and a local server, no chain, no wallet)

Part 14 went live through a stand-in. This is the same live through **the real server** (the Rust relay): the account signs
once that the live's own key may post for it, the server checks every piece and every note, and a moderator can end the live.
Still a test page (`/live-test`, in no menu, shown in a dev build or one built with `VITE_LIVE_TEST=1`), and nothing is metered or charged.
`LIVE-VIDEO.md` step 2 has what was built; `BUZZ_LIVE_ENABLED` is off by default, so a server you did not start with it has no live routes.

You need Postgres and Redis (the local server's normal needs, see `CONTRIBUTING.md`) and a closed community with at least three
people in it: one who goes live, one who watches, one who is a moderator or admin (they are added to the community's members; the
proof script below does it with SQL, a real community does it in the app).

```
. ./bin/activate-hermit
cp .env.example .env                     # then set, in .env:  BUZZ_LIVE_ENABLED=true   BUZZ_LIVE_CREATORS=members
just setup && just relay                 # the server on http://localhost:3000, and it also serves the web app (BUZZ_WEB_DIR=./web/dist)
cd web && VITE_LIVE_TEST=1 pnpm build   # so the server has an app that includes the test page; or use pnpm dev and point it at the server
```

What working looks like, step by step:

1. Sign in as the creator in one window and open `/live-test`. The **Where to send it** box has **A helper on this computer** and
   **This server**. Pick **This server**. (If your key is held by a browser extension or a locked passkey, the choice is greyed out with a
   note: this first slice needs the page to hold the key so it can sign the permission once; watching on the server needs it too, because every read is signed.) Press **Go live (test)**. It says
   "You are live" and shows a **Link for watchers** that ends with `via=server`.
2. Open that link as a member in a second window (a second browser profile, signed in as someone else). After about 2 seconds
   (1 second pieces) the picture plays; **Seconds late by the clock in the picture** reads about 2.1. Open it as a person who is **not** a member: no piece arrives and the
   page says "Only members of this community can watch this live.".
3. **A second live from the same account:** in a third window signed in as the creator, press **Go live (test)** with **This server**.
   It says "You are already live. End that live before you start another. If you just closed a live, wait a couple of minutes and try again." and nothing starts.
   (A live whose page was closed without ending it is ended by the next start from the same browser; from another browser it ends by itself after about two minutes without a note.)
4. **A moderator ends it.** In a fourth window, signed in as the moderator (or the community's owner), end the live. The app's
   moderation screen for it is not built yet; the proof script presses the same lever with a signed `POST /api/live/{session}/end`
   (try it with `curl` and a signed header the same way). The watcher's window stops within a second or two, the picture is paused, and
   the state reads **A moderator ended this live.**; the creator's page says "The server ended this live (a moderator ended it, it reached its limit, or your
   permission to post ran out). Start a new live to go on." and stops sending. An ordinary member pressing End gets 403.
5. After the End, a piece sent to that live is refused (410), and so is a read of one. The creator **can start a new live** afterwards.
6. **Leaving it alone:** a live ends by itself at its length cap, when the permission window runs out and cannot be renewed, or when no
   head arrives for two minutes; the viewer then says why in plain words. The page checks every minute and signs a new permission during the last
   ten minutes of each 50-minute permission, so a network log shows no renewal for the first forty minutes of a live, then one a minute until it goes through.
7. **Taking the creator out of the community** while they are live ends the live within about five seconds of their next piece or head, with
   the server's own note ("restricted"). The same goes for demoting them below admin when the server lets only admins go live
   (`BUZZ_LIVE_CREATORS=admins`).

The same, by itself, with a real local server and two headless browsers (needs Postgres, Redis, Playwright and Chromium; the proof starts
the server from `target/debug/buzz-relay` and seeds its own community):

```
cargo build -p buzz-relay && (cd web && VITE_LIVE_TEST=1 pnpm exec vite build --outDir /tmp/live-dist --emptyOutDir)
NODE_PATH=/opt/node-tools/node_modules:$PWD/node_modules PLAYWRIGHT_CHROMIUM=/path/to/chromium \
  LIVE_PROOF_DATABASE_URL=postgres://USER@127.0.0.1:5432/DB LIVE_PROOF_REDIS_URL=redis://127.0.0.1:6379 WEB_DIST=/tmp/live-dist \
  node scripts/storage-live-relay-proof.mjs          # LIVE_PROOF_ONLY=refusals skips the browsers
```

It prints 52 checks: the server's refusals (not a member, a permission signed by someone else, a body that does not hash to its name, a
signature that does not name the body, the account's own key where the live's key is needed, an unsigned upload, a body that is no part, an
unknown live, an over-size body, a head naming an unheld piece, a skipped note number, another community's address, a note published on
the socket, a rate that is too fast, an ordinary member's End, and a creator who is removed from the community while live being ended on their next note), then the moderator's End and what follows, then two windows: the creator
goes live, a member plays, a non-member receives nothing, a second live is refused in plain words, a moderator's End stops the viewer, and the
creator's page says the server ended it. The Rust rules have tests that need no database: `cargo test -p buzz-relay --lib live::`; the node rules
are `live-delegation`, `live-auth`, `live-ended`, `live-fixture` and `live-session` tests under `packages/creaton-core/src/storage`.

What this is not, and what nobody has tried:

- **Memory only.** Pieces live in the server's memory (the last minute or so; 8 lives, 256 MiB, 32 MiB a live per process; an ended live keeps its bytes for up to 10 minutes but gives them up at once when a live that is running needs room). The on-disk log is step 5
  of `LIVE-VIDEO.md`; restarting the server ends every live in progress, and nothing can build a replay yet. A second server process does not know
  of a live that began on the first.
- **No audit row for an End, no moderation screen, no sound.** (A live for backers only is part 17.) An extension-held or passkey-locked account key cannot go live
  on the server yet.
- Seen by an agent on 11 December 2026 in a container with headless Chromium: all 52 checks passed in 3 of 3 runs after the review fixes, and 47 of the earlier checks passed in 5 of 6 runs before them; the one earlier failing run stopped at its 13th check and its log was not kept, so its cause is not known (the viewer was about 2.1 to 2.4 seconds late with 1 second pieces; a
  moderator's End stopped it in 35 to 54 ms; the creator made 12 uploads; a piece went from closed to its note accepted in about 41 ms). **Not tried by anyone:** it by a person in two real
  windows, a phone, a camera, more than one viewer, a slow or lossy network, a clock that is minutes wrong, and the server under load.

## 16. Chat beside the live picture (the web app and a local server, no chain, no wallet)

Part 15's live, with a chat next to it. A message is held back until the viewer's own picture reaches the moment it was typed
at, so the chat never runs ahead of what is on screen. Still the test page (`/live-test`, in no menu) and nothing is metered.
`LIVE-VIDEO.md` step 3 has what was built. You need the same setup as part 15, and a **room** (a private room is the interesting
one) that the creator, the watcher and a moderator are in, with the moderator an admin of the room.

What working looks like, step by step:

1. Sign in as the creator and open `/live-test`. Under **Where to send it** pick **This server**, and under **Chat room** pick your
   room (the first choice, "No chat", means no chat). Press **Go live (test)**. A **Chat** box appears next to the picture, and the **Link for
   watchers** now names the room.
2. Open that link in a second window as a member of the room. After a couple of seconds the picture plays and its **Chat** box has a
   box to write in. Type a message there and press Enter (or **Send**): it shows in the **creator's** window at once, in well under
   a second.
3. Type a message in the **creator's** window. The watcher does **not** see it yet. A couple of seconds later (the picture's own delay),
   as the picture reaches the moment you typed it, it appears.
4. In the watcher's window pause the picture for 10 seconds while the creator types two or three messages. The watcher's chat shows
   nothing new while paused. Press play: the messages come up one at a time, as the picture reaches each. Press **Back to live** and
   whatever is left appears.
5. Open the link in a third window part-way through. Its chat shows what its own picture has passed, not what is still to come.
6. Open the link as a person who is in the community but **not** in the room: the picture plays, the chat says "You are not in this room, so
   you can't read or write in its chat. Its owner can add you." and there is no box to write in.
7. As the moderator (an admin of the room) press **Remove** on a message: it leaves every window within a moment. An ordinary member
   has no Remove. (A community admin who is not an admin of the room sees Remove but the server refuses it; see Open in step 3.)
8. Send two messages in quick succession: the second is held by the page with "Wait a moment before you send another message." and its
   words stay in the box.

The same, by itself, in two or more headless browsers against a real local server (needs Postgres, Redis, Playwright and
Chromium; build the server and the test web app as in part 15):

```
NODE_PATH=/opt/node-tools/node_modules:$PWD/node_modules PLAYWRIGHT_CHROMIUM=/path/to/chromium \
  LIVE_PROOF_DATABASE_URL=postgres://USER@127.0.0.1:5432/DB LIVE_PROOF_REDIS_URL=redis://127.0.0.1:6379 WEB_DIST=/tmp/live-dist \
  node scripts/storage-live-chat-proof.mjs            # CHAT_PROOF_BREAK=hold|limit|removed|refused breaks one guard on purpose
```

It prints 25 checks (all of the list above, with the numbers, and a busy-room leg: see the limit below), and with `CHAT_PROOF_BREAK=<guard>` it builds the app with that one guard
broken and passes only if the checks that watch it fail. The rules have node tests: `live-chat`, `live-creator`, `live-view` and
`live-chat-copy` under `packages/creaton-core/src/storage` and `web/src/features/video`.

What this is not, and what nobody has tried:

- **No phone, no camera.** The test that decides the biggest unknown of the live work (an Android phone as creator with the screen locked
  for 30 seconds, an iPhone as viewer) was not run, and the chat has only been seen in headless Chromium windows on one machine.
- **A late joiner gets at most the room's last 100 records**, shared with everything else in the room (chat, reactions, edits, deletions,
  removals). In a busy room the live's earlier chat is not among them; what is typed after you join shows. The proof's last leg puts 110
  other records in the room and shows a late joiner with none of the earlier chat.
- A message is a normal room message with one extra tag, so it stays in the room's history after the live; the page just does not show it until
  the viewer has reached it. Edits are not shown. Nothing here is replayed with a recording (step 5).
- Seen by an agent on 11 December 2026: all 25 checks passed (A saw B's message in 55 to 83 ms; B showed A's message 2.3 to 2.6 s after it was typed,
  against a picture 2.1 to 2.4 s late; no window ever showed a message ahead of its picture). **Not tried by anyone:** it by a person in two real
  windows, a phone, more than a few viewers, a slow or lossy network.

## 17. A live for backers only (the web app and a stand-in helper on this computer, no chain, no wallet)

Part 15's live, with one more choice: **Backers only**. Each piece is locked on the creator's page before it is sent, so a helper
only ever holds locked bytes (checked here against the stand-in helper; a backers-only live through the server's own live route has relay tests
and was not tried in a browser), and only a person whose key desk gives the key can watch. Still the test page
(`/live-test`, in no menu), and nothing is metered. `LIVE-VIDEO.md` step 4 has what was built.

**The real operator key network is NOT built.** The only key desk is the stand-in one private video already has (keys a browser
holds, and the box a creator makes for paid-up people). For this test the page makes up its own keys and a "backer" is a window
you hand them to by pasting. Nobody has tried it with real key operators, real paying viewers, or a phone.

You need the stand-in helper (`node scripts/live-standin.mjs`) and the test web app (`VITE_LIVE_TEST=1`, or the dev server), as in part 15.

What working looks like, step by step:

1. Open `/live-test` in one window. Tick **Backers only**. Under **Test only** type `30` in "Change the key every this many seconds" (the
   key then changes 30 seconds after you go live, and again every 30 seconds). Read the sentence under the box: a backer could still
   record it or pass the key on, and the key is kept only in this browser. Press **Go live (test)**. A box of lines like `1:ab12...`
   appears ("Keys for your backers"): copy all of them.
2. Open the **Link for watchers** in a second window. It says "Backers only." in the picture area and shows a calm note, with no
   picture and no red error. That is what someone without a key sees. A box "Paste keys to watch as a backer" is under the picture.
3. Paste all the lines into that box and press **Use these keys**. The picture plays from the live edge. Leave it playing: it goes
   across the change of key at 30 seconds and should not stop or jump.
4. Open the link in a third window and paste **only the first line**. It plays until the 30-second mark, then stops and says "The live
   went on to a new month, and you don't have its key. It is for backers only." The second window keeps playing.
5. Open the link in a fourth window after the 30-second mark and paste all the lines. It starts near the newest piece, not at the start.
6. Give the creator two helper addresses (`http://127.0.0.1:8787,http://localhost:8787`) so a window can fall back to the second. Open the
   helper's own page (**Helper controls (test only)**) and press "Change one byte of the next piece read" while a backer window plays:
   that window's **Pieces refused** goes to 1, the picture still plays, and nothing changed was ever opened with a key.
7. Try the creator's other test setting, "Keys made for this many stretches". With `2` and a 30-second key, the live starts, goes across one
   change of key and, at the second change, **ends in words** ("Next month's key was not ready when this month ended, so the live
   stopped there. It never went on without the key.") and sends nothing unlocked. With `1` it will not even start ("This month is nearly
   over and next month's key is not made yet...").
8. Leave the key setting empty and the page uses the signed-in account's own private-video keys, the newest period it holds, for the whole
   live. A live never makes a key: if you have never posted a private video, it refuses in words ("You have no key for your backers yet...")
   and you make the key first by choosing **Private video** on a post. Viewers are then opened by the box a creator makes for private
   videos (**Let people watch**). Its reading of keys, its refusals and the order of a viewer's desks have node tests with made-up keys;
   nobody has tried it in a real browser with a live.

The same, by itself, in several headless browsers (needs Playwright and a Chromium that can encode video, and the web app's dependencies):

```
NODE_PATH=/opt/node-tools/node_modules:$PWD/node_modules PLAYWRIGHT_CHROMIUM=/path/to/chromium \
  node scripts/storage-live-backers-proof.mjs
```

It runs steps 1 to 5 above with headless windows against the stand-in helper (the creator page keeps a few clear bytes of every piece, in
test builds only, and the proof looks for them in everything the server holds), then breaks the hash check, the sealing and the change
of key one at a time, and passes only if the assertion that watches each one fails. Several minutes (the first page load of a cold dev server is slow).

What this is not, and what nobody has tried:

- **No real key operators, no real paying viewers, no phone, no camera in this proof.** Seen by an agent on 11 December 2026 in a
  container with headless Chromium: all the checks passed in 2 of 2 runs (a backer received 39 pieces with none lost or refused, pieces never stood
  still for 4 s and its picture never stood still for 1.5 s (read from the play head about every half second, at worst 1.2 s apart); the person with the first key opened 29 pieces and stopped at piece 30; the viewer without
  a key opened none; the stand-in helper held 40 pieces with none of the clear bytes in them; sealing took a median 0.43 ms a piece).
- **There is no month calendar.** A "month" here is a number the creator holds, and the test setting is the only thing that changes it on a timer.
  There is also no cover picture for a live, so the "Backers only" note sits over the picture area; and no free opening is offered on the page.
- **The chat** is part 16's chat. For a backers-only live the page only reminds the creator to pick a room only backers are in; it adds no chat code.
- A live that cannot get the next key **ends** (viewers see it stop); the recording of it (step 5) does not exist yet.

## 18. Writing backers down each period (a local chain and three key servers, no browser), and "Keep my access" (the web app)

Part 11's private video and the key servers of `SEAL-SPIKE.md` let a person open a period's private posts only if the chain
says they back the plan, or if somebody wrote them down while they did (`BACKING-HISTORY.md`). This part is the writing down:
the **keeper** program and the backer's own line on the Money card. Nothing is metered, and the money is play money on a test
chain.

### 18.1 The keeper, by itself (about a minute, nothing to start by hand)

You need Foundry (`anvil`, `forge`, `cast`) and the key server built once (`cargo build -p creabuzz-key-server`). Then:

```
. ./bin/activate-hermit
node scripts/seal-keeper-proof.mjs
```

It starts a chain with the real pot and the real adapter, three real key servers and, as a separate program each time, the real
keeper, and removes every program and folder it started (by process number) when it ends. **Working:** ten lines that start
with `ok`, in this order, then a JSON report on the screen and the closing line "Proven: with a real chain, the real pot, the real
adapter, three real key servers and the real keeper program, backers are written down each period, a leaver is not, ...":

1. "the keeper refuses to run without a key, and refuses a key with no coin; nothing was written"
2. "the creator sealed periods 1 and 2 to three servers (2 needed) and is gone"
3. "alice, bob and carol backed; period 1 began; carol took her money out"
4. "a dry run names alice and bob, skips carol (holds nothing), sends nothing and writes no file"
5. "the real run wrote alice and bob for period 1 (the chain says so); carol and a stranger who never held Shares are not written"
6. "a second run sends nothing, by its own rule and when forced to look"
7. "erin backed mid-period: an automatic run waited, and the run in the last quarter wrote her down"
8. "alice left and period 2 began: the keeper resumed from its cursor, wrote bob and erin for period 2, and did not write alice"
   then "a cursor past the chain's end (a reset chain) is refused with what to do, and nothing is sent or changed"
9. "the key servers: alice, who left, still opens period 1 and is refused period 2; bob opens both; carol, never written down, opens neither"
10. "no key appears in anything the keeper printed"

The `gas` part of the report has the gas of each call from its receipt. A line that does not appear, or "NOT PROVEN" followed by a
reason, is a finding: write down the line.

### 18.2 The keeper, run by hand against a chain you start

```
. ./bin/activate-hermit
anvil --port 8545 --slots-in-an-epoch 1 --code-size-limit 49152 &   # note its process number to stop it later
cd contracts/seal
FOUNDER_A_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
FOUNDER_B_KEY=0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d \
PERIOD=86400 forge script script/DeploySpike.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --code-size-limit 49152
cd ../..
```

The two `--code-size-limit 49152` are needed for now: the sales contract is over the 24,576 bytes a stock chain accepts (about 30,800;
the owner has not yet chosen between a Robinhood-only size and a smaller contract, `OPERATOR-RENEWALS.md` section 1). Without the flag on
the node the deploy transaction fails, and without it on `forge script` the script stops before it sends. The same holds on Sepolia and
Ethereum: this build cannot be deployed there.

That writes `contracts/seal/deployments/seal-spike-31337.json` with `launcher`, `access`, `planA`, `treasuryA`, `sharesA`, `usd`. Back
plan A from one of anvil's accounts (these keys are anvil's published ones and hold no value; use account 2's, below), then look:

```
KEY=0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a
cast send <usd> "faucet()" --private-key $KEY --rpc-url http://127.0.0.1:8545
cast send <usd> "approve(address,uint256)" <treasuryA> 100000000 --private-key $KEY --rpc-url http://127.0.0.1:8545
cast send <treasuryA> "join(uint256,uint256,address)" 100000000 0 <account 2's address> --private-key $KEY --rpc-url http://127.0.0.1:8545
SEAL_KEEPER_KEY=0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d \
  node scripts/seal-keeper.mjs --rpc http://127.0.0.1:8545 --launcher <launcher> --access <access> --plan <planA> \
  --cursor /tmp/keeper.json --dry-run
```

**Working:** plain lines on the screen, such as "Plan 0x…  is in period 0 (not yet its last part).", "Read the Shares log to block … (… pages, … transfers).",
"period 0: 1 names in 1 calls" and "Dry run: nothing sent. The first call (1 people) would use about … gas." A dry run needs no key (leave
`SEAL_KEEPER_KEY` out) and writes no file. Run it again without `--dry-run`: "Wrote 1 call for 1 person: the chain has 1 written down for
period 0." and "Gas used: … in total, about … per person." Check with
`cast call <access> "checkedIn(bytes32,address,uint32)(bool)" <planA> <account 2's address> 0 --rpc-url http://127.0.0.1:8545`:
`true`. Run the keeper again: "Nothing to do: …" (it already wrote this period; add `--when now` to make it look anyway, and it sends
nothing). Without any key (and without `--dry-run`) it says "No key to pay with." and exits 1. `--help` lists every option; `--json`
prints the summary for another program. Stop anvil when you are done.

### 18.3 "Keep my access" on the Money card (the web app and a wallet extension) — not tried by anyone yet

The line is shown only where a build names the adapter, for a person who backs a project whose runner set its private-post
settings (`setTerms`), while the chain does not have them written down for the period. To try it you need the web world of part 7,
the adapter deployed against **that world's** Launcher, and the project's runner to set terms once:

```
cd contracts/seal && forge create src/PlanAccess.sol:PlanAccess --broadcast --rpc-url <the world's chain> \
  --private-key <an anvil key you may use> --constructor-args <the world's Launcher> 86400
cast send <the adapter> "setTerms(bytes32,uint128,uint32)" <the project's key> 0 0 --private-key <the project's runner> --rpc-url <the world's chain>
```

Build the web app with `VITE_CREATON_PLAN_ACCESS=<the adapter>` and `VITE_CREATON_PLAN_ACCESS_FROM_BLOCK=<its deploy block>` (or
`CREATON_SEAL_DEPLOYMENTS_FILE=<a file with chainId, launcher, access and block>`), next to the pot's own settings. Then, as part 7's
steps 1 to 3, back the project from a wallet. **What working looks like** (written from the code, not from a screen; with the 86400-second period above the unit word is "day", and it is "week" or "month" for those lengths and "period" otherwise): after the Back
lands, under "Your Shares" a line "Keep your access to this day's private posts, even if you stop backing later." and a button "Keep my access". The button opens the
same kind of dialog as Back (titled "Keep your access", saying it writes down that you back this project and moves no money, and that the network charges a small fee) and nothing is
sent until you press "Keep my access" there; the wallet asks once. Then "Done. Your access to this day's private posts is
kept." and the line becomes "Your access to this day's private posts is kept." Check on the chain with the `cast call … checkedIn`
above for your account and the current period. A person who does not back the project, or a project whose runner never set terms,
sees no line at all. If the wallet says no or the call fails, the dialog says what happened and the press says "Try again". If your Shares were sold or taken out after the line was drawn, the press
says "You no longer back this project…" and sends nothing; if the call went through but the chain did not write you down, the dialog says so instead of "Done".

## 19. Live video over Media over QUIC, measured against HTTP (a spike: scripts and a stock relay, no app change, no chain, no wallet)

`MOQ-SPIKE.md` explains what this measures and what it found. Nothing in the app changes: these are scripts under `scripts/moq-spike-*.mjs`
that run the creator page's own encoder in a headless Chromium, send its pieces through the stock Media over QUIC relay, and read the
delay back from a clock burned into the picture (a paint-to-decode delay: no camera, no screen), beside the same thing over the HTTP path that
ships. It needs Chromium (the `PLAYWRIGHT_CHROMIUM` of the other measures) and Rust. Nothing is metered.

**One-time set-up** (everything third-party goes in one folder outside the repository; the relay is a Rust build of 20 to 30 minutes
with two jobs and several GB of build files, so give it its own target folder and delete that folder afterwards):

```
. ./bin/activate-hermit
export SPIKE_MOQ_WORK=$HOME/moq-spike            # any folder outside the repository
mkdir -p $SPIKE_MOQ_WORK && (cd $SPIKE_MOQ_WORK && npm init -y && npm i @moq/net@0.22.1 esbuild)
CARGO_BUILD_JOBS=2 CARGO_TARGET_DIR=$SPIKE_MOQ_WORK/target \
  cargo install moq-relay@0.22.2 --locked --root $SPIKE_MOQ_WORK/relay
rm -rf $SPIKE_MOQ_WORK/target
$SPIKE_MOQ_WORK/relay/bin/moq-relay --version    # moq-relay 0.22.2
export NODE_PATH=<the node_modules with playwright> PLAYWRIGHT_CHROMIUM=<path to chromium>
```

**The tables.** Every case runs in a process of its own, one at a time (a case uses about 4 GB at its peak: do not run two
at once), and the whole list is run again for each `--repeat` pass, so the cases of a pair sit next to each other in time. Each
command takes its raw numbers to the file after `--out`; the ones kept for the document are in `docs/next-version/moq-spike-runs/`.

```
node scripts/moq-spike-measure.mjs --list                                  # the case names
# a quick look (about 6 minutes): the shipped viewer, the same pieces in the bare player, and MoQ
node scripts/moq-spike-measure.mjs --only http-1000-2,httpspike-1000-2,moq-pieces-1000-2 --seconds 12 --joins 1
# the clean-network table of MOQ-SPIKE.md (7 cases, 5 passes, 4 joins each: roughly an hour and a quarter)
node scripts/moq-spike-measure.mjs --only http-1000-2,httpspike-1000-2,moq-pieces-1000-2,http-500-1,httpspike-500-1,moq-pieces-500-1,moq-frames-1000-100 --seconds 48 --joins 4 --repeat 5 --out $SPIKE_MOQ_WORK/clean.json
# the bad-network table (the same 7 cases, 3 passes, 2 joins each: roughly 40 minutes)
node scripts/moq-spike-measure.mjs --shape bad --lines 360 --only http-1000-2,httpspike-1000-2,moq-pieces-1000-2,http-500-1,httpspike-500-1,moq-pieces-500-1,moq-frames-1000-100 --seconds 60 --joins 2 --repeat 3 --out $SPIKE_MOQ_WORK/bad.json
# the same shapes with no loss, to tell the loss from the queue (roughly 12 minutes)
node scripts/moq-spike-measure.mjs --shape bad --loss 0 --lines 360 --only http-1000-2,httpspike-1000-2,moq-pieces-1000-2,moq-frames-1000-100 --seconds 60 --joins 2 --repeat 2 --out $SPIKE_MOQ_WORK/bad-no-loss.json
node scripts/moq-spike-fanout.mjs --counts 1,10,50,100 --seconds 20        # one relay, many viewers that only count bytes (one run)
```

A case is `<path>-<piece ms>-<hold>`: `http` (the app's own viewer), `httpspike` (the control: the same HTTP pieces played by the
spike's bare player, the one the MoQ rows use), `moq-pieces` or `moq-frames`; the hold is how many pieces the viewer loads before it
plays (the app's viewer holds 2), or for `moq-frames` the milliseconds of picture it holds. `moq-pieces`, `moq-frames` and `httpspike`
skip head signing, the chain check and the hash check against a head; only `http` does them. `--shape bad` puts a 200 ms round trip,
3 % loss (or `--loss <percent>`) and a 2 Mbit/s limit on the viewer's path only (the container's kernel has no `tc netem`, so the delay
and the limit are done in a small proxy and the HTTP loss by an `iptables` rule; the script needs to be root for that, and says so
in the row if the rule could not be added). The HTTP rows of a bad network are the best case for HTTP (its loss is recovered over
loopback). To send a live to a relay by hand: start `moq-relay` with the config the script writes
(`$SPIKE_MOQ_WORK/relay-<port>.toml`) and run `node scripts/moq-spike-publish.mjs --relay https://127.0.0.1:<port>/anon --name demo --piece-ms 1000 --mode pieces --seconds 60`
(use `--mode frames` for every frame as it is made; it loads the muxer from the checkout the script is in).

**What working looks like.** One line per case and pass: `| moq-pieces-1000-2 | pass 1 | join medians 2.08 2.02 2.03 2.02 | join 0.58 s | stalls 4, ... webtransport moq-lite-07 ... |`
(the median delay of each join in seconds, then the time to the first picture, then notes), and at the end a summary with, for each case,
the middle of all join medians with the lowest and highest in brackets (this is the column of the tables in `MOQ-SPIKE.md`), the
middle of the pass medians with its range, the worst single reading, and the first-picture time. Do not compare one run of one row:
the shipped viewer read 2.2 to 3.1 over joins and 3.0 once in a short single-join run. On a clean network expect, from a table of 5 passes
on a similar machine, within about half a second: `http-1000-2` and `httpspike-1000-2` about 2.3 to 2.9 (the pass middles spanned 2.35 to
2.87), `moq-pieces-1000-2` about 2.0 to 2.1 (within 0.1), `http-500-1`, `httpspike-500-1` and `moq-pieces-500-1` about 0.6 to 1.0, and
`moq-frames-1000-100` about 0.3 to 0.6. The point to check is not one number but that `moq-pieces-1000-2` sits below the two HTTP rows by
roughly half a second to a second and that at 0.5 s the three agree. `bytes identical N/N pieces` must show the same number twice (a piece
that changed on the way would be counted out). The notes must say `webtransport` (a line that says anything else was not QUIC).
`stalls` counts one per join for the start-up.

What fails, and what it looks like: a row that says `ERROR ... Opening handshake failed` means Chromium could not open QUIC to the
relay: use `127.0.0.1`, not `localhost` (the page must come from a real local server), **or the test certificate is too old** (it
lives 10 days, Chromium takes a pinned one for 14 at most; the scripts reuse the pair in the work directory for up to 5 days and then
make a new one, so this means a clock jump or a hand-copied pair): delete `$SPIKE_MOQ_WORK/cert.pem` and `key.pem` and run again.
`esbuild and @moq/net are not installed` means the one-time set-up above was skipped.

**Leftovers.** Everything the scripts start (the relay, the stand-in, the dev server, the browsers and the `iptables` loss rules) is
stopped by them when they end and also on Ctrl-C, `timeout` and `kill` (SIGINT, SIGTERM, SIGHUP). A SIGKILL cannot be caught. After
one, or after a hard crash, look for what is left: `pgrep -a moq-relay` and `pgrep -fa live-standin` (stop each by its own number),
and the loss rules, which would keep dropping 3 % of packets on a loopback port until a reboot:

```
iptables -S INPUT | grep statistic                  # none expected
# for each line it prints, run the same text with -D in place of -A (or -I), for example
iptables -D INPUT -p tcp --dport 40123 -m statistic --mode random --probability 0.03 -j DROP
iptables -D INPUT -p tcp --sport 40123 -m statistic --mode random --probability 0.03 -j DROP
```

## 20. A network of independent Media over QUIC relays: delay through hops, fan-out, and four failure and trust proofs (a spike: scripts and stock relays, no app change, no chain, no wallet)

`MOQ-NETWORK-SPIKE.md` explains what this measures and what it found. It builds on part 19 (same relay program, same client library, same
browser and the same creator page encoder) and nothing in the app changes: the scripts are `scripts/moq-network-*.mjs`. Three, sometimes four,
stock relays run on this computer, each standing in for an operator of its own (its own address `127.0.0.11` to `127.0.0.15`, its own certificate
and key, its own config file, its own list of peers it dials). Nothing is metered or paid. The scripts need root (`iptables` counts the bytes
between operators, and the delayed-link stand-in is a user-space program) and `openssl`.

**One-time set-up:** part 19's set-up (`SPIKE_MOQ_WORK`, `@moq/net@0.22.1`, `esbuild`, `moq-relay@0.22.2`) and one more small program for the
sign-in test (a front end to the stock `moq-auth` crate; a Rust build of a few minutes):

```
export SPIKE_MOQ_WORK=$HOME/moq-spike            # the same folder as part 19
mkdir -p $SPIKE_MOQ_WORK/auth-tool && cp -r scripts/moq-network-auth-tool/. $SPIKE_MOQ_WORK/auth-tool/
CARGO_BUILD_JOBS=2 CARGO_TARGET_DIR=$SPIKE_MOQ_WORK/auth-target cargo build --release --manifest-path $SPIKE_MOQ_WORK/auth-tool/Cargo.toml
ls $SPIKE_MOQ_WORK/auth-target/release/moq-auth-tool
export NODE_PATH=<the node_modules with playwright> PLAYWRIGHT_CHROMIUM=<path to chromium>
```

**The tables.** One case at a time (a case needs about 4 GB at its peak). A case is `<shape>-<hops>-<mode>-<piece ms>-<hold>`: `chain` is
A to B to C (B dials A, C dials B), `star` is B and C each dialling A; hops is where the viewer sits (0: on A, 1: on B, 2: on C); the hold is
pieces for `pieces` and milliseconds for `frames`. The creator page publishes into A in every case.

```
node scripts/moq-network-measure.mjs --list                                 # the case names
# a quick look (about 3 minutes): 0, 1 and 2 hops, one join each; --out keeps every reading, byte count, CPU and memory figure
node scripts/moq-network-measure.mjs --only chain-0-pieces-1000-2,chain-1-pieces-1000-2,chain-2-pieces-1000-2 --seconds 12 --joins 1 --out $SPIKE_MOQ_WORK/quick.json
# the delay table of MOQ-NETWORK-SPIKE.md (4 joins of 12 s, 5 passes; about 25 minutes for the first four cases)
node scripts/moq-network-measure.mjs --only chain-0-pieces-1000-2,chain-1-pieces-1000-2,chain-2-pieces-1000-2,star-1-pieces-1000-2 --repeat 5 --out $SPIKE_MOQ_WORK/hops.json
node scripts/moq-network-measure.mjs --only chain-0-pieces-500-1,chain-1-pieces-500-1,chain-2-pieces-500-1 --repeat 5 --out $SPIKE_MOQ_WORK/hops-500.json
node scripts/moq-network-measure.mjs --only chain-0-frames-1000-100,chain-1-frames-1000-100,chain-2-frames-1000-100 --repeat 3 --out $SPIKE_MOQ_WORK/hops-frames.json
# the relay-cost table of MOQ-NETWORK-SPIKE.md (one viewer on C; CPU at 3 decimals, bytes of each link, memory; about 7 minutes)
node scripts/moq-network-measure.mjs --only chain-2-pieces-1000-2 --repeat 5 --out $SPIKE_MOQ_WORK/relay-cost-3-decimals.json
# the same with a stand-in for distance: 40 ms each way on every relay-to-relay link (viewers and creator are not delayed);
# whole pieces only (the frame rows were not finished at 40 ms); the byte columns print n/a in a delayed run
node scripts/moq-network-measure.mjs --hop-delay-ms 40 --only chain-0-pieces-1000-2,chain-1-pieces-1000-2,chain-2-pieces-1000-2 --repeat 2 --out $SPIKE_MOQ_WORK/hops-with-40ms-per-hop.json
# how fast a broadcast becomes known on another relay, and how fast its end does (about 3 minutes each; the lookups use the WebSocket door)
node scripts/moq-network-announce.mjs --shape chain --trials 10
node scripts/moq-network-announce.mjs --shape star --trials 10
node scripts/moq-network-announce.mjs --shape chain --trials 10 --hop-delay-ms 40
# one copy per downstream relay, or one per viewer? (20 s each; viewers only count bytes)
node scripts/moq-network-fanout.mjs --shape chain --counts 1,20
node scripts/moq-network-fanout.mjs --shape star --counts 1,20
node scripts/moq-network-fanout.mjs --shape chain --counts 2,20 --on B,C       # viewers shared between B and C
# print the tables of the document from the raw files (one `median` for every cell); the folder holds the files under the names of docs/next-version/moq-network-runs/
node scripts/moq-network-tables.mjs docs/next-version/moq-network-runs
```

**The proofs.** Each prints one `ok` or `FAIL` line per case, then runs the same case once more with one guard taken out and must see it
fail with that guard's own symptom (`LEG FAILED ...` then `ok: ... so the proof can fail`), and ends with `PASS` or `FAIL` (exit code 0 or 1). A proof whose broken-guard
leg does not fail ends with `BROKEN GUARD NOT DETECTED` and fails: it would protect nothing; one that fails for another reason ends with `BROKEN GUARD FAILED FOR ANOTHER REASON`.
A leg that did not run to a verdict (a relay that would not start, a crash, a timeout, a guard that was not found) ends the proof with exit code 2 and the line `did not run`: it is never counted as a guard that worked.

```
node scripts/moq-network-proof-tamper.mjs      # 4b: flip a byte, drop a piece, replay an old piece, replay an old head (about 2 minutes)
node scripts/moq-network-proof-sealed.mjs      # 4c: a backers-only live through A, B and C, opened at the far end (about 1 minute)
node scripts/moq-network-proof-auth.mjs        # 4d: a stranger cannot publish under our name; the creator's path-scoped token can; one relay at a time left open (4 legs, about 5 minutes)
node scripts/moq-network-proof-failover.mjs    # 4a: kill B while a viewer is on C (about 8 minutes; needs Chromium)
node scripts/moq-network-proof-failover.mjs --leg stock --seconds 60 --signal SIGSTOP     # B frozen instead of killed
node scripts/moq-network-proof-failover.mjs --leg resilient --seconds 60 --signal SIGSTOP  # the viewer with two routes, B frozen
```

**What working looks like.** `moq-network-measure.mjs` prints one line per case and pass: the join medians, stalls, `identical` (pieces the viewers received that equal one the creator sent, as
`N/N`: the two numbers must be the same), the CPU share and memory of A, B and C, and the KB/s of each link (`client>A` is the creator page, `X>client` the viewers; 1 KB = 1,000 bytes). The summary has a second table with the same
figures for all passes (identical summed, KB/s, CPU and memory as middles of the passes). The three `chain-N-pieces-1000-2` rows should sit within 0.1 s of each other on loopback (about 2.0 to 2.1), and the
byte columns show about 350 KB/s on `A>B`, `B>C` and the viewer's link. In a run with `--hop-delay-ms` above 0 the byte columns print `n/a`: the delay program's own address is in the way, so no bytes by operator are counted.
The first picture of a 1 s-pieces join is about 0.33 s or about 1.1 s depending on where in a piece it lands (and 0.6 to 0.9 s for the first join of a pass), so compare counts, not middles.
The fan-out table must show `A to B` and `B to C` about 350 KB/s whether 1 or 20 viewers are on C, and `C to viewers` about
20 times that for 20 viewers. The announce table shows "known after" at the 20 ms poll floor on loopback (about 23 ms) and about 40 ms more per relay with `--hop-delay-ms 40`, and "gone after" about 810 ms (plus about 40 ms a relay at 40 ms). Each proof ends
`PASS: ...`; the failover proof's first line (`finding: ...`) is not a pass or fail but what stock routing did by itself.

What fails, and what it looks like: `the auth tool is not built` means the one-time step above was skipped. `iptables` errors mean the scripts
are not running as root. `operator A: 127.0.0.11:4443 is already in use` (or `the auth server port 4440 is already in use`) means a relay or auth server of an earlier run is still alive (`pgrep -a moq-relay`, `pgrep -fa moq-auth-tool`); the scripts refuse to start rather than run against it. A `<defunct>` entry is a finished process that has not been collected and holds nothing.
Chromium rows that say `Opening handshake failed` are the certificate case of part 19 (a pair older than 5 days is replaced by the scripts
themselves in `$SPIKE_MOQ_WORK/net`).

**Leftovers.** The scripts stop everything they start (relays, the auth server, delay stand-ins, browsers, the byte counters) when they end and on
Ctrl-C, `timeout` and `kill` (SIGINT, SIGTERM, SIGHUP); a SIGKILL cannot be caught. After one, stop what is left by its own number
(`pgrep -a moq-relay`, `pgrep -fa moq-auth-tool`) and remove the byte counters, which only count and drop nothing:

```
iptables -S OUTPUT | grep MOQNET                    # none expected
iptables -D OUTPUT -j MOQNET; iptables -F MOQNET; iptables -X MOQNET
```

## 21. The whole selling flow in a real browser (a local chain, the real contracts, three real key servers, the real keeper, the built web app)

`ACCESS-AND-PAYMENTS.md` step 14. One script, `scripts/access-sales-proof.mjs`, starts a chain (anvil) with the real pot and the real sales
contract, **three real key servers** (two of three needed), and the **web app built for production**, drives the web app in a headless
Chromium as a dozen different people (each with their own account and wallet seam), and runs the real **renewal keeper** program for the
month's renewal. The video is real: the creator's page encodes VP9 pictures, seals them to the three servers with the shared code, and the
app's own player plays them. Nothing is metered. The money is the play dollar of the test network.

You need Foundry (`anvil`, `forge`, `cast`), the key server built once (`cargo build -p creabuzz-key-server`, a few minutes), the web app's
dependencies (`pnpm install`), the `playwright` package and a Chromium (the same ones as parts 16 and 17). The machine needs about 4 GB free for
the browser and the chain. The run takes about 40 minutes because every claim is followed by a leg that breaks what it relies on and must see
the check fail. Run it alone.

```
. ./bin/activate-hermit
export PATH=$HOME/.cargo/bin:$HOME/.foundry/bin:$PATH
cargo build -p creabuzz-key-server                                  # once
export NODE_PATH=<the node_modules with playwright>:$PWD/node_modules PLAYWRIGHT_CHROMIUM=<path to the chromium program>
node scripts/access-sales-proof.mjs --json /tmp/access-sales-proof.json   # or: just access-sales-proof
node scripts/access-sales-proof.mjs --stop-after buyer            # a shorter look: stops after one scene (setup, publish, creator, stranger, buyer, gift, passes, subscriber, backer)
```

**What working looks like.** Lines that start with `ok` say what held, in this order (the exact words are in the script):

1. a chain, the pot, the sales contract, three key servers and the built web app are up;
2. the creator seals the first post to three key servers (the page checks each server's proof of possession, over the servers' real cross-origin answers) and puts it up;
3. the creator sets the price of each post, the three passes and the monthly price on the Selling card, and the chain holds them;
4. a stranger sees both posts locked, with a Buy button, and all three key servers refused them;
5. the buyer reads the sheet (4.00 = 3.80 to the creator + 0.20 to Creaton, which is what the contract splits), pays once and plays the video, and is still locked out of the second post;
6. a gift: the gifter pays, the recipient plays, the gifter does not;
7. three passes (everything so far, the next 12 months, for ever): each pays once and plays; after a later post goes up, the 12 months pass and the for ever pass play it and the everything so far pass does not;
8. a price that does not divide evenly (3.333333): 3.166667 to the creator and 0.166666 to Creaton, which is what the contract took in;
9. the subscriber agrees to 8.00 a month once (the sheet says 96.00 is allowed) and plays;
10. a backer (shares in the pot): locked while the post's switch is off, plays with "Backers watch this free" on, locked again with it off; the monthly note follows the plan's own switch both ways;
11. 28 days on, the keeper renews from its own key (30 days added, 8.00 taken once, split as the sheet showed); a second run sends nothing;
12. the subscriber cancels in their library; a post published in the paid time plays;
13. the paid time passes: a new tab is locked out of a new post, and the tab left open from before still plays the second post and asks no key server again;
14. 400 days on: the for ever pass plays a new post, the 12 months pass and the everything so far pass do not, and the buyer still plays what they bought.

Between them are `leg caught  ...` lines: the world was broken on purpose (key servers that say yes to anyone, key servers that refuse everyone, a node
that reads the platform's part as 10%, a keeper that never runs, a clock that never reaches the lapse) and the check had to fail, and did. The run ends
with `Proven: ...` and a JSON report (steps with the figures, legs with what each failed with). A line `leg NOT CAUGHT` or `NOT PROVEN` followed by
reasons is a finding: write down the line. Exit code 0 or 1. Everything it starts (anvil, the key servers, the keeper, the browser, the page server) is
stopped by process number when it ends, on Ctrl-C and on an error; `pgrep -fa 'anvil|creabuzz-key-server|access-keeper'` should show nothing after.

**How the guards were checked.** Besides the legs, the web app's own lines were broken once each and the proof had to fail at the right step (see the step 14 note in
`ACCESS-AND-PAYMENTS.md`).

**What was NOT tried** (everything here is a stand-in or missing):

- A **real wallet**: the page has a seam, `window.ethereum`, that sends through anvil's unlocked accounts, so "one wallet confirm" is the app's own confirm button, not a wallet's window. No passkey, no hardware wallet, no smart account.
- **Phones and other browsers**: one desktop-size Chromium. No Safari, no small screen, no touch, no screen reader.
- A **real network and RPC**: one local chain with an instant clock (the helper in the script mines the blocks the key servers read, and the seam waits for it). A real chain's delay shows as "confirming" and "Try again" in the app; the proof presses it in the player check but does not provoke it. No reorg, no slow or lying node.
- **Hosted key servers**: three processes on this computer, rate limits off, no cache.
- The **community server and its media store** are the web app's own browser-test stand-ins, not the real server. The video is short (ten seconds, 320 by 180).
- **Selling from the web is built and gated on stand-ins, and was never tried on a real chain or a real wallet.** In the composer, a private video can be given a price; the table of where each sale goes is shown before a file is chosen; one confirm in the wallet puts it up for sale; the post goes out only after the network shows the sale; a sale whose post did not go out is offered again after a reload ("Finish posting", which asks nothing of the wallet); the Selling card says how many posts are for sale now. Not built: "Sell older posts", a count of how many were bought, a screen to change a lock. A first-time buyer on a second browser buys and watches a video that was priced in the composer (Playwright, `ONLY=sell SPEC=selling`), with the wallet, the three key servers, the community server and the network as stand-ins in the page. See LOCK-AND-KEEPER.md, "Built, D2".
- The key servers say "You do not back this plan for this period." even to someone who has not bought a post (the same words for backing and for sales); the proof reads the status, not the wording.
- A run on **a real test network**, with real people, and the keeper hosted by someone: step 16.

## 22. A post the composer made is sold and opened for real (a local chain, the real contracts, three real key servers, the built web app)

`LOCK-AND-KEEPER.md`, "Built, E2 A5 world proof". Part 21 puts up a post with a script; this one puts it up the way a creator does. One script,
`scripts/access-sales-composer-proof.mjs`, brings up the same world as part 21 (a chain with the real pot and sales contract, three real key
servers, the web app built for production, a headless Chromium) and then: the creator types a price in the app's own composer, picks a short test clip,
sees where the money goes, presses Post (one press of the wallet seam, on the chain), and a **separate fresh address with an empty library** buys the
post through the sheet and plays it. The run takes about three minutes. Run it alone.

```
. ./bin/activate-hermit
export PATH=$HOME/.cargo/bin:$HOME/.foundry/bin:$PATH
cargo build -p creabuzz-key-server                                  # once (or point SEAL_KEY_SERVER at a built one)
export NODE_PATH=<the node_modules with playwright>:$PWD/node_modules PLAYWRIGHT_CHROMIUM=<path to the chromium program>
node scripts/access-sales-composer-proof.mjs --json /tmp/access-sales-composer-proof.json   # or: just access-sales-composer-proof
node scripts/access-sales-composer-proof.mjs --stop-after composer   # a shorter look (setup, composer, bought)
```

**What working looks like.** Seven `ok` lines, in this order: the world is up; the creator prices the video, sees the split, presses the wallet once and the
post goes out after the chain shows the sale; a fresh address sees it locked with a Buy button and no key server gave it a share; it reads the sheet (the
contract's split), pays once and plays (two of three servers gave their share); a stranger holding a copy of the lock is refused by all three servers; the
creator reloads and watches their own post with no key-server request and no wallet press; the creator on a device that never kept the key plays it through
the key servers (the contract lets the project's runner in). Six `leg caught` lines sit between them (a composer table with a wrong split, a sheet with a
wrong split, a sheet whose split is not what the contract took in, servers that refuse everyone, servers that say yes to anyone, a device without the key).
It ends with `Proven: ...`. A line `leg NOT CAUGHT` or `NOT PROVEN` is a finding.

**What was NOT tried:** a real wallet (the page seam signs with anvil's accounts), a real chain or clock, hosted key servers, the real community server
(the web app's browser-test stand-in), phones and other browsers, a video with a free opening (the proof picks none, so a locked post shows no picture at
all; the composer's opening is covered on stand-ins by the web app's own browser test), selling an older post, and a video longer than the test clip.
