# Art direction — a warm, handcrafted storybook world

Decision record for the 2026-12-29 visual pass on `/lab/world`. This is presentation work only: no
host, protocol, package or gameplay changes were made, and the host remains authoritative for the
time of day, weather, lighting inputs and world state.

User feedback driving the pass: the world felt too procedural, the rain was ugly, the characters
should read as more chibi, and the HUD should feel like a cozy farm-sim game rather than dark
glassmorphism / retro arcade UI.

## Result

| Slice | Shipped | Evidence |
| --- | --- | --- |
| Cast | **Ultra-chibi pass** on all five original HM-inspired characters: body 0.84×, head/hair/headwear 1.2× about the neck; rig offsets, clips and validator recomputed. Heights 1.258–1.326 m; head-weighted geometry 51–67% of height. | [`scripts/world-assets/hm-characters/README.md`](../../scripts/world-assets/hm-characters/README.md), 15 regenerated previews and manifest; Khronos 0 errors/warnings; independent validator PASS. |
| HUD | **“Parchment & Wood Storybook”** — cream parchment cards in chestnut frames, stitched borders, carved wooden almanac plaque, serif headings, honey/leaf/wood buttons, paper ledger rows, wooden touch controls. | `gameweb/src/features/lab/world/hm-theme.css`, 9 restyled components, `top`/`WorldHud` class hooks; 50 desktop / 44 mobile test ids, none missing; 0 console/page errors; mobile HUD 0 sub-44 px targets. |
| Atmosphere + rain | **Hand-painted storybook atmosphere** — authored cumulus banks, sun/moon glow, light shafts, pollen/fireflies/stars, meadow-frond frame, paper grain; three-layer canvas rain with batched streaks, rain curtains, ground splashes/ripples and mist. Engine `Scene.ColorGrade`/`Bloom` sit underneath. | `world/painted-atmosphere.ts`, `world/rain-field.ts`, `world/atmosphere-palette.ts`, `world/AtmosphereOverlay.tsx`; 8 new unit tests; 150 tests total after the inventory/Journal/friendship/animal passes. |
| Verdicts | Two independent pairwise judges (HUD A vs B, atmosphere A vs B), then the lead reviewed, merged and re-verified the winners. | `hud-verdict.md` and `atmos-verdict.md` (tournament artifacts under `/tmp/ghibli-tournament/judging/` at the time of writing). |

Screenshots from the merged build (daytime, 1400×1000 and 390×844):
[rain desktop](images/one-game-world-lab-storybook-rain.jpg) ·
[clear desktop](images/one-game-world-lab-storybook-clear.jpg) ·
[rain mobile](images/one-game-world-lab-storybook-mobile-rain.jpg).

## Art-direction rules

1. **Storybook first, PBR second.** The 3D scene still renders real geometry, lighting and shadows,
   but a painted sky, grain and warm grade carry the mood. The everyday view should read as an
   illustrated farm postcard, not a neutral engine demo.
2. **Authored, not just post-processed.** Visible painted clouds, light shafts, pollen, fireflies and
   meadow fronds change the frame in every phase; the rain is a real field of drops and splashes, not
   a repeating-linear-gradient.
3. **A legible game HUD.** Opaque cream paper and walnut/wood frames with ink-brown text keep every
   label readable over sun, rain, dusk and night. No backdrop blur; HUD panels are the game's page,
   not a darkened lens.
4. **Cozy farm-game grammar.** Rounded, chunky controls; serif storybook headings; wooden nameplate,
   leaf/terracotta/sunflower accents; almanac for weather/date/season; coin purse, energy meter,
   seed satchel; big, reachable touch targets.
5. **The world stays the star.** HUD panels sit at the edges and in the bottom-centre action card; the
   desktop centre point hit-tests to the 3D canvas. On phones the bottom dock scrolls as one sheet;
   the Garden card is fully visible (214 px) once a plot is focused.
6. **Characters read from a 12 m camera.** Big heads, short limbs, clear hats/hair silhouettes and a
   saturated earthy palette; faces and outfits stay readable at gameplay distance.
7. **Original work only.** Harvest Moon/Story of Seasons, Studio Ghibli and GhibliGenerator are mood
   and technique references. No extracted game assets, no copied art, no generated “Ghibli imitation”
   assets. The cast, crops, buildings, UI icons and atmosphere are original procedural work.
8. **Host authority is untouched.** Weather, hour, darkness and lighting inputs come from the host;
   the client only presents them. Camera/layout/state/test ids/copy/handlers stay the same.

## What the tournament changed (and what it caught)

Four isolated workers built two HUD candidates and two atmosphere candidates. Two independent judges
ran gates, live probes and their own Playwright audits. The lead then merged the winners and fixed
issues that only showed up in the real runtime.

- **HUD winner: A, “Parchment & Wood Storybook”.** Candidate B was the bolder illustration (original
  SVG icon set, leaf ribbons, heart energy meter), but shipped with a real cascade failure:
  `Plant` rendered cream text on a cream ghost button (≈1.0–1.3:1), and four of the five Garden action
  tiles never showed their intended leaf/sky/soil/sunflower palette. B also had the better phone
  dock. A shipped legible, complete and coherent, so the judge picked A.
- **Retro leakage fixed for both.** New Playwright contexts on `/lab/world` default to
  `<html class="retro">`. The app-wide `html.retro .btn`, `.glass` and `.headline` rules outranked
  plain `.hm-world` selectors, turning most action buttons into 4 px square uppercase Geist Mono
  stamps and stripping chip frames. The lead restated the HUD’s button/glass/heading rules with an
  `html.retro` prefix at the same cascade position, restoring the intended 14 px rounded UI font,
  serif menu titles, 2 px dark frames and reduced-motion `transition: none`.
- **Mobile dock ported from B.** A’s phone Garden card was clipped into a 139 px nested scroll. The
  merged HUD adds `shrink-0` to the mobile dock rows and a one-row horizontally scrollable plot
  picker, makes `.btn-sm` 44 px on phones and raises chat/tool targets to 44 px. The final phone
  audit shows a fully visible 214 px Garden card, the outer dock scrolling (443/520 px) instead of
  hiding the actions, and **zero** sub-44 px controls on the in-world mobile HUD (the initial audit; some pre-existing
  secondary pills inside the menu/social drawer remain smaller).
- **Atmosphere winner: B, “hand-painted atmosphere & rain”.** B beat the renderer-native candidate A
  on the actual complaint: its painted cloudscape/fronds are a large, visible authored change (painted
  layer present in clear and rain, ~46% of pixels with alpha > 8), its rain has 388 drops, curtains,
  ground impacts and ripples, and it differentiates rain from clear weather. A was the stronger
  engineering package (143 tests, stricter low-power pass zeroing, custom TypeGPU display-stage
  shader) and the safer renderer-integration choice; it remains the fallback if the project later
  values 3D-only atmosphere more than painted impact.
- **B’s over-bright clear day was tuned.** The judge measured the first B build at luma 204.7 with
  66% of pixels >0.8 at noon; after merging, the lead lowered the day cloud/sun/haze palette, raised
  the day edge scrim to 0.28 and added a 7% warm day wash (5.5% in rain). The final merged build
  (with HUD-A) measures 194.9 luma in rain and 209.5 in clear on desktop; rain is visibly cooler and
  darker than clear. The exposed engine scene itself was ~238 luma before the overlay; the painted
  layer, grain and wash now bring it down by ~20 luma without touching host lighting.
- **Not merged:** B’s HUD icon set/heart meter (larger optional port), and A’s custom TypeGPU
  `Scene.effect` shader, light-look rewrite, `atmosphere-look.ts` and two extra test files. Keeping
  the winner’s source small and standard-engine-based was deliberate risk management.

## Tooling evaluation

| Option | What it is | Decision |
| --- | --- | --- |
| **GhibliGenerator** | GPL-3.0 Blender addon (“Procedural Anime Assets”): grass/water/sand/ice/rock/road planes, rain plane, smoke/fire/flash, painted sky backgrounds. Its “emissive” props receive coloured scene light via a Translucent shader with an inverted-Z normal; the README notes it does not give banded/toon light. | **Reference only — do not vendor.** GPL-3.0 code/assets and a Blender addon do not fit an Apache-2.0 web stack, and our rendering is One Game/WebGPU. The useful ideas were re-implemented originally: layered rain planes/canvas, painted sky bank, ground/meadow framing and a paper finish. |
| **TypeGPU / typegpu-kit** | MIT GPU toolkit on TypeGPU: lit scenes, Gaussian splats, post-processing, particles, text, glTF. It expects to own the WebGPU loop/canvas/targets. | **No new dependency.** `typegpu` is already a gameweb dependency and One Game exposes TypeGPU-native `Scene.ColorGrade`, `Bloom`, `Sky`, `Effect`, `Particles`, `material({ light })`, `sampleSceneColor`, etc. `typegpu-kit` would duplicate the loop. Use the engine hooks directly; keep a custom `Scene.effect` as a follow-up only if the native hooks become limiting. |
| **Open-license asset packs** | Existing original HM packs + the integrated **Quaternius Stylized Nature MegaKit (CC0)**. Other CC0 sources: Quaternius, KayKit, Kenney, Poly Haven and ambientCG (textures). | **No blanket pack swap.** Keep the original chibi cast, crops and buildings. If more art is imported, use one consistent CC0 family with a manifest and credits; Poly Haven/ambientCG textures and hand-painted cards are the best next investment for the painted look. Avoid GPL, NC, mixed Sketchfab licenses and AI “Ghibli-style” assets. |

### 3D world-building tools reviewed (follow-up, same day)

The user also shared four MIT-licensed agent-oriented 3D tools. None contains Harvest Moon art or
code, and none replaces the current Baku/One Game pipeline this pass; they are relevant to the next
3D asset pass (animals, buildings, props) and to art-direction QA.

| Tool | What it is | Verdict for this project |
| --- | --- | --- |
| [**world-taste**](https://github.com/StarKnightt/world-taste) | MIT agent skill for Three.js / R3F / WebGPU worlds: declare one hero shot, pick from 21 art directions with real lighting/fog/palette numbers, collect credited reference photos, build one system at a time, then capture fixed cameras in a real browser and compare against references. | **Best reference for process, not a dependency.** Adopt its fixed-camera contact-sheet discipline and its “hero shot first” framing for the next world pass. Its WebGPU kit targets a different render loop than One Game and its references are other artists' photos; do not ship those images or copy its sample content. |
| [**blender-skills**](https://github.com/EL4CTEO/blender-skills) | MIT; 28 Blender skills + 45 headless tools for Blender 5.2 LTS/5.3: modeling, UVs, PBR, baking, rigging, animation, export QA. | **Most capable general asset pipeline; requires Blender 5.2/5.3.** This machine currently has Baku (`ba 0.7.5`) and no system Blender, so it would be a deliberate pipeline addition. Worth trialling on the first livestock or building pass if we need stronger rigging/bake/export QA than the procedural Baku generators give. |
| [**bob**](https://github.com/Bndrwe/bob) | MIT; a single dependency-free Python modeling/lighting/rendering engine with a path tracer, fur/grass, weather, buildings, skeletons and GLB clips, CLI + MCP. | **Useful for hero renders and prototypes.** Strong candidate for promotional stills or quick animal/prop looks where a path-traced preview helps. It would be a second modeler beside Baku, so keep it out of the build until a concrete asset needs it. |
| [**sculta**](https://github.com/wrong-nebula/sculta) | MIT; a small Rust B-rep CAD/modeling engine with CLI/MCP, validation and GLB export; no GPU or Blender required. | **Useful for hard-surface props, not organic assets.** A good complement for tools, lanterns, fences, wells, shipping bins or greenhouse frames that want clean solid geometry; it is not the right tool for chibi characters, animals, foliage or rigging. |

`ChrisNonyminus/hmawl` is a *decompilation* of the GameCube game, not a 3D asset or tool library: no
art/audio, no licence file, assembly and build tooling only. It informed the systems study in
[HM_DIRECTION.md](HM_DIRECTION.md), but no code or assets from it (or from the Windows game) may be
copied into this Apache-2.0 project. If the goal is to match the original's Pocket/friend/animal
layout, screenshots from a legitimately owned copy are the useful reference; extracted models,
textures and story text are not.

**Back to Nature decomp + HD pack (reference only).** The user then supplied a matching decompilation
of *Harvest Moon: Back to Nature* (PSX, SLUS-01115) at
[`dpchamps-vibe-city/back-to-nature-decomp`](https://github.com/dpchamps-vibe-city/back-to-nature-decomp)
and a 19 MB DuckStation HD texture/sprite replacement pack for that release. The decomp has **no
licence**; its 473 C files give useful animal-record and calendar patterns (affection, grazing,
sickness, growth, product readiness; separate friendship and closeness counters), but no art, maps,
message text or reusable code/data. The HD pack is equally reference-only and contains **no 3D
geometry**: 272 upscaled texture pages, 102 named item icons, 107 hash-named menu glyphs, 338 player
and 103 dog sprite frames, plus a DuckStation config. No meshes, skeletons, skins or animation clips
exist in it, so "2.5D → 3D" means re-authoring original models, not converting or tracing the pack.
The full findings — including item taxonomy, pose/state coverage, animal fields and a prioritised
livestock/produce proposal — are in [BTN_REFERENCE.md](BTN_REFERENCE.md), with the delivered status
in [HM_DIRECTION.md](HM_DIRECTION.md). Neither source may be imported, traced, sampled or shipped;
the new animal cast was authored from scratch with a new palette and original names.

## Verification (merged build)

- `one check`: 0 errors, 0 warnings.
- `one test`: **150 pass, 0 fail**; `node scripts/test-unit.mjs`: 150 pass, 0 fail (125 existing + 8
  atmosphere palette + 5 Pocket-inventory + 12 Journal tests, after the animal pass; current gates are in
  [HM_DIRECTION.md](HM_DIRECTION.md)). `one build`: success.
- Live on an isolated host at afternoon (`hour ≈ 14.9`) in rain and clear:
  - desktop 1400×1000: **60.3 fps** rain / **60.2 fps** clear, 337 draws, 456 instances;
  - mobile 390×844: **31.1 fps** rain / **30.2 fps** clear (low-power tier);
  - 0 page/console errors, 0 horizontal overflow, 49–50 desktop / 43–44 mobile test ids, none
    missing (adds `world-lab-painted-atmosphere`, `world-lab-almanac`).
- Atmosphere matrix: `world-lab-rain` present with a 1400×1000 / 390×844 canvas only in rain; clear
  has no rain node; painted canvas present in both. Rain canvas changes on **43%** of pixels per
  320 ms; `prefers-reduced-motion` changes **0** pixels and buttons have `transition: none`; the
  low-power tier runs at ~30 fps. All overlay hit-tests (Menu, Friends, Chat, plot selection) resolve
  to HUD controls.
- HUD audit: all menu tabs (five in the first pass; six after the Journal landed), social drawer, walk-to-Bram dialogue (`role=status`,
  `aria-live=polite`, one nameplate, two choices), plot selection, 15-option seed picker, desktop
  chat send/collapse, mobile chat sheet open/send/close, Nearby toggle, Jump, mobile menu; 0 errors
  throughout. All 9 decorative icons are `aria-hidden`.
- Reduced-motion buttons: `transition: 0s`, `transform: none`. The dialogue has no animated marker in
  this HUD. Low-power keeps Bloom on (337 vs baseline 335 draws); an optional follow-up is to zero it
  on low power and add hidden-tab pause/ResizeObserver to the paint loops.
- Cast: `bash scripts/world-assets/hm-characters/run.sh` — independent validator PASS, Khronos 0
  errors/warnings/infos/hints, byte-identical rebuild; 15 previews + manifest regenerated.

Full audit JSON, screenshots, probe logs and the judges’ verdicts are in
`/tmp/ghibli-tournament/` (ephemeral): `final/afternoon/`, `final/checks/`,
`judging/hud/final/judge-audit.json`, `judging/atmos-verdict.md`, `judging/hud-verdict.md`.

## Known limits / next passes

- No image-capable model reviewed the screenshots; decisions rest on pixel/canvas measurements,
  computed styles, geometry/hit-test audits, code review and visual reasoning. **A human should
  eyeball** the three screenshots above and walk `/lab/world` at day, dusk and night on a real GPU.
- The painted sky is a screen-space matte: clouds/fronds do not occlude against 3D geometry and do
  not pitch with the camera. This is intentional for delivery risk, but a follow-up could move the
  cloud bank into the engine sky or mask it around tall geometry.
- Clear-day exposure is brighter than the original world even after tuning (day cloud bank/sun wash
  are still the main highlight risk); the day wash is the first knob to try if it feels washed on a
  real display. Dusk rain is subtler than day rain (the veil delta falls on a dark scene) and could
  use a small golden-hour alpha lift.
- Fonts are system stacks (Iowan/Palatino/Georgia + Avenir Next/Nunito/system rounded); Linux/Windows
  fall back to system-ui/serif. No webfonts are bundled.
- The HUD still relies on Tailwind utility-string hooks (`[class~="bg-black/25"]` etc.) and the
  existing `.btn`/`.glass` class vocabulary; global token renames would need matching updates.
- Captures were 1400×1000 and 390×844 only. Short laptop heights, coerced colour profiles, touch
  keyboards and real iOS/Android Safari were not exercised. No long-session memory/paint-loop profile
  was done.
- The atmosphere palette still has game-level hooks: changing host time/weather changes the look as
  designed; the `Scene.ColorGrade`/`Bloom` values are mild and may need re-tuning if One Game’s look
  units change.

## Adjacent study (not this direction)

The 2026-12-30 [Windworn Vale study](OPEN_AIR_STUDY.md) tests a different, deliberately quieter direction in
`/lab/vale`: a wide open-air ridge, layered blue-green distance, wind-hooked tall grass, a custom banded-light
hook and four light presets. It reuses the original/CC0 assets but builds its own terrain and HUD. It is a lab
only — the live farm's storybook direction above is unchanged — and the screenshots are waiting for human visual
review before any asset budget is spent.

## Reproduce

```sh
# cast
cd /Volumes/ExternalSSD/Applications/creabuzz
bash scripts/world-assets/hm-characters/run.sh

# gates
cd gameweb && . ../bin/activate-hermit
~/.local/bin/one check
~/.local/bin/one test
node scripts/test-unit.mjs
~/.local/bin/one build

# live (sandbox host; does not touch the demo host on :4200)
# configs are generated by /tmp/ghibli-tournament/final/make-final-config.py
#   rain host:  4263, web: 3150 -> /lab/world?host=http://127.0.0.1:4263&world=garden
#   clear host: 4264, web: 3150
node /tmp/ghibli-tournament/probe.mjs 3150 4263 <outDir> final rain
node /tmp/ghibli-tournament/probe.mjs 3150 4264 <outDir> final clear
node /tmp/ghibli-tournament/judging/atmos/check.mjs atmos-b 3150 4263 <outDir> merged rain normal
node /tmp/ghibli-tournament/final/final-audit.mjs final 3150 4263
```

The temporary hosts for the final audit were on 4260–4264 / 3150; the live demo host (:4200) and live
web (:3100) were not modified while testing.
