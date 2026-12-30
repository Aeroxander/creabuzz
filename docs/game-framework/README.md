# Creaton Game Framework

> **v0.2 honest label:** a federated game-world protocol and reference world SDK with **signed player sessions,
> player-chosen hosting, consenting portals and a browser-visible cross-host travel flow** — still not a full
> metaverse network or complete developer framework.

This directory documents the generic world kernel built on branch `gameframework`. The north-star application —
a Harvest Moon / Animal Crossing-style cozy MMO — is the **first game to build on** this layer, not the shape of the
kernel. Claims, plots, crops and seasons are optional modules; the no-claims Plaza proves the protocol works without
any of them.

The plan is in [PLANS/GAME_FRAMEWORK.md](../../PLANS/GAME_FRAMEWORK.md). This page describes what is actually
implemented and verified.

## Package boundaries: one kernel, genre packages

- `packages/game-framework` (protocol), `packages/game-world-sdk` (interest/commands/persistence/host builders),
  `packages/game-claims` (optional claims primitives) and `packages/game-play` (shared character/collision/interaction
  rules) are **genre-neutral** and stay that way. A racing or FPS world reuses them.
- `packages/game-mmorpg` is the first **genre package** (persistent-world MMORPG/farm): the host config, authoritative
  runtime, save schema, Garden/claims integration, NPCs, quests, trades, coins, seasons, pests, world environment and
  demo worlds that used to be inside `services/world-rooms`. It is a consumer of the SDK, not a second framework.
- `packages/game-client` is the browser-safe **world-client SDK**: verified `/worlds` and `/directory` discovery,
  session/portal-consent signing over a caller-supplied Nostr signer, the Colyseus connection and command envelope,
  and the export → ticket → accept → import flow. It contains no farm rules, React or renderer code.
- `packages/game-gallery` is the minimal second **genre package** (a persistent tag wall). Together with the farm it
  proves that genres share the host transport and client SDK without sharing game rules.
- `services/world-rooms` is now the **generic host service**: Colyseus/HTTP transport, signed manifests and offers,
  directory, portal/export/import routes, host-local social/moderation and the CLI. It depends only on the
  `WorldHostAdapter`/`HostedWorldRuntime` seam in `@creaton/game-world-sdk`; its source imports no genre package.
  The farm and gallery adapters plug in through the CLI (`--adapter`), and the reference tests exercise both.
- **One package per genre, built lazily — never a framework fork per genre.** `game-mmorpg` exists because the
  persistent Plaza/Garden worlds are real. `game-fps` / `game-racing` are deliberately not pre-built; they would bring
  their own tick/input/simulation adapters (deterministic rollback for racing, high-rate authoritative input for FPS)
  and share only the protocol/SDK.
- **Framework freeze (2026-12):** no new gameplay features go into the kernel, SDK, `game-claims`, `game-play` or the
  host service. New cozy-MMO features go into `game-mmorpg`; `services/world-rooms` changes only for generic transport
  fixes or the adapter seam (now in place). This keeps the framework surface stable for the next genre.

## What is implemented

| Layer | Location | Status |
| --- | --- | --- |
| Protocol kernel | [`packages/game-framework`](../../packages/game-framework) | JCS + SHA-256 hashing with domain separation, Nostr secp256k1/BIP-340 server identity, ruleset descriptors, signed world manifests (including an optional opaque signed `gameplay` descriptor), operator binding, key-rotation records, **signed player session proofs (kind 27000)**, player-consented portal tickets, typed soft-export envelopes, command envelopes, value classes, Nostr world-offer template (kind 37025), extension interfaces |
| Generic world SDK | [`packages/game-world-sdk`](../../packages/game-world-sdk) | Spatial interest grid with radius hysteresis, idempotent command router with bounded per-player cache, atomic JSON snapshots, single-writer instance lock, world clock + seeded PRNG, transfer replay ledgers (portal nonces, export ids, auth proof ids), explicit soft-import modes, host manifest/offer/health builders, optional feature-module hooks |
| Optional claims module | [`packages/game-claims`](../../packages/game-claims) | Land-claim primitives: centered x/z rectangles, overlap/point queries, roles (owner/co-owner/trusted/visitor) and permissions, role grants, transfer, owner exit/promotion, inactivity/absolute reclaim. **Integrated into Garden** (`claim`/`unclaim`/`plant`/`water`/`harvest` plus `assign-role`, `remove-member`, `transfer-claim`, `leave-claim`); Plaza stays claim-free. |
| Persistent-world genre layer | [`packages/game-mmorpg`](../../packages/game-mmorpg) | First genre package, extracted from the reference host: world config + authoritative runtime, optional claims/garden (`@creaton/game-claims`), energy, seasons, an opt-in shared day calendar with a 15-crop table, watered-night growth, tilling, daily stamina, a 15-seed shop, next-day shipping payout and camp cooking, pests, tools and coin upgrades, NPCs with A* routes/schedules/utility AI, dialogue trees and quests, barter trades, host-local coins and opt-in host-local villager friendship hearts (talk/trade/quest gains, persisted per player, `self.friendship`), original farm-animal NPCs (Biscuit the dog, Nutmeg the hen, Clover the cow, Poppy the sheep) through the same route/talk/friendship seams, day/night + weather environment, and the Plaza/Garden demo worlds with the HM-inspired farmstead/store/nature scenes (plus the older Baku/homestead/Quaternius packs). **112 package tests.** |
| Reference host service | [`services/world-rooms`](../../services/world-rooms) | Generic Colyseus + HTTP transport that loads a genre through `WorldHostAdapter` (farm and gallery are the two consumers): signed manifests, `/offers`, `/health`, **seed-host `/directory`**, relay offer publish/query, auth-gated portal accept and soft export/import, host-local private social/reports, admin ban/mute/kick, one room per world, CLI and a deterministic in-memory simulator/CLI over the farm runtime (`sim/`, 9 tests) with drop/duplicate/delay/restart/save-fault injection and exact event replay. `/worlds` common fields are host-owned; genre extras come from `adapter.worldInfo(runtime)`. **524 host tests (515 integration + 9 simulation).** |
| Browser world SDK | [`packages/game-client`](../../packages/game-client) | Browser-safe verified `/worlds` and `/directory` discovery, signed session proofs/portal consent over an injected Nostr signer, `WorldConnection` (join, interest/event callbacks, command envelopes, leave/reconnect-friendly teardown), and the high-level portal travel flow. No Node, React or One Game imports. **23 tests.** |
| Second genre + second client | [`packages/game-gallery`](../../packages/game-gallery) + [`gameweb` `/lab/gallery`](../../gameweb/src/features/lab/GalleryLab.tsx) | Persistent host-authoritative tag wall on the same adapter/SDK: join, interest, `postTag`/`removeTag`, per-player tag caps, soft display-name export/import, portal acceptance, moderation and JSON persistence. The deliberately quiet `/lab/gallery` page uses only `@creaton/game-client` and the gallery interest/command shapes; it proves a second genre and client without adding farm code. **30 tests.** |
| Reference client | [`gameweb` `/lab/world`](../../gameweb/src/features/lab/OneGameWorldLab.tsx) (+ [`world/` components](../../gameweb/src/features/lab/world/)) | World-agnostic One Game client built on `@creaton/game-client` in a **game HUD** (top-left profile + Friends drawer, top-right Menu + Close, right Nearby, bottom-left Pocket, bottom-centre contextual actions, bottom-right Chat with emotes; in-menu World & travel / How to play / Settings / Lab tools; URL-less auto-connect remembering host/world, Garden preferred; responsive mobile HUD; Close → `/play`, app tab bar hidden): discovers worlds, verifies manifest signatures/expiry via the linked framework, signs player session proofs and portal consent events, joins a shard, renders interest-filtered players and plots, **signed gameplay manifests, camera-relative prediction with shared host collision + reconciliation, walk input intents, host-simulated jump, proximity E interaction for Garden plots, host NPC dialogue (including branching dialogue choice buttons and a quest tracker for active/done and chained quests) and bench rest spots, interpolated remotes and host-event Use replay**, **skinned HM-inspired farmer player avatar (sprout fallback), five-cast villager rigs (Wren/Pip/Bram/Tilly), five-stage crop atlases, a four-batch instanced-grass meadow and follow/orbit camera**, **host-advertised HM farmstead/village-store/nature scene composition (58 Garden / 54 Plaza props, 11/7 boxes and 14 circles) plus the older café/homestead/Quaternius packs**, **Garden Seed/Pocket, optional Energy and Season HUD, a shared-calendar date/clock/weather forecast chip, daily tilled plots, dynamic crop seed options/inventory, shipping card with cutoff and pending payout, a Cookbook menu tab with recipes, prepared dishes and Eat buttons, day/night clock, weather readout with forecast/growth/waters-crops hints and daylight/rain overlays, Tools HUD, a Trades row for the focused merchant (18 demo trades), live FPS/draw telemetry and a persisted low-power render mode (30 fps cap, dynamic resolution; default on narrow/touch viewports)**, **automatic reconnect/resync after a host restart**, **on-screen touch controls for coarse-pointer/narrow viewports**, chat, emotes, Garden actions, **portal travel UI** (seed directory → export → consent → ticket → accept → optional soft import → join another host), **Friends & Safety** (mutual NIP-02 follows, invite link, private NIP-51 mutes), **Private social & groups** (host-local friends/blocks/groups/reports), WebGPU fallback. `/lab/moderation` is the operator report/moderation lab; `/lab/one-game`, `/lab/assets` and `/lab/engine` remain |
| Two-host federation proof | [`services/world-rooms/test/federation.test.ts`](../../services/world-rooms/test/federation.test.ts) | Two independent CLI processes, same ruleset; signed auth for join/accept/export/import; player-consented portal A→B; replay and ruleset-mismatch refusal; soft export A→B with overwrite/replay refusal; claims stay local |
| 3D asset pipeline spike | [`gameweb` `/lab/assets`](../../gameweb/src/features/lab/OneGameAssetLab.tsx) + [`scripts/world-assets/spike`](../../scripts/world-assets/spike/README.md) | Baku headless-Blender/Psychoscript generates an original low-poly tree, five turnip growth stages and a café set (8 static GLBs); a Node-generated, Baku-previewed skinned **sprout** adds five clips (Idle/Walk/Run/Jump/Use). GLBs load into live One Game labs and Baku previews/contact sheet are shown. The original spike has 9 GLBs / 16,106 tris / ~1.1 MB; the **homestead pack** (`scripts/world-assets/homestead`) adds 4 GLBs (well, bench, lantern, fence) / 2,274 tris / 149.6 KB / 5 previews; the **villager pack** (`scripts/world-assets/villager`) adds three skinned palette variants on one 15-joint/5-clip rig — **Wren** guide, **Moss** gardener and **Pip** merchant (3 GLBs, 3,054 tris each; 9,162 tris, 1,066,796 bytes, 8 previews). The **nature pack** (`scripts/world-assets/nature/`) is the first textured third-party CC0 pack: 8 curated Quaternius Stylized Nature MegaKit models (oak-tree, pine-tree, bush, flower-bush, flowers, grass, rock, mushroom) converted to GLBs with embedded 512px base-colour textures (14,783 tris, 20,809 verts, 1,500,392 bytes, 12 textures, 9 previews; gltf-transform 4.5.1 + Baku previews; see its README/CREDITS). All three newer packs have their own validator/manifest; Khronos glTF-Validator reports 0 errors/warnings on them (nature adds 2 non-power-of-two texture infos), for **24 GLBs / 42,325 tris / 32 previews** (original procedural packs 16 GLBs / 27,542 tris / 23 previews; nature 8 / 14,783 / 9). The multiplayer `/lab/world` renders players as sprout, host NPCs with their selected villager rig (`wren`/`gardener`/`merchant`), café/homestead props and all eight textured nature props via host `scene` props (garden 45 props, plaza 46) with matching host collision in the demo configs (11 circles per world); scene props are unsigned presentation and derive no collision. The **HM-inspired original packs** (2026-12-29; `scripts/world-assets/hm-{crops,nature,buildings,characters,ground,animals}/`) supersede those visuals in the lab and add **46 GLBs / 153,257 tris / 12.9 MB / 74 previews**: 19 five-stage crop atlases (15 crops + 4 flowers; 51,705 tris), 12 nature props incl. instancing grass tufts (8,663 tris), 6 buildings (farmhouse, barn, coop, shipping bin, windmill, village store; 30,951 tris), 5 rigged characters (farmer, Wren, Pip, Bram, Tilly; 15-joint/5-clip; 38,282 tris), 4 rigged farm animals (Biscuit the dog, Nutmeg the hen, Clover the cow, Poppy the sheep; Idle/Walk, plus Run for the dog; 23,656 tris) and the meadow ground texture. All original procedural work (no downloaded/extracted HM assets), Khronos 0 errors/0 warnings, byte-identical rebuilds. `/lab/world` now renders players as farmer (sprout fallback), NPCs with cast rigs (Guide→Wren, Moss/Tilly→Tilly, Pip→Pip, Bram→Bram, Biscuit→dog, Nutmeg→hen, Clover→cow, Poppy→sheep), crops from five-stage atlases and **58 Garden / 54 Plaza** HM props (11/7 boxes, 14 circles) over a four-batch instanced meadow. Combined asset library: **70 GLBs / 195,582 tris / 106 previews**; the older villager and Quaternius packs remain in the catalogue for compatibility |
| Original farm-animal pack | [`scripts/world-assets/hm-animals`](../../scripts/world-assets/hm-animals/README.md), [`gameweb/public/world-assets/hm/animals`](../../gameweb/public/world-assets/hm/animals/manifest.json), [preview sheet](images/one-game-world-lab-farm-animals.jpg) | **Part of the 46 HM-pack GLBs above:** four original skinned GLBs (dog, hen, cow, sheep), 2.54 MB, 5,688–6,280 tris, 17/14/18/19 joints, Idle 2.4 s + Walk 1.0 s (dog also Run 0.8 s), +Z, feet at y=0, no textures/external files. Khronos glTF-Validator 0 errors / 0 warnings / 0 infos; byte-identical rebuild; 8 Baku previews. Host Garden demos use them through existing NPC routes/talk/friendship only (Biscuit talkable, the other three silent); no livestock care/produce yet. Reference-only study: [BTN_REFERENCE.md](BTN_REFERENCE.md). |
| One Game capability spike | [`gameweb` `/lab/engine`](../../gameweb/src/features/lab/OneGameEngineLab.tsx) + [ONE_GAME_CAPABILITY.md](ONE_GAME_CAPABILITY.md) | Proven in Chromium: skinned GLB clips + crossfade, custom character controller with circle/AABB collision and wall sliding, pointer ray-picking, proximity/`E` interaction, Web Audio. Gaps: no built-in character controller, animation state machine/IK, nav/terrain, streaming music; Jolt ships in the One runtime but `one/game/physics` does not resolve in the web build (One 3.27.1 bundler defect); WebGPU only. Verdict: viable web client with a custom gameplay layer. **One Game is the single planned client; Godot is only a decision-trigger fallback, not a parallel client** |
| One Game gameplay layer | [`packages/game-play`](../../packages/game-play) (`@creaton/game-play`, shared by host + web) + [`/lab/play`](../../gameweb/src/features/lab/OneGamePlayLab.tsx) + [ONE_GAME_GAMEPLAY.md](ONE_GAME_GAMEPLAY.md) | Pure, tested modules: XZ collision with wall sliding, character controller (walk/run/jump/gravity/grounding/events), five-state animation machine with real Idle/Walk/Run/Jump/Use clips, proximity interaction, grid A* + waypoint follower, and a local till→plant→water→grow→harvest farm loop. Host imports it for the `walk` CharacterController simulation (collision, jump/gravity, `y` broadcast), authoritative `interact` and proximity checks, NPC A* routes and the shared 2.5 m talk-range helper; `/lab/world` imports it for prediction, avatars, animation, E plot/NPC focus prompts and interpolated remotes, replaying `Use` from host `player:action`/Garden events; `/lab/play` is the full solo Sprout Hollow lab (Baku tree/café/crops, A* NPC, farm loop, audio). Browser-verified across both labs; legacy `move` is disabled by default (`allowLegacyMove` opt-in), and manifest-carried collision/interaction data is verified by the browser |
| Open-air light study | [`gameweb` `/lab/vale`](../../gameweb/src/features/lab/openair/OpenAirLab.tsx) + [OPEN_AIR_STUDY.md](OPEN_AIR_STUDY.md) | **Separate visual study, not a host world.** New procedural ridge, waystone, valley and far-ridge geometry; 605 tall-grass clumps with a wind vertex hook; banded direct light via a custom `Scene.LightInput` hook; four light presets (Dawn/Day/Dusk/Rain) over sky, fog, grade and bloom; minimal overlay with clean `?ui=0` photo state. Uses only existing original/CC0 art plus new lab geometry. Measured 60 fps / 125 draws at 1600×1000 and 390×844; 0 asset warnings; no host, save, traversal or gameplay. The farm and gallery remain unchanged; screenshots and human-review limits are in the brief. |
| In-browser Blender asset agent | [`gameweb` `/lab/blender`](../../gameweb/src/features/lab/blender/BlenderLab.tsx) + [BLENDER_LAB.md](BLENDER_LAB.md) | First working slice of the browser AI-asset request: headless **Blender 5.3 WebAssembly** (bpy/Python, numpy, glTF, CPU Cycles) in a worker plus a provider-agnostic agent loop driven by an OpenAI-compatible model. BYOK URL/key/model stay in browser localStorage and go directly to the chosen endpoint; scripts run locally in the WASM worker. Auto-exported GLB + `.blend` + 512 JPEG preview; six-step cap, timeouts, Stop and New asset. Runtime served by an API route with COOP/COEP/CORP; `bun run blender:runtime` installs it. Browser E2E passes with a scripted stub (deliberate failure → corrected step → downloads); 8 helper tests. No hosted model, full Blender UI, asset publishing or real-LLM quality check yet; `@knervous/blender-web` is GPL-3.0-or-later from an open contributor PR. |
| Social-town visual direction | [`gameweb` `/lab/town`](../../gameweb/src/features/lab/town/TownLab.tsx) + [SOCIAL_TOWN_FOUNDATION.md](SOCIAL_TOWN_FOUNDATION.md) | Chunks 1 + 1b of the Second Life/VRChat × Harvest Moon/Animal Crossing direction: **Alderwick**, a golden-hour home and common with six Alderwick buildings (five re-skinned originals + new meeting house), 5 recut cast rigs, 6 props, 8 trees, 6 flower groups, 175 grass clumps and new path/plaza/approach/notice-board geometry. Quiet resident HUD plus cream sheets for invitation, founding preview, Town, People, Roles and Invite. New cast/town-kit packs under `gameweb/public/world-assets/alderwick/` (see [cast generator](../../scripts/world-assets/alderwick-characters/README.md) and [kit generator](../../scripts/world-assets/alderwick-kit/README.md)). 60 fps / 1137 draws at 1440×900; 44 px controls; 390×844 fit; focus-trapped sheets; 5 helper tests. All residents/plots/projects/roles/invite codes and the founding preview are local illustrative data; no host, persistence, live founding/invites, multiplayer, chat/voice or UGC. Human art review still needed. Recommended next: real town/social core; glTF 2.0 now, VRM/WebXR/voice/DID as later standards, no Hubs/Vircadia port. |
| Docs | this directory | Protocol envelope, hosting guide, threat model, extension points |

## What is intentionally not done yet

- No on-chain wallets, hard assets, marketplace, bonds or L2 settlement. Hard assets are a **value class and a seam**,
  not a live feature. No token design.
- No TEE, WAVS, ZK, Trustgraphs proof, Jev/LLM runtime, or full MMO simulation. See [THREAT_MODEL.md](THREAT_MODEL.md)
  and [EXTENDING.md](EXTENDING.md) for where each belongs.
- No production hosting claim. The host is a local reference: JSON snapshots, one shard per world, no automatic
  deployment, backups are a documented operator procedure, and manifests are static for the host's lifetime (restart
  to reissue; no hot rotation yet).
- **Authentication is signed session proofs, not relay login.** Joins, portal acceptance, exports and imports require a
  single-use kind-27000 proof signed by the player's Nostr key (purpose `social` covers the host-local social/report
  endpoints); portal consent is also a kind-27000 Nostr event, so
  NIP-07/passkey signers can consent and travel. The gameweb account UX now supports passkey, local key, recovery key
  and a browser-extension (NIP-07) account mode; host auth does not need NIP-42. Replay is tracked in persisted ledgers.
  Still missing for public hosting: account-level revocation/rate limiting, relay/NIP-42 auth for social writes if
  needed, and a hardened public service. `/portals/issue` is protected by the player's consent event, not by a session
  proof. Do not treat the reference host as hardened production infrastructure.
- Kind **37025** is registered as `KIND_WORLD_OFFER` and **27000** as ephemeral `KIND_PLAYER_SESSION_PROOF`; relay
  ingest/scope/public-publish handling for 37025 is implemented in the repository, and the host can publish offers via
  `offerRelayUrls` and discover relay offers via `directoryRelayUrls`. **Production relays must be redeployed** for
  this to work. `/offers` remains a local signed JSON view; discovered offers are still unranked and not trusted for
  portals. Session proofs/portal consent events are local and never published or stored.
- No full social network or **portable/cross-host** social graph. The host now has a host-local private layer — friend
  requests, directed blocks, groups/towns with owner/moderator/member roles, player reports and operator resolution —
  alongside the Nostr mutual-follow friends/private mutes in the lab and host-wide admin ban/mute/kick. Still absent:
  player moderator roles, report audit/appeals, cross-host moderation lists, rate limits/spam controls, global ranking,
  creator pipeline and a finished cozy game loop beyond these reference worlds. `/directory` aggregates own,
  trusted, configured peer and relay-discovered offers. `docs/` and the interfaces reserve those seams.
- The **gameplay layer is partially integrated**: the host simulates `/lab/world`'s `walk` input intents with the shared
  `CharacterController` (collision, acceleration, authoritative jump, stale-input stop) and broadcasts `x/z/yaw/y`,
  range-checks Garden `interact`/E and emits generic `player:action` + Garden events with the actor so `/lab/world` can
  replay remote `Use`; the client predicts with the shared rules, renders skinned sprout avatars, uses camera-relative
  controls with reconciliation and interpolates remote positions. Collision, bounds, player radius, interaction range
  and default spawn are signed into each manifest's `gameplay` descriptor (tamper-checked); `/worlds` mirrors them for
  older clients and `/lab/world` verifies the manifest (signature/expiry/server+world binding via the linked framework)
  before using the manifest copy; tampered worlds are dropped and unverified joins are refused. Still missing:
  portal-carried gameplay trust (each target host enforces its own signed rules) and slopes/steps/physics; the lab's
  standalone `FarmModel` remains a separate solo reference. Legacy absolute `move` is disabled by default (`allowLegacyMove` opt-in);
  browser session-proof/portal-consent templates and command envelopes are built by the shared framework and signed by
  the app's signer. The controller is flat-ground (height seam
  only), animation is a five-state machine, and navigation is a static grid; slopes/steps, Jolt rigid bodies, save/load
  and villager behaviours are future work.

## Architecture at a glance

```
┌────────────────────────────────────────▼────────────────────────────────────────┐
│ services/world-rooms — generic host service (transport, portals, directory,      │
│ social/moderation, CLI); loads one genre through WorldHostAdapter                │
│  ┌──────────────────────────────────────────────────────────────────────────┐    │
│  │ @creaton/game-mmorpg (farm)  ·  @creaton/game-gallery (tag wall)         │    │
│  │ genre configs · runtimes · game rules · manifests · interest shapes      │    │
│  └───────────────────┬──────────────────────────────────────────────────────┘    │
│        InterestGrid · CommandRouter · JSON snapshot · InstanceLock              │
│        TransferLedger · SoftStateImporter · WorldClock · manifests/offers       │
└───────────────────────────────┬────────────────────────────────────────────────┘
                                │
┌───────────────────────────────▼────────────────────────────────────────────────┐
│ @creaton/game-framework + @creaton/game-world-sdk — genre-neutral kernel + SDK  │
│  JCS + SHA-256 · BIP-340 server signatures · ruleset hash · signed manifest      │
│  portal tickets (server + player consent) · typed soft exports · commands        │
│  Nostr kind-37025 offers · value classes · interest/commands/persistence         │
└─────────────────────────────────────────────────────────────────────────────────┘

```

Colyseus carries live world messages. **Nostr is the planned directory/identity/social layer**; the protocol does not
depend on a relay at runtime. JSON snapshots are the v0 persistence seam; Postgres is next. The protocol is
engine-agnostic; `one/game` is only the reference client. `@creaton/game-client` is the browser-side contract for
verified discovery, session proofs, commands and portal flow; `/lab/world` and `/lab/gallery` both consume it.

## Quick start

Run the reference host and client locally:

```sh
# terminal 1 — world host with Plaza and Garden (defaults to port 4200)
cd services/world-rooms
pnpm exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --port 4200

# terminal 2 — One client
cd gameweb
one serve --port 3100
# open http://localhost:3100/lab/world   (no query string needed; local default host 127.0.0.1:4200, Garden preferred)
# optional deep link: http://localhost:3100/lab/world?host=http://127.0.0.1:4200&world=garden
```

The host writes snapshots and its server key under `services/world-rooms/.data/world-host` by default. Use
`--data-dir <dir>` to put state elsewhere and `--config <file>` to describe worlds.

For two independent hosts on one machine, see [examples/federation](../../services/world-rooms/examples/federation) and
the [hosting guide](HOSTING.md#federation-demo).

## Test / verification commands

```sh
. ./bin/activate-hermit

pnpm --filter @creaton/game-framework check
pnpm --filter @creaton/game-framework test

pnpm --filter @creaton/game-world-sdk check
pnpm --filter @creaton/game-world-sdk test

pnpm --filter @creaton/game-claims check
pnpm --filter @creaton/game-claims test

# first genre package (112 tests), second genre (30), browser SDK (23) and host suite (524; 636 with the farm genre)
pnpm --filter @creaton/game-client check
pnpm --filter @creaton/game-client test
pnpm --filter @creaton/game-gallery check
pnpm --filter @creaton/game-gallery test
pnpm --filter @creaton/game-mmorpg check
pnpm --filter @creaton/game-mmorpg test
pnpm --filter @creaton/world-rooms check
pnpm --filter @creaton/world-rooms test

cd gameweb
one check
one test
node scripts/test-unit.mjs   # portable 169-test run without the One binary (Node 24 + installed tsx shims)
one build
```

What the tests cover, mapped to the acceptance list:

- **Kernel:** forged signer, tampered manifest, expired manifest, wrong expected key, operator-binding requirement,
  key rotation, portal signature/consent tampering, expiry, ruleset mismatch, wrong target world/shard, replay via nonce
  ledger, hard/IOU/reputation values rejected at any nesting depth in an export, payload tampering, command envelope
  binding and expiry, kind-37025 offer signature/tag/expiry checks, and 10 kind-27000 player-session proof tests
  (valid, wrong/tampered signer, wrong server/world/shard/purpose/player, expiry, future skew, lifetime cap, replay,
  malformed tags/content).
- **SDK/runtime:** interest radius + hysteresis, long distances, observer removal, deterministic clock, atomic
  persistence and corrupt/validation refusals, single-writer lock and stale-lock reclaim, command dedupe/TTL/identity/
  routing, same-command replay without re-execution, transfer ledger round-trip, restart reload, portal consume/replay.
- **Claims module (now integrated into Garden):** overlap/edge/containment geometry, creation/limits/idempotency,
  role hierarchy and per-action permission overrides, role grants/removals, transfer and retention policy, owner
  exit/promotion/release, activity touch, absolute/inactivity reclaim, JSON round-trip and prototype-key safety.
- **Worlds:** Plaza has no claims and no claim commands; Garden double-claim, overlapping-claim, unauthorized
  plant/water/harvest, role grants (co-owner/trusted/visitor), transfer, owner exit/promotion, inactivity reclaim,
  time-gated growth, harvest inventory, duplicate harvest, claim/crop absence from exports; Garden and Plaza run on
  the same protocol/client.
- **Host integration:** manifests/offers/health/directory, seed-host `/directory`, relay offer publish/query (mock relay,
  NIP-98), host moderation ban/mute/kick with persistence, admin CORS preflight, two Colyseus clients seeing each other in range,
  movement, chat, duplicate chat replay, spoofed identity refusal, Garden claims mirrored to a second client, HTTP
  export/import replay and overwrite refusal, portal issue/accept/replay/ruleset refusal.
- **Private social (host-local):** social-purpose auth, friend request/auto-accept/accept/decline/remove, directed
  blocks with no blocker leakage and unblock, open vs invite-only groups, invite/join/leave, owner promotion, role
  grants and moderator limits, report filing, admin report queue/resolution with dismiss/mute/ban, persistence and
  failure rollback, banned-actor refusal, plus browser evidence for the gameweb social and moderation panels.
- **Federation:** two independent CLI host processes on different ports, same ruleset, source consent signature,
  target single-use ticket, wrong-ruleset ticket refusal, changed-ruleset target refused at issue, soft export/import
  and replay/overwrite refusal, imported profile name used when joining the target, offers from both hosts, and fresh
  signed session proofs for each join/accept/export/import (missing/invalid/replayed proofs rejected; admin bypass only
  when a token is configured and correct), and both hosts' seed directories converging on the two manifests.
- **Asset packs:** Baku 0.7.5/Blender EEVEE produced 8 static GLBs and 9 previews; a Node-generated skinned sprout adds
  a 9th GLB with five clips (and a Baku preview), for 9 GLBs / 10 previews / 16,106 tris total. The **homestead pack**
  (`scripts/world-assets/homestead/`) generates well, bench, lantern and fence (4 GLBs, 2,274 tris, 149.6 KB, 4
  previews + contact sheet), and the **villager pack** (`scripts/world-assets/villager/`) generates three palette
  variants — **Wren** guide, **Moss** gardener and **Pip** merchant (3 GLBs sharing a 15-joint/5-clip rig; 3,054 tris,
  6,570 verts and 18 material slots each; 9,162 tris, 1,066,796 bytes, 8 previews; Wren byte-identical before/after) —
  through a Node glTF generator + Baku previews, each with its own validator/manifest. Khronos glTF-Validator reports
  zero errors/warnings on all seven homestead/villager assets, and their rebuilds are byte-identical. The **nature
  pack** (`scripts/world-assets/nature/`) is the first textured third-party CC0 pack: 8 curated Quaternius Stylized
  Nature MegaKit models (oak-tree, pine-tree, bush, flower-bush, flowers, grass, rock, mushroom) converted with
  `@gltf-transform/cli` 4.5.1 (embedded 512px base-colour JPEG/PNG textures, normal maps stripped, `COLOR_0` clamped to
  0..1) and Baku previews, with its own validator/manifest (14,783 tris, 20,809 verts, 1,500,392 bytes, 9 previews).
  Khronos adds 0 errors/warnings/0 hints and 2 non-power-of-two texture infos for the nature GLBs. Combined: **24 GLBs /
  42,325 tris / 32 previews**. Chromium loaded 7/7 spike scene GLBs in One Game (tree, café, 5 crop stages), the
  gameplay lab loads the skinned sprout, the world lab loads all café/homestead assets plus all eight textured nature
  GLBs (45 garden / 46 plaza props) and preloads all three villager rigs; players stay sprout and host NPCs use the rig
  named by their `avatar`. The art still needs human visual approval.
- **Engine spike:** `/lab/engine` verified skinned GLB animation/crossfade, a custom controller (jump/grounding/AABB+circle
  collision/sliding), pointer picking, interaction and Web Audio in Chromium/WebGPU; the report records the missing
  built-in physics/controller and architecture recommendation.
- **Gameplay layer:** 55 new unit tests cover collision (substeps, sliding, bounds, circles), character movement
  (walk/run acceleration, jump/no-double-jump/landing, ground-height seam, collision events, yaw), animation state
  transitions/use lock/playback, interaction nearest/range/dynamic updates, A* routing/no-corner-cutting/unreachable/
  `PathFollower`, and the full farm lifecycle/inventory/failures. Chromium/WebGPU browser evidence covers Idle/Walk/Run/
  Jump/Use clips, crate collision, till→plant→water→grow→harvest, the café chime and an NPC walking A* waypoints.
- **Gameplay host/world integration:** `@creaton/game-play` has 4 package smoke tests; framework **45** (manifest
  gameplay + browser templates/command tests), SDK **15** (gameplay pass-through) and **544** new host tests (**586** combined: 90 in `game-mmorpg`, 496 host integration in `world-rooms`,
  including box/circle stop+slide, unchanged bounds semantics, config validation, `/worlds`/manifest gameplay mirror,
  authoritative jump/double-jump/landing, the proximity `interact` loop, 7 `walk` input tests, 5 spawn tests, the
  legacy-move gate, crop-selection/inventory, 10 host-NPC route/interest tests, 11 NPC dialogue tests, 13
  contextual-dialogue-rule tests, 9 NPC schedule tests, 9 scene-prop tests, 17 garden-energy tests, 8 NPC-avatar tests,
  14 rest-spot tests, 16 season tests, 17 branching-dialogue-tree tests, 25 quest tests, 15 quest-chain tests, 15
  environment tests, 9 weather-growth tests, 10 rain-watering tests, 19 tools tests, 20 trade tests, 18 utility-AI
  tests, 12 utility-environment tests, 13 utility-presence tests, 21 utility-random tests, 8 needs-persistence tests, 16 tool-equip tests and 13
  trade-stock tests, 7 multi-quest tests, 7 repeat-quest tests, 20 tool-durability tests, 13 choice-filter tests and 21
  coin tests, 17 pest tests, 16 timed-quest tests, 19 sequential-quest tests, 19 step-reward tests, 20 separation tests
  23 avoidance tests and the shared scene-asset catalogue/shipped-GLB check;
  browser protocol templates, 4 NPC-talk helpers and 5 scene-transform helpers are unit-tested in gameweb).
  Chromium/WebGPU two-client evidence against a live host covers signed `manifest.gameplay` consumption
  (`gameplaySource: "manifest"`), the client-predicted box stop matched by host acceptance, Walk/Run/Jump clips on the
  sprout avatar (host `self.y = 0.45`, remote jump/landing), camera orbit, interpolated remote `Walk`→`Idle`, chat, an
  E-only claim→plant→water→grow→harvest loops (turnip and carrot via the seed selector), Pocket inventory sync,
  remote `Use` from `player:action`, Garden claim/crop sync, a two-client host-NPC run (identical interest targets,
  `Walk` animation, HUD row), a two-client NPC dialogue run (talkable focus, E broadcast line, independent per-player
  cycling, wrap, cooldown, walk-away), a two-client NPC schedule run (greeting station/Idle/talk → patrolling route
  reset/movement → wrap back to greeting; HUD activity labels), three two-client world scene runs (base café + two trees:
  3 props / 63 entities; full homestead scene: nine props / six assets loaded / **105 prop entities** per client,
  unchanged while walking, absent from signed `manifest.gameplay`), a nature-pack scene run (all eight textured nature
  GLBs plus homestead assets loaded, `scene.error: null`, 96 garden / 139 plaza entities, 45 / 46 props; every nature GLB
  HTTP 200 at manifest size), a two-client villager NPC run (both clients loaded
  sprout.glb + villager.glb, reported `npcAvatar: "villager"` and walked the Guide with the villager rig while players
  stayed sprout), a two-client three-villager run (Guide `wren`, Moss `gardener`, Pip `merchant`; all three rig GLBs
  preloaded, each NPC reported its own avatar and idled correctly on both clients), a two-client bench-rest run (Alice
  farmed a turnip down to 2.28 energy, walked to the bench, E restored 10/10 and both chat logs showed
  `Traveler … rested at the bench`; the immediate second E was refused with the cooldown message), a two-client
  Garden seasons run (HUD `Season Spring · turnip growth ×2 · +1 harvest · 34% · 20s left` with a live countdown;
  plant→harvest in 2003 ms vs the 4 s base; `turnip × 2` and `turnip harvested (x2)` on both clients; no season HUD on
  an older host), a two-client contextual-dialogue run (base lines in greeting → activity-specific patrolling line →
  turnip-in-pocket line beating the activity rule, broadcast to the observer), a two-client branching-dialogue run
  (E started at `greet` with three choices; clicking through `about` → `restless` → terminal `farewell` hid the
  buttons; the observer saw every line but no buttons; E restarted at `greet`; both chat logs held all five lines), a
  two-client quest run (Bram offered a 1-turnip errand for carrot ×1 + 4 energy; hand-in before accepting returned
  `That errand is not active.`, hand-in without the turnip returned `You don't have everything for that errand yet.`
  with node/state unchanged; after farming a turnip the tracker read `turnip 1/1`, and hand-in consumed it, granted
  carrot ×1 and +4 energy, rendered `✓ Bram's Turnip Errand`, and both chat logs showed accepted/completed events;
  the observer had no tracker of his own), a two-client quest-chain run (Mara's carrot-soup quest requires Bram's
  errand; accepting it first returned `Finish the earlier errand first.` with node/state unchanged, then after Bram's
  quest was done the tracker showed `✓ Bram's Turnip Errand` and `Mara's Carrot Soup — carrot 1/1 · reward +3 energy`;
  hand-in consumed the carrot, raised energy 4 → 7, marked both done and both chat logs carried accept/complete events),
  a multi-objective quest run (Mira's Basket Order: 2 carrots + 1 turnip → tomato ×1): the active row carried `items:
  [{carrot 0/2},{turnip 0/1}]` with no legacy item/count/have fields and tracker `carrot 0/2 · turnip 0/1`; an early
  hand-in was refused with `You don't have everything for that errand yet.` and changed nothing; farming 2 carrots and a
  turnip moved the tracker to `carrot 1/2` → `carrot 2/2` → `carrot 2/2 · turnip 1/1` (energy 50 → 41); hand-in consumed
  both stacks, granted tomato ×1, showed `✓ Mira's Basket Order` and the completed chat line),
  a repeatable-quest run (`Mira's Turnip Run`: 1 turnip → carrot ×1, `repeatable: true`): active row `repeatable: true`
  with tracker `Mira's Turnip Run ↻ — turnip 0/1`; hand-in → `✓ Mira's Turnip Run ↻` with carrot 1; a duplicate hand-in
  without re-accept returned "That errand is already complete." with state unchanged; offer → accept re-activated it
  (`active`, `turnip 0/1`); second farm + hand-in → carrot 2 total, accepted/completed chat twice, energy 50 → 47 → 44),
  a live-demo repeatable-quest run (fresh identity, clean demo data: Bram's tracker `Bram's Turnip Errand ↻ — turnip 0/1 ·
  reward carrot ×2`; first hand-in gave carrot 2 + Hoe and `✓ … ↻`; re-accept → active again; second hand-in gave carrot 4
  with accepted/completed chat counts 2 each),
  a dialogue-choice-filter run (`filterDialogueChoices: true`, repeatable `turnip-run`): fresh greet `['offer','bye']` with
  no hand-in button, errand `['accept','decline']`, accepted without a turnip `['later']`; after farming greet
  `['offer','handin','bye']`, hand-in granted carrot ×1; after completion greet `['offer','bye']`, errand
  `['accept','decline']`, re-accept → accepted `['later']`; live demo Bram showed offer/bye at fresh greet (no hand-in
  button), accept/decline at errand, and the repeatable two-cycle run still passed with filtering enabled),
  a coin-currency run (`coins: { starting: 2 }`; Pip sells `Carrot (3 coins)` stock 2 and buys `Sell turnip (2 coins)`):
  HUD `Coins 2`; buying with 2 coins refused with "You don't have enough coins." (stock and inventory unchanged); selling
  a turnip gave `Coins 4`; buying a carrot gave `Coins 1`/stock `1 left`; another purchase at 1 coin was refused; a second
  sale+purchase reached `Coins 0`, carrot ×2 and `Sold out`/disabled; save held `coins: 0` and `tradeCounts.pip["buy-carrot"]
  = 2`; after a real host restart the client auto-reconnected with `Coins 0`, carrot ×2 and the sold-out button persisted;
  live demo at that time confirmed coin-free; the current demo enables 30 starting coins for seeds/shipping),
  a crop-pest run (grow 8 s, `pests: { afterSeconds: 2 }`, energy 20, costs 1/1/1, regen 0: after watering at stage 1,
  pests appeared at ~2.1 s with `crop.pest` true, frozen stage 1 and row `turnip stage 1 · pests`; 2.5 s later the stage
  was unchanged; E cleared them for free with `readyAt` shifted +2.74 s; growth resumed to stage 3, harvest gave turnip
  ×1 and chat logged appearance, clear and harvest), a timed-quest run (repeatable 1-turnip → carrot quest with
  `timeLimitSeconds: 10`: tracker `Mira's Turnip Run ↻ — turnip 0/1 · reward carrot ×1 · 10s left`; 2 s later
  `remainingSeconds` 7.67 and tracker `8s left`; at the deadline the tracker and row disappeared and chat showed
  `expired “Mira's Turnip Run”`; re-accept gave a fresh ≈10 s timer; hand-in before the new deadline completed with `✓`
  and no timer fields), a sequential-quest run (repeatable `homestead-errand`: ordered hand-ins turnip ×1 then carrot+turnip,
  final tomato ×1 → carrot ×2, grow 2 s: accepted `step: 1, stepCount: 3` and tracker `Step 1/3 · turnip 0/1`; a
  carrot-first wrong-order hand-in was refused with no mutation; handing in a turnip advanced to `step: 2` with
  `items: [carrot 1/1, turnip 0/1]`, inventory `{carrot:1}` (no reward) and chat `advanced … (1/3)`; handing in
  carrot+turnip advanced to `step: 3` (`tomato 0/1`, inventory empty); an empty final hand-in was refused; farming a
  tomato completed with inventory `{carrot:2}`, energy 38 and a done row without step fields; re-accept reset to
  `Step 1/3` with carrot 2 kept), a per-step reward/line run (repeatable `homestead-errand`: step 1 turnip ×1 → carrot
  ×1 + "Lovely turnip! Have a carrot for the road."; step 2 carrot + turnip → tomato ×2 + 5 energy + "Just what I needed.
  Energy for the road."; final tomato ×1 → carrot ×2, grow 2 s: an empty step-1 hand-in was refused with no reward; step 1
  granted carrot ×1 with the step line as the talk response (`nodeId` still destination `handed`), inventory `{carrot:1}`,
  energy 47, tracker `Step 2/3`; step 2 granted tomato ×2 and +5 energy (44→49) with its own line, inventory `{tomato:2}`,
  tracker `Step 3/3 · tomato 1/1`; the final hand-in used the destination node text `Handed over. What's next?` and
  granted carrot ×2, inventory `{tomato:1, carrot:2}`, energy 49, done row without step fields; re-accept reset to
  `Step 1/3` keeping inventory/energy), a live-demo quest check (then four NPCs including Bram at (3.5, 1.5); `offer` → `accept` showed the turnip-errand tracker
  and accepted chat on the demo host), a Garden environment run (day 10 s / weather 4 s clear-rain-heat; all four
  phases and three weather states observed; HUD `Day · 17:12 · Heat · regen ×0.75` → `Dawn · 05:31 · Rain · regen ×1.5`;
  daylight overlay alpha tracked 0/0.2/0.45; rain overlay only in rain; measured regen 0.507/s clear, 0.739/s rain,
  0.381/s heat vs 0.5/0.75/0.375 expected; no environment keys/HUD/overlays on a host without the config), an
  environment-lighting run (Garden 16 s day / 8 s clear-rain-heat, 280 samples: clear day 70,000 lux, ambient 1000,
  clouds 0.12, lantern 0; clear night 6,000 lux, ambient 380, clouds 0.15, lantern 1,500; rain day 43,400 lux, cooled
  sun, ambient 850, clouds 0.92; heat day 75,600 lux, warm sun, ambient 1050, clouds 0.28; sun direction moved with the
  hour; the no-environment plaza stayed static at 70,000 lux with no overlay and inert lanterns), a live-demo
  environment check (`Day · 16:21 · Rain · regen ×1.5`), a Garden tools run (no tools/HUD at join; first turnip loop
  cost plant/water/harvest 3/2/1 energy (12→9→7→6); handing it to Bram granted carrot ×1 + the Hoe and rendered
  `Tools: Hoe`; the next planting cost **2** while water stayed 2 and harvest 1, with no sickle bonus; no `/worlds.tools`
  or Tools HUD on a host without tools config), an equip-mode tool-switch run (`toolMode: "equip"`; no tools loop
  **3/2/1** yielding 1; after a one-turnip trade granted all three tools the HUD showed `world-lab-tool-*` buttons and
  auto-equipped Hoe; Hoe loop **2/2/1** yielding 1, Watering Can switch loop **3/1/1** yielding 1, Sickle switch loop
  **3/2/1** yielding **2**; after a real host restart the Sickle stayed active with energy 8 and 4 turnips persisted),
  a tool-durability run (Hoe 2 uses, Watering Can 2, Sickle 1; one-turnip trade grants all three: HUD
  `Tools: Hoe (2/2) · Watering Can (2/2) · Sickle (1/1)`; loop 1 2/1/1 yielding 2 with HUD `(1/2)…(0/1)`, loop 2 2/1/1
  yielding 1 with all charges 0, loop 3 3/2/1 yielding 1; saved `toolUses` all 0; after a real host restart the HUD
  still showed zeros with energy 40 and turnip ×4), a browser device-matrix run (desktop medium 60.3 fps at 1400×1000 with
  114 draws / 151 instances, 21.8 MB heap, 868 ms join, ~2.06 MB transfer; low-power toggled live to 30.1 fps at a
  dynamic 0.42× scale / 592×423 backing and 24.1 MB heap, persisted across reload; 390×844 DPR2 touch defaulted to
  low-power at 30.1 fps / 244×528 backing / 17.3 MB heap with touch controls; 4× CPU throttle medium ~61 fps and
  low-power ~30.2 fps), a Garden weather-growth run (3 s base grow, 3 s clear/rain/heat cycle: crops planted in clear,
  rain and heat stored frozen durations 3.000 s / 2.400 s / 3.750 s = base / 1 / 1.25 / 0.8; HUD read
  `Night · 01:35 · Clear · next Rain in 2s`, `Night · 04:11 · Rain · regen ×1.5 · growth ×1.25 · next Heat in 1s` and
  `Dawn · 06:18 · Heat · regen ×0.75 · growth ×0.8 · next Clear in 2s`; all three harvested with turnips 1→2→3 and
  energy 40→37→34→31), a Garden rain-watering run (grow 6 s, energy 10 with plant/water/harvest costs 3/2/1, 3 s
  clear/rain/heat cycle where only rain has `watersCrops: true`): Alice planted a turnip in clear (energy 10→7) and did
  not press water; it stayed dry (`watered: false`, stage 0, focus `Water turnip`). When rain started the host
  auto-watered it (stage 1, focus `Turnip is growing…`, energy still 7 — no water cost) with HUD
  `Dusk · 18:00 · Rain · waters crops · next Heat in 3s`; harvest charged only the harvest cost (7→6) and gave turnip ×1,
  while heat read `Dusk · 19:21 · Heat · next Clear in 3s` with `watersCrops: false`), a Garden trading run (Bram's
  errand gave carrot ×1 + Hoe; Pip showed two trade buttons; buying the Watering Can consumed the carrot and added the
  tool / `Tools: Hoe · Watering Can` / chat `traded: Watering Can (1 carrot)`, and a repeat click was refused with `You
  already own that tool.`; the next turnip cost 2/1/1 with plant/water discounts, its turnip bought the Sickle (`Tools:
  Hoe · Watering Can · Sickle`), and a third turnip cost 2/1/1 and harvested for 2 turnips; the trade row hid on leaving
  Pip), a stock-limited trade run (two clients; `Carrot (1 turnip)` stock 2 and unlimited `Tomato (1 turnip)`; Alice's
  carrot trade showed `2 left` → `1 left` → `Sold out` with the button disabled while Bob kept `2 left`; the unlimited
  trade had no chip; saved `tradeCounts.pip["carrot-for-turnip"] = 2`; after a real host restart Alice was still sold out
  with inventory/energy intact and Bob still at `2 left`; live demo showed Pip's three trades at `1 left`/`1 left`/`2
  left`), a utility-AI run (needs-driven Tilly in a 4× faster cycle: 12.5 s of samples showed the repeating order resting →
  strolling → tending → resting → strolling → tending; HUD rows `Tilly gardener · resting/strolling/tending`; resting and
  tending stayed at speed 0 while strolling moved at 1.4 u/s from `(-7.5,-1.5)`; the live demo showed Tilly strolling),
  an environment-aware utility run (20 s day, 6 s clear/rain; one NPC with `tend` 0/rain −150/night −150 vs `rest`
  0/rain +10/night +10, 1.5 s activities: 272 samples, 105 steady, buckets 40 tending clear-day / 27 resting rain / 34
  resting clear-night / 4 resting night+rain with zero steady wrong choices; transitions tending → resting in rain →
  tending next clear day → resting in rain), a player-presence utility run (one NPC with `rest` utility 1 + radius 5/near
  −20 vs `tend` utility 0 + radius 4/near +10, 1.5 s activities: 98 samples; resting at `(2.5, 6.5)` with the player at
  spawn 6.96 m from the rest start, tending at `(-4.5, 1.5)` after the player walked to `(0, 3.4)` (3.92 m from rest
  start, 4.92 m from tend start), resting again at `(2.5, 6.5)` after the player walked to `(0, −3.4)`; transitions
  resting → tending → resting with matching HUD), a seeded random-utility run (two Garden NPCs with three equal-utility 2 s
  activities: `steady` stayed on `alpha` over 15 s while `wanderer` with `utilityRandomness: { jitter: 100, seed: 7 }`
  varied `alpha → beta → gamma → beta`; HUD rows showed `· alpha` and `bored 0/100`, the save held
  `npcUtilityDraws: { wanderer: 24 }` (8 decisions × 3 draws) with no `steady` entry, and `/worlds` exposed no randomness), a crowd-separation run (two identical-route `twin-a`/`twin-b` walkers in a Garden:
  `npcSeparation: { radius: 1.8, strength: 1 }` kept them 1.798–1.859 m apart (avg 1.819) across 107 samples while
  walking the same route; the same world without `npcSeparation` reported distance 0 for all 107 samples; `/worlds`
  exposed no separation config), a connected-player avoidance run (Garden walker `(-5,8) → (-5,-4)` at 1.0 u/s, player
  standing at `(-4.5,0)` on its snapped path: without `npcPlayerAvoidance` it passed 0.204 m from the player with no
  sideways deviation; with `{ radius: 1.2 }` it deviated up to 2.0 m, kept 1.205 m minimum distance while passing and
  reached/stopped at the end waypoint; 165 samples, `/worlds` exposed nothing), an NPC needs HUD + real host-restart run (Guide + Tilly with work start
  10, +2/s, one 60 s tending activity: HUD `work 12/100` → `work 22/100`; saved `npcNeeds.tilly.work = 25.25` with no
  Guide entry; after restart auto-reconnect resumed at 26.06 → 29.31 with HUD `work 26/100` → `work 29/100` and Tilly
  re-tending at `(-4.5, 1.5)`), live-demo Tilly checks (five NPCs, first clear/day resting → strolling, then heat/day
  resting → tending with HUD `Tilly gardener · tending · -4.5 / 1.5`), a live-demo needs check (Tilly's row `work 4/100 →
  5/100`, `rest 26/100 → 2/100`; Guide/Moss/Pip/Bram expose no needs), a two-client gardening-energy run (free
  claim, plant/water/harvest costs, exhaustion rejection, regeneration and replant, per-player isolation, HUD
  `world-lab-energy`, absent when disabled), a **real host-restart
  run** (clients showed the reconnect notice while the host was down, auto-rejoined the restarted host with the same data
  dir, kept position/claim/crop/inventory/energy, then grew and harvested the restored crop), a mobile touch run at
  390×844 (touch D-pad move/release, tap Jump, tap E claim/plant, accessible controls visible; hidden on desktop 1400)
  and the cross-host portal flow with the target host join. The browser suite was rerun under both `walk` and signed
  gameplay;
  gameweb has 169 tests including 3 world-discovery, 12 world-lighting, 8 atmosphere palette, 5 Pocket-inventory, 12 Journal, 4 manifest-verification, 4 protocol-template, 4 NPC-talk helper,
  5 scene-transform, 2 performance-helper, 6 shared-calendar helper, 4 tool-upgrade helper, 8 camp-cooking, 3
  crop-visual, 4 meadow helper, 3 open-air-look helper, 8 Blender Lab LLM/agent helper and 5 Alderwick town-foundation helper unit tests, and a tampered-`gameplay` browser run was rejected (`manifest_bad_signature`, no
  worlds/join) while valid hosts verified.
- **Account UX:** passkey/local/recovery-key and NIP-07 browser-extension sign-in tests cover precedence, explicit
  extension choice, reload restore, missing-extension blocking, sign-out and recovery-key switching (13 tests).

Browser evidence is recorded in [gameweb/README.md](../../gameweb/README.md#one-game-world-lab). Chromium with WebGPU
joined a live host with two authenticated clients; chat, emotes, Garden claim/plant/water/harvest, interest removal on
leaving range and the WebGPU-disabled fallback were exercised. A HUD audit opened `/lab/world` with no query string at
1400×1050, 1280×900, 1024×768 and 390×844: no page scroll or panel overlap, Chat bottom-right, Pocket bottom-left,
profile/friends top-left, Menu/Close top-right, in-menu portal travel Garden ↔ Plaza and Close → `/play`; timed quests,
crop pests, stock trades and dialogue-choice filtering were re-run green on the new HUD. A nature-pack run loaded all eight textured Quaternius GLBs in Garden and Plaza (96/139 entities; 45/46 props; no scene error; 60 fps desktop; 30 fps mobile low-power). An **HM-inspired art pass** on an isolated fast-calendar host joined Garden as `avatar: "farmer"`, `npcAvatar: "hm-villagers"` with all five cast rigs (guide→wren, moss→tilly, pip→pip, bram→bram, tilly→tilly), loaded 58 props / 283 entities / 17 assets with `scene.error: null`, instanced 1,035 grass tufts, rendered every atlas stage 1–5 for turnip, carrot and strawberry, harvested all three (strawberry regrew), stopped at `z ≈ -11.02` against the farmhouse box and fit the mobile HUD without overflow; no page/console/asset error (only the missing favicon). See [gameweb/README.md](../../gameweb/README.md#one-game-world-lab) for the full evidence and screenshots. A second run drove the **browser portal UI across two
hosts**: Player A exported from Host A Plaza, signed consent, the source co-signed a ticket, Host B consumed it with
player auth, imported the soft profile, and the client arrived and joined Host B Garden. Both clients then travelled
and a Garden claim synced between them. Relay ingest/publication for kind-37025 and host publish/query are implemented
and tested with a mock relay; production relay redeployment and global ranking/moderation are still pending.

**Determinism and replay (2026-12-29).** The runtime now has a real persistence seam for deterministic runs
(`createWithStore` + `RuntimeStore`/optional `RuntimeLock`, injected `now`/`newId`, `advance`/`settle`), the Colyseus
room steps by exactly `1 / tickRateHz` instead of the measured delta, feature `onTick` hooks are synchronous, and
`handleCommand` serializes commands through a promise queue so duplicate retries cannot race the original execution.
The idempotency cache gained a 1024-player LRU cap; atomic writes clean their temp file on any failure; lock reads
other than `ENOENT` propagate; a join whose auth-ledger flush fails is refused. The reference simulator
(`services/world-rooms/sim`, CLI `pnpm --filter @creaton/world-rooms sim`) runs the real runtime with signed joins,
a seeded policy, network faults, graceful/crash restarts, rejected saves and snapshot checks. Seed 12 over 20
simulated days completes all four seasons, harvests 11 crops, completes 3 turnip errands and exercises cooking,
eating, shipping, barter, resting, equipping and the copper-hoe upgrade; replaying its 616-event log reproduces the
same event order and state hash. The 9 simulation tests cover determinism/replay, coverage, network faults, restarts,
auto-save retry, fail-closed joins, corrupt-snapshot rejection/recovery, scripted restart equivalence and concurrent
  duplicate delivery. Gates at that point: SDK 19/19, genre 112/112, host 507/507, client 125/125 (later passes:
  host 518/518, genre 112/112 and client 150/150; Framework v1 current gates: world SDK 19/19, browser SDK 23/23,
  genre 112/112, gallery 30/30, host 524/524 and client 169/169; see [FRAMEWORK_V1.md](FRAMEWORK_V1.md)). See
[`services/world-rooms/README.md`](../../services/world-rooms/README.md#deterministic-simulation-dst) and
[HOSTING.md](HOSTING.md#deterministic-simulation-and-replay).

## Where this stands relative to a metaverse MVP

The kernel is now a working **federated world MVP**, not merely a catalogue of primitives:

| MVP property | Status |
| --- | --- |
| Player-owned identity | Nostr secp256k1 key; signed session proofs for joins/travel/value-moving soft requests |
| Player-chosen hosts | Any host with the same ruleset can be run; two-host test and browser flow work |
| Consenting travel | Player-signed portal ticket, source co-sign, target single-use consumption and auth |
| Portable soft state | Signed typed exports; explicit import modes; replay/overwrite/claim refusals |
| Generic worlds on one protocol | No-claims Plaza + optional Garden claims/crops + the gallery tag wall via the generic host adapter; the farm and gallery share `@creaton/game-client` |
| Reference client | `/lab/world` with movement, chat, garden actions, portal travel, private social/moderation, using `@creaton/game-client`; `/lab/gallery` second-client proof; `/lab/play` playable gameplay layer (controller, real clips, farm loop, A* NPC); `/lab/one-game` FPS lab retained |
| Public discovery/social | **Partial** — `/directory` discovers own/trusted/configured peers + verified offers queried from configured relays; hosts can publish 37025 offers (production relay needs redeploy); One Game lab has mutual-follow friends, invite links and private mutes; host has host-local private friend requests/blocks, groups/towns with roles, player reports and admin resolution plus ban/mute/kick with persistence. No global ranking, portable/cross-host social graph, player moderator roles, audit/appeals or cross-host moderation network |
| Hard value/economy | **Not yet** — deliberately soft-only; asset provider seam and IOU policy are documented, not implemented |
| Production operations | **Not yet** — JSON storage, static manifests, no automatic key rotation/deployment/horizontal scaling |

So: a **metaverse-MVP game framework in the federated-world sense** is now real enough to demo and build on; it is
**not yet a public metaverse** because a deployed relay-backed directory/social network and a hard-value layer are
missing. The seed-host directory is a stepping stone, not a global network. Those are the next layer, not prerequisites
for starting a cozy game.

## Ready to start the Harvest Moon-style game?

The creator-ready framework v1 is now in place: a generic host adapter, browser world SDK, and a second genre/client
proof. See [FRAMEWORK_V1.md](FRAMEWORK_V1.md) for the delivered seams, tests and the next identity/hard-asset slice.
The farm content itself stays at the animal-pass baseline; the next game pass can start from the cozy shell and
authored onboarding rather than more protocol plumbing.

Yes, the core loop can now start on this foundation:

- create a farming world/module on `WorldFeatureModule` (Garden now exercises the optional claims module for
  ownership/roles/lifecycle) and keep claims/plots/crops out of the kernel;
- add persistent world state beyond the reference player/inventory shape as a module with explicit versions;
- reuse auth, manifests, portals, soft exports/imports, interest, command idempotency, persistence and the One Game
  client;
- reuse and extend the shared gameplay layer in `packages/game-play` (XZ collision/controller, real-clip
  Idle/Walk/Run/Jump/Use state machine, proximity interaction, A* navigation and a farm loop; `/lab/play` exercises
  them). The host imports it for authoritative collision, walk/jump simulation, Garden interaction, configured NPC
  routes and the shared talk-range helper, while `/lab/world` predicts with it and renders/interpolates remote players
  and NPCs (players as sprout, host NPCs as the three palette villager rigs — Wren/Moss/Pip; E dialogue with contextual
  activity/inventory/energy rules and schedule activity), while
  host-advertised café/homestead and textured Quaternius nature props are composed into the multiplayer scene. Next: deeper quests
  (random/branching objectives), moving-platform/other dynamic-obstacle replanning,
  deeper tools/economy
  (general shop UI, starting tools) and deeper weather simulation (cloud/rain physics), plus content-pipeline work (more villager animations,
  converted crop/interior CC0 packs — the nature pack is done — and LODs/KTX2); host-restart persistence with auto-reconnect, bench rest, seasonal Garden
  growth/yield, branching dialogue, choice filtering, fetch quests, multi-objective quest needs, repeatable quests, timed quests (countdown/expiry), sequential quests (ordered hand-ins, per-step rewards/step lines), prerequisite chains, the demo quest-giver Bram, merchant Pip and
  utility-AI Tilly with weather/day-night weights, player-presence preferences, persisted needs and a needs HUD (plus optional seeded random utility weighting with persisted draw counters), optional NPC crowd separation (`npcSeparation`), connected-player avoidance/replanning (`npcPlayerAvoidance`), day/night-weather presentation (including environment-driven 3D sun/sky/ambient lighting and lantern glow)/regen/forecast/crop-growth/rain-watering, crop pests (freeze/clear/harvest-block), quest-unlocked tools with optional durability and opt-in equip-mode switching, stock-limited barter
  trades, optional coins with coin-priced trades and quest coin rewards, and low-power rendering/telemetry are now browser-verified (physical iOS/Android/low-end GPU coverage and long
  sessions remain unmeasured). No built-in
  character controller/state machine exists in One, and Jolt does not currently resolve in the web build. Keep the
  protocol engine-agnostic, but plan one primary client; if native reach or richer physics become hard requirements,
  decide then whether to pivot rather than run Godot in parallel;
- use the asset pipelines as the starting point (Baku spike/homestead/villager plus the textured Quaternius nature pack
  now; add more villager characters/outfits and animation clips, convert Ultimate Crops and KayKit CC0 packs next, and
  add colliders/LODs).
- build the Homestead → town → portal product shape with the existing consent boundary.

Still to build **before or during** that game (framework/product work, not blockers to starting):

1. build a full co-op town/homestead module on the Garden-integrated claims (membership, invites and client role UI);
2. portable/cross-host social state (with consent), player moderator roles and report audit/appeals, rate limits and
   spam controls, and a public ranking/moderation layer for relay-discovered offers — the host-local friend/group/
   report/moderation-lab foundation now exists;
3. host module registration so a new game world is config/plugin rather than editing the reference service;
4. hard-asset/economy work only when a concrete value feature and legal/economic design exist;
5. optional TEE/WAVS/ZK/Trustgraphs/Jev/LLM layers where a specific claim needs them.

This remains a **framework-first** pass; host NPCs with fixed timed schedules, scripted line-cycle dialogue and optional
branching dialogue trees exist, the multiplayer lab composes café/homestead and textured Quaternius nature assets and renders host NPCs with
the three skinned villager rigs (Wren, Moss, Pip), and Garden supports optional energy, bench rest spots and wall-clock
seasons, fetch quests (single- and multi-item) and single-prerequisite chains, day/night phase/weather cycles with HUD overlays,
environment-driven 3D lighting, a forecast,
energy-regen/planting-time growth modifiers and free rain auto-watering, quest-unlocked tools that modify costs/harvest
stock-limited NPC barter trades (Pip sells tools and exchanges turnips for carrots at limited stock), a game-HUD reference client (menu, Friends drawer, bottom Pocket, bottom-right Chat, in-menu portal travel, URL-less auto-connect) and needs-driven utility NPCs with weather/day-night activity
weighting, player-presence preferences, optional seeded random utility weighting, persisted need values/random-draw counters and a needs HUD, plus optional host-level NPC crowd separation and connected-player avoidance (Tilly; no per-player identity weighting or LLM provider), but no random/branching quest objectives (repeatable, timed and
sequential fetch quests with per-step rewards/lines and host-side choice filtering exist), converted crop/interior CC0 packs (the nature pack is done), deeper tools
(no general shop UI or hard-value currency; optional host-local coins, stock limits, opt-in equip-mode switching, tool durability and deterministic crop pests exist) or full game content has been built.
The art now mixes original procedural packs (spike + homestead + villager) with the curated CC0 Quaternius nature pack; human visual approval is still pending.

## Where to read next

- [FRAMEWORK_V1.md](FRAMEWORK_V1.md) — the delivered creator-ready slice: host adapter, browser SDK, second genre and
  client, conformance tests and browser evidence.
- [ART_DIRECTION.md](ART_DIRECTION.md) — the 2026-12-29 storybook visual pass: parchment/wood HUD, hand-painted
  atmosphere and rain, ultra-chibi cast, tournament decisions, and the GhibliGenerator / TypeGPU / CC0-pack evaluation.
- [OPEN_AIR_STUDY.md](OPEN_AIR_STUDY.md) — the separate 2026-12-30 open-air light study (`/lab/vale`): layered
  ridges, wind-hooked grass, four light presets, a quiet HUD, screenshots and honest limits. A lab, not the farm's
  direction.
- [BLENDER_LAB.md](BLENDER_LAB.md) — the in-browser Blender + AI agent lab (`/lab/blender`): headless Blender
  5.3 WASM, BYOK OpenAI-compatible model connection, Python feedback loop, GLB/`.blend`/preview output, serving
  headers, GPL notes, measurements and what is intentionally not done.
- [SOCIAL_TOWN_FOUNDATION.md](SOCIAL_TOWN_FOUNDATION.md) — chunks 1 + 1b of the social-town direction
  (`/lab/town`): Alderwick's home→common look, the recut cast and honey/sage/slate town kit (including the
  new meeting house), quiet resident HUD, invitation/founding/Town/People/Roles/Invite sheets, what is real
  vs illustrative, the chunk plan, creator guardrails, and the standards-not-platforms interoperability table.
- [HM_DIRECTION.md](HM_DIRECTION.md) — Harvest Moon / Story of Seasons reference study, shipped Pocket/Journal/friendship
  pass, original 3D farm-animal pass, and the mechanics roadmap (livestock care next).
- [BTN_REFERENCE.md](BTN_REFERENCE.md) — reference-only findings from the Back to Nature decomp and the user-supplied
  HD texture/sprite pack: contents, no 3D geometry, animal-record evidence, reuse boundaries and next-mechanic proposal.
- [PROTOCOL.md](PROTOCOL.md) — exact envelopes, signatures, replay rules, import modes, offer tags, wiring details.
- [HOSTING.md](HOSTING.md) — run a host, config, data dir/backups, keys, endpoints, trusted sources, limits and
  federation demo.
- [THREAT_MODEL.md](THREAT_MODEL.md) — what is actually enforced, what a host can still do, and where chain/TEE/WAVS/
  ZK/Trustgraphs/Jev fit.
- [EXTENDING.md](EXTENDING.md) — feature modules, a new world, portable profile, asset/trust/NPC seams, what follows a
  player between worlds, and the next milestones.
- The [v0 plan](../../PLANS/GAME_FRAMEWORK.md) — product shape, scope guardrails and why generic-first.
