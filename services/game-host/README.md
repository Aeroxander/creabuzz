# @creaton/game-host

The authoritative match host for Play. It loads uploaded game packages from the content host, checks signed platform
match tickets, and runs the game's Colyseus rooms. The same process serves the first-party regional host and a
creator/community host; only the environment and package allowlist differ.

## Run

Direct (loopback, no tunnel):

```bash
BUZZ_GAME_HOST_ID=local-host \
BUZZ_GAME_CONTENT_URL=http://127.0.0.1:3012 \
BUZZ_GAME_HOST_PACKAGES='<package-id>' \
BUZZ_GAME_ROOMS_URL=http://127.0.0.1:3010 \
BUZZ_GAME_HOST_PUBLIC_URL=http://127.0.0.1:3110 \
BUZZ_GAME_HOST_TOKEN=dev-host-token \
pnpm --filter @creaton/game-host start
```

On `game-rooms`, set `BUZZ_GAME_HOST_ALLOWLIST` to the host id (or `*` for local) and `BUZZ_GAME_HOST_TOKEN` to the
same value.

Creator/community host behind the gateway (no port forwarding):

```bash
BUZZ_GAME_GATEWAY_URL=ws://127.0.0.1:3120 \
BUZZ_GAME_GATEWAY_PUBLIC_URL=http://127.0.0.1:3120 \
BUZZ_GAME_TUNNEL_TOKEN=dev-tunnel-token \
# plus the variables above; the registered URL becomes <gateway>/h/<hostId>
pnpm --filter @creaton/game-host start
```

`BUZZ_GAME_HOST_PACKAGES` is a comma-separated allowlist of package ids (64 lower-case hex). `*` allows a local/dev
host to fetch a package on its first match request; unknown ids are still only valid 64-hex strings. With an
allowlist, an id outside it is refused with 404. Packages are downloaded from
`<BUZZ_GAME_CONTENT_URL>/g/<id>/package.zip`, checked against the id's SHA-256, safely unzipped, validated with
`parseGameManifest`, and cached at `<data dir>/packages/<id>/`.

The host sets `process.env.BUZZ_GAME_MATCH_PUBLIC_KEY` before importing package modules. The key comes from
`BUZZ_GAME_MATCH_PUBLIC_KEY`, or from `GET <BUZZ_GAME_ROOMS_URL>/game-keys` at startup.

## Environment

| variable | meaning |
|---|---|
| `BUZZ_GAME_HOST_LISTEN` | `host:port`, default `127.0.0.1:3110` (`HOST`/`PORT` fallback) |
| `BUZZ_GAME_HOST_ID` | host id, default generated once and saved as `<data>/host-id` |
| `BUZZ_GAME_HOST_NAME` / `BUZZ_GAME_HOST_REGION` | directory name and region, defaults `Creaton game host` / `local` |
| `BUZZ_GAME_HOST_KIND` | `first-party` (may serve packages with `hosting.community=false`) or `community` (default) |
| `BUZZ_GAME_HOST_CAPACITY` | max live/in-flight matches, default 8, 1–64 |
| `BUZZ_GAME_HOST_NOSTR_RELAY` | optional HTTP(S) relay base; with the key set, publish a public kind-37022 host offer |
| `BUZZ_GAME_HOST_NOSTR_KEY` | optional host Nostr secret key (hex or nsec); both offer env vars are set together |
| `BUZZ_GAME_HOST_NOSTR_RECEIPTS` | opt-in `1`/`true`: republish this host's signed match receipts as Nostr events (needs the relay/key and rooms URL) |
| `BUZZ_GAME_HOST_PUBLIC_URL` | public base in direct mode; defaults to the listen address |
| `BUZZ_GAME_CONTENT_URL` | content host base (required when packages are configured) |
| `BUZZ_GAME_HOST_PACKAGES` | package ids, or `*` |
| `BUZZ_GAME_HOST_DATA_DIR` | data dir; default `services/game-host/.data/game-host` |
| `BUZZ_GAME_ROOMS_URL` | matchmaker base; registration is skipped when unset |
| `BUZZ_GAME_HOST_TOKEN` | if set, required on `/__host/matches` and sent as `Authorization: Bearer <token>` on register and heartbeat |
| `BUZZ_GAME_HOST_AUTO` | opt-in `1`/`true`: poll `/hosting/opportunities`, load and advertise wanted packages; off by default |
| `BUZZ_GAME_HOST_AUTO_LIMIT` | most packages one auto-host poll loads, default 3, 1–20 |
| `BUZZ_GAME_MATCH_PUBLIC_KEY` | base64url raw 32-byte Ed25519 public key; otherwise fetched from `/game-keys` |
| `BUZZ_GAME_GATEWAY_URL` | gateway tunnel base (`ws://` or `wss://`), enables the outbound tunnel |
| `BUZZ_GAME_GATEWAY_PUBLIC_URL` | gateway public base; default derives from the gateway URL |
| `BUZZ_GAME_TUNNEL_TOKEN` | optional token appended to the tunnel URL as `token=` |

## HTTP

- `GET /health` → `{ ok: true, hostId, packages }` (`packages` includes `*` while a lazy host can fetch on demand).
- `POST /__host/matches` `{ matchKey, packageId }` → `201` on creation, `200` when the same match key still has a
  live room, with `{ roomId, roomName }`. Requires `Authorization: Bearer <BUZZ_GAME_HOST_TOKEN>` when a host token
  is configured. Unknown/disallowed package → 404; digest/archive/manifest problem → 422;
  same match key with another package → 409; capacity reached → 503.
- Plus Colyseus's own `/matchmake/joinById/<roomId>` and WebSocket transport. Browser clients send the platform ticket
  as `Authorization: Bearer <ticket>`; `@colyseus/sdk` does this with `sdk.http.authToken = ticket`.

Registration calls `POST <rooms>/hosts/register` (after the server listens and eager packages load) and
`POST <rooms>/hosts/heartbeat` every 10 seconds, with bounded registration retry. Shutdown stops heartbeat and lets the
matchmaker expire the host. `POST /matches` on the matchmaker calls the host's `/__host/matches`.

## Package runtime

A package is `game.json`, `client/`, and for this host a `server/` ESM entry. The manifest must have a server block;
`server.entry` must be under `server/`, and the room name is registered as the Colyseus room type.

The package's server module must export the Colyseus room class as `room` or as the default export, extend the
**host-provided** `@colyseus/core` `Room`, and use the normal prototype lifecycle methods (`onCreate`, `onJoin`,
`onDrop`, ...). The host wraps the class with a static `onAuth` that verifies `verifyMatchTicket` and an `onJoin` that
checks `matchKey` and `roomId`, then delegates to the package's hooks. `onDrop`/`allowReconnection` are inherited.
`game.json`'s `maxPlayers` caps the wrapped room's `maxClients`.

Packages are extracted under the host data dir (default `services/game-host/.data/...`). Each extracted package gets a
small generated `package.json` (`type: module`) and a `node_modules` symlink to the host's own dependencies, so
`@colyseus/core`, `@colyseus/schema` and `@colyseus/ws-transport` resolve to the host's copies even when the data dir is
a deployment volume outside the service tree. The host does not install packages or resolve extra npm dependencies for
a game.

## Tunnel

With a gateway configured, the host connects outbound to `${gatewayUrl}/__tunnel?hostId=...&token=...` and serves the
gateway's JSON tunnel frames: HTTP requests/responses with base64 bodies, and WS open/data/close with base64 frames.
Local sockets use the `ws` package. The tunnel reconnects with bounded backoff. The gateway must have this host id and
token in its `BUZZ_GAME_TUNNEL_TOKENS` map; credentials are per host. If the gateway is absent, direct mode is
unchanged.

## Check and test

```bash
pnpm --filter @creaton/game-host check
pnpm --filter @creaton/game-host test
pnpm --filter @creaton/game-host build
```

Tests start in-process fake content/rooms/gateway servers and use a fixture Colyseus package from `test/helpers.ts`.
