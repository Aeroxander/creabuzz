# Creaton FPS — Godot starter

A **Godot 4.6 web-export FPS** for Creaton Play, based on Kenney's [Starter Kit FPS](https://github.com/KenneyNL/Starter-Kit-FPS)
(MIT code; CC0 3D/2D assets), extended with:

- the **Creaton VRM** avatar — a third-person body for the local player (`V` toggles it), the avatar for other players,
  and a friendly **Creaton NPC** patrolling the arena with a procedural arm/leg walk cycle (shoot it to test hits; it respawns after 2 seconds);
- a **Colyseus Godot SDK** client that predicts local movement from sequenced inputs and reconciles against the server;
- a small Colyseus **room package** (`server/index.js`) that runs **server-authoritative movement at 60 Hz** and **PvP
  combat**: fixed-tick input simulation with shared collision rules, fire cooldown, aim rays, player hit spheres, health
  (100), weapon damage (25/10), score, death and a 2 s respawn, then broadcasts `hit`/`kill`/`respawn` for crosshair
  feedback.

This is a *starter*, not a finished networked game. Movement is a deterministic **flat-floor** model with four wall
footprints (not the full 3D platform collision), so walking off elevated geometry is not represented server-side; the
local NPC/enemies remain single-player targets, and the server ray test does not consult map geometry, so shots can
pass through walls. Add a shared 3D collision map and shot occlusion when extending it.

### Movement authority and prediction

`scripts/movement.gd` mirrors `server/movement.js` exactly: 5 m/s XZ movement, bounds ±14, player radius 0.42, floor at
0.5, gravity 20, double jump at 8 m/s, and four axis-aligned wall footprints. The client sends only an input command per
60 Hz physics tick: `{seq, moveX, moveZ, yaw, jump}`. The server consumes up to four buffered inputs per tick, updates
the authoritative `x/y/z/yaw/vy/jumps`, records `lastProcessedSeq`, and patches state at 60 Hz.

The client predicts the same step immediately, keeps unacknowledged inputs, and on every snapshot resets to the server
body then replays inputs after `lastProcessedSeq` (reconciliation). Remote avatars are smoothed toward the latest
snapshot; death clears pending inputs, and respawn teleports to the server state. This removes client-reported
positions: a client can rotate/aim and send inputs, but it cannot move itself past the server's step.

## Layout

```
project.godot              Godot project (main scene: scenes/main.tscn)
objects/player.gd          Kenney FPS player + VRM body / V toggle
scripts/creaton_npc.gd     friendly Creaton NPC: VRM, patrol + limb walk cycle, hit shape, respawn
scripts/network.gd         Colyseus join, input prediction/reconciliation, remote smoothing, fire/combat
scripts/movement.gd        deterministic movement step mirrored from server/movement.js
scripts/creaton_avatar.gd  builds the scaled Creaton VRM instance
assets/creaton/            creaton.vrm (canonical), creaton-avatar.glb (Godot-importable copy), textures
addons/colyseus/           Godot SDK v0.18.10, trimmed to macOS + Web builds
server/index.js            Colyseus room: authoritative movement + PvP combat
server/movement.js         shared deterministic movement rules (server side)
game.json                  Play package manifest: client + server, room godot_fps, 8 players
export_presets.cfg         Web preset: Extensions Support on, threads off (the SDK wasm is non-shared)
```

## Run it

Install Godot 4.6.3 with web export templates (or the `web_dlink_*` templates selected by Extensions Support).
The SDK binaries for other platforms are in the full `colyseus/native-sdk` release; this repo ships macOS + Web.

```bash
# Edit / play locally (V toggles the Creaton VRM third-person view)
godot --path starters/godot-fps

# Standalone room for a local web test: prints ROOM_ID=...
pnpm -C starters/godot-fps dev:room

# Full local multiplayer: serves the exported web client + a held Colyseus room, prints two player links
pnpm -C starters/godot-fps dev:host

# Export the Godot web client, then zip the Play package
pnpm -C starters/godot-fps export
pnpm -C starters/godot-fps package
# → starters/godot-fps/dist/godot-fps-starter.zip (~15.6 MiB)

# Serve the exported game exactly as the browser gets it (127.0.0.1:4181)
pnpm -C starters/godot-fps serve
```

`export` needs `dist/client/` to exist and the Godot web export templates. The output is about 59 MB uncompressed
(the 64 MB Play package limit leaves room for small additions, not a large asset pack). `package` validates
`game.json`, `client/index.html` and `server/index.js` before writing the zip.

## Play match flow

When the game is opened from a Play match, the frame provides `creatonMatchEndpoint`, `creatonMatchRoom` and
`creatonMatchTicket` query parameters. `scripts/network.gd` uses the Godot Colyseus SDK:

```gdscript
client = Colyseus.Client.new(endpoint)
client.auth.set_token(ticket)        # our join ticket is a Bearer token
room = client.join_by_id(room_id)
```

Then every 60 Hz `_physics_process` tick it sends `input` `{seq, moveX, moveZ, yaw, jump}`, immediately predicts the
same movement step locally, and stores the unacknowledged inputs. The room simulates inputs at 60 Hz and patches state
at 60 Hz; on each snapshot the client resets its predicted body to the server's `x/y/z/yaw/vy/jumps` and replays inputs
after `lastProcessedSeq`. State is read as an untyped Dictionary snapshot (`room.get_state()`), so no schema codegen is
needed for this starter. Remote players get the VRM avatar and are smoothed toward snapshots; the local player is
first-person by default and `V` shows the local VRM in third person.

The room is `godot_fps`, max 8 players. To test without the Play host:

```bash
pnpm -C starters/godot-fps dev:room
# open the exported web build with:
# index.html?creatonMatchEndpoint=ws://127.0.0.1:2568&creatonMatchRoom=<ROOM_ID>&creatonMatchTicket=dev
```

The server does not verify tickets by itself; the Play `game-host` wrapper does that before the room is registered.
Movement here is the flat-floor starter model and combat is a small PvP slice, not a full 3D character controller or the
Arena map. It is deliberately small and readable as a Godot + Colyseus starting point.

## Web export / browser notes

- The Colyseus Godot SDK is a **GDExtension**. The Web export must enable **Extensions Support** (dlink templates).
- This starter uses `variant/thread_support=false`: the Colyseus wasm32 build is non-shared-memory, and a threaded
  Godot export fails with a wasm memory shared-state mismatch. Do not flip it on without a matching SDK build.
- Tested in Chromium: canvas renders, a Godot client joins a standalone Colyseus room, sends input and leaves cleanly;
  the real Play path was tested with a cross-origin-isolated frame, two Godot clients, server-owned combat/death/respawn
  and holding W to move the server body from z=0 to z=-2.83 while the other player stayed put.
- Pointer lock requires a user gesture; a headless browser logs `WrongDocumentError ... pointer lock` harmlessly.

## Creaton VRM

`assets/creaton/creaton.vrm` is the Creaton avatar (2.8 MB, VRM0 humanoid with 54 bones). Godot's glTF importer does
not recognize the `.vrm` extension, so `creaton-avatar.glb` is a byte-identical copy with the `.glb` name; the
`.vrm` stays as the source asset. `scripts/creaton_avatar.gd` instantiates it at 2.7× scale (~1.75 m from its
0.645 m source) and places its feet at the player's origin.

## Attribution

Original kit © 2026 Kenney — MIT License (code), CC0 (2D sprites, 3D models, sound effects). See `LICENSE.md`.
Creaton additions: VRM avatar integration, Colyseus client/room, package scripts and manifest.
