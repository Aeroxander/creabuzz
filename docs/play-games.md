# Multiplayer games on Play

Status and the decisions needed to go live: [play-ecosystem-status.md](play-ecosystem-status.md).
Agent-facing quickstart (served by the app at `/llms.txt`): [app/public/llms.txt](../app/public/llms.txt).

This is the full Play multiplayer loop: a creator uploads a game package, the app opens a lobby, a verified match host
runs the authoritative game room, and the game connects to it directly. The reference implementation is
`games/arena-fps`, a 4v4/5v5 browser arena FPS. Items, payments and tokens are deliberately not part of this layer.

```
creator ── upload zip ──► game-content  ── package by SHA-256 ──► game-host
                                  │                                     ▲
player app ── /matches ──► game-rooms (lobby, directory, tickets) ─────┘
     │                                                               │
     └─ game iframe ── endpoint + roomId + ticket ───────────────────┘
                              (direct, or through game-gateway for a tunnel host)
```

## The package contract

A package is a zip whose root is:

```
game.json            manifest (version 1)
client/...           built browser client; manifest.entry names its HTML
server/index.js      optional authoritative Colyseus room, ESM; manifest.server.entry names it
```

`game.json` (validated by `packages/creaton-core/src/project/game-package.ts`):

```json
{
  "format": 1,
  "name": "Arena",
  "entry": "client/index.html",
  "server": { "entry": "server/index.js", "room": "arena", "tickRate": 30, "maxPlayers": 8 }
}
```

`server` is optional. Without it the package is a shared-document game: the app's `PlayRoom` lobby bridge still applies
and no match host is needed. With it, the game has an independent authoritative room.

The host provides `@colyseus/core`, `@colyseus/schema` and `@colyseus/ws-transport`; a package should not rely on other
npm dependencies. Server code runs with the host's permissions — only run packages you trust (the host allowlist is
the gate for a regional host). Everything in a package is public, including `server/`; no secrets.

Limits: 64 MiB zip, 2,000 files, 32 MiB per file, 128 MiB total extracted, 64-char lower-case SHA-256 package id.

## Content host (`services/game-content`)

- `POST /packages` — raw zip body, `X-SHA-256`, `Authorization: Nostr <kind-24242 permit>`. A valid permit proves the
  uploader's key; membership/ownership is not yet checked. Idempotent by digest. Responds
  `{ id, url, packageUrl, manifestUrl, manifest }`.
- `GET|HEAD /g/<id>/...` — public, immutable cached files plus `package.zip`. CORS `*`, cross-origin resource policy.
- Env: `BUZZ_GAME_CONTENT_LISTEN` (default `127.0.0.1:3012`), `BUZZ_GAME_CONTENT_PUBLIC_URL`,
  `BUZZ_GAME_CONTENT_DIR` (default `./.data/game-content`), `BUZZ_GAME_CONTENT_ORIGINS` (upload allowlist).
- The relay advertises it as `gameContent` from `BUZZ_GAME_CONTENT_URL`; the app uses that for upload and manifest
  lookup.

`Make a game` has an upload control. A successful upload fills the record's `game.url` and `game.package`; the project
record stays a normal kind 37001. `game.package` is required for the match path. Loopback `http://` links are allowed
for local content hosts; a public game link still needs `https://`.

## Match host (`services/game-host`)

- Loads packages from the content host by digest (`GET /g/<id>/package.zip`), validates and extracts them under its own
  data directory, imports the server entry and registers a wrapped Colyseus room type.
- Wraps the room class: static `onAuth(token)` verifies the platform ticket (`@creaton/core/play/match-ticket.ts`) and
  instance `onJoin` checks the ticket's `matchKey` and `roomId`. The package itself does not implement auth.
- `GET /health` and `POST /__host/matches { matchKey, packageId }` (idempotent per lobby, returns
  `{ roomId, roomName }`). Capacity is bounded; rooms are created at the package's manifest tick rate. When
  `BUZZ_GAME_HOST_TOKEN` is configured the control endpoint requires the same bearer token, so a public host URL (or
  tunnel path) cannot be used to consume its capacity.
- Registers with game-rooms (`POST /hosts/register` + heartbeat). Only the allowlist's host ids are accepted;
  `BUZZ_GAME_HOST_TOKEN`, when set on both sides, authenticates registration/heartbeat and the matchmaker's control
  calls to `/__host/matches`.
- Env: `BUZZ_GAME_HOST_ID`, `BUZZ_GAME_HOST_NAME`, `BUZZ_GAME_HOST_KIND` (`first-party` or `community`, default
  `community`), `BUZZ_GAME_HOST_REGION`, `BUZZ_GAME_HOST_LISTEN`
  (`127.0.0.1:3110`), `BUZZ_GAME_HOST_PUBLIC_URL` (direct mode), `BUZZ_GAME_HOST_PACKAGES` (comma-separated digests;
  `*` allows lazy loading and is for local/dev), `BUZZ_GAME_HOST_CAPACITY`, `BUZZ_GAME_HOST_DATA_DIR`,
  `BUZZ_GAME_CONTENT_URL`, `BUZZ_GAME_ROOMS_URL`, `BUZZ_GAME_HOST_TOKEN` (sent on register/heartbeat when set; must
  match game-rooms) and `BUZZ_GAME_MATCH_PUBLIC_KEY` (optional; otherwise fetched from `/game-keys`).
- `BUZZ_GAME_HOST_PACKAGES` is the host's trust boundary. A first-party host should list reviewed package digests, never
  `*` in production. A creator host may list only its own packages.

## Community hosting

Any verified host can host any creator's package. A host lists package digests in `BUZZ_GAME_HOST_PACKAGES` (or uses
`*` to lazy-load any package a lobby asks for), registers, and the matchmaker routes lobbies to the online host with the
package and free capacity. A package runs in the host's process, so a host operator is choosing to run that code;
first-party hosts should remain allowlisted to reviewed digests and automatic hosting of untrusted code needs container
isolation first.

**Creator opt-in and terms live in `game.json`:**

```json
"hosting": { "community": true, "hostShareBps": 2500 }
```

- `community` defaults to true. Set it to false and only a host registered with `kind: "first-party"` may serve the
  package; a community host is not chosen even if it advertises the digest.
- `hostShareBps` is the host's share of the creator's hosting-side revenue, in basis points; default 2500 (25%).
  Terms only: no fee, payout or token code exists yet.
- game-rooms reads the manifest from the content host (`BUZZ_GAME_CONTENT_URL`) and caches it for 60 s. If the manifest
  cannot be read it fails closed for community hosts (first-party only) rather than bypassing the creator's choice.
- A host registers `kind: "first-party"` with `BUZZ_GAME_HOST_KIND=first-party`; ordinary/creator hosts are
  `community` (the default). First-party identity is still subject to `BUZZ_GAME_HOST_ALLOWLIST`.
- `POST /matches` records the terms in force at creation in the response (`hostShareBps`, `hostKind`, and a signed
  `receipt`), and the response keeps those terms when the same lobby/match is re-confirmed. The receipt is Ed25519-signed
  by the same platform key as join tickets and verifiable with `/game-keys` and `verifyMatchReceipt`; it names the
  lobby, package, host/host kind, share in bps and room. It is a ledger input, not a payment promise. A host can get
  all receipts for the matches it served from `GET /hosts/:id/receipts`.

**Public host offers on Nostr.** A host can also publish a signed, durable offer: kind `37022` (parameterized
replaceable, `d` = host id, `t` = `creaton-play-host`) whose content is `{v,hostId,name,region,url,kind,packages,
capacity}`. Set `BUZZ_GAME_HOST_NOSTR_RELAY` (HTTP(S) relay base) and `BUZZ_GAME_HOST_NOSTR_KEY` (the host's own secret
key) and `game-host` publishes/refreshes it through `POST /events`; a reader can list the latest offer per host from
the relay. The offer is discovery only: matchmaking still trusts the allowlist plus live registration/heartbeat, and the
offer carries no credential, money or rights. Code: `services/game-host/src/offer.ts`; kind in `buzz-core`.

With `BUZZ_GAME_HOST_NOSTR_RECEIPTS=1` (same relay/key plus the rooms URL), the host also copies the **platform-signed
match receipts** it earned from `GET /hosts/:id/receipts` into its own signed events: kind `37023` (parameterized
replaceable, `d` = match key, `t` = `creaton-play-receipt`), content carrying the receipt and its claims. The host
verifies each platform receipt with the `/game-keys` public key and only republishes receipts for its own host id;
receipts are published once per process and retried if the relay refuses. The platform receipt inside the event is the
authority — the host's signature only says who published it. Code: `services/game-host/src/receipts.ts`.

To make supply follow demand, game-rooms records failed match requests by package and exposes
`GET /hosting/opportunities`: `{ packageId, wanted, lastWantedAt, onlineHosts, activeMatches }`, newest demand first.
A hoster can see a game players are trying to play but nobody serves, add its digest, and start earning once hosting
fees exist.

**Hosting page.** The app's `/hosting` screen (linked from Play) reads the same directory and demand board: who is
online (name, first-party/community, region, rooms in use, how many games they serve) and which games players tried to
start without a host (`wanted`, hosts online). Demand rows show the game's manifest name when the content host is
reachable (the package digest underneath), so a hoster can recognise the game. It is a read-only view for people deciding whether to run a host; auto
hosting below is still configured on the host agent. Custom game-rooms routes answer CORS only for allowlisted app
origins (a server-to-server call without an Origin is unchanged); a Playwright test opens the page against the real
game-rooms stack and sees the online first-party host.

**Demand-driven auto hosting (opt-in).** Run a host with `BUZZ_GAME_HOST_AUTO=1` (and the content/rooms URLs); it polls
`/hosting/opportunities` every 15 s, loads up to `BUZZ_GAME_HOST_AUTO_LIMIT` (default 3) of the most wanted packages it
does not serve yet — unmet demand first — and its next heartbeat advertises them. Already-loaded packages are not
reloaded; a failed digest/package is skipped for 5 minutes. This is off by default because loading a package runs that
creator's server code in the host process: turn it on only on a machine you are willing to give that code to (a
sandbox/isolated host for an open pool). `HostDemandWatcher` is in `services/game-host/src/opportunities.ts`.

Host revenue share is intentionally not computed or paid in this phase. The agreed shape is the one above: the host's
share (for example 25% of the creator's hosting-side revenue) is carved out of the creator's cut, never added on top of
the player's price, and applies only to matches the host actually served, recorded in a match receipt. The terms are in
the package manifest and match response; the ledger and payouts are next. CREATE and game coin do not exist yet.

## Matchmaking and tickets (`services/game-rooms`)

`POST /matches { matchKey, packageId, name, player? }` chooses an online, verified host that advertises the package and
has capacity, calls its `/__host/matches`, remembers the lobby → host/room assignment, and signs a ticket:

```
payload: { v: 1, matchKey, roomId, name, player?, exp }   (Ed25519, 2h default)
ticket:  base64url(payload).base64url(signature)
```

The app passes `creatonMatchEndpoint`, `creatonMatchRoom` and `creatonMatchTicket` to the game iframe. The game uses
`new ColyseusSDK(endpoint)`, sets `sdk.http.authToken = ticket` and calls `joinById(roomId)`. A fresh ticket is signed
per player; the same lobby always maps to the same host room while it exists. See
[game-rooms.md](game-rooms.md) for the full endpoint list and env.

`BUZZ_GAME_HOST_ALLOWLIST` and the optional `BUZZ_GAME_HOST_TOKEN` are the "verified host" gate. Hosts that are not
allowlisted receive `403`; a host that stops heartbeating expires after 35s and is no longer scheduled. A host token
prevents an unapproved process from claiming an allowlisted host id.

## Creator hosts and the tunnel (`services/game-gateway`)

Default creator-host mode is outbound-only; no router port forwarding or public certificate is needed:

1. The creator runs `game-host` with `BUZZ_GAME_GATEWAY_URL`, `BUZZ_GAME_GATEWAY_PUBLIC_URL`, optional
   `BUZZ_GAME_TUNNEL_TOKEN`, and the package ids they host.
2. The host dials the gateway (`/__tunnel?hostId=...`), which maps that id to the tunnel and exposes the public base
   `<gateway>/h/<hostId>`.
3. The host registers that base as its `url`. The matchmaker calls `/h/<hostId>/__host/matches`; players connect to
   `/h/<hostId>/matchmake/...` and `/h/<hostId>/<processId>/<roomId>`; the gateway forwards HTTP and WebSocket frames
   over the tunnel to the local host. The host's local Colyseus server sees the normal paths.

The gateway is a dumb forwarding path: it does not run game logic, read game state or issue tickets. It caps HTTP bodies
(4 MiB) and WS frames (1 MiB), times out requests, drops silent tunnels, and rejects unknown host ids. TLS terminates at
the reverse proxy. Credentials are **per host**: the gateway gets `BUZZ_GAME_TUNNEL_TOKENS=hostId:token,hostId:token2` and a host sends
its own token as `BUZZ_GAME_TUNNEL_TOKEN` when dialling the tunnel. A host cannot present its token as another host and
replace that host's tunnel. Env: `BUZZ_GAME_GATEWAY_LISTEN` (default `127.0.0.1:3120`),
`BUZZ_GAME_GATEWAY_PUBLIC_URL`, `BUZZ_GAME_TUNNEL_TOKENS`, optional `BUZZ_GAME_GATEWAY_ADMIN_TOKEN` (gates
`GET /__hosts`), optional `BUZZ_GAME_GATEWAY_REQUEST_TIMEOUT_MS`. On the host: `BUZZ_GAME_GATEWAY_URL`,
`BUZZ_GAME_GATEWAY_PUBLIC_URL`, `BUZZ_GAME_TUNNEL_TOKEN` (its own host token).

The tunnel adds a hop and shares the host's home upload capacity; it is the zero-config option. Direct mode (a public
VPS host) remains the low-latency option for competitive rooms. Open public hosting of *other people's packages* is not
enabled by this layer — a verified host runs the packages it lists.

## Reference game: Arena

`games/arena-fps` is the vertical-slice proof. `pnpm --filter @creaton/arena-fps build` produces
`dist/arena-fps.zip`, the exact upload package. It has:

- A Colyseus 0.18 room at 30 Hz with a shared deterministic movement step, flat input schema, server-owned hitscan
  damage/ammo/respawn/score and round state, lag compensation (`allowRewindState` + rewind attachment), and a 30s
  reconnect grace.
- A Three.js first-person client that joins directly with the ticket, uses `Predict` for movement reconciliation and
  interpolated remote players, and renders a small arena, HUD, roster and kill feed.
- Server tests plus the Playwright flow: upload → publish → lobby → match host → game joins → a second ticket-holding
  player joins the same authoritative room.

## Builder SDK and starter

`@creaton/play-sdk` (`packages/play-sdk`, [docs/play-sdk.md](play-sdk.md)) is the browser-side builder SDK for an
authoritative match. The app puts the match endpoint, room id and signed ticket in the game frame's query string;
`connectMatch()` reads them, sets the ticket on the Colyseus connection and returns a small connection object
(`room`, `sessionId`, `state`, `onStateChange`, `onMessage`, `send`, `leave`). Games without a bundler load the generated
script from the app at `/assets/creaton-play-sdk.v1.js` and call `CreatonPlay.connectMatch()`.

`starters/babylon-multiplayer` is the Babylon.js starter: **Orb Collect**, a small 8-player arena where glowing avatars
walk with WASD and collect orbs. The server owns positions, pickups and scores at 20 Hz; the client uses Babylon's
WebGL engine, tree-shaken meshes and the Play SDK. It builds `dist/babylon-starter.zip` for upload in **Make a game**,
has room tests, and is the simplest thing to fork into a casual multiplayer game. `games/arena-fps` stays the advanced
reference (prediction, lag compensation, reconnect, FPS client); the ticket/host contract is identical. The starter's
README covers changing the arena, adding messages/state and switching to Babylon's WebGPU engine.

## Items and checkout (first slice)

A game can list items in `game.json`; the platform registers them in an ERC-1155 `GameItems` contract (owner-only
listing, supply caps, platform fee + creator payout, ERC-1155 transferable). The game page shows an **Items** shelf
when the build sets `VITE_CREATON_ITEM_STORE` and `VITE_CREATON_CHAIN_ID`, and the Buy press goes through the existing
passkey smart account or browser wallet as one `buy(tokenId, quantity)` call with the item price as its native value.
Tests: 19 contract tests, 9 core helper tests and 6 shelf tests. Items can be priced in native ETH or one ERC-20 per item (for example a presale `$GAME`); see docs/game-items.md. Full design, deployment and Robinhood Chain (4663)
settings: [docs/game-items.md](game-items.md).

The platform registers a manifest's items in the store with `scripts/register-game-items.mjs` (reads game.json or the
content host, sends `setItem` per item, `--dry-run` available).

The builder item SDK (`@creaton/play-items-sdk`, `/assets/creaton-items-sdk.v1.js`) reads an account's owned items
through the store; the app puts `creatonItemStore`, `creatonItemRpc` and `creatonItemPackage` in the game frame and
bridges the player's passkey/wallet address into a game that asks for it. The Babylon starter now uses this end to end:
it sells a **Star Hat** in its manifest and puts a gold ring on the avatar when the account owns one. See
[docs/game-items.md](game-items.md#reading-items-in-a-game-builder-item-sdk).

Not yet: inventory/equip UI, drops, host-share ledger, stablecoin pricing, CREATE or game coin. The contract splits
only platform fee + creator today; a host share must come out of the creator's cut once match receipts exist.

## Run the whole loop locally

```bash
# 1. content host
BUZZ_GAME_CONTENT_ORIGINS=http://127.0.0.1:5174 just game-content

# 2. lobby / matchmaker (allow the local host id and a shared token; read hosting terms from content)
BUZZ_GAME_ROOMS_ORIGINS=http://127.0.0.1:5174 \
BUZZ_GAME_HOST_ALLOWLIST=first-party-local \
BUZZ_GAME_HOST_TOKEN=dev-host-token \
BUZZ_GAME_CONTENT_URL=http://127.0.0.1:3012 \
  just game-rooms

# 3. first-party match host (lazy-loads uploaded packages for this local try-out)
BUZZ_GAME_HOST_ID=first-party-local \
BUZZ_GAME_HOST_KIND=first-party \
BUZZ_GAME_HOST_PACKAGES='*' \
BUZZ_GAME_CONTENT_URL=http://127.0.0.1:3012 \
BUZZ_GAME_ROOMS_URL=http://127.0.0.1:3010 \
BUZZ_GAME_HOST_TOKEN=dev-host-token \
  just game-host

# 4. relay and app, advertising the content host and room service
BUZZ_GAME_ROOMS_URL=http://127.0.0.1:3010 \
BUZZ_GAME_CONTENT_URL=http://127.0.0.1:3012 \
  just relay
pnpm -C app dev
```

Build a game package (`just arena-build` or `just babylon-starter-build`), open `/make`, upload
`games/arena-fps/dist/arena-fps.zip` or `starters/babylon-multiplayer/dist/babylon-starter.zip`, save, open the game and choose **Play with a friend**. A second
person opens the invite link. For a creator/community host instead of the first-party one, start
`game-gateway`, then run `game-host` with `BUZZ_GAME_GATEWAY_URL`, `BUZZ_GAME_GATEWAY_PUBLIC_URL`,
`BUZZ_GAME_TUNNEL_TOKEN` and the package id(s) it may run (see `services/game-host/README.md`).

## Verified in this build

- `just game-rooms-test` (23) — lobby, CORS/origin gates, host directory, capacity, multi-host spread, signed tickets,
  concurrent player tickets, disposed-room recreation, host token gate, hosting-demand board, creator hosting policy +
  host-share terms, fail-closed manifest lookup; the HTTP flow verifies the signed match receipt.
- `just game-content-test` (9) — upload auth, idempotency, manifest/layout limits, unsafe zips, immutable serving.
- App hosting page: 3 tests (online hosts + demand rows, hosting off, read failure); counted in the app suite.
- `just game-host-test` (27) — package digest/import, ticket forgery/expiry/wrong match, class-field gate, maxPlayers/
  reconnect, lazy loading, external data dir, first-join room hold, tunnel HTTP/WS and reconnect, directory token,
  signed Nostr host offer + publisher/config, demand-driven auto host (ordering, failures/retry, config), Nostr
  match-receipt publisher (verify, dedupe, foreign/invalid skip, config, 100-per-pass backlog).
- `just game-gateway-test` (20) — HTTP/WS forwarding, path caps, per-host tokens, duplicate/silent hosts, timeouts,
  malformed frames.
- `just arena-test` (7) — movement at the shared speed, clamped input, lag-compensated hit and score, fire cooldown,
  reconnect; `arena-check` and `arena-build`.
- `just play-sdk-test` (1, plus build) — query validation and browser SDK bundle; `just babylon-starter-test` (5) —
  join, movement, pickup, leave, and the starter package build; a headless Chromium smoke confirmed the Babylon client
  joins, moves, collects an orb and shows a second player in the leaderboard.
- `just app-test` (2156), `just app-check`, `just app-build`; Playwright (13 passed): existing rooms/games plus upload,
  the Arena flow on a direct host and a tunnel host, the Babylon starter with the Play SDK on a real host, and the
  `/hosting` page against the real game-rooms directory. Each match test joins a second ticket-holding player and
  checks the roster/leaderboard.
- Items: 19 `GameItems` Foundry tests (native + ERC-20 purchases, unit, fuzz, supply, fee split, transfers), 9 core item-helper tests, 6
  `GameItemShelf` tests (including ownership read after reload), 2 item-owner bridge tests, 3 item-frame tests, 6
  item-SDK tests; the starter's Star Hat uses them; `just game-items-test`, `just play-items-sdk-test`.
- Game coin groundwork: 4 `GameToken` tests, 13 `GameTokenPresale` tests (`just game-token-test`,
  `just game-token-presale-test`), 25 campaign/controller/presale-gate tests, 4 presale client-helper tests and 3
  early-sale-card tests (fixed-price immediate-delivery presale; CCA only after sold out; floor = presale price + 10%
  default spread; retries keep the floor). `just game-token-round` ran a real CCA round on local Anvil; `just
  game-token-presale-round` ran the real CREATE presale → sold-out gate → CCA floor → Permit2 bid → graduation path
  (real v4 pool seeding still open).
- Match receipts: 3 core tests (verify, tamper/wrong key, shape/domain); included in the core suite. Host offer and
  match-receipt kinds have buzz-core kind tests.
- `pnpm install --frozen-lockfile`, `cargo fmt --all -- --check`, `cargo check --workspace --locked`.

Not exercised automatically: real pointer-lock mouse look in a headed browser, prediction under artificial RTT/loss,
and multi-region latency routing. Matchmaker region selection is metadata only today.

## Still not in this layer

- Match results/leaderboards, ratings, anti-cheat beyond server authority, replays, and moderation.
- Community/key membership checks on package upload; per-key quotas and deletion/GC.
- Sandboxing of untrusted server packages. First-party hosts should run only reviewed digests; creator hosts run their
  own. A verified public host pool running arbitrary creators' code needs container isolation.
- Latency/RTT-based host selection and multi-region matchmaking (the host carries a region label today).
- Full inventory/drops, a stablecoin payment path, host-share payouts, and the production game-token launch (a
  fixed-supply `GameToken`, launch controller and a real-CCA local round exist; the target-chain adapter, real v4 pool
  seeding, Liquidity Launcher wiring and any CREATE facility do not).
