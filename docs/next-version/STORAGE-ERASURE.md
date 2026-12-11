# Cheaper, safer storage: keeping a file as pieces instead of whole copies

Status: design note and tested code (proposed; wired into the storage loop, not into the web app: see section 10, "Built").
The code is in `packages/creaton-core/src/storage/erasure/`. It changes no contract, and no program people run uses it yet.
Read with [CREATE-STAKING.md](CREATE-STAKING.md) section 8 (the storage network and video on it).

## 1. In plain words

**The idea.** Today, to keep a video safe the storage network keeps 2 or 3 whole copies with different operators. If one
operator loses its copy, the others still have it. That works, but you pay for 3 files to keep 1.

The new way is optional and works like this. The file is cut into, say, 10 equal parts. From those 10 parts the
uploader's browser works out 5 extra "spare" parts. The 15 parts go to 15 different operators, one part each. **Any 10 of
the 15 are enough to get the whole file back**, so up to 5 operators can lose their part at the same moment and nothing
is lost. If someone does lose a part, anyone holding 10 of the others can work out the missing one and a new operator is
paid to keep it.

**What changes for a person.**

- **Cost.** 15 parts of a tenth of the file each is 1.5 times the file, where 3 copies is 3 times. The storage bill
  for the same video drops by half.
- **Safety, if lost parts are rebuilt quickly.** In the model below, 10 parts plus 5 spares are between about ten
  thousand and a million times less likely to lose a file in a year than 3 whole copies, **but only when every lost part
  is rebuilt within days**. Nobody is built or paid to do that yet (open question 4). With no rebuilding at all,
  10+5 is about 2 times *worse* than 3 copies at a 10% yearly loss rate, and if a group takes 60 to 90 days to rebuild
  a part (it has to read 10 others) while copies are rebuilt in 7, the group is 2 to 10 times worse (tables in section
  2). The saving can also be taken as a smaller bill with the same safety as 3 copies: about 1.15 times the file, with
  the same conditions.
- **Where it pays.** Large files. Every part is its own paid agreement with its own checks, so a small file (a profile
  picture) stays as whole copies, and so does anything where the extra agreements cost more than the saving.

**What does not change.**

- **Watching.** A video plays exactly as it does today. The first 10 parts are the file's own bytes in order, so the
  player asks for ranges of the file as before and checks every piece against the video's list. The spare parts are only
  read when a part is missing.
- **Checking that operators really hold their part.** Each part is checked every period like any stored file today:
  the operator must show a randomly chosen small slice of it. A part nobody holds is noticed and slashed, as today.
- **Prices.** A person still sees one price in dollars, for the whole file for the time they choose. It is the price
  of a part times the number of parts.
- **The contracts.** The prototype needs no change to them: a part is just a file with one copy.

**What gets harder, honestly.**

- More operators are involved per file (15, not 3), so more agreements to open and more checks per period. This is
  the cost the saving has to beat, and is not measured yet (open question 1).
- **Small groups are not safer.** 4 parts plus 2 spares (also 1.5 times) is about 20 times *worse* than 3 copies. The
  gain needs about 10 or more parts. The planner should refuse small groups for a file.
- Rebuilding a lost part means reading 10 other parts (a lost whole copy is rebuilt by reading 1). Repair is
  more work and moves more data, so repairs should start quickly.
- **A group is more fragile to shared failures than copies are.** The numbers assume operators fail independently of
  each other. Operators that share a data centre, a cloud account or a country fail together, and a group tolerates a
  smaller share of operators failing at once: 3 copies survive losing 2 of 3 (two thirds), 10+5 survives 5 of 15 (a
  third) and 28+4 only 4 of 32 (an eighth). If an event takes each part with a 20% chance, 3 copies lose the file 0.8%
  of the time, 10+5 6.1% and 28+4 80% (table in section 2). The tables cannot be read as a promise until a rule limits
  one operator, one cloud account and one place to at most one part of a group. That rule is a condition of the
  design, not an option.

## 2. The numbers (from a model, not measured)

The model is in `durability.ts`: each operator independently loses its part in a year with some chance (the "yearly loss
rate"); a lost part is replaced on average after a "repair delay"; the file is lost if too many parts are missing at the
same moment. Assumptions are written at the top of that file. The tables were produced by:

```
node --experimental-strip-types --no-warnings scripts/storage-erasure-table.mjs
```

**How to read these tables.** Every yearly figure below assumes three things that are not built or not true yet: lost
parts are rebuilt promptly by someone who is paid to do it (open question 4), operators fail independently, and no
operator, cloud account or place holds more than one part of a group (open question 5). The first two tables show the
good case; the last three show what happens when each condition slips.

**Chance of losing the file within a year** (parts are replaced after 7 days on average; `4+2` means 4 data parts and
2 spares):

| Yearly loss rate of one operator | 2 copies (2x) | 3 copies (3x) | 4+2 pieces (1.5x) | 10+5 pieces (1.5x) | 10+4 pieces (1.4x) | 20+5 pieces (1.25x) |
| --- | --- | --- | --- | --- | --- | --- |
| 2% | 1.5e-5 | 8.8e-9 | 1.8e-7 | 5.0e-15 | 4.3e-12 | 1.8e-13 |
| 5% | 9.9e-5 | 1.4e-7 | 2.9e-6 | 1.3e-12 | 4.5e-10 | 4.7e-11 |
| 10% | 4.2e-4 | 1.2e-6 | 2.5e-5 | 9.8e-11 | 1.6e-8 | 3.4e-9 |
| 20% | 1.8e-3 | 1.2e-5 | 2.3e-4 | 8.6e-9 | 6.7e-7 | 2.9e-7 |

Reading one line: at a 10% yearly loss rate, 3 copies lose a file about 1 time in 800,000 a year; 10+5 pieces about 1
time in 10 billion, for half the storage.

**The cheapest group that is at least as safe as 3 copies** (at most 32 pieces searched, repair after 7 days):

| Yearly loss rate | 3 copies lose | Cheapest group | Cost | That group loses |
| --- | --- | --- | --- | --- |
| 2% | 8.8e-9 | 28+4 | 1.14x | 4.3e-10 |
| 5% | 1.4e-7 | 28+4 | 1.14x | 4.5e-8 |
| 10% | 1.2e-6 | 26+4 | 1.15x | 1.1e-6 |
| 20% | 1.2e-5 | 27+5 | 1.19x | 1.4e-6 |

Very large groups mean very many small agreements, so the best choice in practice is a middle one (10+5 or 10+4), not
the cheapest on paper. **The cheapest groups are also the most fragile:** 28+4 and 26+4 survive only 4 parts lost at
the same moment, so they are the first to fail when failures are shared (table below).

**Repair speed matters, at a 10% yearly loss rate:**

| Repair after | 3 copies (3x) | 4+2 pieces (1.5x) | 10+5 pieces (1.5x) | 10+4 pieces (1.4x) | 20+5 pieces (1.25x) |
| --- | --- | --- | --- | --- | --- |
| 1 day | 2.6e-8 | 5.2e-7 | 6.3e-15 | 7.2e-12 | 2.2e-13 |
| 7 days | 1.2e-6 | 2.5e-5 | 9.8e-11 | 1.6e-8 | 3.4e-9 |
| 30 days | 2.0e-5 | 3.9e-4 | 1.1e-7 | 4.3e-6 | 3.5e-6 |
| 90 days | 1.3e-4 | 2.3e-3 | 1.2e-5 | 1.7e-4 | 3.1e-4 |
| never | 1.0e-3 | 1.6e-2 | 2.2e-3 | 9.2e-3 | 3.3e-2 |

A month-long repair delay costs 10+5 pieces about 1,000 times its safety, and still leaves it about 200 times safer than
3 copies *at the same delay*. The lead disappears as repair slows, and with no repair at all every group in the table
is worse than 3 copies. Whoever runs repairs has to be quick.

**A group that is repaired slowly against copies repaired quickly.** Rebuilding a part of a group reads 10 other parts,
where rebuilding a whole copy reads 1, so a group's repair is likely to be the slower one. At a 10% yearly loss rate,
with 3 copies repaired after 7 days (loses 1.2e-6):

| 10+5 repaired after | 10+5 loses | Against 3 copies |
| --- | --- | --- |
| 7 days | 9.8e-11 | about 12,000 times safer |
| 30 days | 1.1e-7 | about 11 times safer |
| 60 days | 2.4e-6 | about 2 times worse |
| 90 days | 1.2e-5 | about 9 times worse |

The break-even is about 50 days. If repair of a group cannot be promised to be within a few weeks, the 1.5x saving is
bought with less safety, not more.

**When failures are shared.** One event (a provider outage, a bad software release, many operators leaving at once
because the stake token's price fell) takes each part with chance f, with no time to repair. Chance of losing the
file:

| f | 3 copies (survive 2 of 3) | 10+5 (survive 5 of 15) | 28+4 (survive 4 of 32) |
| --- | --- | --- | --- |
| 20% | 0.8% | 6.1% | 79.6% |
| 30% | 2.7% | 27.8% | 98.1% |
| 50% | 12.5% | 84.9% | 100.0% |

Under a shared event 10+5 is about 8 times worse than 3 copies at f = 20% and the cheapest group is about 100 times
worse; the ranking of the first table reverses. This is why a group must never put more than one part with one
operator, one cloud account or one place (section 6).

## 3. How it works (for engineers)

**The code.** A systematic Reed-Solomon code over GF(256), cut byte by byte:

- `gf256.ts`: the field's tables, multiply, divide, inverse.
- `rs-code.ts`: `encodeParity` (k data pieces to m parity pieces), `recoverPieces` and `decodeData` (any k pieces
  give any other piece), `recipeFor` and `applyRecipe` (the same work on slices, so a very large piece never has to be
  held whole), `ParityEncoder` (adds data pieces one at a time and keeps only the m parity pieces).
- `group.ts`: the group record (below), how to cut a file, how to check one piece, which pieces are needed to read a
  byte range, and `recoverFile`.
- `repair.ts`: `repairPlan` (given which pieces are alive: which deals to reopen and from which k pieces to compute the
  new ones) and `repairPiece`.
- `durability.ts`: the model behind section 2.

**Systematic.** Pieces 0 to k-1 are the file's bytes in order (the last one padded with zero bytes up to the piece
length); pieces k to k+m-1 are the parity. A range read of the file is therefore a range read of one or two data pieces
(`rangeParts`), the same bytes and the same chunk checks as a whole stored file. The coding matrix is a Cauchy matrix
scaled so that its first row and column are all ones: with one spare piece the parity is the XOR of the data, and with
k = 1 every spare is a byte-for-byte copy, so **whole copies are the k = 1 case of this code**. The matrix is part of
the format (the piece roots commit to the bytes it makes) and is pinned in the tests against an independent slow
reference.

**The group record.** One small text, written one canonical way so its hash is its identity (`groupId`): the whole file's
hash and deal root, its length in bytes (how the original length is recovered once the padding is cut), `k`, `m`, the
piece length (always the file length divided by k, rounded up), and for every piece its hash and deal root. A record
that is not exactly right is refused whole, nothing is repaired or guessed. The uploader signs the record's hash. Signing
itself is not built here; the signed-list pattern of `video-list.ts` is the one to follow (open question 3).

**Data flow, upload.**

1. The browser cuts the file into k pieces and, adding them one at a time, builds the m parity pieces (memory: the
   m parity pieces and one source piece; `ParityEncoder`). Large files go through the slices mechanism, so memory stays
   bounded however long the video is.
2. Each piece's hash and deal root are worked out the same way a whole file's are today (`chunk-tree.ts`).
3. The group record is written and signed; a video's list names the group instead of the pack's own hash for the sizes
   kept this way. (Not built; see section 5.)
4. For each piece, one deal with one copy is opened and the piece is uploaded to the server that operators fetch
   from. Nothing is posted before every piece is uploaded and checked, as today.

**Data flow, watching.** The player reads the list, then the size's pack as ranges, exactly as today. When the operator
of a data piece does not answer, `readPlan` says which k pieces to fetch instead (data pieces first, then spares); the
reader checks each against its root, computes the missing data piece (`recoverFile`) and carries on. This is the slow
path and only runs when a data part is missing; the spares are never read otherwise.

**Largest supported.** k + m is at most 255 (the field has 256 elements; the code stops at 255 on purpose). A piece is
at most the largest file a deal accepts (1 TiB). Time to encode is k times m times the piece length; working out a
repair recipe is about k cubed steps (under 16 million). The model refuses calculations over 50 million steps and
searches at most 64 pieces.

## 4. Repair, and who pays

A part is lost when its operator misses a period, is evicted, or asks its stake back. The deal contract slashes that
operator and pays the penalty to **the person who opened that deal** (the uploader, a project or Creaton), as it does
today. The penalty is a multiple (at least 1) of that operator's price for the whole deal, so it is at least what a
replacement costs for the rest of the term. **The slashed stake of the lost part pays for its replacement.**

1. Anyone notices a missing part (the deal's seat is free).
2. `repairPlan` says which parts are lost and which k parts to read (data pieces first, because they are plain bytes).
3. The repairer reads those k parts, checking each against its root (a bad one is set aside), computes the lost part,
   checks the result against the lost part's root in the record and only then opens a new deal for it. The new deal has
   the same file name and the same root, so **the record does not change** and nothing that points to the group notices.
4. A repairer that is not the original payer needs a reason to do it: the same slash pays the payer, so the payer (or
   Creaton for a paid-up video) runs repairs, or pays a small fee from the slash. How is open question 4.

Repair should start before the group has used up its spare parts. `repairPlan` has a `minSpare` setting (repair when the spare
parts are at or below it, and by default after any loss) for that; the table in section 2 shows why waiting is expensive.

## 5. How a group would be recorded on chain later (not built)

Each part stays an ordinary deal. What would be added is **a group id** that ties the deals together: the hash of the
group record, written into each part's deal when it is opened. Then a viewer or repairer can ask the chain "which deals
belong to this group and which of them are alive", and the contract can later refuse to pay a deal for a part that
is not in its group's record. The prototype does not need this: the record is also in the video's signed list and
anyone can check a deal's file name and root against it.

## 6. Failure cases

- **An operator stores garbage or nothing.** Its part is checked every period by a randomly drawn slice and the slice's
  path to the part's root; garbage does not fit and the operator is slashed. A part that passes the proof but not a later
  full read is caught by the player (and the repairer) comparing the bytes with the part's hash.
- **An operator sends the wrong bytes when asked.** Every part read is checked against the record before it is
  used (`pieceFits`, `recoverFile` sets a bad part aside and uses another), so wrong bytes are never used to rebuild
  anything.
- **The uploader signs a record whose spare parts are wrong.** A repairer recomputing a part from good parts gets
  bytes that do not match the root, and gets `inconsistent-group`; nothing is posted or paid for them. Whole-file
  reads are unaffected, since the data parts are the file and the file's own hash is in the record. This is the
  uploader's mistake or attack, and it hurts only that upload; a viewer's player never reads spares unless a data part is missing.
- **Too many parts lost at once.** Fewer than k parts alive means the file cannot be rebuilt (`too-few-pieces`,
  state `lost`). That is the case the table prices.
- **One operator holds several parts of a group.** Then one failure loses several parts: an operator with 6 of 15 parts
  loses the file with its own loss chance, where it would need all 3 operators to do the same to 3 copies. The seat
  rules must give one operator, one cloud account and one place at most one part of a group, before the yearly tables
  can be quoted to anyone (open question 5).
- **Shared failures and mass exits.** A fall in the stake token's price could make many operators ask for their stake
  back together. That is a shared cause, and a group is hurt by it more than copies are (section 2, last table).
- **Nobody repairs.** A group nobody is paid to rebuild is less safe than plain copies (section 2). The mode should
  not be offered to people until repair is built and paid for (open question 4).
- **A group too small to be worth it.** The planner should refuse (section 1).

## 7. Why Reed-Solomon, and not random linear coding

Random linear network coding (rlnc) makes each stored piece a random mix of the file's parts. It is attractive because
anyone can make a new piece from any pieces they hold without coordinating. We chose against it:

- **Pollution.** Every stored piece is a different random mix, so no one can know the right bytes of a piece in advance.
  One bad piece, mixed into a decode or into new pieces, quietly ruins everything made from it. Making a piece checkable
  needs a homomorphic commitment (a signature or hash that stays valid when pieces are added together). Those need
  elliptic-curve work the contract cannot do cheaply, and the contract's check today is one hash tree.
- **Every Reed-Solomon piece is deterministic.** Given the file, piece number i has exactly one correct value. So the
  uploader can commit to every piece's root once, a repairer's result can be checked against the root before anything
  is paid, and the deal contract's existing chunk proofs work unchanged.
- **The data parts stay plain bytes.** Playback and range reads are unchanged. With random coding every piece is a mix
  and even a healthy read needs decoding.
- **Repair does not make new random pieces.** With Reed-Solomon, repair recreates the piece the group already names, so
  the record does not change.

What we give up: repair needs someone who holds k pieces (rlnc lets any holder of a few pieces produce a new piece), and
repair reads k pieces. Section 4 accepts that.

## 8. What we take from Codex and Logos, and what we leave

Codex (and the Logos storage network it feeds into) is the closest existing design: files are erasure coded, stored in
"slots" held by providers who put up collateral, a lost slot is repaired and the provider that lost it is slashed, with
validators who check proofs apart from the providers. This is from their public descriptions and was not re-read for
this note, so treat the details as ours to verify.

- **We take:** a slot per piece with collateral (our seat and its penalty); repair paid from the slashed collateral
  (section 4); the checkers separate from the storers (anyone can report a miss and is paid for it, the prover's part).
- **We leave:** zero-knowledge proofs of storage, the Poseidon hash they were built for, and libp2p networking. We
  already have a proof the chain checks in a few lines (a chunk and its path in a SHA-256 tree), Blossom over plain
  HTTP serves bytes, and none of the three buys us anything we need. We do not copy the design wholesale because we
  have a different stake token, a different payment (dollars, with CREATE as the stake) and an existing deal contract
  to keep.

## 9. Open questions

1. **Does the saving beat the overhead?** 15 deals instead of 3 means more agreements, more proofs per period and more
   gas for the person paying. Measure on the play network; find the smallest file size where groups pay off.
2. **Which group sizes to offer.** The model favours about 10 data parts. A fixed menu (for example 10+5, and 10+4 for
   cheaper) is simpler to explain than a free choice.
3. **How the uploader signs the record**, and where the record lives (in the video's signed list, or its own file the list names).
4. **Who runs repairs and what they earn.** The payer, Creaton's pot, or any watcher paid a share of the slash.
5. **Spreading parts over operators.** A required rule (not an option) that one operator, one cloud account and one
   place hold at most one part of a group, and how that can be checked. Section 2 gives the first numbers for shared
   failures; real clusters (one cloud region, one country) are not modelled.
6. **Repair traffic.** Reading k parts to rebuild one moves k times the data. Is it ok for operators to share repairs, and can a
   part be rebuilt in slices by the new operator itself as it fetches?
7. **Penalty size.** The penalty multiple must still cover a replacement late in a deal's term; check it with real prices.
8. **Moderation.** Taking a file down means denying the file's hash and every part's; the group record must be reachable
   from the file's hash.

## 10. What is built and tested

Everything in `packages/creaton-core/src/storage/erasure/` has Node tests beside it
(`node --experimental-strip-types --no-warnings --test src/storage/erasure/*.test.mjs` from
`packages/creaton-core`), with seeded random loops: encode, drop any m pieces, decode equals the original; any k-1
pieces fail with a clear error; odd lengths and padding; k = 1 and m = 0; a corrupted piece is caught by its root
before use; field arithmetic against a slow reference; the model against a closed form, against an exact
binomial and against a separate numeric integration of the same chain, and by properties (more spares, quicker repair or
a lower loss rate never make a file less safe), and the shared-event table against a hand-worked value and an exact sum. Each guard was broken on purpose to see a test fail.

**Built: keeping a file as pieces on the real storage network (core and scripts only).** Each piece is an ordinary deal of
one seat on the existing contract, so nothing in the contract changed. In core: `keep-pieces.ts` plans a shape (default 10
data and 5 spare pieces; a shape under 10 data pieces, a piece under one chunk, more than 64 pieces, no spare piece or a file
over 256 MiB is refused, unless `allowSmall` is given for trying it out), cuts the file, computes the spare pieces and writes the
group record (version 1, one canonical text, at most 64 KiB, read back strictly by `parseGroup`, its `groupId` is what
an uploader would sign), and gives each piece with the opening its deal is made with; `repairPieces` recomputes lost pieces from
any k good ones, checks each against the record's root and returns what to place, and places nothing; `holdersOfSeveral` names an
operator holding two pieces of one group. `read-pieces.ts` reads a file from any operators: at most 16 fetches at once (4 by
default) and never more than are still needed, every piece checked against the record before use (a lie is set aside, a piece that
does not come is skipped), data pieces first so a healthy group reads exactly k pieces and no spare, it stops at k good ones,
rebuilds and checks the whole file's hash and root, and a piece time, a read time and a size are bounded (a fetch that ran out of
time and ignores its signal still counts against the 16 until it ends, and an answer longer than a piece is refused on its length
before it is hashed); too few good pieces is the
named error `too-few-pieces`, running out of time `read-timeout`, never partial bytes. `auditPieces` tries every piece and names
the missing ones (no one has it, or the bytes are wrong) apart from the unreachable ones (an error or too slow: not known to be
lost); `piecesToRepair` takes two audits and keeps the missing pieces and those neither audit could reach, so one bad moment is
not paid for as a loss. In scripts: `scripts/storage-loop.sh` has a new run, `scripts/storage-loop-pieces.mjs` (on its own network, with
`ONLY=pieces` it runs alone), that keeps a file as k + m pieces on k + m separate operators (the program people run), has every one
prove its piece, reads the file back, loses m operators (stopped, or the stored piece changed on disk) and reads it again, loses one
more and shows `too-few-pieces`, then audits twice, recomputes the m lost pieces, opens new deals on m new operators and reads again;
the record does not change. **Not built:** the web app does not use it (video playback, the post box and the keep-a-video screen
are unchanged); whole-copy deals are unchanged and are still the default and the only way the app keeps a file; operators do not
serve reads (the loop puts a small server over each operator's folder in their place); the group id is not yet written into the
deals (section 5) nor signed (open question 3); nothing spreads pieces over operators except the loop's own choice, and the
check `holdersOfSeveral` does not know about cloud accounts or places (open question 5); the old deals of operators that were
lost are not slashed in this run; and **who pays for repairs is still open** (open question 4): the loop's payer pays.
