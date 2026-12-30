# Alderwick — social-town visual direction

**Status:** chunks 1 + 1b — visual direction, art pass and founding preview (2026-12-30) · route `/lab/town` · local and illustrative, not connected to a host

This is the first visual and interface pass for the direction we settled on:

> **Second Life / VRChat social possibility + Harvest Moon / Animal Crossing warmth, in a
> multiplayer town that people build and invite each other into.**

The base we had was a Harvest Moon farm game packed into a large feature HUD, with the social
and town-building part still to come. These passes add no town mechanics or host. They try to
answer the first question in the right order: **what does the game people will actually see feel
and look like?** Chunk 1 built the home→common scene, quiet HUD and social sheets. Chunk 1b adds
Alderwick's own cast and town kit, and the missing founding step as a design preview.

![Alderwick: invitation, founding preview, resident HUD and roles](images/town/alderwick-foundation.jpg)

## The shape we are aiming for

| Reference | What we take | What we deliberately do not take |
| --- | --- | --- |
| Second Life | Player-owned places, persistent identity, room to make a mark, a life beyond a single loop | An anything-goes asset free-for-all that makes every street look unrelated |
| VRChat | Presence, avatars as self-expression, dropping in with friends, a town as a social venue | A pure chat-room feel where the place has no shared purpose |
| Harvest Moon / Animal Crossing | Warmth, rhythm, home, neighbours, food and small jobs that matter, belonging | A single-player farm with a chat box bolted on |

The working promise is:

1. **Found a town or receive an invitation.**
2. **Move in, choose a plot, choose how you help.**
3. **Make a home among people; food, buildings and plans are shared.**

The founder creates the place and holds the deed. Residents are invited in, claim a home plot,
take roles and share the common. The founder is not the only decision-maker forever: a town
needs a simple charter, roles/permissions and a way to resolve conflict. That governance is
not designed here yet, but the UI names the town as something *shaped by everyone who lives
here*, not a landlord's lobby.

### Roles are contributions, not classes

- **Farmer** — grows food, keeps a few animals, cooks. Farmers feed residents and NPCs and keep
  the shared pantry and bakehouse alive. Growing food for other people is the point, not an
  isolated grind.
- **Architect** — designs, repairs and builds homes, workshops and public places from
  blueprints; turns plans and materials into rooms the town can use.
- **Planner** — lays out plots, lanes and commons, keeps room for the next neighbour, and
  stewards town projects.

Roles are chosen per resident, can change, and should not lock people out of the rest of the
game. The valuable social loop is a farmer's supper feeding the people who built the room it is
served in; a planner's layout giving a new resident a home; an architect's repair day changing
the street. The sheet labels these as contributions to make the economy legible without turning
them into classes.

### Creator guardrails

Second Life/VRChat-scale personal creation only works for this game if the baseline is curated.
The plan is **curated expression**: residents can customise avatars, homes, props and signage
within a coherent kit and budget, then publish with permissions/moderation. Full arbitrary asset
upload and an open marketplace come later, if at all. **Blender Lab** (`/lab/blender`) is a
possible creator entry point for that future; this pass does not use it and adds no UGC.

## The visual direction

**Golden-hour storybook naturalism, with a deep quiet horizon.**

- A resident's home sits on the ridge, left foreground. A flagstone lane leads down past a
  notice board to a common with a well, bench and lanterns; the pantry, barn, windmill and new
  meeting house look on from behind it. The meeting house's bell belfry is the highest note at
  the head of the green. Far hills stay blue and soft.
- The sun travels *towards* the valley from the camera's side, so timber and plaster façades
  are lit and legible while the distance keeps aerial perspective. Cool blue-green ridges and
  warm amber windows do the shaping; the colour grade is mild, not a filter.
- Wind is visible in 175 foreground grass clumps, and the path, the notice board, the stone ring
  around the well and the short approach to the meeting house are new geometry built for this
  scene.
- The camera is lower and closer than a map view, can be dragged slightly, and gently zooms;
  it keeps the home→common composition in frame.

### Alderwick's own cast and town kit (chunk 1b)

![Alderwick's cast: Rowan, Wren, Pip, Bram and Tilly, recut](images/town/alderwick-cast.jpg)

**Cast.** Alderwick now uses its own storybook recut of the five original procedural
characters: Rowan, Wren, Pip, Bram and Tilly. The names, designs, outfits, faces, hair,
headwear, palettes, 15-joint rig and five clips are the same. Only the proportion fold changes
(`bodyScale 1.26`, `headScale 1.03`, instead of the earlier chibi `0.84` / `1.20`), taking heights
from 1.26–1.33 m to **1.52–1.62 m** and the head-weighted share from 52–67% to 36–48%. They read
as taller, calmer storybook people while keeping each silhouette. No palette, outfit, texture or
clip-name change was made. The pack is original procedural glTF 2.0 work in
[`scripts/world-assets/alderwick-characters/`](../../scripts/world-assets/alderwick-characters/README.md);
the original chibi pack stays intact at `gameweb/public/world-assets/hm/characters/` for
`/lab/world`. Regenerate with `bash scripts/world-assets/alderwick-characters/run.sh`.

This is a **recut of the original cast, not a brand-new cast**. The same is true of the
temperament: it is still warm and illustrative, with hats and big expressive faces. A wholly new
cast, or a customisable VRM-style avatar, remains a separate decision.

![Alderwick's town kit: farmhouse, meeting house, pantry, barn, windmill and share bin](images/town/alderwick-kit.jpg)

**Town kit.** The original Baku-generated buildings gained an Alderwick style layer: honey
limestone and roughcast plaster, dark oak half-timbering, slate and weathered terracotta roofs,
muted sage/teal joinery and awning, warm windows, brass and iron. The village store now reads
**PANTRY** and the share bin **SHARE**; flowers, ivy, crates and produce are retained. A new
original **meeting house** (`meeting-house.glb`, HALL, with a stone plinth, teal double door,
glowing oculus, flower boxes and an open bell belfry) now anchors the head of the common. The five
primary variants keep their geometry apart from the revised sign lettering; the meeting house is
new geometry. The old HM palette pack stays intact at
`gameweb/public/world-assets/hm/buildings/`. Regenerate with
`bash scripts/world-assets/alderwick-kit/run.sh`; palette tables, signs and validation are in the
[kit README](../../scripts/world-assets/alderwick-kit/README.md).

**Provenance.** All new art is generated from code written for this repository; no models,
textures, fonts, audio or reference files were downloaded, imported, traced or extracted. The
cast reuses our original character design modules verbatim and changes proportions only. The kit
reuses the original generator geometry under a new palette/sign layer plus one new building.
Both packs are glTF 2.0, untextured Principled materials, and validate with zero errors. The
existing HM outputs were verified byte-identical. Baku 0.7.5 / Blender 5.3 is a GPL-3.0-or-later
build-time tool only; it is not shipped in the client. Human visual sign-off for the new cast and
kit is still required.

### The UI: a quiet game shell, not a dashboard

Only four things are persistent in the town view:

1. **Alderwick** — the town name and its resident/open-plot count.
2. **Your role** — Rowan · Farmer at first; one tap changes it. Your role is the only persistent
   statement of your place in the town.
3. **Who is here** — the three other online residents and a count; opens the people sheet.
4. **One dock** — Town, People, Roles, Invite. No card wall, no nested toolbars, no debug text.

Everything else — the first-visit invitation, the **founding preview**, Town, People, Roles and
Invite — is a **cream paper sheet** that opens from the right on desktop and from the bottom on
a phone. The sheets use a serif display face (system Palatino/Iowan/Georgia stack) with the
app's Geist body face, cream paper, forest ink, moss, terracotta and honey accents, thick enough
type for a phone at arm's length and 44 px targets.

Copy voice: plain, generous, a little dry. “Alderwick grows one neighbour at a time.” “Roles are
not a cage.” Invitations name the inviter; the town sheet names the founder; the invite sheet
shows what a resident actually gets. The "preview build" label and the preview notes keep the
prototype honest.

### Founding: the missing first step

The arrival card now has a second path besides being invited to Alderwick: **“Found a town of
your own.”** The founding sheet takes a town name, one of three marks (**Honey & oak**, **Willow
& moss**, **Dusk & slate**) and a starting role. It validates the name as you submit, then shows
**the first invitation** a neighbour would receive: the mark, the founder's line, the chosen role
and a deterministic preview invite code. The preview can be copied, edited and closed; the Town
sheet links back to it.

This is a **design preview, not a founding implementation**. No town, deed, resident record or
invitation is created, and the sheet says so. It exists so the loop people actually described —
found a town, invite residents, choose how you help — can be judged visually before chunk 2
builds it against the host.

![The founding preview: name, mark and starting role become the first invitation](images/town/alderwick-founding.jpg)

![The Alderwick resident view with the new HUD](images/town/alderwick-hud.jpg)

![Alderwick on a 390×844 phone viewport](images/town/alderwick-hud-mobile.jpg)

![Alderwick without the HUD](images/town/alderwick-scene.jpg)

## What is real in this slice

- A real WebGPU scene via One Game / TypeGPU: six Alderwick buildings (home, pantry/village
  store, barn, windmill, share bin and meeting house), a well, bench, four lanterns, notice
  board, stone path, plaza ring and meeting-house approach, 8 trees, 6 flower groups, 175
  foreground grass clumps and five recut animated residents (idle clips). The cast and buildings
  are the new Alderwick packs; nature and homestead props are existing original/CC0 assets
  already in the repo. The path, plaza ring, meeting-house approach and notice board are new
  procedural geometry. No external game art, logos, fonts, UI or extracted assets were added.
- **A real first art pass.** Alderwick's own cast recut and town-kit palette/sign pass are
  generated, committed and loaded by the scene; the new meeting house is original geometry.
  Both packs validate with zero errors and the original HM character/building outputs are
  byte-identical. Details and provenance are in the art section above; the human look is still
  pending.
- A first-visit invitation card. "Become a resident" opens role selection, "Look around first"
  enters the town without opening a sheet, and "Found a town of your own" opens the founding
  preview. In the founding sheet, name validation, mark and role choice, the first-invitation
  preview, preview-code copy, editing and returning all work. The Town sheet includes the new
  meeting-house project and a "Start a town" entry.
- Working local interactions: drag to look, wheel to zoom, role selection updating the role
  chip and the people list, invite-code copy with a 1.8 s "Copied" state, opening/closing each
  sheet, Escape to close, a focus trap inside sheets and the founding form, and focus
  restoration.
- Layout tested at 1440×900 and 390×844 with no horizontal overflow; HUD, sheet and founding
  controls are 44 px or taller. Measured in headless Chromium/WebGPU on this machine: **60 fps
  at 1440×900**, **1137 draw calls / 445 instances**, 0 asset warnings. The rise from 1026 / 408
  is the 37-primitive meeting house. The draw count is high because the building and character
  GLBs are multi-material (22–52 primitives per building, 24–29 per character); it is
  acceptable for this prototype but should be reduced before low-end devices are targeted.

## What is illustrative / not built

- **All town data is local and static.** The 5 residents, 2 open plots, four projects, online
  states, invite code and role descriptions are client-side demo data. There is no town record,
  host, room, protocol, save, session, chat, voice, persistence or multiplayer. Two browsers
  will not meet here yet.
- **"Become a resident" is a local role preview.** It does not claim a plot, create a resident
  record, or reserve the name. The invite code copies to the clipboard, but it is not a live
  invitation; the sheet says so.
- **Founding is a design preview, not an implementation.** The name, mark, starting role and
  preview code are local form state. Nothing is minted, owned, saved or sent; the preview code
  is deterministic UI copy, not a credential. Real founding, the founder's deed, resident join
  and live invitations are chunk 2.
- **The art pass is a first pass, not a final look.** The cast is a proportion recut of the
  original designs rather than a brand-new cast; the five primary buildings are re-skinned with
  new signs and only the meeting house is new geometry. There is no avatar/outfit customisation,
  texture work or facial/expression authoring yet. The generated previews and this session's
  DOM/OCR checks are not a substitute for a human eye; see “Next decision”.
- **No metaverse interoperability implementation yet.** Alderwick's assets are glTF 2.0, but
  they are not VRM avatars, and there is no WebXR/OpenXR, WebRTC/WebTransport or DID/VC code in
  this slice. Those are boundary formats for later chunks; see “Interoperability”.
- **No role mechanics.** Farming, cooking, blueprints, building permissions, plot allocation,
  shared pantry, NPC feeding, conflicts and governance are all design targets, not implemented
  systems.
- **No economy, marketplace, UGC upload/moderation, events, discovery, or portal travel.**

## Chunk plan

Chunks are ordered so we can always see and feel the next thing, and so the social game exists
before we polish isolated pieces of it.

1. **Chunk 1 — visual + UI foundation (done).** One town, one home, one common, one calm HUD,
   and the four social sheets.
2. **Chunk 1b — first Alderwick art pass + founding preview (done in this pass).** Alderwick's
   cast recut (still the original five designs), the honey/sage/slate building kit with its shop
   and share-bin signs, a new original meeting house, and the founding preview UI. This is a
   first complete pass, not a customisable avatar system or a wholly new cast; both need human
   eyes and can be pushed further.
3. **Chunk 2 — social core, for real (next).** Town records, founding and deed, resident join/invite
   links and codes, home plots, roles/permissions, presence, and persistence. Extend the
   `world-rooms` host adapter seam with a town genre or a thin town state layer rather than
   inventing a new platform. The current Alderwick UI consumes real data instead of demo data.
   First acceptance: two browsers meet in one town, an invitation makes a second resident, both
   see each other and the chosen roles across a reconnect.
4. **Chunk 3 — role loops, one shared loop at a time.** Start with a farmer growing/cooking food
   into a shared pantry; then an architect repairing a public building; then a planner allocating
   one plot. Make the contribution visible on the town sheet and felt by other residents/NPCs.
5. **Chunk 4 — self-expression and curated creation.** Avatar/home customisation (including a
   real VRM/humanoid contract for custom avatars), the creator kit, Blender Lab/asset ingestion
   with budgets, provenance, moderation and permissions.
6. **Chunk 5 — the social layer at size.** Town discovery/travel, events, friendship, groups,
   trade, governance, safety and operations.

### Why not Hubs or Vircadia for this

The earlier evaluation still stands: Hubs is a social VR platform with a pinned, older A-Frame/
Three stack and a Phoenix/Elixir + mediasoup backend; Vircadia World is an early platform with
its own state/auth stack. Neither supplies towns, residency, roles, farming, food, building
permissions or the cozy UI we need, and adopting either would replace the working host/session/
portal pieces with a bigger platform we would then have to bend toward this game. We should
borrow ideas and standards (GLB avatars, spatial presence, voice later) while continuing to
own the game client and the framework. The modular role/town work in chunk 2 is ours either way.

### Interoperability: standards, not another platform

Vircadia World is early and moving; Hubs is a community platform with its own stack and product
assumptions. Neither is a dependency we should take on for Alderwick. **Standards are useful at
the edges of the game, where assets, avatars, transport and identity cross a boundary.** They do
not define a town, residency, roles, food or governance, so the town core stays ours.

| Boundary | Standard / format | How Alderwick uses it, or will |
| --- | --- | --- |
| 3D assets | [glTF 2.0](https://www.khronos.org/gltf/) | Every Alderwick cast, building and prop is already a self-contained glTF 2.0 `.glb` (skinned characters with animation clips; untextured PBR materials). This is the asset contract before any customisation layer. |
| Portable avatars | [VRM](https://vrm.dev/en/) (glTF 2.0 based) | A later target for player-created avatars, humanoid bone mapping, expressions and spring bones. Our current 15-joint storybook rig is **not VRM-ready**; a VRM path needs a full humanoid mapping and is a chunk 4 decision, not something to half-adopt now. |
| Material / asset options | glTF extensions such as [`KHR_materials_variants`](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_variants), [`KHR_animation_pointer`](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_animation_pointer) and [`KHR_xmp_json_ld`](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_xmp_json_ld) | Useful for outfit/material variants, richer animation and provenance metadata when the avatar/home customiser arrives. Check engine support before adopting an extension; assets remain usable without it. |
| XR | [WebXR](https://www.w3.org/TR/webxr/) in the browser; [OpenXR](https://www.khronos.org/openxr/) for native runtimes | Deferred until VR is a real requirement. The same glTF assets and host/session model should survive a later XR view; we do not need Hubs to test that path. |
| Real-time media and data | [WebRTC](https://www.w3.org/TR/webrtc/) (voice/video), [WebTransport](https://www.w3.org/TR/webtransport/) (low-latency data) | Candidate transport for proximity voice and future high-frequency state. The town core should be transport-agnostic; a standalone SFU can be added after presence and permissions exist. |
| Portable identity and claims | W3C [DID Core](https://www.w3.org/TR/did-core/) and [Verifiable Credentials](https://www.w3.org/TR/vc-data-model-2.0/) | A future route for portable residency/deed/contribution claims alongside the existing Nostr identity. Not a replacement for the host's authority, and not how the town is constituted. |

The boundary rule: **standard file formats and protocols at the edges, our own authoritative town
state in the middle.** A glTF avatar or a DID claim can arrive from elsewhere; it does not get to
declare itself a resident, allocate a plot or change a role. The town/host checks that.

## Next decision

The first full Alderwick visual pass is now in place and needs your eyes:

1. **The look.** Do the recut cast (still the same five characters, now 1.52–1.62 m), the
   honey/sage/slate kit, the PANTRY / SHARE / HALL signs and the meeting house feel like the
   right direction? Is a proportion recut enough, or do you want a wholly new or more
   customisable cast as the next art move? (A VRM/humanoid contract would be the serious version
   of that.)
2. **The next build.** I would start **chunk 2** and make the town real: records, founding/deed,
   live invitations, residents, plots, roles/permissions, presence and persistence on the
   existing host/session/portal seam. The UI, including the founding preview, is ready to be
   wired to it. That is the first slice where two browsers meet in one town.
3. **Standards.** glTF 2.0 is already the asset contract. VRM avatars, WebXR/OpenXR, WebRTC/
   WebTransport voice and DID/VC claims stay as later boundary work until a concrete feature
   needs them; no Hubs or Vircadia port.

## Reproduce

```sh
cd gameweb
bun install
one dev          # open http://localhost:3100/lab/town
# or: one check && one test && node scripts/test-unit.mjs && one build
```

The art packs can be rebuilt independently of the web build:

```sh
. ./bin/activate-hermit

# Cast recut: GLBs + self-check + previews (Baku optional) + Khronos + manifest
bash scripts/world-assets/alderwick-characters/run.sh

# Town kit: six GLBs + previews + validation + manifest (Baku 0.7.5 required)
bash scripts/world-assets/alderwick-kit/run.sh
```

The 5 Alderwick helper tests cover the role set, the resident set/self, the invite format, the
rule that choosing a role changes only your own place, town-name validation and the deterministic
founding preview invitation. The gameweb suite is **169/169**. Browser audits are temporary
Playwright scripts covering both the resident flows (arrival → role → HUD → camera drag/zoom →
Town → Invite copy → People → mobile) and founding (empty/invalid names, mark and role choice,
preview, code copy, edit, Escape, access from the Town sheet, mobile). They exercised no real
model or multiplayer service. Human visual review is still required — this session's model could
not view the images directly and used DOM, pixel and OCR checks, which verify legibility and
layout, not whether the scene is beautiful.
