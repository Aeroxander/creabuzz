# HM-inspired chibi characters — Rowan, Wren, Pip, Bram & Tilly

Five original, procedural, **skinned low-poly chibi characters** for the
Harvest Moon-inspired Creaton world (branch `gameframework`): the player
**farmer** plus four villagers with distinct outfits, silhouettes and palettes.

| | Character | Role | Look |
| --- | --- | --- | --- |
| ![Rowan](../../../gameweb/public/world-assets/hm/previews/characters/farmer.png) | **Rowan** (`farmer.glb`) | Player farmer | Wide straw hat with scarlet band + bow, chestnut hair, cream shirt, denim-blue bib overalls, red neckerchief, chunky work boots |
| ![Wren](../../../gameweb/public/world-assets/hm/previews/characters/wren.png) | **Wren** (`wren.glb`) | Village guide | Green A-line dress + cream pinafore apron, one thick side braid, daisy straw hat, buttoned ankle boots |
| ![Pip](../../../gameweb/public/world-assets/hm/previews/characters/pip.png) | **Pip** (`pip.glb`) | Village merchant | Red newsboy cap, ginger moustache + freckles, teal apron with cream pocket + wooden spoon, round belly, coin pouch |
| ![Bram](../../../gameweb/public/world-assets/hm/previews/characters/bram.png) | **Bram** (`bram.glb`) | Village elder / mayor | Olive flat cap, full white beard, mustard waistcoat with watch chain + red rosette, tall cuffed boots |
| ![Tilly](../../../gameweb/public/world-assets/hm/previews/characters/tilly.png) | **Tilly** (`tilly.glb`) | Village gardener | Straw sun hat with a big sunflower, copper twin braids, yellow blouse, moss-green overalls, brown canvas waist apron with carrot + trowel |

All five share **one 15-joint humanoid rig and the same five clips** — `Idle`,
`Walk`, `Run`, `Jump`, `Use` — so they load through the exact same contract as
the existing `sprout.glb` / `villager.glb`:

```ts
const bytes = await (await fetch('/world-assets/hm/characters/farmer.glb')).arrayBuffer();
const prefab = Scene.prefab(bytes);
const idle = Animation.clip({ glb: bytes, animation: 'Idle' });
// Animation.clip({ glb: bytes, animation: 'Walk' | 'Run' | 'Jump' | 'Use' })

// Variants: fetch another GLB instead.
// /world-assets/hm/characters/wren.glb    Wren, the village guide
// /world-assets/hm/characters/pip.glb     Pip, the village merchant
// /world-assets/hm/characters/bram.glb    Bram, the village elder
// /world-assets/hm/characters/tilly.glb   Tilly, the village gardener
```

The pipeline is **Node 24 generator (procedural glTF 2.0) → Baku/Psychoscript
previews → flat-emission palette diagnostics → Node validator + Khronos
glTF-Validator → manifest**. Nothing is downloaded or imported from third-party
art; there are no textures, UVs, normal maps, fonts or morph targets.

Style: **ultra-chibi proportions** (the bare head sphere is roughly 35–36% of
total height after the 2026-12-29 pass; the head-weighted silhouette including
hair, hats and braids is 51–67%), big expressive eyes with two highlights,
blush, freckles where they fit, simple mitten hands,
saturated earthy HM palette, and wide readable silhouettes that still read from
a 12 m third-person camera.

### Ultra-chibi proportions (2026-12-29)

The first cast read as chibi-ish but still tall at the 12 m camera. The
generator now folds every authored design through `CHIBI_PROPORTIONS` in
`characters.mjs` after the outfit geometry is built: everything skinned to the
`Head` joint (head, face, hair, hats, braids, flowers) scales **1.2× about the
neck pivot**, while the whole body scales **0.84×** uniformly. The rig offsets
are recomputed to match, the five clips are rebuilt on the new rest pose, and
the independent validator applies the same `chibiRig()` transform (a pure
function shared with the generator) before checking rest nodes and inverse bind
matrices. The 15-joint names, five clip names/durations, faces +Z and grounded
soles are unchanged. The Use wave guard now measures a raised hand against the
shorter chibi shoulder line (5 cm instead of 10 cm); the hand still clears the
headwear. Previews and manifest were regenerated; total height dropped ~2–3 cm
on every character while head width grew ~20%, so the silhouette reads rounder
and more storybook-like. Measured from the GLB weights, the Head-weighted
geometry (head, hair, hats, braids, flowers) rose from 41–55% of total height
before the pass to 51–67% after (farmer 42.1% → 51.7%, Wren 54.6% → 66.9%, Pip
41.2% → 50.8%, Bram 53.8% → 66.8%, Tilly 53.5% → 65.5%).

### Style-profile seam and the Alderwick recut (2026-12-30)

The proportion fold is now a **backwards-compatible style seam**: `chibiRig(rig,
proportions)` accepts a profile, and `buildCharacter(id, { profile })` in
`hm-characters.mjs` accepts a profile with its own proportions, per-character
budgets/wave clearance, generator string and proportion-range checks. With no
profile it uses `HM_PROFILE` exactly as before — every HM GLB, preview framing
and default clip remains untouched. `lib/clips.mjs` has an opt-in
`exactGrounding` solve for profiles whose longer legs expose the Jump Root
scale/rotation assumption, and `preview.js` accepts an optional `heroView`
camera for taller casts.

Alderwick's own recut lives in `scripts/world-assets/alderwick-characters/`
(`bodyScale 1.26`, `headScale 1.03`; heights 1.52–1.62 m; same five original
designs, palettes, 15-joint rig and five clips). It writes only to
`gameweb/public/world-assets/alderwick/`; the HM pack, manifest and previews here
are not modified. Add a new style by passing another profile from a separate
pack module rather than editing `CHIBI_PROPORTIONS`.

## Quick start

Prerequisites: macOS Apple Silicon (Baku also supports Linux x86_64 and Windows
x64), Node 24 (the repo Hermit environment provides it), and Baku 0.7.5 for the
optional previews (the GLBs themselves only need Node).

```sh
# one-time: install Baku 0.7.5 (from the official README)
curl -fsSL https://anoma.ly/release/baku/cli/stable/install | sh
export PATH="$HOME/.local/bin:$PATH"

# rebuild everything: 5 GLBs + self-checks, previews, validator, manifest
bash scripts/world-assets/hm-characters/run.sh

# or just generate + self-check (no Baku needed)
node scripts/world-assets/hm-characters/hm-characters.mjs --character all
node scripts/world-assets/hm-characters/hm-characters.mjs --character farmer
node scripts/world-assets/hm-characters/hm-characters.mjs --check          # rebuild in memory, compare bytes

# independent validation + manifest only (no renders)
node scripts/world-assets/hm-characters/validate.mjs
```

`run.sh` exits non-zero if any generator self-check, preview, contact sheet,
validator or Khronos check fails, and makes the public outputs world-readable.
It only resets/closes its own Baku sessions (`hm-characters-hero`,
`hm-characters-views`, `hm-characters-sheet`).

Environment overrides:

| Variable | Default | Purpose |
| --- | --- | --- |
| `BAKU_RUNTIME_DIR` | `/tmp/hm-characters-runtime` | Baku daemon/session/shader-cache root |
| `BAKU_HM_BUILD_DIR` | `/tmp/hm-characters-build` | JSON reports + studio tiles from Baku |
| `BAKU_SESSION_PREFIX` | `hm-characters` | Session-name prefix for hero/views/sheet sessions |
| `GLTF_VALIDATOR_MODULE` | unset | Optional path to the npm `gltf-validator` module (auto-detected in `/tmp/gltf-validator/node_modules/gltf-validator` and `node_modules`) |

## Files

```
scripts/world-assets/hm-characters/
  hm-characters.mjs     Node 24 generator: geometry → skinned GLB + built-in self-check.
                        (--character farmer|wren|pip|bram|tilly|all, --check, --out P)
  characters.mjs        source metadata: names, roles, descriptions, sRGB palettes, rig
                        proportions, budgets, clip contract, joint names, license note
  lib/mesh.mjs          flat-shaded primitives (faces, lofts, revolve, tubes, ellipsoids,
                        prisms, cloth panels, decals, arc ribbons, straps)
  lib/design.mjs        shared chibi parts: superellipse head + face decals, hair tufts,
                        straw hat / newsboy cap / flat cap, torso shape, arms, legs, boots,
                        daisies, bows, leaves, buttons, collars
  lib/clips.mjs         shared Idle/Walk/Run/Jump/Use performance, FK, auto-grounding,
                        sub-key pose sampling
  designs/farmer.mjs    Rowan — overalls, kerchief, leaf-emblem pocket, work boots
  designs/wren.mjs      Wren — dress, pinafore apron, side braid, daisy hat, ankle boots
  designs/pip.mjs       Pip — newsboy cap, moustache, open smile, apron, spoon, coin pouch
  designs/bram.mjs      Bram — flat cap, beard, waistcoat, V-neck, watch chain, rosette
  designs/tilly.mjs     Tilly — sunflower sun hat, twin braids, waist apron, carrot, trowel
  preview.js            Baku preview: garden hero (+ farmer clip stills), stage dressing
  views.js              Baku preview: studio turnaround tiles (front/threeq/side/back)
  diagnose.js           Baku dev tool: flat-emission front/threeq/back/side renders for
                        palette-exact placement checks ("checking without eyes")
  validate.mjs          independent byte-level validator + repeatability + Khronos +
                        preview checks + manifest writer
  run.sh                one-command rebuild (GLBs, previews, sheets, validation, manifest)
  README.md             this file

gameweb/public/world-assets/hm/characters/
  farmer.glb  wren.glb  pip.glb  bram.glb  tilly.glb  manifest.json

gameweb/public/world-assets/hm/previews/characters/
  farmer.png  wren.png  pip.png  bram.png  tilly.png                1024x768 garden heroes
  farmer-turnaround.png  wren-turnaround.png  pip-turnaround.png
  bram-turnaround.png  tilly-turnaround.png                        4-up studio turnarounds
  farmer-walk.png  farmer-run.png  farmer-jump.png  farmer-use.png 512x512 clip stills
  farmer-clips.png                                                 labelled 2x2 clip sheet
```

## Technical contract

| Property | Value |
| --- | --- |
| Format | glTF 2.0 binary (`.glb`), one embedded buffer, JSON + BIN chunks |
| Skinned | yes — one skinned mesh per file, 15 joints, inverse bind matrices |
| Rig | `Root` → `Hips` → `Spine` → `Chest` → `Head`; `Chest` → `UpperArm.L/R` → `Forearm.L/R`; `Hips` → `Thigh.L/R` → `Shin.L/R` → `Foot.L/R` |
| Node names | `<Name>Rig` (armature), 15 joint nodes (`Root`, `Hips`, … as above), `<Name>Body` (mesh node), mesh `<Name>`, skin `<Name>Skin`, scene `<Name>Scene` |
| Weights | hard weights `[1, 0, 0, 0]`, one joint per vertex (flat-shaded low-poly) |
| Faces | **+Z** (face, hat, bib, toes point +Z); +X is the character's left |
| Up / units | +Y / metres |
| Ground | boot soles at exactly `y = 0` |
| Root | `Root` joint at the origin `(0, 0, 0)` |
| Clips | `Idle` 2.0 s loop, `Walk` 1.0 s loop, `Run` 0.7 s loop, `Jump` 0.5 s one-shot, `Use` 0.6 s one-shot — in that order |
| Root motion | loops are in-place (no `Root` translation); `Jump` lifts `Root` Y to **+0.44 m** at its apex (same as sprout/villager); `Use` is in place |
| Loop/one-shot endpoints | loops start and end on identical keys; one-shots start and end on the rest pose |
| Materials | Principled `baseColorFactor` only (sRGB palette converted to linear), double-sided, matte roughness, 0.35 metallic on brass; no textures/extensions |
| Load path | `Scene.prefab(bytes)` + `Animation.clip({ glb, animation })` |

Joint names are identical to the villager/sprout contract, so existing code that
drives those rigs drops in unchanged. Node names differ per character
(`FarmerRig`/`FarmerBody`, …) so several characters can be loaded side by side
without name collisions.

### How the clips are built

Torso, arm and head key data is the friendly performance template from this
repo's older villager generator, adapted for the chibi cast; the walk/run/jump
leg cycles are authored fresh for the short legs. Every key is then
**auto-grounded**: the generator runs forward kinematics over the eight boot-sole
corners with the hips at rest height and resolves each key's `Hips` Y offset so
the lowest sole lands exactly on that key's target (0 for planted keys, a small
lift for walk bounce, 2–7 cm for the run push-off, the root lift plus a tuck for
the jump). That keeps feet planted in Idle/Use, gives Walk a ~2 cm bob and Run
its flight without any IK.

| Clip | Duration | Keys | Channels | Notes |
| --- | --- | --- | --- | --- |
| `Idle` | 2.0 s loop | 5 | 16 | breathing (Chest scale + spine arch), gentle weight shift, small arm/head sway; knees slightly relaxed; both soles planted |
| `Walk` | 1.0 s loop | 9 | 15 | in-place walk: alternating leg/arm swings, hip twist, heel/toe roll, 2 cm bounce target, 1.4 cm sway |
| `Run` | 0.7 s loop | 9 | 15 | in-place run: bigger stride, bent-arm swing, forward lean, flight lift up to 7 cm |
| `Jump` | 0.5 s one-shot | 9 | 18 | crouch → launch → tuck at apex (Root +0.44 m) → stretch/squash → land and settle |
| `Use` | 0.6 s one-shot | 8 | 14 | friendly bow + raised right-hand wave; wave hand stays below/outside the headwear |

## Characters

| ID | File | Name | Role | Height | Triangles | Vertices | Bytes | Materials |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `farmer` | `farmer.glb` | Rowan | Player farmer | 1.315 m | 6,608 | 13,942 | 710,976 | 25 |
| `wren` | `wren.glb` | Wren | Village guide | 1.288 m | 8,334 | 17,768 | 891,732 | 27 |
| `pip` | `pip.glb` | Pip | Village merchant | 1.258 m | 6,904 | 14,512 | 738,828 | 26 |
| `bram` | `bram.glb` | Bram | Village elder and mayor | 1.326 m | 6,882 | 14,874 | 752,444 | 24 |
| `tilly` | `tilly.glb` | Tilly | Village gardener | 1.274 m | 9,554 | 20,540 | 1,023,272 | 29 |

Heights are the mesh bounding-box height including headwear (budgets: farmer
bytes ≤ 1.5 MB, triangles ≤ 15k; villagers ≤ 1.6–1.7 MB and ≤ 16–17k). Exact
current numbers, SHA-256 hashes, per-primitive counts, materials and pose
checks live in [`manifest.json`](../../../gameweb/public/world-assets/hm/characters/manifest.json).

### Rowan, the player farmer (`farmer`)

Chibi farmer with a **wide golden straw hat** (crown 1.315 m, brim radius ≈0.41 m)
with a scarlet ribbon band, woven ring and back bow; **warm brown hair** in
side-swept tufts with nape tufts and temple wisps; cream-white shirt with rolled
sleeves; full **denim-blue bib overalls** — curved bib, shoulder straps, a
leaf-emblem breast pocket with cream top-stitch, brass buttons, back patch
pockets, side buttons and rolled denim cuffs; a **red neckerchief** with front
triangle, knot and tails; chunky tan-cuffed leather **work boots** with toe
caps, instep straps and brass buttons; big amber-brown eyes with two highlights,
gentle brows, rose blush, button nose and a small smile. Reads clearly from the
12 m third-person camera via the silver-dollar hat, red kerchief and blue bib.

### Wren, the village guide (`wren`)

Leaf-green A-line **dress** (flared skirt with cream hem trim), **cream pinafore
apron** with bib, shoulder straps and brass buttons, a coral pocket carrying a
white daisy with two leaves, a flared apron skirt with coral hem trim and a
waistband with a bow at the back; **puffed cream short sleeves**; auburn hair
with face-framing locks and **one thick braid** over her left shoulder tied with
a coral ribbon bow; cream socks and tan-cuffed **buttoned ankle boots**; green
eyes, blush, closed smile; wide **coral-banded straw hat** with a white daisy
and two leaves on the front-left.

### Pip, the village merchant (`pip`)

Shortest and roundest of the cast: **warm red newsboy cap** with a forward peak,
teal band and brass button; ginger sideburns/fringe and nape tufts, **freckles**,
a little **ginger moustache** with curled tips and an **open happy smile**; cream
shirt with rolled sleeves over a round belly; **teal-blue apron** with bib,
shoulder straps, a big cream pocket holding a wooden spoon, a flared skirt with
cream hem trim, waistband and a back bow; plum-brown trousers with turned cuffs;
brown buckled **shoes**; a leather **coin pouch** with flap and brass clasp on
the right hip. Teal eyes.

### Bram, the village elder and mayor (`bram`)

Tallest and broadest chibi: **olive tweed flat cap** with short peak, band and
brass button; thick silver-white hair, **bushy white brows**, moustache with
curled ends and a **full forked beard** reaching the chest; cream shirt with
rolled sleeves; **mustard waistcoat** with cream shirt V-neck, three brass
buttons, a **brass pocket-watch chain** and a **red mayoral rosette** with
ribbon tails on his right chest; brown trousers with darker **knee patches**
tucked into **tall tan-cuffed leather boots** with ankle straps and buckles;
soft grey-blue eyes and blush. The cap, beard, waistcoat and tall boots make him
unmistakable at 12 m.

### Tilly, the village gardener (`tilly`) — optional fifth character

Wide straw **sun hat** with a coral band and a big ten-petal **sunflower** with
leaves; copper hair with face-framing locks and **twin braids** tied with coral
ribbon bows; freckles and hazel-gold eyes with a closed smile; sunflower-yellow
blouse with rolled sleeves; **moss-green bib overalls** (leaf-emblem breast
pocket, straps, brass buttons, back pockets, rolled cuffs); a warm **brown canvas
waist apron** with cream hem trim, a cream pocket with a little **carrot** and a
**wooden trowel** handle with a brass ferrule, plus a waistband and back bow;
chunky work boots.

## Validation

### Generator self-check (`hm-characters.mjs`)

Runs on every build; any failure exits non-zero. It re-parses the bytes it just
wrote and checks:

- GLB container, chunk lengths, buffer/byte alignment, single embedded buffer,
  accessor bounds;
- 17 nodes (armature + 15 joints + mesh): names, rest translations, hierarchy,
  scene roots, skin joints, skeleton and inverse bind matrices;
- material palette names/colours/roughness/metallic/double-sided, no textures,
  images, samplers, cameras or extensions;
- one skinned mesh per file: POSITION/NORMAL/JOINTS_0/WEIGHTS_0, unit flat
  normals, winding agreement on every triangle, no degenerate triangles, hard
  weights, valid joint indices, all 14 geometry joints used and `Root` never
  skinned;
- bounds vs per-character height/width/depth/byte/triangle budgets, `min y = 0`,
  x/z centring;
- exact clip names/order/durations, strictly increasing key times starting at 0,
  every value equal to the authored data, unit quaternions, loop endpoints
  identical, one-shots starting/ending at rest, in-place loops, `Jump` Root peak
  +0.44 m;
- **FK pose audit** over every key plus 5 sub-key samples per interval: Idle and
  Use soles planted, Walk/Run lowest sole within −6 mm at keys and −6 cm at
  sub-key samples with visible bob/flight, Jump apex clear of the ground, Jump
  start/landing/end grounded, Use wave hand raised and clear of the headwear
  silhouette, Jump apex hands raised, A-pose hands clear of the torso.

### Independent validator (`validate.mjs`)

Does not trust generator stats: it re-parses each GLB byte-for-byte and
recomputes height, triangles, vertices, materials, materials-vs-palette, clip
durations/endpoints, Jump root lift, rig translations, bounds and centring from
the bytes. It also rebuilds each character in memory and compares SHA-256 with
the file on disk (determinism), checks every preview PNG (magic + dimensions),
flags stray files, runs the **Khronos glTF-Validator**, and writes the manifest.
Last run: **PASS 5/5; Khronos glTF-Validator 2.0.0-dev.3.10 reports 0 errors, 0
warnings, 0 infos, 0 hints across all five GLBs**.

### Checking without eyes (`diagnose.js` + palette-exact maps)

The authoring model could not view images, so beyond the numeric checks the
characters were inspected through **flat-emission diagnostic renders**:
`diagnose.js` replaces every material with an emission shader of its exact
base colour and renders near-orthographic front/three-quarter/back/side views.
Each pixel then maps 1:1 to a palette swatch, so a text map of the render shows
exactly which material is where. That pass caught and fixed real defects — the
first fringe hung over the eyebrows and touched the eye tops (fringe geometry
was re-anchored at its tip height and raised, brows lowered), and the newsboy /
flat-cap bands were hidden inside their domes (pushed proud). It also confirmed
the intended read: dark oval eyes with amber/green/teal/hazel irises, both white
highlights, brow arcs, blush, noses and mouths (smile / open smile / bearded
grin); Pip's freckles, moustache and spoon; Bram's beard opening around the
mouth with visible brows, watch chain and rosette; Wren's daisy hat, apron
pocket, braid and bow; Tilly's sunflower, twin braids, carrot pocket and trowel;
straps, back pockets, apron bows and boot cuffs from the back.

### Repeatability

The generator is deterministic: dependency-free Node built-ins, no randomness,
no timestamps, no external tools. `validate.mjs` rebuilds each character in
memory and compares bytes with disk — **5/5 byte-identical** in the last run; the
SHA-256 of every GLB is recorded in the manifest.

## Previews

All previews are rendered with **Baku 0.7.5 / Blender 5.3 EEVEE** from the real
GLBs. The garden stage (path, grass, fence, flowers, sky/sun) is preview-only
dressing defined in `preview.js`; the studio turnarounds use a neutral grey
backdrop and lights. Nothing from the previews is part of the GLBs.

- `<id>.png` — 1024x768 garden hero, Idle at ~0.42 s, 3/4 front view.
- `<id>-turnaround.png` — 4-up studio sheet: front, three-quarter, side, back.
- `farmer-walk.png`, `farmer-run.png`, `farmer-jump.png`, `farmer-use.png` —
  512x512 clip stills (walk contact, run stride, jump apex, wave).
- `farmer-clips.png` — labelled 2x2 clip contact sheet.

## Regenerating / extending

- **Recolour or retune** a character by editing its palette, `rig` overrides or
  budgets in `characters.mjs`; the designs read materials and proportions from
  there. Material names are `<Name><Slot>` (e.g. `HmFarmerOveralls`); unused
  palette slots are dropped from the GLB automatically.
- **Restyle** by editing `designs/<id>.mjs` — the shared parts live in
  `lib/design.mjs` (head/face, hair tufts, hats, torso, arms, legs, boots, bows,
  daisies, buttons).
- **Add a character**: add an entry to `CHARACTERS` and `CHARACTER_ORDER` in
  `characters.mjs`, add `designs/<id>.mjs`, import/register it in `DESIGNS` and
  `WAVE_CLEAR` in `hm-characters.mjs`, add a `render_previews` line to `run.sh`
  and a hero in `validate.mjs`'s expectations (hero names come from
  `spec.heroFile`). The validator, manifest and previews pick it up from
  `CHARACTER_ORDER`.
- **Do not** change clip names/durations or joint names: they are the client
  contract (`CLIP_CONTRACT`, `JOINT_NAMES`).

## Scope / untouched

Only these directories were created or modified by this pack:

- `scripts/world-assets/hm-characters/`
- `gameweb/public/world-assets/hm/characters/`
- `gameweb/public/world-assets/hm/previews/characters/`

No existing sprout / homestead / nature / villager / spike assets, gameweb
source, packages, services or docs were edited, and nothing was committed or
staged. The older `scripts/world-assets/villager/` generator was studied and its
container/animation writer and primitive helpers adapted (with attribution in
the source headers); it was not modified.

## License / originality

**Original procedural work inspired by the Harvest Moon reference; no
third-party or extracted assets.** All names (Rowan, Wren, Pip, Bram, Tilly),
character designs, meshes, faces, outfits, palettes, clips and previews are new
work written for this pack. The mood — cozy farm life, chibi proportions,
saturated earthy colours — is inspired by the Harvest Moon series, but no
existing character, model, texture, logo or other copyrighted asset was copied,
traced, extracted or downloaded. Everything is generated from numbers in this
folder using Node built-ins and rendered with Baku.
