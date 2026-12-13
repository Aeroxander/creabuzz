# Where things stand (wrap-up, 2026-12-13)

One page for the owner: what exists, how to try it, what only you can decide, and what to do next. Details live in the
documents it points to. Branches `pin` and `lite-plus` hold everything below (same commit, `69d78f9e` when this was written).

## 1. What a person can do in the web app today (on stand-ins and a local chain)

- **Back a project and take money out** through its pot (slow money, open exit).
- **Post a private video** for backers, with an opening anyone can watch.
- **Sell a video**: type a price, see where each sale's money goes, press Post once. The post goes out only after the chain
  shows the sale. After a reload, a sale whose post never went up is offered again ("Finish posting").
- **Sell an older private post**: "Sell this post" makes a new post for sale; the old one stays for backers.
- **Buy and watch** as someone with an empty library: one price, one confirm, the video plays. People who run the project
  and the creator watch their own sold video without paying.
- **Subscribe** and have the month renewed by operators (round-robin, who also earn a share), with a tally of who served.
- **See what sells**: the Selling card (money owed, payout, posts for sale now).

## 2. What is proven, and how to rerun it

| Claim | Command | Needs |
|---|---|---|
| Web gates | `cd web && pnpm typecheck && pnpm check && pnpm test && pnpm build && pnpm check:bundle-size` | `. bin/activate-hermit` |
| Core | `cd packages/creaton-core && node --experimental-strip-types --no-warnings --test 'src/**/*.test.mjs'` | |
| Contracts | `cd contracts/seal && forge test` (629 pass, 1 skipped on purpose) | foundry, `contracts/lib` copies |
| Selling and buying in a browser, stand-ins | `ONLY=sell SPEC="selling buying" bash scripts/web-pot-mock-e2e.sh` (53) | Chrome, `PW_CHROMIUM_PATH` |
| A composer post sold and opened for real | `just access-sales-composer-proof` (7 steps, 6 legs) | local anvil, 3 key servers (`SEAL_KEY_SERVER`) |
| An older post sold for real | `node scripts/access-sales-composer-proof.mjs --story older` (10 steps, 6 legs) | same |
| The whole selling flow with the keeper | `just access-sales-proof` (23 steps, about 40 minutes) | same |
| Robinhood testnet readiness, read-only | `just robinhood-readiness` | internet, no key |
| The deploy, rehearsed locally | `just robinhood-deploy-dry-run` | anvil |

The key server binary for the proofs was built in `/home/user/creabuzz-lock/target` (`cargo build -p creabuzz-key-server`).
Everything else lives on `pin`.

## 3. What was NOT tried (so nobody assumes it was)

A real chain, a real wallet, USDG signed buys, hosted key servers, real phones, a screen reader, an outside audit, live
video at scale, idle-chain behaviour on the real network. Every browser run is Chromium on stand-ins or a local chain.
Two things flake and are not explained: the last step of the older-post proof timed out once in two runs, and the Home cards
above the feed still shift by 82 to 204 px after first paint (the player bug that made it matter is fixed).

## 4. Decisions only you can make

1. **Metered payments (per second / per MB): not started, by your instruction.** Answers to `STORAGE-PRIVATE-AND-PAY.md`
   7.19 to 7.24 are needed first (recommended: yes, after subscriptions).
2. **The constitution's 15 questions** (`CONSTITUTION.md` section 10; 14 and 15 are about the optional "ask the project" box and the outcome-owner task, from the Block reading, gaps 27 to 31, three of which need no team): who holds the platform admin, storage moderator and
   sales-owner keys (and are they separate from project zero's runner); one moderator or two; forwarding platform income
   to project zero's pot; renewal operators staked or owner-curated; which dollar token and what if it freezes.
3. **O13**: who pays to keep videos stored that people bought. **O15**: who runs the first key servers and keeper.
4. **AccessSales is 33,314 bytes**: it deploys on Robinhood Chain (limit measured 98,304) but not on Ethereum (24,576).
   Recommended: leave it, since the launch is on Robinhood.
5. **USDG can be paused or frozen by its issuer.** Accept that risk, or name another dollar.
6. **A frozen contract change**: the pot's Launcher treats only chain ids 31337 and 11155111 as test networks, so on
   Robinhood testnet (46630) it runs in real mode with a 7-day unit. Allow that edit, or test on a local chain only.
7. **Item keys stay in one browser** (no copy outside it). A copy is a new place a key leaves the device; say yes or no.

## 5. Next steps, in order

1. Someone with a funded testnet key follows `DEPLOY-TEST-NETWORK.md` ("Robinhood testnet, step by step") and puts one
   post for sale; a second person who is not the developer buys it.
2. Answer 4.1 to 4.7 above, so the parked work (metered payments, operator staking, platform income to project zero) can start.
3. Host the three key servers and the keeper (needs O15).
4. Human test passes of `TRY-IT.md` parts 7, 9, 11 to 22 on a real phone and desktop.
5. Outside contract audit and counsel review before any real money.
6. Pre-deploy constitution gaps (list in `CONSTITUTION.md` section 9), then token design.

## 6. Housekeeping

- Work branches `gov`, `ops`, `pay`, `lock`, `sell`, `open`, `ready` are all merged into `pin`; their folders were removed
  except `creabuzz-lock` (the compiled key server).
- Standing rules kept throughout: nothing metered built, no keeper reward, `contracts/pot` and `PlanAccess.sol` untouched,
  `app/` (phone) out of scope, nothing sent to any chain.
