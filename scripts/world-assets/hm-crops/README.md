# HM crop stage assets (original procedural work)

Original, Harvest-Moon-inspired low-poly crop growth stages for the farm plots.
Every vertex is generated procedurally by the scripts here — no Harvest Moon ROM
assets, sprites, textures, models or extracted data are copied, converted or
included. The Friends of Mineral Town crop roster (seasons / growth days) is used
only as game-design reference data.

## Deliverables

- `gameweb/public/world-assets/hm/crops/crop-<id>.glb` — one combined GLB per crop
  containing five named stage mesh nodes along +X at `-1.6, -0.8, 0, 0.8, 1.6` m.
  Each stage's origin sits on the soil line (glTF `y = 0`) and faces +Z.
  Node names: `<CropId>_Stage_1` … `<CropId>_Stage_5` (e.g. `Turnip_Stage_1`,
  `SweetPotato_Stage_5`, `GreenPepper_Stage_3`).
- `gameweb/public/world-assets/hm/crops/manifest.json` — measured per-crop and
  per-stage bounds, triangles, vertices, bytes, materials, the reference
  seasons/growth days, the license/original note, preview index and validation
  report. Written by `validate.mjs` (never hand-edited).
- `gameweb/public/world-assets/hm/previews/crops/` — optional previews:
  `crop-<id>.png` (five-stage lineup, 1024×600), `crop-<id>-mature.png` (stage 5
  close-up, 640×640), and four contact sheets (`hm-crops-*.png`, `hm-flowers-*.png`).

Standard crops (15): turnip, potato, cucumber, strawberry, cabbage, tomato, corn,
onion, pumpkin, pineapple, eggplant, carrot, sweet-potato, spinach, green-pepper.
Optional flower extras (4): moondrop, toyflower, pinkcat, magic-grass.

Stage labels: 1 Sprout, 2 Seedling, 3 Young, 4 Maturing, 5 Mature / harvest-ready.

## Rebuild

```bash
bash scripts/world-assets/hm-crops/run.sh                  # build + previews + manifest
bash scripts/world-assets/hm-crops/run.sh --no-previews    # GLBs + manifest only
bash scripts/world-assets/hm-crops/run.sh --no-flowers     # 15 standard crops only (existing flower outputs are left untouched)
```

Requirements: Baku 0.7.5 (`ba` on `PATH`, e.g. `~/.local/bin`) and Node 24 from
the repo Hermit environment (used by `validate.mjs`; built-in Node modules only).
The script uses the shared Baku runtime (`BAKU_RUNTIME_DIR`, default
`/tmp/creaton-baku-runtime`) but resets and closes **only** its own session
(`hm-crops`, override with `HM_CROPS_SESSION`). Build reports go to
`/tmp/creaton-hm-crops-build/` (`BAKU_BUILD_DIR`). Nothing is committed or staged
by the script, and it writes only into the three paths listed above plus that
build-report directory.

A full run takes about 45 s on an Apple Silicon machine (19 GLBs in <1 s, the
rest is preview rendering and PNG validation). The generator is deterministic:
fixed PRNG seeds and no timestamps, so GLBs and `manifest.json` are byte-identical
across reruns.

## Files

```
scripts/world-assets/hm-crops/
  run.sh                 end-to-end wrapper (session reset, build, previews, validate, chmod)
  build-crops.js         Baku/Psychoscript generator -> crop-<id>.glb (one per crop)
  preview-crops.js       Baku/Psychoscript preview renders + contact sheets (same session)
  validate.mjs           Node GLB + PNG validator and manifest writer
  crops.mjs              shared metadata: ids, names, node prefixes, reference seasons/days,
                         per-crop mature-height minimum and expected produce hue families
  lib/geo.js             MeshBuilder primitives (copied unchanged from the spike's lib/geo.js)
  lib/stage.js           preview sky/sun/ground/render helpers (copied from the spike)
  lib/palette.js         every material: plain Principled base colour, roughness/specular
  lib/crop-kit.js        plant helpers: mound, rosette, compoundLeaf, frond, bentTube, blob
                         (ribbed/lobed/checkered fruit), flower, calyx, petal, speck
  crops/index.js         registry: crop id -> builder
  crops/<id>.js          one stage builder (meshBuilder, stageNumber) per crop/flower
```

The generator creates the five stage objects for each crop and exports an explicit
object list per crop, so preview set dressing (`Prev_*`) never reaches a GLB. All
materials are flat Principled base colours with no textures, UVs or normal maps.

## Budgets and conventions enforced by validate.mjs

| Rule | Limit |
| --- | --- |
| Stage mesh nodes per GLB | exactly 5, named `<Prefix>_Stage_1..5`, translation-only at the X layout |
| Stage triangles | ≤ 2500 |
| Combined GLB | ≤ 2 MB |
| Stage width (max of X/Z extent) | ≤ 0.95 m |
| Stage 1 height | 0.14 – 0.40 m |
| Mature height | ≥ per-crop minimum (0.30 m strawberry … 1.25 m corn), ≤ 1.75 m |
| Soil line | stage min `y` within 4 mm of 0 |
| Growth read | heights strictly increase; stage 3 ≥ 1.15× stage 1; stage 4 ≥ 1.10× stage 2; stage 5 ≥ 1.15× stage 3 |
| Materials | Principled `baseColorFactor` only; no textures/images/animations/skins; embedded buffer |
| HTTP-served outputs | GLBs, manifest and PNGs are made world-readable (644) by run.sh |

Measured limits at the time of writing: max stage 1843 triangles (tomato stage 5),
largest GLB 327 KB (tomato), max stage width 0.86 m (pumpkin stage 5), max height
1.584 m (corn stage 5), tallest/shorter crops as listed in the manifest.

`validate.mjs` also cross-checks bytes, triangles, bounds and per-stage heights
against Baku's own export report (`/tmp/creaton-hm-crops-build/build.json`) and
reports the match. Baku reports pre-flat-shading vertices; the manifest records the
higher on-disk POSITION counts (flat-shaded triangles split their corners), and
the validator checks on-disk counts are at least Baku's.

Preview checks decode each PNG with Node's zlib and verify: non-blank luma,
plant-colour coverage, five stage column clusters in line-ups (informational
warning when dense foliage merges two neighbours), and — for the mature close-ups
— that the expected produce hue is present (purple turnip/eggplant, red
tomato/strawberry, gold corn/onion/pineapple, orange pumpkin/carrot, pink
sweet-potato/pinkcat, blue moondrop, teal magic-grass). These are sanity checks,
not a substitute for a human look at the PNGs.

The 19 delivered GLBs were additionally checked with the Khronos glTF Validator
(`gltf-validator` 2.0.0-dev.3.10) at build time: **0 errors, 0 warnings, 0 infos,
0 hints**. That npm package is not a repo dependency; the built-in `validate.mjs`
checks are self-contained.

## Adding a crop

1. Add an entry to `crops.mjs` (id, name, nodePrefix, category, produce, season,
   growthDays, regrowDays, minMature, produceHues) — standard crops in `CROP_META`,
   optional flowers in `FLOWER_META`.
2. Add `crops/<id>.js` exporting `build<CamelName>(b, n)` that appends stage `n`
   geometry to the `MeshBuilder` (Blender coordinates, metres, +Z up, soil at z=0).
3. Register it in `crops/index.js`.
4. Run `run.sh`; adjust heights/materials until validation passes and previews read.

Useful helpers: `addMound`, `rosette`, `leafAt`, `compoundLeaf`, `frond`,
`bentTube`, `blob` (profile + lobes + per-face material), `flower`, `calyx`,
`petal`, `ball`, `speck`. Materials live in `lib/palette.js` (names prefixed `HM_`).
Seeds are fixed per crop/stage so rebuilds stay deterministic.

## Provenance

- `lib/geo.js` and `lib/stage.js` are copied from the existing, original World
  Assets spike (`scripts/world-assets/spike/lib/`) so this generator is
  self-contained; the spike assets themselves are not modified or reused.
- Everything else in this directory is specific to the HM crop set. All geometry
  is original procedural work for Creaton, generated by Baku / Psychoscript.
- License note (also in the manifest): **Original procedural work inspired by the
  Harvest Moon reference; no third-party or extracted assets.**
