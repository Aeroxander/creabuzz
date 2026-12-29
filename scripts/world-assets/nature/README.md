# Nature pack — Quaternius Stylized Nature MegaKit → textured GLB

A curated, self-contained **nature props** asset pack for the Creaton world
(branch `gameframework`), converted from the free **Quaternius Stylized Nature
MegaKit** (CC0 1.0; 68 of 116 models in the Standard/free edition):

**source glTF/textures → strip unused maps → embed + resize + compress → GLB → Baku/EEVEE previews → validation/manifest**

The eight models are the first textured 3D assets shipped in the world pipeline.
The raw 48 MB download is **not committed**; only the curated GLBs, previews,
licence, credits and this reproducible conversion pipeline are. Everything is
CC0, so no attribution is legally required, but the pack credits Quaternius
prominently in [`CREDITS.md`](../../../gameweb/public/world-assets/nature/CREDITS.md).

| What | Where |
| --- | --- |
| 8 textured GLBs (1,500,392 bytes / 1,465.2 KiB) | [`gameweb/public/world-assets/nature/`](../../../gameweb/public/world-assets/nature/) |
| 9 previews (8 × 1024×768 + contact sheet 2108×903) | [`previews/`](../../../gameweb/public/world-assets/nature/previews/) |
| Manifest (measured geometry, textures, bounds, budgets) | [`manifest.json`](../../../gameweb/public/world-assets/nature/manifest.json) |
| Licence + credits | [`LICENSE.txt`](../../../gameweb/public/world-assets/nature/LICENSE.txt), [`CREDITS.md`](../../../gameweb/public/world-assets/nature/CREDITS.md) |
| Conversion scripts | this folder (`convert.mjs`, `validate.mjs`, `run.sh`, `preview.js`, `preview-params.mjs`, `assets.mjs`) |

## Quick start

Prerequisites:

- **Node 24** (the repo's `. ./bin/activate-hermit` toolchain is enough) and `npx`;
  `@gltf-transform/cli@4.5.1` is fetched by `npx` on first use and is not a
  project dependency.
- The **raw Stylized Nature MegaKit glTF folder**, unpacked from
  <https://quaternius.com/packs/stylizednaturemegakit.html> (the free download is
  a zip with `glTF/`, `FBX/`, `OBJ/` and `Textures/`; point at the `glTF/` folder).
- **Baku 0.7.5** only for previews/contact sheet. It bundles Blender (5.3) for
  EEVEE; do not install Blender separately. See the
  [world-assets spike README](../spike/README.md) for the one-time install.

```sh
# from the repo root
. ./bin/activate-hermit

# bypass the download entirely: pass the glTF folder explicitly
bash scripts/world-assets/nature/run.sh --source /path/to/Stylized_Nature_MegaKit/glTF

# or let convert.mjs find the local sibling copies of the pack (see below)
bash scripts/world-assets/nature/run.sh

# convert + validate without previews (no Baku needed)
RENDER_PREVIEWS=0 bash scripts/world-assets/nature/run.sh
```

`--source` / `QUATERNIUS_NATURE_SRC` wins. Without either, `convert.mjs` tries
these existing local copies, in order:

1. `../solarpunk-planet/assets/third_party/quaternius_stylized_nature`
2. `../godfingergodot/Stylized_Nature_MegaKitStandard/glTF`

Environment overrides:

| Variable | Default | Purpose |
| --- | --- | --- |
| `QUATERNIUS_NATURE_SRC` | auto-detected | raw glTF folder (same as `--source`) |
| `NATURE_BUILD_DIR` | `/tmp/creaton-nature-build` | intermediates + Baku reports |
| `RENDER_PREVIEWS=0` | auto | skip Baku previews; validation then allows missing previews |
| `BAKU_RUNTIME_DIR` | `/tmp/creaton-baku-runtime` | Baku daemon/session/shader-cache root |

`run.sh` only writes under `scripts/world-assets/nature/`, the generated public
folder and `/tmp/creaton-nature-build`. It closes only the Baku sessions it
owns. Outputs are made world-readable (`chmod 644`).

## Curated assets

| Demo id | Source model | Tris | Verts | Bytes | Native bounds (m, X×Y×Z) | Use |
| --- | --- | ---: | ---: | ---: | --- | --- |
| `oak-tree` | `CommonTree_1` | 6,265 | 9,458 | 550,716 | 4.31 × 7.26 × 4.58 | Hero leafy tree / skyline |
| `pine-tree` | `Pine_1` | 3,947 | 5,246 | 309,908 | 4.94 × 7.32 × 4.54 | Tall conifer |
| `bush` | `Bush_Common` | 900 | 1,800 | 118,652 | 1.91 × 1.58 × 1.97 | Low shrub at edges |
| `flower-bush` | `Bush_Common_Flowers` | 1,368 | 2,515 | 231,332 | 1.91 × 1.58 × 1.97 | Flowering shrub |
| `flowers` | `Flower_3_Group` | 755 | 581 | 152,336 | 1.49 × 2.05 × 1.59 | Flower clump |
| `grass` | `Grass_Common_Tall` | 326 | 303 | 19,920 | 0.90 × 1.87 × 1.00 | Cheap tall-grass filler |
| `rock` | `Rock_Medium_1` | 342 | 351 | 50,844 | 3.23 × 2.26 × 2.99 | Medium boulder |
| `mushroom` | `Mushroom_Common` | 880 | 555 | 66,684 | 0.56 × 0.46 × 0.78 | Tiny ground detail (scaled 1.6–2.0 in the demo) |
| **Total** | **8 of 68 models** | **14,783** | **20,809** | **1,500,392** | | **12 embedded textures** |

The remaining 60 free models (other trees, dead/twisted trees, pebbles, path
rocks, ferns, clover, petals, plants, wreath/shroom variants) were not curated;
they can be added to `MODELS` in `assets.mjs` and rebuilt, or a larger batch can
reuse the same pipeline. Nine distinct source textures are used across the eight
models and become 12 embedded images: bark, `Leaves_NormalTree`, and `Flowers`
are shared by several GLBs, each of which re-embeds its own copy because GLBs
are self-contained.

### What was changed for Creaton

- Stripped the unused **normal** maps (3.7–5.5 MB each in the raw pack), plus
  occlusion/emissive/metallic-roughness slots. Every material keeps only its
  base-colour texture and factors.
- Marked fully opaque materials (`Bark_*`, `Rocks`, `Mushrooms`, `Grass`) as
  `OPAQUE` even though the raw export tagged them `MASK`; leaves and flowers keep
  `MASK` with `alphaCutoff 0.2`.
- Resized base-colour textures to **at most 512 px** and embedded them in the
  GLB binary chunk. Opaque textures became **JPEG q82**; alpha foliage/flower
  textures stayed **PNG** (`effort 100`). The shared `Flowers` texture is
  512×498 (non-power-of-two info, not an error).
- Clamped a handful of `COLOR_0` values marginally outside 0..1 to 0..1 so
  strict validation is clean; vertex colours are otherwise preserved because the
  One Game GLB loader multiplies them into diffuse colour (this darkens bark).
- **Did not** rescale, recentre, simplify, re-skin or reorder geometry: triangle
  and vertex counts and world-space bounds match the source models exactly.
  There is one root node per GLB, named after the source model.

## Demo scene integration

The host/client catalogue lives in
[`packages/game-play/src/scene-assets.ts`](../../../packages/game-play/src/scene-assets.ts)
(`SCENE_ASSET_FILES`); the host validates ids against it and the client uses the
same table to fetch `/world-assets/<path>`. The new ids are appended after the
Baku procedural ids, so existing configs using `tree`/`cafe-set`/`well`/`bench`/
`lantern`/`fence` keep working unchanged.

Both default demo worlds (`packages/game-mmorpg/src/demo.ts` and
`examples/local.json`) now use **39 nature props**: six trees around the pillar
ring, three boulders, four bushes, four flowering bushes, five flower clumps,
twelve grass clumps and five mushroom clusters. That makes **45 props** in
Garden and **46** in Plaza (adding the café). Trees and boulders have matching
host-declared collision circles; bushes/flowers/grass/mushrooms are walk-through
decoration. The demo worlds declare **11 collision circles** each: 9 nature
(six trees + three rocks) plus the well and lantern.

| Collision id | Position (x, z) | Radius | Matching prop |
| --- | --- | ---: | --- |
| `tree-nw` | −15, 6 | 0.80 | oak, scale 1.15 |
| `tree-ne` | 14, 7 | 1.20 | pine, scale 1.1 |
| `tree-sw` | −16.5, −9 | 0.80 | oak, scale 1.1 |
| `tree-se` | 16, −11 | 1.25 | pine, scale 1.15 |
| `tree-far-nw` | −15.5, 15 | 1.30 | pine, scale 1.2 |
| `tree-far-ne` | 15.5, 15.5 | 0.85 | oak, scale 1.25 |
| `rock-west` | −16.5, 2.5 | 1.60 | rock, scale 0.9 |
| `rock-east` | 16.5, 2 | 1.50 | rock, scale 0.85 |
| `rock-south` | 10, −13 | 1.80 | rock, scale 1.0 |

Oak trunk flare is ~0.6 m at demo scales; pine collision is larger because its
low branches reach ~2 m at 1.5 m height. Rocks use the measured horizontal
radius at each demo scale. **Scene props remain unsigned presentation and never
derive collision**; the demo host declares these circles separately.

## Previews

`run.sh` renders one 1024×768 hero shot per asset with Baku/EEVEE against a
neutral meadow stage, then composes a labelled 4×2 contact sheet
(`previews/contact-sheet.png`, 2108×903). Camera framing is computed per asset
from the source bounds (`preview-params.mjs`) with a 50 mm three-quarter view.
Preview-only sky, suns and ground are never written into the GLBs. Previews are
optional: `RENDER_PREVIEWS=0` skips them and validation still passes (it warns
about missing previews).

## Validation

`validate.mjs` parses every GLB from bytes and checks:

- GLB container/version/chunk layout, one embedded buffer with no URIs, one
  scene with one root node named after the source model and no children;
- no animations/skins/cameras/extensions; normal/occlusion/emissive/metallic-
  roughness maps gone; metallic-roughness materials with `metallicFactor 0`,
  `doubleSided true`, base-colour texture only;
- opaque materials use JPEG, `MASK` materials use alpha PNG with cutoff 0.2;
  images are embedded, named as expected, and ≤512 px;
- measured world-space bounds and exact source triangle/vertex counts;
  `COLOR_0` preserved on the tree assets;
- per-asset limits (`600,000` bytes, 7,000 tris) and pack limits
  (`2,000,000` bytes, 20,000 tris, 512 px textures);
- previews (8 × 1024×768 + contact sheet), licence/credits, stray files;
- writes `manifest.json` only when everything passes. There are no timestamps,
  so two clean builds produce byte-identical manifests.

**Khronos glTF-Validator** (manual, not part of `run.sh`) was run on the final
GLBs: **all 8 reported 0 errors, 0 warnings and 0 hints; 2 infos total**
(`IMAGE_NPOT_DIMENSIONS` for the 512×498 `Flowers` image in `flowers.glb` and
`flower-bush.glb`). To repeat it:

```sh
mkdir -p /tmp/creaton-gltf-validator && cd /tmp/creaton-gltf-validator
npm init -y && npm i gltf-validator@2.0.0-dev.3.10
# then run gltf-validator.validateBytes over gameweb/public/world-assets/nature/*.glb
```

### Browser evidence (Chromium/WebGPU, isolated hosts)

Two desktop clients joined a Garden on a fresh host on port 4227 (`scene` =
45 props), a third joined Plaza (46 props including the café); a second host on
4228 used a long clear-day cycle for daylight screenshots and mobile timing:

- all eight nature GLBs were requested with **HTTP 200** and served byte-for-byte
  at manifest sizes; the client debug hook reported
  `scene.loaded = [bush, flower-bush, flowers, grass, mushroom, oak-tree,
  pine-tree, rock]` plus the four homestead assets, `scene.error = null`,
  `scene.entities = 96` (Garden) and `139` (Plaza, including café), at 1400×1050
  and 1280×900; no page/console errors;
- **desktop medium**: 60 fps (59.9–60.2), 116 draws / 203–211 instances,
  25.2 MB JS heap; join **742 ms**, scene assets ready **837 ms**; 63 resources /
  **3,362,830 bytes** initial transfer;
- **mobile 390×844 DPR2 touch, low-power** (auto): 30 fps, 253×547 backing
  (0.52×), 116 draws / 203 instances, 19.5 MB heap; join **872 ms**, scene ready
  **923 ms**; 64 resources / 3,377,314 bytes; touch controls present;
- no WebGPU or scene error; the HUD remained clean at both desktop widths and the
  mobile layout stayed compact.

The previous 8-prop scene measured ~2.06 MB initial transfer. The eight nature
GLBs add 1.50 MB, so the measured initial transfer is now **3.36 MB** and the
working budget in the docs is revised to **≤4 MB**; join, desktop frame rate and
mobile low-power targets are unchanged.

Regression coverage: `pnpm --filter @creaton/game-mmorpg test` (90 genre tests) and
`pnpm --filter @creaton/world-rooms test` (496 host integration tests; 586 combined,
including the shared-catalogue/shipped-GLB check and the new demo scene +
collision expectations), `pnpm --filter @creaton/game-play test` (4), and
`gameweb` `one check` / `one test` (100) / `one build` are green.

## Files

```
scripts/world-assets/nature/
  assets.mjs          source of truth: models, expected materials/bounds, limits, previews
  convert.mjs         strip + embed + prune + resize + PNG/JPEG + clamp → public GLBs
  run.sh              one-command rebuild: convert → previews → contact sheet → validate
  preview-params.mjs  per-asset bounds for preview framing
  preview.js          Baku/EEVEE hero render per asset
  validate.mjs        byte-level GLB/PNG/preview validator + manifest writer
  README.md           this file
  LICENSE.txt         source pack licence (copied to public by run.sh, trailing spaces trimmed)

gameweb/public/world-assets/nature/
  oak-tree.glb  pine-tree.glb  bush.glb  flower-bush.glb
  flowers.glb   grass.glb      rock.glb  mushroom.glb
  manifest.json  LICENSE.txt  CREDITS.md
  previews/  {8 hero PNGs, contact-sheet.png}
```

The public pack is served by the One client at `/world-assets/nature/…`; a
`one build` copies it into `gameweb/dist/assets/world-assets/nature/`.
