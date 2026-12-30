# Windworn Vale — an open-air light study

**Status:** visual study only (2026-12-30) · route `/lab/vale` · not connected to a host, save or gameplay

This is a small, deliberately bounded experiment started after feedback that the Garden HUD/UX was too chaotic
and should feel calmer and more open. It asks one question: **how far can the existing original art and the One
Game renderer be pushed toward a quiet, open-air, painterly direction without adding game content or changing the
farm?**

It is not a proposal to replace the storybook farm look in `/lab/world`, and it does not add an onboarding flow or
village introduction. Those remain product decisions to make after looking at the actual frames.

![Windworn Vale in four lights: dawn, day, dusk and rain](images/open-air/windworn-vale-presets.jpg)

## The target

- a wide, low camera with room for the sky, and a valley that falls away beyond the foreground ridge;
- aerial perspective: cool blue-green far ridges, a warm and readable near ridge, the sun doing most of the shape
  work;
- wind you can see in the tall grass, in the cloud drift and in the changing light;
- a very small interface: a title, a caption, four light buttons and a clean photo view;
- an original place name and forms that do not borrow a specific game's characters, logo, map or icons.

## What is in the study

![Windworn Vale with the study interface visible](images/open-air/windworn-vale-interface.jpg)

- **A new ridge** built in the lab from One Game primitives: foreground dome, three step-back hills, a valley floor,
  six far ridges and a waystone arch (two uprights, a lintel, a fallen cap and plinths).
- **Wind-blown grass**: 605 tall-grass clumps are scattered on the main ridge with a deterministic layout and a
  custom vertex hook. Two overlapping waves bend each blade by height and by world position.
- **Banded direct light**: terrain, grass and stone use a custom `Scene.LightInput` hook with two soft steps and a
  shared cool shadow floor. Textured trees and rocks keep their PBR materials and sit under the same sky and fog.
- **Four light presets** live in
  [`look.ts`](../../gameweb/src/features/lab/openair/look.ts): Dawn, Day, Dusk and Rain. They drive the sun
  direction/colour/intensity, ambient, sky gradient, cloud cover, fog colour/range, colour grade and bloom.
  Pressing `1`–`4` or using the buttons switches them; `?light=day` deep-links.
- **A quiet HUD** with easier targets than the Garden: a small title, a caption and four 44 px light buttons.
  `H` or the Hide control enters a clean photo view; a tap or `H` brings the interface back. The site's global
  bottom tab bar is suppressed on this full-screen lab.
- **Camera**: drag to orbit, wheel to move closer/farther. Initial view is 14 m from the ridge with a 0.9 rad
  field of view.

The lab reuses existing repository assets: the CC0 Quaternius nature pack for the oak/pine trees, rocks, bushes and
flowers, the CC0 HM tall-grass GLB and the original HM-inspired Wren rig as the traveller. No new third-party
assets or fonts were downloaded. The waystone, hills, ridges and valley are new procedural geometry in the lab.

(One external browser BOTW port was checked only to answer the obvious question. It is a Wii U runtime wrapper
that asks the user to supply a game dump, ships game content and fonts, and has no repository licence; nothing from
it was imported, adapted or used as an asset source.)

## Verification

Measured on the local build, Chromium with WebGPU, at 1600×1000 (desktop) and 390×844 (touch emulation):

| Check | Result |
| --- | --- |
| Scene ready | view and all original GLBs loaded; **0 asset warnings** |
| Content | 605 grass clumps, 16 trees, 8 ground props, 1 animated traveller, 4 hills + 6 far ridges + 1 waystone |
| Frame rate | **60 fps** at both viewports (all four presets on desktop); 125 draw calls |
| Light presets | Dawn/Day/Dusk/Rain switch by button and `1`–`4`; captions and active state follow; URL updates |
| Camera | pointer drag changes yaw/pitch; wheel changes orbit radius |
| Interface | hide button, `H`, tap-to-toggle and `?ui=0` all work; HUD mounts/unmounts cleanly |
| Layout | no horizontal/vertical overflow; all preset and hide controls are at least 44 px high; no title/hide overlap |
| Global chrome | app tab bar absent on `/lab/vale` (same as `/lab/world`) |
| Console | no page errors from the lab; the existing site-wide `/favicon.ico` 404 and `https://creaton.io/info` fetch noise predate this route |
| Regression | `/lab/world` (full animal/desktop/mobile browser audit against an isolated host) and `/lab/gallery` still pass with TypeGPU enabled |
| Gates | `one check` 0/0; `one test` and `node scripts/test-unit.mjs` **156/156**; `one build` clean |

The clean captures were also sanity-checked automatically: the day frame is classified by the local macOS Vision
classifier as outdoor / land / grass / sky / blue sky, with 0.3% near-white pixels; dawn, dusk and rain produce
distinct warm/cool palettes. That is a guard against a blank or blown-out canvas, not a substitute for looking at
the images.

![Windworn Vale on a 390×844 touch viewport](images/open-air/windworn-vale-mobile.jpg)

## Honest limits

- **I cannot visually judge the renders in this environment.** The frames are included at full size so a person can
  make the call: [dawn](images/open-air/windworn-vale-dawn.jpg) · [day](images/open-air/windworn-vale-day.jpg) ·
  [dusk](images/open-air/windworn-vale-dusk.jpg) · [rain](images/open-air/windworn-vale-rain.jpg).
- This still uses the HM chibi traveller and pastel low-poly flora. It tests light, scale and composition; it is
  not a finished open-air art pass. The silhouette and material work on a new cast, cliffs, trees and grass is where
  most of a BOTW-like look would still have to be earned.
- It is a still ridge, not a world: no terrain collision, slopes, climbing, gliding, streaming, save or host. The
  protocol and the framework's flat-ground controller are untouched.
- No audio and no cloud-shadow system yet; wind is carried by grass, clouds and the light grade.
- No onboarding/home sequence was attempted. The Garden's UX problem has two parts — the moment-to-moment art
  direction and the authored opening; this study only addresses the first part.
- The captures are 1600×1000 and 390×844 on one desktop GPU. Other displays, real mobile Safari/Chrome and
  long-session memory were not measured.

## Files

- [`OpenAirLab.tsx`](../../gameweb/src/features/lab/openair/OpenAirLab.tsx) — scene, camera controls, loading,
  interface and test hook (`window.__openAirLab.snapshot()`).
- [`look.ts`](../../gameweb/src/features/lab/openair/look.ts) — the four light presets and safe URL parsing.
- [`shaders.ts`](../../gameweb/src/features/lab/openair/shaders.ts) — banded light and tall-grass wind hooks.
- [`vale.tsx`](../../gameweb/routes/lab/vale.tsx) — the `/lab/vale` route.
- [`AppNav.tsx`](../../gameweb/components/AppNav.tsx) — suppresses the site tab bar for this full-screen study.
- [`one.config.ts`](../../gameweb/one.config.ts) — enables the TypeGPU transform used by the two custom shaders.
- [`open-air-look.one.test.ts`](../../gameweb/tests/open-air-look.one.test.ts) — preset range, ordering, rain
  haze/coolness and fallback tests.

## Try it

```sh
# with the local web running (see gameweb/README.md)
open http://127.0.0.1:3100/lab/vale

# specific light, clean frame
open 'http://127.0.0.1:3100/lab/vale?light=dusk&ui=0'
```

Drag to look; scroll to zoom; use 1–4 or the bottom buttons for light; press `H` or tap to toggle the interface.

## Next decision

The useful next step is a human verdict on the **light, palette, camera and level of interface**, not more
features:

1. **If this is the direction:** do a focused original asset pass (cliffs/ridge silhouettes, more natural grass and
   tree clusters, a less chibi traveller), then decide how it relates to the cozy farm world and its written
   village opening.
2. **If it is not:** keep `/lab/world`'s storybook look, keep this lab as a documented negative/positive study, and
   do not spend an asset budget on it.
3. In both cases, treat open-world traversal and the authored home/village introduction as separate product
   decisions rather than side effects of a lighting change.
