# contracts/stake

Stake for Creaton's networks, in CREATE: the backer Shares of Creaton's own pot. The design and its reasons are in
[`docs/next-version/CREATE-STAKING.md`](../../docs/next-version/CREATE-STAKING.md). Test network first; nothing here is
deployed or audited, and nothing here is legal advice.

A separate Foundry project beside `contracts/pot`, with the same compiler and settings. `lib` is a link to `../lib`
(forge-std and OpenZeppelin 5). The tests build the real pot from `../pot/src` (and its test harness from `../pot/test`),
so staked CREATE is a real pot Share and a slash is paid out by a real take-out.

## What each contract does, in plain words

| File | What it does |
|---|---|
| `src/CreateStake.sol` | One network's stake. Anyone stakes at least the minimum and becomes an operator; weight is live stake. There is no operator list and no owner. Asking stake back drops its weight at once and starts a wait; during the wait it can still be slashed, so a cheat cannot run before it is proved. Only the network's checking contract (`slasher`) slashes: live stake first, then stake in its wait, never more than both. A slash that leaves less than the minimum live puts the rest into the wait. Slashed CREATE goes to the payout, never back to the operator and never burned in place. |
| `src/SlashPayout.sol` | Made by its stake contract at deployment. Each slash is written down with whom it harmed, what they are owed and who proved it. Anyone pays a record out: its CREATE is taken out of Creaton's pot (an ordinary take-out, so nobody else's slice moves), the harmed are paid up to what they are owed and the prover a set part of the take-out, and the rest stays as a reserve. A network chooses at deployment what the reserve is for: it tops up later harmed whose own slash falls short (the harmed are then paid first, the prover from what is left), or (the storage network) it never does: the prover's part comes out of the take-out first, the harmed get the rest up to what they are owed, at what CREATE pays at the pay-out, and anyone can send what is kept on to Creaton's pot, where it lifts every Share. A pay-out the pot cannot make right now undoes itself and can be retried. An exit note written while tasks hold money aside can be claimed on the pot for the payout and joins the reserve. |
| `src/StorageNetwork.sol` | The storage network's checker, and the only slasher of the stake it makes for itself. Someone pays dollars up front to have a file of at most 2^40 bytes (`MAX_SIZE`, 1 TiB) kept by a number of operators for a number of periods (a deal). The deal keeps one root made from the file's hash tree and its length, so an operator that builds the same root from the file knows the deal can be proven. An operator takes a seat only while its live stake, at what CREATE pays if taken out now, covers the penalty of every seat it holds, and is at least the CREATE all its seats set aside. Each period a seat shows one chunk of the file, drawn from a seed nobody knew before the period began, with its path in the file's hash tree; a good proof pays that period's price, less the part that goes to Creaton's pot. A seat that lets a period pass is slashed its penalty for the payer, whoever reports it gets the prover's part, and the seat is free again; the payer is owed the whole penalty, paid from that slash when it is paid out. Each seat sets aside the CREATE its penalty came to when it was taken, and a slash never takes more than that, so the CREATE behind an operator's other seats stays behind them. A seat that proves its deal's last period leaves with that proof. An operator whose live stake drops below the CREATE its seats set aside (it asked stake back, or a slash left it under the stake's minimum) is evicted the same way, at once, while what it asked back is still in its wait and can be slashed; a change in what CREATE is worth, up or down, never evicts anyone. A file Creaton's moderation takes down stops its deals for good and refunds what is left, and anyone can clear its seats. Closing a deal refunds every period nobody proved. |
| `src/Interfaces.sol` | The part of the pot's Treasury these contracts use, and the payout's `record`. |

## Run it

From `contracts/stake`, with the Foundry binaries on `PATH`:

```bash
forge build --sizes
forge test                                        # 101 tests: unit, fuzz (1,000 runs) and invariants (256 runs x 200 steps)
forge test --match-path test/StakeInvariants.t.sol
forge test --match-contract StorageNetwork        # the storage network: unit, fuzz and invariants
```

### On a local chain

`scripts/storage-loop.sh`, from the repository root, runs the storage network end to end on anvil with the real
bytecode and the shared package's code (`packages/creaton-core/src/storage` and `src/pot`) for every decision and every
call:

```bash
bash scripts/storage-loop.sh       # needs anvil, cast, forge (FOUNDRY_BIN, PATH or ~/.foundry/bin), node, jq, python3
```

It deploys the play dollar and the Launcher with `contracts/pot/script/DeployPot.s.sol`, launches Creaton's own pot (its
Shares are CREATE) and backs it, and deploys the network for that pot with `script/DeployStorage.s.sol` (a period of 60
seconds, a wait of 150), after checking that the script refuses, and sends nothing for, a period too big for its field
and a wait that is not longer than two periods. Then `scripts/storage-loop.mjs` plays it out: a payer builds a small
made-up video and opens one deal per file with two seats; two operators stake CREATE, fetch the files from a local
folder, check them with `fileFitsDeal` and take seats; both refuse a deal whose length is not its file's, and the
network and the package both refuse a deal longer than `MAX_SIZE`; one operator asks back stake its seats set aside,
the watcher's plan would evict it, its own plan stakes the difference back first and the eviction is then refused;
they prove period after period while the chain's clock is moved forward; one stops proving, a watcher reports each miss, the claims
are paid out and the payer gets its penalties; the other proves to the last period, which leaves its seats, asks its
stake back and withdraws it after the wait; the deals are closed and the payer gets back what was not spent; the fees go
to the pot. Each step prints the figures read from the chain and checks them (pay per proof, the pot's fee, the payer's
penalties and refunds, the stake back in full); the first that is wrong stops the run with exit 1. It stops its own
anvil when it ends, and writes nothing outside git-ignored folders and a temporary folder.

`script/DeployStorage.s.sol` on its own: `TREASURY=<Creaton's pot> forge script script/DeployStorage.s.sol --rpc-url
<url> --broadcast --private-key <key>`; the other settings and their defaults are at the top of the script. It prints
the addresses as one line of JSON and writes no file.

## Where each kind of test lives

| Kind | Files |
|---|---|
| Staking, asking back, the wait, slashing | `test/CreateStake.t.sol` |
| Pay-outs through the real pot: the order, the reserve, retries, exit notes, other holders untouched | `test/SlashPayout.t.sol` |
| Random amounts through the two splits | `test/StakeFuzz.t.sol` |
| Any sequence of steps by four operators | `test/StakeInvariants.t.sol` with `test/helpers/StakeHandler.sol` |
| Storage deals, seats, proofs, misses, evictions, takedowns, refunds, fees into the pot | `test/StorageNetwork.t.sol` |
| Random files through the hash tree; a random deal's dollars adding up | `test/StorageNetworkFuzz.t.sol` |
| Any sequence of storage steps by three operators, a payer and a watcher, while a Share changes in value | `test/StorageNetworkInvariants.t.sol` with `test/helpers/NetworkHandler.sol` |
| The hash tree over a file's chunks, as a client must build it | `test/helpers/ChunkTree.sol` |

The guards were checked by breaking them one at a time (no wait before withdrawing; a slash that cannot reach stake in
its wait; a pay-out that burns in place; no minimum on a partial ask back): each made at least one test fail.

The storage network's guards were checked the same way, 28 of them one at a time (no stake needed for a seat; a period
paid twice; a chunk not checked; a proof by a stranger; a miss called while the period still runs; an eviction without
cause; a close before the end; a takedown that restarts; a penalty topped up from the reserve; and the rest). 26 failed
a test at once. Two did not (a chunk of the wrong length, and a proof after the deal's last period); each now has a
test that fails without its guard.

A review then found three ways to lose money that the tests had not covered, and each is fixed with tests that fail
without the fix: a seat that had proven every period could still be evicted and slashed; an operator whose stake only
lost value could be evicted when any of its stake was in its wait; and a deal could name a length that did not belong
to its root. The invariant steps were also reaching less than they claimed (takedowns never happened, proofs rarely
did); they now prove whole deals, take files down and clear seats, and one test fails if any kind of step stops
reaching the contract.

The guards of that fix were broken one at a time too, 33 of them. 31 failed a test at once. Two did not (the CREATE a
seat sets aside rounded down instead of up, and an eviction of stake exactly equal to what the seats set aside); one
test now fails without either.

A second review, of the fix, found that an operator could still take the CREATE behind a real payer's seat through a
seat on a deal of its own once CREATE had fallen, because a slash was sized at today's value and could reach all of
the operator's stake. A slash is now limited to what its seat set aside. The same review found the invariant steps
could not withdraw (the wait was never reached) and that a refused step could leave the next steps doing nothing;
both are fixed, and the test of the steps now covers withdrawals and sweeping the payout as well.

A third review found two ways a payer could still be paid short. After CREATE rose, an operator could ask back
CREATE its seats set aside and nobody could evict it while that stake was in its wait (it still covered its penalties
in dollars); once it was withdrawn, the first seat slashed took the CREATE another seat had counted on, through a deal
of the operator's own if it liked. An operator is now evictable whenever its live stake is below what its seats set
aside, whatever CREATE is worth. And when a slash fell short at the moment it was made, what the payer was owed was
written down for good, so if CREATE recovered before the pay-out the rest of that seat's own slash went to the pot; the
payer is now owed the whole penalty and is paid what its slash brings at the pay-out, less the prover's part. The same
review found tests that did not bind what they claimed: the invariant on the CREATE set aside passed with the slash
limit removed (an operator stayed exempt once it had asked anything back), the test of the steps left out six of
them, a slash made by closing a deal, an eviction on a stopped deal, a slash after a rise, the sweep being counted by
the pot and several event fields were not checked. Each now has a test that fails without its guard, and the test of
the steps calls every step that reaches the contracts. The guards of this fix were then broken one at a time (15 in
the contracts, the handler's old prank, and each of the handler's 22 steps made to do nothing): each made a test fail.

A fourth review found that a deal could name a length of 2^60 bytes for one dollar unit, and that a client reading
lengths and chunk indexes as plain numbers then stopped at that deal, so every honest operator and watcher stopped with
it. A deal now names at most 2^40 bytes (`MAX_SIZE`, 1 TiB), and the client's walk over deals (`walkDeals`) lists and
skips a deal it cannot read instead of stopping. A test fails without each. The same review found the sentence here on
when a payer is paid short gave the wrong condition; it now says what the code does, and two tests pin it.

## What the storage network does not do

- It does not prove the file is served, or served quickly.
- It does not prove that each seat keeps its own copy, or that the bytes were kept between proofs. A proof shows the
  operator could produce one chunk during the period, and the same chunk and path are good for every seat. Eight seats
  held by one person with one copy all get paid. What stands behind a seat is its penalty.
- Whoever makes the first call of a period picks the block its seed comes from. An operator missing part of a file has
  some room to wait for a kinder draw unless someone else makes that call first (`poke`, anyone).
- A payer can open a deal for a root that is not the file's. An operator must fetch the file, check its sha256 is the
  deal's file name and check that the root it builds from the file, length included, is the deal's root (`fileRoot`
  in `packages/creaton-core/src/storage/chunk-tree.ts`) before taking the seat, or it will be slashed for a proof
  nobody can make.
- A penalty is paid from the slash of its own seat and nothing else, at what CREATE pays when it is paid out, and that
  slash is never more than the CREATE the seat set aside when it was taken, however much more the operator has staked.
  A slash is sized at what CREATE pays at the slash, held to what the seat set aside, and paid at what CREATE pays at
  the pay-out. So the payer gets the whole penalty only if CREATE pays at least as much at the pay-out as it did at
  the slash and when the seat was taken; otherwise it gets what the slash brings less the prover's part. A rise before
  the slash and a smaller fall after it leaves the payer short even though CREATE is worth more than when the seat was
  taken. Paying a claim out right after the slash (anyone can) closes the gap between those two prices.
- Nothing evicts by itself. An operator that asks back CREATE its seats set aside can be evicted at once, by anyone,
  for as long as that stake is in its wait. If nobody does, it can withdraw that CREATE, and its seats then have less
  behind them than they set aside: the first seat slashed takes what is left.
- When tasks hold part of the pot aside, a slash pays partly in an exit note. That note's dollars come later and go
  to Creaton's pot, also when the payer of that slash was paid short.
- A slash that leaves an operator under the stake's minimum takes away all its weight (the rest goes into its wait),
  and its other seats can then be evicted. An operator should keep more than the minimum beyond its largest seat. The
  operator's plan (`operator-plan.ts`) marks a seat it would take without that margin as thin, and whenever live stake
  is below what the seats it keeps set aside, its first action is to stake the difference (at least up to the
  minimum).
- An operator whose CREATE only lost value keeps its seats; it just cannot take new ones. One whose CREATE rose cannot
  take out the CREATE its seats set aside without becoming evictable: it can ask back only what is above that.
- A seat on a deal that was stopped by a takedown still counts against its operator until someone clears it
  (`release`, anyone, or `close`). An operator should clear it before asking that stake back.

## Not built yet

- The software an operator runs (fetch, check, take a seat, prove every period) and the watcher that reports misses.
  What they decide is built as shared code (`packages/creaton-core/src/storage/operator-plan.ts`, with the calls and
  reads beside it), and `scripts/storage-loop.sh` drives it through one scripted run on a local chain; a program
  that runs on its own for an operator or a watcher, with its own keys and a real file server, is not.
- Slashing an operator that keeps serving a file that was taken down.
- A cap on any one operator's share of the network's seats or stake.
- A different encoding of the file for each operator, which is what it takes to prove separate copies.
- Stored video on top of deals, and live video (`docs/next-version/CREATE-STAKING.md`, section 8.2).
