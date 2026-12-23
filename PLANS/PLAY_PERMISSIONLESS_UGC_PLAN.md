---
title: "Permissionless UGC Play — the fastest way for a vibecoded game to become a business"
tags: [play, games, items, hosting, discovery, economy]
status: active
created: 2026-12-23
updated: 2026-12-23
---

# Permissionless UGC Play — a vibecoded game becomes a business

> **The fastest way for a vibecoded game to become a business.** An agent builds a game, publishes it, gets a
> store, sells items, and the creator gets paid — without the creator touching crypto plumbing, hand-writing
> contracts, or launching a token. **Crypto is the monetization rail, not the product.**

The creator and their agent are the first-class users. The milestone that defines v0.1 is
**"agent → published game → first paid sale"**: a creator who has never touched crypto publishes a game and receives
a real item sale paid to their wallet. No token, no open hosting, no Moments required to get there.

This is a re-prioritization of the existing platform build-out, not a rewrite. The strong technical workstreams
(A0 event schema, A1 self-service items, A2 asset-aware earnings, A3 as a decision gate, B1 isolation spike, C1
derived directory, D Foundry-in-CI) are kept; the headline, the token stance, and the order change.

## The thesis, stated plainly

- **Agent-native publishing + monetization is the product.** One-command/agent publish via `llms.txt` (not editing
  `game.json` by hand), an auto-generated game page/store from the manifest + a few creator answers, self-service
  item/UGC registration (an agent adds SKUs, prices, art), passkey checkout and instant creator payouts (no wallet
  install, no "buy a token first").
- **The token is optional, not the default route.** Most vibecoded games won't launch a `$GAME`. Default
  monetization: earn in ETH/USDC/create, sell items, no token/presale/CCA. **The core platform must work with zero
  token activity** — otherwise we're building a launchpad, not a gaming platform. Token presale/CCA is an advanced
  layer for creators who want one (already out of scope here).
- **Open hosts and Moments are not the wedge.** Both are large, network-effect-dependent lifts. Launch with
  trusted/curated hosts and creator-run hosts; open permissionless hosting waits until there's capacity demand and a
  real isolation architecture. Lightweight sharing (share link, OG card, "played this") comes before Moments.

## The loop, gate by gate

| Gate | Today | v0.1 target |
|---|---|---|
| Publish | Open upload via app UI; agent quickstart exists (`llms.txt`) | Agent/one-command publish; generated store page |
| Play lobby | Open | Keep |
| Item registration | Platform-owner only | Creator/agent self-service, attested once |
| Creator revenue | Direct payout; no visibility; event lacks asset | Asset-aware earnings, honest window |
| Host supply | Allowlist-gated; code in host process | Trusted/curated + creator-run hosts (open waits) |
| Token | Built locally; not required | Optional; zero-token path is the default |
| Social | Feed/rooms; no game moment | Share link / OG card / "played this" |

## v0.1 — Games that earn

**Success metric:** a creator who has never touched crypto publishes a game and gets a real item sale paid to their
wallet. No token, no open hosting, no Moments.

Work items (keeps the plan's strong parts, adds the agent-native surface):

- **A0. Purchase-event schema groundwork.** `ItemBought` gains `paymentToken` (zero = native) and an attributed
  path `buyForMatch`/`buyWithTokenForMatch` carrying `matchKey`. Additive ABI; existing 19 GameItems tests stay
  green. Do this before anything that depends on asset/attribution.
- **A1. Self-service item registration.** `attestCreator(packageId, creator)` (owner, once) then
  `registerItems(packageId, ItemInput[])` by the attested creator. Trust anchor stated honestly: the owner verifies
  the author + `KIND_EVM_BINDING` (37017, `(author, d)` newest-wins); owner key on multisig/timelock; revocation +
  re-attestation; migration of platform-registered items; batch cap + `setItem`-parity validation. This is the piece
  that lets an **agent** add SKUs, prices and art.
- **A2. Asset-aware earnings.** Read `ItemBought` (creator indexed) via `VITE_CREATON_ITEM_RPC_URL`; aggregate per
  asset (gross/fee/net). State the log-window limit plainly, or add a relay/indexer accessory for complete history
  (recommended for settlement-grade correctness). Plain copy.
- **Agent publish flow + generated store page.** Today the agent path is "fork starter → build → upload in the app
  UI" (`llms.txt`). Make it truly agent-native: a one-command/HTTP publish, and a store page auto-generated from the
  manifest + a few creator answers (name, description, art, price). `MakeGamePage.tsx` has the upload control; the
  generated-store and agent-publish surface is the new work.

## v0.2 — Games that spread

- **Lightweight sharing first:** share link, OG card, "played this." (No OG/meta exists in `GamePage.tsx` today —
  this is new.) Moments (C2) comes **after** creators are getting paid and games are getting shared; it carries
  moderation costs and a cold-start problem.
- **Search/pagination + a crew of curated/community hosts.** C1 derived directory is worthwhile but not the wedge;
  a good search/share path matters more than top-N ranking initially.
- **Simple host statements.** If hosts need a revenue reason, decide A3 here (fee base, payout asset, statement vs
  enforced). Keep it a statement named honestly; reserve/split-at-purchase/bond are later enforcement.

## v0.3 — Hosts at scale

- **B1 isolation spike/ADR first** (it may reshape the host architecture). Docker/sandbox is the only mode for open
  registration; `process` is dev-only or dropped. Write the parent/child protocol and containment spec down. Test
  the **supervisor** (caps, kill-on-breach, refusal), not "escape-proof."
- **B2 open registration** only with container isolation + signed-key controls **and** reputation/opt-in — "any
  signed key" is not enough. Launch v0.1/v0.2 with trusted/curated + creator-run hosts; open hosting waits until
  there's capacity demand and the architecture is real.

## v0.4 — Capital and portability

- `$GAME` presale/CCA/pool when the creator economy has demand (advanced layer; optional).
- VRM/portable characters and cross-game items, if that's the identity bet.

## Kept workstreams (technical detail, re-layered)

- **A3 settlement** stays an explicit decision gate (fee base, asset + conversion, statement vs enforced), with
  attribution validation (verify receipt 37023, purchase tx, package match, unique `matchKey` use, period boundary;
  define many-buys-per-key aggregation). Review-Proven: one period = one atomic event (rule 5); durable retry
  (rule 1); generation fence (rule 2).
- **B1/B2** as above; **B3** trust surface documented plainly in `docs/play-games.md`.
- **C1** derived directory: rebuild/idempotency, update triggers (publish/edit/milestone/deletion), ranking
  semantics, beyond-top-N search.
- **C2** Moments: limits, reporting/moderation, media size/type rules, spam controls; Blossom transport; tainted-
  canvas note for screenshot capture. Later than v0.2 sharing.
- **D** gates: **add the four Foundry suites (`game-items-test`, `game-token-test`, `game-token-presale-test`,
  `game-vesting-test`) + pot build to `just ci`** — today `ci` omits them, so contract edits are ungated. `just ci`
  before PR; falsifiable tests bound to production seams; Playwright (scoped locators); AGENTS.md checklist with
  human confirmation; new kinds in `crates/buzz-core/src/kind.rs` first; no `unsafe`/`unwrap` in production; doc
  comments on new public API.

## Decisions needed from you

1. **v0.1 scope confirm:** agent publish flow + generated store page are the new surface; A0/A1/A2 are the contract
   work. Confirm this is v0.1.
2. **A3 gate (decide in v0.2):** fee base, payout asset, statement vs enforced.
3. **Owner-key custody (A1):** multisig/timelock (recommended) vs single key.
4. **Earnings history (A2):** state the window, or add a relay/indexer accessory (recommended).
5. **Open hosting trigger (v0.3):** what capacity demand / reputation bar unlocks B2.

## Explicitly out of scope

- Live Robinhood Chain deployment, real v4/Liquidity Launcher pool seeding, relay launch record, real
  supply-split/vesting beneficiaries — blocked on external inputs (docs/play-ecosystem-status.md).
- Token presale/CCA as a **requirement** — it's an optional advanced layer; the core works with zero token activity.
- Open permissionless hosting in v0.1/v0.2 (waits for v0.3).
- Moments as a v0.1 surface (lightweight sharing first).
- On-chain host settlement ledger; in-game clip capture; inventory/equip beyond the Star Hat demo; creator-signed
  attestation removing the A1 owner gate (deferred until the EVM-binding design settles).

## Vision check

No tension with VISION.md: games stay a surface on the relay — game state is Nostr events (kinds), the chain is an
accessory, sharing lives in the existing feed, the directory is a derived accessory over the same authoritative
store. Copy rules apply to every new surface. The reframing sharpens the product intent: the platform's job is to
make vibecoded creation → instant storefront → instant payout feel magic, with tokens and open hosting available but
optional.

## Progress checkpoint (round 30)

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
3. **C1/C2**: relay-derived directory + search beyond top-N; Blossom moments with report/limits; or defer social work.
4. **A1 owner key**: move the item-store owner to a multisig/timelock.


## Progress checkpoint (round 40)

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
- **C1/C2 — directory first, then Moments**: Play pages launch records (200/cursor), global search uses the relay's
  NIP-50 full-text index (with loaded-page fallback), **no purpose-built relay directory/ranking yet**. Moments: new
  regular kind 47012, game-page composer/list with one optional cleaned Blossom picture and report path, relay
  write-scope/global-kind allowlists + per-author 10/min limit, Home "Moments from games" section. **The project feed
  does not merge moments yet.** Core 2554 (2552 pass, 2 skip); app 2167; buzz-core kind tests 31.
- **Owner key — custom builder/DAO wallet** (`e5cb1e524`): store owner is a deploy-time custom address; optional
  per-package admin lets a builder passkey / DAO multisig manage only its own creator attestation (CLI
  `--set-package-admin`). Global fees/treasury/matchAttestor stay with the owner.

Still open: real B1 container worker + edge proxy; relay-maintained directory/ranking; Moments in the project feed;
CREATE/live-chain work (out of scope for local-only rounds); A2 history indexer.
