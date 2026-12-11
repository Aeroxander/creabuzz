# Backing history for private plans

Status: spike, branch `pin`. Written with the `PlanAccess` change in `contracts/seal`. Read after SEAL-SPIKE.md.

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
A backer who is never checked in and then leaves keeps nothing but the keys they already fetched. So the app must check
a backer in once per period (their phone does it when they open the plan; a creator or helper may do a whole list in one
call, up to 100 people). This costs one small transaction per backer per period; nobody can write it for a person who
does not hold Shares, or for any period but the current one.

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

- A real wallet sending the check-in on a phone, and who pays for helpers' calls.
- How many backers one creator's helper can check in per period at real chain prices.
- Anything on a live chain: all of this ran on a local test chain.
