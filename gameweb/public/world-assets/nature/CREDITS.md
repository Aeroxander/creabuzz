# Nature pack credits

The eight GLBs in this folder are a curated conversion of the free **Quaternius
Stylized Nature MegaKit** (Standard edition, 68 of 116 models).

- **Author:** [Quaternius](https://quaternius.com) — models by @Quaternius
- **Pack:** [Stylized Nature MegaKit](https://quaternius.com/packs/stylizednaturemegakit.html)
- **License:** [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) — public domain dedication; attribution is appreciated, not required
- **Original license file:** [`LICENSE.txt`](LICENSE.txt), copied from the free download (trailing spaces trimmed)
- **Conversion scripts:** [`scripts/world-assets/nature/`](../../../../scripts/world-assets/nature/README.md)
- **Generated manifest:** [`manifest.json`](manifest.json)

## Curated models

| Demo asset id | GLB | Source model | Use |
| --- | --- | --- | --- |
| `oak-tree` | `oak-tree.glb` | `CommonTree_1` | Leafy deciduous tree (7.3 m native height) |
| `pine-tree` | `pine-tree.glb` | `Pine_1` | Tall conifer (7.3 m native height) |
| `bush` | `bush.glb` | `Bush_Common` | Low leafy shrub |
| `flower-bush` | `flower-bush.glb` | `Bush_Common_Flowers` | Flowering shrub |
| `flowers` | `flowers.glb` | `Flower_3_Group` | Flower clump |
| `grass` | `grass.glb` | `Grass_Common_Tall` | Tall grass clump |
| `rock` | `rock.glb` | `Rock_Medium_1` | Medium boulder |
| `mushroom` | `mushroom.glb` | `Mushroom_Common` | Small mushroom cluster |

## Changes made for Creaton

These are derivative works under CC0. Changes:

- removed normal, occlusion and metallic-roughness maps;
- converted fully opaque bark/rock/mushroom/grass textures to JPEG, kept foliage and
  flower textures as alpha PNGs (MASK cut-off 0.2);
- resized all embedded base-colour textures to at most 512 px and embedded them in
  the GLB binary chunk;
- removed unused images/textures and the materials' bogus MASK flag on opaque bark,
  rock, mushroom and grass;
- kept geometry, UVs, node names and `COLOR_0` vertex colours (triangle and vertex
  counts match the source models); a few `COLOR_0` floats that sat marginally outside
  0..1 (e.g. 1.00016) were clamped to 0..1 so the files pass strict validation.

The original pack's free-edition models are CC0; the conversion scripts are original
work in this repository. No paid/pro models are included.
