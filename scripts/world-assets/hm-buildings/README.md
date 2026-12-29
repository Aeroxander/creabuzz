# HM buildings — original Harvest Moon-inspired farmstead set

Six self-contained, procedural low-poly buildings for the Creaton world's cozy
Harvest Moon-inspired farmstead. Every vertex is generated from code in
[`buildings.js`](buildings.js); no Harvest Moon models, textures, sprites or
other third-party assets were copied, extracted or downloaded.

| # | Asset | File | Scene object | W × H × D (m) | Footprint minX..maxX, minZ..maxZ (m) | Tris | Verts | Bytes | Mats |
|---|-------|------|--------------|---------------|--------------------------------------|------|-------|-------|------|
| 1 | Farmhouse | `farmhouse.glb` | `Farmhouse` | 5.655 × 3.555 × 4.790 | −2.827..2.827, −2.290..2.500 | 6,248 | 15,222 | 431,648 | 35 |
| 2 | Barn | `barn.glb` | `Barn` | 5.381 × 4.087 × 4.748 | −2.691..2.691, −2.310..2.438 | 3,519 | 7,199 | 213,016 | 23 |
| 3 | Chicken coop | `chicken-coop.glb` | `ChickenCoop` | 2.684 × 2.284 × 2.241 | −1.277..1.408, −0.856..1.385 | 2,908 | 5,931 | 181,352 | 26 |
| 4 | Shipping bin | `shipping-bin.glb` | `ShippingBin` | 1.767 × 1.105 × 0.882 | −0.884..0.884, −0.437..0.444 | 3,160 | 7,547 | 219,512 | 22 |
| 5 | Windmill *(optional)* | `windmill.glb` | `Windmill` | 3.200 × 5.920 × 2.721 | −1.200..1.200, −1.200..1.450 | 4,192 | 8,940 | 269,228 | 34 |
| 6 | Village store *(optional)* | `village-store.glb` | `VillageStore` | 5.575 × 3.780 × 5.057 | −2.787..2.787, −2.290..2.767 | 10,924 | 25,832 | 728,568 | 52 |

All six required assets **and** both optional assets are delivered. GLBs live
in `gameweb/public/world-assets/hm/buildings/`; the authoritative metadata is
[`manifest.json`](../buildings/manifest.json) (generated, never hand-edited).
Previews (1024×768, EEVEE) and the 3×2 contact sheet are in
`gameweb/public/world-assets/hm/previews/buildings/`.

## Conventions

- Metres, glTF 2.0, `+Y` up, **front faces `+Z`**, ground origin at `y = 0`.
- X-centred (coop centre x = +0.065 m because of its side nest box; footprint
  equals measured bounds), front/back extent given by the footprint.
- Flat-shaded, untextured, named Principled materials. Each GLB is one mesh
  node with `POSITION` + `NORMAL` only; no UVs, textures, images, samplers,
  skins, animations, cameras or lights. One LOD per asset.
- Emissive windows use the core `emissiveFactor` plus
  `KHR_materials_emissive_strength`; every material also exports
  `KHR_materials_specular`. Loaders that ignore both extensions still render
  every asset.
- All materials are double-sided (`doubleSided: true`); palette and per-asset
  material lists are in the manifest.
- `front` is verified from per-material bounds in `validate.mjs` (front door,
  glowing windows, flower boxes, SHIP plaque, FRESH sign, awning, sail lattice,
  ramp, nest box, hinge barrels at the back, etc.), not just from a label.

### Collision footprints

`footprint` in the manifest is the suggested axis-aligned collision box in
glTF X/Z relative to the asset origin. For the farmhouse, barn, coop, shipping
bin and village store it equals the measured bounds, so it covers steps, crate
stacks, the hen, the coop's stoop, awnings and the coop's nest box. For the
**windmill** it is deliberately the ground collision volume only:
`x −1.20..1.20, z −1.20..1.45` (2.4 × 2.65 m octagonal tower base + front
stoop). The ~3.2 m lattice-sail span reaches up to 5.92 m and overhangs the
tower; it is excluded from ground collision (the validator proves every vertex
below 1.25 m lies inside the footprint).

## Design notes

The set shares one warm palette: cream plaster `#F4E6C8`, terracotta/orange
roofs `#D2602F`–`#E0773F`, barn red `#B83A2E`, sage timber `#72815A`, stone
`#B5A68D`–`#CBBBA0`, oak `#C08A55`, brass `#D9A84E`, glowing windows
`#FFD37F` / `#FFB347`. Preview-only grass, flowers, trees, crates, hay bales
and barrels reuse the same colours.

1. **Farmhouse** — one-storey cream cottage with dark timber framing (corner
   posts, interrupted sill beams, top plate, studs, collar beam, raking braces,
   short gable studs), a front-facing terracotta gable roof with five shingle
   courses per slope, cream bargeboards and ridge cap, a round glowing gable
   window, a brick chimney with stone caps and terracotta pot on the right
   slope, and a stone plinth with two courses of individually coloured ashlar
   blocks. The teal front door is offset left (centre x = −0.45 m) with a cream
   surround, glowing lite, brass knob/letter slot/kick plate and a two-step
   stone stoop under a small pent porch with timber brackets. A wide sash window
   with teal shutters and a narrow window both have oak flower boxes; the right
   side has a third flower box, and the front-left corner has climbing ivy.
   Back and sides carry additional timber, windows and stone.
2. **Barn** — red board-and-batten barn on an ashlar stone plinth; gambrel roof
   with lower and upper shingle courses, cream bargeboards and ridge cap. Big
   double doors on the front have dark plank grooves, cream rails/stiles and
   cream X-braces, iron strap hinges with brass rivets, brass pull handles and
   kick strips, a stone threshold and a cream frame. A hayloft with cream
   mullions, open red shutters, straw and a hay bale sits above the doors; a
   timber hoist beam with iron pulley, brass pin, rope and hook hangs in front.
   Warm stable windows on both sides, a back hay door (cream X-brace), a small
   back hayloft hatch and cream corner boards complete it.
3. **Chicken coop** — raised cream/red coop on four timber legs with stone
   footings and cross braces. Terracotta steep roof with shingle courses, cream
   bargeboards, red ridge cap, sage-free red trim and a collar beam. The front
   has an arched pop-hole with cream surround, red keystone/sill, folded-down
   red half-door and iron hinges; a cleated oak ramp reaches the ground; a
   chicken-wire window (iron lattice + diagonal strands) reveals straw and an
   egg; a timber perch on two brackets sits beneath it. A red-lidded nesting
   box with brass latch, egg hatch and a peeking egg is attached to the right
   side. Round slatted gable vents sit front and back, plus wire vents on the
   left side and back. A plump original cream hen with red comb, orange beak
   and tail feathers stands beside the ramp.
4. **Shipping bin** — chunky oak chest on four feet with iron shoes. Layered
   horizontal planks in four oak tones wrap all four sides; dark corner posts,
   top rim, iron corner/body straps with brass rivets, a cream SHIP plaque with
   dark-red pixel-block lettering, leaf motifs, brass rivets and an oak
   backboard. The arched plank lid (six slices with dark seams) is propped open
   15° about brass hinge barrels at the back, with iron straps and brass rivets
   following the arch, a cream front inlay strip, a brass hasp plate and a small
   brass padlock with iron shackle. A turnip, two carrots with leafy tops, a
   cabbage and a red apple sit on the dark interior floor; produce and leaves
   peek over the rim.
5. **Windmill** — octagonal stone base with eight proud stone blocks, a tapered
   octagonal cream tower with sage corner ribs and three red timber belts, a
   teal plank door with glowing porthole and brass knob, round glowing windows
   front/back, small glowing windows on the ±X faces, a timber gallery with
   brackets and railing, and a conical terracotta cap with brass finial and a
   short back tail beam. A timber axle carries an iron/brass hub and four
   timber-sail blades at 45°/135°/225°/315° with cream lattice panels (rails,
   five cross-bars, one diagonal each), red tips and brass tip balls. Two
   terracotta flower pots flank the stone stoop.
6. **Village store** — cream shop with sage timber framing and a sage board
   wainscot (three boards) topped by a cream chair rail that stops at the door
   and display-window frames. Front-gabled terracotta roof with shingle courses,
   cream bargeboards and ridge cap, plus a brick chimney with stone caps and
   terracotta pot. A nine-stripe coral/cream striped awning (raised strips,
   hanging valance and eighteen rounded scallop tabs) projects on iron rods. A
   teal **FRESH** sign with cream pixel-block lettering and brass corner rivets
   and a round cream clock with brass hub and twelve ticks sit in the gable.
   The glazed teal shop door has an OPEN plaque, brass pull and kick plate; the
   large glowing display window has cross mullions and an oak flower box. Side
   windows with flower boxes, a back door with step and a back window wrap the
   building. Three produce crates (two stacked) and two terracotta flower pots
   sit under the awning, with a warm wall lantern beside the window.

## Reproducing

Requirements: Baku 0.7.5 (`ba` at `~/.local/bin`), Node 20+ for validation
(the repo's Hermit environment provides Node 24), and a Baku EEVEE-capable GPU
for the optional preview renders.

```bash
bash scripts/world-assets/hm-buildings/run.sh
```

The script builds each asset in its own fresh Baku session
(`hm-buildings-farmhouse`, `-barn`, `-chicken-coop`, `-shipping-bin`,
`-windmill`, `-village-store`), composes the contact sheet in
`hm-buildings-sheet`, validates everything and writes the manifest. Only those
sessions are reset/closed; other sessions and the shared
`BAKU_RUNTIME_DIR` (`/tmp/creaton-baku-runtime`) are left alone.

Environment overrides: `BAKU_RUNTIME_DIR`, `BAKU_HM_BUILDINGS_BUILD_DIR`
(default `/tmp/creaton-hm-buildings-build`), `BAKU_SESSION_PREFIX` (default
`hm-buildings`).

### Safe staging (no Baku temp dirs in `public/`)

`ba.export.glb` creates a transient `.ba-export-<asset>-…` work directory
beside its target while writing. The generator therefore never exports into
the public asset tree: `run.sh` roots every Baku run at
`/tmp/creaton-hm-buildings-build/stage/`, where GLBs and preview PNGs are
written, and then `install`s only the finished `.glb` / `.png` files into
`gameweb/public/world-assets/hm/buildings/` and
`gameweb/public/world-assets/hm/previews/buildings/`. The contact sheet is
likewise rendered to the build dir and installed afterwards. `validate.mjs`
hard-fails on any hidden or unexpected entry in either public folder, so a
stray `.ba-export-*` or temp file can never be shipped. No hidden entries were
present after the final rebuilds.

### Validation

```bash
node scripts/world-assets/hm-buildings/validate.mjs \
  --build-dir /tmp/creaton-hm-buildings-build
```

[`validate.mjs`](validate.mjs) parses each GLB from bytes (container, JSON,
BIN accessors, node transforms) and checks, per asset:

- glTF 2.0 container, one mesh node with the expected name, TRIANGLES mode,
  only `POSITION` + `NORMAL`, expected key materials, valid double-sided
  materials, no textures/images/samplers/UVs/skins/animations/cameras/lights,
  only the two allowed material extensions, no `Prev_*` preview materials;
- measured width/height/depth inside the per-asset envelope, ground origin at
  `y = 0` (`minY` −0.002..0.02), centred on x, per-asset and pack triangle and
  byte budgets (≤ 12,000 tris and ≤ 2 MB);
- per-material **front (+Z)** feature checks (see list above) using measured
  per-material bounds; the windmill's ground footprint covers all geometry
  below 1.25 m, and every declared footprint lies inside the bounds;
- when Baku build reports exist in `--build-dir`, Baku's own objects,
  triangles, vertices, bytes and bounds are cross-checked against the parsed
  GLB, and its render stats (not blank, `clipped_pct = 0`, sane mean luma) are
  checked; missing reports are warnings so the validator also works standalone;
- preview PNG signature/IHDR (`1024×768`, minimum size), contact sheet
  existence/size, and a strict folder audit (identical file sets, no hidden or
  stray entries).

The manifest is written only when every check passes. No timestamps are
written, so clean rebuilds are byte-stable: two consecutive full rebuilds
produced identical SHA-256 hashes for all six GLBs, the manifest and all seven
PNGs. Final validation: 6 GLBs parsed, 7 previews, 8 check groups passed,
0 warnings.

### Visual QA performed

Previews were checked without human art sign-off: Baku render stats (non-blank,
0% clipped, mean luma 0.58–0.66), projection of every asset's vertices through
its preview camera (silhouettes fill 67–91% of frame height / 34–80% of frame
width, none clipped), and an orthographic material-colour elevation renderer
(scratch QA script, not part of the pack) used to read the front/side layouts
and verify material placement. That elevation pass caught and fixed: a skewed
barn gambrel slope (mirrored ridge bug), a barn hayloft/shutter top that
penetrated the roof overhang and battens that reached into the roof, a store
chair rail that crossed the door/windows, and a windmill timber belt that
passed behind the round window. The final pack's previews are the Baku renders
listed in the manifest.

## Originality and license

- All six GLBs are **original procedural work** created for Creaton and inspired
  by the cozy Harvest Moon farmstead mood. No third-party or extracted assets
  are included: no models, textures, sprites, fonts, sound or reference files
  were downloaded, imported or traced. Everything — geometry, materials, the
  3×5 pixel-block lettering (SHIP, FRESH, OPEN), flowers, produce, the hen — is
  generated from code in this folder with fixed constants and seeded PRNGs.
- Baku 0.7.5 / Blender are GPL-3.0-or-later build-time tools only; no tool code
  is linked into the assets. “Harvest Moon” is a trademark of its respective
  owners; this pack is an original homage and is not affiliated with or
  endorsed by them.
- Per-asset license note in the manifest: *“Original procedural work inspired
  by the Harvest Moon reference; no third-party or extracted assets.”*

## Files

```
scripts/world-assets/hm-buildings/
  buildings.js          generator (farmhouse, barn, chicken-coop, shipping-bin,
                        windmill, village-store + previews)
  assets.mjs            metadata, envelopes, preview cameras, palette notes
  validate.mjs          GLB parser + checks + manifest writer
  run.sh                staged rebuild: generate → contact sheet → validate
  lib/geo.js            adapted MeshBuilder (slab, lettering, raw faces) + vector helpers
  lib/stage.js          preview sky/sun/ground/render settings (adapted from spike)
  lib/preview.js        preview-only dressing + HM-material crate palette for the store
  README.md

gameweb/public/world-assets/hm/buildings/
  farmhouse.glb  barn.glb  chicken-coop.glb  shipping-bin.glb  windmill.glb
  village-store.glb  manifest.json

gameweb/public/world-assets/hm/previews/buildings/
  farmhouse.png  barn.png  chicken-coop.png  shipping-bin.png  windmill.png
  village-store.png  contact-sheet.png
```

Scope: only the directories above were created for this pack. No existing
spike/homestead/nature/villager assets, gameweb source, packages, services or
docs were modified; nothing was staged or committed. The adapted helper files
are copies under this folder (the spike originals are untouched).

Nothing from the task is missing: all six assets, manifest, previews, contact
sheet, build script and validator are delivered.
