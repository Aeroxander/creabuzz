# Creaton FPS — Godot starter

A **Godot 4.6 web-export FPS** for Creaton Play, based on Kenney's [Starter Kit FPS](https://github.com/KenneyNL/Starter-Kit-FPS)
(MIT code; CC0 3D/2D assets), extended with:

- the **Creaton VRM** avatar — a third-person body for the local player (`V` toggles it), the avatar for other players,
  and a friendly **Creaton NPC** patrolling the arena with a procedural arm/leg walk cycle (shoot it to test hits; it respawns after 2 seconds);
- a **Colyseus Godot SDK** client that joins the Play match room and syncs player positions;
- a small Colyseus **room package** (`server/index.js`) with `players` state and a `move` message; **server-owned PvP combat**
  is the starter slice: the server checks fire cooldown, aim rays, player hit spheres, health (100), weapon damage
  (25/10), score, death and a 2 s respawn, then broadcasts `hit`/`kill`/`respawn` for crosshair feedback.

This is a *starter*, not a finished networked game. Player-vs-player combat is server-authoritative, while movement is
still client-reported and clamped (no server physics/prediction), and the local NPC/enemies remain single-player
targets. The server ray test does not yet consult map geometry, so shots can pass through walls; add a shared collision
map when extending it.

## Layout

```
project.godot              Godot project (main scene: scenes/main.tscn)
objects/player.gd          Kenney FPS player + VRM body / V toggle
scripts/creaton_npc.gd     friendly Creaton NPC: VRM, patrol + limb walk cycle, hit shape, respawn
scripts/network.gd         Colyseus join + player position sync (reads Play frame query params)
scripts/creaton_avatar.gd  builds the scaled Creaton VRM instance
assets/creaton/            creaton.vrm (canonical), creaton-avatar.glb (Godot-importable copy), textures
addons/colyseus/           Godot SDK v0.18.10, trimmed to macOS + Web builds
server/index.js            Colyseus room: players map + move relay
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

Then every 60 Hz it sends `move` `{x, y, z, yaw}`; the room patches state at 60 Hz. State is read as an untyped Dictionary snapshot
(`room.get_state()`), so no schema codegen is needed for this starter. Remote players get the VRM avatar; the local
player is first-person by default and `V` shows the local VRM in third person.

The room is `godot_fps`, max 8 players. To test without the Play host:

```bash
pnpm -C starters/godot-fps dev:room
# open the exported web build with:
# index.html?creatonMatchEndpoint=ws://127.0.0.1:2568&creatonMatchRoom=<ROOM_ID>&creatonMatchTicket=dev
```

The server does not verify tickets by itself; the Play `game-host` wrapper does that before the room is registered.
This room is not the Arena 60 Hz combat server. It is deliberately small and readable as a Godot + Colyseus starting
point.

## Web export / browser notes

- The Colyseus Godot SDK is a **GDExtension**. The Web export must enable **Extensions Support** (dlink templates).
- This starter uses `variant/thread_support=false`: the Colyseus wasm32 build is non-shared-memory, and a threaded
  Godot export fails with a wasm memory shared-state mismatch. Do not flip it on without a matching SDK build.
- Tested in Chromium: canvas renders and a Godot client joins a standalone Colyseus room, sends `move` and leaves cleanly.
- Pointer lock requires a user gesture; a headless browser logs `WrongDocumentError ... pointer lock` harmlessly.

## Creaton VRM

`assets/creaton/creaton.vrm` is the Creaton avatar (2.8 MB, VRM0 humanoid with 54 bones). Godot's glTF importer does
not recognize the `.vrm` extension, so `creaton-avatar.glb` is a byte-identical copy with the `.glb` name; the
`.vrm` stays as the source asset. `scripts/creaton_avatar.gd` instantiates it at 2.7× scale (~1.75 m from its
0.645 m source) and places its feet at the player's origin.

## Attribution

Original kit © 2026 Kenney — MIT License (code), CC0 (2D sprites, 3D models, sound effects). See `LICENSE.md`.
Creaton additions: VRM avatar integration, Colyseus client/room, package scripts and manifest.
