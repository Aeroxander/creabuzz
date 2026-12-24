# @creaton/game-content

Creaton Play's static game package host. A creator uploads one zip (`game.json`, `client/`, optional `server/`), the
service validates and extracts it, and serves the client, manifest and original `package.zip` from a content-addressed
URL. Game hosts download the zip by package id; this service does not run game servers.

## API

- `GET /health` → `200 { "ok": true }`.
- `POST /packages`
  - Body: raw zip bytes. `Content-Type: application/zip` or `application/octet-stream`.
  - `X-SHA-256: <lowercase hex sha256 of body>` (must match both the body and the permit's `x` tag).
  - `Authorization: Nostr <base64(JSON kind-24242 event)>` with tags:
    - `t=upload`
    - `x=<body sha256>`
    - `expiration=<unix seconds in the future>`
    - `server=<the request host, e.g. 127.0.0.1:3012>`
    The signature is verified with `nostr-tools`.
  - First upload: `201`; same bytes again: `200` (idempotent). Body:
    ```json
    {
      "id": "<sha256>",
      "url": "<public>/g/<id>/client/index.html",
      "packageUrl": "<public>/g/<id>/package.zip",
      "manifestUrl": "<public>/g/<id>/game.json",
      "manifest": { "format": 1, "name": "...", "entry": "client/index.html", "server": { ... } }
    }
    ```
  - Auth failure (missing/malformed/wrong signature, hash, expiry, server, verb or kind): `401 { "error": "unauthorized" }`.
  - Unsupported content type: `415`. Unknown upload browser origin: `403`. Bad archive/manifest: `400` (`invalid_package`,
    `invalid_manifest`, `missing_entry`, `too_many_files`); over a size limit: `413 { "error": "package_too_large" }`.
- `GET|HEAD /g/:id/*`
  - Serves the extracted files and `package.zip` with a MIME type by extension.
  - `Cache-Control: public, max-age=31536000, immutable`, `Access-Control-Allow-Origin: *`,
    `Cross-Origin-Resource-Policy: cross-origin`; no directory listings; dotfiles, traversal and symlinks are refused.
  - Missing files: `404 { "error": "not_found" }`.
  - Upload `OPTIONS` follows `BUZZ_GAME_CONTENT_ORIGINS`; public `GET`/`OPTIONS` is open.

## Package rules

- Root must hold `game.json`, valid according to `parseGameManifest` from
  `packages/creaton-core/src/project/game-package.ts`; `entry` must be a file under `client/`.
- If `server` is present, `server.entry` must be a file under `server/`; server files without a `server` manifest are
  refused. No other top-level files or directories are allowed.
- Limits: zip ≤ `GAME_PACKAGE_LIMITS.bytes` (64 MiB); ≤ 2,000 files (directories counted separately); each file
  ≤ 64 MiB (Godot Web exports carry a ~41 MB GDExtension wasm); total uncompressed ≤ 128 MiB. The archive is only inflated through fflate's per-entry filter, after the
  path/size checks.
- Rejected: absolute paths, backslashes, control characters, `.`/`..` segments, dotfiles, duplicate/case-colliding paths,
  a file used as a parent directory, and symlink/special Unix file modes.
- Files are written with mode `0644`, directories `0755`. The zip is extracted into a temporary directory under the data
  dir and renamed into `g/<id>/` only after every check passes. A failed upload leaves no serveable package.
- `package.zip` is stored byte-for-byte. Re-uploading the same id returns the stored package without re-extracting.

## Storage

`BUZZ_GAME_CONTENT_DIR` (default `./.data/game-content`, gitignored):

```
<dir>/g/<sha256>/package.zip
<dir>/g/<sha256>/game.json
<dir>/g/<sha256>/client/...
<dir>/g/<sha256>/server/...
```

## Settings

| env | default | meaning |
|---|---|---|
| `BUZZ_GAME_CONTENT_LISTEN` | `127.0.0.1:3012` | listen `host:port`; used first |
| `HOST` / `PORT` | `127.0.0.1` / `3012` | fallback when the above is unset |
| `BUZZ_GAME_CONTENT_PUBLIC_URL` | `http://<listen>` | public base written into URLs, no trailing slash |
| `BUZZ_GAME_CONTENT_DIR` | `./.data/game-content` | extraction/storage root |
| `BUZZ_GAME_CONTENT_ORIGINS` | empty | exact upload origins, comma separated; `*` for local tests only |

## Caveats

- The permit proves control of a signing key; **community membership or package ownership is not checked** here. The
  relay/app can gate who may call this host, or a later revision can check keys against the community.
- The origin allowlist is browser CORS guidance; the signed permit is the access gate for non-browser callers.
- There is no per-key rate limit, quota, delete or garbage collection yet. Anyone with a valid key can fill
  `BUZZ_GAME_CONTENT_DIR` up to available disk.
- **Everything in a package is public**, including `server/`. Do not put secrets in a package.
- No Range requests are implemented; files are served whole with `Accept-Ranges: none`.
- The built entry imports `@creaton/core` TypeScript directly (as the other Play services do), so run it with Node 24+
  or with `tsx`.

## Run

```bash
pnpm install
BUZZ_GAME_CONTENT_ORIGINS=http://127.0.0.1:5174 pnpm --filter @creaton/game-content start
# or: pnpm --filter @creaton/game-content build && node services/game-content/build/index.js

pnpm --filter @creaton/game-content check
pnpm --filter @creaton/game-content test
pnpm --filter @creaton/game-content build
```


## Cross-origin isolation

Every `/g/` response sends `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: credentialless`
(matching the app shell, so a nested game frame becomes cross-origin isolated) and `Cross-Origin-Resource-Policy:
cross-origin`. This is what lets Godot Web exports with GDExtension support (and other threaded wasm) run in a Play
iframe; the app delegates `cross-origin-isolated` on its game iframes.
