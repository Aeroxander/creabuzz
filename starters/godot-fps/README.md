# Creaton FPS — Godot starter

A **Godot 4.6 web-export FPS starter** for Creaton Play, based on Kenney's [Starter Kit FPS](https://github.com/KenneyNL/Starter-Kit-FPS)
(MIT code; CC0 3D/2D assets). The one project now ships **two separate Play games**, each with its own manifest and Colyseus room:

- **Creaton Arena** — `game.arena.json`, room `godot_arena`: flat-floor 8-player PvP. Server-authoritative movement with
  client prediction, lag-compensated hits, wall occlusion, red/yellow shot traces, health, score, death and 2 s respawn.
- **Creaton Sky Run** — `game.sky.json`, room `godot_sky`: endless generated-platform climb. Jump platform to platform,
  kill floating Kenney flying enemies, they shoot back (2 damage every 2 s, rotating targets, slow 1.1 rad/s aim tracking; shots miss while facing off-target plus a 25% random miss) and respawn on their
  platform after 2.5 s. Top-right scoreboard ranks kills + platforms reached.

Both share the **Creaton VRM** avatar (local `V` third-person toggle + remote players), the same Godot client export, and
shared deterministic movement files (`server/movement.js` ≤/≥ `scripts/movement.gd`). Each room locks itself to its game:
there is no mode toggle. Arena uses a flat 20.8 m floor with four wall boxes (the raised Kenney platforms are removed);
Sky Run hides the arena and draws server-generated platform boxes. The local Creaton NPC is gone; Kenney enemies are
freed when an Arena match joins and replaced by server-owned Sky enemies in Sky Run.

### Movement authority and prediction

`scripts/movement.gd` mirrors `server/movement.js` exactly: 5 m/s XZ movement, bounds ±10, player radius 0.42, floor at
0.0, gravity 20, double jump at 8 m/s, and four axis-aligned wall footprints with heights. The client sends only an input command per
60 Hz physics tick: `{seq, moveX, moveZ, yaw, jump}`. The server consumes up to four buffered inputs per tick, updates
the authoritative `x/y/z/yaw/vy/jumps`, records `lastProcessedSeq`, and patches state at 60 Hz.

The client predicts the same step immediately, keeps unacknowledged inputs, and on every snapshot resets to the server
body then replays inputs after `lastProcessedSeq` (reconciliation). Remote avatars are smoothed toward the latest
snapshot; death clears pending inputs, and respawn teleports to the server state. This removes client-reported
positions: a client can rotate/aim and send inputs, but it cannot move itself past the server's step.
The room stores one second of body snapshots; `fire` carries the state tick the client saw, and hit tests rewind
targets up to one second (simple lag compensation). It broadcasts a clipped `shot` trace for every accepted shot and
`hit`/`kill` combat messages. The trace shows where a shot came from even when it misses.

### Sky Run

`server/sky.js` exports the Sky Run room (`godot_sky`). It starts with a platform and generates a **random next
platform in any compass direction**, sometimes higher and often a jump down; each is checked to be reachable (3.3–5.2 m
away, 0.15–0.8 m up or 0.4–2.0 m down) and not overlap an existing slab. One floating **Kenney flying enemy** sits off
alternating sides of each new platform, orbits server-authoritatively, turns slowly toward its target (1.1 rad/s) and
shoots red-tracer shots with a 25% miss chance plus off-aim misses. Killed enemies respawn on their platform after
2.5 s. **Superhot pacing:** enemy movement, aim and firing stop after ~1.2 s without player movement and resume as soon
as you move; the scoreboard says “TIME MOVES WHEN YOU MOVE”. Landing on a higher platform and killing an enemy add a
point; falling returns you to the last platform reached, using a fall limit relative to that platform (so descend
platforms work). The scoreboard sorts everyone in the room. Platforms are stark white slabs; enemy meshes are the
original Kenney flying models.

## Layout

```
project.godot              Godot project (main scene: scenes/main.tscn)
objects/player.gd          Kenney FPS player + VRM body / V toggle
scripts/network.gd         Colyseus join, input prediction/reconciliation, remote smoothing, fire/combat
scripts/movement.gd        deterministic movement step mirrored from server/movement.js
scripts/creaton_avatar.gd  builds the scaled Creaton VRM instance
assets/creaton/            creaton.vrm (canonical), creaton-avatar.glb (Godot-importable copy), textures
addons/colyseus/           Godot SDK v0.18.10, trimmed to macOS + Web builds
server/index.js            base GodotFpsRoom: movement, PvP, Sky Run enemies/platforms
server/arena.js            exports GodotArenaRoom as `room` (godot_arena)
server/sky.js              exports GodotSkyRoom as `room` (godot_sky)
server/movement.js         shared deterministic movement + wall occlusion + Sky Run step
game.arena.json            Play manifest: Creaton Arena (room godot_arena)
game.sky.json              Play manifest: Creaton Sky Run (room godot_sky)
export_presets.cfg         Web preset: Extensions Support on, threads off (the SDK wasm is non-shared)
```

## Run it

Install Godot 4.6.3 with web export templates (or the `web_dlink_*` templates selected by Extensions Support).
The SDK binaries for other platforms are in the full `colyseus/native-sdk` release; this repo ships macOS + Web.

```bash
# Edit / play locally (V toggles the Creaton VRM third-person view)
godot --path starters/godot-fps

# Full local multiplayer, one game at a time: each serves the client + a held room and prints two player links
pnpm -C starters/godot-fps dev:host:arena   # http://127.0.0.1:4186, room godot_arena
pnpm -C starters/godot-fps dev:host:sky     # http://127.0.0.1:4187, room godot_sky

# Export the Godot web client, then zip both Play packages
pnpm -C starters/godot-fps export
pnpm -C starters/godot-fps package
# → starters/godot-fps/dist/godot-arena.zip · godot-sky.zip (~15.6 MiB each)

# Serve the exported game exactly as the browser gets it (127.0.0.1:4181)
pnpm -C starters/godot-fps serve
```

`export` needs `dist/client/` to exist and the Godot web export templates. The output is about 59 MB uncompressed
(the 64 MB Play package limit leaves room for small additions, not a large asset pack). `package` writes a zip for each
manifest and validates `game.json` (copied from `game.arena.json` / `game.sky.json`), its client entry and server entry.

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

The rooms are `godot_arena` and `godot_sky`, max 8 players each. `dev:host:arena` / `dev:host:sky` are the local test
harnesses; the Play `game-host` wrapper verifies tickets before a room is registered. Arena is a flat-floor PvP starter,
not a full 3D character controller or the original Kenney platform map; Sky Run is a simple generated-platform mode.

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
