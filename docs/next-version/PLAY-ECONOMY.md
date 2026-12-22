# The game economy: items, tokens and the pot

Status: a note for discussion, not a design or a decision. No contract, token or app code is changed by it. Written
2026-12-22. Read with [JOIN-LEAVE-DESIGN.md](JOIN-LEAVE-DESIGN.md), [RAGEQUIT-TO-CURVE.md](RAGEQUIT-TO-CURVE.md),
[CREATE-TOKEN.md](../v3-review/CREATE-TOKEN.md) and the funding review
[FUNDING-REVIEW-2026-12-05.md](../v3-review/FUNDING-REVIEW-2026-12-05.md).

External material, read 2026-12-22: <https://mosh.trade/docs> (What Mosh is, What a Bundle is, Launch Curve, IBO,
Fees) and <https://docs.doppler.lol> (Explainer, Creation, Price discovery auctions, Supply curves, Liquidity
migration, Fees, Security). This is not legal advice.

## 1. Short version

**The game is not close to Spawn yet, and the token question should not block the next product step.** What is missing
is mostly the boring and hard part: hosting bundles from the content network, a real Godot example, reconnect and a
grace seat, search and moderation, a public maker page, Moments. The crypto layer has not started in Play: no items,
no wallet purchase, no token.

When the item question comes, I would:

1. **Keep the pot as the project's ownership and backing layer.** It already does the useful part of a Moloch-style
   ragequit: backers take their share out any day, by burning Shares, with no vote and no fee. That is a property you
   would lose, not gain, by adding a token launch.
2. **Sell items for a stable unit (USDC or the test dollar), not for a game token.** A non-transferable inventory per
   player is enough. Send the net item revenue into the project's pot as outside money if the game has a pot; that is
   the existing path from revenue to the people who backed the project. No new token is needed for this.
3. **Leave `$CREATE` as the work token it was designed to be** (juror stake, reviewer and remix bonds, court fees), not
   the mandatory money for every game. Turning it into that changes what the token is and what it promises; it also
   needs a main-network decision, counsel and an audit that have not happened.
4. **Do not add a second token alongside a pot.** One project would then have two claims on the same work: pot Shares
   with an any-day exit, and a game token whose value is whatever its market says. Pick a project's ownership token or
   a game token, not both.
5. **If a token is later required, launch one token per game through a price-discovery launch (Doppler is the better
   studied option) and do not keep a pot for that game.** Quote it in a stable asset, not in CREATE. Start on a test
   network.
6. **Do not switch the pot to Mosh.** Mosh is a different product (funding bundles with agents trading the capital on
   Robinhood Chain); its docs say funding is permanent after launch and funders hold a fee claim, not a redemption at
   pot value. It would undo "take out any day".

## 2. Three things the proposal puts in one sentence

| Layer | Question it answers | What exists today | What I would use |
|---|---|---|---|
| **Ownership / backing** | Who owns a project, who may take money out, how is the project funded? | The pot: Shares, Team Shares, join/take-out at the pot's price, daily team allowance, outside money. Built and reviewed; not audited for mainnet. | The pot. Not Mosh, not a new token. |
| **Game payments** | How does a player buy an item, and who receives the money? | Nothing yet. | Test dollar / USDC; consumption-only inventory; net revenue to the project's pot. |
| **Platform security token** | What bond makes a reviewer or juror honest? | `$CREATE`, a work token: stake to judge, reviewer and remix bonds, court fees; no claim on money and no holder payout; mainnet not started. | Keep `$CREATE` for that job. Not a mandatory currency for games. |

The pot's Shares are already transferable ERC-20s. They do not need an AMM or a launch auction: the pot is their
counterparty and `leaveValue` is their floor. A token launched through Doppler is a different thing: its price comes
from a market, and when the market is lower there is no "take out at pot value".

## 3. What is wrong with "a game token, bought with CREATE"

**It is two tokens after the pot, or it replaces the pot.** If the game token is not the pot's Share, owning it gives
no claim on the pot and the game has two assets called "the project token". If it is the Share, then buying an item
spends the ownership claim and the any-day exit — the item and the exit cannot both be guaranteed. The proposal needs
to say which one it means.

**The mechanics are undefined.** For every purchase someone must decide:

- where the CREATE goes (the seller, a pool, the project, burned, the platform);
- where the game token goes (burned, the project, a sink), and whether it has any claim on revenue;
- its supply and initial distribution, who provides the first liquidity, and what backs its price;
- what happens when CREATE falls 80% between listing an item and a player buying it;
- why a player should buy CREATE first, then a game token, instead of paying in USDC;
- whether the game token is a security, a means of payment, or a virtual good; each has different rules, tax and
  consumer protection. A token that receives item revenue gets more investment-like, not less.

**CREATE is the wrong token for it.** Its own note says: fixed one billion supply, no claim on any money, no payout for
holding, one fifth to be sold to fund the work, no mainnet before counsel and an audit. Being required for every game
purchase turns it into a platform currency whose value depends on game sales. That is a new token design, not an
extra use of the old one. Do that only with counsel and after the court (its actual job) exists.

**The liquidity is not there.** A pot needs no pool because it is the counterparty. A tradeable game token needs a
market with real depth; each game would start with a thin pool. The platform has no CREATE/USDC liquidity plan today.
If the only buyer must first buy CREATE, the game inherits CREATE's spread and depth. Someone — the game, the
platform, a market maker — has to put up the inventory and accept impermanent loss. Doppler can do the opening auction
and move the proceeds into a pool; it does not create the capital or guarantee the depth after listing.

**It makes every game's economy depend on the platform token.** A fall in CREATE raises the token price of every
item; the game cannot price in dollars without a conversion step. A game that wants to pay a creator cannot escape
the platform's price risk.

## 4. The candidate tools, in plain words

| Tool | What it is | What it does not do | Fit |
|---|---|---|---|
| **The pot** | A continuous join / take-out market for a project's Shares, team allowance, outside money. | It does not give a token a public price or an external market. | Keep it as the project's money layer. |
| **MolochDAO / ragequit** | A DAO treasury and voting design; ragequit burns shares for a pro-rata exit. | Not a launch or liquidity mechanism; a full Moloch adds proposal and treasury machinery the pot already replaced. | Borrow the idea, which the pot already implements; do not replace the pot. |
| **Doppler** | A token launch protocol: price-discovery auctions, static/multicurve/dynamic curves, migration to Uniswap V2/V3/V4, hooks, fee beneficiaries, vesting; EVM chains and Solana; docs list several audits. Open source, SDK. | A post-launch floor, a refund, or a treasury that funds work. The market can go below any launch price. | The launch tool for a token, if a token is decided; perhaps for the `$CREATE` sale. Not a pot replacement. |
| **Mosh** | Bundles: funders put up capital; at launch it buys the token, agents trade and provide liquidity within vault limits; funders hold a fee claim (not principal), optional vesting; IBO or Launch Curve. On Robinhood Chain. | Refund after a launch; ongoing take-out at pot value; independence from its agents and chain. | A different high-risk product. Do not move the pot to it. |
| **`$CREATE`** | The platform's work/stake token for judging and bonds; no claim on money, no holder payout; mainnet not started. | It is not a currency, has no deep liquidity, and its own note waits for counsel and an audit. | Keep for court and bonds. |

## 5. What "crypto version" can mean without the token loop

- A player has a wallet account and owns their in-game inventory. Inventory entries can be signed records keyed by the
  player's key; they need not be transferable to be real.
- A game is a project with Shares (the pot). Backers can back it and take their share out any day, exactly as other
  projects. A game team can use the pot's daily allowance.
- Item purchases are payments in a stable asset. The game's net revenue goes into the project's pot through the
  outside-money path; that lifts what each Share can take out without minting a new asset. This connects the game's
  success to its backers directly. (Check with counsel how revenue recognition and the pot treat that before
  building it.)
- If a game wants to reward players, use non-transferable game points or an off-chain progression that cannot be
  cashed out. Avoid wagers, loot boxes with real-value payouts, and tokens that promise a return.

The difference from the token loop is that a player pays once for something they can use, and a backer's exit is
still the pot's exit. Nothing has to be liquid for the game to work.

## 6. If you still want a token per game

Design it explicitly, in this order, before writing code:

1. Legal characterisation and an entity: security, payment, or virtual item. Decide the jurisdiction and the tax
   point of sale first.
2. The supply, allocation, vesting, what the token is for, and what (if anything) it claims. No revenue claim if it
   is meant to be a utility token; then do not promise one.
3. One unit of account for prices (USDC). If an item costs five dollars, quote the token amount at the moment of
   purchase, or keep the item price in stablecoins.
4. A launch: Doppler, with a named quote asset (USDC; not CREATE), a target, fee beneficiaries and migration plan.
   Test on a test chain before mainnet.
5. Liquidity: who seeds it, how long it is locked, what the fee split is, what happens in a drawdown. This has a
   real cost; put it in the budget.
6. A decision that a pot is not also being launched for that game. One claim per project.
7. The player experience: getting CREATE first is not a step one should accept silently.

Do not make CREATE the quote asset of every game. At most, use CREATE for the work/security it was designed for.

## 7. What I would do next, in order

1. Finish the pilot items in [PRODUCTION.md](PRODUCTION.md): real two-device test, reconnect, public maker docs,
   moderation, hosting of a real game.
2. Build a **small item prototype** with a test dollar: a catalogue owned by a game's maker, a non-transferable
   inventory, purchase receipts, and the revenue path to the project's pot or treasury. Measure whether players buy,
   and what creators earn.
3. Ask counsel the two questions about `$CREATE` before any mainnet or purchase use; do not deploy another token in
   the meantime.
4. In parallel, ask what problem a game token would solve that a stable-price item purchase and a pot Share do not.
   If the answer is "more speculation/liquidity", that is a different product than the one in the MVP.
5. Only then choose: pot only (likely), Doppler for a token, or a deliberate mix with no CREATE requirement.

The "crypto version" is not one more token. It is the pot's exit, wallet-owned game state, and payments that settle
onchain. Those can be built and tested before a single new token exists.
