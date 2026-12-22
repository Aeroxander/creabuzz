# Play game server (Colyseus)

Play's rooms run on [Colyseus 0.18](https://colyseus.io/) now. The old Rust room service (`crates/buzz-game-rooms`) and its
hand-rolled WebSocket protocol are gone. This document covers what replaced them, how the app talks to it, and what it
does *not* do yet.

## What is in the box

- `services/game-rooms` — a Node/TypeScript Colyseus service, package `@creaton/game-rooms`.
- `app/src/features/rooms` — the lobby and chat screen, now connected with `@colyseus/sdk`.
- `app/public/assets/creaton-game-sdk.v1.js` — unchanged game-side bridge. The app still owns the connection and passes
  the shared state and messages to the game frame with `postMessage`, so existing games do not have to change.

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

Room ids are Colyseus's short URL-safe ids (`[A-Za-z0-9_-]+`), not the old 32-hex ids. The room link is still
`/room/<id>?g=<project ref>`.

CORS and the WebSocket upgrade both use one allowlist, `BUZZ_GAME_ROOMS_ORIGINS` (comma separated, exact origins; a
literal `*` is for local testing only). With the variable unset or empty, browser calls from another origin are refused;
requests without an `Origin` header (server-to-server, tests) pass. Add the exact app origin(s), for example
`http://127.0.0.1:5174` in local dev, to both the relay (`BUZZ_GAME_ROOMS_URL`) and this service. Keep the listener on
loopback behind an HTTPS reverse proxy that forwards WebSocket upgrades.

## Running it

```bash
# once, after pulling: root install wires the service and the app
pnpm install

# room service, in its own process
BUZZ_GAME_ROOMS_ORIGINS=http://127.0.0.1:5174 just game-rooms

# relay, with the room service advertised
BUZZ_GAME_ROOMS_URL=http://127.0.0.1:3010 just relay

# app (vite, separately)
pnpm -C app dev
```

`BUZZ_GAME_ROOMS_LISTEN` (`host:port`, default `127.0.0.1:3010`) is the listen address; `HOST` and `PORT` are used when
it is unset, which is the usual way to run a Node service in a container or behind a proxy. `BUZZ_GAME_ROOMS_URL` on the
relay is still the http(s) base. `just game-rooms-check` and `just game-rooms-test` run the service's type check and tests;
the rooms Playwright spec (`app/tests/e2e/rooms.spec.ts`) starts the real service and exercises the browser flow.

## Netcode

Colyseus 0.18 ships an authoritative fixed-timestep loop, input buffering, client-side prediction and reconciliation,
remote interpolation and lag compensation, but those belong to a **game's own room class and server-side simulation**,
not to this generic shared-document room. A fast game will ship a client and a server mini-game; the server runs the
simulation and validates inputs, and the game connects with `@colyseus/sdk` directly instead of through the lobby bridge.
That is the next layer, not something this migration pretends to have shipped. The current `play` room remains the
casual co-op / lobby room.

## Dependency note

`@colyseus/core` keeps matchmaking, rooms and transports in module-level singletons. If pnpm installs two peer variants
of it (it happened when the app and this service were on different TypeScript majors), the transport and the matchmaker
see different room maps and every join fails with `seat reservation expired`. Keep `typescript` on the same major in
`app/` and `services/game-rooms/`, and use a lockfile install. `pnpm why @colyseus/core` should show one resolved copy.
