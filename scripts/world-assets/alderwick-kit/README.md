# Alderwick buildings — honeyed storybook market-town kit

A palette, signage and preview-lighting pass over the original procedural HM
building generator for Creaton's Alderwick town, plus one new original asset
(the meeting house). Everything is generated from code with Baku 0.7.5 /
Psychoscript; **no extracted, downloaded or third-party assets, textures or
fonts are used**. The HM farmstead pack and its outputs are untouched.

The Alderwick pass is a backwards-compatible skin on
[`../hm-buildings/buildings.js`](../hm-buildings/buildings.js):

- `params.style = "alderwick"` selects the Alderwick palette, signage, golden-hour
  preview stage and the Alderwick-only `meeting-house` asset.
- `params.style` omitted (or anything other than `alderwick`) keeps the exact
  original HM palette, signs, preview stage and six-asset list. Verified
  byte-identical — see [HM compatibility](#hm-compatibility).

The style data lives in
[`../hm-buildings/lib/alderwick.mjs`](../hm-buildings/lib/alderwick.mjs) (pure
data, no `bpy`), so the generator in `hm-buildings/` and this folder's
validator/manifest read one source of truth.

## Deliverables

GLBs: `gameweb/public/world-assets/alderwick/buildings/` ·
Previews: `gameweb/public/world-assets/alderwick/previews/buildings/` ·
Authoritative metadata: [`manifest.json`](../../../gameweb/public/world-assets/alderwick/buildings/manifest.json)
(generated, never hand-edited).

| Asset | File | Scene object | W × H × D (m) | Tris | Verts | Bytes | Mats | Sign |
|-------|------|--------------|---------------|------|-------|-------|------|------|
| Honeyed Farmhouse | `farmhouse.glb` | `Farmhouse` | 5.655 × 3.555 × 4.790 | 6,248 | 15,222 | 431,660 | 35 | — |
| Slate-Roofed Russet Barn | `barn.glb` | `Barn` | 5.381 × 4.087 × 4.748 | 3,519 | 7,199 | 213,020 | 23 | — |
| Market Share Bin | `shipping-bin.glb` | `ShippingBin` | 1.767 × 1.105 × 0.882 | 3,280 | 7,787 | 226,004 | 22 | **SHARE** |
| Honeyed Lattice-Sail Windmill | `windmill.glb` | `Windmill` | 3.200 × 5.920 × 2.721 | 4,192 | 8,940 | 269,236 | 34 | — |
| Alderwick Pantry | `village-store.glb` | `VillageStore` | 5.575 × 3.780 × 5.057 | 11,032 | 26,048 | 734,420 | 52 | **PANTRY** |
| Alderwick Meeting House | `meeting-house.glb` | `MeetingHouse` | 5.374 × 4.763 × 4.890 | 9,042 | 22,035 | 613,152 | 37 | **HALL** |

Total GLB payload: 2,487,492 bytes. Previews are 1024×768 EEVEE renders; the
3×2 contact sheet is 2448×1401. All assets are metres, glTF 2.0, `+Y` up,
front faces `+Z`, ground at `y = 0`, single mesh node, `POSITION + NORMAL`
only, untextured double-sided Principled materials, no UVs, textures, images,
skins or animations. Collision footprints are in the manifest (windmill:
tower base + stoop as in HM).

### Previews

`previews/buildings/`: `farmhouse.png`, `barn.png`, `shipping-bin.png`,
`windmill.png`, `village-store.png`, `meeting-house.png`, `contact-sheet.png`.

The Alderwick previews use a golden-hour stage: amber horizon
(`#F4CE96`), soft blue zenith (`#819EC2`), stronger warm key sun
(`#FFD199`), cool shadowless fill, olive ground (`#7F8F54`). This is
preview-only and never reaches a GLB.

## Palette and style changes

Direction: **lived-in, honeyed storybook market town** — sun-warmed honey
limestone / roughcast plaster, cream and buff trim, darker oak half-timbering,
slate and weathered terracotta roofs, muted sage/teal joinery and awning,
warm glowing windows, brass and iron; flowers, ivy, crates and produce retained.

| Material family | HM (before) | Alderwick (after) |
|---|---|---|
| Plaster | `#F4E6C8` / `#E9D3AB` / `#FAF0DA` | honey `#E6C085` / `#D2A66A` / `#F1D49B` |
| Trim | `#F6EDD8` / `#EADCB9` | buff `#F4E1B8` / `#E2C894` |
| Timber | `#5A3B28` / `#7A5334` / `#A9794C` | dark oak `#38251A` / `#563823` / `#7B5332` |
| Oak | `#C08A55` / `#D5A26B` / `#98683D` | honey oak `#B4763A` / `#CE9352` / `#8A582B` |
| Sage | `#72815A` / `#586647` / `#8E9D6E` | muted `#5E7350` / `#43573B` / `#7C9062` |
| Terracotta roof | `#D2602F` / `#E0773F` / `#B24A25` | weathered `#B1623D` / `#C7794D` / `#8E4C30` |
| Slate roof (replaces red roof) | `#B63A2E` / `#CC4B39` / `#8E2A23` | `#4E5A61` / `#64717A` / `#39444B` |
| Barn walls (russet stain) | `#B83A2E` / `#CC4A3B` / `#93291F` | `#7A3C29` / `#8F4A33` / `#5C2A1C` |
| Stone / brick | `#B5A68D` … / `#B5674B` | honey limestone `#C8AE84` / `#DFC69A` / `#D3B587`; brick `#B25F3E` |
| Doors | `#3F7770` / `#2F5B56` | muted teal `#3B6C63` / `#2A514C` |
| Awning stripes | cream / coral `#F6E9CE` / `#D8623F` | cream / muted teal `#F1DFB8` / `#4C766C` |
| Window glow | `#FFD37F` + `#FFB347` @ 0.7 | `#FFD179` + `#FFAA3C` @ 0.85 (warm: `#FFC76B` + `#FFA037` @ 0.7) |
| Brass / iron | `#D9A84E` / `#3F3A34` | `#D9A54A` / `#3C3731` (darker iron, warmer brass) |

Per-asset palette notes:

1. **Farmhouse** — honey plaster + dark oak framing; roof family remapped to
   **slate**; teal door/shutters, buff trim, warm brick chimney and terracotta
   pot retained; flower boxes and ivy retained. Geometry/tris unchanged.
2. **Barn** — walls move from bright HM red to a deeper **russet oak-stain**;
   gambrel roof moves from red to **slate**; buff trim, hay, rope, X-braces and
   hardware retained. Strong russet/slate/buff contrast at camera distance.
   Geometry/tris unchanged.
3. **Shipping bin** — honey oak, iron and brass from the shared table; dark-ink
   **SHARE** plaque between the existing leaf motifs. Only the lettering
   changed (see below).
4. **Windmill** — honey plaster tower, honey limestone base, sage ribs retained;
   the legacy `HM_BarnRed*` accents (belts, sail tips, threshold strip, tail
   ball) are remapped to **muted teal**; weathered terracotta cap and brass
   hub/finial. Strong silhouette kept.
5. **Village store** — honey plaster over sage wainscot/framing; weathered
   terracotta roof; cream + muted teal scalloped awning; deep teal **PANTRY**
   sign; clock, lantern, crates and flower pots retained.
6. **Meeting house** — honey plaster on honey limestone ashlar, dark oak
   half-timbering, slate roof, teal double door, buff trim, brass/iron, glowing
   windows and oculus, flower boxes; new belfry with brass bell.

Material **names** keep their legacy `HM_*` identifiers so the shared generator
and validators stay stable; the manifest records the Alderwick values
(`palette`.materials / `palette`.perAsset) and the resolved per-asset material
list. Consumers should treat the names as opaque keys.

## Signage

The original 3×5 pixel-block `FONT` already contains every needed letter; no
glyphs or font files were added.

| Asset | Before | After | Fit |
|---|---|---|---|
| shipping-bin | `SHIP` | **`SHARE`** | pitch 0.034 → **0.028** (5 letters, 0.532 m wide) so it sits between the existing leaf motifs at x = ±0.305; board/leaves/rivets unchanged |
| village-store | `FRESH` | **`PANTRY`** | same pitch 0.05; 1.15 m wide on the unchanged 1.42 m board; board/trim/clock/awning unchanged |
| meeting-house | — | **`HALL`** | pitch 0.05; 0.75 m wide on a new 1.40 m board |

Glyph check: `PANTRY` = P,A,N,T,R,Y; `SHARE` = S,H,A,R,E; `HALL` = H,A,L,L — all
present in the generator's `FONT`. The `OPEN` plaque on the shop door and the
clock/trim are unchanged.

## Meeting house (optional sixth asset)

**Attempted and kept.** New original geometry in `buildings.js`
(`buildMeetingHouse`, Alderwick-only; `params.asset=meeting-house` with
`style=alderwick`). Scale is close to the village store — 5.374 × 4.763 × 4.890 m
versus 5.575 × 3.780 × 5.057 m — with the extra height coming from the open
ridge belfry. Features: honey limestone plinth with two-course ashlar blocks and
a central two-step stoop; honey roughcast walls/gables; dark oak corner posts,
sills, mid rail, top plates, studs, gable collar and raking braces; slate
front-gable roof with five shingle courses, buff bargeboards and ridge cap;
central teal double door with glowing lites, brass handles/hinges/kick plates;
deep teal **HALL** sign with cream lettering and brass rivets/rosettes; glowing
gable oculus; two warm wall lanterns; two front windows with teal shutters and
oak flower boxes; side windows with flower boxes; back service door/step and
back window; open ridge belfry with four dark oak posts, a brass bell/clapper,
slate pyramid cap and brass finial; terracotta flower pots on the stoop.

It validated with 9,042 tris / 613,152 bytes, Khronos glTF-Validator 0
errors/warnings/infos/hints, and a non-blank, unclipped 1024×768 preview. See
[Visual QA](#visual-qa-performed) for the caveat about human review.

## Regenerating

Requirements: Baku 0.7.5 (`~/.local/bin/ba`), Node 20+ (the repo's Hermit
environment provides Node 24), and a Baku EEVEE-capable GPU for previews.

```bash
. ./bin/activate-hermit            # Node 24
bash scripts/world-assets/alderwick-kit/run.sh
```

`run.sh` builds all six assets in their own fresh Baku sessions
(`alderwick-kit-<asset>`, prefix overridable) with `params.style="alderwick"`,
stages every GLB/PNG under `/tmp/creaton-alderwick-kit-build/stage`, installs
only finished files, composes the contact sheet, validates, writes the
manifest and fixes permissions. It only resets/closes its own sessions and
never touches `gameweb/public/world-assets/hm/**`.

Environment overrides: `BAKU_RUNTIME_DIR` (default
`/tmp/creaton-baku-runtime`), `BAKU_ALDERWICK_KIT_BUILD_DIR` (default
`/tmp/creaton-alderwick-kit-build`), `BAKU_SESSION_PREFIX` (default
`alderwick-kit`), `ALDERWICK_GLTF_VALIDATOR_DIR`.

### One asset at a time

```bash
REPO="$PWD"
export PATH="$HOME/.local/bin:$PATH"
export BAKU_RUNTIME_DIR=/tmp/creaton-baku-runtime
STAGE=/tmp/creaton-alderwick-kit-build/stage
mkdir -p "$STAGE"
ba --session alderwick-kit-farmhouse session.reset --width 1024 --height 768 --samples 32
ba --session alderwick-kit-farmhouse script "$REPO/scripts/world-assets/hm-buildings/buildings.js" \
  --root "$STAGE" --timeout_ms 900000 \
  --params "{\"style\":\"alderwick\",\"outDir\":\"$STAGE\",\"previewDir\":\"$STAGE\",\"asset\":\"farmhouse\"}"
# -> $STAGE/farmhouse.glb + $STAGE/farmhouse.png; install only the finished files
install -m 644 "$STAGE/farmhouse.glb" "$REPO/gameweb/public/world-assets/alderwick/buildings/farmhouse.glb"
install -m 644 "$STAGE/farmhouse.png" "$REPO/gameweb/public/world-assets/alderwick/previews/buildings/farmhouse.png"
ba --session alderwick-kit-farmhouse session.shutdown
```

Valid asset ids with `style=alderwick`: `farmhouse`, `barn`, `shipping-bin`,
`windmill`, `village-store`, `meeting-house`. Without `style`, only the original
six HM ids are accepted (meeting-house is rejected).

### Validation

```bash
. ./bin/activate-hermit
node scripts/world-assets/alderwick-kit/validate.mjs \
  --build-dir /tmp/creaton-alderwick-kit-build
```

The optional Khronos validator is not a repo dependency. Install it **outside
the repo** and pass its `node_modules` directory (run.sh auto-detects this
default path):

```bash
npm install --prefix /tmp/alderwick-kit-tools gltf-validator
node scripts/world-assets/alderwick-kit/validate.mjs \
  --build-dir /tmp/creaton-alderwick-kit-build \
  --gltf-validator-dir /tmp/alderwick-kit-tools/node_modules
```

The repository validator parses every GLB from bytes and checks: glTF 2.0 /
single mesh node named per asset; no images, textures, samplers, UVs, skins,
animations, cameras or lights; only `POSITION + NORMAL`; double-sided materials
with valid base colours; dimensions inside envelopes; ground at `y = 0`;
x-centring; budgets (≤ 12k tris, ≤ 2 MB); per-material front (+Z) feature reads
(door, windows, SHARE/PANTRY/HALL lettering, oculus, belfry, flower boxes,
lanterns, sails, etc.); windmill collision footprint; Baku report cross-check
(objects, triangles, vertices, bytes, bounds, non-blank / unclipped render);
optional Khronos glTF-Validator (fails on any reported error); preview PNG
signature/IHDR at 1024×768; and a strict folder audit (no hidden/stray files).
The manifest is written only when every check passes, with no timestamps.

### HM compatibility

The only edits outside new files are backwards-compatible hooks in
`hm-buildings/buildings.js` and `hm-buildings/lib/preview.js` (plus the new
`hm-buildings/lib/alderwick.mjs` data module). With `params.style` omitted, the
palette, sign words, preview stage and asset list are the original code paths.

Verified on 2026-12-30 by regenerating **all six HM assets** into `/tmp` through
the modified generator with `params.style` omitted and comparing SHA-256
against `gameweb/public/world-assets/hm/`:

- all six HM GLBs byte-identical (farmhouse, barn, chicken-coop, shipping-bin,
  windmill, village-store);
- all six HM preview PNGs byte-identical;
- the HM public tree (GLBs + manifest + 7 previews) checksums unchanged, and
  `sha256sum -c` against the pre-work baseline shows only `buildings.js` and
  `lib/preview.js` changed.

One consequence of the shared import: HM rebuilds (including the existing
`hm-buildings/run.sh`) now read the pure-data `lib/alderwick.mjs` module from
`hm-buildings/lib/`. Keep that file in place; it has no effect on the HM output.

## Validation results (final run)

- Repository validator: **PASSED — 6 GLBs, 7 previews, 14 checks, 0 warnings**.
  All six GLBs parsed, front reads/budgets/footprint OK, Baku reports
  cross-checked, folder audit clean.
- Khronos glTF-Validator `2.0.0-dev.3.10` (npm `gltf-validator`): **0 errors, 0
  warnings, 0 infos, 0 hints** on every one of the six GLBs.
- Baku render stats: non-blank, `clipped_pct = 0` for all six; mean luma
  0.529–0.589 (shipping-bin 0.529, barn 0.561, farmhouse 0.564, meeting-house
  0.577, village-store 0.582, windmill 0.589); no render warnings.
- Preview colour analysis (1024×768 PNGs): mean saturation-weighted value
  0.255–0.297, mean R−B warmth 55–70 — warmer and more saturated than the HM
  farm previews, not greyed out.
- Dimensions: all inside the per-asset envelopes; meeting house 5.374 × 4.763 ×
  4.890 m; y-min 0 and x-centre within tolerance for every GLB (manifest).

### What changed vs HM

| Asset | Tris HM → Alderwick | Bytes HM → Alderwick | Reason |
|---|---|---|---|
| farmhouse | 6,248 → 6,248 | 431,648 → 431,660 | palette only (`baseColorFactor` floats change JSON size) |
| barn | 3,519 → 3,519 | 213,016 → 213,020 | palette only |
| shipping-bin | 3,160 → 3,280 | 219,512 → 226,004 | palette + SHARE lettering (5 letters vs 4) and tighter pitch |
| windmill | 4,192 → 4,192 | 269,228 → 269,236 | palette only |
| village-store | 10,924 → 11,032 | 728,568 → 734,420 | palette + PANTRY lettering (6 letters vs 5) |
| meeting-house | — → 9,042 | — → 613,152 | new asset |

Geometry is otherwise untouched for the five primary variants. Byte sizes
differ even for pure palette changes because glTF stores linear
`baseColorFactor` decimals; triangles/vertices are identical.

## Visual QA performed

No human art sign-off was available for this pass. Automated QA:

- Baku render stats above (non-blank, 0% clipped, sane luma) and manifest
  cross-check of every export number against the parsed GLB.
- Vertex projection of each final GLB through its preview camera: all geometry
  stays inside the 1024×768 frame; height fill 67–91% and width fill 34–80%
  (meeting house 80% height / 69% width; windmill 91% height; barn 82%).
- Projected sign regions: rendered SHARE, PANTRY and HALL crops show high
  luminance contrast (σ ≈ 64–65) against their boards. macOS Vision OCR on the
  upscaled crops returned `HALL` exactly, and read the pixel-font `SHARE` /
  `PANTRY` as `EHARE` / `PHNTRY` (blocky 3×5 glyphs at preview resolution,
  which is expected); the 3D lettering itself is verified by material bounds
  and the glyph table.
- A meeting-house geometry review caught and fixed an eave-height error (gable
  corners could poke above the roof) and door bases not sitting on the plinth;
  the final GLB/preview/manifest are from the corrected build.
- Colour and contrast analysis of the previews (above), plus an HM-vs-Alderwick
  side-by-side sheet at `/tmp/alderwick-kit-audit/hm-vs-alderwick.png` (scratch,
  not part of the pack).

Recommended follow-up: a quick human/curator look at
`previews/buildings/contact-sheet.png` and `meeting-house.png` in the game's
golden-hour camera before sign-off.

## Files

```
scripts/world-assets/hm-buildings/
  buildings.js          MODIFIED: optional params.style="alderwick" skin,
                        style-aware palette/signs/preview stage, meeting-house
                        builder + preview; default HM path unchanged
  lib/preview.js        MODIFIED: dressStage accepts optional lighting/exposure/
                        samples args; defaults identical to HM
  lib/alderwick.mjs      NEW: palette tables, sign text/fit, preview stage,
                        meeting-house identity, provenance strings (pure data)

scripts/world-assets/alderwick-kit/
  run.sh                staged six-asset rebuild -> contact sheet -> validate
  validate.mjs          GLB parser + checks + manifest writer + optional Khronos
  assets.mjs            Alderwick pack/style metadata (manifest source of truth)
  README.md             this file

gameweb/public/world-assets/alderwick/buildings/
  farmhouse.glb barn.glb shipping-bin.glb windmill.glb village-store.glb
  meeting-house.glb manifest.json

gameweb/public/world-assets/alderwick/previews/buildings/
  farmhouse.png barn.png shipping-bin.png windmill.png village-store.png
  meeting-house.png contact-sheet.png
```

## Originality and license

- All six GLBs are **original procedural work created for Creaton**: the five
  primary variants reuse the original HM generator geometry under a new
  palette/sign pass, and the meeting house is new geometry written for this
  pack. No models, textures, sprites, fonts, audio or reference files were
  downloaded, imported, traced or extracted. Lettering uses the generator's
  original hand-built 3×5 pixel glyph table.
- Baku 0.7.5 / bundled Blender 5.3 is a build-time tool only and is not linked
  into the assets (Baku GPL-3.0-or-later; Blender is a trademark of the Blender
  Foundation). “Harvest Moon” is a trademark of its respective owners; the
  underlying HM generator is an original homage and this pack is not affiliated
  with or endorsed by them. Alderwick is Creaton's own fictional town.
- Per-asset license note in the manifest: *“Original procedural Alderwick
  town-kit work for Creaton; no third-party or extracted assets.”*
