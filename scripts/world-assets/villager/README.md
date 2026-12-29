# Villager — Wren, the village guide

A single original, procedural, **skinned low-poly villager** for the Harvest
Moon-style Creaton world (branch `gameframework`): a cozy village guide and
gardener with a straw hat, chestnut bun, cream shirt, moss-green tunic, canvas
apron with a pocket daisy, leather belt and pouch, and cuffed boots. One skinned
mesh on a 15-joint humanoid rig with five clips — `Idle`, `Walk`, `Run`, `Jump`,
`Use` — that load through the same contract as `sprout.glb`:

```ts
const bytes = await (await fetch('/world-assets/villager/villager.glb')).arrayBuffer();
const prefab = Scene.prefab(bytes);
const idle = Animation.clip({ glb: bytes, animation: 'Idle' });
// Animation.clip({ glb: bytes, animation: 'Walk' | 'Run' | 'Jump' | 'Use' })
```

The pipeline is **Node 24 generator (procedural glTF 2.0) → Baku/Psychoscript
preview → Baku EEVEE renders → Node validator/manifest**. Nothing is
downloaded or imported from third-party art; there are no textures, UVs,
normal maps, fonts or morph targets.

| What | Where |
| --- | --- |
| GLB | [`gameweb/public/world-assets/villager/villager.glb`](../../../gameweb/public/world-assets/villager/villager.glb) |
| Manifest | [`gameweb/public/world-assets/villager/manifest.json`](../../../gameweb/public/world-assets/villager/manifest.json) |
| 6 previews | [`previews/`](../../../gameweb/public/world-assets/villager/previews/) — hero, four clip stills, 2×2 clip sheet |
| Deliverable scripts | this folder: `villager.mjs`, `villager-preview.js`, `assets.mjs`, `validate.mjs`, `run.sh`, `README.md` |

## Quick start

Prerequisites: macOS Apple Silicon (Baku also supports Linux x86_64 and Windows
x64), Node 24 for generation/validation, and network access for the one-time
Baku install. Baku bundles Blender — do **not** install Blender separately.

```sh
# one-time: install Baku 0.7.5 (from the official README)
curl -fsSL https://anoma.ly/release/baku/cli/stable/install | sh
export PATH="$HOME/.local/bin:$PATH"

# repo Node 24 (run.sh activates this itself when present)
. ./bin/activate-hermit

# rebuild the GLB, previews and clip sheet, validate, write the manifest (from the repo root)
bash scripts/world-assets/villager/run.sh

# or just the deterministic GLB generator + its built-in self-check
node scripts/world-assets/villager/villager.mjs
```

`run.sh` exits non-zero if the generator self-check, the Baku preview, the
contact sheet or any validator check fails, and makes the public outputs
world-readable (`chmod 644`). It only resets/closes its own Baku sessions
(`creaton-villager-preview`, `creaton-villager-sheet`).

Environment overrides:

| Variable | Default | Purpose |
| --- | --- | --- |
| `BAKU_RUNTIME_DIR` | `/tmp/creaton-baku-runtime` | Baku daemon/session/shader-cache root |
| `BAKU_VILLAGER_BUILD_DIR` | `/tmp/creaton-villager-build` | JSON reports from Baku (used for preview cross-checks and luminance stats) |
| `BAKU_SESSION_PREFIX` | `creaton-villager` | Session names: `<prefix>-preview`, `<prefix>-sheet` |
| `GLTF_VALIDATOR_MODULE` | unset | Optional path to the npm `gltf-validator` module (also auto-detected in `/tmp/gltf-validator/node_modules/gltf-validator`) |

## Files

```
scripts/world-assets/villager/
  villager.mjs          dependency-free Node 24 generator for villager.glb + built-in self-check
                        (--check to validate the existing GLB, --out P to write elsewhere)
  villager-preview.js   Baku/Psychoscript preview: imports the GLB, checks rig/action names,
                        renders the hero Idle + four clip stills; preview-only stage dressing
  assets.mjs            source metadata: character/palette, rig, clips, budgets, preview list,
                        confirmations
  validate.mjs          independent Node GLB/PNG byte-level validator + Khronos runner + manifest writer
  run.sh                one-command rebuild + preview + sheet + validate
  README.md             this file

gameweb/public/world-assets/villager/
  villager.glb
  manifest.json
  previews/
    villager.png              1024x768  hero, Idle at ~0.42 s
    villager-walk.png          512x512  Walk still
    villager-run.png           512x512  Run still
    villager-jump.png          512x512  Jump still (apex)
    villager-use.png           512x512  Use still (wave)
    villager-clips.png        1054x1153  2x2 labelled clip sheet (Baku contact sheet)
```

## Character — Wren, the village guide

Wren is a friendly, readable stylised villager, **1.762 m** tall including the
straw hat, standing in a relaxed **A-pose** and **facing +Z** (glTF). The
silhouette is built around a wide straw brim, a rounded head with a chestnut
bun and side locks, soft rolled sleeves, a flared apron skirt over the thighs,
mitten hands held clear of the hips, and bold cuffed boots.

- **Head:** a 12×7-segment low-poly ellipsoid with a flat front, ears, chestnut
  hair cap, a low bun at the back, two side locks and three fringe tufts under
  the brim; dark oval eyes with cream highlights, friendly brows tilted up at
  the outer ends, a button nose, terracotta blush ovals and a small warm smile.
- **Straw hat:** a lathed closed outline (15.6 cm crown radius at the base, 28.2 cm
  brim radius, drooping 2 cm from crown to rim), golden straw with a darker
  underside/rim, a terracotta ribbon band and a three-piece bow at the
  back-left. Top of the crown = 1.762 m.
- **Torso:** moss-green tunic with a cream hem trim, sloped shoulders and a
  cream standing collar over a skin neck; cream shirt sleeves with rolled cuffs
  at the elbows; bare forearms and mitten hands with thumbs.
- **Apron:** curved, 16 mm-thick bib (Spine) and flared skirt (Hips) that hug
  the elliptical torso, 7-column skirt; a cream patch pocket with a terracotta
  top trim and a five-petal daisy (cream petals, brass centre, two sprout-green
  leaves); two leather shoulder straps with brass buttons.
- **Waist:** leather belt (visible at the sides and back), a leather hip pouch
  on the right with a tan flap and brass stud.
- **Legs/boots:** warm timber trousers with knee caps tucked into dark boots
  with tan cuffs, rounded toe boxes, heel quarters and flat sole slabs whose
  undersides sit exactly on y = 0.

All geometry is generated from constants in `villager.mjs` using local
procedural helpers: flat n-gon loft prisms, elliptical/faceted ellipsoids,
tapered oriented tubes, oriented boxes, a closed surface of revolution for the
hat, and thin curved apron panels. Every triangle owns its vertices and one
hard face normal (flat shading).

### Palette and materials

18 named Principled materials, in this order (base colours are stored as linear
`baseColorFactor`; hex below is the sRGB source). Palette ties into the café,
tree and homestead assets: warm timber browns, moss green, oat cream, terracotta,
straw gold and a little brass.

| # | Material | sRGB | Tris | Used for |
| --- | --- | --- | ---: | --- |
| 1 | `VillagerSkin` | `#EDBE96` | 620 | head, ears, neck, nose, forearms, hands, thumbs |
| 2 | `VillagerBlush` | `#E07A62` | 96 | cheek ovals |
| 3 | `VillagerHair` | `#6B4226` | 332 | hair cap, bun, side locks, fringe, brows |
| 4 | `VillagerEye` | `#2E2118` | 128 | eyes |
| 5 | `VillagerEyeShine` | `#FFF6E4` | 48 | eye highlights |
| 6 | `VillagerMouth` | `#9C5B45` | 32 | smile |
| 7 | `VillagerStraw` | `#E3B75C` | 84 | hat crown and brim top |
| 8 | `VillagerStrawShade` | `#C4923F` | 60 | hat rim and underside |
| 9 | `VillagerCream` | `#F1E4C8` | 250 | shirt sleeves/cuffs, collar, tunic hem trim, pocket, daisy petals |
| 10 | `VillagerTunic` | `#5F7A3F` | 276 | tunic body, shoulder caps |
| 11 | `VillagerApron` | `#EAD9B4` | 136 | apron bib and skirt |
| 12 | `VillagerTrousers` | `#6B4A33` | 264 | pelvis, thighs, knees, shins |
| 13 | `VillagerLeather` | `#5A3D2A` | 96 | belt, pouch body, apron straps |
| 14 | `VillagerBoots` | `#4A3222` | 312 | boot shafts, toes, heels, soles |
| 15 | `VillagerBootCuff` | `#9A6B3F` | 68 | boot cuffs, pouch flap |
| 16 | `VillagerTerracotta` | `#C25B36` | 136 | hat ribbon and bow, pocket trim |
| 17 | `VillagerBrass` | `#D2A24C` | 96 | strap buttons, pouch stud, daisy centre (metallic 0.35) |
| 18 | `VillagerSprout` | `#7BA64B` | 20 | daisy leaves |
| | **Total** | | **3,054** | |

Metallic is 0 for every material except brass (0.35); roughness ranges from
0.2 (eye shine) to 0.84 (trousers/straw shade). All materials are
`doubleSided: true` (thin apron, leaves, brim underside) and have no textures,
extensions or emission. The colours and roughness/metallic values are asserted
against this palette in both the generator and `validate.mjs`.

## Rig and skinning

The GLB has **17 nodes**: armature `VillagerRig` (node 0), 15 joints (nodes
1–15), and the skinned mesh node `VillagerBody` (node 16). Skin `VillagerSkin`
lists joints in the order below (`JOINTS_0` = joint index 0–14); skeleton =
`Root`. The rest pose is pure translation, so each **inverse bind matrix is
T(−pivot)** (column-major; identity for Root).

| Joint | Index | Parent | Rest pivot (m) | Geometry |
| --- | ---: | --- | --- | --- |
| `Root` | 0 | armature | (0, 0, 0) | none — motion root at the ground |
| `Hips` | 1 | Root | (0, 0.92, 0) | pelvis, tunic hem, apron skirt, pocket, daisy, pouch, belt top |
| `Spine` | 2 | Hips | (0, 1.02, 0) | tunic waist, belt, apron bib, brass buttons |
| `Chest` | 3 | Spine | (0, 1.21, 0) | upper tunic, collar, neck, apron straps, shoulder caps |
| `Head` | 4 | Chest | (0, 1.46, 0.005) | head, face, ears, hair, hat, ribbon |
| `UpperArm.L` | 5 | Chest | (+0.222, 1.395, 0) | left shoulder cap, upper sleeve, rolled cuff |
| `Forearm.L` | 6 | UpperArm.L | (+0.293, 1.16, 0.013) | left elbow, forearm, mitten hand, thumb |
| `UpperArm.R` | 7 | Chest | (−0.222, 1.395, 0) | right shoulder cap, upper sleeve, rolled cuff |
| `Forearm.R` | 8 | UpperArm.R | (−0.293, 1.16, 0.013) | right elbow, forearm, mitten hand, thumb |
| `Thigh.L` | 9 | Hips | (+0.10, 0.90, 0) | left thigh (trousers) |
| `Shin.L` | 10 | Thigh.L | (+0.10, 0.50, 0) | left knee, shin |
| `Foot.L` | 11 | Shin.L | (+0.10, 0.10, 0) | left boot cuff/shaft, toe, heel, sole |
| `Thigh.R` | 12 | Hips | (−0.10, 0.90, 0) | right thigh (trousers) |
| `Shin.R` | 13 | Thigh.R | (−0.10, 0.50, 0) | right knee, shin |
| `Foot.R` | 14 | Shin.R | (−0.10, 0.10, 0) | right boot cuff/shaft, toe, heel, sole |

Left is +X (the character faces +Z, so its left hand is on the +X side).

**Why skinned rather than rigid node-animated parts:** a single skinned mesh on a
small humanoid skeleton is exactly the proven `sprout.mjs` pattern, so
`Scene.prefab(bytes)` + `Animation.clip({ glb, animation })`, the client's
`Scene.turn(yaw)` and Baku's glTF importer all behave as they already do for the
sprout avatar. One mesh keeps draw setup simple, and the skeleton gives real
humanoid motion (counter-rotating torso, independently bending knees/elbows,
head nods) without splitting the character into dozens of nodes.

**Weights:** hard, per-face: every vertex is `[1, 0, 0, 0]` on one joint. The
head/hat/face/hair are rigid on `Head`; the hands and thumbs are rigid on the
forearm joints (there are no separate wrist/hand joints, which keeps the rig at
15 joints); the apron bib follows `Spine` and the skirt/pocket/daisy follow
`Hips`. Limb segments overlap at rounded joint pieces (shoulder caps, elbow and
knee spheres, boot cuffs) so bends do not open gaps. `Root` carries no vertices;
all 14 other joints carry geometry.

`JOINTS_0` is UNSIGNED_BYTE VEC4 and `WEIGHTS_0` is FLOAT VEC4. The mesh has
exactly `POSITION`, `NORMAL`, `JOINTS_0`, `WEIGHTS_0` — no UVs, tangents,
vertex colours, morph targets or LODs.

**Axis conventions:** metres; +Y up; front = **+Z** (baked in world space, the
mesh node has an identity transform, so the client rotates the instance exactly
as it does for sprout). In Baku's Blender space that is −Y, which is where the
importer lands the front; the preview camera therefore sits at +X / −Y (a
front-left three-quarter view). Rest pose: relaxed A-pose, arms about 17° out
from vertical, elbows slightly bent, legs straight, soles flat on y = 0.

## Clips

All clips use LINEAR samplers, start at t = 0 with strictly increasing key
times, and share one input (time) accessor per clip. Rotation values are
quaternions from Euler degrees in the order `Z * Y * X` (X = pitch, Y = yaw,
Z = roll); translation tracks store absolute node translations; scale is a
factor. Loop clips (`Idle`, `Walk`, `Run`) have identical first/last keys on
every channel and **no Root translation** (in-place; the client moves the NPC
and the hips bob on `Hips`). `Jump` and `Use` start and end on the exact rest
pose and are safe to re-trigger.

| Clip | Duration | Playback | Keys | Channels | Root motion | First / last |
| --- | ---: | --- | ---: | ---: | --- | --- |
| `Idle` | 2.0 s | loop | 5 | 10 | none — `Hips` translation ±1.2 cm + rotation; `Chest` scale breathing | identical keys |
| `Walk` | 1.0 s | loop | 9 | 15 | none — `Hips` bob −3.0…+2.4 cm, lateral ±1.4 cm | identical keys |
| `Run` | 0.7 s | loop | 9 | 15 | none — `Hips` bob −6.4…+6.0 cm, lateral ±1 cm | identical keys |
| `Jump` | 0.5 s | one-shot | 9 | 18 | **Root Y +0.44 m** at t = 0.23 s; Root pitch and squash/stretch scale | rest pose at both ends |
| `Use` | 0.6 s | one-shot | 8 | 14 | none — `Hips` Y 0…−1.7 cm; bow + wave | rest pose at both ends |

Motion summaries:

- **Idle (2.0 s):** relaxed breathing — chest scale rises to (1.006, 1.018,
  1.006) and spine/chest arch back slightly at 1.0 s; a gentle left/right weight
  shift (hips ±1.2 cm with ±1° roll and ±1.8° twist), head sway/tilt and small
  arm/forearm movement. Boot soles stay within 4 mm of the ground over the cycle.
- **Walk (1.0 s):** in-place walk with heel-strike at 0 and 0.5 s. Thighs swing
  −22° (forward) to +19° (back); knees flex to 52° in swing; feet roll from
  heel-strike (toes up) to toe-off (heel up); upper arms swing ±18° in
  opposition with forearms bent 11–24°; pelvis/chest counter-twist (hips −5° to
  +5°, chest +4° to −4°), lateral weight shift, and a 5.4 cm hip bob that is
  lowest at contact and highest at push-off. The lowest boot-sole point over
  all keys is −0.009 m (no IK; a small stance-foot roll is expected).
- **Run (0.7 s):** same phase structure at a 0.7 s cycle, with thighs −48° to
  +32°, knees to 100°, feet rolling to a 50° toe push-off and a flight phase
  (lowest sole 0.14 m above ground at the two flight keys while the other foot
  is tucked high behind). Arms are bent (upper arms +38° to −42°, forearms −68°
  to −88° with ±6° abduction). A 14° forward lean comes from Hips +4°, Spine
  +6° and Chest +4°, with the head counter-rotated −11° to look ahead; the
  lowest boot-sole point over the cycle is 0.000 m. (The lean is deliberately
  not placed on Root: pitching the whole body about the origin would push the
  leading boot below ground without IK.)
- **Jump (0.5 s):** key times 0, 0.08, 0.15, 0.23, 0.31, 0.37, 0.42, 0.465,
  0.5 s. Crouch (Hips −0.116 m, knees 68°, arms back), launch (root +0.10 m,
  arms thrown overhead, stretch scale), apex (**root +0.44 m** at 0.23 s,
  knees 58°, arms overhead, slight fade-back), descent (arms out, legs reaching
  down), landing squash at 0.42 s (Hips −0.136 m, knees 76°, arms forward,
  scale 1.03/0.96/1.03) and settle to rest. Root translation: `[0, 0, 0] →
  [0, 0, 0] → [0, 0.10, 0] → [0, 0.44, 0] → [0, 0.24, 0] → [0, 0.02, 0] → [0, 0, 0]
  → [0, 0, 0] → [0, 0, 0]` m. Root pitch 5°/−4°/−2°/2°/4°/9°/4°/0°; Root scale
  1 → (1.05, 0.93, 1.05) → (0.95, 1.09, 0.95) → (0.97, 1.05, 0.97) → 1 → 1 →
  (1.03, 0.96, 1.03) → (1.01, 0.98, 1.01) → 1. Apex boot clearance is 0.533 m
  (0.44 m root lift plus leg tuck).
- **Use (0.6 s):** a friendly greeting from the guide. A small forward bow
  (Spine +12°, Chest +9°, knees to 24° with feet kept flat by counter-rotating
  the ankles, Hips dipping 1.7 cm) while the right arm lifts out to the side
  and the forearm folds up, waving between two extremes — FK hand centre about
  (−0.578, 1.571, 0.326) m at 0.27 s and (−0.33, 1.62, 0.32) m at 0.36 s,
  horizontally 0.46–0.67 m from the head/hat axis (clear of the 0.282 m brim) —
  with a head nod and tilt. The left arm stays relaxed; everything returns to
  the rest pose at 0.6 s.

### Pose sanity (forward kinematics)

`villager.mjs` evaluates FK for **every key of every clip** (including Root and
Hips transforms and the Jump scale) and checks the lowest boot-sole slab corner
plus hand/head positions. Observed values:

| Check | Measured | Rule |
| --- | --- | --- |
| Idle lowest / highest-lowest sole | −0.004 m / +0.000 m | within −0.008 / +0.012 m |
| Use lowest sole | −0.003 m | ≥ −0.012 m |
| Walk lowest sole over cycle | −0.009 m | ≥ −0.03 m |
| Run lowest sole over cycle | 0.000 m | ≥ −0.03 m |
| Jump apex lowest sole (root +0.44 m) | 0.533 m | ≥ 0.44 m |
| Jump start / end sole | 0.000 m / 0.000 m | within ±0.002 m |
| Use wave hand at 0.27 s / 0.36 s | (−0.578, 1.571, 0.326) / (−0.33, 1.62, 0.32) m | y > 1.45 m, radius from head axis > 0.332 m, z > 0.2 m |
| Jump apex left-hand centre | (0.147, 2.434, 0.138) m | y ≥ 1.75 m (arms raised) |
| Rest-pose left-hand centre x | 0.345 m | ≥ 0.30 m (clear of the hips) |

`validate.mjs` additionally checks baked orientation from the geometry itself:
eye material primitives lie at z = 0.109…0.143 m (front of the head), the apron
spans z = 0.060…0.215 m (entirely +Z), boot toes reach z = +0.195 m versus heels
at z = −0.095 m, and hair spans z = −0.215…+0.138 m (back bun to front fringe).

## Measured dimensions and budgets

Measured by `validate.mjs` from the on-disk GLB (`manifest.json` holds full
precision, material details, per-joint vertex counts, clip targets and bounds):

| Metric | Measured | Budget / expected |
| --- | --- | --- |
| File | `villager.glb`, **355,596 bytes (347.3 KB)** | 30 KB–500 KB ✅ |
| Dimensions W × H × D | **0.7691 × 1.7620 × 0.5448 m** | W 0.65–0.95, H 1.65–1.82, D 0.45–0.75 ✅ |
| Bounds | x −0.3845…+0.3845, y 0…1.7620, z −0.2724…+0.2724 | minY = 0.000; centre x/z = 0.000 / 0.000 ✅ |
| Triangles | **3,054** (18 primitives) | 900–4,000 ✅ |
| Vertices | **6,570** (flat-shaded; polygons own their vertices) | 1,500–12,000 ✅ |
| Materials | **18** | 6–18 ✅ |
| Joints | **15** (14 with geometry + motion-only Root) | 15 ✅ |
| Animations | **5** (`Idle`, `Walk`, `Run`, `Jump`, `Use`) | exactly those names ✅ |
| Accessors / bufferViews / nodes | 168 / 168 / 17 | one embedded buffer, all in bounds ✅ |
| Textures / images / UVs / morph targets | 0 / 0 / 0 / none | none ✅ |
| Extensions | none (`extensionsUsed` absent) | core glTF 2.0 ✅ |

Height is the straw-hat crown top (1.762 m); the head itself reaches 1.687 m.
Width is set by the mitten hands (±0.3845 m); depth by the 12-sided hat brim.
At the Jump apex the root lift (+0.44 m) and the 1.05 Y stretch put the hat
top at about 2.29 m; the apex hand centre reaches 2.434 m.

## Previews

| Preview | Size | Bytes | Baku luminance (mean / std / clipped) | Shows |
| --- | --- | ---: | --- | --- |
| [`previews/villager.png`](../../../gameweb/public/world-assets/villager/previews/villager.png) | 1024×768 | 754,219 | 0.680 / 0.155 / 0.10% | Hero: imported GLB holding **Idle at frame 10** (~0.42 s); preview-only path, daisies, shrubs, picket fence and terracotta planter |
| [`previews/villager-walk.png`](../../../gameweb/public/world-assets/villager/previews/villager-walk.png) | 512×512 | 262,293 | 0.697 / 0.133 / 0.05% | Walk, first key (heel-strike contact, opposite arm swing) |
| [`previews/villager-run.png`](../../../gameweb/public/world-assets/villager/previews/villager-run.png) | 512×512 | 261,916 | 0.695 / 0.132 / 0.08% | Run, first key (big stride, bent arms, forward lean) |
| [`previews/villager-jump.png`](../../../gameweb/public/world-assets/villager/previews/villager-jump.png) | 512×512 | 262,295 | 0.688 / 0.132 / 0.09% | Jump, frame 6 (≈0.25 s, apex, root +0.44 m, arms raised) |
| [`previews/villager-use.png`](../../../gameweb/public/world-assets/villager/previews/villager-use.png) | 512×512 | 262,866 | 0.689 / 0.134 / 0.14% | Use, frame 6 (≈0.25 s, bow + raised-hand wave) |
| [`previews/villager-clips.png`](../../../gameweb/public/world-assets/villager/previews/villager-clips.png) | 1054×1153 | 1,064,805 | 0.608 / 0.255 / 0.08% | 2×2 labelled sheet of the four clip stills (Baku `render.contact_sheet`, `--detail true`) |

All six images are non-blank per Baku's render reports (`is_blank: false`;
`std_luma` 0.132–0.255; `mean_luma` 0.608–0.697; `clipped_pct` ≤ 0.14%). The
hero is rendered with EEVEE at 48 samples through a 55 mm lens; clip stills use
40 samples and a 50 mm lens from a wider three-quarter camera so the Jump apex
fits. The hero framing places the hat top near 13% and the boot soles near 90%
of the image height, centred horizontally.

**Preview-only stage dressing** (built after import, never exported and never
present in the GLB; `Prev*` materials): grass ground plane, six flagstones
leading in from the lower right, four fence posts + two rails + fifteen
pickets, seeded grass tufts (up to 26, a few skipped near the path), seven daisies (cream/yellow/terracotta) with
stems and brass centres, three leafy shrubs, and a terracotta planter with six
broad leaves and a small flower. Lighting is the same warm gradient sky + key
sun + cool fill sun used by the sprout / homestead previews. The camera for the
hero sits at Blender `(1.42, −4.05, 1.66)` looking at `(0, 0, 0.97)`.

## Commands

`bash scripts/world-assets/villager/run.sh` performs the whole pipeline. The
individual steps, if run manually from the repo root:

```sh
export PATH="$HOME/.local/bin:$PATH"
export BAKU_RUNTIME_DIR=/tmp/creaton-baku-runtime
. ./bin/activate-hermit
VIL=scripts/world-assets/villager
PUB=gameweb/public/world-assets/villager
mkdir -p "$PUB/previews" /tmp/creaton-villager-build

# 1. deterministic GLB + generator self-check
node "$VIL/villager.mjs"
node "$VIL/villager.mjs" --check          # validate the existing GLB only

# 2. import + render in Baku (hero Idle + four clip stills)
ba --session creaton-villager-preview session.reset --width 1024 --height 768 --samples 32
ba --session creaton-villager-preview script "$PWD/$VIL/villager-preview.js" --root "$PWD" \
  --module_paths "$PWD/scripts/world-assets" --timeout_ms 900000 \
  --params "{\"outDir\":\"$PWD/$PUB\",\"previewDir\":\"$PWD/$PUB/previews\"}" \
  > /tmp/creaton-villager-build/preview.json

# 3. 2x2 clip sheet (tiles existing PNGs; no GPU)
ba --session creaton-villager-sheet render.contact_sheet \
  --path "$PUB/previews/villager-clips.png" \
  --images "[\"$PWD/$PUB/previews/villager-walk.png\",\"$PWD/$PUB/previews/villager-run.png\",\"$PWD/$PUB/previews/villager-jump.png\",\"$PWD/$PUB/previews/villager-use.png\"]" \
  --cols 2 --tile_width 512 --tile_height 512 --gutter 10 \
  --title "Wren the village guide — animation clips  |  Baku 0.7.5 / Blender 5.3 EEVEE" \
  --labels '["Walk 1.0 s loop","Run 0.7 s loop","Jump 0.5 s one-shot","Use 0.6 s one-shot"]' \
  --detail true > /tmp/creaton-villager-build/sheet.json
rm -f "$PUB/previews/"*.cells.json

# 4. validate + write manifest
node "$VIL/validate.mjs" --build-dir /tmp/creaton-villager-build

# 5. free only the sessions this run owns
ba --session creaton-villager-preview session.shutdown
ba --session creaton-villager-sheet session.shutdown
```

`--module_paths "$PWD/scripts/world-assets"` lets `villager-preview.js` import
the shared, unmodified spike helpers `../spike/lib/geo.js` and
`../spike/lib/stage.js` (Baku refuses imports that leave the script's own
directory unless their root is listed). No spike file is edited.
`villager.mjs` has no imports beyond Node built-ins.

`validate.mjs` can run standalone: `node
scripts/world-assets/villager/validate.mjs [--build-dir DIR]`. Without the Baku
reports it skips the preview cross-checks and luminance stats and warns for
each; all structural, budget, clip and PNG checks still run.

## Validation

There are three independent layers:

1. **Generator self-check — `villager.mjs`** re-parses the bytes it just wrote
   and verifies: GLB container/alignment; one embedded buffer; node count,
   names, hierarchy, rest translations; skin joints/skeleton; inverse bind
   matrices = T(−pivot); material names/counts/base colours/roughness/metallic/
   doubleSided and no texture/emission/extension fields; one mesh with exactly
   POSITION/NORMAL/JOINTS_0/WEIGHTS_0; POSITION min/max; unit normals and
   per-triangle normal/winding agreement; non-degenerate triangles; index
   ranges; hard weights `[1,0,0,0]`; joint use; bounds/budgets/centring/base at
   ground; clip names/order/durations/key counts/channel counts; strictly
   increasing key times from 0; unit quaternions; loop first/last equality;
   one-shot rest-pose endpoints; no loop root translation; Jump root peak 0.44 m;
   and that **every animation value equals the authored clip data**. It then
   runs the FK pose checks listed above. Any failure exits non-zero.

2. **Pack validator — `validate.mjs`** independently re-parses `villager.glb`
   from bytes and re-measures everything for the manifest: container/chunks,
   buffer/accessor bounds, palette, nodes/hierarchy, skin + inverse bind
   matrices, mesh attributes, hard weights, normals/winding, indices, bounds,
   budgets, base at ground, x/z centring, orientation evidence, clip names/
   durations/channels/keys/endpoints/root motion, and the authored channel
   targets. It cross-checks the Baku preview report (import status, armature,
   15 bones, mesh, 18 materials, five actions, frame ranges, rendered files/
   clips/sizes, four distinct clip stills) and every PNG (signature, chunk walk
   with CRC32, IHDR dimensions, IDAT/IEND, Baku luminance stats). It runs the
   Khronos glTF-Validator when the module is available and writes
   `manifest.json` only when every check passes.

3. **Khronos glTF-Validator** (npm `gltf-validator`, GPL-3.0) — run
   automatically by `validate.mjs` when installed, and also run manually on the
   final build. It rejects zero errors/warnings; the observed result is stored
   under `khronosValidator` in the manifest.

### Evidence from the final build

`node scripts/world-assets/villager/villager.mjs` (also the first step of
`run.sh`):

```
villager.glb — gameweb/public/world-assets/villager/villager.glb
  "Wren, the village guide" · 6570 vertices · 3054 triangles · 18 materials · 18 primitives · 15-joint skin · 347.3 KB
  bounds 0.769 × 1.762 × 0.545 m (W × H × D), minY 0.000, centre x/z 0.000/0.000
  joints: Root, Hips, Spine, Chest, Head, UpperArm.L, Forearm.L, UpperArm.R, Forearm.R, Thigh.L, Shin.L, Foot.L, Thigh.R, Shin.R, Foot.R
  Idle  2.000 s  loop      10 channels, 5 keys
  Walk  1.000 s  loop      15 channels, 9 keys
  Run   0.700 s  loop      15 channels, 9 keys
  Jump  0.500 s  one-shot  18 channels, 9 keys
  Use   0.600 s  one-shot  14 channels, 8 keys
  pose check: lowest boot sole — Idle -0.004 m, Walk -0.009 m, Run -0.000 m, Use -0.003 m, Jump apex 0.533 m (root lift 0.44 m)
  pose check: Use wave hand (-0.578, 1.571, 0.326) · Jump apex hand (0.147, 2.434, 0.138) · rest hand x 0.345
  validation: 0 errors
```

`bash scripts/world-assets/villager/run.sh` (final validation table):

```
Villager pack — validation
  repo:      /Volumes/ExternalSSD/Applications/creabuzz
  Baku:      0.7.5
  Node:      v24.15.0
  reports:   preview.json, sheet.json from /tmp/creaton-villager-build

  ASSET      FILE           W x H x D (m)           MIN Y   CENTRE X/Z   TRIS  VERTS  MATS  JOINTS      BYTES
  villager   villager.glb   0.769 x 1.762 x 0.545   0.000  0.000/0.000   3054   6570    18      15   347.3 KB

  CLIPS    DURATION  PLAYBACK CHANNELS  KEYS  ROOT MOTION
  Idle      2.000 s  loop           10     5  none (in-place)
  Walk      1.000 s  loop           15     9  none (in-place)
  Run       0.700 s  loop           15     9  none (in-place)
  Jump      0.500 s  once           18     9  translation peak +0.44 m
  Use       0.600 s  once           14     8  none (in-place)

  joints: Root, Hips, Spine, Chest, Head, UpperArm.L, Forearm.L, UpperArm.R, Forearm.R, Thigh.L, Shin.L, Foot.L, Thigh.R, Shin.R, Foot.R
  weighted vertices: Hips, Spine, Chest, Head, UpperArm.L, Forearm.L, UpperArm.R, Forearm.R, Thigh.L, Shin.L, Foot.L, Thigh.R, Shin.R, Foot.R (Root has no geometry)

  PREVIEW                          SIZE             BYTES  LUMINANCE (mean / std / clipped%)
  previews/villager.png            1024x768      736.5 KB  0.680 / 0.155 / 0.10%
  previews/villager-walk.png       512x512       256.1 KB  0.697 / 0.133 / 0.05%
  previews/villager-run.png        512x512       255.8 KB  0.695 / 0.132 / 0.08%
  previews/villager-jump.png       512x512       256.1 KB  0.688 / 0.132 / 0.09%
  previews/villager-use.png        512x512       256.7 KB  0.689 / 0.134 / 0.14%
  previews/villager-clips.png      1054x1153    1039.8 KB  0.608 / 0.255 / 0.08%

  Baku import: armature VillagerRig (15 bones) + mesh VillagerBody; actions [Idle, Jump, Run, Use, Walk]; fps 24
  Baku bones: Root, Hips, Spine, Chest, Head, UpperArm.L, Forearm.L, UpperArm.R, Forearm.R, Thigh.L, Shin.L, Foot.L, Thigh.R, Shin.R, Foot.R
  Khronos glTF-Validator 2.0.0-dev.3.10: errors=0 warnings=0 infos=0 hints=0

OK — 1 GLB (3054 triangles, 6570 vertices, 18 materials, 15 joints, 347.3 KB), 5 clips, 6 previews.
manifest: gameweb/public/world-assets/villager/manifest.json
```

Baku's raw luminance values are floating point; the CLI formats them to three
decimals (mean/std) and two decimals (clipped %). `manifest.json` stores the
3-decimal luminance and the raw `clippedPct` from the Baku report.

**Baku import check** (`villager-preview.js`): the glTF importer reports
`FINISHED`, armature `VillagerRig` with exactly the 15 authored bones in order,
mesh object `VillagerBody` with the 18 `Villager*` materials in palette order,
and actions `Idle, Jump, Run, Use, Walk`. At Baku's 24 fps the action frame
ranges are Idle `[0, 48]` (2.0 s), Walk `[0, 24]` (1.0 s), Run `[0, 16.8]`
(0.7 s), Jump `[0, 12]` (0.5 s), Use `[0, 14.4]` (0.6 s), matching the glTF
durations. The preview then renders Idle at frame 10 (0.42 s), Walk/Run at
frame 0, Jump at frame 6 (0.25 s) and Use at frame 6 (0.25 s).

**Khronos glTF-Validator 2.0.0-dev.3.10** (npm `gltf-validator`, run by
`validate.mjs` and manually):

```
villager.glb: errors=0 warnings=0 infos=0 hints=0
validator 2.0.0-dev.3.10 | animationCount 5 | materialCount 18 | drawCallCount 18 | totalVertexCount 6570 | totalTriangleCount 3054
```

`gltf-validator` reports 0 errors, 0 warnings, 0 infos and 0 hints, including
the skin and all five animations. It is **not required** by `run.sh`; install
it once and `validate.mjs` picks it up (or point `GLTF_VALIDATOR_MODULE` at it):

```sh
mkdir -p /tmp/gltf-validator && cd /tmp/gltf-validator
npm init -y >/dev/null && npm install gltf-validator >/dev/null
cd - >/dev/null
node scripts/world-assets/villager/validate.mjs --build-dir /tmp/creaton-villager-build
# → Khronos glTF-Validator 2.0.0-dev.3.10: errors=0 warnings=0 infos=0 hints=0
```

Without the module, `validate.mjs` prints a warning and records
`khronosValidator.available: false`; all other checks still run.

**Reproducibility:** `run.sh` was run twice on the final build and the SHA-256
hashes of the GLB, manifest and all six PNGs matched byte-for-byte:

```
0022ef253433c87ba022bf33fb52ac9d9bf8c727f4cf3267f89f49910afbc2fe  villager.glb
85b98a762a396df7aa38a1115fe9b52ecbc92e83d302d20127627c5254646662  manifest.json
ca559767f3ea1f095324dcbe375b723df619ee8b7206e2e6e08e63cf8807651a  previews/villager-clips.png
ca3976ff218a6e8877a7fe8fc0c09641192dc259babd0e3ee9590b7d4b3f736a  previews/villager-jump.png
88537f5c361175928164534382a23483772fcbb78dcee95cb38c88adf026a9e1  previews/villager-run.png
a10863e519954a0ac24ae373e580fec639716dc7d1eb86f5136785b3f3c25383  previews/villager-use.png
e86996e3092abd1cfb347e92418864ee35d7df9b9c2a8a8f3b6f3f4206c7e675  previews/villager-walk.png
a702ba1f2eabe7726775e962b1e938d27b1c89a74eb51d48e2dd914bce206867  previews/villager.png
```

After the runs, `ba session.list` showed no `creaton-villager-*` sessions —
`run.sh`'s `EXIT` trap closes only its own two.

### Optional extra validation

The Khronos validator is described above. A direct One Game client load
(`Scene.prefab` + `Animation.clip`) was **not** run as part of this pack's
checks because the `one/game` runtime is not installed in this checkout; the
compatibility evidence is the sprout-identical node/skin/clip structure, core
glTF 2.0 with no extensions, Khronos 0/0/0/0 and the successful Baku glTF
import with the expected armature, bones and actions. The `sprout.glb` loader
code path in `gameweb/src/features/lab/` was read (not modified) to confirm the
`Scene.prefab(bytes)` + `Animation.clip({ glb: bytes, animation: "<name>" })`
contract and the clip names.

## Deviations and caveats

- **Hands have no dedicated joints.** The rig has 15 joints including the motion
  `Root`; the hand/thumb geometry is weighted to `Forearm.L/R`. This stays within
  the 9–15 joint target and keeps the wave readable via the forearm.
- **18 materials** is the top of the 6–18 budget; all are used and each is one
  primitive (18 draw calls in the validator's estimate). Merging similar colours
  would reduce material count but works against the palette readability.
- **Run's forward lean is in Hips + Spine + Chest (4° + 6° + 4° = 14°), not
  Root**, to keep the boots on the ground without IK. Idle/Walk/Run have small
  residual boot-sole deviations (−0.004 m / −0.009 m / 0.000 m) by design; Jump
  and Use are tuned to 0.000 / −0.003 m. There is no foot IK or foot-lock; this
  is a stylised FK cycle.
- **Extra previews:** the brief asked for `previews/villager.png`; this pack also
  ships four 512×512 clip stills and a 2×2 labelled clip sheet so the five clips
  are visible as evidence. They are validated like the hero.
- **Contact-sheet sidecar:** Baku writes `villager-clips.cells.json` next to the
  sheet; `run.sh` removes it, and the validator warns if any unexpected file is
  left in the public folder.
- **Khronos validator is optional in `run.sh`** (module discovered at runtime);
  when absent, that one check is skipped with a warning and the manifest records
  it as unavailable.
- **Preview-only dressing** (path, flowers, fence, shrubs, planter) is never
  exported; the GLB has only the 18 `Villager*` materials.
- **Baku Blender coordinates:** the preview script imports the unmodified spike
  helpers and therefore works in Blender's Z-up/−Y-front space; the GLB itself
  is +Y-up/+Z-front. No conversion node or rotation is baked into the GLB.
- **Flat-shaded vertex count** (6,570 for 3,054 triangles) is higher than a
  smooth-shaded mesh would be because every polygon owns its vertices and every
  triangle is flat. File size remains 347.3 KB (well under 500 KB).
- **Determinism:** the generator writes fixed data with no timestamps; the
  preview's dressing uses seeded PRNGs. Two full runs produced identical bytes
  for the GLB, manifest and all PNGs (see hashes above).

## Cleanup

```sh
# stop any sessions this pack still owns (safe if already closed)
for s in preview sheet; do ba --session "creaton-villager-$s" session.shutdown; done
# remove temp build reports / validator scratch (not in git)
rm -rf /tmp/creaton-villager-build /tmp/gltf-validator-villager
# optional: remove the shared Baku runtime cache (affects the spike/homestead too)
# rm -rf /tmp/creaton-baku-runtime
```

## License / attribution

- **Asset:** original procedural work created for Creaton (December 2026),
  generated by `scripts/world-assets/villager/villager.mjs` (Node.js) and
  rendered by `villager-preview.js` (Baku / Psychoscript). No third-party art
  assets, textures, fonts, models or reference rigs. Free to use within the
  Creaton project.
- **Baku** 0.7.5: GPL-3.0-or-later, © Anomaly; <https://github.com/anomalyco/baku>.
  Build-time tool only; not linked into the generated assets.
- **Blender** 5.3.0: GPL-3.0-or-later, © Blender Foundation; bundled inside Baku
  and used at build time only. Not distributed with these assets.
- **Khronos glTF-Validator** 2.0.0-dev.3.10 (npm `gltf-validator`): Apache-2.0,
  build-time validation only.
- Only `scripts/world-assets/villager/**` and
  `gameweb/public/world-assets/villager/**` were created for this pack. No
  spike/homestead files, app source, host/services code or other READMEs were
  modified, and nothing was committed.
