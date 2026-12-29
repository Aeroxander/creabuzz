# Framework v1 — creator-ready core

**Status:** complete (2026-12-30) on `gameframework`.

## Goal

Make the persistent-world stack a framework a creator can target: a new genre can run on the
same host transport and browser client SDK without editing the protocol kernel, the host
service or the reference client. The farm world stays as the first genre and the regression
fixture; it does not gain new content in this pass.

This is the bounded "core" finish line. It is deliberately not the public-metaverse
program: hard-asset ownership, identity binding, settlement, production operations and
trust layers are separate slices.

## Non-goals for this pass

- No new farm content, livestock-care loop, HUD redesign or onboarding work.
- No chain reads, `GameItems` integration, Nostr↔EVM binding, marketplace or settlement.
- No Trustgraph/WAVS/LLM work, Postgres storage, container isolation or public-hosting hardening.
- No protocol-envelope, manifest, portal or soft-state semantic changes.
- No change to the farm's persisted state or saved data.

## Delivered

- **Host seam.** `WorldHostAdapter` and `HostedWorldRuntime` live in
  [`packages/game-world-sdk/src/host-adapter.ts`](../../packages/game-world-sdk/src/host-adapter.ts). The farm
  implements them in [`packages/game-mmorpg/src/host-adapter.ts`](../../packages/game-mmorpg/src/host-adapter.ts);
  the gallery implements them in [`packages/game-gallery/src/host-adapter.ts`](../../packages/game-gallery/src/host-adapter.ts).
- **Generic host.** [`services/world-rooms/src/server.ts`](../../services/world-rooms/src/server.ts),
  [`room.ts`](../../services/world-rooms/src/room.ts) and [`cli.ts`](../../services/world-rooms/src/cli.ts) import no
  genre package. The CLI accepts `--adapter`, `WORLD_HOST_ADAPTER` or an `adapter` field in the raw config; package
  specifiers and local file paths both work. `dev:farm` and `dev:gallery` scripts are convenient local entry points.
- **Browser world SDK.** [`packages/game-client`](../../packages/game-client) exports verified discovery, session and
  portal-consent signing, `WorldConnection`, command envelopes and `travelPortal`. It imports no Node, React or One
  Game module. `/lab/world` uses it for discovery, join, commands, reconnect probing and portal travel.
- **Second genre and client.** [`packages/game-gallery`](../../packages/game-gallery) is a persistent tag-wall
  world (join, interest, `postTag`/`removeTag`, soft-name export/import, portal acceptance, persistence, moderation).
  [`/lab/gallery`](../../gameweb/src/features/lab/GalleryLab.tsx) is a deliberately quiet second client on the same
  SDK; it is not a game screen and has no farm HUD.
- **Conformance.** [`services/world-rooms/test/gallery-conformance.test.ts`](../../services/world-rooms/test/gallery-conformance.test.ts)
  runs the generic host with the gallery adapter, discovers and joins through `@creaton/game-client`, posts a tag,
  restarts the host over the same data directory, and sees the tag persisted. Host-seam tests cover adapter loading
  and the farm adapter's raw/resolved/partial configs.

## Package boundaries

| Layer | Responsibility |
| --- | --- |
| `packages/game-framework` | Protocol kernel: identity proofs, manifests, commands, portals, exports. Unchanged. |
| `packages/game-world-sdk` | Generic host primitives and the new `WorldHostAdapter` / `HostedWorldRuntime` seam. |
| `packages/game-mmorpg` | First genre. Updated to implement the host adapter; it keeps all farm rules. |
| `packages/game-gallery` | Minimal second genre (a persistent tag wall) used to prove genericity. |
| `services/world-rooms` | Generic Colyseus/HTTP host transport. Its core source must not import a genre. The CLI loads an adapter. |
| `packages/game-client` | New browser-safe persistent-world client SDK: discovery, session proofs, join/reconnect, commands, portal flow. |
| `gameweb` | Reference client. `/lab/world` consumes `game-client`; a minimal `/lab/gallery` is the second client proof. |

## Host adapter contract

`WorldHostAdapter` is declared in `packages/game-world-sdk` and is the only shape the host
service knows:

- `resolveHostConfig(raw)` — genre-owned config parsing and validation.
- `baseConfig(config)` — host-level resolved settings (identity, URL, data dir, origins, relay
  and trusted-source lists, admin token, legacy-move switch).
- `worlds(config)` — the genre's world definitions.
- `manifestForWorld(config, world, now)` — signed manifest, including any genre gameplay descriptor.
- `createRuntime({ config, world, manifest, moderation, now })` — opens the persistent shard.
- `worldInfo(runtime)` — the genre's extra fields for `GET /worlds` (collision, spawn, scene,
  gameplay data). The host supplies the common identity/manifest fields.

`HostedWorldRuntime` is the transport-facing runtime surface: world descriptor, manifest and
hashes, sessions, interest routing, command handling, tick/flush, transfer ledger, portal and
soft-state methods, moderation kick, and health. The farm's `WorldRuntime` implements it without
changing its farm rules; the gallery implements the same surface with minimal generic state.

The host transport must not know the words "garden", "crop", "npc" or "game-mmorpg".

## Browser world-client SDK

`@creaton/game-client` is browser-safe and contains no farm rules and no React or 3D-renderer
code. It owns:

- manifest verification and host discovery (`/worlds`, `/directory`);
- session-proof and portal-consent signing over a caller-supplied Nostr signer;
- joining a world through the Colyseus transport, the command envelope, and event/interest
  callbacks;
- reconnect-friendly connection teardown and a high-level portal/export/import flow;
- typed base world metadata; genre fields stay opaque and are interpreted by the caller.

`/lab/world` must use it for directory, session, command and portal flow. Gameplay rendering,
interest interpretation, state prediction and the HUD remain in `gameweb`.

## Conformance proof

1. The farm host tests continue to pass through the farm adapter (guest counts and state shape unchanged).
2. A minimal gallery world runs on the same `world-rooms` transport with no farm imports, is
   created by the generic CLI with an adapter specifier, and rejects invalid commands.
3. The browser gallery client uses the same SDK to discover, join, post a tag, restart the host,
   and see the tag persisted.
4. A farm test and a gallery test both exercise the adapter seam; a grep guard asserts the host
   transport source imports no genre package.

## Delivery order

1. Pin `WorldHostAdapter`/`HostedWorldRuntime` types and write this plan (lead).
2. Host seam: adapter for `game-mmorpg`, generic host server/room, generic CLI with adapter
   loading, farm tests migrated to a test helper (host worker).
3. Browser client SDK and `/lab/world` migration (client worker), developed against the
   unchanged farm protocol first.
4. Gallery genre + host adapter and minimal `/lab/gallery` client (gallery worker).
5. Lead integration: adapter conformance, browser smoke, docs, full gates, commit and push.

## Verification

2026-12-30, all run from the `gameframework` checkout:

| Gate | Result |
| --- | --- |
| `@creaton/game-world-sdk` check/test | 19/19 tests |
| `@creaton/game-mmorpg` check/test | 112/112 tests |
| `@creaton/game-client` check/test | 23/23 tests |
| `@creaton/game-gallery` check/test | 30/30 tests |
| `@creaton/world-rooms` check/test | 524/524 tests (515 host integration + 9 simulation) |
| `gameweb` `one check` / `one test` / `node scripts/test-unit.mjs` / `one build` | 0 errors, 153/153 tests, build clean |

Browser verification used fresh throwaway identities. The new automated tests and the copied-host check used
temporary data directories; the live-farm browser audit added two throwaway players to the live save (it did not use
the saved Traveler identity).

- **Farm lab, new build against the live farm host:** all nine NPCs, all eight rigs, four animal GLBs walking, a real
  Biscuit talk and the Journal card; 0 page errors on desktop and mobile; no overflow.
- **Farm lab, generic host over a copy of the real farm config/data:** the new host opens both worlds and the same
  browser audit passes; the copied save preserves the existing Traveler, friends and position.
- **Gallery lab:** a 1400×1000 and a 390×844 browser join the gallery host through the SDK, post tags, remove a tag,
  have no console errors or horizontal overflow, and keep 44 px targets. After a host restart with the same data
  directory, both tags and their stored author names are still served.

After the pass, the live farm host was backed up and restarted onto the generic adapter host from this checkout,
using the same config and data directory. The saved Traveler kept its position, inventory, friendship and every other
field; only the host-maintained `updatedAt` changed after a browser reconnect, and normal runtime clock/NPC state
advanced. The `/lab/world` client on `:3100` serves the new build, and the gallery host used for the second-client
proof runs on `:4210`.

## Next

The next bounded slice is the identity and hard-asset seam from the framework plan: a signed Nostr↔EVM binding, a
read-only asset provider that verifies `GameItems.balanceOf` ownership through the existing EIP-712 entitlement
proof, and world/asset mapping tests on Anvil. Consumption, marketplace settlement, audits, testnet/mainnet
deployment, Trustgraph, WAVS and production host hardening remain later work.
