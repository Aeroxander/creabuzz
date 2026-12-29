# HM nature pack — original procedural meadow assets

A bright, rounded, cozy set of nature props for the Creaton world. Everything in
`gameweb/public/world-assets/hm/nature/` is generated from scratch by the code
in this folder: pure Node.js, deterministic, no dependencies, no textures and no
third-party art. Baku is used only to render optional preview PNGs.

> **Provenance & licence.** All geometry, vertex colours and materials are
> original procedural work. No models, textures, scans, images or asset packs
> were copied, extracted, converted or downloaded — in particular nothing comes
> from *Harvest Moon* / *Story of Seasons* or any other game. “Harvest Moon
> inspired” describes a style direction only (bright greens, warm browns,
> rounded chunky silhouettes, orchard motifs). The pack is dedicated to the
> public domain under **CC0-1.0**; see `gameweb/public/world-assets/hm/nature/LICENSE.txt`
> and the `provenance` block in `manifest.json`.

## Pack at a glance

Generated into `gameweb/public/world-assets/hm/nature/` (Y-up glTF, metres,
origin at the centre of the base with the lowest vertex at exactly `y = 0`):

| id | file | size W×H×D (m) | tris | verts | GLB bytes | materials (primitives) |
|----|------|----------------|-----:|------:|----------:|------------------------|
| `grass-tuft` **(required, instancing-first)** | `grass-tuft.glb` | 0.296×0.396×0.327 | 55 | 121 | 6,636 | `HMGrassTuft` (1) |
| `grass-tuft-b` (optional variant) | `grass-tuft-b.glb` | 0.282×0.390×0.274 | 50 | 110 | 6,180 | `HMGrassTuftB` (1) |
| `grass-tall` | `grass-tall.glb` | 0.722×0.868×0.677 | 296 | 696 | 31,980 | `HMWildGrass`, `HMSeedHead` (2) |
| `oak` | `oak.glb` | 3.566×4.012×2.915 | 2,771 | 1,566 | 82,496 | `HMOakBark`, `HMOakLeaf`, `HMOakFruit` (3) |
| `pine` (optional) | `pine.glb` | 1.971×4.420×1.937 | 939 | 755 | 39,064 | `HMPineBark`, `HMPineNeedles`, `HMPineCone` (3) |
| `bush` | `bush.glb` | 1.131×0.888×0.990 | 801 | 527 | 28,232 | `HMBushLeaf`, `HMBushStem` (2) |
| `flower-bush` | `flower-bush.glb` | 1.221×0.965×1.189 | 1,202 | 1,530 | 71,664 | `HMFlowerBushLeaf`, `HMBushStem`, `HMFlowerBushBlossom` (3) |
| `flowers` | `flowers.glb` | 0.281×0.337×0.338 | 429 | 1,053 | 46,148 | `HMFlowerClump` (1) |
| `rock` | `rock.glb` | 0.806×0.641×0.854 | 400 | 1,165 | 50,456 | `HMRock` (1) |
| `mushroom` | `mushroom.glb` | 0.551×0.322×0.373 | 948 | 573 | 31,848 | `HMMushroomCap`, `HMMushroomCream`, `HMMushroomGrass` (3) |
| `reeds` (optional) | `reeds.glb` | 1.073×1.105×0.959 | 598 | 450 | 23,932 | `HMReedLeaf`, `HMReedHead` (2) |
| `lilypad` (optional) | `lilypad.glb` | 0.890×0.099×0.739 | 174 | 183 | 10,692 | `HMLilyPad`, `HMLotus` (2) |

Totals: **12 GLBs, 8,663 triangles, 8,729 vertices, 429,328 GLB bytes**
(`manifest.json` is ~24.9 KB). Per-asset bounds, footprint radius, SHA-256,
material names, budgets and usage notes are in
`gameweb/public/world-assets/hm/nature/manifest.json`.

Required set delivered: `grass-tuft`, `grass-tall`, `oak`, `bush`,
`flower-bush`, `flowers`, `rock`, `mushroom`. Optional extras delivered:
`grass-tuft-b`, `pine`, `reeds`, `lilypad`.

### Notes on the stars

- **`grass-tuft.glb`** — 11 curved blades × 5 triangles = **55 triangles**,
  0.396 m tall and ~0.30–0.33 m wide, one material, one primitive, **no
  textures**, ~6.6 KB. Two inner blades stand upright and nine outer blades arc
  out, each with a darker root and a sunlit lime tip. The origin is at the
  clump base (`min Y = 0`). Designed to be GPU-instanced by the thousand: one
  draw call per instance batch, double-sided cards, no alpha, no UVs, cheap
  opaque overdraw. `grass-tuft-b.glb` is a cheaper 10-blade / 50-triangle
  companion with warmer yellow-green tips for breaking repetition.
- **`grass-tall.glb`** — 14 four-segment arching blades plus 9 thin stalks with
  warm-gold faceted seed heads; 296 triangles, 0.868 m tall, for field and pond
  edges.
- **`oak.glb`** — a friendly orchard tree: flared warm-brown trunk, root
  buttresses, 5 limbs, **4 chunky rounded canopy lobes** (smooth 320-tri
  icospheres) plus 4 smaller sunlit puffs, 8 glossy red-orange tree apples, 2
  fallen apples and 3 fallen leaves. 4.012 m tall, 3.566 m wide, 2,771
  triangles.
- **`pine.glb`** — optional softer stylized conifer with four rounded,
  scalloped foliage tiers, a crown knob and five small pinecones; 4.42 m tall,
  939 triangles.
- **`bush.glb` / `flower-bush.glb`** — rounded leafy shrubs made from six smooth
  lobes, three or four sunlit puffs, surface leaf sprigs, a ground-hugging leaf
  skirt and short woody stems. `flower-bush` adds 15 five-petal blossoms (pink,
  white, yellow, peach) with golden centres and six unopened buds.
- **`flowers.glb`** — mixed clump of 15 blossoms (5 white, 5 yellow, 5 pink),
  three buds and ground leaves; **one vertex-coloured material** so a whole
  clump is a single primitive.
- **`rock.glb`** — faceted warm-grey boulder with a flattened base and a fused
  companion chunk; per-facet warm-grey vertex colours, 400 triangles.
- **`mushroom.glb`** — three smooth red-capped mushrooms with cream stems,
  cream dots and a few grass blades at their feet; 0.322 m tall.
- **`reeds.glb` / `lilypad.glb`** — optional pond-edge and water-surface
  dressing. `lilypad.glb` has three notched pads and a pink eight-petal lotus;
  its base is at `y = 0` (place it at water height).

## Regenerate

```bash
# full rebuild: GLBs + manifest, optional Baku previews, validation, optional Khronos pass
bash scripts/world-assets/hm-nature/run.sh

# assets + manifest only (no Baku, no previews)
node scripts/world-assets/hm-nature/assets.mjs

# validators (no dependencies)
node scripts/world-assets/hm-nature/validate.mjs
```

`run.sh` uses the repo's Hermit Node when available and otherwise passes `PATH`
through. It writes only:

- `scripts/world-assets/hm-nature/` (generator source — not written at runtime)
- `gameweb/public/world-assets/hm/nature/` (GLBs, `manifest.json`, `LICENSE.txt`, `README.md`)
- `gameweb/public/world-assets/hm/previews/nature/` (`pack.png`, `meadow.png`)
- `$HM_NATURE_BUILD_DIR` (default `/tmp/creaton-hm-nature-build`: logs, Baku report, validation reports)

Useful environment switches: `HM_NATURE_SKIP_PREVIEW=1` skips the Baku preview
step (assets still build without Baku), `HM_NATURE_SKIP_KHRONOS=1` skips the
optional Khronos pass, and `BAKU_RUNTIME_DIR` / `HM_NATURE_BUILD_DIR` relocate
Baku's runtime and the build reports. Preview rendering uses the one dedicated
session name `hm-nature-preview`; `run.sh` only resets/shuts down that session.

### Optional previews (Baku)

The two preview PNGs are produced by importing the already-generated GLBs into
a scratch Baku session and scattering them into a preview-only meadow diorama
(sky, suns, ground plane and shallow pond are preview-only and never exported):

```bash
export PATH="$HOME/.local/bin:$PATH"
ba --session hm-nature-preview session.reset --width 1280 --height 800 --samples 48
ba --session hm-nature-preview script scripts/world-assets/hm-nature/preview.js \
   --root . --timeout_ms 900000 \
   --params '{"outDir":"'"$PWD"'/gameweb/public/world-assets/hm/nature","previewDir":"'"$PWD"'/gameweb/public/world-assets/hm/previews/nature"}'
```

`run.sh` does this for you. The preview script imports 12 GLBs and renders:

- `gameweb/public/world-assets/hm/previews/nature/pack.png` — the whole pack
  arranged as a meadow: oak, pine, both bushes, both flower-bushes, rocks,
  mushrooms, reeds, lilypads on a pond, 520 short tufts (mixed variants), 32
  tall grass clumps and 62 flower clumps.
- `gameweb/public/world-assets/hm/previews/nature/meadow.png` — a lower
  close-up of the instanced meadow with the oak/pine framing the bushes, rock
  and mushroom cluster.

Renders are EEVEE with the `Standard` view transform, 48 samples, 1280×800,
and import our GLBs through Blender's glTF importer (so the preview also
exercises `COLOR_0` vertex colours, double-sided leaf materials and GLB
parsing). Preview images are optional evidence; nothing in the build depends on
them.

## Validation

`validate.mjs` is dependency-free and deliberately re-implements GLB parsing
and accessor decoding instead of importing the generator. It checks, per asset:

- GLB header/chunk layout, alignment, buffer lengths, no external URIs, no
  images/textures/samplers/skins/animations/cameras/extensions; one scene, one
  node, one mesh, identity transform, node name.
- Accessor ranges/alignment, exact `POSITION` min/max against the decoded
  floats, finite values, unit-length normals, `COLOR_0` in `[0,1]`, index range,
  non-degenerate triangles, material references and that every material is used.
- Materials are metallic-roughness with metallic 0, valid roughness and base
  colour, no textures, opaque, and no unexpected attributes (`POSITION`,
  `NORMAL`, `COLOR_0` only).
- **Origin at base**: decoded `min Y` must be 0 (tolerance 1e-5); manifest
  `bounds.min[1] === 0`.
- **Manifest accuracy**: bytes, SHA-256, triangles, vertices, indices,
  primitives, materials, dimensions, bounds, footprint radius, material count,
  vertex colours, texture count and budget all recomputed from the GLB.
- **Budgets/acceptance**: every GLB ≤ 5,000 tris and ≤ 1 MiB; `grass-tuft`
  20–80 tris, 0.25–0.45 m in height/width/depth, ≤ 30,720 bytes, 1 material, 1
  primitive, double-sided, 6–12 blades (and triangles = blades × 5);
  `grass-tuft-b` the same cheap-variant checks; `grass-tall` 120–300 tris and
  0.6–0.9 m tall; `oak` 1,500–5,000 tris, 3.0–4.5 m tall, 2.5–3.8 m wide;
  `pine` ≤ 4,000 tris and 3.5–5.0 m tall; `bush` 0.7–1.0 m tall and
  0.85–1.25 m wide; `flower-bush` 0.7–1.1 m tall and ≤ 1.35 m wide; `flowers`
  0.25–0.4 m tall and ≤ 0.6 m horizontal; `rock` 0.6–0.9 m tall and 0.6–1.0 m
  wide; `mushroom` 0.2–0.35 m tall; optional extras ≤ 5,000 tris and ≤ 1 MiB.
- Manifest integrity: schema, required/optional asset lists, unique ids/files,
  `file === id + ".glb"`, all required manifest keys, original/license note
  fields, GLB `asset.extras` provenance, `LICENSE.txt` mentions CC0, every
  on-disk GLB listed and every listed file present, pack totals, and that the
  manifest's stated limits are not loosened.

`run.sh` writes the JSON report to `/tmp/creaton-hm-nature-build/validate.json`.

**Last verified build (2026-12-29):**

```text
assets=12/12 required=8 blocking=0 tris=8663 bytes=429328
PASS — every GLB parses, every budget and manifest field is accurate,
origin is at y=0, no textures.
```

The official Khronos validator is optional (it is a dev-time tool and is not
installed in the repo):

```bash
npm install --prefix /tmp/creaton-hm-nature-tools gltf-validator@2.0.0-dev.3.10
node scripts/world-assets/hm-nature/validate-khronos.mjs --report /tmp/creaton-hm-nature-build/khronos.json
```

`run.sh` runs that pass automatically when it finds the module. Result for this
build: **12 GLBs, 0 errors, 0 warnings, 0 infos, 0 hints** (gltf-validator
2.0.0-dev.3.10). Report: `/tmp/creaton-hm-nature-build/khronos.json`.

## Technical conventions

- **Space**: glTF 2.0, `+Y` up, right-handed, metres. Each GLB has one root
  node and one mesh with one primitive per material; transforms are identity.
  Yaw/scale/instancing are left to the host.
- **Origin**: bottom-centre of the asset; `ground()` snaps the lowest vertex to
  exactly `y = 0`. Bounds in the manifest are measured from the decoded vertex
  positions; X/Z are not artificially re-centred, so asymmetric clumps record
  slightly asymmetric bounds. `footprintRadius` is the largest horizontal
  distance `sqrt(x² + z²)` of any vertex from the origin (conservative circle).
- **Colour model**: every material has a bright `baseColorFactor`; every vertex
  carries linear `COLOR_0` (VEC4 float) as a multiplier against that base, so
  values are clamped to `[0, 1]`. Compliant viewers (Blender, three.js,
  Babylon, Khronos validator, the One Game loader) multiply the two and show
  the full hue/value gradient. A viewer that ignored `COLOR_0` would still show
  the bright base colour rather than white. The generator refuses any tint
  that would exceed its material base, so the fallback stays correct.
- **Materials**: metallic-roughness, `metallicFactor: 0`, explicit
  `roughnessFactor`, no textures, no UVs, no alpha modes (all opaque). Grass
  blades, pine needles, flower petals and the lily pad/lotus are `doubleSided`;
  solid trunks, canopy lobes, stems, bark, rocks and mushroom parts are
  single-sided. No glTF extensions are used.
- **Shading**: smooth normals for lobes, trunks, tubes, caps and apples; flat
  faceted normals for rocks, grass blades, leaves, petals, spots and seed
  heads. Geometry is welded per material by (position, normal, colour) so
  smooth parts share vertices and flat facets stay crisp.
- **Efficiency**: `grass-tuft.glb` is one primitive/one material for one draw
  call per instance batch; `flowers.glb` and `grass-tuft-b.glb` are likewise
  single-primitive. Larger props use 2–3 materials (2–3 primitives). Vertex
  counts in the manifest are the real glTF accessor counts after welding.
- **No collision, LODs, animations or wind shaders** are embedded. Use
  `footprintRadius`/`bounds` for collision and the host's instancing/wind
  system for motion.

## Instancing notes

Suggested starting point for the meadow:

```ts
// Any GLB loader works; the grass files are self-contained and texture-free.
// Model the grass as instanced batches per variant, one material each.
const placement = { yaw: random() * Math.PI * 2, scale: 0.8 + random() * 0.45 };
// grass-tuft:   55 tris, 0.30-0.40 m tall, origin at base, double-sided
// grass-tuft-b: 50 tris, 0.28-0.39 m tall, warmer tips
// grass-tall:  296 tris, 0.87 m, for edges/background
// flowers:     429 tris, 0.34 m, single material, mix into the same scatter
```

Because every grass/flowers material is opaque, untextured and double-sided,
instances need no alpha-test, no texture atlas and no per-instance UV offsets —
random yaw plus 0.75–1.35 scale hides repetition. The `grass-tuft` manifest
entry carries an `instancing` block (`drawCalls: 1`, `blades: 11`,
`originAtBase: true`, etc.).

## Files in this folder

| file | purpose |
|------|---------|
| `assets.mjs` | Original geometry, palettes, asset catalogue and manifest writer. Pure Node. |
| `lib/gltf.mjs` | Dependency-free glTF 2.0 builder: ico/lathe/tube/ribbon/octa primitives, smooth/flat normals, vertex-colour tints, welding, GLB writing. |
| `lib/flora.mjs` | Blossom/bud composition helper shared by `flowers.glb` and `flower-bush.glb`. |
| `lib/stage.mjs` | Preview-only Baku stage helpers (sky, suns, ground, preview materials). |
| `preview.js` | Optional Baku diorama renderer (imports the generated GLBs; writes only the two preview PNGs). |
| `validate.mjs` | Independent structural, geometry, budget and manifest validator. |
| `validate-khronos.mjs` | Optional official Khronos glTF-Validator runner (external dev tool; not required). |
| `run.sh` | One-command rebuild: generate → optional preview → validate → optional Khronos. |
| `README.md` | This document. |

## Integration status / not included

This task delivers the asset pack and generator only. The pack is **not** wired
into the game source: `packages/game-play/src/scene-assets.ts`, the world host
asset allowlist and any scene placement/instancing code were intentionally not
touched (out of scope and forbidden by the task). To adopt the pack, add the
desired `hm/nature/*.glb` entries to the shared asset catalogue and the host's
allowlist, then place/instance them via the existing scene prop system. The
files are served from the same `gameweb/public/world-assets/` root as the
existing packs and use the same glTF 2.0 conventions (Y-up, metres, origin at
base).

Also not delivered: textures (by design), LOD variants, billboard/clump
impostors, embedded collision, animation/rigs, wind shaders, and any
Harvest-Moon-specific characters, buildings, crops or logos. The optional
extras (`grass-tuft-b`, `pine`, `reeds`, `lilypad`) are complete; nothing in
the required set is missing.
