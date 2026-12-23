# Game tokens: presale, CCA rounds and the pool

Status: the fixed-price presale contract, the presale/CCA launch gate, the pure launch-campaign state machine, the
fixed-supply `$GAME` token and the controller around the state machine are in place. No target-chain factory adapter,
relay record, app sale screen or live deployment is wired yet.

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

Before a token exists, items can be priced in CREATE. From the presale onward, items can be priced in `$GAME` so the
presale token is usable immediately rather than only after a pool exists. `GameItems` now supports one ERC-20 payment
token per item (`setItemWithToken` / `buyWithToken`), and the item SDK/shelf build an exact approval + purchase for
token-priced items (see docs/game-items.md).

## The fixed-price presale

One sale per campaign, before any CCA. It exists to give the game a real early price and let buyers use the token
before price discovery.

- **Price:** the creator sets a price per **whole `$GAME` token** in `currency` base units (CREATE, or another ERC-20
  such as USDC — the contract is generic). There is no global “1 CREATE = 1 GAME” rule. The frontend displays the
  launch config; the contract is the source of truth for what a buyer pays.
- **Custom and editable:** the owner (the creator/operator) can call `setPrice` while the sale is open and not sold out.
  The new price applies to new purchases only; earlier purchases keep the price they paid and every purchase emits it.
  A zero price is refused. The price is read from the contract, not trusted from the frontend.
- **Immediate tokens, no refunds:** `buy(amount)` transfers `$GAME` to the buyer in the same transaction; the buyer can
  spend it right away. There is no escrow and no refund path.
- **Cap and close:** the creator sets a cap in `$GAME` base units. Reaching the cap closes the sale automatically. The
  owner may also `close` it early; sold tokens stay with buyers and unsold tokens can be swept back after close.
- **Cost rounding:** cost is `ceil(amount * price / 10**tokenDecimals)`, so a dust-sized purchase always costs at least
  one currency base unit. `quote(amount)` returns the same cost the contract uses.
- **Funding:** the owner approves the presale and calls `fund()` to move the `$GAME` allocation into it; funding tops
  up only the unsold allocation.
- **Proceeds:** paid directly to the configured `proceedsRecipient` (the game's launch/treasury address).

The contract is `contracts/pot/src/GameTokenPresale.sol`; deploy with `script/DeployGameTokenPresale.s.sol`, then
`fund()`. It does not refund, does not hold proceeds, and cannot mint `$GAME` — the token is fixed-supply and minted
once to its holder at construction.

**Game page card.** A package can add an optional `token` block (`address`, `presale`, `pack`, `symbol`,
`paymentSymbol`, `paymentDecimals`). The game page then shows an **Early sale** card whose price, sold count, currency
and closed state are read live from the presale contract through the public `VITE_CREATON_ITEM_RPC_URL`. Buy sends
exact `approve(currency, presale, cost)` + `buy(pack)` through the passkey/wallet sender; tokens arrive at once.
`formatTokenPrice`/`presaleBuyCalls` are also available for a builder's own sale UI. The contract, not the manifest or
frontend, is the authority for what a buyer pays.

## CCA starts only once the presale is sold out

`presalePrice` is the floor for price discovery, with a configurable spread:

- **`ccaFloor = presalePrice × (1 + spreadBps)`**, default **10%** (`1000` bps), max 50% (`5000` bps).
- The CCA cannot open while the presale is open, and a presale closed **without selling out** does not open it either.
  The campaign waits in `presale_open` until the presale's `sold == cap`; the controller then moves the campaign to
  `draft` and opens round 1 with the computed Q96 floor.
- The state machine refuses to plan a presale-gated round without a positive floor; the adapter receives the floor in
  `plan.floorPriceQ96`.
- In Q96 terms: `ceil(ceil(price × (1 + spread)) × 2**96 / 10**tokenDecimals)`. The same nominal price the presale
  quoted is the CCA's floor.

The sale is therefore **presale → CCA → pool**:

1. **Presale open** — fixed price, custom by creator, tokens delivered immediately. Sale runs until sold out (or the
   creator closes it; a closed-unsold presale cannot start the CCA).
2. **CCA rounds** — one tranche per round, quoting CREATE, floor set from the presale price + spread.
3. **Graduation** — the first round that reaches its soft cap graduates; the pool is seeded through the standard
   Liquidity Launcher/LBP path.

## The CCA campaign

One round is one Uniswap Continuous Clearing Auction over `$GAME`, quoting CREATE. There is a new CCA each round; the
round's terms stay the same.

- **Tranche:** a fixed small slice of `$GAME` per round (for example 2% of supply), from a fixed sale budget.
- **Soft cap:** CCA's `requiredCurrencyRaised`, in CREATE. It is a demand threshold, not the project's raise; the pot
  does the raising. Keep it low enough that a handful of genuine bidders can clear it.
- **Floor:** the presale price plus the campaign spread, passed into the CCA as `floorPriceQ96`.
- **Window:** `roundBlocks` on the target chain (about one week). CCA uses block numbers, not timestamps.
- **Claim delay:** `claimDelayBlocks` after `endBlock`; CCA's `claimBlock` is `endBlock + claimDelayBlocks`.
- **A failed round refunds every bid** and returns the unsold tokens to the campaign. The next round offers the same
  tranche at the same soft cap and the same floor, and starts after the previous `endBlock`. The controller sweeps the
  previous auction's unsold tokens before opening it.
- **A round that reaches the soft cap graduates.** No further round is opened. The pool is seeded from the round (see
  “Liquidity”) and the campaign ends in `pool_live`.
- **After `maxRounds` failed rounds the campaign is `exhausted`.** The game keeps running; a later launch is a new
  campaign with fresh terms and a fresh tranche. A post-graduation CCA tranche is also a new campaign.
- **The game and its maker can cancel** before a round opens (`presale_open`, `draft` or after a failed round); an
  open auction or a graduated campaign cannot be cancelled by this state machine.

## States

| Phase | Meaning | May open a round? |
|---|---|---|
| `presale_open` | The fixed-price presale is the gate; waiting for it to sell out. | No |
| `draft` | No presale (or the presale just sold out and the first CCA is next); no CCA deployed. | Yes |
| `round_open` | The current CCA is deployed and funded. | No, settle it first |
| `round_failed` | The round finalized below the soft cap; bids refundable; tokens returned. | Yes (after the previous round's end block) |
| `exhausted` | All `maxRounds` attempts failed. | No |
| `graduated` | A round reached its soft cap; the pool is not recorded live yet. | No |
| `pool_live` | The graduated auction's pool is live. Terminal, successful. | No |
| `cancelled` | Stopped before an auction could start, or after a failed round. | No |

The actions are `createGameTokenLaunch`, `planNextRound`, `openRound`, `settleRound`, `markPoolLive`, `cancelLaunch`
and (for a presale) `presaleSoldOut`; the controller calls the last one after the chain read. Each accepted action
returns a new campaign; the old object is untouched.

### What the state machine refuses

- **A read before finalization.** `settleRound` with `finalized: false` changes nothing, so a stale read cannot turn an
  open auction into a retry. The caller must have checkpointed the auction's end block before calling it finalized.
- **A settlement for the wrong round.** The CCA address is fixed when the round opens; an old round's read cannot
  settle a later one.
- **Contradictory facts.** CCA's `isGraduated()` and `currencyRaised >= requiredCurrencyRaised` must agree; a mismatch
  is refused rather than written into the campaign.
- **A round that starts before the previous one ends, a second round while one is open, any round after graduation,
  exhaustion or cancellation, or a pool before graduation.**
- **A presale-gated round without a sold-out presale or without a positive floor.**

## Vesting allocations

`GameTokenVesting` (`contracts/pot/src/GameTokenVesting.sol`) is a simple **non-revocable linear vesting wallet** for a
`$GAME` allocation (team, treasury or a grant): zero before `cliff`, linear from `start`, fully vested at
`start + duration`, fixed beneficiary, no owner/pause, and anyone may call `release()` with tokens always going to the
beneficiary. `fund()` pulls the allocation; deploy with `script/DeployGameTokenVesting.s.sol` (it approves and funds).
The contract does not decide the supply split or who gets an allocation — those stay launch-holder terms. 8 Foundry
tests cover schedule/cliff, repeated release, funding, fixed terms and the fuzz monotonic/cap property.

A typical split to decide (illustrative only): presale tranche, CCA sale tranches, a liquidity reserve (for the
standard Launcher pool), and team/treasury allocations held by one or more vesting wallets. The pure planner
`allocateGameTokenSupply(supply, bps)` in `packages/creaton-core/src/game-token/allocation.ts` turns basis-point shares
(they must total 10,000) into base-unit buckets and puts rounding dust in the treasury; 4 tests. `formatTokenAmount`
is the matching display helper. The example split (5% presale, 20% CCA, 20% liquidity, 35% team, 20% treasury) is only
an illustration.

## Configuring the game page

Once the presale is deployed and funded, write the manifest's `token` block from the chain instead of hand-copying
addresses:

```bash
node --experimental-strip-types scripts/configure-game-token.mjs \
  --manifest starters/babylon-multiplayer/game.json \
  --presale 0x<GameTokenPresale> --pack 100 --rpc "$ROBINHOOD_RPC_URL"
```

`--pack` is a whole-token amount (e.g. `100` or `12.5`). With `--rpc` the script reads the presale and both ERC-20s and
derives the token address, symbols, decimals and cap check from the chain; without `--rpc` pass `--token`, `--symbol`,
`--payment-symbol`, `--payment-decimals` (and optionally `--token-decimals`). `--dry-run` prints the block without
writing; the script never changes the price or sends a transaction.

## Liquidity: standard Launcher, optional DAO proposal

No custom per-game “CREATE facility”. The graduated auction's proceeds and the game's liquidity allocation seed the
`$GAME` / CREATE v4 pool through the standard **Liquidity Launcher / LBP strategy** path (the controller's `seedPool`
step). Extra depth from protocol CREATE is optional later work: a **DAO proposal** (game treasury or the platform
CREATE treasury, whichever holds the reserve) approves a CREATE contribution to the standard pool, with the position
owned by the treasury/DAO or a time-locked recipient. That is governance, not a new facility contract. Before
graduation nothing is spent.

The old per-project `Finisher`/Launcher pattern is the precedent for a project pool step and treasury accounting; do
not rebuild it as a game-specific facility.

## What is built

- **`GameToken`** (`contracts/pot/src/GameToken.sol`): a fixed-supply ERC-20, minted once to a holder; no owner, later
  mint or pause. Separate from pot Shares and `$CREATE`. 4 Foundry tests; `script/DeployGameToken.s.sol`.
- **Supply planner** (`packages/creaton-core/src/game-token/allocation.ts`): `allocateGameTokenSupply` (basis-point
  shares, dust to treasury), `formatTokenAmount`; 4 tests.
- **Token-config CLI** (`scripts/configure-game-token.mjs`): verifies a deployed presale and writes the manifest `token`
  block (or `--dry-run`).
- **`GameTokenVesting`** (`contracts/pot/src/GameTokenVesting.sol`): 8 Foundry tests; deploy script
  `script/DeployGameTokenVesting.s.sol`; `just game-vesting-test`.
- **`GameTokenPresale`** (`contracts/pot/src/GameTokenPresale.sol`): custom whole-token price, owner price changes
  while open, immediate token delivery, cap/auto-close/early close, dust-safe ceiling quote, funding and unsold sweep;
  generic ERC-20 currency (CREATE or USDC). 13 Foundry tests; `script/DeployGameTokenPresale.s.sol`.
- **Presale price math** (`packages/creaton-core/src/game-token/presale.ts`): `presaleCost`,
  `ccaFloorPerWholeToken`, `presaleCcaFloorQ96`, `canOpenFirstCcaRound`; 5 tests.
- **Presale gate + floor in the launch campaign/controller**: `presale_open` waits for the sold-out presale; the
  controller reads the presale, derives the Q96 floor from its current price and passes it to `deployAuction`; retries
  keep the same floor. 10 new campaign/controller tests (25 tests total across campaign, controller and presale).
- **Real local rounds script**: `scripts/local-game-token-round.mjs` runs the native-ETH CCA campaign (round 1 failed
  → sweep → round 2 graduated → sweep → `pool_live`). `scripts/local-game-token-presale-round.mjs` runs the whole
  presale → CCA path against real contracts: a mock CREATE ERC-20 and canonical Permit2 (etched on the throwaway
  chain), `GameTokenPresale` selling its 1000-token cap at 0.01 CREATE/whole token, the campaign waiting in
  `presale_open`, the presale selling out, CCA round 1 opening at the 0.011 CREATE Q96 floor, one 12 CREATE bid
  (Permit2 allowance flow) clearing the 10 CREATE soft cap, graduation and sweep to the marker. The adapter's
  `seedPool` is still a marker (auction address) — the standard Liquidity Launcher pool is the next integration.
- **The launch controller** (`launch-controller.ts`): open → wait → fail → sweep → retry → graduate → pool live,
  exhaustion, stale-fact refusal and the presale gate. The `LaunchChain` adapter is small (block number, optional
  presale read, deploy/fund CCA, read facts, sweep, seed).
- **Early sale card** (`GameTokenSale.tsx`, `useGameToken.ts`): reads the presale contract through the public RPC,
  shows sold/cap and the pack price, buys with an exact approval + `buy(amount)` via the sender, and shows sold out /
  closed / read-failure states. Core helpers in `play/game-presale.ts`; 4 helper tests + 3 component tests.

## Not built yet

- the production `LaunchChain` adapter for the target chain, and standard Liquidity Launcher/v4 pool seeding in
  `seedPool`; the local round proves the CCA factory, funding, native-ETH bids, checkpoint, sweeps and controller
  against real CCA
- registering token-priced items for a live game and the relay record for presale/CCA rounds (the contracts, early
  sale card and local presale → CCA round exist; a creator still configures the manifest by hand)
- supply split and team/treasury terms for `$GAME` (the mint-once token and a vesting wallet exist; the allocation
  numbers and beneficiaries are a holder/decision)
- the relay record and app screens for presale, CCA rounds, `$GAME` balances and item purchases
- the DAO proposal flow for optional extra CREATE liquidity

Try the local rounds after building artifacts (`just pot-build` and root `forge build`):

```bash
just game-token-round           # native-ETH CCA: fail -> sweep -> retry -> graduate -> pool_marker
just game-token-presale-round   # CREATE presale sold out -> CCA floor -> Permit2 bid -> graduate
```

Tests: `just game-token-test` (4 `GameToken` tests), `forge test --match-contract GameTokenPresaleTest` (13),
`just game-token-presale-test` (13), and the core tests `node --experimental-strip-types --test
packages/creaton-core/src/game-token/*.test.mjs` (25).
