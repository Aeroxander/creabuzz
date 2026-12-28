# Creaton Game Framework

> **v0.1 honest label:** a federated game-world protocol and reference world SDK with player-chosen hosting and
> consenting portals — **not yet a metaverse and not yet a full developer framework.**

This directory documents the generic world kernel built on branch `gameframework`. The north-star application —
a Harvest Moon / Animal Crossing-style cozy MMO — is the **first game to build on** this layer, not the shape of the
kernel. Claims, plots, crops and seasons are optional modules; the no-claims Plaza proves the protocol works without
any of them.

The plan is in [PLANS/GAME_FRAMEWORK.md](../../PLANS/GAME_FRAMEWORK.md). This page describes what is actually
implemented and verified.

## What is implemented

| Layer | Location | Status |
| --- | --- | --- |
| Protocol kernel | [`packages/game-framework`](../../packages/game-framework) | JCS + SHA-256 hashing with domain separation, Nostr secp256k1/BIP-340 server identity, ruleset descriptors, signed world manifests, operator binding, key-rotation records, player-consented portal tickets, typed soft-export envelopes, command envelopes, value classes, Nostr world-offer template (kind 37025), extension interfaces |
| Generic world SDK | [`packages/game-world-sdk`](../../packages/game-world-sdk) | Spatial interest grid with radius hysteresis, idempotent command router with bounded per-player cache, atomic JSON snapshots, single-writer instance lock, world clock + seeded PRNG, transfer replay ledgers, explicit soft-import modes, host manifest/offer/health builders, optional feature-module hooks |
| Reference world host | [`services/world-rooms`](../../services/world-rooms) | Colyseus host with **Plaza** (presence, chat, emotes, portals, no claims) and **Garden** (same protocol + optional claims/plots/plant/water/harvest). Signed manifests, `/offers`, `/health`, portal issue/accept, soft export/import, CLI |
| Reference client | [`gameweb` `/lab/world`](../../gameweb/src/features/lab/OneGameWorldLab.tsx) | World-agnostic One Game client: discovers worlds, joins a shard, renders interest-filtered players and plots, WASD movement via commands, chat, emotes, Garden actions, WebGPU fallback. The FPS lab at `/lab/one-game` remains |
| Two-host federation proof | [`services/world-rooms/test/federation.test.ts`](../../services/world-rooms/test/federation.test.ts) | Two independent CLI processes, same ruleset; player-consented portal A→B; replay and ruleset-mismatch refusal; soft export A→B with overwrite/ replay refusal; claims stay local |
| Docs | this directory | Protocol envelope, hosting guide, threat model, extension points |

## What is intentionally not done yet

- No on-chain wallets, hard assets, marketplace, bonds or L2 settlement. Hard assets are a **value class and a seam**,
  not a live feature. No token design.
- No TEE, WAVS, ZK, Trustgraphs proof, Jev/LLM runtime, or full MMO simulation. See [THREAT_MODEL.md](THREAT_MODEL.md)
  and [EXTENDING.md](EXTENDING.md) for where each belongs.
- No production hosting claim. The host is a local reference: JSON snapshots, one shard per world, no automatic
  deployment, backups are a documented operator procedure, and manifests are static for the host's lifetime (restart
  to reissue; no hot rotation yet).
- **No real player authentication yet.** The room trusts the `playerPubkey` supplied on join, and the HTTP demo routes
  are open unless `adminToken` is set. Do not expose this host to untrusted players. Nostr login/NIP-42 or signed
  join/commands is a required next step before public hosting.
- The Nostr world-offer template exists and is tested, but kind **37025** has not been added to the relay's kind
  registry/allowlist and the host does not publish to a relay. `/offers` returns signed events ready for a publisher.
- No full social graph, discovery/ranking, moderation UI, creator pipeline, asset indexer, farm game, seasons, NPCs or
  art. `docs/` and the interfaces reserve those seams.

## Architecture at a glance

```
                         ┌────────────────────────────────────────────┐
                         │  One Game reference client (`/lab/world`)   │
                         │  world-agnostic, interest-filtered render   │
                         └───────────────┬────────────────────────────┘
                                         │ Colyseus room messages
                                         │  world:command / world:interest /
                                         │  world:event / world:command-result
┌────────────────────────────────────────▼────────────────────────────────────────┐
│ services/world-rooms — one host = one world manifest per world (v0)             │
│  ┌──────────────────────────────┐   ┌──────────────────────────────────────┐   │
│  │ Plaza runtime                │   │ Garden runtime                       │   │
│  │ core commands only           │   │ core commands + optional garden      │   │
│  │ no claims                    │   │ feature module (claims, plots, crops)│   │
│  └──────────────┬───────────────┘   └──────────────────┬───────────────────┘   │
│                 └────────────── WorldRuntime ─────────┘                        │
│        InterestGrid · CommandRouter · JSON snapshot · InstanceLock              │
│        TransferLedger · SoftStateImporter · WorldClock · manifests/offers       │
└───────────────────────────────┬────────────────────────────────────────────────┘
                                │
┌───────────────────────────────▼────────────────────────────────────────────────┐
│ @creaton/game-framework — protocol kernel (no transport, no game content)        │
│  JCS + SHA-256 · BIP-340 server signatures · ruleset hash · signed manifest      │
│  portal tickets (server + player consent) · typed soft exports · commands        │
│  Nostr kind-37025 offers · value classes (soft/hard/reputation/IOU)              │
└─────────────────────────────────────────────────────────────────────────────────┘

Later optional layers, each with a specific job:
  L2 assets/bonds · Nostr profiles/social/discovery · Trustgraphs · TEE · WAVS · ZK · script/Jev/LLM NPCs
```

Colyseus carries live world messages. **Nostr is the planned directory/identity/social layer**; the protocol does not
depend on a relay at runtime. JSON snapshots are the v0 persistence seam; Postgres is next. The protocol is
engine-agnostic; `one/game` is only the reference client.

## Quick start

Run the reference host and client locally:

```sh
# terminal 1 — world host with Plaza and Garden (defaults to port 4200)
cd services/world-rooms
pnpm exec tsx src/cli.ts --port 4200

# terminal 2 — One client
cd gameweb
one serve --port 3100
# open http://localhost:3100/lab/world
# or  http://localhost:3100/lab/world?host=http://127.0.0.1:4200&world=garden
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

pnpm --filter @creaton/world-rooms check
pnpm --filter @creaton/world-rooms test

cd gameweb
one check
one test
one build
```

What the tests cover, mapped to the acceptance list:

- **Kernel:** forged signer, tampered manifest, expired manifest, wrong expected key, operator-binding requirement,
  key rotation, portal signature/consent tampering, expiry, ruleset mismatch, wrong target world/shard, replay via nonce
  ledger, hard/IOU/reputation values rejected at any nesting depth in an export, payload tampering, command envelope
  binding and expiry, kind-37025 offer signature/tag/expiry checks.
- **SDK/runtime:** interest radius + hysteresis, long distances, observer removal, deterministic clock, atomic
  persistence and corrupt/validation refusals, single-writer lock and stale-lock reclaim, command dedupe/TTL/identity/
  routing, same-command replay without re-execution, transfer ledger round-trip, restart reload, portal consume/replay.
- **Worlds:** Plaza has no claims and no claim commands; Garden double-claim, overlapping-claim, unauthorized
  plant/water/harvest, time-gated growth, harvest inventory, duplicate harvest, claim/crop absence from exports;
  Garden and Plaza run on the same protocol/client.
- **Host integration:** manifests/offers/health/directory, CORS, two Colyseus clients seeing each other in range,
  movement, chat, duplicate chat replay, spoofed identity refusal, Garden claims mirrored to a second client, HTTP
  export/import replay and overwrite refusal, portal issue/accept/replay/ruleset refusal.
- **Federation:** two independent CLI host processes on different ports, same ruleset, source consent signature,
  target single-use ticket, wrong-ruleset ticket refusal, changed-ruleset target refused at issue, soft export/import
  and replay/overwrite refusal, imported profile name used when joining the target, offers from both hosts.

Browser evidence is recorded in [gameweb/README.md](../../gameweb/README.md#one-game-world-lab). Chromium with WebGPU
joined a live host with two clients; chat, emotes, Garden claim/plant/water/harvest, interest removal on leaving range
and the WebGPU-disabled fallback were exercised. The API-level federation proof is automated; a browser-driven portal
UI and a public relay publication test are not done.

## Where to read next

- [PROTOCOL.md](PROTOCOL.md) — exact envelopes, signatures, replay rules, import modes, offer tags, wiring details.
- [HOSTING.md](HOSTING.md) — run a host, config, data dir/backups, keys, endpoints, trusted sources, limits and
  federation demo.
- [THREAT_MODEL.md](THREAT_MODEL.md) — what is actually enforced, what a host can still do, and where chain/TEE/WAVS/
  ZK/Trustgraphs/Jev fit.
- [EXTENDING.md](EXTENDING.md) — feature modules, a new world, portable profile, asset/trust/NPC seams, what follows a
  player between worlds, and the next milestones.
- The [v0 plan](../../PLANS/GAME_FRAMEWORK.md) — product shape, scope guardrails and why generic-first.
