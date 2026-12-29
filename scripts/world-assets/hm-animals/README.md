# HM farm animals — original procedural pack

Four original, hand-built farm animals for the cozy `/lab/world` game: **Biscuit** the farm dog,
**Nutmeg** the hen, **Clover** the cow and **Poppy** the sheep. They are newly authored
procedural geometry, materials, rigs and animation — big readable heads, chunky bodies, short legs,
warm saturated earthy colours and glossy eyes, sized to sit beside the ultra-chibi 1.3 m cast at a
~12 m third-person camera.

| id | file | name | role | height | length | tris | verts | materials | joints | bytes |
|----|------|------|------|--------|--------|------|-------|-----------|--------|-------|
| `dog` | `dog.glb` | Biscuit | farm dog | 0.740 m | 0.960 m | 5,688 | 12,452 | 16 | 17 | 618,116 |
| `hen` | `hen.glb` | Nutmeg | farm hen | 0.480 m | 0.505 m | 5,696 | 12,756 | 13 | 14 | 621,092 |
| `cow` | `cow.glb` | Clover | farm cow | 1.325 m | 1.379 m | 5,992 | 12,710 | 18 | 18 | 627,892 |
| `sheep` | `sheep.glb` | Poppy | farm sheep | 0.925 m | 0.994 m | 6,280 | 13,712 | 16 | 19 | 672,740 |

Total pack: **2,539,840 bytes** (2.54 MB, budget 6 MB). Each GLB is well under the 12k-triangle and
2 MB limits. Heights include ears, horns, comb, leaf tag, bell and wool/forelock tufts; lengths are
nose/beak-tip to tail tip.

## What each animal is

- **Biscuit** (`dog.glb`) — a short-legged honey pup with a chunky bean body, a big round head, long
  floppy chocolate ears (lighter inner ear), cream muzzle, chest bib, tummy and socks, a dark wet
  nose, an open smile with a little pink tongue, soft brown brows and blush, a **red collar with a
  green leaf tag on a brass ring**, and a **curled cream-tipped tail that wags** over the back.
  `Idle` (2.4 s, wag + curious head tilt + ear flop + breathing), `Walk` (1.0 s diagonal trot) and
  the optional `Run` (0.8 s bouncy run with a small designed flight lift).
- **Nutmeg** (`hen.glb`) — a round buff hen with a cream breast and belly, **cinnamon speckles**
  scattered across her back and flanks, a **four-lobed red comb**, red wattles, a **golden beak**
  (upper + lower) and **golden three-toed feet**, folded buff wings with cream flight-feather tips
  and a raised four-feather fan tail. `Idle` looks around, **pecks once and ruffles her wings**;
  `Walk` is a two-legged waddle with a high heel-strike step and a head-bob.
- **Clover** (`cow.glb`) — a big cream barrel-bodied cow with **soft chocolate patches** on flank,
  shoulder, rump, one eye, forehead and one shank, a **big pink muzzle** with nostrils and a smile,
  large lashed eyes, brows and blush, **small ivory horns**, sideways cream ears with pink insides
  and chocolate tips, **brown hooves**, a tasteful small pink udder and teats, a **red collar with
  a brass bell**, and a cream tail with a chocolate tuft. `Idle` breathes, flicks an ear, swishes the
  tail and swings the bell; `Walk` is a heavy, bouncy 1.0 s trot with ear flop and bell jingle.
- **Poppy** (`sheep.glb`) — a cloud of **cream wool puffs** over a mocha face, short mocha
  legs and dark hooves, a lighter muzzle with a dark nose and smile, big eyes, blush, **floppy
  mocha ears with pink insides**, a pair of **curled ram horns** (horn → shaded tip) and a woolly
  forelock/top tuft. A small leather collar carries a **brass bell** under the chin; a wool puff is
  the tail. `Idle` breathes (the wool puffs swell), tilts the head, flops the ears and wiggles the
  tail; `Walk` is a bouncy 1.0 s trot with wool jiggle, horn wobble and bell jingle.

All names, designs, colour choices, meshes, rigs and clips are original to this pack.

**Licence:** the Creaton repository is licensed under the **Apache License 2.0**; this pack is
original work contributed under the same Apache-2.0 licence and contains no third-party material.

## Provenance and licence

- **Original procedural work** created for Creaton (December 2026). Generator, validator and
  preview scripts are new; the generic flat-shaded mesh primitives in `lib/mesh.mjs` and the GLB
  container/animation writer pattern are adapted from this repository's own
  `scripts/world-assets/hm-characters/` (itself adapted from `scripts/world-assets/villager/`). No
  third-party code, assets, textures, fonts or models are used.
- **No external art is embedded**: no textures, images, UVs, normal maps, morph targets, skins other
  than the authored armature, extensions, or external URIs. Every pixel of a preview comes from the
  procedural preview stage in `preview.js` / `views.js`, which is never exported.
- **Reference-only inspiration**: the user-supplied *Harvest Moon: Back to Nature* decompilation and
  the `HM_BTN_HD_PACK` texture/sprite replacement pack were available only as high-level reference
  for animal poses and colour mood. They were **not** loaded into the generator, imported, traced,
  copied, sampled, embedded or redistributed, and no file from either is tracked here. No Harvest
  Moon / Story of Seasons art, sprites, textures, names, story text or code is present. The pack
  exists because the world wants the cozy farm-life *mood* with 100 % original assets.

## Asset contract

- **Format**: glTF 2.0 binary (`.glb`), JSON + BIN chunks, one embedded buffer.
- **Units / axes**: metres, +Y up, animals **face +Z** (+X is the animal's left), **origin at the
  feet centre**, soles/hooves at **y = 0**.
- **Skinned**: one armature node `<Name>Rig` → `Root` joint (origin, never animated) → animal
  joints; one skinned mesh node `<Name>Body`; skin `<Name>Skin`. Hard weights `[1,0,0,0]` and flat
  per-face normals. Joint naming is animal-specific (`Body`, `Chest`, `Neck`, `Head`, ear/beak/comb/
  horn/tail joints, `LegFL`/`PawFL`… for quadrupeds, `Leg.L`/`Shank.L`… and `Wing.L/R` for the hen,
  `Bell` for cow/sheep); no humanoid names are required and none are used.
- **Clips** (exact names, all LINEAR, all loop): `Idle` **2.4 s**, `Walk` **1.0 s**; `dog` also
  `Run` (**0.8 s**). Clips are **in place**: `Root` has no channels; only `Body` has a translation
  channel (a small weight shift plus the grounding offset) that returns to its start value.
- **Grounding**: at every `Idle`/`Walk` key the lowest skinned vertex is solved to y = 0 on the real
  mesh; between keys the lowest vertex stays within [-1.2 cm, +3 cm] (dog Walk reaches about +1.7 cm
  at the passing phase; Run [-0.2 cm, +4.2 cm]) — validated independently by forward kinematics on
  the re-parsed GLB. `Idle` stays planted (0.0 cm). `Run` has a designed flight lift at two keys
  (6 mm and 30 mm).
- **Materials**: flat Principled `baseColorFactor` only (sRGB palette converted to linear), matte
  fur/wool roughness 0.84–0.93, glossier eyes (0.26) and noses (0.4), small metallic values on brass
  tags/bells (metallic 0.55, roughness 0.3), `doubleSided: true`. No textures or UVs.
- **Budgets**: each GLB ≤ 12k tris and ≤ 2 MB, pack ≤ 6 MB. Height/length budgets are checked by
  both the generator and the independent validator against the values in
  `gameweb/public/world-assets/hm/animals/manifest.json` → `validation`.

## Clips and rigs at a glance

| id | armature / mesh / skin | joints | clips (duration, keys, channels) |
|----|------------------------|--------|----------------------------------|
| dog | `DogRig` / `DogBody` / `DogSkin` | 17: Root, Body, Chest, Neck, Head, Ear.L/R, Tail1–2, LegFL/FR/BL/BR, PawFL/FR/BL/BR | `Idle` 2.4 s, 5 keys, 10 ch · `Walk` 1.0 s, 9 keys, 17 ch · `Run` 0.8 s, 9 keys, 17 ch |
| hen | `HenRig` / `HenBody` / `HenSkin` | 14: Root, Body, Chest, Neck, Head, Comb, Beak, Wing.L/R, Tail, Leg.L/R, Shank.L/R | `Idle` 2.4 s, 7 keys, 11 ch · `Walk` 1.0 s, 9 keys, 14 ch |
| cow | `CowRig` / `CowBody` / `CowSkin` | 18: Root, Body, Chest, Neck, Head, Ear.L/R, Tail1–2, LegFL/FR/BL/BR, PawFL/FR/BL/BR, Bell | `Idle` 2.4 s, 5 keys, 11 ch · `Walk` 1.0 s, 9 keys, 18 ch |
| sheep | `SheepRig` / `SheepBody` / `SheepSkin` | 19: Root, Body, Chest, Neck, Head, Ear.L/R, Horn.L/R, Tail, Bell, LegFL/FR/BL/BR, PawFL/FR/BL/BR | `Idle` 2.4 s, 5 keys, 12 ch · `Walk` 1.0 s, 9 keys, 20 ch |

`Paw*` joints sit at the knee/elbow level and carry the lower leg + paw/hoof, so bending them lifts
the foot during the swing phase. Quadrupeds trot diagonally (FL+BR, then FR+BL). The hen's `Shank`
joint carries the shank and toes. `Chest` scale is used for breathing/wool jiggle; torso geometry
is weighted to `Body` or `Chest` accordingly.

## Files

```
scripts/world-assets/hm-animals/
  README.md            this file
  animals.mjs          names, palettes, material defaults, joint rest poses, budgets, clip contract
  hm-animals.mjs       deterministic generator + built-in self-check (Node, built-ins only)
  lib/mesh.mjs         flat-shaded mesh primitives (adapted from hm-characters/lib/mesh.mjs; + torus)
  lib/rig.mjs          generic animal rig, FK, grounding clip builder, sampling/FK audit helpers
  lib/shows.mjs        authored Idle/Walk/Run rotation tables for the four animals
  designs/common.mjs   ellipsoid frames, eyes/glints, patches, tubes, chains, leaf tag, bell helpers
  designs/{dog,hen,cow,sheep}.mjs   original geometry for each animal
  preview.js           Baku hero-shot renderer (garden stage, clip still, 1024x768 PNG only)
  views.js             Baku studio turnaround renderer (front/threeq/side/back, 640x800 PNG only)
  validate.mjs         independent re-parsing validator + Khronos + repeatability + manifest writer
  run.sh               one-shot rebuild: GLBs → previews → contact sheets → validation → manifest
gameweb/public/world-assets/hm/animals/
  dog.glb  hen.glb  cow.glb  sheep.glb  manifest.json
gameweb/public/world-assets/hm/previews/animals/
  dog.png  dog-turnaround.png  hen.png  hen-turnaround.png
  cow.png  cow-turnaround.png  sheep.png  sheep-turnaround.png
```

## Rebuild and validate

```bash
# from the worktree root, with Node 24 via Hermit and Baku (ba) on PATH
. ./bin/activate-hermit
export PATH="$HOME/.local/bin:$PATH"

bash scripts/world-assets/hm-animals/run.sh        # GLBs + previews + manifest + all checks
node scripts/world-assets/hm-animals/hm-animals.mjs --animal all   # GLBs + self-check only
node scripts/world-assets/hm-animals/hm-animals.mjs --check        # rebuild in memory, compare bytes to disk
node scripts/world-assets/hm-animals/validate.mjs                 # independent validator + manifest
```

`run.sh` accepts `BAKU_RUNTIME_DIR` (default `/tmp/hm-animals-runtime`), `BAKU_HM_BUILD_DIR`
(default `/tmp/hm-animals-build`), `BAKU_SESSION_PREFIX` and `GLTF_VALIDATOR_MODULE` (auto-detects
`/tmp/gltf-validator/node_modules/gltf-validator`, `/tmp/gltf-validator-hm/node_modules/...` or
`node_modules/gltf-validator`). It only resets/closes its own `hm-animals-*` Baku sessions and only
writes the outputs listed above plus the two `/tmp` build dirs. The generator and validator use
Node built-ins only.

The generator is deterministic: rebuilding produces byte-identical GLBs (SHA-256 compared by
`validate.mjs` and by `--check`). Baku contact sheets write a `*.cells.json` sidecar; `run.sh`
removes it so only the shipped PNGs remain.

## Validation (last run)

- Generator self-check: **PASS** on all four (container, nodes/rest pose, skin/IBM, normals/winding,
  hard weights, joint and material coverage, bounds/budgets, clip names/durations/loop/in-place,
  grounding at keys + 8 sub-key samples).
- Independent validator (`validate.mjs`): **PASS**, 0 errors — re-parses every GLB, rebuilds the
  skeleton, IBMs, skinning and slerp interpolation from the bytes, checks heights/lengths/budgets,
  materials, clip contract, loop closure, in-place motion and foot grounding at keys and between
  keys, checks previews, rebuilds each animal in memory for byte-identical repeatability.
- Khronos glTF-Validator 2.0.0-dev.3.10: **0 errors, 0 warnings, 0 infos, 0 hints** across the four
  files.
- Repeatability: **PASS**, 4/4 byte-identical rebuilds.
- Preview PNGs: 4 × 1024×768 heroes and 4 × 1960×682 turnaround sheets, all valid.
- Worktree checks: `one check` (0 errors, 0 warnings) and `one build` succeeded in `gameweb/`.

## Previews

Baku 0.7.5 / Blender EEVEE; the garden and studio sets are preview-only and never exported.

- Heroes: `dog.png`, `hen.png`, `cow.png`, `sheep.png` (1024×768) — Idle pose in a sunny yard with
  species props (ball/bone/crate for Biscuit, nest + eggs for Nutmeg, hay bale + bucket for
  Clover, hay bale + stones for Poppy).
- Turnarounds: `<id>-turnaround.png` (1960×682) — front / three-quarter / side / back studio views
  of the Idle pose, tiled with labels.

## Integration notes

- Public paths: `/world-assets/hm/animals/{dog,hen,cow,sheep}.glb`, manifest at
  `/world-assets/hm/animals/manifest.json`, previews at `/world-assets/hm/previews/animals/...`.
- Manifest schema: `creaton.world-assets.hm-animals/1` (pack id `creaton-world-assets-hm-animals`).
  `manifest.animals[]` carries per-animal stats, hashes, rig hierarchy, clip/grounding reports and
  preview info; `manifest.integration` lists ids, files, clips and suggested host-NPC ids.
- Suggested host ids: `biscuit` (dog), `nutmeg` (hen), `clover` (cow), `poppy` (sheep).
- Animation: play **`Idle`** when the host NPC is stationary and **`Walk`** while it moves; both
  loop seamlessly (first key == last key on every channel). Biscuit can play **`Run`** for a faster
  state. All four face +Z with the feet centre at the origin, like the human cast, so placement and
  steering code can treat them the same way. Pick per-species follow/camera target heights: the cow
  is ~1.33 m tall (head/horns), the sheep ~0.93 m, the dog ~0.74 m, the hen ~0.48 m.
- Loading: standard glTF 2.0 skinned loader (e.g. `Scene.prefab(bytes)` + `Animation.clip({ glb,
  animation: "Idle" | "Walk" | "Run" })` in the world engine, or three.js `GLTFLoader`). Materials
  are plain `pbrMetallicRoughness` factors; no textures to resolve.
- Generator, validator, previews and manifest are all rebuilt by
  `scripts/world-assets/hm-animals/run.sh`.

## Limits and notes

- No in-engine browser smoke test was run from this asset task; the GLBs follow the same skinned
  glTF 2.0 contract as the existing character pack and were structurally validated, re-skinned
  independently and rendered in Baku.
- The authoring model has no image input, so visual sign-off relied on geometry/FK audits, coarse
  luminance analysis of the rendered PNGs and the preview renders themselves rather than a human
  eyeball pass.
- `Walk` is a stylised trot (diagonal pairs). There is a small mid-step clearance (up to ~1.7 cm on
  the dog, ~1.3 cm on the cow) at the passing phase; contact keys are grounded exactly to y = 0.
- The hen's peck/eat posture is folded into `Idle` (look-around + peck + wing ruffle) instead of a
  separate clip, keeping the clip set exactly `Idle` + `Walk` (dog + `Run`).
