# Play ecosystem — status and what needs a decision

Status as of the end of goal round 20. This is the handoff for what is built, what is verified, and the concrete
external inputs or product decisions that block the remaining steps.

## Built and verified

| Layer | What works | Where |
| --- | --- | --- |
| Community hosting | allowlisted hosts, first-party/community kind, creator `hosting.community` opt-in, `hostShareBps` terms (default 2500), demand board, demand-driven auto host, signed match receipts per host ledger, public Nostr host offers (37022) and receipts (37023), `/hosting` page | `services/game-rooms`, `services/game-host`, `app/src/features/hosting`, `docs/game-host` / `play-games` |
| Match transport | signed join tickets, live-room re-confirm, first-join room hold, outbound tunnel with per-host credentials, direct + tunnel e2e | `services/game-rooms`, `services/game-host`, `services/game-gateway` |
| Builder SDK | `@creaton/play-sdk` (`connectMatch`), browser bundle, Babylon.js Orb Collect starter, first-party-only/community host flow | `packages/play-sdk`, `starters/babylon-multiplayer` |
| Items + passkey | `GameItems` ERC-1155 (native ETH or one ERC-20 per item, supply caps, exact payment, fee/creator split), manifest `items`, item shelf with passkey/wallet checkout (native or exact approve + `buyWithToken`) and chain ownership read, `@creaton/play-items-sdk` (owned items, owner/settings bridge, `itemBuyCalls`), Star Hat in-game use, item registration CLI, local Anvil deployment + purchase smoke | `contracts/pot/src/GameItems.sol`, `packages/play-items-sdk`, `app/src/features/games`, `scripts/register-game-items.mjs`, `docs/game-items.md` |
| Game coin | fixed-supply `GameToken`; fixed-price `GameTokenPresale` (custom price, immediate delivery, sold-out gate); non-revocable linear `GameTokenVesting`; presale floor → CCA campaign/controller; real CCA round on local Anvil (fail → sweep → retry → graduate → sweep → `pool_live`); local CREATE/Permit2 presale → CCA round; game-page **Early sale** card reading the presale contract and buying via sender | `contracts/pot/src/GameToken.sol`, `contracts/pot/src/GameTokenPresale.sol`, `packages/creaton-core/src/game-token`, `scripts/local-game-token-round.mjs`, `scripts/local-game-token-presale-round.mjs`, `docs/game-token-launch.md` |

Verification at round 20: game-rooms 23, game-content 9, game-host 27, game-gateway 20, arena 7, play SDK 1,
play-items SDK 6, starter 5, GameToken 4, core 2522, app 2152, Playwright 13; `cargo fmt`/`buzz-relay check`; local
CCA round 8/8 consecutive runs reached `pool_live`. Item registration CLI and `GameItems` purchase verified on local
Anvil.

Round 29+ additions (plan A2): creator-only earnings panel (recent `ItemBought` window, per item/asset gross/fee/net),
`readItemSales` + `summarizeItemEarnings` core helpers with 4 tests, 3 component tests. Core 2550 (2548 pass, 2 skip);
app 2162. The recent window is explicitly not complete history; settlement-grade use needs an indexer.

Round 50 (host vouches + seeded reputation): host wrapper reports verified joins; game-rooms records participants and returns hostId; ticket-gated `POST /hosts/:id/vouches` persists one vouch per player/host/game (`game-rooms` volume) with raw + trusted counts (seed pubkeys or first-party participants). Game page shows counts; Room has Vouch for this host. Production verified 1 vouch · 1 trusted on the community host. This is the seeded-trust prototype, not a Trustgraphs ZK proof yet.

Round 49 (unofficial hosting v1): open community hosts register without the shared token (first-party still allowlisted/token-gated); signed 37022 offers are public via NIP-98 without membership and merged with live `/hosts`; game page lists Official/Unofficial hosts and routes "Play here" via `preferredHostId` (`preferred_host_unavailable` if gone). A community seed host runs at community.creaton.io. Verified in production: two hosts listed, community signed offer shown, choosing it joined `wss://community.creaton.io` with COI/canvas. Upvotes (needs per-player participation proof) and B1 are next.

Round 48 (Godot movement authority): server now consumes sequenced inputs at 60 Hz and owns position via shared deterministic movement (`server/movement.js` ↔ `scripts/movement.gd`); Godot predicts locally each physics tick, reconciles pending inputs against `lastProcessedSeq`, and smooths remotes. Old client position messages are gone. Flat-floor model + four approximated wall footprints; no full 3D platform collision or shot lag compensation yet. Verified: Godot tests 5; live Play match, COI iframe, holding W moved the Godot player z 0 → -2.83 while the observer stayed. App unchanged.

Round 47 (Godot authoritative PvP): Godot FPS room now owns fire cooldowns, ray/sphere hit detection, health (100), damage (25/10), score, death and 2 s respawn; client sends fire, shows server health/score, flashes on hit, drops crosshair while down and teleports on respawn. Verified two-client server tests and a live Play match where an observer's four shots killed the Godot client and it respawned. Limits: client-reported movement, no server map occlusion, NPC/enemies local. Godot tests 2; app 2176; game-content 9.

Round 46 (Godot Play): Godot 4.6 + Colyseus starter at 60 Hz; fixed dev-host static onAuth; content host sends COOP/COEP (same-origin + credentialless) and Play iframes allow cross-origin-isolated; fileBytes 32->64 MiB for the ~41 MB GDExtension side.wasm. Published Godot FPS package and verified real Play match through game-host: iframe crossOriginIsolated=true, two Godot clients joined the same 60 Hz room via invite link. game-content 9, godot starter 1; app 2176.

Round 45 (analytics): first-party anonymous funnel endpoint `POST /api/analytics` (public via NIP-FI exemption; allowlisted events, bounded ids/props, no PII/content) + `play_analytics` migration/table/store; app `analytics.ts` queues visitor/session events, respects DNT + You opt-out, and instruments visit/game_open/play_start/clip_open/clip_share/share_click/item_shelf_view/buy_started/buy_confirmed/publish_succeeded. `scripts/play-analytics-report.mjs`/`just analytics-report` prints funnel, D1/D7, clip and item metrics. Tested locally: 8 events accepted, invalid rejected 400, report rendered; test rows removed. App 2176; game-rooms 26.

Round 45 (Godot starter): `starters/godot-fps` — Kenney FPS web export + Creaton VRM + Colyseus Godot SDK + `godot_fps` player-sync room; Godot room test 1, web export loads in Chromium, Godot client joined/sent move. See `docs/play-games.md`.

Round 44 (open hosts + studio): `BUZZ_GAME_OPEN_HOSTS=1` allows community/unofficial host registration without an allowlist (first-party ids still explicitly allowlisted); `/hosting` labels Official/Unofficial with a not-vetted note. New `/studio` Developer console shows a developer's games, host status, plays/hearts and links to store/edit/make/hosting/agent quickstart. game-rooms 26, app tests + Studio.

Round 43 (game2 branch): retro arcade skin — gradient kept, CRT grid/scanlines/vignette, hard pixel shadows, 4px corners, uppercase Geist Mono headings/buttons/tabbar, neon primary button; `retro.css` scoped to `html.retro`. App 2170, app-check/build and Home smoke pass.

Round 42 (front page): game-first Home hero + grid with optional cover art, top Play·Projects·Clips strip, Make CTAs; project feed moved below (old Home ids kept). App 2170, core 2560; Home smoke e2e passes.

Round 41+ (v0.2 item utility): optional `asset` block for glTF/VRM in item manifests; starter Star Hat is a real GLB;
EIP-712 ItemEntitlement proof + game-host `POST /__host/items/check` (ticket + EOA/ERC-1271 proof + ERC-1155
balanceOf); app bridge signs; starter requires host confirmation in a match. Host 40, core 2559, app 2170; docs updated.

Round 40 follow-up 3 (v0.1 real relay): with Redis started and Postgres already up, `scripts/publish-game.mjs` published
the starter through the real relay's NIP-98 `POST /events` (accepted). With the relay serving `BUZZ_WEB_DIR=./app/dist`
and the app rebuilt with local item-store env, headless Chromium rendered `/g/v01-real-orb-cfdf723a8d749877` with the
record, manifest and **Items / Star Hat / 0.001 ETH** shelf, no console errors. Stale `web/dist` in `.env` was the
reason the first browser check 404'd.

Round 40 follow-up 2 (v0.1 metric): `publish-game.mjs` folds item registration into the same command (`--store/--rpc`; owner path `--attest-key/--creator-address`, or creator self-service `--creator-key`). `just local-publish-sale-round` starts throwaway Anvil + game-content + fake relay and proves publish → register star-hat → buy → creator +950000000000000 wei (5% fee) / buyer owns 1 item. Real relay NIP-98 remains the infra test (Redis down).

Round 40 follow-up (v0.1 wedge): agent one-command publish (`scripts/publish-game.mjs`) uploads a package with a
kind-24242 permit, builds the kind-37001 record from `agentGameRecordTemplate` (core; 2 tests) and posts it to `/events`
with NIP-98; the existing `/g/<ref>` page is the generated store page. Verified against local game-content + a fake
relay (upload → record POST); real relay NIP-98 verification remains for a live run. Core 2556 (2554 pass, 2 skip).
The A3 oracle trust model and the "permissionless is aspirational for host supply" caveat are now written down.

Round 39+ safety: docker host mode now fails closed at startup (`isolationStartupError`) until container execution and
proxying are wired; it no longer claims docker while running packages in-process. host 36 tests.

Round 40+ additions (B1/B2 bridge): HostConfig parses BUZZ_GAME_HOST_ISOLATE into isolation and registers off/docker;
game-rooms stores the isolation claim (registration/heartbeat) and can require docker for registration
(BUZZ_GAME_REQUIRE_DOCKER_ISOLATION=1 -> 403 isolation_required). game-rooms 25 tests, host 35. Real Docker execution
and proxying remain unwired.

Round 39+ additions (B1 contract): IsolationSupervisor gains idle reaping (`touch`/`sweepIdle`); `edge-admission.ts`
adds the route table + ticket admission rule (Bearer or token query; wrong room/match refused) with 3 new game-host
tests (35 total). Still not wired into the live host/proxy; no Docker daemon available.

Round 38+ additions (C2 feed surface): Home shows the four newest game clips with author, text, picture and a link
back to the game (`HomeClips`), hidden when empty/failed; app 2167 (2 new tests). The project feed does not merge
clips yet.

Round 37+ additions (C1 search): Play's search box now queries the relay's NIP-50 full-text index for kind 37001
globally, with local fallback if search fails; "Load more" paging remains for the unfiltered list. No purpose-built
relay directory yet.

Round 36+ additions: GameItems packageAdmin role for per-game builder/DAO wallets (owner sets it; the admin can manage
only its own creator attestation); registration CLI `--set-package-admin`; 29 GameItems tests. Owner key answer now
has a concrete per-game path: a builder passkey or DAO multisig can administer its package without holding the global
platform owner key.

Round 35+ additions (C2 limits): relay write-scope/global-kind allowlists include KIND_GAME_CLIP (the first slice
would have been refused without this) and a per-author, per-community 10/minute rate limit is enforced in shared
ingest_event (WS and HTTP). Per relay process; no main-feed inclusion yet.

Round 34+ additions: Clips can attach one cleaned Blossom picture (imeta tags; displayed only from this server).
Still text+one picture, game-page only, no main-feed inclusion or dedicated rate limit.

Round 33+ additions (C2 first slice): new `KIND_GAME_CLIP = 47012` regular kind; game-page Clips card (share a
short note, list recent, report link). Text-only, game-page-only; no media upload/main-feed yet. Core 2554 (2552 pass, 2
skip); app 2165; buzz-core kind tests 31.

Round 32+ additions (C1 first slice): Play pages launch records 200 at a time with a cursor (Load more) and filters
loaded games by name/pitch. Not yet the relay-derived directory/global search. App 2162; Playwright games 5 passed.

Round 31+ additions: `just host-share-round` verifies a JS-signed EIP-712 host-share attestation through a real
`GameItems.buyForMatch` deployment on Anvil (0.05 fee / 0.2375 host / 0.7125 creator, item minted).

Round 30+ additions (A3 split-at-purchase, end-to-end): game-rooms signs one EIP-712 attestation per match when
`BUZZ_GAME_MATCH_ATTESTOR_KEY`/`BUZZ_GAME_CHAIN_ID`/`BUZZ_GAME_ITEM_STORE` are set; host registers
`BUZZ_GAME_HOST_PAYOUT`; match response carries `hostPayout` + `attestation`; app frame and Play SDK expose
`connection.attribution`; item SDK builds the attested calls. Game-rooms 24 tests, Play SDK 2, host 32.
 `ItemBought` adds `host`, `hostShareBps`, `hostShare`;
`buyForMatch`/`buyWithTokenForMatch` take an EIP-712 `matchAttestor` attestation (package, match key, host, share) and
split the host share from creator net at purchase; `matchAttestor` setter; core `match-attestation.ts` signer/digest;
SDK `itemBuyCalls({attribution})`; earnings net now subtracts host share. GameItems 28 tests; core 2553. Game-rooms
signing/response and SDK/frame wiring are next.

Round 29+ additions (B1 spike): `services/game-host/src/isolation.ts` implements the Docker containment baseline
(config validation refusing `process`, `dockerRunArgs`, `DockerRuntime`, `IsolationSupervisor` with cap/dedupe/start
timeout/cleanup) and 5 tests; not wired into the live host yet. Game-host tests now 32. ADR updated.

Round 28+ additions (permissionless UGC plan A0/A1): `ItemBought` now carries `paymentToken` and `matchKey`;
`buyForMatch` / `buyWithTokenForMatch` add attributed purchases; `itemBuyCalls({matchKey})` uses them. `GameItems` gets
owner-only `attestCreator` / `unattestCreator` and creator self-service `registerItems` (batch ≤50, duplicates refused,
creator = msg.sender); the item CLI has owner, attest and `--creator-key` modes; the game page shows a Register items
card to the attested creator. Verified on local Anvil: attest + self-service register + `getItem` creator. GameItems 25
tests, core 2546 (2544 pass, 2 skip), app 2159, Playwright pending re-run.

Round 21+ additions: `GameTokenPresale` (13 Foundry tests) and presale price/floor math + presale gate in the launch
campaign/controller; `GameItems` ERC-20 per-item payments (`setItemWithToken` / `buyWithToken`, 19 Foundry tests), core
item helpers + SDK bundle, app shelf token path; `just game-token-presale-round` runs a real CREATE-quoted presale →
sold-out gate → CCA floor → Permit2 bid → graduation on local Anvil; game-page early sale card; `GameTokenVesting` (8
tests); supply planner (`allocateGameTokenSupply`); `scripts/configure-game-token.mjs`. Core now 2544 (2542 pass, 2
skip); app 2156; GameItems 19; GameTokenVesting 8; item SDK 6.
The agreed presale shape is a creator-priced fixed sale with immediate token delivery, no refunds; the CCA opens only
after it sells out, with floor = presale price + spread (default 10%). Decisions already made: no custom CREATE
facility (standard Liquidity Launcher pool + optional DAO proposal), price is per-game and owner-editable while the
presale is open.

## Blocked on external inputs

1. **Live Robinhood Chain deployment (4663 mainnet / 46630 testnet).**
   - Need a funded deployer key + RPC (Alchemy/QuickNode/etc; public testnet RPC rate-limits) and, for the app's
     passkey path, a ZeroDev/Alchemy bundler + paymaster policy for chain 4663.
   - The testnet faucet (`faucet.testnet.chain.robinhood.com`) needs an unlocked interactive desktop session; this
     session's desktop is locked. No deployer key or funded address was available.
   - Once available: `DeployGameItems.s.sol`, `DeployGameToken.s.sol`, then set `VITE_CREATON_ITEM_STORE`,
     `VITE_CREATON_ITEM_RPC_URL`, `VITE_CREATON_CHAIN_ID=4663` (or 46630), the RPC/bundler/sponsor envs.
2. **Real `$GAME` / CREATE v4 pool.**
   - The local round's `seedPool` is a marker only (returns the auction address after sweeping currency + unsold
     tokens). A real v4 pool needs the target chain's PoolManager/PositionManager + standard Liquidity Launcher / LBP
     strategy (vendored under `contracts/lib/continuous-clearing-auction/lib/liquidity-launcher`).
   - There is **no custom CREATE facility**: extra CREATE depth is optional later work for a DAO proposal (game
     treasury or platform CREATE treasury, whichever holds the reserve) to fund a standard pool position. The
     facility-specific policy questions are no longer blockers.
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


## Final verification at round 27

- Services: game-rooms 23, game-content 9, game-host 27, game-gateway 20, arena 7, play SDK 1, play-items SDK 6,
  Babylon starter 5.
- Contracts: GameToken 4, GameTokenPresale 13, GameTokenVesting 8, GameItems 19.
- Core 2544 (2542 pass, 2 skip); app 2156; Playwright 13 passed.
- Local rounds: native-ETH CCA fail/retry/graduate and CREATE/Permit2 presale → sold-out gate → CCA floor →
  graduation both reach `pool_live` (pool is still the marker).
- `cargo fmt --all -- --check` and `cargo check -p buzz-relay --locked` pass.
- Not done: live Robinhood Chain (4663/46630) deployment; standard Liquidity Launcher/v4 pool seeding; relay launch
  record; host payout flow (fees deferred); real supply split/vesting beneficiaries; optional DAO proposal flow.
