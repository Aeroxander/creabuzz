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
| `src/SlashPayout.sol` | Made by its stake contract at deployment. Each slash is written down with whom it harmed, what they are owed and who proved it. Anyone pays a record out: its CREATE is taken out of Creaton's pot (an ordinary take-out, so nobody else's slice moves), the harmed are paid first up to what they are owed, then the prover a set part of the take-out, and the rest stays as a reserve that tops up later harmed. A pay-out the pot cannot make right now undoes itself and can be retried. An exit note written while tasks hold money aside can be claimed on the pot for the payout and joins the reserve. |
| `src/Interfaces.sol` | The part of the pot's Treasury these contracts use, and the payout's `record`. |

## Run it

From `contracts/stake`, with the Foundry binaries on `PATH`:

```bash
forge build --sizes
forge test                                        # unit, fuzz (1,000 runs) and invariants (256 runs x 200 steps)
forge test --match-path test/StakeInvariants.t.sol
```

## Where each kind of test lives

| Kind | Files |
|---|---|
| Staking, asking back, the wait, slashing | `test/CreateStake.t.sol` |
| Pay-outs through the real pot: the order, the reserve, retries, exit notes, other holders untouched | `test/SlashPayout.t.sol` |
| Random amounts through the two splits | `test/StakeFuzz.t.sol` |
| Any sequence of steps by four operators | `test/StakeInvariants.t.sol` with `test/helpers/StakeHandler.sol` |

The guards were checked by breaking them one at a time (no wait before withdrawing; a slash that cannot reach stake in
its wait; a pay-out that burns in place; no minimum on a partial ask back): each made at least one test fail.

## Not built yet

- The network's checking contract (the `slasher`): spot checks of stored files, signed by operators.
- A cap on any one operator's share of a network's stake, and the rule that a network never holds more value at risk
  than its stake. Both belong to the network contract.
- Rewards. Operators are paid in dollars from storage fees by the network contract, not by these contracts.
