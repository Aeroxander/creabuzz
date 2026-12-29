# Harvest Moon direction — reference study, shipped pass and mechanics roadmap

Decision record for the 2026-12-29 second pass on `/lab/world`; companion to
[ART_DIRECTION.md](ART_DIRECTION.md). The user's feedback was that the world still felt too
procedural, that the Pocket read like a debug list, and that the game should feel closer to
Harvest Moon / Story of Seasons in **UI, story and game mechanics**, not just colour.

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
| Livestock / pets | None | **Not built.** Needs host config/state/commands, care loop, new original GLBs and HUD; plan below |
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

## Mechanics roadmap (what to build for real, in order)

1. **Villager friendship (first slice shipped).** Host tracks points per player per NPC; one talk per day,
   trades and completed quests raise them; interest exposes hearts; neighbour cards and the Journal show them.
   **Next:** gifts, per-villager likes/dislikes and heart-gated dialogue/events. This is real state, not a UI
   overlay.
2. **Livestock loop.** Add original barn/coop animals (e.g. a hen and a cow, original names/designs) with
   host-authoritative feed/pet/collect commands, friendship/health/stress, produce items (egg/milk), and 3D GLBs
   through the existing Baku pipeline. This is the biggest visible HM gap and needs its own asset + host + HUD pass.
3. **Festivals and town calendar.** A shared-calendar event (the Lantern Festival already hinted at in the Journal)
   with host-scheduled window, decorations, NPC dialogue and one small cooperative or personal activity. Must be
   host-clock-driven like weather/seasons; no client-only festival state.
4. **Relationship depth and life milestones.** Gifts/likes, heart-gated requests/dialogue, then farm upgrades;
   marriage/child only after the core loops feel alive. Each step needs save/load, tests and two-client runs.
5. **More life-sim activities.** Crop quality/fertiliser, foraging, fishing or mining would add variety; pick one,
   make it host-authoritative, and give it an original asset set rather than cloning the reference.

Ordering matters: each of these is a gameplay feature with persistence and tests, not a skin. Shipping a heart that
does not move on real actions would be worse than waiting.

## Verification for this pass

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

## Reference limits and what would help next

- No image-capable model reviewed the screenshots; decisions rest on computed styles, DOM geometry, pixel statistics,
  code review and the judges' reports from the first pass. A human should walk the real build.
- The reference repos do not contain the game's art or data, so we could not compare our Pocket/friend/animal layouts
  against the actual screens from them. Screenshots from a legitimate copy would let us match composition (slot sizes,
  item-card placement, friend/animal page structure) far more closely without copying assets.
- The original game's fullness, quality, animal stress and festival calendars are not in our host yet; we did not
  invent UI for them. The roadmap above is the honest list of what remains.
