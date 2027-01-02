# @creaton/hubweb

Three.js browser client for the Creaton creation hub (`specs/hub-slice-v0.md`): walk a small persistent
world, see other players, edit props by typing a prompt, restore earlier revisions and step through Play
portals. The host (`@creaton/game-hub` on `services/world-rooms`) is authoritative for every position,
prop, revision and portal; this client discovers it through verified signed manifests, joins with a
kind-27000 session proof and renders the host's interest snapshots.

## Run it locally

```bash
# terminal 1 — host on http://127.0.0.1:4200 (needs @creaton/game-hub in the checkout)
. ./bin/activate-hermit
pnpm install
pnpm --filter @creaton/world-rooms dev:hub

# terminal 2 — client on http://127.0.0.1:3200
pnpm --filter @creaton/hubweb dev
```

Open <http://localhost:3200> (or <http://127.0.0.1:3200>) and walk in. Open a second browser profile or
private window for a second player.

### URL parameters

| Param | Default | Meaning |
| --- | --- | --- |
| `host` | `http://127.0.0.1:4200` | Host base URL used for `GET /worlds` discovery and the Colyseus room. |
| `world` | `commons` (or the first `kind: "hub"` world) | World id to join. |
| `name` | generated `Traveler xxxx` | Display name sent with the join and shown on chat/edits. Persisted in `localStorage` when not in the URL. |
| `nsec` | generated dev key | Nostr secret key for this page load only: `nsec1…` bech32 or 64 hex characters. Otherwise a key is generated once and stored in `localStorage` (`hubweb.dev.secret`). |

Example: `http://localhost:3200/?host=http://127.0.0.1:4200&name=Alice`.

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` / arrow keys | Move the local avatar. Sends `move { x, z, yaw }` at 10 Hz while moving and one final `move` on stop; the avatar is clamped to the world bounds from `/worlds`. |
| `Enter` (when nothing is focused) | Focus the chat input. `Enter` sends `chat { text }`; `Escape` leaves the input. |
| Prompt bar (`Apply edit` or `Enter` in the field) | Sends `submitPrompt { text }` and shows the new revision or the host's parser error. |
| `Restore` in World history | Sends `rollback { toRevision }` for that entry. The host appends a new revision whose props equal the restored one. |
| `E` near a portal ring | Shows `Press E to enter <label>` within 3.4 units, then calls `enterPortal { portalId }` and opens the returned Play target in the in-page iframe overlay. |
| Portal list buttons | Same `enterPortal` flow from the HUD without walking. |
| `Escape` | Closes the portal overlay (or blurs the focused input). |

The prompt grammar v0 the host parses: `place <kind> at <x> <z>` (optional `yaw <deg>`, `scale <n>`,
`color <#rrggbb>`), `move <id> to <x> <z>`, `remove <id>`, `rollback to <revision>`, `undo`.

## What the client does

- **Identity (dev only):** generates or loads a Nostr key in `localStorage` (or `?nsec=`), derives the
  pubkey with `nostr-tools/pure`, and implements `NostrSigner` by signing unsigned NIP-01 templates with
  `finalizeEvent`. `@creaton/game-client`'s `WorldConnection` builds the single-use kind-27000 join proof.
- **Discovery + join:** `discoverWorlds` fetches `GET /worlds`, verifies each signed manifest against the
  host `serverId` and world id, and picks the hub world. The initial scene (spawn, bounds, seed props,
  portals, revision) comes from the verified `/worlds` entry (falling back to the manifest `gameplay`
  block) so the world renders before the first interest packet.
- **Interest:** parses `world:interest` defensively (`src/protocol.ts`) and updates props, portals,
  remote players (with smooth interpolation toward the latest authoritative transform), history, stats
  and the local avatar. Malformed rows are dropped rather than crashing the page; the local avatar snaps
  to `self` on the first packet and again if it drifts more than 4 units from the host's position.
- **Events:** handles `hub:chat` and `hub:revision` from `world:event`. Both `{ type, data }` envelopes
  (the gallery/world-rooms convention) and flat `{ type, ...fields }` events are accepted.
- **Command results:** every command is correlated by `commandId` and resolved with a 10 s timeout.
  `promptOutcome`, `rollbackOutcome` and `portalOutcome` accept the host's nested
  `{ ok: true, result: { ... } }` success shape and its `{ ok: false, error, code }` failure shape.
- **Errors and reconnect:** an unreachable host, a host with no hub world or a rejected join shows a
  readable banner with `Retry`. Colyseus auto-reconnect is disabled; the client owns a bounded reconnect
  loop (`src/reconnect.ts`: 500 ms → 5 s backoff, 24 attempts) with an 8 s join timeout and 5 s discovery
  timeout. A socket close or a 6 s heartbeat timeout (skipped while the tab is hidden, reset on
  `visibilitychange`) immediately shows `Connection lost — reconnecting…`, dims the scene
  (`#scene.is-stale`), clears remote players and retries until the host returns or attempts run out
  (`Reconnect`). A pending command resolves as failed on loss, and a failed `Restore` resets its button
  to `Restore` and surfaces the error in the history panel, a toast and the snapshot until the next
  successful rollback or healthy reconnect. `Escape` and typing inputs never move the avatar.

## Rendering

`src/scene.ts` builds the Three.js scene with `WebGLRenderer` (works in Chromium without WebGPU):

- sky gradient, fog, hemisphere + shadow-casting sun + rim light, textured grass ground, grid, stone
  plaza with inlaid ring, soft floating dust;
- props as primitive meshes by `kind` (`cube`, `sphere`, `cylinder`, `pillar`, `tree`, `bench`, `arch`,
  `statue`) coloured by `color` and transformed by `x`, `z`, `yaw`, `scale`; props are diffed by id and
  signature so unchanged props are not rebuilt on every 10 Hz snapshot;
- portals as glowing torus rings with additive discs, ground pads, point lights and floating canvas
  labels (`label` + `▶ gameName`), coloured deterministically by sorted portal id;
- players as coloured capsules with a visor (facing = `yaw`) and a canvas name label; remote positions
  and yaw interpolate exponentially; the local player has a gold ring and a follow camera that lerps
  behind them;
- all textures are generated in code; there are no external assets or fonts.

## HUD

`src/hud.ts` renders plain DOM (no framework) with glass panels: top bar (world name, connection chip,
revision, player count, dev identity), left World history (newest first, author, local time, prompt or
rollback description, `Restore` per non-current entry), right Play portals and Chat, bottom prompt bar
with the grammar hint and result line, portal proximity prompt, toasts, error banner, boot overlay and
the portal iframe overlay (`Open in new tab ↗` + `Close`).

History is only re-rendered when its content or current revision changes, so the 10 Hz interest stream
does not thrash the DOM under the pointer.

## Scripts

```bash
pnpm --filter @creaton/hubweb dev      # Vite dev server on 127.0.0.1:3200 (strict port)
pnpm --filter @creaton/hubweb build    # production bundle in hubweb/dist
pnpm --filter @creaton/hubweb preview  # serve the production bundle on 127.0.0.1:3200
pnpm --filter @creaton/hubweb check    # tsc --noEmit
pnpm --filter @creaton/hubweb test     # tsx --test test/*.test.ts (protocol parsers)
```

## Debug hook

`window.__hubweb.snapshot()` returns the client's current view for scripts and manual debugging:
`hostUrl`, `worldId`, `worldName`, `serverId`, `connection`, `reconnecting`, `error`, `banner`,
`historyError`, `playerPubkey`, `playerName`, `revision`, `props`, `portals`, `players`, `history`,
`local`, `nearbyPortalId`, `chat`, `promptResult`, `lastPrompt`, `lastPortal`, `overlay`, `tick`.

## Tests and verification

- `test/protocol.test.ts` covers the pure protocol layer: interest parsing and bad-row tolerance, prop
  validation/clamping, wrapped and flat events, prompt/rollback/portal result shapes, `/worlds` parsing
  and bounds clamping. A negative control was run by removing the prop-kind allowlist check in
  `parseProp`: two tests failed (`parseProp validates kind…`, `parseInterest rejects… tolerates bad
  rows`), then passed again after restoring the check.
- `test/reconnect.test.ts` covers the backoff schedule and attempt cap, and that the heartbeat only
  declares loss after the window on a visible tab. Negative control: flipping the hidden-tab guard made
  the heartbeat test fail; restoring it passed all 11 tests.
- Browser verification ran two Playwright Chromium clients against (1) a scratch mock hub host and
  (2) the real `@creaton/game-hub` host from `vibe/hub-host` (`bd5b2ec25`) in a separate scratch
  worktree: connect with signed proofs, movement sync, chat, `place bench at 4 -3` revision + prop on
  both clients, invalid prompt negative control, `undo`, Restore buttons, both portals via the panel and
  via walking + `E`, host-unreachable banner + Retry, and host-restart persistence. A dedicated
  reconnect run froze the host (SIGSTOP) during a Restore: the heartbeat surfaced the loss in 7.3 s,
  the button reset from `Restoring…` to `Restore` and showed the rollback error, and the client
  recovered in 0.3 s after SIGCONT; SIGKILL showed the banner in 0.28 s (Alice) / 0.23 s (Bob), both
  clients recovered after restart (Alice measured 2.9 s) and movement synced again. Transcripts and screenshots are in
  `~/.capy/artifacts/captain-capytain/renders/CREA-14/`.

## Scope and non-goals

Dev keys only (no NIP-07/passkeys), parser-only prompts (no LLM planner/preview/approval), primitives
only (no GLB assets), Play games open in an in-page iframe overlay with an external-tab link, and no
mobile layout polish. `src/protocol.ts` is DOM/Three-free so the shapes can be reused or unit-tested.

## File map

```
hubweb/
  index.html          canvas + #hud mount + module entry
  vite.config.ts      dev/preview on 127.0.0.1:3200
  src/
    main.ts           URL params, discovery/join, command correlation, movement loop, debug hook
    identity.ts       dev Nostr key (localStorage / ?nsec=) and NostrSigner
    protocol.ts       hub slice v0 types and defensive parsers/outcome readers
    scene.ts          Three.js renderer, props, portals, avatars, camera
    hud.ts            DOM HUD, history, chat, prompt bar, portal overlay
    styles.css        HUD and overlay styles
  test/protocol.test.ts
```
