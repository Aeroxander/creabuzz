# Reference brief — Back to Nature decomp + HD pack → our original 3D farm game

**Status:** reference-only research supporting the animal pass; no source code, art or extracted files from
either reference are in this repository, its build or its runtime. Prepared 2026-12-29.
**Sources inspected:** `/tmp/back-to-nature-decomp` (git `c77a66f`; 473 `.c`, 558 `.h`, no LICENSE) and `/tmp/hm-btn-ref` (extracted `HM_BTN_HD_PACK.zip`). **Method:** Pillow/numpy stats over every image, parsing of 13,407-line DuckStation `config.yaml`, `unzip -l`, targeted greps and line reads; no image-vision, no emulator/binary execution. All line numbers are current at that commit.

**Three-line verdict.** (1) The HD pack is a 2.5D DuckStation texture/sprite replacement pack — 922 images, **no
3D meshes, skeletons or animation data**, and no licence. (2) The decomp is a matching C decompilation with **no
licence**; it offers useful systems evidence (animal care fields, affinity bands, calendar/day rollover) but no
art, maps or message data to reuse. (3) This pass therefore re-authored the four farm animals from scratch and
used the decomp only to shape an original livestock-care roadmap.

## 1. HD pack reality check

**What it is.** A DuckStation *texture-replacement* pack for SLUS-01115. The zip holds 924 entries: 922 `.webp`, `SLUS-01115/config.yaml`, one empty `sprites/` dir. There is **no** `.obj/.glb/.gltf/.fbx/.dae/.blend/.ply/.stl` (or any mesh/rig/animation/scene/bin/ISO) and no README, author or licence. The four `*.png` files in `/tmp/hm-btn-ref/` are derived contact sheets not present in the zip. The config is a stock DuckStation replacement config (`config.yaml:1-17`, `DumpTexturePages: true`); line 101 starts `Aliases:`, containing 13,306 VRAM-rect→file mappings that resolve to 650 unique HD files.

| Set | Files | Bytes | Actual pixels | Naming / schema |
|---|---|---|---|---|
| `texpage-*.webp` | 272 | 12.49 MB | 242 are 480×480; 30 larger up to 2048×2048 (23 sizes) | `texpage-P8-<hash>-<hash>-<origWxH>-<x>-<y>-<rectWxH>-P0-255.webp`; 249 P8 + 23 P4; 80×80 rects → 480×480 (246 at 6×, 26 at 8×) |
| `icons/*.webp` | 102 | 0.97 MB | 240–264 × 144–256 (77 at 256²; 13 sizes) | human-assigned item names; ~8–16× upscaled original rects (`config.yaml:102`…) |
| `icons/menu2/*.webp` | 107 | 1.10 MB | 140–320 × 36–280 (35 sizes) | opaque 32-hex hash names; supplemental menu/UI icons |
| `sprites/jack/*.webp` | 338 | 4.01 MB | 140–276 × 88–280 (127 sizes) | `jack_SS_II_V.webp`; 10 sets × slots 01–25 × variants 1–4; 212 unique set/slot pairs (120×2, 90×1, 2×4 variants) |
| `sprites/dog/*.webp` | 103 | 0.76 MB | 252–264 × 224–256 (3 sizes) | `dog_SS_II_V.webp`; 3 sets × slots 01–25 × variants 1–3; 59 unique pairs |

Totals: 922 images, ~19.3 MB webp, 21 MB on disk. Every image is RGBA and contains non-opaque pixels; all are HD upscales of low-res PSX rectangles/sprites. Alias lines for dogs start at `config.yaml:11638`, for Jack at `config.yaml:11919`.

**No 3D geometry — at all.** No meshes, skeletons, skins, animations, collision, prefabs or scene data; names encode only format/hash/rect or frame indices. "2.5D → 3D" therefore means **re-authoring 100% original 3D assets**; there is nothing to convert, retopologise or rig. The pack also contains no licence, and the decomp repo has none either: both are reference-only, and neither grants reuse rights.

**The 209 icons.** 209 = **102 item icons + 107 hash-named menu2 UI icons**. Item names were assigned during packing, so they are a useful taxonomy checklist (and reveal scope), not game data. Our classification of the 102:

| Category | n | Examples |
|---|---|---|
| Crops / produce | 18 | apple, cabbage, carrot, corn, cucumber, eggplant, green_pepper, onion, orange_cup_fruit, pineapple, potato, pumpkin, spinach, strawberry, sweet_potato, tomato, turnip, wild_grape |
| Forage / fungi / misc | 6 | bamboo_shoot, mushroom, poisonous_mushroom, truffle, blue_feather, grass |
| Flowers | 5 | blue_magic_red_flower, magic_red_flower, moondrop_flower, pink_cat_flower, toy_flower |
| Fish / seafood | 9 | angler, carp, catfish, char, large/medium/small_fish, sea_bream, squid |
| Ores | 5 | adamantite, copper, gold, mystrile, silver |
| Animal products / feed | 7 | egg, milk, wool, yarn, honey, chicken_feed, fodder |
| Animals | 2 | chicken, dog |
| Dishes | 5 | bread, cheese, pizza, rice_ball, sandwich |
| Cooking utensils | 8 | frying_pan, mixer, oven, pot, rolling_pin, seasoning_set, whisk, knife |
| Tiered tools | 25 | axe, hammer, hoe, sickle, watering_can × tiers 0–4 |
| Single tools | 7 | fishing_pole, fishing_rod, clippers, milker, brush, bell, basket |
| Consumables | 2 | bandage, medicine |
| Grasses | 3 | green_grass, red_grass, blue_grass |

**Jack / dog sheets (likely use).** Names are opaque index triples: set, slot (1–25), variant. No action labels survive, so exact semantics are unproven; 10 Jack sets and 3 dog sets most plausibly cover action/state groups, with slots as frame/direction indices and variants as alternate poses. Use them to reason about **animation-state coverage and frame budgets**, never as pose references to trace.

**Palette mood (aggregate statistics only).** Texpages: mean RGB (171,146,127), mean S 0.34/V 0.69; icons (150,127,101), S 0.44; dog 94% of hue weight in 30–60° (golden); Jack 47% warm red/orange with ~43% blue-cyan accents (denim). Direction: warm, sun-bleached, earthy, mid-saturation, cream/ochre/golden with cool blue accents. This is mood guidance for original palettes only — do not sample or copy pixels.

## 2. Decomp mechanics evidence

**Read this first.** The repo is a matching decompilation of a commercial PS1 game (README.md:13 claims "All non-dead code functions 100% match"; README.md:27-38 says it is agent-driven). There is **no LICENSE**. Most gameplay symbols are neutral/reconstructed; game text, message tables, item names, maps and assets are absent. Debug labels are Shift-JIS strings from the original binary, translated by the decomp authors, and `ovl30_record_editor_pages.h:17-19` explicitly warns that "Label translations do not resolve every pre-existing field-name/layout interpretation." Treat names as leads, not gospel.

**Animal records / care fields (strongest livestock evidence).**
- `globals_override.h:566-591` defines `Ovl30AnimalRecord` (stride 0xB4, chicken pool); `:599-626` defines `Ovl30AnimalRecordB8` (cow/sheep pool) with fields: `number`, `affection` (+0x16), `birth[3]`, `gestation`, `action`, `process_no/id/time`, `elapsed[2]`, `flags` (+0x34), `position/speed/target[3]`, `grazing` (+0xAC), `sick` (+0xAE), `growth` (+0xB0), `growth_time` (+0xB2), `pregnancy` (+0xB4). `:628-632` comments 20 × 0xB8 tagged records; `record_editor_pages.h:12-14` gives the pool sizes: cow/sheep 20 records/0xB8, chicken 10/0xB4, coop chicken 3/0xB4, residents 37/0x1D4.
- Debug editor rows (`record_editor_pages.c:20-45`) expose limits: affection 0–0xFF; grazing, sick, growth, growth_time, pregnancy 0–0x1F; gestation 0–0x63. Labels run `grazing → sick → growth → growth_time(PregnancyDays) → pregnancy(DaysSinceShearing) → gestation(Action) → action(ProcessNumber)…`, which is offset by one row from the struct names; the header's warning applies. **Evidence supports distinct counters for grazing days, sickness days, growth, pregnancy, days-since-shearing and an action/process state**; exact field naming remains ambiguous. Chicken editor (`.c:67-77`) shares the label pool but has no shearing row.
- Only gameplay reads of these care fields found: `eligible_record_selection.c:62-70` (for records with `number == 0x162 || 0x165`: flags 0x10000 → `pregnancy >= 7` eligible; else not flag 0x8 and flag 0x10 eligible — exact mode meaning unknown) and sale pricing below. **No named daily feed/brush/milk/shear routines exist in this tree**; those loops must be designed originally rather than "ported".

**Animals as actor records / interaction.** `object_mode_actions.c:918-1000` selects an eligible large-animal record (mode 6), approaches it, and dispatches handler 6 then handler 7 via `Ovl11DispatchCode160Handler` or tagged-record handler; `code160_record_handlers.h:6-31,45` documents the 0xB8 code 0x160–0x162 family, 20-entry handler banks, liveness/opacity, update-count timers (300 updates) and sprite descriptors. So animals are positioned, animated records driven by shared handler tables — not static props. `Ovl11FindFreeB4Record`/`FindFreeTaggedRecord` allocate records when buying (`quantity_purchase_interaction.c:97-108,162-169`; `record_trade_interaction.c:125-133`); the purchase path takes a name, and the quantity path caps an accumulated amount at 1000.

**Animal sales.** `record_trade_interaction.c:1-6` states it "offers family-1/2 record sales" and explicitly says "No species or shop identity is inferred from those family numbers." Credits (`:236-268`, `:283-320`): flag 0x40 → 8000 / 6000; else affection ≤100 → 3000 / 2000; ≤200 → 4500 / 3000; >200 → 5000 / 3500 (first/second family). Sale clears the 0xB8 record. Message IDs (0x7C–0x83) select different text per band. This is a clean, reusable *pattern*: affinity bands alter sale value.

**Livestock caps / transfer.** Save-card transfer prompts have separate cap messages for hens and cows/sheep ("too many hens", "too many cows/sheep", "partner too many…": `globals_override.h:6245-6254`, used in `save_menu.c:2097,2112,2127,2142`). Title-summary text includes "Dog name" (`globals_override.h:4284`), and a 48-row pet debug page exists (`ovl30_value_action_pages.h:6-12`, `globals_override.h:549-551`) — named dog and pet data are evidenced; no pet-training mechanics are named.

**Friendship / affection.** Resident records are 37 × 0x1D4 (`record_editor_pages.h:12-15`; struct `globals_override.h:1029-1046`). The debug editor exposes **two separate relationship counters** per resident: friendship (u8, 0–255) at base+0x2 and affection (u16, 0–65535) at base+0x4, plus a talk-interval field (`record_editor_pages.c:164-168`; label names `globals_override.h:1100-1132`). `globals_override.h:1023-1025` notes a routine that decrements u16s at +0x2/+0x4 of all 37 entries. No named gift/talk increment logic or heart thresholds are present. Useful design pattern: separate **friendship** (social) from **affection** (closeness), plus a talk cooldown; our existing host-authoritative hearts should remain the single source of truth.

**Calendar / events / festivals.** `ovl11_clock_calendar.h:7-21`: 30 days/season, 4 seasons/year, 7 weekdays, **day advances at 06:00, not midnight**, year cap 98, integer hours/minutes, 50-ID callback queue; batched advance suspends on queued events. `calendar_panel.c:215-228,240-265`: the calendar draws an **18-entry** event table (`season`, `day`, `message`; message archive 3), later matching entry wins, saved date overrides; panel is a viewer (no clock change). `ovl11_daily_conditions.h:6-25`: daily codes 0–4 chosen by tomorrow's season/day, avoid calendar and record dates, publish flags 0x12–0x16; code meanings (likely weather) not assumed. `ovl11_condition_date_records.h:8-30`: five dated-condition slots, year/0-based season/day, dates start ~7 days ahead and skip calendar-table dates. `ovl11_event_schedule.h:7-31`: 37 resident slots × 30 eight-byte schedule entries selected by minute-of-day (06:00 is a deliberate no-op). `weather_effect.c:1-7`: hour-selected tint + 40 particle effects. **The word "festival" never appears in `include/` or `src/`**; what is evidenced is the data-driven substrate (event days, dated conditions, scheduled slots, day rollover). No festival names, dates, rewards or text are in the repo.

**Horse-race minigame (festival-like).** `ovl17` is a horse-race scene (`record_scene.c:1-8`); `horse_race_setup.h:6-25` documents 3 races × 6 entrants, horse IDs 0–39, player's horse substituted when old mode 3, and odds `1 + (maxParam0 - param0)^2/1000 + Rand(4)`; `globals_override.h:5171-5189` adds odds×tickets winnings and "Odds"/"Tickets" labels. Parameters' meanings remain unresolved. Pattern: small data-defined minigame with entrants, odds and payouts; we would author an original activity and odds/economy.

**Crops, tools, stamina, condition gates (adjacent evidence).**
- Grow cycle: `ovl11_grid_growth.h:10-19`, `grid_growth.c:38-160` — 25×45 main grid + optional 7×7 alternate; one day-change pass; season transitions; growth flag 0x40 with stage/day counters from group tables; flag 0x8000 skips one day; season-3 cleanup; kind 0x36 neighbourhood variants. Evidence of stage/day growth and season expiry.
- Tools: `ovl11_tier_upgrade_rules.h:6-24` and `.c:13-30,55-66` — 25 IDs = **5 categories × 5 tiers**; current tier vs requested tier; per-category progress at +0x5208; material IDs 0x60/0x7A/0x7B/0x7C map to tiers 4/3/2/1 (`:22-23`); thresholds/prices indexed by tier. The icon list's 5×5 tiered tools independently echoes this.
- Stamina/status: `ovl11_status_gauge_deltas.h:6-17` — current gauge clamps 0..limit, secondary clamps 0..100 (99 at hour 6), counter 0..65535; `ovl11_action_status_delta.h:6-13` — base delta +1 for day condition, +1 at hours 22/23, +2 before hour 6, +2 when gauge is empty, etc. Evidence of action-cost stamina and time/condition modifiers.
- Items/conditions: `item_use_response.h:6-11` classifies item-use responses; `globals_override.h:3814,3833` shows an `ItemData` **SELL value** at +0x12 and a sale-state view; `ovl11_item_condition_dispatch.h:6-18` evaluates condition codes 0x0–0x75 over inventory, record kinds/amounts, calendar slots and flags. Examples: codes 0x0A–0x0C compare `actors[20].amount` to season-indexed thresholds 20,000/40,000/50,000; 0x0E–0x10 use `actors[7].amount` vs 30,000/40,000/60,000 (`item_condition_dispatch.c:216-300`); code 0x23 requires all seven runtime animal slots to have kind 0x28 with flag 0x20 clear, then any `amount >= 80` (`:519-530`). Pattern: cumulative counters + season-scaled thresholds gate events; semantic names are absent.
- Cooking is only partially discoverable: an "utensil/flag/item selection transaction" exists with four pages × 20 records and an eight-ID work set built from nine pages of six-byte inventory entries (`selection_menu_state.c:1-12,473-480`), and the icon list has 8 utensils + 5 dishes, but its own header says "gameplay meaning is unproven." **No `cooking`, `recipe`, `fishing`, `mining`, `foraging`, or `festival` game-system names, messages or tables exist in this tree.** "Ovl11FeedGlobals" is only an amount view at work+0x4508 used by quantity purchase (`globals_override.h:4832-4836`), not a feeding routine.

## 3. Original 3D conversion opportunities

**What the 2.5D pack can inform (and only inform):**

| Reference | Useful as | Must not |
|---|---|---|
| 272 texture pages | Material/prop **mood**: warm mid-sat palette, tile/prop scale, variety counts (e.g., many 80×80 tile-like surfaces) | Import, crop, upscale, trace, or sample colours into our textures |
| 102 item icons | **Taxonomy/checklist** and icon readability rules (tool tiers, categories, counts) | Copy silhouettes, pixel layouts, names such as moondrop/pink_cat |
| 107 menu2 icons | Reminder to budget UI icon coverage | Use hash-named images or trace them |
| Jack 338 / dog 103 frames | **Animation-state coverage** and frame-budget thinking; character/companion scope | Trace poses, rotoscope sprites, copy costumes/character names |
| Decomp mechanics | Mental models and patterns (day rollover, affinity bands, tiered tools, condition gates) | Copy code, identifiers, constants, tables, text or data layouts |

**First original 3D animal pack (building on our dog/hen/cow/sheep Idle+Walk):**

| Asset | Target scale | LOD0 tris | Clips to deliver (beyond Idle/Walk) | Anchors / states |
|---|---|---|---|---|
| Dog | 0.45–0.6 m shoulder | ≤3.5k | Run, Sit, Fetch, PetReact | collar, mouth, paw; 4-leg gait; optional "carry" bone |
| Hen | 0.30–0.40 m | ≤1.5k | Peck, Flap, Lay, PetReact | beak, feet, egg-spawn socket; short hop/wing flap |
| Cow | 1.25–1.45 m | ≤5k | Graze, Eat, Moo, PetReact, MilkReady | udder, mouth, back/brush point; heavy gait; product-ready state |
| Sheep | 0.85–1.0 m | ≤4k | Graze, Shear, ShearedIdle, PetReact | fleece as separate mesh/material toggled; clipper point; two visual states |

**Shared pipeline (all four):** glTF 2.0 `.glb`; +Y up, metres, one declared forward axis; **in-place (root motion off; host owns position)**; 24 fps; ≤4 joint influences; 1 atlas 512–1024²; LOD1 at ~40–50% tris; no cameras/lights; namespaced nodes (`cow_rig`, `cow_walk`). Ship `assets/animals/<id>/manifest.json` (id, version, clips+loop flags, anchors, tri/texture counts, palette, source provenance "original"). CI checks: Khronos glTF validator, clip list, tri/tex budgets, no external refs, and an originality hash scan proving no pack file or crop is embedded. Art direction: our own warm sun-bleached palette (cream/ochre/sage/sky accents), chunky readable silhouettes, 3–4 colour blocks, consistent top-down/3-quarter readability — explicitly not an HM palette match.

**Prioritized next-mechanic proposal (original, tied to existing systems):**

1. **P0 — Barnyard care + daily produce** (M effort, highest value). Ship **hen + coop + egg** first (smallest complete loop), then **cow → milk** and **sheep → wool**, using our existing crops as feed inputs and our existing shipping/cooking for outputs. **Data:** species defs (feed item, produce item, cycle days, cap), per-animal record (`id, farmId, species, name, stage, affection, fedDays, health, readyOnDay, lastCareDay, coatState, penId`), pen/coop zones, feed inventory, product items. **Host:** authoritative day-rollover step (hunger/health/affection/growth/produce/cooldown), action handlers (`feed`, `pet`, `brush`, `collect`, `milk`, `shear`, `sell`) validating distance, held tool, daily cooldown and ownership; one atomic persist per action; broadcast deltas + periodic snapshots; per-farm caps. **Client:** `AnimalView` (networked transform with interpolation, animation state machine), interaction prompts/progress, hearts + product-ready indicator, tool-in-hand animation, VFX. **Tests:** rollover idempotency, concurrent-care conflicts, cap rejection, late-join snapshot. **Risks:** animation count, sync jitter, economy inflation from daily produce, griefing non-owned animals; keep breeding/pregnancy out of v1.
2. **P1 — Dog companion + training** (S–M, medium value). Follow/recall/sit/fetch, training XP/level, pet affection; no or tiny economic reward. **Data:** dog record (level, xp, commands, affection, lastTrainedDay), training table. **Host:** command validation, follow target, fetch claim, rate limits; **Client:** navmesh follow, fetch prop/anim, stuck-recovery teleport. **Risks:** pathing/collision, animation scope, economy exploit if fetch yields items; keeps dog/hen/cow/sheep asset pack busy without new systems.
3. **P2 — Seasons, calendar + festivals** (M–L, medium value). 4×30-day calendar, weather/day-condition, 12–18 original event days, venue instances, one-time rewards; reuse cooking contests, best-crop/livestock shows, shipping thresholds. **Data:** festival table (season, day, venue, requirements, reward, copy-id), calendar/weather state, event eligibility snapshot. **Host:** clock/day rollover, event scheduling, instance/venue authority, idempotent rewards; **Client:** calendar UI, banner, venue scene, participant sync. **Risks:** content-heavy, late-join/session state, clock semantics, reward economy; do after P0 stabilises shipping numbers.
4. **P3 — Foraging / mining / fishing** (L, medium value). Resource nodes, 5×5 tool tiers, stamina costs, loot tables, daily regrowth. **Data:** node spawns/regrow rules, loot tables, tool-tier stats, stamina. **Host:** node state, gather validation, RNG loot, daily reset; **Client:** node props, interaction/minigame, tool VFX. **Risks:** biggest new asset and UX surface; defer until animal loop and calendar are proven.

**Reasoning:** P0 connects the assets already in flight to our strongest existing loops (crops → feed, produce → cooking/shipping, affection → hearts). P1 is low-data companion polish. P2 needs stable shipping/economy and is content-heavy. P3 introduces the most new systems and does not leverage animals. Do not copy BTN's values (e.g., ≤100/≤200 sale bands, 06:00 rollover, 30-day months, 1-in-5 tool tiers); choose our own numbers and document them.

## 4. What we will not do

- **No Harvest Moon code, identifiers, tables, constants, message text, item/place/character names, maps or assets** in our Apache-2.0 project; BTN is a design reference only. Avoid HM-specific names and the protagonist name "Jack" in new content. (The four new animals — Biscuit, Nutmeg, Clover and Poppy — are original names.)
- **No pack/decomp import** into the repo, build, CI, or runtime; no decomp as a build or runtime dependency; no extracting binary/message tables for game data.
- **No sprite tracing, vectorising, auto-tracing, magic-wand/colour-picking or image-to-mesh** from the pack; no reusing its icons, texture pages, sheets or contact sheets as source art, including via AI "upscale/cleanup".
- **No 3D geometry conversion claim:** the pack has no meshes; our dog/hen/cow/sheep and all future models/textures/animations are authored from scratch.
- **No HM trademarks, logos, title styling or trade dress** in product copy, UI or marketing.
- **Legal:** neither source has a licence; "reference only" is not a licence and nothing here should be treated as permission to redistribute. Keep both checkouts outside the repo; record this brief as research provenance. Any external distribution of derivative-looking art should get human/legal review before release.
