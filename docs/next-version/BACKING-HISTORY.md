# Backing history for private plans

Status: spike, branch `pin`. Written with the `PlanAccess` change in `contracts/seal`. Read after SEAL-SPIKE.md.

Selling access (one-time buys, passes, subscriptions, gifts, the fee split) is designed in [ACCESS-AND-PAYMENTS.md](ACCESS-AND-PAYMENTS.md): it leaves `PlanAccess` and the key servers unchanged and adds a second access contract beside it.

## In one minute

**What a backer gets.** A backer keeps every period they were seen backing in, and loses every later period when they
stop backing. Nobody has to stay online for this to hold: the creator seals each period's key once, the key servers
answer from the chain, and a backer who left can still open the periods they were backing in.

**How it is known.** The pot does not remember who backed when, so `PlanAccess` writes it down. Anyone (the backer's own
app, the creator, a helper) may call `checkIn(plan, people)`. For each named person who holds enough Shares of the plan
at that moment, it writes "seen backing in this period" (one bit, never removed). A key server then says yes to a person
for a period when that bit is set, or when they hold enough Shares now and the period is the current one (or inside the
plan's lookback).

**The catch, said plainly.** A period only counts for someone once somebody has written it down while they held Shares.
A backer who is never checked in and then leaves keeps nothing but the keys they already fetched. So somebody must write a
backer down once per period: the backer themselves (a line on the web app's Money card), or anyone else, up to 100 people in
one call, which the keeper program (`scripts/seal-keeper.mjs`) does for a whole plan. "Who writes backers down" below says
what is built and what is not. This costs one small transaction per call; nobody can write it for a person who does not hold
Shares, or for any period but the current one.

**Why not in the pot.** The first attempt put a history inside the pot's share token (a record each time anyone's balance
changed). It cannot be done within the limits the pot's own tests hold, so the pot is left exactly as it was. Numbers below.

**Nothing metered.** No per-second, per-megabyte or other metered charge is built or implied.

## What the first attempt cost (and why it was dropped)

Measured with the pot's own tests, unchanged, on this machine. "Before" is the pot as committed.

| What | Before | Full history (records, per-block maximum, getters) | Smallest possible: one slot per change, no maximum |
| --- | --- | --- | --- |
| Parts creation code (stop line 49,000, hard limit 49,152) | 48,810 bytes (190 to the stop line) | 50,264 (over the hard limit: Parts could not be deployed) | 49,372 (over the hard limit) |
| Join (ceiling 150,027) | 149,731 gas | 195,112 | 194,833 |
| Leave a quarter (ceiling 134,616) | 134,549 | 165,712 | 164,898 |
| Leave Team Shares (ceiling 131,567) | 131,489 | 162,672 | 161,858 |
| Launch (ceiling 903,735) | 903,444 | 949,331 | 948,656 |

Even the smallest version failed 12 existing tests, three of them on size. The reason is structural: the Shares of a
project are made inside Parts, which has 190 bytes of room, and any record of balance changes needs one new storage slot
for each first-time holder and one for each later change (about 22,000 gas each), while the join ceiling has 296 gas to
spare and the leave ceilings 67 and 78. So no cheaper variant fits either; the only ways in are to raise the ceilings
(a decision for the owner, with the cost on every join, leave and launch whether or not anyone uses private plans), or a
new pot version that packs the time into the balance slot it already writes. That is still option (b) in SEAL-SPIKE.md
"What to decide" and the better long-term home; it is not taken here because the pot was told to stay untouched.

## What `PlanAccess` does now

| Question | Answer |
| --- | --- |
| Backer seen in period p, since left | Period p stays open to them. Periods after p stay closed. |
| Backer never checked in, since left | Closed (they keep the keys they fetched). |
| Backer who left and came back | Keeps each period they were seen in; the gap stays closed. |
| Holds enough Shares now | The current period is open, and the plan's lookback periods before it, with no check-in needed. |
| Period that has not started | Closed to everyone (nobody can be written down for it). |
| Dips and returns inside a period | Keeps the period if they were written down at any point while holding. |
| Plan's minimum changes later | Older records stay; the new minimum applies to later check-ins and to holding now. |

Period edges, tested one second at a time: a check-in in the last second of period p writes p; in the first second of
p + 1 it writes p + 1 and nothing for p; someone who buys in the last second of p and sells at the start of p + 1 keeps p
and not p + 1.

## Who writes backers down

The contract lets anyone write anyone down (while they hold enough Shares, for the current period only). Three ways of
doing it are built, and they are the same call, `checkIn(plan, people)`:

| Who | How | What is built | What is not |
| --- | --- | --- | --- |
| **The backer** | One line on the project's Money card, "Keep your access to this month's private posts, even if you stop backing later." and a button "Keep my access". It opens the same dialog, wallet and approval as Back; nothing is sent until the person says yes there. | Web app (`web/src/features/pot/ui/KeepAccess.tsx`). Shown to a backer after a Back lands and whenever they open the plan while the chain does not have them for the period; says "kept" after; a read that fails says so with Try again. Right before sending, the dialog reads again and stops, sending nothing, for a person who no longer holds enough Shares, a period that moved on, or a record already there; after the call goes through it reads the record and says "kept" only when the chain has it (the contract skips a person who holds too little and the receipt looks the same). Focus moves to the "kept" line when the line changes after a press. Hidden for a person who does not back, for a plan with no private-post settings, and in a build that names no adapter. | The phone app (`app/`) has no such line. Not tried in a browser (below). |
| **Anyone** | `checkIn(plan, [up to 100 people])` from any funded account: the creator, a fan, a helper. | The call, its calldata encoder (`checkInCall` in core) and its ABI (`plan-access-abi.generated.ts`, made from forge's output by `scripts/seal-app-abi.mjs`). | A button for it in any screen. |
| **The keeper** | `scripts/seal-keeper.mjs`: a small program anyone runs with a funded key. It finds who may hold Shares from the Shares token's Transfer log, asks the chain who is already written down, and writes the rest, cheapest first, in calls of 100. | The program, its cursor file, a dry run, its retry records; proved end to end on a local chain (`scripts/seal-keeper-proof.mjs`). | See "What is not built". |

**What "private-post settings" means here.** The pot and the adapter have no flag that says "this plan has private posts".
The one thing a plan's runner does on purpose to open private posts to backers is `setTerms` (who counts as a backer and how
far back they may read), which logs `TermsSet`. The Money card asks about the person first (what they hold) and stops there
for anyone who does not back the plan: no log is read for them. For a backer, terms that are not the defaults (a minimum or a
look-back above zero) count at once from one read. Only a plan whose terms are the defaults needs the log, to tell "set on
purpose" from "never set": it is read in bounded pages from the block the build names (`VITE_CREATON_PLAN_ACCESS_FROM_BLOCK`;
40 pages of 5,000 blocks per look), and what a look read is kept in the page, so a longer log is read over a few looks (each
Try again carries on where the last stopped) and later looks read only the new blocks. A look that cannot reach the end says it
could not check instead of answering "no". A plan whose runner never calls `setTerms` gets no line, even if it posts private
videos; a runner who wants the line sets terms once (the default values are fine).

### When the keeper runs: the period edge

A backer can leave at any moment, and a call mined after the period's last second writes the *next* period. So:

- the keeper runs once when it first sees a period (`--when auto`, the default), and **again in the last quarter** of the
  period, each time writing only people the chain does not have yet, so someone who backed in the middle is written before the
  period ends and a leaver in the middle is not;
- in between, `--when auto` does nothing and says so; `--when now` plans anyway (a second run finds nothing to write);
- **a write counts only when the chain says so.** After each receipt the keeper reads the block's time, works out which
  period the call was mined in, and reads `checkedIn` for each person for *that* period. A call that landed after the edge
  is reported as written for the next period, which is good for the people and a miss for the period planned;
- a run counts as done for a period only when nothing was left unconfirmed, nothing was left over by a cap, and the whole
  log was read. A failed or partial run does not count, so the next call tries again;
- **the log is read up to the newest block, and the next run reads a few blocks again** (`--overlap`, default 64) after a run
  that reached the head, because a block near the head can be replaced and its replacement can pay someone the first did not.
  Reading a block twice only adds names to a set. A run that stopped early resumes exactly where it stopped. A person who
  receives Shares in the very last blocks before a period's last-quarter run is found by the next run (they hold Shares now,
  so they still read through the look-back; what they are not is written down until a run sees them);
- **a cursor that is past the chain's end is refused**, not read as "finished": a reset local chain, or a node that is behind
  the one the cursor was written against, would otherwise skip every transfer in between. The run stops before reading or
  sending anything and says to wait for the node or move the cursor file away.

The rule lives in core (`shouldRun`, `windowAt`, `runCheckIns` in `packages/creaton-core/src/storage/seal-checkin.ts`) and
the period arithmetic is held to the contract's by one list of 28 cases (`test-fixtures/plan-access-periods.json`) that both
a Solidity test and a JavaScript test read, including the saturation at 2^32 - 1.

### Failure: nothing is swallowed

Every failure either stops the run with a plain sentence or leaves a retry record in the cursor file, and the exit code is 1:

| What failed | What is kept | What the next run does |
| --- | --- | --- |
| No key, or a key with no coin | nothing (nothing was done) | Refused in words before anything is read or sent. |
| A call could not be sent | that batch and every batch after it ("not sent") | Plans the same people again first. The batches after it are not sent (the same funds or nonce would fail them). |
| No receipt in time | the batch and the transaction hash (it may still land) | Reads `checkedIn` first: a person who landed is skipped, so nothing is sent twice. |
| Receipt says refused | the batch | Plans it again. |
| `checkedIn` could not be read after a receipt | the batch | The same: a person is never counted written on a receipt alone. |
| More people than one run's cap (`--max-names`, default 2,000) | the exact count and the first 20 in the run's log; all stay in the cursor's list of holders | Plans them again; the run does not count as done for the period. |
| More log pages than one run's cap (`--max-pages`) | the cursor stops at the first block not yet read | Carries on from there. |
| More than `--max-holders` (50,000) people | nothing new: the run stops saying so | Needs the limit raised on purpose, up to 100,000 (what one plan reads). |
| More than 100,000 people to write down at once | the people the plan did not look at | People already written down or holding too little are left out before the plan is made, so each run writes some and the next one starts without them: a longer list is covered over several runs. |
| A cursor past the chain's end | nothing (nothing was read or sent) | Refused in words; wait for the node or move the file away. |

The cursor file is written whole (a temporary file, then a rename) and holds no secret. A file that is there but is not a
cursor is never overwritten. The key comes from `SEAL_KEEPER_KEY` or a file named by `SEAL_KEEPER_KEY_FILE`, is used to sign
inside the program and is never printed or put on a command line (the proof searches everything the keeper printed for it).

### What it costs (a real run, gas)

From the keeper proof on a local chain (the real pot and adapter), the gas of the calls the keeper sent, from their receipts:

| Call | People | Gas used | Per person |
| --- | --- | --- | --- |
| First run: two people who never had a record | 2 | 101,901 | 50,951 |
| Last-quarter run: one person who never had a record | 1 | 73,805 | 73,805 |
| Next period's run: two people who already had a record in the same storage word | 2 | 67,713 | 33,857 |

Worked out from those three (an estimate, not a measurement of more people): a call costs about 45,700 gas before the first
person (21,000 of that is any transaction's own cost), then about **28,100 per person with no earlier record in the word**
and about **10,000 per person who has one**. One full call of 100 people would then be about 2.86 million gas when nobody has
a record and about 1.05 million when everybody does, well under a block. That is why the plan orders people with an earlier
record first: with a cap on names, the cheaper half is done before the dearer. At a gas price of your choosing, a plan with
1,000 backers is ten calls a period, about 28 million gas in the first period and about 10 million in each period after.
Writing yourself down costs one call: about 74,000 gas when it is your first record in the word, about 55,000 when it is not.

### What is NOT built

- **A hosted keeper.** Nobody runs one for you. The program is something a creator, a fan or an operator starts on a
  computer they keep on, with its own key and coin. If nobody runs one and a backer does not press the line, a backer who
  leaves keeps nothing they did not fetch.
- **Any reward for running a keeper.** The caller pays the gas and gets nothing back; the contract pays nothing and takes
  no fee. Whether a creator pays a helper, a keeper is paid per person written, or the plan's money pays for it is open.
- **Smart-wallet signers in the keeper.** The keeper signs an ordinary transaction from a plain key; it cannot send from a
  smart contract wallet or a passkey account. (The Money card line goes through the same sender as Back, so a passkey account
  that Back works with is the sender there; that path is not tried for this step.)
- **A way to tell a plan has private posts** other than the runner's `setTerms` (above).
- **A phone-app line**, a count of "written down" backers on a creator's screen, or any alarm when a period passed with
  people unwritten.
- **Anything on a live chain.** All of it ran on a local test chain with the real contracts.

## Limits

- **A record is not a head count.** One balance of Shares can be written down under several addresses in the same period
  by moving it on: a transfer and a check-in cost about 58,000 gas per extra address in the test (storage partly warm, so
  somewhat more on a real chain), with no fee to anyone. Under the old rule ("holds Shares now") one balance served one address at a time. Never use `hasAccess` or a record
  as the number of backers or as a seat count (live chat limits, rewards). A runner who wants dust not to count sets a real
  minimum with `setTerms` (the default is any amount above zero).
- **Back, fetch, leave** is unchanged: a person who backs for a moment, fetches keys and leaves keeps what they fetched.
- **One bit per person per period.** 256 periods share one storage word, so a first check-in in a word costs about 22,000
  gas and the next 255 periods cost about 5,000 each (monthly periods: 21 years per word). Nothing grows in a loop; the
  most one call writes is 100 people.
- **A check-in goes through the same delay as any join.** Key servers read the `safe` block, so a new record shows after
  that block like a new backer does (SEAL-SPIKE.md, decision 8).
- **Reading costs** (test chain, warm storage): about 5,600 gas for a person with a record and about 13,200 for a person
  with none, besides the Launcher lookup already counted. As a read-only call it costs the operator no gas.

## Not proven

- A real wallet sending the check-in on a phone, and who pays for helpers' calls. (A real browser wallet pressing "Keep my
  access" has not been tried either: see "What is NOT built".)
- How many backers one creator's helper can check in per period at real chain prices (the gas above is from a local chain).
- The keeper against a node that limits log ranges or reads per second: its page size halves by itself when a node refuses a
  range and its reads are bounded and can be spaced (`--read-concurrency`), but only a local node was used.
- Anything on a live chain: all of this ran on a local test chain.
