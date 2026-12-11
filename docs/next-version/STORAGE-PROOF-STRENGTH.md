# How strong is one chunk a period? Storage proof strength

Status: research note with a runnable model; nothing here is built. Read with [CREATE-STAKING.md](CREATE-STAKING.md)
section 8.1 (the checking contract) and [STORAGE-ERASURE.md](STORAGE-ERASURE.md) (pieces instead of whole copies). The
numbers come from `scripts/storage-proof-model.mjs` (plain Node, no dependencies, about five seconds):

```
node scripts/storage-proof-model.mjs
```

The note is for the owner. Section 1 is the whole story in plain words, and section 2 holds the seven decisions we need
from you. Section 3 says what we would change and why, section 4 what stays open whatever we build, section 5 is the
arithmetic behind every number, and the appendix is for whoever builds it.

## 1. In plain words

**Words used below.**

- *Operator*: someone who stores files for pay. *Payer*: someone who pays to have a file kept. *Seat*: one operator's
  place on one deal (one copy of the file, kept for the length of the deal). A deal has one or more seats.
- *Chunk*: a 1,024-byte piece of a file. *Period*: the time between checks, a day by default. *Hash*: a short fingerprint
  of some data; the chunk's hashes tie it to the file.
- *Slashed*: the operator loses part of the stake it locked up, as a penalty. The payer gets the penalty, and whoever
  reports the failure gets a tenth of what the slash brings in.
- *Seed*: the random number that decides which chunks are asked for in a period. *Block*: one step of the chain (12 seconds
  on Ethereum, about 2 on faster chains).
- *Gas*: the fee the chain charges to run one call. *Keeper*: a small program, run by us, that makes the first call of
  each period so the seed is fixed at the start.

**What the contract checks today.** Every period each operator that holds a seat on a file must show one randomly chosen
chunk of the file and the short chain of hashes that ties it to the deal. The chunk is drawn after the period starts, so
the operator cannot prepare. A seat that shows nothing cannot prove any later period, and once someone reports the missed
period it is slashed its whole penalty (twice the seat's price for the whole deal) and loses the seat. Our research notes
say one random chunk catches an operator that lost a fraction f of the file with chance about f per check. That is exactly
right (section 5.1), and it is the problem: it is a weak check.

**Four things we found.**

1. **One chunk is slow to catch a partial loss.** An operator that lost 10% of a file is caught after 10 days on
   average, and 95% sure only after 29. One that lost 1% is caught after 100 days on average and 95% sure only after
   299 days; over a 12-month deal there is still a 2.5% chance it is never caught. A loss of 0.1% is never caught in
   practice (it takes 8 years to be 95% sure).
2. **Losing part of a file on purpose does not pay.** We worked out what an operator earns if it stores only part of a
   file, set against the penalty. For every fraction kept below 100% and every deal length we offer (1, 3, 12 months),
   storing less earns less than storing everything, even if the penalty were never collected, because a caught seat also
   loses the rest of its pay. This holds for one chunk and for eight. This is the good news, and it is the answer to
   "does the penalty make cheating unprofitable": yes, **as long as the draw cannot be gamed (next point)** and someone
   reports the missed period (a report earns the reporter a tenth of the slash, about 0.22 times the seat's price for the
   whole deal, so a watcher is paid to do it; when the deal ends anyone can settle it).
3. **The draw can be gamed today, and that breaks point 2.** The period's random draw is fixed by whoever makes the first
   call of the period, and an operator's own proof is such a call. An operator missing half the file can work out, block
   after block, what each block would draw and send its proof only when the draw lands on a chunk it kept. With a
   five-minute head start (what our operator program's longest wait allows) and one chunk, as today, it passes almost
   every period, and a 12-month seat is then worth 1.6 times an honest one (at a made-up cost share of one half). This is
   the contract's own "some room to wait for a kinder seed", with numbers. More chunks per proof shrink it but do not
   close it (a seat that kept 90% of the file still passes). What closes it is fixing the seed in the first block of the
   period, or making the seed come from a block nobody can choose (section 3).
4. **Two cheats no number of chunks catches.**
   - **Cheat A, fetch on demand.** An operator keeps nothing but the file's list of hashes and fetches the one or eight
     chunks it is asked for from another operator or a public server, when the question arrives. Fetching takes a
     fraction of a second and costs a millionth of a dollar, so its margin is 2.2 times an honest operator's (at the
     made-up cost share of one half). No time limit helps: a block is 12 seconds on Ethereum and 2 on a fast chain, far
     longer than the fetch. A short window only stops operators that keep the file in slow archive storage.
   - **Cheat B, one copy for many seats.** One operator takes several seats of one file under several addresses and keeps
     one copy. A seat needs its own stake but nothing makes the copies different. The penalty does not stop this, at any
     multiple: if the one copy is lost, all its seats are slashed together, but an honest operator with a separate copy
     for each seat loses a copy just as often, so on average it is slashed just as much. Sharing saves the storage of
     every extra copy and adds no expected penalty. What it changes is who suffers: the payer loses every copy at once
     instead of one. (Even against an operator whose copies never fail, sharing wins on a 12-month deal if the chance of
     losing its copy in a year is under 12.5% for two seats or 16.7% for three; our loss estimates are 2% to 20%, so it
     pays at most of them.) Only making each seat's copy different, and slow to derive from another, closes it.

**What we recommend.** Make each proof show **8 chunks** instead of 1 (every chunk when a file has 8 or fewer), set once
for the whole network when it is deployed. A seat that lost 1% is then caught after 13 periods on average and 95% sure
within 38; one that lost 10% within 2 on average and 4 for 95%; and 95% sure within a month for a loss of 1.2% or more.
In the same new contract, **fix the draw so it cannot be waited out**: we also start a small helper (the keeper, run by
us) that makes the first call each period. Do not add a time limit or a per-deal choice yet. We cannot recommend raising
the penalty: no multiple deters cheat A or cheat B, and a tenfold penalty would make operators lock up five times the
stake.

**What it costs.** The price is gas. For a 1 GiB file one proof goes from about 123,000 gas to between about 396,000 and
556,000 (3.2 to 4.5 times; the higher figure applies under the chain's current minimum charge for data), and from 1.9 KB
to 13.5 KB of data. The one-chunk figure was measured on the real contract; the eight-chunk figure is that plus a measured
copy of the checking loop, good to a few percent, not a measurement of an eight-chunk contract. At assumed prices (gas at
0.01 gwei and ether at $3,000, both made up) that is about $1.36 a year for a 1 GiB seat today and about $6.11 with eight
chunks (section 5.5).

**How sure are we.**

- The prices (gas, ether, storage) and the cost share of one half (what keeping a file costs, as a share of what the seat
  is paid) are made up. The 1.6 times in point 3 and the 2.2 times in cheat A depend on that share; so do the cost figures.
  Point 2 is checked by the script at shares of 0.3, 0.5, 0.8 and 0.88 and held at all of them.
- The gas for eight chunks is estimated from one measured proof (above); the $1.36 and $6.11 are only as good as the
  made-up prices.
- The fixed draw (second part of section 3.1 item 2) is designed but not modelled or tested; the script covers only how an
  operator would game today's draw.
- The keeper alone only narrows the gap: with a few tries a seat that kept 90% of the file still passes 43% to 94% of
  periods (section 3.1 item 2).
- The model counts a slash as the penalty alone. The contract takes a tenth more from the operator for the reporter, and
  an operator can report its own seat from another address, so the model is the cheater's best case (section 5.2).

**Who and what this touches.** The contract, its deploy script, the core library (the draw, the proof call, the plan),
the operator program, and the tests. The web app and the phone app read none of it. The network is on test networks only
(test money, called play dollars here): a new contract means a fresh deployment, and old test deals run out or are dropped (section 3.3).

**What it does not fix** (section 4): serving fast, cheat B (one copy kept for many seats), cheat A (fetching on demand),
small losses over huge files, and the fact that a proof costs more than a seat is paid for files under tens of GiB at
the play-money rate.

## 2. Decisions for the owner

1. **Make each proof show 8 chunks (every chunk for files of 8 or fewer)?** Recommended: yes. It turns "caught in 299
   days" into "caught in 38" for a loss of 1%, for about 3.2 to 4.5 times the fee of a proof (an estimate from one
   measured one-chunk proof): about $1.36 becomes about $6.11 a year for a 1 GiB seat at made-up prices. Alternative: 4
   chunks (about 2 to 2.4 times the fee; 1% takes 75 days).
2. **Fix the draw in the same new contract?** Recommended: yes, both parts. Part one is a helper program run by us that
   makes the first call each period. Part two is a change in the contract so the random number comes from a block nobody
   can pick (it takes one extra call a period). Without it the 8 chunks buy little against an operator that waits
   (point 3). Alternative: the helper only, no contract change for the seed, accepting that a seat that kept 90% of the
   file still passes 43% to 94% of periods.
3. **Add a time limit to proofs?** Recommended: no. It would stop operators that keep files in slow archive storage but
   not fetching on demand (cheat A), and it turns a few minutes of downtime into a lost penalty.
4. **Raise the penalty above 2 times the seat's price?** Recommended: no for the test network. No multiple stops cheat A
   or cheat B (section 5.4), and a tenfold penalty makes operators lock up five times the stake. Revisit with real money
   together with the stake and price levels.
5. **Let a payer pay more to have more of their file checked?** Recommended: not yet. Add it only when someone asks; the
   network-wide value does the job and keeps the deal record as it is.
6. **Who runs the helper that makes the first call each period, and who reports missed periods?** Recommended: Creaton's
   own server runs the helper, with any operator program as backup (it already makes that call when it proves); it costs
   about 24,500 gas a period for the whole network, not per seat. The same server (or any watcher) reports missed periods;
   the reporter's tenth of the slash is the pay, and anyone can settle a deal after it ends, which also slashes any seat
   that missed its last periods.
7. **The smallest file we accept a deal for.** At the play-money rate a proof costs more than a small seat earns, and 8
   chunks make that about four times worse. Recommended: set the real rate and the smallest file a deal may name when
   pricing is settled; until then leave it to each operator, who can already refuse deals that do not pay.

## 3. What we recommend, and what we considered

### 3.1 The scheme

1. **8 chunks per proof, set for the whole network when it is deployed.** When a file has 8 chunks or fewer, every chunk is
   shown and no draw is used. Why 8: 95% sure of catching a 1% loss in 38 periods (a month and a bit) rather than 299,
   and 95% sure of catching an 11.7% loss in 3, at 3.2 to 4.5 times the fee. 16 chunks would halve the periods again for
   5.7 to 8.8 times the fee; 4 chunks cost 1.9 to 2.4 times and need 75 periods for 1%. Eight is the knee, and the choice
   is a network setting, so it can be set again at a new deployment.
2. **A draw nobody can wait out.** In two parts. First, a keeper (Creaton's own server, or any operator) makes the first
   call of every period within a block or two, and the operator program's wait before its first round of a period shrinks
   from up to five minutes to under a minute. With one to five tries, eight chunks leave a seat that kept 90% passing 43%
   to 94% of periods and one that kept half under 2% (section 5.3); that narrows the gap but does not close it. Second,
   in the same new contract, the random number comes from a block nobody can pick: the first call of a period only
   records its block, and the number is that block's own fingerprint, which nobody knows when they make the call and
   everybody can read from the next block on. A caller cannot know it in advance, so there is nothing to wait for. The cost
   is one more call per period and a one-block delay before operators can prove. Recommended: do both in the one new
   contract, since the proof call changes anyway.
3. **No time limit now.** A window of a few minutes would stop slow archive storage and disks on a shelf but not fetching
   on demand (cheat A), and it makes honest downtime of a few minutes cost a whole penalty. Revisit only with measured
   operator uptime.
4. **No per-deal choice of how many chunks yet.** A payer of an important file could buy more checking, but it changes the
   deal record, the opening call, the price quote and every reader. The network-wide value does the job.
5. **Leave the penalty at 2 times for the test network.** Raising it deters nothing: cheat A loses nothing it could be
   charged for, and cheat B costs the cheater on average exactly what separate honest copies cost, at every multiple
   (section 5.4). Operators must lock up about 1.11 times the penalty for every seat (2.22 prices a period at 2x; 11 at 10x).
6. **Someone must report missed periods.** A seat that fails a period cannot prove again but is slashed only when someone
   reports it, or when the deal is settled after it ends. The reporter is paid a tenth of the slash (about 0.22 times the
   seat's price for the deal), enough to run a watcher. Every catch time in this note assumes someone reports.

### 3.2 Considered and not chosen

- **Proofs checked only if challenged** (the operator posts one fingerprint covering its chunks; anyone can dispute with
  the real chunks and paths). It costs about the same gas as today's proof however many chunks, so the count could be 100 or
  more. But it works only while somebody who has the file watches, lets the pay run a period behind, and adds a dispute path
  to the contract. Not for a first fix; worth a note if the 8-chunk gas bill proves too high.
- **Smaller chunks** (for example 64 bytes) would cut the data per sample by 16 but make the hash tree 4 levels deeper and
  its bottom row of hashes half the file's size, and change the hash tree every client and operator builds. No.
- **A merged path for the 8 chunks** (they share their top levels) saves about a tenth of the path hashes; not worth the
  code.
- **Sealing per seat** (each seat's copy is a slow, seat-specific re-encoding of the file, so it cannot be derived on
  demand) is the real answer to cheat A and cheat B and is a project, not a setting (section 4).

### 3.3 Moving to the new contract

The contract's settings are fixed when it is deployed, so this is a new deployment: a new network, a new stake, and
operators lock up their stake again. Everything on it is play money, and the repository holds one deployment, on a local
test chain. Old deals can run out on the old network, with the old operator program configured for it, or be dropped. If
a Sepolia deployment exists outside this repository, it needs the same. Do this before any real money, not after: with
real stakes a redeploy is a migration. Details are in appendix A.4.

## 4. What this does NOT fix

- **Cheat A, fetching on demand.** Any number of chunks, and any window longer than a block. The cost to the cheater stays
  near nothing. Only a per-seat copy that is slow to make from another's (sealing), or a time limit shorter than a block,
  would do, and the second cannot exist on a chain.
- **Cheat B, one copy for many seats.** The contract cannot tell two copies from one, and no penalty multiple changes the
  cheater's expected result (section 5.4). The pieces design in STORAGE-ERASURE.md must separately forbid one operator
  holding more than one piece of a group; the same rule is not in the contract.
- **Serving.** A proof shows the operator could produce a chunk; it says nothing about handing the file to a viewer fast.
- **Small losses on big files.** A lost 4 KiB sector of a 1 GiB file is 4 chunks of a million: a loss of 0.0004%, which
  no sampling catches in time (95% sure takes about 750,000 checks). Whole-file repair from other copies is the answer,
  and it needs somebody paid to notice a missing piece, as STORAGE-ERASURE.md says.
- **Proofs cost more than small files earn** at the play-money rate, at every gas price we tried (section 5.5). Pricing has
  to deal with that, whatever the chunk count.
- **Block producers.** A producer that proposes the block after the recording call sees the hash first and could withhold;
  the attempt costs it a slot, and anyone else can still reveal. Not modelled.

## 5. The arithmetic (technical details)

Everything printed by `scripts/storage-proof-model.mjs`; "script section N" below is its own numbering. "Closed form" is
arithmetic; the script also plays each one out 200,000 times with a fixed-seed generator and stops (exit code 1) if a
closed form and its random run differ by more than five standard errors. It ran 33 such checks, none failed. The gas
figures were measured with Foundry on the real contract (section 5.5) and are not re-run by the script. Prices and cost
shares are made up, as in `STORAGE-PRIVATE-AND-PAY.md`. How the contract works as modelled is in appendix A.1.

**Deal lengths** (`keep-plan.ts`: 1, 3 and 12 months; `periodsFor`): with the default 1-day period, 31, 92 and 366
periods. The test network (`contracts/stake/deployments/storage-31337.json`) runs 1-hour periods: 1 month is 731
periods, and 3 and 12 months are more than `MAX_PERIODS` (1,040), so the app offers only the first.

### 5.1 Detection (script section 1)

A seat that lost a fraction f of the file passes one proof of m chunks (drawn independently) with chance (1 - f)^m, so
it is caught with chance 1 - (1 - f)^m: exactly f for m = 1. Passing P periods in a row is that to the power P, and the
average number of periods until the catch is 1 / (chance caught per period). "Caught" here means it fails a period;
the slash follows when someone reports it (section 5.2).

Chance one period catches a seat that lost f (script 1a):

| f lost | m=1 | m=2 | m=4 | m=8 | m=16 |
| --- | --- | --- | --- | --- | --- |
| 0.1% | 0.1% | 0.2% | 0.4% | 0.8% | 1.6% |
| 1% | 1.0% | 2.0% | 3.9% | 7.7% | 14.9% |
| 5% | 5.0% | 9.8% | 18.5% | 33.7% | 56.0% |
| 10% | 10.0% | 19.0% | 34.4% | 57.0% | 81.5% |
| 25% | 25.0% | 43.8% | 68.4% | 90.0% | 99.0% |
| 50% | 50.0% | 75.0% | 93.8% | 99.6% | 100% |

Periods until caught, today (m=1) and with 8 chunks (script 1b; at 1-day periods a period is a day):

| f lost | m | average | 95% sure | 99% sure |
| --- | --- | --- | --- | --- |
| 0.1% | 1 | 1,000 | 2,995 | 4,603 |
| 0.1% | 8 | 125 | 375 | 576 |
| 1% | 1 | 100 | 299 | 459 |
| 1% | 8 | 12.9 | 38 | 58 |
| 5% | 1 | 20 | 59 | 90 |
| 5% | 8 | 3.0 | 8 | 12 |
| 10% | 1 | 10 | 29 | 44 |
| 10% | 8 | 1.8 | 4 | 6 |
| 25% | 1 | 4.0 | 11 | 17 |
| 25% | 8 | 1.1 | 2 | 3 |

Chance of never being caught over a whole deal (script 1c; the deal lengths we use):

| f lost | m | 1 month (31) | 3 months (92) | 12 months (366) |
| --- | --- | --- | --- | --- |
| 0.1% | 1 | 96.9% | 91.2% | 69.3% |
| 1% | 1 | 73.2% | 39.7% | 2.5% |
| 5% | 1 | 20.4% | 0.9% | 7e-7% |
| 10% | 1 | 3.8% | 6e-3% | 2e-15% |
| 0.1% | 8 | 78.0% | 47.9% | 5.3% |
| 1% | 8 | 8.3% | 0.1% | 2e-11% |
| 5% | 8 | 3e-4% | 4e-15% | 6e-64% |

How many chunks buy what (script 1e and 6b). Fewest chunks per proof so that a seat that lost f is caught within W
periods, 95% sure (m=1 is today):

| f lost | W=1 | W=3 | W=7 | W=31 | W=92 | W=366 |
| --- | --- | --- | --- | --- | --- | --- |
| 0.1% | 2,995 | 999 | 428 | 97 | 33 | 9 |
| 1% | 299 | 100 | 43 | 10 | 4 | 1 |
| 5% | 59 | 20 | 9 | 2 | 1 | 1 |
| 10% | 29 | 10 | 5 | 1 | 1 | 1 |
| 25% | 11 | 4 | 2 | 1 | 1 | 1 |

The same read the other way: with m = 8 a seat that lost 31% is caught in one period (95% sure), 11.7% within 3 periods,
5.2% within 7, 1.2% within a month, 0.41% within 3 months and 0.10% within a year. Catching 1% in 3 periods would take
100 chunks per proof, which is too many (section 5.5): the answer to a loss of 1% is the 38 periods above plus
repair from the other copies, not more chunks.

Small files (script 1f): a file of n chunks is n KiB. Drawing 8 chunks with repeats allowed against 8 different ones
barely differs once n is above 64 (a loss of 10% is caught with 60.4% against 62.7% at n = 64, and 57.0% against 57.0% at
n = 4,096), and a file of 8 chunks or fewer is shown whole (100%) under the rule in section 3.1. So the draw may repeat.

### 5.2 What a cheater earns against the penalty (script section 2)

The model: an operator keeps a fraction k of the file and answers each period with chance q (q = k^m). Per period it pays
the cost of keeping what it keeps (k times the cost share) while the seat lives, and earns 0.9 of the price when it
answers. The first miss ends the seat and costs the penalty, 2 times the price times the number of periods T. An honest
operator (k = 1, q = 1) earns T x (0.9 - cost share). Unit: one period's price. Cost share (what storing the whole file
costs, as a share of the seat's price) is made up; the tables show 0.5, and the script's checks of the claims in words
(7f) run at 0.3, 0.5, 0.8 and 0.88.

**Who calls `miss`.** A seat that fails a period simply cannot prove any later one (`prove` requires the seat's next
period to be the current one). It is slashed only when someone calls `miss` after the missed period has ended, or `close`
after the deal ends; until then nothing is taken. Every catch time in this note assumes such a caller. The reporter is
paid the prover's 10% of the slash, about 0.22 x T prices, which is the pay for the job (decision 6).

**What the slash really takes.** The contract takes the penalty divided by 0.9 (`_cover`): 2.22 x T prices at the
defaults. The payer gets 2 x T; whoever calls `miss` gets 10% of the take. The model charges the cheater only 2 x T. An
operator can call `miss` on its own seat from another address and take the prover's part back, so 2 x T is the cheater's
best case and every "cheating does not pay" result below is conservative; if somebody else calls, the loss is 11% larger.
The cost of locking up the stake behind each seat is also left out.

| deal | honest value (cost share 0.5) |
| --- | --- |
| 1 month (31) | 12.4 |
| 3 months (92) | 36.8 |
| 12 months (366) | 146.4 |

Value of a seat to an operator that keeps a fraction k, as a multiple of the honest value (script 2b; below 0 loses
money; 1.00 equals honest):

| deal | m | k=0.5 | k=0.9 | k=0.99 | k=0.999 | k=0.9999 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 month | 1 | -4.97 | -4.53 | -0.48 | 0.83 | 0.98 |
| 1 month | 8 | -5.02 | -5.01 | -4.27 | -0.22 | 0.86 |
| 3 months | 1 | -4.99 | -4.90 | -2.37 | 0.52 | 0.95 |
| 12 months | 1 | -5.00 | -4.98 | -4.61 | -0.70 | 0.80 |
| 12 months | 8 | -5.00 | -5.00 | -4.97 | -4.41 | -0.40 |

The fraction kept at which a seat is worth more than staying out (script 2c) is where those multiples turn positive:
with one chunk, 99.36% for a 1-month deal (so it may lose 0.64%), 99.78% for 3 months, 99.945% for 12 months; with
eight chunks 99.92%, 99.973% and 99.993%. **But a cheater never beats honest storage.** What losing a named fraction of the
file adds over honest storage (script 2c; negative: cheating loses; units: one period's price; honest earns 146.4 in 12
months):

| deal | m | gain if 0.1% lost | gain if 1% lost | gain if 10% lost |
| --- | --- | --- | --- | --- |
| 1 month | 1 | -2.090 | -18.396 | -68.572 |
| 1 month | 8 | -15.182 | -65.289 | -74.510 |
| 3 months | 1 | -17.841 | -123.920 | -217.189 |
| 3 months | 8 | -106.979 | -216.348 | -220.910 |
| 12 months | 1 | -248.322 | -821.308 | -874.800 |
| 12 months | 8 | -792.590 | -874.058 | -878.510 |

The best a cheater can do is exactly 0, as the loss goes to 0, and that is honest storage; it is not a margin, and the
script's own search grid starts at a loss of one in a billion, so a best-gain figure read off its edge would only show where
the grid starts. Proof, in one line:
a seat that keeps a fraction k earns at most k x (pay - cost) in each period it is alive (it pays k x cost and is paid
only when it answers, and k^m is at most k) and lives at most T periods, so it can never beat T x (pay - cost), even
with no penalty at all. The script asserts this bound and that no loss beats honest storage, for m from 1 to 16.

The same with only part of the penalty collected, at a loss of 1% (script 2d; share 0 = none of the penalty is
collected, and the cheater still loses the rest of the seat's pay when caught):

| deal | m | share collected 100% | share collected 10% | share collected 0% |
| --- | --- | --- | --- | --- |
| 1 month | 1 | -18.396 | -3.459 | -1.799 |
| 1 month | 8 | -65.289 | -14.104 | -8.417 |
| 3 months | 1 | -123.920 | -24.010 | -12.908 |
| 3 months | 8 | -216.348 | -50.849 | -32.460 |
| 12 months | 1 | -821.308 | -179.151 | -107.800 |
| 12 months | 8 | -874.058 | -215.258 | -142.058 |

So a fall in what CREATE pays at the pay-out, which lowers the collected penalty (CREATE-STAKING.md 8.1), does not make
one-chunk cheating pay either, on its own.

"Holds a few hundred chunks and answers only when drawn" (script 2e): with 300 chunks kept, a 1 MiB file (1,024 chunks)
passes one period with chance 29.3%; a 1 GiB file with chance 0.03%. Over one month the seat is worth -61.8 prices
(1 MiB) or -62.0 (1 GiB) against +12.4 for honest storage. A file of 300 chunks (300 KiB) or less it keeps whole.

### 5.3 Waiting for a kinder seed (script section 3)

Today `prove` fixes the period's seed itself if nobody did (`_seed`: the last block's hash and `block.prevrandao`, which a
node knows one block ahead). So an operator can run `challengeOf` on each new block, and send its proof only in a block
where all m drawn chunks are ones it kept: with A tries it passes a period with chance 1 - (1 - k^m)^A. A = 1 means
someone called in the first block (a keeper); A = 25 is the five-minute longest wait between the rounds of our operator
program (`storage-node-config.mjs`, line 28) at 12-second blocks; A = 7,200 is no call all day.

Chance a seat that kept half the file passes a period (script 3a):

| A | m=1 | m=4 | m=8 | m=16 |
| --- | --- | --- | --- | --- |
| 1 | 50.0% | 6.3% | 0.4% | 0.0015% |
| 25 | 100% | 80.1% | 9.3% | 0.04% |
| 7,200 | 100% | 100% | 100% | 10.4% |

A seat that kept 90% passes with 100% at A = 25 for m up to 8, and 99.4% at m = 16. Value of a 12-month seat that waits,
as a multiple of honest (script 3c, above 1.00 means cheating pays; cost share 0.5):

| k | m | A = 1 | A = 25 | A = 7,200 |
| --- | --- | --- | --- | --- |
| 0.5 | 1 | -5.00 | 1.62 | 1.63 |
| 0.5 | 8 | -5.00 | -5.00 | 1.62 |
| 0.9 | 8 | -5.00 | 1.12 | 1.13 |
| 0.99 | 8 | -4.97 | 1.01 | 1.01 |

Note that one early call in the period is shared by every seat of the period, so waiting works against a keeper only if
the cheater's own call is first in that one block: with a keeper calling in the first block and m = 8, a seat that kept
half the file passes 0.4% of periods. More chunks only matter when A is small; they cannot stand in for fixing the
seed. A cheater with several seats needs one block where all of its seats' draws are kind, which is rarer still. The
fixed seed of section 3.1 item 2 is not in the script.

### 5.4 Fetching on demand, and one copy for many seats (script section 4)

- **Cheat A, fetching on demand (script 4a).** An operator that keeps only the file's leaf hashes (1/32 of the file) and
  fetches the drawn chunks when the seed is out earns a margin of 0.884 of the price per period against 0.400 for an
  honest one at cost share 0.5 (2.2 times; 1.5 times at 0.3, 8.8 times at 0.8). One proof of 8 chunks for a 1 GiB file is
  13 KB of fetch, about $0.0000012 of cloud egress at $0.09 a GB (made up). More chunks do not change this: they cost it
  only bandwidth.
- **What a time limit can do (script 4b).** The time between the seed being fixed and the last moment a proof counts is the
  whole period today (24 hours). Fetching chunks from a server that is up takes 0.05 to 2 seconds (assumed), so to stop it
  the window would have to be shorter than about 0.05 seconds; a block is 12 seconds. What a window of a few minutes
  does stop is keeping the file in slow archive storage (restoring takes minutes to hours, assumed) or on a shelf. It also
  turns every operator hiccup of a few minutes into the loss of a seat's whole penalty, and our operator program waits up
  to 5 minutes between rounds. So: not now (decision 3, section 3.1 item 3).
- **Cheat B, one copy for many seats (script 4c).** A seat needs its own stake, and the contract refuses the same address
  twice on a deal (`AlreadySeated`) but not a second address. An operator with r seats on one copy saves the storage of
  r - 1 copies: **(r - 1) x cost share x T prices per deal** (15.5, 46 and 183 prices for two seats at 1, 3 and 12 months,
  cost share 0.5). If the single copy is lost during the deal, all r seats fail together and each is slashed. But an honest
  operator with r separate copies, each lost with the same chance p, is slashed r x p x penalty on average; the sharer
  is slashed with chance p on r seats, also r x p x penalty. **So the penalty does not change what sharing saves, at any
  multiple**, in expectation (script 7g plays both out and they agree). Only the spread differs: the sharer fails all r
  seats together, and the payer, who bought r copies to survive losses, sees them all lost at once.

  What the table gives is a different, narrower question: the loss rate at which sharing stops beating an operator whose
  copies never fail, which is the break-even (r - 1) x cost share x 366 / (r x penalty multiple x T). Cost share 0.5:

| copies shared | deal (T) | penalty x2 (today) | x5 | x10 | x20 |
| --- | --- | --- | --- | --- | --- |
| 2 | 1 month (31) | always pays | 59.0% | 29.5% | 14.8% |
| 2 | 3 months (92) | 49.7% | 19.9% | 9.9% | 5.0% |
| 2 | 12 months (366) | 12.5% | 5.0% | 2.5% | 1.3% |
| 3 | 1 month (31) | always pays | 78.7% | 39.4% | 19.7% |
| 3 | 3 months (92) | 66.3% | 26.5% | 13.3% | 6.6% |
| 3 | 12 months (366) | 16.7% | 6.7% | 3.3% | 1.7% |

  Read a cell as: sharing still beats an operator that never loses a copy while the yearly chance of losing it is under
  the cell. At today's penalty on a 12-month deal that is 12.5% (two seats) or 16.7% (three seats); our loss estimates
  are 2% to 20% a year (`STORAGE-ERASURE.md`), so against a perfect operator it pays at most of them. Against an honest
  operator that loses copies at the same rate, it pays at every rate. At the contract's real take (1.11 x the penalty, if
  somebody else calls `miss`) each cell is 10% lower: at x2, two seats 44.8% at 3 months and 11.2% at 12 months, three seats
  59.7% and 15.0%. A fix needs each seat's copy to be different and slow to derive from another (a "different encoding per
  operator", still open in CREATE-STAKING.md); chunks per proof play no part.

### 5.5 Cost (script section 5)

**Measured** on 2026-12-11 with Foundry on the real `prove`, with throwaway tests (deleted afterwards; nothing under
`contracts/` changed; no `foundry.lock` left). The figure is the gas of the call itself in the steady state of a live
network: the period's seed already fixed (a keeper called `poke`), the contract, the dollar and the stake made cold
(`vm.cool`) as at the start of a transaction, and an operator that has been paid before. Three further numbers were
measured beside it. The first call of a period, if it is the proof, adds about 21,800 for writing the seed (a keeper's
`poke` on its own is 24,465). The first proof ever paid to an operator address on a new network adds about 39,800, once
(its dollar balance and the network's fee counter go from zero; 104,508 against 64,708 at depth 0). One more chunk in the
same proof adds, measured on a copy of the checking loop run for 1, 2, 8 and 16 chunks, 1,549 gas at depth 0, 6,959 at
depth 10, 12,374 at depth 20 and 15,102 at depth 25 (a line of 1,544 + 542 per level, no point more than 0.3% off).
`forge test --gas-report` on `StorageNetwork.t.sol` (54 tests passed) shows `prove` at min 43,213, median 120,566, max
156,795 gas and `poke` 23,742 to 45,529; those tests make the first call of the period and the first payout and mix warm
and cold slots, so they sit above the steady figure and are not a baseline.

Execution gas of one `prove` by tree depth (depth = ceil(log2 of chunk count); 2^20 chunks is 1 GiB), steady state, cold,
period already poked:

| depth | 0 | 1 | 2 | 4 | 8 | 10 | 14 | 20 | 30 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| gas | 64,708 | 65,464 | 65,848 | 66,829 | 68,791 | 69,743 | 71,722 | 74,625 | 79,588 |

That is nearly a straight line: 64,853 + 491 gas per level (no point is more than 0.22% off). Per level the loop in `_holds`
does one 65-byte hash and a calldata read. In calldata one more chunk is 1,024 + 32 per level bytes (16 gas a byte for
the data, more under the calldata floor).

Whole transaction, with 21,000 intrinsic and 16 gas per nonzero byte, or the floor of 40 gas per nonzero byte that Ethereum
chains have had since 2025 (EIP-7623) if that is larger (script 5b; an L2 prices the same bytes as posted data, not
modelled). For a 1 GiB file (depth 20), chunks written one after the other in one array and paths in another:

| m | calldata bytes | execution gas | usual price only | with the floor |
| --- | --- | --- | --- | --- |
| 1 (today) | 1,860 | 74,664 | 123,408 | 123,408 |
| 2 | 3,524 | 87,047 | 162,415 | 162,415 |
| 4 | 6,852 | 111,813 | 240,429 | 290,040 |
| 8 | 13,508 | 161,346 | 396,458 | 556,280 |
| 16 | 26,820 | 260,411 | 708,515 | 1,088,760 |

So m = 8 costs 3.2 times m = 1 at the usual calldata price and 4.5 times under the floor. For m = 8 on a 1 MiB file: 312,657
and 453,880; on a 32 GiB file (depth 25): 438,358 and 607,480. For a **1-year deal** (366 daily proofs, one seat, 1 GiB):
45.2 million gas at m = 1 against 203.6 million at m = 8 (145.1 million at the usual price); at 0.01 gwei and ether at
$3,000 (both made up) that is about $1.36 against $6.11 a year ($4.35 at the usual price). On 1-hour test periods a month
alone is 731 proofs (the test network offers no longer deal), 24 times the proofs a day.

The same against what the seat earns (script 5c, 5d). At the app's play-money rate of $0.05 per GiB per month per copy, a
1 GiB seat is paid $0.0015 a day after the pot's 10%, and a proof at 0.01 gwei costs $0.0037 (2.5 times the pay) at m = 1
and $0.017 (11 times) at m = 8. The smallest file for which one proof costs at most a tenth of the pay is 32 GiB at m = 1
and 128 GiB at m = 8 at 0.01 gwei (512 and 2,048 GiB at 0.1); the search steps by powers of two, and the m = 8 case at
128 GiB is close to a tie ($0.01884 against $0.01892). The rate is play money, so what this shows is the shape: **a
proof costs more than a small file earns at any real gas price, and the 8-chunk proof raises the smallest worthwhile file
fourfold.** Operators can already refuse seats that do not pay them, so they will decline such deals; the price floor a
network needs is for the pricing note to decide.

Not run: changing the contract to measure m = 8. The 8-chunk figures are the measured one-chunk call plus seven times the
measured extra per chunk, so treat them as good to a few percent, not exact. Under the calldata floor the m = 8 figure is
the floor itself and does not depend on execution gas at all.

### 5.6 What was checked

The 33 closed forms checked against 200,000-run simulations: one-period pass chance (with repeats and all different, small
and large files, including 8 chunks of 8), passing P periods in a row, the average periods a seat lasts in a deal, the
value of a seat to a cheater played period by period with real draws over a real set of kept chunks, waiting for a kinder
seed, and the expected slashes of one copy for many seats against separate copies. The script also asserts that no
fraction lost beats honest storage (and that a seat is worth at most k x T x (pay - cost) even with no penalty) for m from
1 to 16, every deal length and cost shares 0.3, 0.5, 0.8 and 0.88 (with the penalty as it is), and that the gas lines fit
the measured points. Seed `0x5eedc0de`; the whole output is the same on every run.

## Appendix A. For the builder

Line numbers are as of this branch (`pin`).

### A.1 The contract as modelled

`contracts/stake/src/StorageNetwork.sol`: a proof shows one chunk drawn as `keccak256(seed, dealId, operator) mod
chunkCount` (`_draw`, line 538) with its sibling hashes up the tree (`_holds`, line 545); the penalty is `penaltyX` (2 by
default, `DeployStorage.s.sol`) times the seat's price for the whole deal (`open`, line 243); one failed period ends the
seat (`miss`, `_punish`); an operator is paid 90% of the price per proof (`feeBps` 1,000). A slash takes the penalty
divided by 0.9 (`_cover`, line 516): the payer is owed the penalty and the caller of `miss` is the prover and gets the
rest, 10% of the take. A stake must cover that, 2.22 prices per period of the deal at 2x. `miss` works only after the
missed period has ended (`s.next >= current` reverts `NothingMissed`); `close` slashes any seat that missed its last
periods once the deal is over.

### A.2 The scheme in detail

- **`checks`.** A new immutable `checks` beside `penaltyX`, default 8 (`DeployStorage.s.sol` reads `CHECKS`). A proof shows
  `min(checks, chunkCount)` chunks: index j (j = 0 up) is `keccak256(seed, dealId, operator, j) mod chunkCount`, repeats
  allowed. When a file has `checks` chunks or fewer, every chunk is shown in order and no draw is used. The chunks are
  written one after the other in one `bytes` argument and the paths one after the other in one `bytes32[]` (each path has
  the tree's depth, so the contract cuts them by index): calldata is the least it can be.
- **The seed.** `poke` and `_seed` become commit then reveal: the first call of a period records its block; the seed is
  that block's own hash, readable from the next block on for 256 blocks (the first record wins, and one nobody used in
  time lapses so another can follow). The keeper-only alternative leaves `poke` as it is and adds the keeper; `poke` is
  about 24,500 gas once a period.
- **Deal choice.** A payer choosing more chunks would mean `checks` in `open`, a floor set by the network, a changed Deal
  struct, a changed web quote and changed readers; not recommended yet (decision 5).
- **Operator program.** Cut the round wait from "a third of a period, at most 300 s" to under a minute for the first round of
  a period; `--pay-floor` already lets an operator decline seats whose proofs do not pay (decision 7).

### A.3 Touch points for a later build

**Contract** (`contracts/stake/src/StorageNetwork.sol`):
- lines 31 to 33 and 54 to 62: the plain-words header ("one chunk", "what this does not prove"), then CREATE-STAKING.md 8.1
  (lines 148 to 151, 160 to 167) and `contracts/stake/README.md` line 17.
- lines 96 to 100: a `checks` immutable; lines 196 to 221: constructor argument and `BadSetup` when it is 0 or more than 32.
- lines 344 to 369: `prove` takes `bytes chunks, bytes32[] paths` and checks `min(checks, N)` chunks; line 356 is the one
  draw; lines 545 to 562: `_holds` per chunk (the depth and the length of the last chunk are computed once).
- lines 487 to 503: `challengeOf` returns the list of indexes; lines 538 to 540: `_draw` with the index j.
- lines 417 to 420 and 529 to 536: `poke` and `_seed` become commit then reveal (or stay and only the keeper is added).
- `contracts/stake/script/DeployStorage.s.sol`: lines 21 to 31 (the variables), 36 to 47 (read `CHECKS`, default 8), 54 to 56
  (constructor), 69 to 75 (write `checks` to the deployment file).
- tests: `contracts/stake/test/StorageNetwork.t.sol` (`prove` tests from line 161 to about 440), `StorageNetworkFuzz.t.sol`
  (lines 17 to 63), `StorageNetworkInvariants.t.sol`, `test/helpers/NetworkBase.sol:72` (`_prove`), `NetworkHandler.sol:255`
  (`_prove`), `helpers/ChunkTree.sol` (`pathOf` per index). New cases: a file of exactly `checks` chunks shows all; one chunk
  short or one path short fails; the same chunk drawn twice still proves; m = 8 gas on a 2^20-chunk file (add a gas test:
  there is none today; the figures in section 5.5 came from a throwaway one).

**Core library** (`packages/creaton-core/src/storage/`):
- `chunk-tree.ts:144` `chunkProof` hashes the whole file for every call (`leavesOf(file)`): for 8 chunks that is 8 passes over
  the file. Add `chunkProofs(file, indexes)` that builds the leaves once; `chunkProves` (159) per chunk; `drawnChunk` (208) becomes
  `drawnChunks(seed, dealId, operator, size, checks)`.
- `network-calls.ts:98` `proveCall` (the new arguments), `network-reads.ts:270 to 300` (`Challenge.index` becomes `indexes`),
  `network-reads.ts:85 to 140` (`NetworkTerms` gains `checks`), `operator-plan.ts:123 to 131` and `268 to 293` (`chunk: number | null`
  becomes a list), `plan-snapshot.ts` (reads the terms), `abis.generated.ts` (regenerated; `abi-fresh.test.mjs` fails until it is).
- tests: `chunk-tree.test.mjs`, `network-calls.test.mjs`, `network-reads.test.mjs`, `operator-plan.test.mjs`.

**Operator program** (`scripts/`):
- `storage-node-lib.mjs:315 to 385` (`prove`: build the proofs from one pass over the file and compare each index with
  `challengeOf` before sending, as now); `437 to 455` (the poke step; two steps if commit then reveal);
  `storage-node-config.mjs:28` (the default wait between rounds: under a minute until a first proof is sent in a period).
- `scripts/storage-loop.mjs` (line 303 prints the network's terms; lines 679 to 692 prove each period),
  `storage-loop-many.mjs` (pages of 199 proofs: eight times the calldata per proof, so check the page size and the block gas
  limit), `storage-loop-push.mjs`, `storage-node-lib.test.mjs`.
- a watcher that calls `miss` on seats that missed a period (decision 6).

**Web app and phone app:** none. `web/src/features/storage` only quotes (`keepQuote`) and opens deals; it never builds a proof or reads a draw.

### A.4 Migration

The contract's settings are fixed when it is deployed and the stake is made by the network itself, so this is a new
deployment: a new network, a new stake, and operators stake again (the old stake's wait, 21 days by default and 8,000
seconds on the local test file, applies to their old stake). Everything on it is play money (the pot's dollar is the play
dollar, which exists only on chains 31337 and 11155111, `DEPLOY-TEST-NETWORK.md`), and the repository holds one deployment
file, `storage-31337.json`, a local chain. Old deals can run out on the old network, with the old operator program
configured for it, or be dropped. If a Sepolia deployment exists outside this repository, it needs the same. Do this
before any real money, not after: with real stakes a redeploy is a migration.
