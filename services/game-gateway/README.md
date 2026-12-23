# @creaton/game-gateway

The outbound host tunnel for Play game servers. A creator host behind a home router or CGNAT opens one WebSocket to
this gateway; players and the app reach the host's local Colyseus server through
`http(s)://<gateway>/h/<hostId>/...` and `ws(s)://<gateway>/h/<hostId>/...`. No port forwarding or public hostname
is needed on the host side.

The host agent is another process implementing the protocol below. The gateway never runs game logic and never makes
outbound requests on a host's behalf.

## Environment

| variable | meaning |
|---|---|
| `BUZZ_GAME_GATEWAY_LISTEN` | `host:port` to listen on. Default `127.0.0.1:3120`; `HOST` and `PORT` are used when it is unset. |
| `BUZZ_GAME_GATEWAY_PUBLIC_URL` | public base URL, no trailing slash. Default `http://<listen>`. The host base URL is `${publicUrl}/h/<hostId>`. Set this to the HTTPS reverse proxy in production. |
| `BUZZ_GAME_TUNNEL_TOKENS` | per-host tunnel credentials, comma-separated `hostId:token`. A host sends its own token as `?token=`, `x-tunnel-token` (or `token`), or `Authorization: Bearer …`; a token for another host is rejected. Unset = open tunnel (local/dev only, startup warns). |
| `BUZZ_GAME_GATEWAY_ADMIN_TOKEN` | optional bearer token for `GET /__hosts`; unset leaves that ops listing open. |

A reverse proxy terminates TLS and forwards both ordinary HTTP and WebSocket upgrades. This service speaks HTTP. Keep
the listener on loopback behind the proxy.

## Routes

- `GET /health` → `{ "ok": true, "hosts": <connected host count> }` (open CORS).
- `GET /__hosts` → `{ "hosts": ["<hostId>", …] }`. `BUZZ_GAME_GATEWAY_ADMIN_TOKEN` gates this list when configured.
- `GET /__tunnel?hostId=<id>` (WebSocket upgrade) → host tunnel. `hostId` is `[A-Za-z0-9_-]{1,64}`. A new tunnel for
  an existing host closes the old one with code `4001`; old pending requests and player sockets are failed first.
- `/h/<hostId>/<rest>` → forwarded to the host. `/h/<hostId>` with no rest maps to `/`; the query string is preserved.
  An unknown host gets `502 {"error":"host_offline"}`; a malformed `/h/` path gets `404`.
- WebSocket upgrade to `/h/<hostId>/<rest>` → accepted if the host is connected; otherwise rejected with `502`.

`OPTIONS` preflights are forwarded to the host like any other request, and the host's CORS headers are returned
untouched. The gateway adds no conflicting CORS headers to proxied responses.

## Tunnel protocol

One WebSocket per host; every application frame is a JSON text frame. HTTP bodies and WebSocket payloads are base64.
The gateway implements and sends:

```jsonc
{ "type": "http", "id": "…", "method": "GET", "path": "/matchmake/…?x=1",
  "headers": { "origin": "https://app.example" }, "body": "<base64>" }
{ "type": "wsOpen", "id": "…", "path": "/<processId>/<roomId>?sessionId=…",
  "headers": { "origin": "https://app.example" } }
{ "type": "wsData", "id": "…", "data": "<base64>" }
{ "type": "wsClose", "id": "…" }
```

The host sends back:

```jsonc
{ "type": "httpResponse", "id": "…", "status": 200, "headers": { "content-type": "application/json" }, "body": "<base64>" }
{ "type": "wsData", "id": "…", "data": "<base64>" }
{ "type": "wsClose", "id": "…" }
```

- `path` is always a host-local path beginning with `/`; the gateway never forwards a URL to fetch.
- Hop-by-hop and framing headers (`connection`, `upgrade`, `transfer-encoding`, `keep-alive`, `host`, `content-length`,
  proxy headers, `te`, `trailer`, and WebSocket handshake headers) are dropped in both directions. The gateway sets its
  own `content-length`. It adds `x-forwarded-host`, `x-forwarded-proto` and `x-forwarded-for` to forwarded requests.
- Player WebSocket payload bytes are delivered to the host and back as binary frames, regardless of whether the local
  side called them text or binary. Colyseus uses binary frames; the tunnel message intentionally has no text/binary flag.
- `wsClose` carries no code or reason: a host close closes the player with `1000`; a player close tells the host to close
  its local socket and does not echo a close back. Early player frames are forwarded immediately after `wsOpen`; the
  host agent is expected to queue them while its local socket opens.
- A host close, replacement or malformed/binary tunnel frame fails all its pending requests with `502` and closes its
  players with `1011` (protocol errors close the host socket with `1008`).

## Bounds and failure handling

- HTTP request body: 4 MiB; HTTP response body: 4 MiB. Larger requests get `413`; larger/invalid host responses get `502`.
- Pending HTTP requests per host: 256 (`503` beyond), request timeout: 30 s (`504`), late responses are ignored.
- Player WebSocket frames: 1 MiB; oversized frames close that player (`1009`) and send `wsClose` to the host. At most 128
  player sockets per host (`503` on upgrade when full).
- Tunnel application frame: 8 MiB (`ws` `maxPayload`); host JSON is parsed defensively.
- The gateway pings each host tunnel every 20 s; a host that misses a ping is terminated and removed, and its pending work fails as on any disconnect.
- Unknown message types from a newer host are ignored; malformed JSON, non-JSON/binary tunnel frames and missing types
  close the tunnel. Unknown response ids are ignored.
- A disconnected host fails every pending request and socket immediately; nothing is left waiting for the 30 s timeout.

## Running and testing

```bash
# from the repository root; deps are installed by the workspace install
BUZZ_GAME_TUNNEL_TOKENS=first-party-local:dev-secret pnpm --filter @creaton/game-gateway start
BUZZ_GAME_GATEWAY_LISTEN=127.0.0.1:3120 BUZZ_GAME_GATEWAY_PUBLIC_URL=https://play.example \
  BUZZ_GAME_TUNNEL_TOKENS=first-party-local:secret pnpm --filter @creaton/game-gateway start
pnpm --filter @creaton/game-gateway check
pnpm --filter @creaton/game-gateway test
pnpm --filter @creaton/game-gateway build
```

Tests run real local HTTP and `ws` servers through a host-agent stand-in (`test/helpers.ts`) as well as protocol-level
hosts for malformed frames and caps. No external services are needed.

## Caveats

- TLS is expected at a reverse proxy. The gateway does not terminate TLS itself.
- A host id is an address, not an authentication credential; players reach `/h/<hostId>/...` without a token, exactly as
  they would reach the host's public address. Authentication of players is the host's Colyseus room's job. Use the tunnel
  per-host token for the host side (`BUZZ_GAME_TUNNEL_TOKENS`) and treat `/__hosts` as an ops endpoint.
- Accepting `?token=` is convenient but secrets in URLs can appear in logs; prefer `x-tunnel-token` or `Authorization`.
- HTTP bodies are buffered whole (bounded at 4 MiB); this is aimed at Colyseus matchmaking and game API traffic, not large
  uploads or downloads. Use the content host network for bundles and assets.
- Text/binary WebSocket frame types and close codes are not carried by the JSON tunnel protocol. Everything becomes binary
  data and closes use the normal `1000`/`1011` paths described above.
- All state is in memory in one process. Hosts reconnect to the same process; multi-process scaling would need sticky
  routing or shared presence.
