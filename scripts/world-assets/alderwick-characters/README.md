# Alderwick storybook recut — Rowan, Wren, Pip, Bram & Tilly

Alderwick's own re-proportioning of the **five original procedural characters**
from `scripts/world-assets/hm-characters/`. It is a **recut, not a new design**:
the same Rowan (`farmer`), Wren (`wren`), Pip (`pip`), Bram (`bram`) and Tilly
(`tilly`), with the same outfits, faces, hair, headwear, material names and
palettes, the same 15-joint rig and the same five clips — `Idle`, `Walk`, `Run`,
`Jump`, `Use`. Only the proportion fold, recut budgets/wave clearance and the
recut Jump grounding solve differ.

| | Character | Role | Height (HM → recut) | Head-weighted span (HM → recut) |
| --- | --- | --- | --- | --- |
| ![Rowan](../../../gameweb/public/world-assets/alderwick/previews/characters/farmer.png) | **Rowan** (`farmer.glb`) | Player farmer | 1.315 → **1.576 m** | 51.7% → **37.0%** |
| ![Wren](../../../gameweb/public/world-assets/alderwick/previews/characters/wren.png) | **Wren** (`wren.glb`) | Village guide | 1.288 → **1.540 m** | 66.9% → **48.0%** |
| ![Pip](../../../gameweb/public/world-assets/alderwick/previews/characters/pip.png) | **Pip** (`pip.glb`) | Village merchant | 1.258 → **1.516 m** | 50.8% → **36.2%** |
| ![Bram](../../../gameweb/public/world-assets/alderwick/previews/characters/bram.png) | **Bram** (`bram.glb`) | Village elder / mayor | 1.326 → **1.615 m** | 66.8% → **47.0%** |
| ![Tilly](../../../gameweb/public/world-assets/alderwick/previews/characters/tilly.png) | **Tilly** (`tilly.glb`) | Village gardener | 1.274 → **1.522 m** | 65.5% → **47.1%** |

## What the recut is

The HM pack folds every authored design after it is built (see its README):

| | bodyScale | headScale | Result |
| --- | --- | --- | --- |
| HM default (unchanged) | 0.84 | 1.20 | ultra-chibi, 1.26–1.33 m, bare head ≈35–36% of height |
| **Alderwick** (`profile.mjs`) | **1.26** | **1.03** | storybook, 1.52–1.62 m, bare head ≈25.5–26.9% of height |

Everything skinned to `Head` (head, face, hair, hats, braids, flowers) scales
about the neck pivot; everything else scales uniformly. The rest rig, inverse
bind matrices and clips are rebuilt on the folded rig. Relative to the HM fold,
the body is 1.5× taller and the Head-weighted parts are 0.858× as large, which
lengthens the legs/torso and lets hats and faces read as illustration rather
than toy. The five silhouette personalities survive: Pip is still shortest and
roundest, Bram tallest and broadest, Wren/Tilly slighter, Rowan in the middle.

**Nothing else was changed.** No design module, outfit, face, hair, hat, clip
name/duration, material name, sRGB hex, roughness or metallic value differs from
the HM pack. Palette changes: **none**. Arm A-pose span grows with the body
(1.00–1.13 m across the cast), which is expected for the longer arms and is why
the width budgets are larger than HM's.

The Alderwick manifest's character `description` / `silhouette` copy is a light
rewrite of the original identity text to remove now-stale chibi wording ("chibi",
"round head at a third of total height", "shortest and widest"); every outfit,
face, hair and prop detail is unchanged. The source HM metadata was not edited.

## Regenerate

Prerequisites: Node 24 (repo Hermit) for the GLBs and validator; optional Baku
0.7.5 for the previews.

```sh
. ./bin/activate-hermit          # Node 24 toolchain

# one-command rebuild: 5 GLBs + self-checks + Baku previews + Khronos + manifest
bash scripts/world-assets/alderwick-characters/run.sh

# GLBs + built-in self-check only (no Baku needed)
node scripts/world-assets/alderwick-characters/alderwick-characters.mjs --character all
node scripts/world-assets/alderwick-characters/alderwick-characters.mjs --character farmer
node scripts/world-assets/alderwick-characters/alderwick-characters.mjs --check   # rebuild in memory, compare bytes

# independent validation + manifest only (the preview PNGs must already exist)
GLTF_VALIDATOR_MODULE=/path/to/gltf-validator \
  node scripts/world-assets/alderwick-characters/validate.mjs
```

`run.sh` only writes under `scripts/world-assets/alderwick-characters/**`,
`gameweb/public/world-assets/alderwick/characters/**` and
`gameweb/public/world-assets/alderwick/previews/characters/**` (plus its own
`/tmp/alderwick-characters-*` build/runtime directories). It **reads** the HM
outputs for the byte-identity guard but never writes them. Its Baku sessions are
named `alderwick-characters-hero`, `-views`, `-sheet`.

In this environment the npm `gltf-validator` module was found in the npx cache,
not in a default path; run `validate.mjs` with `GLTF_VALIDATOR_MODULE` pointing at
it (or install it at `/tmp/gltf-validator`). Without it the validator warns and
skips Khronos, exactly like the HM validator.

## Outputs

`gameweb/public/world-assets/alderwick/characters/`

| ID | File | Height | Width × Depth | minY | Triangles | Vertices | Bytes | Materials | SHA-256 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `farmer` | `farmer.glb` | 1.576 m | 1.015 × 0.702 m | 0.000 | 6,608 | 13,942 | 710,968 | 25 | `7a188396…b899c1b7` |
| `wren` | `wren.glb` | 1.540 m | 0.939 × 0.682 m | 0.000 | 8,334 | 17,768 | 891,780 | 27 | `c7f271d4…915799e` |
| `pip` | `pip.glb` | 1.516 m | 1.055 × 0.596 m | 0.000 | 6,904 | 14,512 | 738,820 | 26 | `a91606b7…dfaac85a8` |
| `bram` | `bram.glb` | 1.615 m | 1.131 × 0.533 m | 0.000 | 6,882 | 14,874 | 752,472 | 24 | `dc45a506…f7e660db5` |
| `tilly` | `tilly.glb` | 1.522 m | 0.937 × 0.692 m | 0.000 | 9,554 | 20,540 | 1,023,356 | 29 | `c2445a88…c2758549c4` |

Full SHA-256 hashes, per-primitive material data, clip reports, pose/FK audit
numbers, budget ranges and preview metadata are in
[`manifest.json`](../../../gameweb/public/world-assets/alderwick/characters/manifest.json).

Preview PNGs (Baku 0.7.5 / Blender 5.3 EEVEE, preview-only garden and studio
dressing that never enters a GLB) are in
`gameweb/public/world-assets/alderwick/previews/characters/`:

- `<id>.png` — 1024×768 garden hero, Idle at ~0.42 s, 3/4 front.
- `<id>-turnaround.png` — 4-up studio sheet (front, three-quarter, side, back).
- `farmer-walk.png`, `farmer-run.png`, `farmer-jump.png`, `farmer-use.png` — 512×512 clip stills.
- `farmer-clips.png` — labelled 2×2 clip contact sheet.

The Alderwick previews reuse the shared `hm-characters/preview.js` and `views.js`.
`preview.js` gained an optional `heroView` parameter; Alderwick passes a pulled-back
camera so the taller hats and boots keep a margin. The HM run passes nothing, so
its framing is unchanged.

## Validation (last run)

- **Built-in self-check:** 0 errors on all five recut GLBs, including the recut
  height/width/depth budgets, wave clearance, proportion bands, Flat-normals/
  winding/weights/rig/clip checks, and the 215-sample FK pose audit.
- **Independent validator:** `PASS` — re-parses each GLB byte-for-byte,
  recomputes bounds, counts, materials, clips and rig with the Alderwick
  proportions, re-checks proportion bands, and rebuilds each file in memory
  byte-identically (5/5 repeatable).
- **Khronos glTF-Validator 2.0.0-dev.3.10:** **0 errors, 0 warnings, 0 infos,
  0 hints** across all five.
- **HM default byte-identity guard:** `PASS (5/5 byte-identical)` — building
  every character with the default HM profile still matches the untouched HM
  GLBs on disk (`farmer 04012b27…`, `wren dceefbd4…`, `pip 29e3a83b…`,
  `bram c9897032…`, `tilly 00d68493…`); HM's own `--check` and validator also
  still pass.
- **Preview framing:** all PNGs exist with expected dimensions; a top-edge pixel
  check confirmed no character pixels touch the frame edge after the hero-camera
  adjustment. No human eyeball sign-off was performed.

### Validation seams kept meaningful

- `profile.mjs` carries per-character recut budgets. Height, width and depth
  guard bands sit around the measured recut values (≈±5–7 cm) instead of being
  disabled. Byte/triangle ceilings are unchanged (bytes and triangles are the
  same as HM; only positions change).
- `headWeightedRange` is per character (braids and beard are Head-weighted, so
  Wren/Bram/Tilly legitimately span more than Rowan/Pip); the validator fails if
  the Head-weighted span or bare-head diameter drifts out of the storybook band.
- `waveClear` thresholds are the recut headwear outlines: `r` is the widest
  horizontal hat/cap radius (straw `brimR`, or cap band/peak extent) after
  `headScale`; `brimY` is the lowest brim/peak/base edge after the fold. Measured
  wave-hand radii are 0.507–0.600 m at 1.065–1.205 m height, outside the 0.270–0.356 m
  radii and well below the 1.315–1.479 m brim lines, so the raised hand clears the
  headwear without relying on a stale chibi threshold.
- Jump now grounds exactly for the recut: the HM path assumes a Hips-local Y
  offset lands 1:1 in world Y, which is untrue when Root carries scale/rotation
  on the longer legs (the recut landing was ~4.5 mm high). The optional
  `exactGrounding` solve in `lib/clips.mjs` corrects this; the default HM path
  keeps the old behavior byte-for-byte. Walk bounce (2 cm) and Run flight (7 cm)
  are unchanged clip targets, so they read slightly subtler against the longer
  legs.

## Files added / changed

New pack:

```
scripts/world-assets/alderwick-characters/
  profile.mjs                 recut proportions, budgets, wave clearance, proportion bands, generator string
  alderwick-characters.mjs    generator CLI: shared builder + ALDERWICK profile → alderwick/characters/*.glb
  validate.mjs                independent validator + HM identity guard + Khronos + manifest writer
  run.sh                      one-command rebuild (GLBs → Baku previews → validation → manifest)
  README.md                   this file
```

Backwards-compatible seam in the shared HM generator (default HM outputs remain
byte-identical):

- `characters.mjs` — `chibiRig(rig, proportions = CHIBI_PROPORTIONS)` accepts profile proportions.
- `hm-characters.mjs` — `buildCharacter(id, { profile = HM_PROFILE } = {})`; profile-aware budgets, wave clearance, generator string and proportion bands; extra report stats; `printReport` exported. HM default unchanged.
- `lib/clips.mjs` — `buildClips(rig, { exactGrounding = false } = {})`; default unchanged.
- `preview.js` — optional `heroView` preview camera param; default unchanged.
- `README.md` — short note pointing here.

## Provenance / license

**Original procedural work authored for this repository; no third-party or
extracted assets.** The five characters — names, designs, meshes, faces, hair,
outfits, palettes, rig and clips — are original work in
`scripts/world-assets/hm-characters/`, inspired by the cozy farm-life mood of
Harvest Moon but not copied, traced, extracted or downloaded from any existing
character, model, texture, logo or other asset. Alderwick reuses those design
modules verbatim and changes only the proportion fold and the recut-specific
validation/grounding described above. No textures, UVs, normal maps, fonts,
morph targets or downloads are involved.

## Limitations / not done

- This is a **proportion recut**, not a new cast or redesign; no outfit, face,
  hair or hat geometry was repainted or re-authored, and palettes are identical.
- Clips keep their names, durations and authored rotation keys. Only Jump's
  Hips grounding offsets change on the recut; Walk/Run still use their original
  2 cm/7 cm targets, so relative bounce is slightly subtler on longer legs.
- No `gameweb/src` integration, wiring, tests or docs outside the script folders
  and `gameweb/public/world-assets/alderwick/` were touched. No in-engine
  (`Scene.prefab` / `Animation.clip`) browser smoke test was run.
- Previews are Baku diagnostic/storybook renders with the original shared stage;
  they are not a human visual sign-off. No human eyeball pass was performed for
  this recut.
- Khronos validation depends on a `gltf-validator` module being reachable; in
  this environment it came from the npm npx cache via `GLTF_VALIDATOR_MODULE`.
