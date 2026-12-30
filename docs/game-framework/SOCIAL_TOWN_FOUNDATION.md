# Alderwick — social-town visual + UI foundation

**Status:** chunk 1 visual/UI prototype (2026-12-30) · route `/lab/town` · local and illustrative, not connected to a host

This is the first visual and interface pass for the direction we settled on:

> **Second Life / VRChat social possibility + Harvest Moon / Animal Crossing warmth, in a
> multiplayer town that people build and invite each other into.**

The base we had was a Harvest Moon farm game packed into a large feature HUD, with the social
and town-building part still to come. This pass does not add town mechanics. It tries to answer
the first question in the right order: **what does the game people will actually see feel and
look like?**

![Alderwick: invitation, resident HUD, roles and invitation sheet](images/town/alderwick-foundation.jpg)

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
  notice board to a common with a well, bench and lanterns; the village store and the barn look
  on from behind it, with the windmill further back. Far hills stay blue and soft.
- The sun travels *towards* the valley from the camera's side, so timber and plaster façades
  are lit and legible while the distance keeps aerial perspective. Cool blue-green ridges and
  warm amber windows do the shaping; the colour grade is mild, not a filter.
- Wind is visible in 175 foreground grass clumps, and the path, the notice board and the stone
  ring around the well are new geometry built for this scene.
- The camera is lower and closer than a map view, can be dragged slightly, and gently zooms;
  it keeps the home→common composition in frame.

**This pass did not redesign the character or building assets.** The five residents and the
town buildings are the existing original chibi cast and HM-inspired pack, used as placeholders
to solve layout, light and UI. A new original cast (the next visual decision) should decide how
close we stay to chibi and how much customisation/self-expression avatars get. The town kit
should follow it. The UI is built to survive that swap unchanged.

### The UI: a quiet game shell, not a dashboard

Only four things are persistent in the town view:

1. **Alderwick** — the town name and its resident/open-plot count.
2. **Your role** — Rowan · Farmer at first; one tap changes it. Your role is the only persistent
   statement of your place in the town.
3. **Who is here** — the three other online residents and a count; opens the people sheet.
4. **One dock** — Town, People, Roles, Invite. No card wall, no nested toolbars, no debug text.

Everything else is a **cream paper sheet** that opens from the right on desktop and from the
bottom on a phone. The sheets use a serif display face (system Palatino/Iowan/Georgia stack) with
the app's Geist body face, cream paper, forest ink, moss, terracotta and honey accents, thick
enough type for a phone at arm's length and 44 px targets.

Copy voice: plain, generous, a little dry. “Alderwick grows one neighbour at a time.” “Roles are
not a cage.” Invitations name the inviter; the town sheet names the founder; the invite sheet
shows what a resident actually gets. The visual-foundation label and the invite's “preview code”
note keep the prototype honest.

![The Alderwick resident view with the new HUD](images/town/alderwick-hud.jpg)

![Alderwick on a 390×844 phone viewport](images/town/alderwick-hud-mobile.jpg)

![Alderwick without the HUD](images/town/alderwick-scene.jpg)

## What is real in this slice

- A real WebGPU scene via One Game / TypeGPU: home, store, barn, windmill, shipping bin, well,
  bench, four lanterns, notice board, stone path and plaza ring, 8 trees, 6 flower groups, 175
  foreground grass clumps and 5 animated residents (idle clips). All GLBs are existing original
  or CC0 assets already in the repo; the path, plaza ring and notice board are new procedural
  geometry. No external game art, logos, fonts, UI or extracted assets were added.
- A first-visit invitation card; "Become a resident" opens role selection, "Look around first"
  enters the town without opening a sheet. The arrival is the invitation side of the loop.
- Working local interactions: drag to look, wheel to zoom, role selection updating the role
  chip and the people list, invite-code copy with a 1.8 s "Copied" state, opening/closing each
  sheet, Escape to close, a focus trap inside sheets, and focus restoration to the control that
  opened the sheet.
- Layout tested at 1440×900 and 390×844 with no horizontal overflow; HUD and sheet controls are
  44 px high. Measured in headless Chromium/WebGPU on this machine: **60 fps at 1440×900**, 1026
  draw calls / 408 instances, 0 asset warnings. The draw count is high because the existing
  building and character GLBs are multi-material (35–52 primitives for a store/farmhouse, 25–27
  for a character); it is acceptable for this prototype but should be reduced before low-end
  devices are targeted.

## What is illustrative / not built

- **All town data is local and static.** The 5 residents, 2 open plots, projects, online states,
  invite code and role descriptions are client-side demo data. There is no town record, host,
  room, protocol, save, session, chat, voice, persistence or multiplayer. Two browsers will not
  meet here yet.
- **"Become a resident" is a local role preview.** It does not claim a plot, create a resident
  record, or reserve the name. The invite code copies to the clipboard, but it is not a live
  invitation; the sheet says so.
- **No town founding flow.** Creating a town, choosing a region/kit, the founder's deed and the
  first invitation are the next UI/mechanics slice. Nothing here mints or owns a town.
- **No new character/building art pass** — see above. This is a composition and UI foundation,
  not the final look of the cast or the final town kit.
- **No role mechanics.** Farming, cooking, blueprints, building permissions, plot allocation,
  shared pantry, NPC feeding, conflicts and governance are all design targets, not implemented
  systems.
- **No economy, marketplace, UGC upload/moderation, events, discovery, or portal travel.**

## Chunk plan

Chunks are ordered so we can always see and feel the next thing, and so the social game exists
before we polish isolated pieces of it.

1. **Chunk 1 — visual + UI foundation (this slice).** One town, one home, one common, one calm HUD,
   and the four social sheets. Lock the direction with a human look.
2. **Chunk 1b — original visual pass (recommended next).** New original cast (chosen style and
   customisation hooks), a home/town kit built for player ownership, new hero props and a
   performance pass on multi-material assets. This is where “make graphics look good” really
   lands; this slice only clears the stage for it.
3. **Chunk 2 — social core, for real.** Town records, founding and deed, resident join/invite
   links and codes, home plots, roles/permissions, presence, and persistence. Extend the
   `world-rooms` host adapter seam with a town genre or a thin town state layer rather than
   inventing a new platform. The current Alderwick UI consumes real data instead of demo data.
   First acceptance: two browsers meet in one town, an invitation makes a second resident, both
   see each other and the chosen roles across a reconnect.
4. **Chunk 3 — role loops, one shared loop at a time.** Start with a farmer growing/cooking food
   into a shared pantry; then an architect repairing a public building; then a planner allocating
   one plot. Make the contribution visible on the town sheet and felt by other residents/NPCs.
5. **Chunk 4 — self-expression and curated creation.** Avatar/home customisation, the creator
   kit, Blender Lab/asset ingestion with budgets, provenance, moderation and permissions.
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

## Next decision

This needs your eyes more than another pass in the dark:

1. **Does the direction feel right?** Home on the ridge, a lived-in common, blue distance,
cool/warm golden light, quiet HUD, cream sheets, this voice.
2. **What happens to the cast?** Keep the cozy chibi cast (it fits Animal Crossing/Harvest Moon
and is fast to extend) or move to a new, more natural and more customisable original cast for
the Second Life/VRChat side of the brief? That is the biggest remaining visual fork.
3. **What comes next?** I would do **1b (the original cast/home/town art pass)** before town
mechanics, because this is still placeholder art. If the direction is approved and you would
rather see the world become real first, chunk 2 can start immediately instead; the UI is ready
for it.

## Reproduce

```sh
cd gameweb
bun install
one dev          # open http://localhost:3100/lab/town
# or: one check && one test && node scripts/test-unit.mjs && one build
```

The 3 new helper tests cover the role set, the resident set/self, the invite format and the rule
that choosing a role changes only your own place; the client suite is **167/167**. The browser audit is a temporary Playwright
script (arrival → role → HUD → camera drag/zoom → Town → Invite copy → People → mobile, with
screenshots); it exercised no real model or multiplayer service. Human visual review is still
required — this session's model could not view the images directly and used DOM, pixel and OCR
checks, which verify legibility/layout, not whether the scene is beautiful.
