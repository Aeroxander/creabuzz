# Play ecosystem — status and what needs a decision

Status as of the end of goal round 20. This is the handoff for what is built, what is verified, and the concrete
external inputs or product decisions that block the remaining steps.

## Built and verified

| Layer | What works | Where |
| --- | --- | --- |
| Community hosting | allowlisted hosts, first-party/community kind, creator `hosting.community` opt-in, `hostShareBps` terms (default 2500), demand board, demand-driven auto host, signed match receipts per host ledger, public Nostr host offers (37022) and receipts (37023), `/hosting` page | `services/game-rooms`, `services/game-host`, `app/src/features/hosting`, `docs/game-host` / `play-games` |
| Match transport | signed join tickets, live-room re-confirm, first-join room hold, outbound tunnel with per-host credentials, direct + tunnel e2e | `services/game-rooms`, `services/game-host`, `services/game-gateway` |
| Builder SDK | `@creaton/play-sdk` (`connectMatch`), browser bundle, Babylon.js Orb Collect starter, first-party-only/community host flow | `packages/play-sdk`, `starters/babylon-multiplayer` |
| Items + passkey | `GameItems` ERC-1155 (ERC-1155, supply caps, exact-payment, fee/creator split), manifest `items`, item shelf with passkey/wallet checkout and chain ownership read, `@creaton/play-items-sdk` (owned items, owner/settings bridge), Star Hat in-game use, item registration CLI, local Anvil deployment + purchase smoke | `contracts/pot/src/GameItems.sol`, `packages/play-items-sdk`, `app/src/features/games`, `scripts/register-game-items.mjs`, `docs/game-items.md` |
| Game coin | fixed-supply `GameToken`, launch-campaign state machine, `advanceLaunch` controller, real CCA round on local Anvil (fail → sweep → retry → graduate → sweep → `pool_live`), deploy scripts | `contracts/pot/src/GameToken.sol`, `packages/creaton-core/src/game-token`, `scripts/local-game-token-round.mjs`, `docs/game-token-launch.md` |

Verification at round 20: game-rooms 23, game-content 9, game-host 27, game-gateway 20, arena 7, play SDK 1,
play-items SDK 6, starter 5, GameToken 4, core 2522, app 2152, Playwright 13; `cargo fmt`/`buzz-relay check`; local
CCA round 8/8 consecutive runs reached `pool_live`. Item registration CLI and `GameItems` purchase verified on local
Anvil.

## Blocked on external inputs

1. **Live Robinhood Chain deployment (4663 mainnet / 46630 testnet).**
   - Need a funded deployer key + RPC (Alchemy/QuickNode/etc; public testnet RPC rate-limits) and, for the app's
     passkey path, a ZeroDev/Alchemy bundler + paymaster policy for chain 4663.
   - The testnet faucet (`faucet.testnet.chain.robinhood.com`) needs an unlocked interactive desktop session; this
     session's desktop is locked. No deployer key or funded address was available.
   - Once available: `DeployGameItems.s.sol`, `DeployGameToken.s.sol`, then set `VITE_CREATON_ITEM_STORE`,
     `VITE_CREATON_ITEM_RPC_URL`, `VITE_CREATON_CHAIN_ID=4663` (or 46630), the RPC/bundler/sponsor envs.
2. **Real `$GAME` / CREATE v4 pool and CREATE facility.**
   - The local round's `seedPool` is a marker only (returns the auction address after sweeping currency + unsold
     tokens). A real v4 pool needs the target chain's PoolManager/PositionManager + LBP strategy (vendored under
     `contracts/lib/continuous-clearing-auction/lib/liquidity-launcher`) or the project's chosen Liquidity Launcher.
   - CREATE facility policy is not specified: reserve size/cap per game, who owns the LP, fee split, wind-down, and
     how the first CREATE price/on-ramp is set. These are product/treasury decisions, not code defaults.
3. **Host revenue-share payouts (intentionally later).**
   - Terms, receipts, host ledger endpoint and Nostr receipts exist; no fee is calculated or paid.
   - Needs a decision on the host share base (e.g. 25% of the creator's hosting-side net item revenue), how item sales
     are attributed to a host, payout asset/chain, minimum payout, and who signs settlement. Fees were explicitly
     deferred by the user.
4. **Inventory/equip beyond the Star Hat demo** and any CREATE/game-coin app surface.

## Reproduce the local chain work

```bash
# Game token: real CCA round on a throwaway Anvil (needs anvil + forge artifacts)
just pot-build && forge build
just game-token-round

# Item store on Anvil, then register the starter's Star Hat
# (see docs/game-items.md for the deploy + register commands)
just game-items-test   # 14 Foundry tests
just game-token-test   # 4 Foundry tests
```

No live-chain transaction has been sent from this session. Do not treat a local Anvil result or the marker pool as a
mainnet deployment.
