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

**Status:** implementation progress and remaining gaps live in `PLANS/PLAY_UGC_PROGRESS.md` (moved out of this plan so
it stays a plan). **"Permissionless" is the direction, not yet true for host supply:** v0.1/v0.2 use trusted/curated and
creator-run hosts; open registration waits for real container isolation (B1/B2).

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
| Publish | Open upload via app UI; agent quickstart exists (`llms.txt`) | Agent/one-command publish; generated store page (now `scripts/publish-game.mjs` + the existing `/g/<ref>` page) |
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
  **Implemented:** `scripts/publish-game.mjs` uploads a zip (signed kind-24242 permit), signs one kind-37001 record
  and posts it to `/events` with NIP-98 (tags `u/method/payload/nonce`). The existing `/g/<id>-<pubkey-prefix>` page
  reads that record + manifest and is the generated store page (game, controls, item shelf). The item shelf still
  needs the creator's item registration; publishing alone does not attest items.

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

- **A3 settlement** (implemented as split-at-purchase) has an explicit trust model: **game-rooms is the attribution
  oracle.** It signs one EIP-712 `MatchAttestation(matchKey, packageId, host, hostShareBps)` per match with
  `matchAttestor`; the contract verifies only that signature. A compromised/misconfigured oracle can misattribute
  purchases or pay the wrong host, and one signature can be reused for every purchase in that match. Hosts must set
  `BUZZ_GAME_HOST_PAYOUT` or they earn nothing; the platform fee is taken on the full sale before the host share.
  The oracle key belongs in a multisig/HSM and is rotatable via `setMatchAttestor`; the signed package, host and share
  cannot be changed by a buyer or game. The platform Ed25519 match receipt is not verified on-chain; it remains a
  separate claim document. Review-Proven: one period = one atomic event (rule 5); durable retry (rule 1); generation
  fence (rule 2).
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

## Decisions (answered after round 30)

- **A3 — split at purchase.** The host share is `hostShareBps` of creator net after the platform fee, paid in the same
  native/ERC-20 purchase. Details and the trust model are in `docs/game-items.md`.
- **B1 — docker-only, one container per package, no external network by default.** Open registration remains gated
  on the isolation architecture; `off` is for trusted hosts only.
- **C1/C2 — directory first, then Moments.** A client paging/search slice and Moments (text + one Blossom picture,
  report path, relay rate limit, Home surface) are in; a purpose-built relay directory and project-feed merge remain.
- **Owner key — custom builder passkey / DAO multisig.** The store owner is a deploy-time custom address; a per-package
  admin role lets a builder/DAO wallet manage only its own creator attestation.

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
