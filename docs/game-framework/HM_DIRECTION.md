# Harvest Moon direction — reference study, shipped passes and mechanics roadmap

Decision record for the 2026-12-29 passes on `/lab/world`; companion to
[ART_DIRECTION.md](ART_DIRECTION.md). The user's feedback was that the world still felt too
procedural, that the Pocket read like a debug list, and that the game should feel closer to
Harvest Moon / Story of Seasons in **UI, story and game mechanics**, not just colour.
The follow-up animal pass replaced the 2.5D reference art with an original animated 3D farm cast
(Biscuit the dog, Nutmeg the hen, Clover the cow and Poppy the sheep) and kept the new systems
host-authoritative.

## Reference study

Two public repositories were examined as references for this pass:

- [`ChrisNonyminus/hmawl`](https://github.com/ChrisNonyminus/hmawl) — a community
  **disassembly/decompilation** of *Harvest Moon: A Wonderful Life* (GameCube). The repository is
  assembly and build tooling; it contains no art/audio asset set, has no licence file, and is not a
  source we can copy code or text from into this project.
- [`aziib/SoSAWL-androidport`](https://github.com/aziib/SoSAWL-androidport) — a **GPL-3.0** Android
  recompilation of *Story of Seasons: A Wonderful Life* with a dual-screen companion layer. Its
  public README lists what the companion shows: a live map of the player, villagers and animals;
  season/day/time/weather; gold, stamina and fullness; and a description of the item or character
  selected in the menu. It ships **no game data or art**; the player must own the Steam game. Its
  cheat menu also confirms the original system set: farmer stamina/energy/hunger/bag/gold, crop
  growth/fertiliser, friendship with people/dogs/cats, and barn/coop friendship, health, fodder,
  cleanliness and stress. GPL-3.0 code is not vendored; only the conceptual feature shape is used.

We also checked the earlier visual-toolchain options in [ART_DIRECTION.md](ART_DIRECTION.md):
GhibliGenerator (GPL-3.0 Blender addon) remains reference-only; TypeGPU is already the engine under
One Game; open-licensed packs stay CC0-only (`Quaternius` nature kit already integrated, Poly
Haven/ambientCG textures for a future pass).

The four additional agent-oriented 3D tools shared afterwards (`world-taste`, `blender-skills`,
`bob`, `sculta`; all MIT) are general production/QA tools, not Harvest Moon asset sources; their
fit for a future animals/buildings pass is evaluated in
[ART_DIRECTION.md § 3D world-building tools reviewed](ART_DIRECTION.md#3d-world-building-tools-reviewed-follow-up-same-day).

**Third reference set — Back to Nature decomp + HD pack (this pass).** The user supplied
[`dpchamps-vibe-city/back-to-nature-decomp`](https://github.com/dpchamps-vibe-city/back-to-nature-decomp)
(PSX SLUS-01115, git `c77a66f`, 473 C files, no licence) and `HM_BTN_HD_PACK.zip` (19 MB). Both were
read programmatically as reference only. The decomp is a 100%-matching decompilation with useful
system evidence but **no art, maps, message text or reusable code/data**: animal records expose
affection, grazing, sickness, growth, product timers and positions; resident records separate
friendship from affection and keep a talk interval; the calendar/day-change, data-driven event table
and tool-tier patterns are visible. The HD pack is a DuckStation texture-replacement pack with
**no 3D geometry**: 922 WebP images (272 upscaled texture pages, 102 named item icons, 107
hash-named menu glyphs, 338 player and 103 dog sprite frames) plus a 13,407-line alias config. It
has no licence either. The gate names/poses are useful only as a reminder of state and frame
coverage; nothing was sampled, traced, vectorised or imported. The full evidence with file/line
citations is in [BTN_REFERENCE.md](BTN_REFERENCE.md). It shaped this pass's animal behaviours
(Biscuit's talk/affection, ambient hens/cows/sheep) and the livestock-care roadmap below.

**Boundary.** The reference confirms *what* the systems are, not a licence to copy them. All names,
places, dialogue, items, icons, models, textures and code in this repo are original. If a closer
visual match is wanted, screenshots of the Pocket/item menu, friend page, animal page, calendar and a
chapter/story scene from a legitimately owned copy are the most useful reference; the game files or
extracted assets are not.

### What the reference systems actually are

Observed in the public repository READMEs/features and the port's companion description (conceptual
summary only; no source code, text or assets copied):

| System | What the original does | Why it matters here |
| --- | --- | --- |
| **Bag / inventory** | A grid of item icons with counts; selecting an item opens a card with icon, name, description, quality and price; tools occupy their own slots | Our old Pocket was a dot-separated `Pocket: turnip × 2 · carrot × 1 …` string; a grid + item card is the correct reading model |
| **Health / energy** | Separates **stamina** from **fullness**; food restores bars; gold is separate | Our host has one `energy` pool; fullness is a possible later mechanic, not to be faked in UI |
| **Villager friendship** | Heart levels per villager; talking and gifts raise them; friend pages show hearts; some events/recipes depend on them | QoL and story texture; can be derived from real host actions |
| **Animals** | Barn (cows/sheep) and coop (chickens) with hearts, health, stress, feed/pet/collect loops; animal pages | A major, separate host + 3D asset build; not the same as filling a UI card |
| **Calendar / seasons / festivals** | Day, weather, season and festivals drive crops, requests and town events; chapters advance over years | We already have shared days, weather and seasons; festivals are a natural next host feature |
| **Chapters / life milestones** | Story chapters over the years, marriage, a child and farm growth | Our Journal chapters are currently narrative framing; real milestones need host state |
| **Requests** | NPC requests and deliveries with rewards, sometimes time-limited | We already have host quests/quest chains/timers; the tracker now reads like a request card |

## Status against the reference (honest)

| Reference system | In our base before this pass | Status after this pass |
| --- | --- | --- |
| Farming, tools, crops, seasons, weather, cooking, shipping, coins, energy | Real host systems (already present) | Unchanged, host-authoritative |
| Requests / quests / trades | Real host systems (already present) | Rewritten quest/dialogue voice + request-card UI; host semantics unchanged |
| Bag / item card | Text counts in the Pocket | **Shipped:** icon grid, page navigation, selected-item card, seed packet picker, tool belt |
| Villagers as characters | Names, avatars, needs, dialogue rules, quests | **Shipped (presentation):** neighbour cards, Journal villager cards with original bios and requests |
| Chaptered story | No story layer | **Shipped (narrative only):** Journal with Larkspur Hollow, Bram's letter, Chapter 1 and live goals; future chapters are teasers/prose, not mechanical milestones |
| Villager friendship hearts | None | **Shipped — host-authoritative first slice:** one accepted talk per NPC per host day, each trade and each real quest completion raise persisted points; `self.friendship` exposes hearts; Nearby and Journal render them. Gifts/likes and heart-gated dialogue are next. |
| Livestock / pets | None | **Shipped as cast + companion, not yet a care loop:** original animated 3D dog (Biscuit), hen (Nutmeg), cow (Clover) and sheep (Poppy) live in the Garden as host NPCs; Biscuit is talkable and uses real friendship points; the other three are silent ambient actors. Feed/collect, health/stress and produce items are still to build. |
| Festivals / town events | None | **Not built** (shared calendar/weather is the foundation) |
| Marriage / child / family | None | **Not built**, and deliberately out of scope until the earlier life-sim loops exist |
| Foraging, mining, fishing, crop quality/fertiliser | None | **Not built**; food/energy and quality are candidate next increments |

## Shipped in the second pass (UI + narrative)

- **Pocket inventory** (`PocketPanel.tsx`, `helpers.ts`, `hm-theme.css`): 5-column icon-slot pages (ten stacks per
  page, prev/next pager), owned seeds then harvested produce then dishes then remaining items, ink count badges,
  dashed empty slots, selected-item description card, shipping from the selected produce/dish card, compact coin
  purse/energy/seed rows, tool belt and coin-priced upgrade slots. Owned-item model:
  `pocketInventoryEntries()` in `helpers.ts`; original item art in `HmItemIcon.tsx` (15 crop glyphs, 15 seed packets,
  six steel/copper tools, three dishes, 11 interface marks). Screenshot:
  [images/one-game-world-lab-pocket-inventory.jpg](images/one-game-world-lab-pocket-inventory.jpg).
- **Neighbour cards** (`NearbyPanel.tsx`): monogram medallion, name, role tag, one live activity line; coordinates and
  needs stay in debug/title data. Friendship hearts appear when the host sends them.
- **Journal** (`MenuModal.tsx`, `JournalTab.tsx`, `story.ts`, `hm-journal.css`): a sixth menu tab with original
  Larkspur Hollow framing, Bram's letter, Chapter 1 goals derived from real inventory/quest/shipment state, villager
  cards and prose teasers for later seasons/years. No copied names, places or story text. Screenshot:
  [images/one-game-world-lab-journal.jpg](images/one-game-world-lab-journal.jpg).
- **Requests** (`QuestTracker.tsx`): request card with item glyph/pips, reward chips, compact timer/step, accessible
  labels; host quest rules untouched.
- **Demo voice and content** (`services/world-rooms/examples/local.json`, `packages/game-mmorpg/src/demo.ts`):
  original dialogue for Bram, Wren, Pip, Tilly and Moss; Bram's quest keeps id `turnip-errand` and its need/reward,
  retitled `A turnip for the welcome table`; tests updated for the new copy.
- **Friendship hearts** (`packages/game-mmorpg`, host + tests): see the next section.

### Friendship hearts (host-authoritative first slice)

Village friendship is real saved state, not a HUD overlay. Each world can opt in with
`friendship: { enabled, talkGain, tradeGain, questGain, max, hearts }` (demo default
`{ talkGain: 2, tradeGain: 2, questGain: 10, max: 100, hearts: 5 }`). Points come only from host-accepted
actions:

- the first successful talk with an NPC per player per host day (`+talkGain`); a second talk that day adds
  nothing, and the day key (`garden:<calendar day>` in calendar Gardens, `utc:<epoch day>` otherwise) is
  persisted so a restart cannot repeat the gain;
- every successful trade (`+tradeGain`) and every real dialogue-tree quest completion (`+questGain`,
  repeatables included); failed/rate-limited talks, failed trades and incomplete hand-ins add nothing;
- the cap clamps points and never blocks an action. `world:interest.self.friendship` exposes
  `{ npcId, name, points, max, hearts, maxHearts }[]` in NPC order (only when enabled; zero rows included,
  `[]` without NPCs). `hearts = floor(points * maxHearts / max)`.

State persists per player in `StoredPlayer.friendship` / `friendshipTalkDays`, validates on load, keeps old
saves at zero, drops/clamps rows for NPCs the config removed, and is cleared for worlds that disable the
feature. It is host-local: not in soft exports, portals, manifests or `/worlds`, so it cannot travel
between hosts. The client's `snapshot().friendship` (from interest) feeds the Nearby neighbour rows
(`world-lab-friendship-<npcId>`) and Journal villager cards (`world-lab-journal-friendship-<key>`) through
`HmHearts`; the host owns all points and filled-heart counts. The demo config is in both worlds of
`services/world-rooms/examples/local.json` and `packages/game-mmorpg/src/demo.ts`.

**Not yet in this slice:** gifts, per-villager likes/dislikes, heart-gated dialogue or events, and decay. The
roadmap below keeps those as the next relationship step. The live demo host was restarted on the new code
and config while preserving the saved Traveler; live smoke showed Wren/Moss/Pip/Bram/Tilly names, five
friendship rows at 0/5 hearts, and the existing Pocket/Journal/HUD on the fed build.

## Shipped in the animal pass (original 3D cast + companion)

**Reference verdict.** The user's [Back to Nature decomp](https://github.com/dpchamps-vibe-city/back-to-nature-decomp)
and `HM_BTN_HD_PACK.zip` were treated as reference only. The decomp has no licence and no art/data; the HD pack
is a DuckStation 2.5D replacement pack (272 texture pages, 102 named icons, 107 menu glyphs, 338 player and 103 dog
sprite frames) with **no meshes, rigs or animations** and no licence. Nothing from either is in the repo, build or
runtime; "2.5D → 3D" here means authoring new models, not converting sprites. The evidence and reuse boundaries
are in [BTN_REFERENCE.md](BTN_REFERENCE.md).

**Original asset pack** ([README](../../scripts/world-assets/hm-animals/README.md),
[manifest](../../gameweb/public/world-assets/hm/animals/manifest.json)): four new skinned glTF 2.0 GLBs with
procedural geometry, flat Principled materials, no textures/UVs/external files and hard skin weights. They face
`+Z`, stand on `y = 0` at the feet centre and fit the ultra-chibi human cast (1.3 m) at the ~12 m camera.

| Asset | Character | Height / length | Tris | Joints | Clips | Bytes |
| --- | --- | --- | --- | --- | --- | --- |
| `dog.glb` | **Biscuit** — honey/cream floppy-eared pup, cream muzzle/chest/socks, red collar with leaf tag | 0.740 m / 0.960 m | 5,688 | 17 | Idle 2.4 s, Walk 1.0 s, Run 0.8 s | 618,116 |
| `hen.glb` | **Nutmeg** — buff speckled hen, four-lobed red comb, golden beak/feet, fan tail | 0.480 m / 0.505 m | 5,696 | 14 | Idle 2.4 s, Walk 1.0 s | 621,092 |
| `cow.glb` | **Clover** — cream cow with chocolate patches, pink muzzle, ivory horns, red collar and brass bell | 1.325 m / 1.379 m | 5,992 | 18 | Idle 2.4 s, Walk 1.0 s | 627,892 |
| `sheep.glb` | **Poppy** — cream wool cloud over mocha face/legs, curled ram horns, brass bell | 0.925 m / 0.994 m | 6,280 | 19 | Idle 2.4 s, Walk 1.0 s | 672,740 |

Total 2,539,840 bytes (2.54 MB); every GLB is far inside the 12k-triangle / 2 MB budget. `Idle` and `Walk` loop
seamlessly in place; `Root` is never animated, feet are grounded at keys and the validator checks sub-key foot
clearance (at most +1.7 cm on dog Walk; Run reaches +4.2 cm). The hen's peck/look-around is folded into `Idle`.
Previews are Baku renders of the real GLBs: four 1024×768 hero shots and four 1960×682 turnarounds under
`gameweb/public/world-assets/hm/previews/animals/`, plus
[images/one-game-world-lab-farm-animals.jpg](images/one-game-world-lab-farm-animals.jpg).
`bash scripts/world-assets/hm-animals/run.sh` rebuilds GLBs, previews, validation and manifest; the validator
confirms byte-identical rebuilds, and Khronos glTF-Validator reports 0 errors / 0 warnings / 0 infos / 0 hints.

**Host + client wiring.**

- `SUPPORTED_NPC_AVATARS` now includes `dog`, `hen`, `cow` and `sheep` alongside `wren`, `gardener` and
  `merchant`; invalid avatar names still fail startup. Animal rows use the existing NPC/route/interest/talk
  mechanics — no new commands or persistence fields.
- The Garden demo (in both `packages/game-mmorpg/src/demo.ts` and `services/world-rooms/examples/local.json`)
  gains **Biscuit** (`biscuit`, dog, talkable with six original action lines) and silent ambient **Nutmeg**
  (`nutmeg`, hen), **Clover** (`clover`, cow) and **Poppy** (`poppy`, sheep). The Plaza stays human-only. The
  side-yard loop at (-11,-16)/(-6,-16)/(-6,-12)/(-11,-12) is clear of collision boxes and crop plots; the other
  three loop by the coop, barn and meadow.
- `/lab/world` preloads all four animal rigs and maps the demo cast ids to them (`NPC_RIG_GLBS`, `NPC_CAST_RIGS`,
  `NPC_AVATAR_RIGS`). Animal rigs load only their guaranteed Idle/Walk clips; a missing Run maps to Walk and any
  other missing state to Idle, so animals never fail the whole load and silently fall back to a villager. NPC animation uses the existing host-speed-driven
  Idle/Walk selection; the dog's Run clip is available for a future faster state.
- Nearby lists all nine Garden neighbours with their role tag and hearts; the Journal gains a **Companions** card
  for Biscuit (`world-lab-journal-companion-biscuit`, farm-dog bio and the same `HmHearts` row) while keeping the
  five villager cards. Animal cards truthfully show 0/5 until host points reach a heart threshold.
- **Biscuit's friendship is real host state, not a UI fake.** His first accepted talk per host day adds
  `talkGain` (2 by default) through the shipped friendship feature; repeat talks that day and talks to the silent
  hen/cow/sheep add nothing. With the demo default `max: 100`, the first talk is +2 points and 0/5 hearts until
  20 points (a quest/trades or five days of talks); on an isolated `max: 10` host the same talk moved Nearby and
  Journal from `0 of 5 hearts` to `1 of 5 hearts`. Gifts, petting-specific gains and animal care points are not
  built yet.
- **Interaction regression caught and fixed.** The first real-browser animal run found Biscuit's original
  `(-7,-10)…(7,-8)` loop overlapped the plots' 2 m interaction band: beside him, E offered **“Claim plot”**
  instead of talking. His loop moved to the clear side yard and `npc-avatars.test.ts` now asserts that a player
  within `NPC_TALK_RANGE` of any point on his route cannot also be within a plot's interaction range (with a 0.75 m
  snapping margin). The browser rerun showed `E — Talk to Biscuit` and a real talk result.

## Mechanics roadmap (what to build for real, in order)

1. **Villager friendship (first slice shipped).** Host tracks points per player per NPC; one talk per day,
   trades and completed quests raise them; interest exposes hearts; neighbour cards and the Journal show them.
   **Next:** gifts, per-villager likes/dislikes and heart-gated dialogue/events. This is real state, not a UI
   overlay.
2. **Livestock care and produce (next after this pass).** The original barnyard cast is now in the Garden as
   ambient/companion NPCs (Biscuit, Nutmeg, Clover, Poppy), so the visible gap is closed. Next: host-authoritative
   feed/pet/collect commands, daily care state (affection, feeding, health and produce readiness), produce items
   (egg, milk, wool), interaction prompts and a small animal-care card. Keep breeding/pregnancy out of v1; use our
   own numbers rather than copying reference tables. The `BTN_REFERENCE` brief's P0 is the design input.
3. **Festivals and town calendar.** A shared-calendar event (the Lantern Festival already hinted at in the Journal)
   with host-scheduled window, decorations, NPC dialogue and one small cooperative or personal activity. Must be
   host-clock-driven like weather/seasons; no client-only festival state.
4. **Relationship depth and life milestones.** Gifts/likes, heart-gated requests/dialogue, then farm upgrades;
   marriage/child only after the core loops feel alive. Each step needs save/load, tests and two-client runs.
5. **More life-sim activities.** Crop quality/fertiliser, foraging, fishing or mining would add variety; pick one,
   make it host-authoritative, and give it an original asset set rather than cloning the reference.

Ordering matters: each of these is a gameplay feature with persistence and tests, not a skin. Shipping a heart that
does not move on real actions would be worse than waiting.

## Verification for round two (inventory, Journal, friendship)

- Client: `one test` / `node scripts/test-unit.mjs` **149 pass, 0 fail** (125 existing + 8 atmosphere palette +
  5 Pocket-inventory + 11 Journal tests); `one check` 0 errors/warnings; `one build` success.
- Host: `pnpm --filter @creaton/world-rooms test` **516/516** (507 prior + 9 friendship tests) and
  `pnpm --filter @creaton/game-mmorpg test` **112/112**; both host typechecks clean. The friendship
  suite covers config bounds/demo equality, disabled-world shape, UTC and Garden day keys, tree talk/quest
  rules, trade/cap/heart math, malformed/old saves, pruning/clamping and zero/no-NPC payloads.
- Live sandbox host (new data, rain, daytime) at 1400×1000 and 390×844: 0 page/console errors; six menu tabs all open
  with no horizontal overflow; Journal goals derive from the real saved inventory/quest/shipment (3 done, 1 in hand in
  the seeded run); Pocket shows six owned stacks, selected-item card and zero sub-44 px mobile targets; empty Pocket
  shows ten dashed slots and the empty-state copy. Desktop centre hit-tests to the 3D canvas; plot selection toggles.
  The Journal and Nearby show five 0/5 heart rows when the host sends zero rows.
- Live heart test on an isolated host with `friendship.max = 10`: walking to Bram and pressing E produced a real
  talk result, `bram.points: 2, hearts: 1`, and the Nearby and Journal rows both changed to `Bram: 1 of 5
  hearts` with 0 page errors. The host worker's real-WS run independently showed a repeatable quest completion
  (22 points → 1 heart), second-same-day talk `+0`, Pip trade gains and persistence across a host restart.

## Verification for the animal pass

> Framework v1 (2026-12-30) later raised the host suite to 524/524 (515 integration + 9 simulation) and the client to
> 153/153, and added 23 browser world-SDK tests and 30 gallery tests. The counts below record the animal pass at the
> time it shipped; see [FRAMEWORK_V1.md](FRAMEWORK_V1.md) for the current gates.

- **Asset pack:** four GLBs, 2,539,840 bytes total; 5,688 / 5,696 / 5,992 / 6,280 tris; 17 / 14 / 18 / 19 joints;
  heights 0.740 / 0.480 / 1.325 / 0.925 m with feet at y=0; 5,688–6,280 tris; no textures, images or external files.
  An independent re-parse confirmed clip names (`Idle` 2.4 s, `Walk` 1.0 s, dog `Run` 0.8 s), exact loop endpoint
  closure, bounds and zero missing assets. Khronos glTF-Validator reported **0 errors / 0 warnings / 0 infos / 0
  hints** on all four; the pack validator confirms four byte-identical rebuilds. The 4 hero + 4 turnaround previews
  are present (1024×768 and 1960×682). `bash scripts/world-assets/hm-animals/run.sh` rebuilds the pack.
- **Host:** `pnpm --filter @creaton/world-rooms check && test` → **518/518** (509 integration + 9 simulation; 516
  prior + two new animal tests); `pnpm --filter @creaton/game-mmorpg check && test` → **112/112**. Combined **630**.
  The new tests cover avatar names/error text, demo/example parity for all four animals, Biscuit's six original
  action lines, a real +2 talk, silent-animal `npc_no_dialogue` rejection and zero friendship rows, loop starts and
  speeds, example-vs-demo equality, and Biscuit's loop clearance from crop-plot interaction focus.
- **Client:** `one check` → 0 errors, 0 warnings; `one test` → **150/150** and `node scripts/test-unit.mjs` →
  **150/150** (149 prior + one Journal companion-card test); `one build` succeeds.
- **Isolated-host browser audits** (fresh data dir, desktop 1400×1000 + touch mobile 390×844, both run with
  throwaway identities): all four animal GLBs returned HTTP 200 `model/gltf-binary`; the client loaded eight NPC rigs
  (`bram`, `cow`, `dog`, `hen`, `pip`, `sheep`, `tilly`, `wren`) with `npcAvatarFallback: false`; all nine Garden NPCs
  appeared in Nearby with the right demo rigs and `animal` role tags. Each animal entered `walk` and its `Walk` clip
  while moving (observed 3.2–5.8 m of travel over the sample), at 0.7 / 0.9 / 1.2 / 0.8 m/s. Desktop and mobile had
  zero page/console errors, no horizontal overflow (1400 and 390 px), the scene centre hit-tested to the canvas,
  Journal showed five villager cards plus the **Companions** Biscuit card at 0/5, and the mobile Journal scrolled
  without horizontal overflow.
- **Real talk + hearts:** the desktop audit walked to Biscuit, read `E — Talk to Biscuit`, pressed E, and got one
  accepted talk. On the standard host (`friendship.max: 100`) Biscuit's row gained +2 points and stayed 0/5 hearts
  (20 points per heart); the Nearby and Journal labels remained `Biscuit: 0 of 5 hearts`. On an isolated
  `friendship.max: 10` host the same single talk produced `points: 2, hearts: 1`, and both Nearby and Journal changed
  to `Biscuit: 1 of 5 hearts`. No client-side points are stored or faked.
- **Route regression caught in the browser:** the first run (before the fix) ended with the dog beside the player but
  the prompt reading `E — Claim plot` because his original loop was inside plot interaction range. The host tests
  checked the host talk command but not the client's E focus. The loop moved to
  `(-11,-16)/(-6,-16)/(-6,-12)/(-11,-12)` and the host test now guards plot clearance; the rerun showed
  `E — Talk to Biscuit`, the talk succeeded, and the same route was verified again in the final sandbox run.
- **Live host:** after merging, `/tmp/creaton-try/host.json` was sync'd from the repo example while preserving the
  live-only `spawn`, `npcPlayerAvoidance`, `npcSeparation`, description and Garden `interactionRange` fields; the
  host was restarted with the existing `/tmp/creaton-try/data-live` and the same `creaton-demo` id. `Traveler
  ee4734`'s saved record was byte-identical before and after (full-record SHA-256 unchanged) and the host kept all
  existing players. A final live browser audit at `:3100`/`:4200` (throwaway identity, inspect-only) showed nine
  neighbours, all eight rigs, all four GLBs served, all four animals walking, the Journal companion at 0/5, no page
  errors, no overflow at 1400 or 390 px, and the canvas centre present. The live host's only console 404 is the
  pre-existing missing `/favicon.ico` from `one serve`, ignored by the audit.

## Reference limits and what would help next

- No image-capable model reviewed the screenshots; decisions rest on computed styles, DOM geometry, pixel statistics,
  code review and the judges' reports from the first pass. A human should walk the real build.
- **What the 2.5D references can and cannot give us.** The HD pack contains upscaled PSX textures, item/menu icons
  and player/dog sprite frames, **not 3D meshes, rigs or animation data**, and neither it nor the decomp has a
  licence. Our "2.5D → 3D" conversion is therefore original re-authoring (new geometry, palettes, rigs and clips),
  not a conversion of their files; nothing from them was traced, sampled, imported or shipped. The pack's item
  taxonomy and state/frame coverage, and the decomp's animal-record fields (affection, grazing, sickness, growth,
  product readiness; separate friendship/closeness counters), informed the roadmap and the animal design brief.
- **What would help next.** Screenshots from a legitimately owned copy of the Pocket/friend/animal-care screens would
  let a human-informed pass match composition and flows more closely without copying assets. The earlier crop roster
  predates this animal pass and keeps its existing FoMT-inspired names (for example the four flower crops), while the
  new animals use original names; a broader name/content audit is a sensible follow-up if this becomes public.
- The original game's fullness, quality, animal stress and festival calendars are not in our host yet; we did not
  invent UI for them. Animal care/produce, heart-gated dialogue and festivals are the honest next steps in the
  roadmap; the current animal hearts row for the three silent ambient animals stays at 0/5 until a care system
  gives them gains.
