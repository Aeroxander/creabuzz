# Putting Play on a server

Status: deployment notes for the branch `game` MVP. The commands and nginx lines are examples; they have not been
run against a production host from this repo. The code checks are in
[PRODUCTION.md](PRODUCTION.md), and the full checklist is still there.

## What runs

| Process | What it does | Address |
|---|---|---|
| the relay (`buzz-relay`) | serves the app, the event store, `/info` | the community's https host |
| `buzz-game-rooms` | the rooms' WebSockets and `POST /rooms` | its own https host, e.g. `rooms.example.com` |
| the app build | served by the relay from `BUZZ_WEB_DIR` | the same host as the relay |

The room service must be reachable by every player's browser and must be **https** (the app turns that into `wss://`
for the socket). The room service is one process: rooms live in memory, and a restart loses them.

## Settings

Room service (`crates/buzz-game-rooms`):

```bash
BUZZ_GAME_ROOMS_LISTEN=127.0.0.1:3010
# The exact app origin(s), comma separated. No trailing slash. "*" is for a local try-out only.
BUZZ_GAME_ROOMS_ORIGINS=https://app.example.com
```

Relay:

```bash
BUZZ_GAME_ROOMS_URL=https://rooms.example.com   # advertised as `gameRooms` in /info
```

The app has no build-time room setting: it reads `gameRooms` with the rest of `/info` before it opens. With the
value unset the **Play with a friend** button is not drawn.

## Example: nginx in front of the room service

Add the `map` and limits to the `http {}` block (not to the `server {}` block):

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

# Room creation is a POST /rooms; a small per-address limit stops a script filling the room table.
limit_req_zone $binary_remote_addr zone=rooms_create:10m rate=12r/m;
limit_conn_zone $binary_remote_addr zone=rooms_conn:10m;
```

Then a server in the same nginx:

```nginx
upstream buzz_rooms {
    server 127.0.0.1:3010;
}

server {
    listen 443 ssl;
    http2 on;
    server_name rooms.example.com;

    # ... your existing certificate lines ...

    # Rate limits. OPTIONS preflights also reach /rooms, so the burst leaves room for them.
    limit_conn rooms_conn 20;

    location = /rooms {
        limit_req zone=rooms_create burst=8 nodelay;
        include /etc/nginx/snippets/buzz-rooms-proxy.conf;
    }

    location / {
        include /etc/nginx/snippets/buzz-rooms-proxy.conf;
    }
}
```

`/etc/nginx/snippets/buzz-rooms-proxy.conf`:

```nginx
proxy_pass http://buzz_rooms;
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection $connection_upgrade;
proxy_buffering off;

# The room server sends a Ping every 20 s and drops a connection after 70 s of silence.
# Leave these above that, or a quiet room is cut by the proxy.
proxy_read_timeout 90s;
proxy_send_timeout 90s;
```

Do not expose `127.0.0.1:3010` itself: the listener has no TLS and trusts the proxy for origin limits. The origin
allowlist is enforced by the room service: with `BUZZ_GAME_ROOMS_ORIGINS` unset, a browser on another origin is
refused; a request with no `Origin` (curl, a server) is still answered.

The room service binds to loopback by default. If it is not behind a proxy, use another listener arrangement and
terminate TLS somewhere in front of it.

## Example: systemd unit

```ini
[Unit]
Description=Creaton game rooms
After=network.target

[Service]
ExecStart=/opt/creabuzz/buzz-game-rooms
Environment=BUZZ_GAME_ROOMS_LISTEN=127.0.0.1:3010
Environment=BUZZ_GAME_ROOMS_ORIGINS=https://app.example.com
Restart=always
RestartSec=2
DynamicUser=yes
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

## Check it

```bash
curl -fsS https://rooms.example.com/health
# {"ok":true}

curl -fsS -H 'Accept: application/nostr+json' https://app.example.com/info | grep -o '"gameRooms":"[^"]*"'
# "gameRooms":"https://rooms.example.com"
```

Then open a game page in the app: **Play with a friend** should create a room. If the button is absent, `/info` does
not name the room service (or the page was built before the relay setting was changed). If the button is there but
the room does not open, look at the room service's log and the browser console (an origin refusal shows as a CORS
error).

The real relay serves the app with `Cross-Origin-Embedder-Policy: credentialless` (the app shell's isolation
headers). The app puts every game iframe in the `credentialless` HTML attribute so an ordinary game page still loads.
Do not judge this from the Vite preview: it sends none of those headers. A run against the real relay found that
without the attribute the browser refused the game frame with `ERR_BLOCKED_BY_RESPONSE`; with it the same page loaded.

To try the whole thing on one machine before a server:

```bash
# terminal 1 — the room service
BUZZ_GAME_ROOMS_LISTEN=127.0.0.1:3010 \
BUZZ_GAME_ROOMS_ORIGINS=http://127.0.0.1:5174 \
  cargo run -p buzz-game-rooms

# terminal 2 — the relay with the room service advertised
BUZZ_GAME_ROOMS_URL=http://127.0.0.1:3010 just relay
```

Use the origin the app is actually served from in `BUZZ_GAME_ROOMS_ORIGINS` (the app's preview port differs from the
dev port). A `just relay` sources `.env`, so set the relay value there or export it after the source.

## Still to do before an open launch

The room service has no metrics endpoint yet and no persistence. A restart drops every room and a player on a dead
network can stay in the roster until the next ping or the proxy closes them. There is no game-level takedown tool
beyond reports. Those are in [PRODUCTION.md](PRODUCTION.md), with the rest of the pre-launch gate.
