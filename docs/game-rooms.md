# Play game server (Colyseus)

Play's rooms run on [Colyseus 0.18](https://colyseus.io/) now. The old Rust room service (`crates/buzz-game-rooms`) and its
hand-rolled WebSocket protocol are gone. This document covers what replaced them, how the app talks to it, and what it
does *not* do yet.

## What is in the box

- `services/game-rooms` — a Node/TypeScript Colyseus service, package `@creaton/game-rooms`.
- `app/src/features/rooms` — the lobby and chat screen, now connected with `@colyseus/sdk`.
- `app/public/assets/creaton-game-sdk.v1.js` — the game-side bridge for shared-document games. The app owns that
  connection and passes the shared state and messages to the game frame with `postMessage`.
- `services/game-content`, `services/game-host` and `services/game-gateway` — the content host, authoritative match
  host and tunnel gateway for uploaded games. See [play-games.md](play-games.md).

```
browser: game iframe  <--postMessage-->  room screen (Colyseus SDK)  <--WebSocket-->  Colyseus service
                                                                                        └─ PlayRoom (shared state)
```

The service is still one generic room type, `play`, for what a room was always for: an invite link, up to eight people, a
host, a shared JSON document, chat and small game messages. **This is not action netcode.** The old room service was not
netcode either; it was a shared-document layer. Colyseus is the base for authoritative rooms (fixed timestep, prediction,
reconciliation, lag compensation, reconnection), and a fast game will get its own room class and server-side simulation
later. See "Netcode" below.

## The room contract

`PlayRoomState` (see `services/game-rooms/src/schema.ts`) is synchronised by Colyseus:

| field | meaning |
|---|---|
| `game` | project coordinate the room was opened for, up to 300 characters |
| `players` | ordered array of `{ id, name }`, in join order |
| `host` | the longest-present player's id; becomes empty when the room is empty |
| `doc` | the shared JSON document, as a JSON string because its keys belong to the game |
| `seq` | incremented once per accepted document write; a late joiner gets the whole document and its sequence |

Client → server messages:

- `hello` `{ name }` — set or change the player's name (cleaned of control characters, trimmed, 40 characters max).
- `set` `{ values?, delete? }` — merge top-level document keys and remove keys. Up to 128 keys per call, keys up to 128
  characters with no control characters, and the resulting document at most 64 KiB. Writes are applied by the server in
  arrival order and echoed as a state patch.
- `msg` — any JSON value up to 4 KiB, broadcast to everyone else in the room. Chat is a message with
  `{ channel: "chat", text }`; the server does not store it. The sender does not receive its own message.

Server → client messages:

- `msg` `{ from, data }` — a message from another player.
- `error` `{ code }` — `bad_message`, `bad_update`, `doc_too_large` or `message_too_large`, sent only to the sender.

The first player to join is the host. If the host leaves, the next player in join order becomes host. A dropped
connection keeps its seat (and host role) for up to 30 seconds while the Colyseus SDK retries automatically; the lobby
shows "Connection lost. Reconnecting…" and keeps the game mounted. If the retry fails, `onLeave` removes the player and
moves the host role on. Rooms are empty after the last player leaves (with Colyseus's normal one-second grace); an empty
room opened by `POST /rooms` is disposed by Colyseus's auto-dispose timer if nobody joins.

Limits: `maxClients = 8`; `POST /rooms` refuses a room after 1000 open rooms per process; document 64 KiB; message
4 KiB; 60 messages per second per connection; incoming frame 128 KiB. Everything is in memory: no database, no room persistence, no matchmaking beyond the
room id.

## HTTP and WebSocket surface

Colyseus provides its own matchmaking routes (`POST /matchmake/create/play`, `POST /matchmake/joinById/<id>`, and so on).
On top of those the service adds:

- `POST /rooms` with `{ "game": "<coordinate>" }` → `201 { "id": "<roomId>" }`. This opens an empty room **before** the
  browser navigates to its lobby, as the old service did; the app then joins it with the Colyseus SDK. `400` for a bad
  body, `503` when this process already holds 1000 rooms.
- `GET /health` → `{ "ok": true }`.
- `GET /game-keys` → `{ "publicKey": "<base64url raw Ed25519 public key>" }`. Match hosts use this to verify join
  tickets.
- `POST /hosts/register` with a verified host's `{ id, name, region, url, packages, capacity }`, and
  `POST /hosts/heartbeat` `{ id, packages?, capacity? }`. Both require `Authorization: Bearer <BUZZ_GAME_HOST_TOKEN>`
  when that variable is set. A host must be in `BUZZ_GAME_HOST_ALLOWLIST` (comma-separated ids; empty allows none; `*`
  is for local/dev). Heartbeats expire after 35 seconds; match assignments expire after four hours. `GET /hosts` lists
  them with `online` and `activeMatches`.
- `POST /matches` with `{ matchKey, packageId, name, player? }` → `200 { matchKey, endpoint, roomId, roomName,
  packageId, ticket, hostShareBps, hostKind }`. The match key is the lobby room id; the lobby must still exist on this service (otherwise `404 lobby_not_found`). The matchmaker picks an online host that serves the package
  and has capacity, asks `${host.url}/__host/matches` to open a room, remembers the assignment, and signs a fresh
  ticket for this player. `503` when no eligible host is online; `502` when the host refuses or cannot be reached.

Room ids are Colyseus's short URL-safe ids (`[A-Za-z0-9_-]+`), not the old 32-hex ids. The room link is still
`/room/<id>?g=<project ref>`.

The `receipt` is an Ed25519-signed match receipt (`v:1, kind:"match-receipt", matchKey, packageId, hostId, hostKind,
hostShareBps, roomId, issuedAt`) signed by the platform key; verify it with `verifyMatchReceipt(receipt, publicKey)`
using `GET /game-keys`. It records the terms; it does not pay the host.

Host registration also takes `kind: "first-party" | "community"` (default `community`). Each package's manifest may
set `hosting: { community, hostShareBps }`: when `community` is false only a first-party host is chosen; `hostShareBps`
is the host's share of the creator's hosting-side revenue (default 2500 = 25%, terms only). game-rooms reads the
manifest from `BUZZ_GAME_CONTENT_URL` (cached 60 s) and fails closed for community hosts when it cannot; with no content
URL every package defaults to community hosting. The match response records the terms at creation.

`GET /hosts/:id/receipts` returns the signed match receipts for matches that host served, newest first:
`{ hostId, receipts: [{ v, kind, matchKey, packageId, hostId, hostKind, hostShareBps, roomId, issuedAt, receipt }] }`.
An unknown host id returns an empty list; a malformed id is `400`. This is the ledger input for a future host-share
payout; nothing is paid yet.

`GET /hosting/opportunities` lists packages players recently tried to start without a host:
`{ packageId, wanted, lastWantedAt, onlineHosts, activeMatches }`, sorted by unmet demand. A hoster can add one of
those package ids to `BUZZ_GAME_HOST_PACKAGES`; a lazy host with `*` already serves any package on demand.

CORS and the WebSocket upgrade both use one allowlist, `BUZZ_GAME_ROOMS_ORIGINS` (comma separated, exact origins; a
literal `*` is for local testing only). With the variable unset or empty, browser calls from another origin are refused;
requests without an `Origin` header (server-to-server, tests) pass. Add the exact app origin(s), for example
`http://127.0.0.1:5174` in local dev, to both the relay (`BUZZ_GAME_ROOMS_URL`) and this service. Keep the listener on
loopback behind an HTTPS reverse proxy that forwards WebSocket upgrades.

## Match hosts and tickets

A game with an uploaded server package does not play through `PlayRoom`. The lobby stays on the generic room for
invites, presence and chat; the game itself connects to an independent authoritative Colyseus room on a match host.

1. The app calls `POST /matches` after the lobby opens. The matchmaker picks a verified host that advertises the
   package, asks the host to open a room keyed by the lobby id (idempotent for the whole lobby), and signs an Ed25519
   ticket `{ v, matchKey, roomId, name, player?, exp }` (two hours by default).
2. The app passes `creatonMatchEndpoint`, `creatonMatchRoom` and `creatonMatchTicket` to the game frame. The game
   connects with `@colyseus/sdk`, setting `sdk.http.authToken = ticket`, and joins directly.
3. The host wraps the package room class so it — not the game — verifies the ticket in Colyseus's static `onAuth` and
   checks that the ticket's `matchKey` and `roomId` match the room in `onJoin`. A valid ticket for another room is
   refused. The verified claims arrive as `client.auth`.
4. The host registers with the matchmaker and sends heartbeats. With `BUZZ_GAME_HOST_TOKEN` set, hosts prove they are
   the operator's host; with the allowlist, only named hosts are eligible. A tunnel host registers its gateway URL
   (`<gateway>/h/<hostId>`) as `url`; the matchmaker and players reach it through the tunnel without a public port.

`BUZZ_GAME_MATCH_TICKET_SEED` (32 random bytes, base64url) is the signing seed on game-rooms. When it is unset the
development seed is used; never do that in production. Hosts get the public key from `/game-keys` or from
`BUZZ_GAME_MATCH_PUBLIC_KEY`.

## Running it

```bash
# once, after pulling: root install wires the services and the app
pnpm install

# room service, in its own process
BUZZ_GAME_ROOMS_ORIGINS=http://127.0.0.1:5174 \
BUZZ_GAME_HOST_ALLOWLIST=first-party-local \
  just game-rooms

# relay, with the room service and content host advertised
BUZZ_GAME_ROOMS_URL=http://127.0.0.1:3010 \
BUZZ_GAME_CONTENT_URL=http://127.0.0.1:3012 \
  just relay

# content host, match host and app (vite) in their own processes — see play-games.md
just game-content
just game-host
pnpm -C app dev
```

`BUZZ_GAME_ROOMS_LISTEN` (`host:port`, default `127.0.0.1:3010`) is the listen address; `HOST` and `PORT` are used when
it is unset, which is the usual way to run a Node service in a container or behind a proxy. `BUZZ_GAME_ROOMS_URL` on the
relay is still the http(s) base. `just game-rooms-check` and `just game-rooms-test` run the service's type check and tests;
the rooms Playwright spec (`app/tests/e2e/rooms.spec.ts`) starts the real service and exercises the browser flow.

## Netcode

The `play` room remains the shared-document lobby; it does not run an action-game simulation. An authoritative game is
its own Colyseus room class inside an uploaded package. `games/arena-fps` is the reference: a 4v4/5v5 arena FPS with a
30 Hz fixed timestep, server-owned movement/health/shots/score, client prediction and reconciliation, remote
interpolation, lag-compensated hits and reconnect. It connects to the host directly, with a signed ticket; the lobby's
`postMessage` bridge is not involved in gameplay. See [play-games.md](play-games.md) for the package contract, host and
tunnel details.

## Dependency note

`@colyseus/core` keeps matchmaking, rooms and transports in module-level singletons. If pnpm installs two peer variants
of it (it happened when the app and this service were on different TypeScript majors), the transport and the matchmaker
see different room maps and every join fails with `seat reservation expired`. Keep `typescript` on the same major in
`app/` and `services/game-rooms/`, and use a lockfile install. `pnpm why @colyseus/core` should show one resolved copy.
