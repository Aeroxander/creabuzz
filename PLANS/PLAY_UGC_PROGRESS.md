---
title: "Permissionless UGC Play — implementation progress"
tags: [play, games, items, hosting, economy]
status: living
type: progress-log
---

# Permissionless UGC Play — implementation progress

This log was split out of `PLANS/PLAY_PERMISSIONLESS_UGC_PLAN.md` to keep the plan a plan. The plan holds the thesis,
v0.1–v0.4 scope and decision gates; this file records rounds 30–40 and the remaining gaps.

## Round 30 checkpoint

Done and verified locally:

- **A0** (`6f43a6b5e`): `ItemBought` carries `paymentToken` and `matchKey`; `buyForMatch` / `buyWithTokenForMatch`
  and `itemBuyCalls({matchKey})`; 25 GameItems tests.
- **A1** (`6f43a6b5e`): owner-only `attestCreator`/`unattestCreator`, creator `registerItems` (batch ≤50, duplicate SKU
  refusal, cap/minted rule), CLI owner/attest/`--creator-key` modes, game-page Register items card; local Anvil
  attest → register flow passed.
- **A2** (`8c144b46c`): bounded-window `ItemBought` log reader + per-item/asset earnings summary; creator-only
  earnings panel; 4 core + 3 component tests. Current window is 100k blocks and is explicitly not history.
- **B1 ADR + spike** (`db84731a8`, `9f83f8d3f`): Docker-only/per-package/no-egress design and a tested containment
  contract (`services/game-host/src/isolation.ts`; 5 tests). Not wired into the host yet; no Docker daemon was
  available to run a real container.
- Core 2550 (2548 pass, 2 skip); app 2162; game-host 32; `app-check`/`app-build` pass; check the latest commits for
  docs and test counts.

Waiting on the decision gates below before A3 settlement, B2, C1 and C2 implementation. The recommended defaults are
listed in the sections above and in `PLANS/B1_HOST_ISOLATION_ADR.md`.

### Decision summary needed now

1. **A3**: fee base (proposed hostShareBps × creator net after platform fee), payout asset (ETH / $GAME / CREATE / same
   as sale), enforcement model (statement vs reserve vs split-at-purchase vs bond), or keep host fees deferred.
2. **B1**: approve docker-only for open registration, one container per package, and no external network by default.
3. **C1/C2**: relay-derived directory + search beyond top-N; Blossom clips with report/limits; or defer social work.
4. **A1 owner key**: move the item-store owner to a multisig/timelock.


## Round 40 checkpoint

The four decision gates from round 30 were answered and implemented:

- **A3 — split at purchase** (`0ea3b67d1`, `e75f1271b`): `GameItems` verifies an EIP-712 `MatchAttestation` from
  `matchAttestor` over (match key, package, host payout, hostShareBps), then pays platform fee → `hostShareBps` of
  creator net to the host → creator remainder in the same native/ERC-20 purchase. `ItemBought` carries host/hostShare;
  game-rooms signs one attestation per match; host registers `BUZZ_GAME_HOST_PAYOUT`; app frame + Play SDK expose
  `connection.attribution`; item SDK builds the attested calls; earnings net subtracts host share. JS-signed purchase
  verified through real GameItems on local Anvil (`just host-share-round`): 0.05 fee / 0.2375 host / 0.7125 creator.
  **29 GameItems tests.** Platform fee is still taken on the full sale before the host share.
- **B1 — docker-only / per-package / no egress** (`db84731a8`, `9f83f8d3f`, `d7c4833dc`, `81ed92992`, `65f4f04d2`):
  ADR + containment contract + supervisor (cap, startup timeout, idle reaping), edge route table and ticket admission
  (Bearer/token query; wrong room/match/foreign package refused), host isolation config + registration claim,
  `BUZZ_GAME_REQUIRE_DOCKER_ISOLATION=1` registration guard. **Real Docker execution, package worker and edge proxy are
  still not wired**; docker mode fails closed at startup so it cannot falsely claim isolation. **36 game-host tests,
  25 game-rooms tests.**
- **C1/C2 — directory first, then Clips**: Play pages launch records (200/cursor), global search uses the relay's
  NIP-50 full-text index (with loaded-page fallback), **no purpose-built relay directory/ranking yet**. Clips: new
  regular kind 47012, game-page composer/list with one optional cleaned Blossom picture and report path, relay
  write-scope/global-kind allowlists + per-author 10/min limit, Home "Clips from games" section. **The project feed
  does not merge clips yet.** Core 2554 (2552 pass, 2 skip); app 2167; buzz-core kind tests 31.
- **Owner key — custom builder/DAO wallet** (`e5cb1e524`): store owner is a deploy-time custom address; optional
  per-package admin lets a builder passkey / DAO multisig manage only its own creator attestation (CLI
  `--set-package-admin`). Global fees/treasury/matchAttestor stay with the owner.

Still open: real B1 container worker + edge proxy; relay-maintained directory/ranking; Clips in the project feed;
CREATE/live-chain work (out of scope for local-only rounds); A2 history indexer.


## Round 40 follow-up (agent feedback)

- **v0.1 agent publish + store surface:** added `scripts/publish-game.mjs` (one command: upload zip with kind-24242
  permit, build/sign kind-37001, POST `/events` with NIP-98, print `/g/<ref>` store page) and the tested core
  `agentGameRecordTemplate`/`agentGameId`/`agentGameRef`/`agentGameTopics` helpers. Verified locally against
  game-content + a fake relay (upload → record POST); a real relay run still validates NIP-98 against the Rust bridge.
  The generated store page is the existing `/g/<ref>` game page; item attestation/registration remains separate.
- **A3 trust model documented** in `docs/game-items.md` and the plan: game-rooms is the attribution oracle; compromised
  key/mis-signing can misattribute; hosts need `BUZZ_GAME_HOST_PAYOUT`; fee is on the full sale before host share; key
  should be multisig/HSM and is rotatable.
- **Plan trimmed:** round-30/40 checkpoints moved here; plan keeps thesis/scope/decisions. It explicitly says
  "permissionless" is the direction and open host supply is not enabled yet (B1 real isolation still unwired).


## v0.1 combined publish + sale round

- `publish-game.mjs` now registers manifest items in the same command when `--store`/`--rpc` are given:
  owner/admin path (`--attest-key` + `--creator-address`) or creator self-service (`--creator-key`, optional
  `--attest-key` once). `--no-register-items` keeps publish-only; no store still publishes and prints the next step.
- `scripts/local-publish-sale-round.mjs` / `just local-publish-sale-round` proves the metric on throwaway Anvil +
  local game-content + fake relay: upload → record POST → owner registers `star-hat` → buyer calls `buy` → creator
  balance +0.00095 ETH (5% fee on 0.001 ETH) → buyer owns 1 item. Run passed.
- **Real relay check passed** (local Postgres + Redis): started `buzz-relay`, published via NIP-98 with
  `scripts/publish-game.mjs` (record accepted), served `BUZZ_WEB_DIR=./app/dist` (the default `.env` pointed at stale
  `web/dist`), rebuilt the app with local `VITE_CREATON_ITEM_STORE`/`VITE_CREATON_CHAIN_ID`/`VITE_CREATON_ITEM_RPC_URL`,
  and opened `/g/v01-real-orb-cfdf723a8d749877` in headless Chromium. The store page rendered Orb Collect, pitch,
  manifest game URL, and the **Items / Star Hat / 0.001 ETH** shelf with no console errors. This closes the
  real-relay + browser store-page check for v0.1. The local publish-sale round still covers the on-chain buy/payout;
  the real-relay check did not register an item on chain (no live Anvil store in that run).


## v0.2 item utility slice (VRM/GLB + server ownership)

- **Item metadata v2:** optional `asset` block on `GameItemManifest` (gltf/vrm, package-relative or HTTPS URL, sha256,
  mime, slot, attachBone, scale, preview, animations); parser validation + 5 manifest tests. Starter `game.json` has a
  real 19.5 KB `star-hat.glb` (sha256 pinned) and the client loads it with Babylon's glTF loader, keeping the torus only
  as fallback. Vite publicDir copies the GLB into the package.
- **Server-side ownership:** core `play/item-entitlement.ts` defines the EIP-712 `ItemEntitlement` proof (2 tests);
  game-host `POST /__host/items/check` verifies the match ticket + proof (EOA or ERC-1271) and reads ERC-1155
  balances; it derives package from the match registry. `entitlements.ts` tests and a host integration test exercise
  the endpoint (host 40). App item-owner bridge signs the proof through the wallet/passkey sender (new bridge test);
  Play items SDK adds `readItemEntitlement`. Starter asks the host in a match and only then attaches the GLB; direct
  play retains a client preview read.
- **Trust limits:** short-lived 5-min proof, no automatic recheck after trade, no consume/rental semantics yet; a
  contract owner must answer ERC-1271. `VRM` is schema-accepted but the starter ships a glTF accessory.
- Evidence: core 2559 (2557 pass, 2 skip); app 2170; game-host 40; starter 5; item SDK 6; builds/checks pass.


## Game loop check: Arena FPS at 60 Hz

- `games/arena-fps` already is a playable 4v4 authoritative FPS (hitscan + rewind lag compensation, client prediction,
  respawn/rounds). Bumped `TICK_RATE`/manifest from 30 → 60 Hz (patch rate and fixed timestep follow), updated the
  package manifest assertion and docs.
- `pnpm --filter @creaton/arena-fps test`: 7/7 pass at 60 Hz; `check` + `build` pass; Playwright direct-host browser
  e2e (`play-match.spec.ts` Arena direct regional host) passed at 60 Hz (3.7s).
- Next direction: stop adding platform breadth; make Arena (or one new vertical game) carry the item/entitlement and
  sharing UX end to end. 60 Hz is enough for a casual browser FPS; render rate is client-side/unthrottled.


## Front-page v1 (game-first Home)

- `/` now leads with a game-first Home: top "Play · Projects · Clips" strip, a featured game hero using a real cover
  when present (gradient + mark fallback), a six-card grid with playing/plays/hearts/creator, and prominent Make CTAs.
- Optional `game.cover` URL added to `GameInfo`/record helpers (HTTPS or local loopback; validated/cleaned). `GameArt`
  renders the cover with `loading=lazy` + `no-referrer`, otherwise the old colour/mark art.
- Make a game can upload a cover (cleanPicture → uploadPicture → preview/remove). `publish-game.mjs` accepts `--cover`.
- Existing project feed, seasons, project cards, posts and HomeClips remain below the games; all existing Home
  test ids (`home-welcome`, `home-projects`, `home-search`, `home-compose`) preserved. App 2170, core 2560 (2558 pass,
  2 skip); Home smoke e2e passes.


## game2 — retro arcade skin

- Branch `game2`: kept the gradient background; added a CRT layer (faint 36px grid, scanlines, vignette), hard pixel shadows
  and chunky 4px corners (Tailwind radius vars), uppercase Geist Mono headings/buttons/chips/tab bar, terminal-style
  fields/sheets, brighter neon primary button, and a yellow selection. Implemented in `app/src/styles/retro.css`, scoped to
  `html.retro` (set on the document), with `app.css` only importing it. No component markup/copy changed.
- Verified on `http://127.0.0.1:3000/` at 390px: no sideways scroll, retro class active, mono headline and 4px glass
  radius computed; app 2170, app-check/build and the existing smoke e2e still pass.


## Open unofficial hosts + Developer console

- `BUZZ_GAME_OPEN_HOSTS=1` (Matchmaker `openHosts`): community hosts register without an allowlist; first-party/official
  host ids must still be explicitly allowlisted (`first_party_not_verified`). `/hosting` shows Official/Unofficial
  labels and a "not vetted — play at your own risk" note. Still the in-process host model; a host operator chooses its
  package digests; real Docker isolation/open arbitrary packages remains B1.
- `/studio` Developer console: signed-in developers see their playable projects with cover, host coverage
  (official/unofficial/none/linked), plays/hearts and links to game/store, edit, Make, Hosting and `/llms.txt`.
  Reachable from the Home discover strip and You → Developer console.
- game-rooms 26 tests; app 2174 (Studio 3 new), app-check/build pass; docs/env updated.


## Minimal Play analytics slice

- First-party anonymous `POST /api/analytics` (relay API), `play_analytics` table (migration 0078; schema snapshot +
  manifest) and `Db::record_play_analytics`; NIP-FI exempt; 1–20 events; allowlisted names; IDs 8–64; flat props ≤2 KiB.
- App `src/lib/analytics.ts`: random visitor/session ids in local storage, batched fetch, DNT + local opt-out, no-op in
  unit tests unless a sink is set. Instrumented visits, game open, play start, clip open/share, share click, item shelf
  view, buy start/confirm and publish success. You page has an "Anonymous Play analytics" opt-out.
- `scripts/play-analytics-report.mjs` + `just analytics-report` prints distinct-visitor funnel, D1/D7, per-game opens/
  plays/clip opens/clips, item funnel and creator activation via psql. Local smoke: 8 events accepted, bad id 400,
  report rendered; synthetic rows deleted. App 2176; game-rooms 26. No dashboard/third-party script.


## Godot web-export starter + Creaton VRM

- New `starters/godot-fps`: Kenney Starter Kit FPS (MIT/CC0) as a Godot 4.6 web-export starter, with the Creaton VRM
  avatar (canonical `.vrm` + `.glb` import copy; `V` third-person toggle; remote players use the same VRM),
  the Colyseus Godot SDK addon (macOS + Web; v0.18.10), and a small Colyseus `godot_fps` room package that relays
  player transforms (8 players, 20 Hz). `game.json` + export/package scripts; export 59 MB / zip 15.6 MiB.
- Verified: Godot 4.6.3 headless import/export; web build loads in Chromium (canvas; only pointer-lock error); a Godot
  client joined a standalone Colyseus room via `client.auth.set_token(ticket)` + `join_by_id`, sent `move` and left
  cleanly; Godot room test passes. Web export uses Extensions Support + thread_support=false because the SDK wasm is
  non-shared-memory. The network starter syncs player positions only; enemies/hits remain local until extended.


## Godot starter multiplayer loop

- `scripts/dev-host.mjs` (`pnpm -C starters/godot-fps dev:host`): serves the exported Godot client at `/g/dev/client/`
  and holds a Colyseus `godot_fps` room; prints player-1 and player-2 links (fake dev tickets `dev-Orb` / `dev-Nova`).
- `scripts/network.gd` converts Play's `http(s)` endpoint to `ws(s)` for the Godot Colyseus SDK, sets the join ticket via
  `client.auth.set_token`, joins by room id, and reads the player's own spawn position from state. Remote players are
  VRM avatars with name labels; spawn points are distinct per player. The Godot room reads `client.auth.name` (host
  auth) with options.name as fallback; the room holds itself open until the first join then auto-disposes.
- Verified with two headless Chromium clients in a real dev Colyseus room: both joined, state contained Orb and Nova at
  distinct spawns, both kept their names; the 3rd observer saw both. No page errors beyond the headless pointer-lock
  warning. Still player-transform/VRM sync only: enemies and weapon hits are local; the real Play game-host path needs
  an upload/host test (dev host uses fake tickets).


- Godot starter sync raised from 20 Hz to 60 Hz: client `SEND_INTERVAL = 1/60`, room `patchRate = 1000/60`, manifest tickRate 60. This is still a player-transform relay (no server simulation); Arena remains the authoritative 60 Hz combat reference.



## Godot FPS + Play e2e (60 Hz)

- Godot 4.6 Web export starter (`starters/godot-fps`) now has 60 Hz transform sync and a two-player dev host.
- Play integration fixes: `scripts/dev-host.mjs` onAuth must be **static** in Colyseus 0.18 (instance onAuth produced
  "Invalid seat reservation: missing name"); content host sends COOP/COEP (`same-origin` + `credentialless`, matching
  app) and both Play iframes delegate `cross-origin-isolated`; `GAME_PACKAGE_LIMITS.fileBytes` raised 32 -> 64 MiB for
  the ~41 MB GDExtension side.wasm; starter zip 15.6 MiB.
- Verified: published package ddd58dac… as record 1b7653c8…; real Play match via game-host; iframe
  `crossOriginIsolated=true`; two Godot clients joined the same 60 Hz room through a Play invite link.


## Authoritative PvP combat in the Godot FPS starter

- Server (`starters/godot-fps/server/index.js`) now owns PvP: adds health/score/alive to the schema; `fire` message
  with aim direction + weapon index; server-side fixed weapon damage/cooldown, ray/sphere hit test against living
  players, hit/kill `combat` broadcasts and 2 s respawn at the original spawn. 60 Hz state patches retained.
- Client (`scripts/network.gd`, `objects/player.gd`, HUD): sends fire with camera forward + weapon index; applies
  server health/score/alive to local HUD, crosshair flash on confirmed hit, hides crosshair when down, teleports on
  respawn; remote avatars follow alive/health and show a health label. Local enemies/NPC remain single-player targets.
- Limits kept explicit: movement is still client-reported/clamped, no server physics/prediction, and the server ray
  test has no map-geometry occlusion yet. Arena remains the 60 Hz movement/prediction reference.
- Verified: Godot room tests 2 pass (two-client shots: health 75 -> 0, score 1, respawn back to 100/alive at the spawn);
  Godot Web export compiles; published package 3b781605 as record d71979a7; real Play match, iframe COI true; a
  Colyseus observer shot the Godot client four times -> server state 0/dead, observer score 1, Godot log "down — waiting
  for respawn", then 2 s later 100/alive and log "respawned".


## Godot movement authority + client prediction

- Shared deterministic movement: `server/movement.js` + mirrored `scripts/movement.gd` — 60 Hz fixed step, 5 m/s XZ
  movement, bounds ±14, radius 0.42, flat floor y=0.5, gravity 20, double jump at 8 m/s, four approximated wall
  footprints. Server consumes sequenced `input` messages (up to 4 per tick, queue bounded 32, ack via
  `lastProcessedSeq`); client reports no positions.
- Godot client predicts every 60 Hz `_physics_process`, stores pending inputs, reconciles on each server snapshot by
  resetting to the server body and replaying unacked inputs; remote avatars are smoothed toward snapshots; death clears
  pending inputs and respawn teleports to the server position. Old single-player physics still runs when not in a Play
  match; local NPC/enemies remain local.
- Tests: Godot starter 5 (3 movement + sequenced input/jump + combat/respawn). Live Play e2e: two clients, COI iframe,
  held W in the Godot frame moved the server body from z=0 to z=-2.83 in ~0.9 s while the other player stayed put.
- Limits explicit: flat-floor/approximate wall model, no full 3D platform collision, no shot lag compensation or map
  occlusion yet.


## Unofficial hosting v1 (one-go slice)

- Open hosts: with `BUZZ_GAME_OPEN_HOSTS=1`, community hosts register/heartbeat without the shared host token; first-party/allowlisted ids still require the token (route auth + tests). Host offers are public: kind 37022 can be posted with NIP-98 without relay membership, and ingest accepts 37022/37023.
- Game page: `useGameHosts` reads `/hosts` immediately and merges signed 37022 offers separately; shows Official/Unofficial, region, room load and "signed offer". Each online host has "Play here"; `?host=<id>` is threaded through RoomPage/useGameMatch as `preferredHostId`, and game-rooms routes to that live eligible host or returns `preferred_host_unavailable`.
- Host offer/receipt publishers now sign NIP-98 with the host key (they previously posted unauthenticated to /events).
- Production: open hosts enabled; community seed host at `https://community.creaton.io` (kind community, no host token, own offer key) is live alongside first-party; game page shows both and choosing community host produced a room on `wss://community.creaton.io` with COI/canvas.
- Not in this slice: player upvotes (needs a per-player participation proof; current match receipts lack player identity), B1 Docker isolation.


## Host vouches + seeded reputation (v1/v2 first slice)

- Participation: host room wrapper reports verified ticket joins to `POST /matches/:matchKey/participants`; game-rooms keeps per-match participants, returns `hostId` in the match response, and only a reported participant ticket can vouch.
- Vouches: `POST /hosts/:id/vouches` with the ticket (never the raw ticket in public events) — one per player per host/game; persisted to `/data/host-vouches.json` on the game-rooms volume. `/hosts` exposes `vouches` and `trustedVouches`; game page shows them and Room has a "Vouch for this host" control.
- Counts are idempotent; trusted = operator seed set (`BUZZ_GAME_TRUST_SEEDS`) or a player who joined a first-party host. This is a two-step seeded-trust prototype; it is not yet a Trustgraphs ZK proof or PageRank. The vouch rows are the edges a Trustgraphs program can consume later.
- Verified in production: choosing community host, joining, clicking vouch -> 1 vouch / 1 trusted; `/hosts` shows community-host 1/1 and first-party 0/0. game-rooms 30 tests, game-host 40, app 2176.


## Godot arena fixes + Sky Run

- Arena collision parity: removed the raised Kenney platforms, scaled the main grass floor to 20.8 m, set the shared
  `FLOOR_Y=0` and `WORLD_HALF=10`; server walls now carry top heights and `rayWorldDistance` blocks shots by the same
  boxes + floor. Removed the Creaton NPC script/node; local Kenney enemies are freed when a Play match joins.
- Shot feedback: `fire` sends `viewTick`; server keeps 90 ticks of body history and rewinds targets (lag compensation).
  Every accepted shot broadcasts `shot` with origin and clipped endpoint; client draws a short emissive tracer.
- Sky Run (`G`): server `mode` 0/1, generated platforms/enemies in state, `applySkyMovement` shared JS/GDScript (platform
  landing, fall respawn to last platform, maxPlatform score), infinite next-platform/enemy generation when the last
  platform is reached, scoreboard label, platform/enemy meshes. Arena hidden in Sky Run; level returns on toggle.
- Verified: Godot room tests 6 (added Sky Run generation + enemy kill); Godot import/run parse clean; web export built;
  two Godot Chromium clients saw `mode=1`, 4 platforms, 3 enemies after observer switched; no page errors. 


- Sky Run is now the **default mode** on new Godot rooms (`mode` default 1, `startSky()` in `onCreate`); the room starts with generated platforms. Added a HUD **Arena / Sky Run** button, plus G handling with `physical_keycode`, so the toggle no longer depends on keyboard focus; input is consumed once. Godot room tests 6 (arena tests explicitly switch to mode 0); web export rebuilt; a new Chromium player measured state mode 1, 4 platforms, 3 enemies.


- Sky Run enemies now use the original Kenney `enemy-flying.glb` character (not an orange sphere), float off alternating
  sides of the platform, and are server-owned shooters (nearest living player in 14 m, 5 damage every 1.2 s, clipped
  shot trace). Verified in Chromium: default mode 1, 3 enemies, player health dropped to 15 after 2.8 s, no page errors;
  Godot tests 6.


- Sky Run enemy fire was effectively sticking to the nearest player; it now rotates across living players in range so both
  players take fire. Killed enemies respawn on their platform after 2.5 s (skyRunId-guarded timer, stopped by mode/reset).
  Test verifies respawn; live two-Godot check: Orb 75, Nova 45, Observer 90 health after 2.8 s.


- Found the cause of the invisible enemy fire: the Godot Colyseus SDK has no `room.on_message(name, cb)` helper; that call never registered, so `shot`/`combat` handlers never ran even though health state was dropping. Switched to `room.message_received.connect(_on_message)`, dispatching `combat`/`shot` by type. Enemy shots now draw red tracers (0.10 wide, 0.32 s) + muzzle flash and a red HUD damage flash; damage softened to 3 per 2 s. Verified the Godot console received 15 enemy-shot callbacks in 11 s; tests 6; rebuilt.


- Sky enemies now move in server-authoritative orbits/bob around their platform side (server updates x/y/z every 60 Hz tick; client
  renders state positions); no more stationary shooters. Test asserts enemy position changes; docs updated; 6 tests.


- Sky enemies now receive a server-computed `yaw` toward the player they shoot; the Godot client applies it to the enemy model, so they visibly aim at the target instead of always facing the same way. Combined with orbiting motion and shot traces.


## Split Arena and Sky Run into two games

- `GodotFpsRoom` now has subclasses `GodotArenaRoom` (mode 0) and `GodotSkyRoom` (mode 1). `server/arena.js` and
  `server/sky.js` export them as the `room`; the room-name manifests are `godot_arena` and `godot_sky`.
  New `game.arena.json` → "Creaton Arena"; `game.sky.json` → "Creaton Sky Run"; old `game.json` removed.
- Removed the in-game mode message, G handling and HUD Arena/Sky Run button. The shared Godot client still adapts from
  server state (mode/platforms/enemies), but each room is locked to its game.
- `make-package.mjs` writes `dist/godot-arena.zip` and `dist/godot-sky.zip` (19 files each, 15.6 MiB); old
  `godot-fps-starter.zip` no longer produced. `dev-host.mjs <arena|sky>`; scripts `dev:host:arena` (4186/3131) and
  `dev:host:sky` (4187/3132). Removed the unused dev-room script/package script.
- Tests 6 pass with the two room names; live check: Arena state mode 0/no platforms, Sky state mode 1/platforms 4/enemies 3,
  no page errors.


- Sky enemy aim now tracks the rotating target with a 1.1 rad/s turn-rate clamp instead of snapping to the target when
  firing. Shots fire along current yaw; if the off-aim angle exceeds the hit cone the shot misses (and if not, a 25%
  random miss still applies). Damage 2 per hit every 2 s; slow aim makes strafing players naturally produce misses.


## Sky Run audit + Superhot pass

- Bug: fixed `y < -10` fall limit would respawn on legitimately descending platform chains; fall limit is now 8 m below
  the last reached platform (JS + GDScript mirrored). Kill-respawn now returns to the player's last platform rather than
  platform 0. Sky x/z bounds widened to ±60 for random walks.
- Platform generator: next platform is now random in any direction; 55% drop (0.4–2.0 m down) / 45% rise (0.15–0.8 m
  up), distance 2.9–5.2 m depending on rise/drop, random sizes 2.4–3.5 m, rejects overlaps; initial 4-platform chain uses
  the same generator. 
- Superhot feel: enemy orbit/aim/fire pause after 1.2 s without player movement and resume on an input; scoreboard says
  TIME MOVES WHEN YOU MOVE; platforms now stark white/ice slabs with a faint glow.
- Tests 7 (new pause/resume test; Sky hit test made deterministic by freezing and removing intervening enemies).
