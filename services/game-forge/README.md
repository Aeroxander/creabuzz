# @creaton/game-forge — prompt → Play-compatible game service

Phase A of prompt-native game creation (see `CREA-6`): a prompt (or a structured `GameSpec`) compiles to a
**parameterised template game** — a Play package (`game.json` + `client/` + `server/index.js`) whose client and
authoritative Colyseus room are trusted code from this service. A prompt only chooses bounded parameters; it never
produces or runs generated JavaScript. The service also hosts the trusted generic room and serves each built client
so a generated game is playable in two browser tabs immediately.

```
POST /plan { prompt } ──► GameSpec (deterministic compiler; optional LLM planner, validated + fallback)
POST /build { spec }  ──► content-addressed Play package + playUrl
GET  /games/<id>/...  ──► static client + game.json + server/index.js
ws://<forge>/         ──► Colyseus room "forge" (filtered by gameKey), trusted generic room
```

## Run

```bash
. ./bin/activate-hermit
pnpm install --filter @creaton/game-forge...
pnpm --filter @creaton/game-forge start     # http://127.0.0.1:3140 (FORGE_LISTEN)
pnpm --filter @creaton/game-forge dev       # tsx watch
pnpm --filter @creaton/game-forge check     # tsc --noEmit
pnpm --filter @creaton/game-forge test      # node:test suite (incl. live two-client smoke)
pnpm --filter @creaton/game-forge build     # tsc -p tsconfig.build.json -> build/
pnpm --filter @creaton/game-forge run build:template  # optional: preview client bundle -> build/template-main.js
```

The template client bundle (Three.js + `@colyseus/sdk`) and server room bundle are built once per process with
esbuild (`~100 ms`), so `/build` only writes the per-game files (`game.json`, `client/config.js`, `server/index.js`
with an embedded spec) and is deterministic and fast.

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `FORGE_LISTEN` | `127.0.0.1:3140` | Listen address (`host:port`); otherwise `HOST` / `PORT`. |
| `FORGE_PUBLIC_URL` | derived from listen | Public base URL written into `playUrl` (no trailing slash). |
| `FORGE_DATA_DIR` | `./.data/game-forge` | Package files (`packages/<id>/`) and metadata (`meta/<id>.json`); reloaded on start. |
| `FORGE_PROMPT_MAX_LENGTH` | `1000` | Prompt character cap (1–4000). |
| `FORGE_LLM_URL` | unset | OpenAI-compatible base URL (e.g. `http://127.0.0.1:1234/v1`) or full `/chat/completions` URL. |
| `FORGE_LLM_MODEL` | unset | Model name. The LLM planner is **off** unless both URL and model are set. |
| `FORGE_LLM_KEY` | unset | Optional `Authorization: Bearer <key>` for the provider. |
| `FORGE_LLM_TIMEOUT_MS` | `8000` | Per-request timeout (50–120000); a timeout falls back to the deterministic compiler. |

## HTTP contract

All responses are JSON (`Content-Type: application/json`) with `Access-Control-Allow-Origin: *` and CORS preflight
(`OPTIONS` → `204`). Errors use `{ ok: false, error: <code>, message, issues? }`.

### `POST /plan`

Request: `{ "prompt": string }` (trimmed length 1–`FORGE_PROMPT_MAX_LENGTH`).

Success `200`:

```json
{
  "ok": true,
  "spec": { "version": 1, "archetype": "tag", "name": "Glow Chase", "goal": "…",
            "arenaSize": 30, "objectCount": 8, "speed": 8,
            "colors": { "background": "#0a1f1a", "accent": "#ef4444",
                        "objects": ["#ef4444", "#22d3ee"] },
            "maxPlayers": 4, "tickRate": 30, "duration": 45 },
  "notes": ["archetype: tag (matched \"tag\")", "name: \"Glow Chase\" (from prompt)", "…"],
  "planner": "deterministic"
}
```

- Deterministic compiler: same prompt ⇒ identical `spec` and `notes`. It reads archetype keywords, numbers with
  units, qualitative size/speed words, colour names and `#rrggbb` hex values, and clamps everything into the caps
  below (notes record clamping). Unrecognised prompts use the default `collect` template (`arenaSize 24`,
  `objectCount 12`, `speed 6.5`, `maxPlayers 8`, `tickRate 20`, `duration 90`).
- Optional LLM planner: when `FORGE_LLM_URL` + `FORGE_LLM_MODEL` are set, the service calls
  `<url>/chat/completions` with a fixed system prompt asking for strict JSON matching `GameSpec`, validates the
  output with the same validator as `/build`, and returns `planner: "llm"` (notes include the deterministic notes).
  Any error, timeout or invalid output falls back to the deterministic spec with a note
  (`LLM planner unavailable (<reason>); used deterministic compiler`).
- Errors: `400 prompt_required`, `400 prompt_too_long`, `400 invalid_request`, `400 invalid_json`,
  `413 payload_too_large` (body limit 32 KiB).

### `POST /build`

Request: `{ "spec": GameSpec }` (exactly the shape `/plan` returns; unknown fields are rejected).

Success `200`:

```json
{
  "ok": true,
  "packageId": "fb895971…c973",
  "manifest": { "format": 1, "name": "Glow Chase", "entry": "client/index.html",
                "server": { "entry": "server/index.js", "room": "forge",
                            "tickRate": 30, "maxPlayers": 4 } },
  "playUrl": "http://127.0.0.1:3140/games/fb895971…c973/client/index.html"
}
```

- `packageId` is the lower-case SHA-256 of the sorted package file tree, so the same spec and template always
  produce the same `packageId` (idempotent, content-addressed).
- The manifest is validated by `parseGameManifest` from `packages/creaton-core/src/project/game-package.ts`.
- Errors: `400 spec_required`, `400 invalid_spec` with `issues: [{ path, message }]` (e.g. `arenaSize`, `extra`,
  `colors.objects[1]`), `400 invalid_request`, `400 invalid_json`, `413 payload_too_large`.

### `GET /games`

`200 { ok: true, games: [{ packageId, name, archetype, playUrl, manifest, spec }] }`, sorted by name then
`packageId`.

### `GET /games/<packageId>` and `GET /games/<packageId>/...`

Serves the built package statically (`GET` / `HEAD`, content-addressed cache headers):

- `/games/<packageId>` or `/games/<packageId>/` → `client/index.html`
- `/games/<packageId>/client/index.html`, `client/config.js`, `client/main.js`, `client/style.css`, `game.json`,
  `server/index.js` → the matching package file
- Unknown package id → `404 { ok: false, error: "game_not_found" }`; missing file or unsafe path (traversal,
  dotfile, backslash) → `404 { ok: false, error: "not_found" }`.

`client/config.js` contains `window.__FORGE_GAME__ = { spec, gameKey };` — the only per-game client data.

### `GET /health`

`200 { ok: true }`.

### Playable room (Colyseus, same port)

- WebSocket transport on the same HTTP server; room type `forge`, filtered by `gameKey` (`filterBy(["gameKey"])`).
- The client bundle reads `gameKey` from `client/config.js` and calls
  `client.joinOrCreate("forge", { gameKey, name })` against `window.location.origin` (`?name=<player>` names the
  avatar; default is `Player NNN`).
- Play match style is also supported: if the URL carries `creatonMatchEndpoint`, `creatonMatchRoom` and
  `creatonMatchTicket`, the client joins that room by id with the ticket as the bearer token (the same shape
  `@creaton/play-sdk`'s `connectMatch` expects).
- Unknown `gameKey` → join is rejected (`unknown_game`).
- Two clients with the same `gameKey` share one room; different games get different rooms.
- Each generated package's `server/index.js` exports the same trusted room class (`room` / default) with its spec
  embedded as JSON, so a Play host can import it directly (`defineRoom(room)`). It depends only on
  `@colyseus/core` and `@colyseus/schema` (provided by the host), like the starters.

## GameSpec

```ts
interface GameSpec {
  version: 1;
  archetype: "collect" | "tag";
  name: string;          // 1–48 chars
  goal: string;          // 1–120 chars
  arenaSize: number;     // integer 12–48, full side length of the square arena
  objectCount: number;   // integer 1–24 orbs in play
  speed: number;         // 2–12 world units/s
  colors: {
    background: string;  // #rrggbb
    accent: string;      // #rrggbb
    objects: string[];   // 1–8 × #rrggbb
  };
  maxPlayers: number;    // integer 2–16
  tickRate: number;      // integer 10–60 Hz
  duration: number;      // integer 30–300 s per round
}
```

`validateGameSpec` is strict: unknown fields, wrong types, out-of-range values, non-integers, bad colours and
over-long strings are rejected with a `path` and `message`.

## Gameplay (trusted generic room)

Both archetypes are timed, score-based rounds; the server owns positions, scores, orbs, the timer, `it` and the
winner. The client only sends a normalised `move` message and renders the synced state.

- **collect**: touch a glowing orb to score +1; the orb respawns elsewhere (seeded PRNG from the spec, so spawn
  layout is deterministic per game).
- **tag**: one player is `it` (the first to join; re-assigned on leave or a new round). Touching another player
  passes `it`, awards the tagger +1 and starts a 1.5 s cooldown. Orbs still score +1.
- Round ends at `duration`: `phase = 1`, `winner` = highest score (tie-break by name). A fresh round starts 5 s
  later. Players move with WASD / arrow keys; the arena clamps movement to `arenaSize / 2 - 0.6`.

## Package layout

```
game.json          manifest v1 (format, name, entry, server { entry, room: "forge", tickRate, maxPlayers })
client/index.html  static shell (template)
client/style.css   static styles (template)
client/main.js     prebuilt template bundle: Three.js scene + @colyseus/sdk (template)
client/config.js   window.__FORGE_GAME__ = { spec, gameKey }  (data only)
server/index.js    bundled trusted room + embedded spec JSON  (data only)
```

`packageId = SHA-256(sorted path + bytes)`, `gameKey = first 32 hex of SHA-256(canonical spec)`. The client bundle
and server room code are byte-identical across games; only the JSON spec/config changes.

## Tests

`pnpm --filter @creaton/game-forge test` runs (`tsx --test --test-force-exit`, matching the other Colyseus
packages):

- `test/planner.test.ts` — prompt determinism, archetype/parameter extraction, default template, cap clamping,
  colour parsing, corpus validity, strict validator rejections.
- `test/build.test.ts` — template build once/reuse, build determinism, manifest validity through
  `parseGameManifest`, prompt-as-data checks (template code unchanged, raw prompt absent from files).
- `test/package-server.test.ts` — the generated package's `server/index.js` runs standalone in
  `ColyseusTestServer`: spec-driven orbs/maxClients, two clients share state, movement, orb scoring + respawn, tag
  transfer, round end + winner.
- `test/serving.test.ts` — `/health`, `/plan`, `/build`, `/games`, static serving, traversal/unknown handling,
  error codes, payload limits, relative data dir, persistence across restart.
- `test/llm.test.ts` — fake OpenAI-compatible provider: valid JSON (and fenced JSON) used; invalid JSON,
  out-of-range spec, HTTP 500, malformed response and timeout all fall back; no provider call when unconfigured.
- `test/live-smoke.test.ts` — starts the real service, plans + builds from a prompt, connects two real
  `@colyseus/sdk` clients over WebSocket, sees synced players/orbs/movement/tag state, separate rooms per game,
  unknown `gameKey` rejected.

Test data lives under `services/game-forge/.data/` (gitignored).

## Deliberately not done (Phase A)

- **No arbitrary generated JS.** Prompts never produce executable server or client code: the client and room are
  fixed templates, and a spec is plain data (name/goal strings are JSON-escaped and rendered via `textContent`).
  Arbitrary creator code stays blocked until container/WASM isolation exists (see `CREA-6`).
- **No LLM by default.** The deterministic compiler is the default; the LLM planner only runs when
  `FORGE_LLM_URL` + `FORGE_LLM_MODEL` are configured. No live provider is called in tests (fake provider only).
- **No publishing to Play yet.** `/build` produces a valid package tree and serves it from the forge, but does not
  upload it to `game-content` (kind-24242 permit), create a kind-37001 record, register `game-rooms` matches, or
  produce a zip. No Play host allowlist entry is added.
- **No auth, rate limits or quotas.** The service defaults to loopback; anyone who can reach it can plan/build.
  CORS is `*`.
- **No persistence of live room state.** Rounds are in-memory (empty rooms dispose after the first join, like the
  starters). Built packages persist on disk.
- **No custom assets, items, tokens, audio or chat.** The only game content is orbs, avatars and the arena.
- **No production hardening** (TLS, proxy, multi-instance rooms, abuse moderation, AI provenance labels).
