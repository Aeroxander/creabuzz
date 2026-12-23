# Game tokens: the v1 launch campaign

Status: the v1 shape, the pure launch-campaign state machine, the fixed-supply `$GAME` token and the controller around
the state machine are in place. No real CCA factory adapter, relay record, app screen or deployment is wired yet.

## The three instruments

| Instrument | Job | Exit |
|---|---|---|
| Pot Shares | Backer ownership of the game project: the floor. | Take out at pot value any day, no vote. |
| `$GAME` | The game's own token: the float and the price of items. No claim on the pot. | Trade on the `$GAME` / CREATE pool. |
| `$CREATE` | Platform reserve and the quote asset for every `$GAME` pool. | Platform market, once one exists. |

The pot is for raising and backing the project. `$GAME` is for the game's economy and upside. Keep the two claims
separate: spending `$GAME` on an item does not spend a backer's pot share, and a failed token does not touch the floor.

**v1 excludes Mosh and Doppler.** Mosh is a Bundle launch with locked agent capital, not a generic liquidity vault; it
can be a later small sleeve for a few games. Doppler launches a new token through a price-discovery auction; it is not
needed while the game token is offered in CCA rounds. [Doppler](https://docs.doppler.lol) can be revisited for CREATE's
own sale or a flagship launch.

## A game does not need a token to launch

A game is published and playable with no token and no sale. A maker may open a token launch when they want one.
If the game has no users, a round simply fails and refunds its bidders; the game is not paused, and it can try again.

If an unlaunched game wants paid items before it has a token, price them in CREATE. Items switch to `$GAME` when the
token's pool is live.

## The weekly CCA campaign

One round is one Uniswap Continuous Clearing Auction over the same `$GAME` token, quoting CREATE. There is a new CCA
each round; the round's terms stay the same.

- **Tranche:** a fixed small slice of `$GAME` per round (for example 2% of supply), from a fixed sale budget.
- **Soft cap:** CCA's `requiredCurrencyRaised`, in CREATE. It is a demand threshold, not the project's raise; the pot
  does the raising. Keep it low enough that a handful of genuine bidders can clear it.
- **Window:** `roundBlocks` on the target chain (about one week). CCA uses block numbers, not timestamps, so the
  controller works out the blocks per chain.
- **Claim delay:** `claimDelayBlocks` after `endBlock`; CCA's `claimBlock` is `endBlock + claimDelayBlocks`.
- **A failed round refunds every bid** and returns the unsold tokens to the campaign. The next round offers the same
  tranche at the same soft cap and starts after the previous `endBlock`. The controller must have swept the previous
  auction's unsold tokens before opening it.
- **A round that reaches the soft cap graduates.** No further round is opened. The proceeds and sold tokens seed the
  `$GAME` / CREATE Uniswap v4 pool; the CREATE facility may add protocol-owned liquidity to deepen it. The campaign
  ends in `pool_live`.
- **After `maxRounds` failed rounds the campaign is `exhausted`.** The game keeps running; a later launch is a new
  campaign with fresh terms and a fresh tranche.

The game and its maker can cancel before a round opens, or after a failed round; an open auction or a graduated
campaign cannot be cancelled by this state machine.

## States

| Phase | Meaning | May open a round? |
|---|---|---|
| `draft` | Campaign exists; no CCA deployed. | Yes |
| `round_open` | The current CCA is deployed and funded. | No, settle it first |
| `round_failed` | The round finalized below the soft cap; bids refundable; tokens returned. | Yes (after the previous round's end block) |
| `exhausted` | All `maxRounds` attempts failed. | No |
| `graduated` | A round reached its soft cap; the pool is not recorded live yet. | No |
| `pool_live` | The graduated auction's pool is live. Terminal, successful. | No |
| `cancelled` | Stopped before an auction could start, or after a failed round. | No |

The actions are `createGameTokenLaunch`, `planNextRound`, `openRound`, `settleRound`, `markPoolLive` and `cancelLaunch`.
Each accepted action returns a new campaign; the old object is untouched.

### What the state machine refuses

- **A read before finalization.** `settleRound` with `finalized: false` changes nothing, so a stale read cannot turn an
  open auction into a retry. The caller must have checkpointed the auction's end block before calling it finalized.
- **A settlement for the wrong round.** The CCA address is fixed when the round opens; an old round's read cannot
  settle a later one.
- **Contradictory facts.** CCA's `isGraduated()` and `currencyRaised >= requiredCurrencyRaised` must agree; a mismatch
  is refused rather than written into the campaign.
- **A round that starts before the previous one ends, a second round while one is open, any round after graduation,
  exhaustion or cancellation, or a pool before graduation.**

## CREATE as the reserve

The protocol's role after a round graduates is to provide `$GAME` / CREATE liquidity from its own reserve, not to hand
CREATE to the team. The auction sets the first price; the facility adds depth and earns swap fees. Before graduation
the facility need not spend anything.

The CREATE facility still needs its own contract and policy: a fixed reserve or a capped issuance rule, a per-game
cap, who owns the LP, the fee split and the wind-down path. That is the next decision after the campaign state machine.
The same applies to where the first CREATE price and on-ramp come from; until then, use play dollars on testnet.

## What is built

- **`GameToken`** (`contracts/pot/src/GameToken.sol`): a plain fixed-supply ERC-20, minted once to a holder at
  construction; no owner, no later mint, no pause. It is the `$GAME` token, separate from pot Shares and from `$CREATE`.
  Supply/vesting splits are the launch campaign's concern, not this contract's. 4 Foundry tests; deploy script
  `script/DeployGameToken.s.sol`.
- **A real CCA round on a local chain** (`scripts/local-game-token-round.mjs`): deploys `GameToken`, the real CCA
  factory (zero protocol-fee controller) and `ContinuousClearingAuction` with native ETH on a throwaway Anvil; drives
  `advanceLaunch` through the real chain: round 1 bids 0.5 ETH against a 1 ETH soft cap → failed, unsold swept; round 2
  bids 1.2 ETH → graduated, currency + unsold tokens swept, pool marked. The adapter's `seedPool` is only a marker
  (the auction address) — a real `$GAME`/CREATE v4 pool and the CREATE facility remain the next build.
- **The launch controller** (`packages/creaton-core/src/game-token/launch-controller.ts`): `advanceLaunch(campaign,
  chain)` does the next safe step around the state machine — plans, deploys and funds the CCA and opens the round;
  waits until the auction is finalized; settles a failed round and sweeps its unsold tokens; settles a graduated round,
  seeds the pool and marks it live; resumes a seeding retry from `graduated`. The chain is a small `LaunchChain`
  adapter (block number, deploy/fund CCA, read facts, sweep, seed). 5 tests exercise open → wait → fail → sweep →
  retry → graduate → pool live, exhaustion and stale-fact refusal.
- **The state machine** (`launch-campaign.ts`) and its tests, unchanged.

## Not built yet

- the production `LaunchChain` adapter for the target chain (and a real v4 pool / CREATE facility in `seedPool`); the
  local round proves the CCA factory, funding, native-ETH bids, checkpoint, sweeps and controller against real CCA
- supply/vesting/team terms for `$GAME` (the contract only fixes the mint-once supply)
- the CREATE facility contract and its fee/reserve policy
- the relay record and app screens for a campaign, `$GAME` balances and item purchases
- the item catalogue's `$GAME` sink; item prices stay in ETH until a pool is live
- the Liquidity Launcher wiring for `$GAME` / CREATE

The next build step is the production `LaunchChain` adapter (target-chain factory, funding and real pool seeding) and
then the CREATE facility.

Try the local round after building artifacts (`just pot-build` and root `forge build`):

```bash
just game-token-round
```

Tests: `just game-token-test` (4 `GameToken` tests) and
`node --test packages/creaton-core/src/game-token/launch-controller.test.mjs` (5 controller tests; the existing
`launch-campaign.test.mjs` stays green).
