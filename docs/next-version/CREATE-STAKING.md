# CREATE staking: securing Creaton's networks with Creaton's own Shares

Status: a design note. The staking contract and its payout (section 9, step 1) are built in
[`contracts/stake`](../../contracts/stake/README.md), tested, not deployed and not audited; nothing else is built. Written
8 December 2026 on branch `lite-plus` from a product conversation with the owner, and revised the same day when storage
became Creaton's own network. Test network first. Not legal or tax advice; **COUNSEL** marks a question for a lawyer.

Marks: **decided** = the owner chose it. **proposed** = my recommendation; the owner may change it. **open** = not
settled. No number below was measured or simulated.

## 1. What is decided

1. **CREATE is two things at once (decided).** It is Creaton's own pot Shares (Creaton is project zero on its own
   launcher, as in [NEXT-VERSION-PLAN.md](../NEXT-VERSION-PLAN.md) section 4), and it is the token staked to run
   Creaton's networks. Storage is the first network; others may follow.
2. **No proof of authority (decided).** No owner-picked operator list, not even at the start. Anyone with enough staked
   CREATE may operate, and stake is what is at risk if they cheat.
3. **No chain of our own (decided).** Networks run on an existing EVM network. Off-chain work and its checks run on an
   operator framework (WAVS, by Layer Labs, is the candidate), and stake, rewards and slashing live in contracts.
4. **Staking contract: our own, or Symbiotic (decided as the two options).** See section 4 for the choice.
5. **Storage is Creaton's own network (decided).** Not a separate project on the launchpad: Creaton itself is its
   biggest user (video in the social feed), so it runs under Creaton, and its fees go to Creaton's pot.

## 2. Why our own Shares can secure a network without an operator list

New CREATE is only made by paying dollars into Creaton's pot (`Treasury.join`), and every CREATE can be taken out for its
slice of that pot. So stake is never free to print: an attacker has to pay real dollars for it, and slashing destroys
real value. That is what lets us skip proof of authority.

The limit is stated plainly: **a network is only as secure as the dollars behind the CREATE staked on it**, and early on
Creaton's pot is small.

**Rule (proposed):** a network never holds more value at risk than the CREATE staked behind it, valued at its take-out
value. Each network contract checks this before it accepts more work (for storage: more paid files).

## 3. How it works

| Step | What happens |
|---|---|
| Get CREATE | Join Creaton's pot (the 2% platform fee applies), or receive CREATE from someone who has it. Only backer Shares count; Creaton's Team Shares are a separate token and are never stake |
| Stake | Lock CREATE in the staking contract for one network, above a minimum (open: the minimum) |
| Operate | Run the network's operator software. Each job's result is signed by enough operators, weighted by stake, and checked on chain |
| Earn | Operators who did the work are rewarded (section 5) |
| Get slashed | A check that fails (for storage: a file an operator promised to hold cannot be fetched, or its hash is wrong) takes part of that operator's stake (section 6) |
| Unstake | Ask to leave; the CREATE stays locked for a waiting period, then is free to take out of Creaton's pot like any other |

**The waiting period on unstaking (proposed: longer than the time to catch and slash a cheat).** Otherwise an operator
cheats, unstakes, takes out and is gone. This is the one place where "take out any day" does not hold, and the page must
say so: "Staked CREATE can be taken out N days after you unstake." (open: N per network.)

## 4. Our own staking contract or Symbiotic

| | Our own contract | Symbiotic |
|---|---|---|
| Collateral | CREATE | Any ERC-20 in a vault; our Share token is a plain ERC-20 with no hooks, so it fits (read in the docs, 8 December 2026) |
| Networks | Any EVM network, including the test network | Ethereum mainnet only in its address list; no test network or layer 2 listed |
| Who may run it | Us | A network's adapter must be whitelisted by Symbiotic |
| Rewards | Only to operators who worked (section 5) | Paid into the vault, so every depositor earns, working or not |
| Audit | New money code; needs its own audit | Many audits listed and a $500,000 bug bounty |

**Proposed:** our own contract for the pilot. Revisit Symbiotic if CREATE moves to Ethereum mainnet and we want its
audited slashing, and only with depositor rewards limited to operators (a depositor whitelist, if that holds up).

## 5. Rewards

**Proposed:** only operators who did the work earn, and there is no delegation at first.

- The legal line reads: "No dividends or revenue share, ever, unless they contribute and earn one." Running a network is
  contributing, so an operator may earn. A holder who only lends stake to an operator and earns from it is the clearest
  case of passive yield. **COUNSEL:** does a fee-paid operator reward fit the line?
- What operators earn (proposed): dollars, from the fees for the work they did, paid by the network's own contract.
  New CREATE cannot be printed (it is made only by joining the pot), so rewards in CREATE would have to be bought first.
  What is left of each fee after the operators goes to Creaton's pot, since storage is Creaton's own network.
- Fees into Creaton's pot raise every CREATE holder's take-out value. That is the funding review's revenue question,
  now at the centre of CREATE. **COUNSEL** before real money.
- A later network that is not Creaton's own could launch as its own project and pay operators in its own Shares, and a
  market between its Shares and CREATE is possible then. Neither is needed for storage.

## 6. Where slashed CREATE goes

Our Share token can only be burned by the Treasury during a take-out, so slashing has to move tokens somewhere.

- **Built (`contracts/stake/src/SlashPayout.sol`):** slashed CREATE goes to a payout contract with a record of whom it
  harmed, what they are owed and who proved it. Anyone pays a record out: the CREATE is taken out of Creaton's pot like
  any take-out, the harmed are paid first up to what they are owed, then the prover a set part (10% in the tests), and
  the rest stays as a reserve that tops up later harmed whose own slash falls short. A pay-out the pot cannot make right
  now undoes itself and can be retried. The tests check that no other holder's slice moves beyond the pot's rounding
  dust.
- **Rejected:** sending slashed CREATE to a dead address. The dollars behind it would stay in Creaton's pot and raise
  every other holder's take-out value, which is close to a revenue share, and it rewards holders for operators failing.

## 7. Things to know before building

- **Stake loses backing slowly.** Creaton's daily allowance draws from its own pot, so each CREATE is backed by a little
  less over time unless fee income comes in. Operators must be told.
- **Staking funds Creaton.** Joining to get stake puts dollars into Creaton's pot, which Creaton's team can draw within
  the pot's limits. That is honest only if it is said on the staking page.
- **The security budget is Creaton's pot.** A rich attacker can join, stake and outweigh everyone else. Open: a cap on
  any one operator's share of a network's stake.
- **COUNSEL:** a token that is both a project's Shares and stake earning work fees is the classic grey zone. No real
  money until a lawyer has read sections 2, 5 and 6.

## 8. The first network: storage (paid Blossom mirrors), Creaton's own

- Operators run Blossom servers (the file storage our server already speaks) and are paid to keep files.
- **Who pays for free uploads (open, a product decision).** If posting a video costs the person nothing, Creaton pays
  the operators. Creaton's own pot lets money out only through its daily allowance and announced tasks, so either the
  storage bill fits inside the allowance, uploads have a price, or each person gets a free quota and pays above it.
- **Taking things down (proposed: in the network's rules from day one).** Paid operators hold whatever is uploaded,
  illegal video included. The network keeps a deny list operators must honour, a file removed by moderation is deleted
  everywhere, and an operator that keeps serving a listed file is slashed like any other fault. This connects to the
  existing moderation dashboard and [VISION_MODERATION.md](../../VISION_MODERATION.md).
- A spot check fetches a file and hashes it. The hash is the same for every operator, so operators can agree on the
  result exactly, which is the kind of job WAVS is built for. Which file to check comes from a block hash, so it is
  random but the same for everyone.
- Proving that an operator still holds a file it is not serving right now (proof of storage, not only of retrieval)
  needs chunk challenges; that is the research piece.
- Creaton is the first customer: project pictures and files outlive our own server.
- Starting code: Pinception (github.com/wesfloyd/pinception, an archived proof of concept for IPFS pinning on
  EigenLayer), rebuilt on Blossom, WAVS and CREATE as Creaton's storage network rather than as a separate project.
  **Open:** ask its author to take part, or fork it with credit after checking its licence.
- Before the network, as cheap insurance: copy every file on our server to a second Blossom server, and measure real
  video volume and cost, so the network's prices start from numbers.

## 9. Build order (proposed)

1. **Built:** the staking contract and its payout (`contracts/stake`): stake, unstake with a wait, weight per operator,
   slashing with the payout order of section 6. 36 unit, fuzz and invariant tests against the real pot; each guard was
   broken on purpose and a test caught it.
2. Storage spot-check component and the contract that accepts signed results and pays or slashes.
3. Creaton's own pot launched as project zero, so CREATE exists on the test network.
4. A small public test with outside operators; then an audit; then counsel; only then real money.
