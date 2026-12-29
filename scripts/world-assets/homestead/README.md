# Homestead props — Baku → GLB → EEVEE preview

A self-contained, original low-poly **homestead props** asset pack for the
Harvest Moon-style Creaton world (branch `gameframework`): a village stone well,
a slatted garden bench, a timber lantern post with a warm emissive head, and a
modular picket fence segment. It follows the same pipeline as the
[world-assets spike](../spike/README.md):

**agent → procedural Baku/Psychoscript (`props.js`) → glTF binary → EEVEE preview → validation/manifest**

Everything is generated from the geometry code in this folder. No third-party
art packs, textures, fonts or models are used. This pack is deliberately
separate from the spike: it has its own generator, outputs, previews, manifest
and validator, and none of the spike files were modified.

| What | Where |
| --- | --- |
| 4 GLBs | [`gameweb/public/world-assets/homestead/`](../../../gameweb/public/world-assets/homestead/) — `well.glb`, `bench.glb`, `lantern.glb`, `fence.glb` |
| 5 previews | [`previews/`](../../../gameweb/public/world-assets/homestead/previews/) — four 1024×768 hero renders + a 2×2 contact sheet |
| Manifest | [`manifest.json`](../../../gameweb/public/world-assets/homestead/manifest.json) |
| Generator scripts | this folder (`props.js`, `assets.mjs`, `validate.mjs`, `run.sh`) |

## Quick start

Prerequisites: macOS Apple Silicon (Baku also supports Linux x86_64 and Windows
x64), Node 24 for validation, and network access for the one-time Baku install.
Baku bundles Blender — do **not** install Blender separately.

```sh
# one-time: install Baku 0.7.5 (from the official README)
curl -fsSL https://anoma.ly/release/baku/cli/stable/install | sh
export PATH="$HOME/.local/bin:$PATH"

# repo Node 24 (run.sh activates this itself when present)
. ./bin/activate-hermit

# rebuild all four assets + previews + contact sheet, then validate (from the repo root)
bash scripts/world-assets/homestead/run.sh
```

`run.sh` prints a validation table, writes the manifest and exits non-zero if
any check fails. It also makes the outputs world-readable (`chmod 644`).

Environment overrides:

| Variable | Default | Purpose |
| --- | --- | --- |
| `BAKU_RUNTIME_DIR` | `/tmp/creaton-baku-runtime` | Baku daemon/session/shader-cache root (the runtime/cache already exists on this machine) |
| `BAKU_HOMESTEAD_BUILD_DIR` | `/tmp/creaton-homestead-build` | JSON reports from Baku (used for cross-checks and luminance stats) |
| `BAKU_SESSION_PREFIX` | `creaton-homestead` | Session names: `<prefix>-well`, `-bench`, `-lantern`, `-fence`, `-sheet` |

## Files

```
scripts/world-assets/homestead/
  props.js          Baku/Psychoscript generator (one asset per invocation, selected by params.asset)
  run.sh            one-command rebuild + validate
  assets.mjs        source metadata: per-asset notes/limits/collision hints, tooling, license,
                    conventions, palette, confirmations, preview list
  validate.mjs      Node-only GLB/PNG byte-level validator + manifest writer
  README.md         this file

gameweb/public/world-assets/homestead/
  well.glb
  bench.glb
  lantern.glb
  fence.glb
  manifest.json
  previews/
    well.png
    bench.png
    lantern.png
    fence.png
    contact-sheet.png   (2×2 sheet, 1636×1401, labelled)
```

## What gets generated

All four assets are flat-shaded, untextured low-poly meshes with named Principled
materials. They are **Y-up in glTF** (Blender is Z-up and the exporter converts),
in **metres**, with the **origin at the ground/base** and the bounding box
**centred on x/z**. Front faces **+Z in glTF** (Blender −Y). There are no UVs,
textures, normal maps, animations, skins or LODs. Each GLB has a single mesh
node with an identity transform, named `Well`, `Bench`, `Lantern` or `Fence`.

### `well.glb` — village stone well

One mesh node `Well`, **1,298 triangles**, **2.187 × 2.760 × 2.191 m**
(W × H × D), **75,824 bytes**, 13 materials, base at y = 0.

- Three hand-set stone-block courses (12 + 12 + 14 blocks, slightly jittered)
  around an open shaft with a dark inner wall and a teal water surface, plus
  overhanging cap stones.
- Two timber posts with knee braces, a top beam and a king post under a
  terracotta gable roof with an overhanging ridge cap.
- A timber windlass roller with flanged ends, support blocks, three cream rope
  wraps, an iron crank with wooden grip, and a staved bucket with two iron hoops
  and an arched iron handle hanging from a rope over the opening.
- No emissive materials. Materials: `HomesteadStone`, `HomesteadStoneDark`,
  `HomesteadStoneLight`, `HomesteadShaft`, `HomesteadWater`, `HomesteadTimber`,
  `HomesteadTimberLight`, `HomesteadTimberDark`, `HomesteadRoof`,
  `HomesteadRoofDark`, `HomesteadCream`, `HomesteadIron`, `HomesteadWoodTop`.
- Suggested collision: **circle radius 1.10 m** (centre at origin) — the larger
  horizontal half-extent of the measured AABB, covering the stone ring, roof and
  crank.

### `bench.glb` — slatted wooden garden bench

One mesh node `Bench`, **384 triangles**, **1.830 × 0.962 × 0.752 m**
(W × H × D), **31,508 bytes**, 7 materials, base at y = 0, faces +Z.

- Two timber side frames: front legs, gently reclined rear posts, armrests with
  two brass bolt heads each, side stretchers and seat rails.
- Four seat slats and three reclined backrest slats in warm wood; the backrest
  top (0.962 m) sets the height.
- A single teal cushion with a cream button on the right-hand seat as the
  pack's colour accent.
- Materials: `HomesteadTimber`, `HomesteadTimberLight`, `HomesteadWoodTop`,
  `HomesteadWoodWarm`, `HomesteadBrass`, `HomesteadTeal`, `HomesteadCream`.
- Suggested collision: **box half extents x 0.92 m, z 0.39 m** (from the measured
  AABB), facing +Z.

### `lantern.glb` — timber lantern post

One mesh node `Lantern`, **416 triangles**, **0.340 × 2.515 × 0.340 m**
(W × H × D), **32,808 bytes**, 10 materials, base at y = 0.

- Two-tier stone plinth and a tapered timber post with a base collar, a lower
  iron band, a cream painted band, and an upper iron band with four brass studs.
- A timber cross bracket/deck carries a four-panel lantern head: a warm emissive
  glass block wrapped in four corner stiles and eight rails, topped by a
  terracotta square-frustum cap, a dark neck and a brass finial ball.
- `HomesteadLanternGlow` is the only emissive material: core
  `emissiveFactor` plus optional `KHR_materials_emissive_strength` (2.4). The
  GLB declares `KHR_materials_emissive_strength` and `KHR_materials_specular`
  in `extensionsUsed` only; `extensionsRequired` is empty, so a loader that
  ignores the extension still renders the warm emissive factor.
- Materials: `HomesteadStone`, `HomesteadStoneDark`, `HomesteadTimber`,
  `HomesteadTimberDark`, `HomesteadIron`, `HomesteadCream`, `HomesteadBrass`,
  `HomesteadLanternGlow`, `HomesteadRoof`, `HomesteadRoofDark`.
- Suggested collision: **circle radius 0.17 m** (the 0.34 m square cap is the
  widest part).

### `fence.glb` — modular picket fence segment

One mesh node `Fence`, **176 triangles**, **2.000 × 1.040 × 0.240 m**
(W × H × D), **13,048 bytes**, 4 materials, base at y = 0.

- Two capped posts at x = ±0.93 (0.10 m square, stepped caps up to 1.04 m), set
  slightly behind the pickets.
- Two horizontal rails running into both posts, and five pointed pickets
  (pentagon prisms) in two alternating warm wood tones.
- Bounding box is exactly centred on x/z. With a post at each end, copies tile
  end to end at **2.00 m spacing** (adjacent end posts overlap by design).
- Materials: `HomesteadTimber`, `HomesteadTimberDark`, `HomesteadTimberLight`,
  `HomesteadWoodWarm`.
- Suggested collision: **box half extents x 1.00 m, z 0.12 m**.

### Measured summary

Values below are measured by `validate.mjs` from the on-disk GLBs (see
`manifest.json` for the full precision, materials and bounds).

| Asset | File | W × H × D (m) | minY | Tris | Verts | Mats | GLB bytes | Suggested collision |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| well | `well.glb` | 2.187 × 2.760 × 2.191 | 0.000 | 1,298 | 2,347 | 13 | 75,824 (74.0 KB) | circle r = 1.10 m |
| bench | `bench.glb` | 1.830 × 0.962 × 0.752 | 0.000 | 384 | 948 | 7 | 31,508 (30.8 KB) | box half extents x 0.92, z 0.39 m |
| lantern | `lantern.glb` | 0.340 × 2.515 × 0.340 | 0.000 | 416 | 928 | 10 | 32,808 (32.0 KB) | circle r = 0.17 m |
| fence | `fence.glb` | 2.000 × 1.040 × 0.240 | 0.000 | 176 | 342 | 4 | 13,048 (12.7 KB) | box half extents x 1.00, z 0.12 m |

**Totals: 4 GLBs, 2,274 triangles, 4,565 vertices, 153,188 bytes (149.6 KB).**
All four are inside the brief's 150–3,000 triangles and < 500 KB per file, and
all four meet the requested scale and footprint ranges (well base/overall
footprint radius ≤ 1.10 m; bench faces +Z; lantern footprint 0.34 m; fence
2.00 m wide and centred).

Bounds-centre checks: x centre is within ±0.001 m for all four assets; z centre
is +0.001 m (well), −0.006 m (bench, offset because the armrest overhangs the
seat front), and 0.000 m (lantern/fence) — all inside the 0.03 m tolerance.

### Preview references

| Preview | Size | Bytes | Baku luminance (mean / std / clipped) | Shows |
| --- | --- | --- | --- | --- |
| [`previews/well.png`](../../../gameweb/public/world-assets/homestead/previews/well.png) | 1024×768 | 713,468 | 0.591 / 0.127 / 0% | well, 3/4 front-right, with preview-only flagstone path, grass, flowers and shrubs |
| [`previews/bench.png`](../../../gameweb/public/world-assets/homestead/previews/bench.png) | 1024×768 | 712,077 | 0.584 / 0.117 / 0% | bench, 3/4 front-right, with flagstone apron, two potted plants, grass and shrubs |
| [`previews/lantern.png`](../../../gameweb/public/world-assets/homestead/previews/lantern.png) | 1024×768 | 684,034 | 0.674 / 0.085 / 0% | lantern post in slightly later-day light so the warm emissive head reads; stepping stones, flowers, grass and shrubs |
| [`previews/fence.png`](../../../gameweb/public/world-assets/homestead/previews/fence.png) | 1024×768 | 709,130 | 0.576 / 0.103 / 0% | fence, 3/4 front-right, with a flower bed at its foot, flagstone path and shrubs |
| [`previews/contact-sheet.png`](../../../gameweb/public/world-assets/homestead/previews/contact-sheet.png) | 1636×1401 | 1,478,551 | 0.518 / 0.237 / 0% | 2×2 overview of all four hero previews, with title and labels `well.glb`, `bench.glb`, `lantern.glb`, `fence.glb` |

All previews are non-blank per Baku's render reports (`is_blank: false`,
`std_luma` ≥ 0.085, `mean_luma` 0.518–0.674, `clipped_pct` 0%). Preview-only stage
dressing is built **after** the GLB export and is never exported: grass ground,
seeded grass tufts (`MeshBuilder#leaf`), flagstones, flowers, leafy shrubs and
terracotta potted plants. The lantern preview uses a warmer/later-day sky and
lower sun energy than the other three; that lighting is preview-only.

## Conventions

- **Units:** metres. **Up:** +Y in glTF (Blender +Z). **Front:** +Z in glTF
  (Blender −Y). The bench front faces +Z; the well's front/bucket side faces +Z;
  the fence pickets are on the +Z side.
- **Origin:** ground/base at y = 0 (all four measure minY = 0.000), bounding box
  centred on x/z.
- **Shading/materials:** flat-shaded low-poly; named Principled materials with
  base colour, roughness, metallic, specular and (lantern only) emission. No
  textures, images, samplers, UV sets, tangents, vertex colours or normal maps.
  Every material exports `doubleSided: true` (the shared builder sets Blender
  backface culling off). Material names use the `Homestead*` prefix; preview
  materials use `Prev*` and never appear in a GLB.
- **glTF extensions:** `KHR_materials_specular` on the materials and
  `KHR_materials_emissive_strength` only on the lantern glass; both are optional
  and listed in `extensionsUsed`, `extensionsRequired` is empty.
- **No collision meshes** are shipped. `manifest.json` records a *suggested*
  footprint per asset, derived from the measured AABB (see table above).
- **Colour accents** tie the set to the existing café/tree palette: warm timber
  browns, sandstone stone, terracotta roof, cream rope/cushion button, a teal
  water surface and cushion, brass studs/bolts/finial and dark iron bands.

## Manual steps (what `run.sh` does)

All paths are relative to the repo root. `HOMESTEAD=scripts/world-assets/homestead`
and `PUB=gameweb/public/world-assets/homestead`. Each asset runs in its own fresh
Baku session; `--root` is the repo root because Baku only writes inside it.
`--module_paths "$PWD/scripts/world-assets"` is required so `props.js` can import
the shared helpers `../spike/lib/geo.js` and `../spike/lib/stage.js` — Baku
refuses imports that leave the script's own directory unless their root is
listed. No spike file is modified.

```sh
export PATH="$HOME/.local/bin:$PATH"
export BAKU_RUNTIME_DIR=/tmp/creaton-baku-runtime
HOMESTEAD=scripts/world-assets/homestead
PUB=gameweb/public/world-assets/homestead

# 1–4. one session per asset; params.asset selects well | bench | lantern | fence
for asset in well bench lantern fence; do
  ba --session "creaton-homestead-$asset" session.reset --width 1024 --height 768 --samples 32
  ba --session "creaton-homestead-$asset" script "$HOMESTEAD/props.js" --root . \
    --module_paths "$PWD/scripts/world-assets" --timeout_ms 900000 \
    --params "{\"outDir\":\"$PWD/$PUB\",\"previewDir\":\"$PWD/$PUB/previews\",\"asset\":\"$asset\"}" \
    > "/tmp/creaton-homestead-build/$asset.json"
done

# 5. optional 2×2 contact sheet (tiles the existing PNGs; no GPU)
ba --session creaton-homestead-sheet render.contact_sheet \
  --path "$PUB/previews/contact-sheet.png" \
  --images "[\"$PWD/$PUB/previews/well.png\",\"$PWD/$PUB/previews/bench.png\",\"$PWD/$PUB/previews/lantern.png\",\"$PWD/$PUB/previews/fence.png\"]" \
  --cols 2 --tile_width 800 --tile_height 600 --gutter 12 \
  --title "Creaton homestead props  |  Baku 0.7.5 / Blender 5.3 EEVEE  |  well, bench, lantern, fence" \
  --labels '["well.glb","bench.glb","lantern.glb","fence.glb"]' --detail true \
  > /tmp/creaton-homestead-build/sheet.json

# Baku writes a *.cells.json sidecar next to the contact sheet; drop it.
rm -f "$PUB/previews/"*.cells.json

# 6. validate + write manifest
node "$HOMESTEAD/validate.mjs" --build-dir /tmp/creaton-homestead-build

# 7. free the sessions this run owns
for s in well bench lantern fence sheet; do
  ba --session "creaton-homestead-$s" session.shutdown
done
```

`validate.mjs` can be run standalone:
`node scripts/world-assets/homestead/validate.mjs [--build-dir DIR]`.
Without the Baku reports it skips export cross-checks and luminance stats and
prints a warning for each; all structural, scale, budget and PNG checks still
run.

## Validation

`validate.mjs` (Node 24, built-in modules only) checks:

- **GLB container:** `glTF` magic, version 2, header length equals file size,
  exactly `[JSON, BIN]` chunks ending at EOF, `asset.version` 2.0, generator is
  the Blender/Baku glTF exporter; exactly one embedded buffer with no `uri`;
  bufferViews/accessors in bounds; one scene/node/mesh; node name matches the
  asset and mesh node has an identity transform; no children, cameras,
  animations, skins or morph targets.
- **Geometry from bytes:** reads POSITION, NORMAL and index accessors directly
  from the BIN chunk, re-verifies each POSITION accessor's declared min/max
  against the raw vertex data, checks NORMAL unit length, index range and
  multiple-of-3 counts, and computes world-space bounds from every transformed
  vertex.
- **Material/structure policy:** no textures/images/samplers, no TEXCOORD_0,
  TANGENT, COLOR_0 or skin attributes, no normal/occlusion/emissive textures,
  named RGBA Principled base colours, `Homestead*` names only, no `Prev*` leak,
  no required extensions, only `KHR_materials_specular` and
  `KHR_materials_emissive_strength` declared. Emissive policy: only the lantern
  has an emissive material (`HomesteadLanternGlow`).
- **Budgets / placement:** scale ranges per asset, base at y = 0 (tolerance
  0.015 m; measured 0.000 for all four), x/z centring (tolerance 0.03 m),
  well/lantern footprint radius ranges, 150–3,000 triangles, < 500 KB and
  ≤ 24 materials per asset, plus pack-wide triangle/byte budgets.
- **Collision footprint:** derived from measured bounds and written to the
  manifest — circle radius for well/lantern, box half extents for bench/fence.
- **Baku cross-check:** on-disk bytes, triangles, object count and bounds
  min/max/size must match Baku's own export report from the same run.
- **Previews:** PNG signature, full chunk walk, IHDR dimensions, CRC32 of every
  chunk (Node 24 `zlib.crc32`), IEND at EOF, expected 1024×768 dimensions, and
  Baku's non-blank luminance statistics (`is_blank=false`, `std_luma ≥ 0.05`,
  `0.15 ≤ mean_luma ≤ 0.92`, `clipped_pct ≤ 5%`) for all four hero previews and
  the contact sheet.
- **Stray files:** warns about files in the output folder not listed in the
  manifest.
- **Manifest:** written only if all checks pass, from measured values plus
  `assets.mjs` metadata. No timestamps, so rebuilds do not churn the file.

### Evidence from the final build

```
Homestead props — validation
  Baku:      0.7.5
  reports:   well.json, bench.json, lantern.json, fence.json, sheet.json from /tmp/creaton-homestead-build

  ASSET      FILE         W x H x D (m)            MIN Y   TRIS  VERTS  MATS     BYTES  CENTRE X/Z
  well       well.glb     2.187 x 2.760 x 2.191        0   1298   2347    13   74.0 KB  0.000 / 0.001
  bench      bench.glb    1.830 x 0.962 x 0.752        0    384    948     7   30.8 KB  0.000 / -0.006
  lantern    lantern.glb  0.340 x 2.515 x 0.340        0    416    928    10   32.0 KB  0.000 / 0.000
  fence      fence.glb    2.000 x 1.040 x 0.240        0    176    342     4   12.7 KB  0.000 / 0.000

  COLLISION FOOTPRINT (suggested)
  well       circle radius 1.10 m (diameter 2.20 m)
  bench      box half extents x 0.92 m, z 0.39 m
  lantern    circle radius 0.17 m (diameter 0.34 m)
  fence      box half extents x 1.00 m, z 0.12 m

  PREVIEW                          SIZE            BYTES  LUMINANCE (mean / std / clipped%)
  previews/well.png                1024x768     696.7 KB  0.591 / 0.127 / 0%
  previews/bench.png               1024x768     695.4 KB  0.584 / 0.117 / 0%
  previews/lantern.png             1024x768     668.0 KB  0.674 / 0.085 / 0%
  previews/fence.png               1024x768     692.5 KB  0.576 / 0.103 / 0%
  previews/contact-sheet.png       1636x1401   1443.9 KB  0.518 / 0.237 / 0%

OK — 4 GLBs (2274 triangles, 149.6 KB), 5 previews.
manifest: gameweb/public/world-assets/homestead/manifest.json
```

Manifest totals: `glbFiles: 4`, `glbBytes: 153188`, `triangles: 2274`,
`vertices: 4565`, `previews: 5`, `contactSheetIncluded: true`; validation result
`pass`. Baku reports found: all five; export cross-check: 4 reports available,
0 mismatches. Both the `BAKU_RUNTIME_DIR` runtime/cache and the reports live in
`/tmp` and are not committed.

Baku's export QC reported **0 degenerate triangles** for all four assets and no
render warnings. It reported 97 non-manifold edges for the well (0 for bench,
lantern and fence): the well's kitbash parts (intersecting stone blocks, roof
slabs, open-ended inner shaft/water lathes and tubes) are not a single welded
manifold. That is expected for this style and is not a glTF validity issue.

After the run, `ba session.list` returned no sessions — `run.sh`'s `EXIT` trap
closes only `creaton-homestead-well|bench|lantern|fence|sheet`.

### Optional extra validation

The Khronos glTF-Validator is not required by `run.sh`, but on this build it was
run manually (npm `gltf-validator` 2.0.0-dev.3.10):

```
bench.glb:   errors=0 warnings=0 infos=0 hints=0
fence.glb:   errors=0 warnings=0 infos=0 hints=0
lantern.glb: errors=0 warnings=0 infos=0 hints=0
well.glb:    errors=0 warnings=0 infos=0 hints=0
```

Reproduce with:

```sh
mkdir -p /tmp/gltf-validator-homestead && cd /tmp/gltf-validator-homestead
npm init -y >/dev/null && npm install gltf-validator >/dev/null
cd - >/dev/null
node -e '
const fs = require("fs"), path = require("path");
const v = require("/tmp/gltf-validator-homestead/node_modules/gltf-validator");
const dir = "gameweb/public/world-assets/homestead";
(async () => {
  let bad = 0;
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".glb")).sort()) {
    const r = await v.validateBytes(new Uint8Array(fs.readFileSync(path.join(dir, f))), { uri: f });
    const i = r.issues;
    if (i.numErrors) bad++;
    console.log(`${f}: errors=${i.numErrors} warnings=${i.numWarnings} infos=${i.numInfos} hints=${i.numHints}`);
  }
  process.exit(bad ? 1 : 0);
})();
'
```

## Reproducibility

- All geometry is deterministic: fixed constants and seeded `mulberry32` PRNGs
  for stone jitter, stone material variation and the preview dressing. No
  build-time randomness or network access.
- `run.sh` resets each Baku session (`session.reset --width 1024 --height 768
  --samples 32`) before running `props.js`, and rewrites the GLBs, previews,
  contact sheet and manifest each time.
- **Reproducibility check:** on the final build, all four GLBs, all five PNGs and
  `manifest.json` were hashed, `run.sh` was run again, and the SHA-256 hashes
  matched byte-for-byte for all ten files.
- `props.js` is invoked four times with `params.asset` (`well`, `bench`,
  `lantern`, `fence`) rather than exporting four objects from one session. Each
  run builds one object and exports an explicit one-object list, then builds
  preview-only materials/dressing, so nothing from the preview can reach a GLB.
  A single mixed session was deliberately avoided as more fragile and harder to
  cross-check.
- Baku runs headlessly; no web server, relay or app build is needed.
- Warm-cache timings from the final build reports: well 0.85 s, bench 0.93 s,
  lantern 1.23 s, fence 1.36 s (EEVEE GPU render ~0.8–1.2 s each), contact sheet
  0.14 s. First EEVEE render on a brand-new runtime can take much longer while
  Blender/Metal compiles shaders.
- Baku observed: `ba 0.7.5 (9664773 2026-12-18)`, bundled Blender 5.3.0, macOS
  arm64, EEVEE on `GPU`; previews at 48 samples (lantern 64). Validation used
  Hermit Node `v24.15.0`.
- No GPU? These scripts use EEVEE, which needs a working GPU backend (Baku
  supports a CPU fallback for Cycles only).

## Integration notes

- Files are static under `gameweb/public/world-assets/homestead/`, so they can be
  fetched at `/world-assets/homestead/well.glb`, `/world-assets/homestead/manifest.json`,
  etc. No app/loader code was changed by this pack.
- Every GLB is self-contained (geometry + materials, no external buffers),
  Y-up, metres, origin at ground. The only extensions are optional
  `KHR_materials_specular` and `KHR_materials_emissive_strength`; the lantern's
  core `emissiveFactor` provides glow even without extension support.
- Placement hints from the manifest: fence segments tile at 2.00 m along X
  (centred on x/z, pickets +Z); bench faces +Z; well and lantern are rotationally
  symmetric enough to rotate freely (the well's bucket hangs over the centre).
  Collision proxies are not included — use `assets[].collision` (circle radius
  or box half extents) as a starting footprint.
- `manifest.json` carries `pack`, `tooling`, `license`, `conventions`, `palette`,
  `confirmations`, `budgets`, per-asset measured `dimensions`, `boundsYUp`,
  `minY`, `centerXZ`, `footprintRadius`, `collision`, `triangles`, `vertices`,
  `bytes`, `materials`, `materialNames`, `materialDetails`, `extensionsUsed`,
  `gltfVersion`, per-preview luminance stats, `totals`, and `validation`.
- Typical next steps (out of scope here): import into the One Game world loader,
  add collision proxies, add LODs or baked lighting, and paint vertex colours if
  a denser style is wanted.

## Caveats and deviations

- **Module paths:** Baku refused `import '../spike/lib/geo.js'` with its default
  module paths, so `run.sh` passes
  `--module_paths "$REPO_ROOT/scripts/world-assets"`. The imports themselves are
  exactly the shared spike helpers and no spike file was edited. This is the one
  addition to the spike `run.sh` command pattern.
- **One generator, four invocations:** the deliverable is a single
  `scripts/world-assets/homestead/props.js`; `run.sh` calls it once per asset
  with `--params '{"asset":"..."}'` instead of running one script per asset.
- **Contact sheet included:** optional in the brief; generated with Baku
  `render.contact_sheet` and validated like the hero previews (1636×1401).
- **Collision is suggested, not authored:** circle radius = larger horizontal
  half-extent for round-ish props; box half extents = measured AABB half extents
  for bench/fence. Values are rounded up to the centimetre and documented in
  `assets.mjs`/the manifest.
- **Stylized low-poly, not hero art:** primitives are flat-shaded and untextured;
  colour comes only from materials. No AO baked, no UVs. Assets are kitbashed
  from intersecting closed primitives, so Blender reports non-manifold edges on
  the well (see above).
- All materials export `doubleSided: true` via the shared builder; this is
  convenient for the thin roof/picket shapes but less efficient than
  single-sided materials.
- The lantern glass is emissive; preview glare is a render-time effect only.
  Baku reports 0% clipped pixels across every preview.
- Baku is GPL-3.0-or-later and is used as a build-time tool; the generated GLBs
  are original procedural work and do not link Baku or Blender code.

## Cleanup

```sh
# stop any sessions this pack still owns (safe if already closed)
for s in well bench lantern fence sheet; do ba --session "creaton-homestead-$s" session.shutdown; done
# remove temp build reports / validator scratch (not in git)
rm -rf /tmp/creaton-homestead-build /tmp/gltf-validator-homestead
# optional: remove the shared Baku runtime cache (affects the spike too)
# rm -rf /tmp/creaton-baku-runtime
```

## License / attribution

- **Assets:** original procedural work created for Creaton (December 2026),
  generated by `scripts/world-assets/homestead/props.js`. No third-party art
  assets, textures, fonts or models. Free to use within the Creaton project.
- **Baku** 0.7.5: GPL-3.0-or-later, © Anomaly;
  <https://github.com/anomalyco/baku>. Build-time tool only.
- **Blender** 5.3.0: GPL-3.0-or-later, © Blender Foundation; bundled inside
  Baku. Not distributed with these assets.
