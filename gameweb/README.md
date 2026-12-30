# Creaton Gameweb — One port

This is the One-framework port of Creaton's game surface, on the `gameweb` branch. It is a game-focused port of the
current Creaton app: the screens people use to find, play, host and publish games. The social/project/money/launchpad
screens of the old app are intentionally left out.

## What is ported

| Route | Screen |
| --- | --- |
| `/` | Home: the Twitter-style recent/following feed, composer, post links |
| `/post/[id]` | Post detail and replies |
| `/play` | Play: featured game, full game list, sort/search |
| `/g/[ref]` | Game page: player, creator, play button, host picker (official/unofficial, host vouch counts, signed offers) |
| `/room/[id]` | Game room: Colyseus room, presence, chat, invite link, vouch-for-host, Godot iframe |
| `/hosting` | Host directory, host demand board, hosting guidance |
| `/studio` | Developer console |
| `/make` | Make/edit a game (upload package, record, cover, actions) |
| `/welcome` | Sign in / create an account (passkey, browser key, recovery key) |
| `/you` | Current account and sign out |
| `/u/[pubkey]` | Simple maker profile with their games |
| `/lab/one-game` | One Game lab: a one/game WebGPU scene reading a live Colyseus FPS room |
| `/lab/world` | One Game world lab: a game HUD around a `world-rooms` host (profile/friends, Menu, Nearby, Pocket, actions, bottom-right Chat) that renders interest-filtered players and plots |
| `/lab/assets` | One Game asset lab: loads the Baku-generated GLB spike into a `one/game` scene and shows previews |
| `/lab/engine` | One Game capability lab: skinned GLB animation, custom character controller/collision, pointer picking, interaction and Web Audio |
| `/lab/play` | One Game gameplay lab (Sprout Hollow): reusable controller/collision, real Idle/Walk/Run/Jump/Use clips, farm loop, proximity interactions and an NPC walking A* paths |
| `/lab/vale` | Windworn Vale: a separate open-air light study — new ridge/waystone geometry, wind-blown grass, four light presets and a minimal overlay; no host, save or gameplay connection |
| `/lab/blender` | Blender Lab: headless Blender 5.3 in a WebAssembly worker plus an OpenAI-compatible agent. BYOK settings stay in the browser; Python steps export a GLB, `.blend` and Cycles preview; no host or account integration |
| `/lab/town` | Alderwick: social-town visual direction — a golden-hour home and common with Alderwick's recut cast and honey/sage/slate town kit (new meeting house), a calm resident HUD, cream sheets and a founding preview. Town data, founding, invitations and roles are local/illustrative; no host or multiplayer yet |
| `/lab/moderation` | Operator moderation lab: loads open player reports and host bans/mutes with an admin token; resolve reports (dismiss/mute/ban), unban, unmute/kick |

## Stack

- One 3.27 (web target), React 19, Tailwind CSS 4, React Query 5, lucide icons
- Existing `@creaton/core` browser logic localized under `src/core` (identity, relay, game records, account/passkey)
- `@colyseus/sdk` for matchmaking/room joins
- Existing Godot Web export in an iframe, unchanged
- `src/ui`, `src/app`, `src/lib` and the selected feature screens are ported from `app/src` and keep the same Tailwind classes and design tokens (`src/styles/app.css` + `retro.css`). A small TanStack Router shim lives in `compat/tanstack-router.tsx`.
- `/lab/world`'s container is `src/features/lab/OneGameWorldLab.tsx` (session state, effects, input, Colyseus join, shared-calendar/shipment/tool-upgrade/friendship parsing and the test hook). Its HUD, menu/travel, journal, social drawer, nearby, pocket, chat, action cards, toasts and touch controls are focused components under `src/features/lab/world/` (27 exported components in 21 `.tsx` modules, plus shared helpers, story and styles); the container dropped from 4,132 to 2,403 lines after the HUD split, then grew to 2,611 with the shared-calendar, tilling, shipping, tool-upgrade and Cookbook wiring, and to 2,963 with the HM-inspired scene/avatar/crop-atlas and meadow wiring.

## Why some features were left out

The social **feed, composer and post detail are ported** because the feed is a core part of the product. Projects/backing/
launchpad flows, money/trading, tasks, season, messages, notifications, team/brain and admin screens are not part of
`gameweb`. Game-page clips, talk, item purchases, token sale and creator earnings are also out for this pass; the game
page keeps the player, host picker, heart, report and play flow.

## Visual + One UI split

The Creaton look stays the source of truth: `src/styles/app.css` and `retro.css`, the `html.retro` root and Tailwind
classes remain unchanged. One UI is used selectively for shared interactive plumbing, not for the visual language:

- `src/ui/sheet.tsx` now wraps **One UI Dialog** (`presentation="sheet"` / `"card"`) instead of Radix Dialog, keeping the
  same retro classes and API. This covers the composer, post "More" sheet, and room sheets.
- Navigation/layout, cards, buttons, inputs, feed and game UI remain semantic HTML + Tailwind, so the retro treatment is
  preserved.
- `/lab/world` is the deliberate exception: its HUD is scoped under `.hm-world` and restores the storybook
  treatment even while `html.retro` is the app default (see "Storybook atmosphere, rain and Harvest Moon HUD" below).
- No Tamagui; no platform-native button skin is imposed on the custom UI.

## Run

```sh
cd gameweb
bun install
one check
one test
node scripts/test-unit.mjs   # portable 169-test run without the One binary (Node 24 + installed tsx)
one build
one serve --port 3100
```

The tests live in `tests/*.one.test.ts`. `one test` is the canonical runner; `node scripts/test-unit.mjs` (or
`pnpm test:unit`) runs the same 22 pure helper files without One, using `test-support/` shims for `one/test` and the
Node 24 test runner. It needs no `one` binary on PATH, and covers all 169 unit tests; keep using `one test` for
One-runtime/browser behaviour. See [`test-support/`](test-support/).

`one dev` serves on port 3000. The app talks to the relay at the page origin by default (as the old app does); the
production relay/Play CORS origins only allow `https://creaton.io`. For a local smoke test against production, the
harness sets `localStorage["buzz.relayUrl"] = "wss://creaton.io"`, proxies `/info` and the join-policy request, and adds
the temporary origin to game-rooms' allowlist. None of that is in the app code.

## Running the localhost port now

`one serve --port 3100` is running at **http://localhost:3100**. Because localhost is a different origin from
`creaton.io`, the build points the relay at `wss://creaton.io` for localhost only. The production relay and Play CORS
allowlists temporarily include `http://localhost:3100` and `http://127.0.0.1:3100`; those are the only production-side
changes and can be reverted when the test is over.

The local build auto-signs in a **throwaway member account** from the gitignored `.env.local`
(`ONE_PUBLIC_GAME_WEB_DEMO_KEY`); no key is committed. That member can read the community and play. Signing out shows
the normal recovery-key sign-in screen. Remove the env line to test sign-in normally. The temporary member should be
removed from production after the review.

**Account sign-in modes:** `/welcome` supports creating with a passkey, creating without one, signing in with a passkey
or a saved recovery key, and **Sign in with browser extension** when a NIP-07 provider is present. The extension choice
is explicit and persists across reloads (`buzz.identity.mode` + pubkey); it is refreshed from
`window.nostr.getPublicKey()` on bootstrap and routes signing/NIP-44 through the extension. An installed extension does
not take over an existing passkey account; a locked passkey or missing extension blocks signing instead of silently
using another key. Signing out clears the extension choice. Focused coverage lives in
[`tests/nip07-identity.one.test.ts`](tests/nip07-identity.one.test.ts) (13 tests) alongside the existing router test.

## One Game + Colyseus lab

`/lab/one-game` is the separate experiment requested after the port. It is **not** a Godot replacement: it creates a
lobby with `/rooms`, asks the matchmaker for the FPS package, then uses `@colyseus/sdk` to join the same authoritative
room the Godot client uses:

- `one/game` `World` + `Scene.View` (WebGPU) renders the arena, barriers and one box per Colyseus player.
- `room.onStateChange` maps `players[sessionId].x/y/z` into entity `Scene.Transform`s.
- A 60 Hz sender posts the same `input` message (`seq`, `moveX`, `moveZ`, `yaw`, `jump`) the Godot client sends; the
  server still owns movement, jumping and all rules.
- The HUD shows the room, status, each player's server coordinates and a WebGPU error if the view cannot start.
- It is linked from the Home discover nav; open `http://localhost:3100/lab/one-game`.

Verified in Chromium with WebGPU: joined a real room, players and coordinates appeared, holding W moved the
server-authoritative player from `z 0.0` to `5.7`, and D moved `x -1.5` to `2.2`. `one check` is 0 errors and `one build`
passes. Native WebGPU/game targets were not tested; this lab is the web one/game target against the shared Colyseus
server. The existing Godot FPS remains untouched.

## One Game world lab

`/lab/world` is the reference client for the Creaton game-framework protocol in `services/world-rooms`. Start that
service first (it serves Plaza and Garden on port 4200 by default):

```sh
cd services/world-rooms
pnpm exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --port 4200
```

The browser world protocol flow now lives in [`@creaton/game-client`](../packages/game-client/README.md): verified
`/worlds` and `/directory` discovery, session proofs over the app signer, `WorldConnection`, command envelopes and
the portal travel sequence. The lab keeps only rendering, interest interpretation and HUD state. A second, deliberately
quiet client at [`/lab/gallery`](src/features/lab/GalleryLab.tsx) uses the same SDK against the gallery genre; start
that host with `pnpm exec tsx src/cli.ts --adapter @creaton/game-gallery/host-adapter --port 4210` and open
`http://127.0.0.1:3100/lab/gallery?host=http%3A%2F%2F127.0.0.1%3A4210`. It is the framework's second-genre/client
proof, not a game screen.

Then open `http://127.0.0.1:3100/lab/world` — **no query string is needed**. With no parameters the page uses the
host remembered from the last visit or, on a local machine, the reference host at `http://127.0.0.1:4200` (any other
hostname defaults to `<hostname>:4200`); it remembers the last world and otherwise prefers a Garden world. `?host=` and
`?world=` remain optional deep links for invites/automation (the invite link generated in the Friends drawer includes
them), but choosing a world, connecting to another host and **portal travel** all happen in the in-game menu. A
top-right **Close** button (or Menu → Close world lab) leaves the session and returns to `/play`; the global bottom tab
bar is hidden on this screen so the game has its own menu.

The screen is a **game HUD**, not a column of lab cards. One of two trees mounts (`world-lab-hud-desktop` at ≥1024 px,
`world-lab-hud-mobile` below), keeping every `world-lab-*` test hook unique:

- **Top-left** — the profile chip (`world-lab-profile`: avatar initial, `Traveler <hex>` name, connection/world status
  `world-lab-status`) and the **Friends** button (`world-lab-friends-button`). Friends opens a left-side **Friends &
  groups** drawer with the invite link, mutual friends, in-range follow/mute and the host-local private
  friends/blocks/groups/reports; Escape or its X closes it. Movement keys are ignored while the drawer or menu is open.
- **Top-centre** — the carved wooden almanac plaque (`world-lab-almanac`) with the weather/day line
  (`world-lab-environment`), calendar line (`world-lab-calendar`) and season line (`world-lab-season`); on narrow
  screens the lines wrap inside the plaque.
- **Top-right** — **Menu** (`world-lab-menu-button`) and **Close** (`world-lab-close` → `/play`), plus a chat toggle on
  mobile. The **Menu** is a modal with tabs: **World & travel** (current world, one-click destination cards for the other
  worlds on this host, destination/import selects, Travel button, and an expandable "Travel to another host" discovery
  form), **Journal** (`world-lab-menu-tab-journal`; the story page — Larkspur Hollow masthead and "Today in the valley"
  almanac, Bram's opening letter, Chapter 1 with four goals derived from live inventory/quest/shipment state, the five
  villager cards with one live status line each, a **Companions** section with Biscuit's companion card and host-sent
  friendship hearts, and "Ahead in the almanac" season/year teasers with no progress),
  **How to play** (controls and things to do), **Cookbook** (only when the world advertises cooking recipes: recipe
  readiness and Eat buttons), **Settings** (performance/low-power/telemetry), and **Lab tools**
  (world host/connect, world tabs, signed-manifest line, avatar asset status, reference-client notes and lab links).
  Its footer links Friends & social, Home and Close world lab; Escape closes the menu.
- **Right (desktop)** — Nearby card (`world-lab-nearby`): Players in range (`world-lab-players`, self row + remote names)
  and Host NPCs (`world-lab-npcs`, including the Garden's farm animals whose role tag reads `animal`) as compact
  neighbour cards with monogram, name, role tag and a single live activity line (plus friendship hearts once the host
  advertises them; the heading and count now say "Neighbours", not "Villagers"). Coordinates/needs stay in titles or debug data rather
  than the reading line; the non-Garden no-claims note remains. On mobile a **Nearby** pill in the top bar opens the
  same card.
- **Bottom-left** — **Pocket** (`world-lab-pocket`): an icon-and-slot inventory (`world-lab-inventory`) with stack
  counts and a selected-item description strip, a compact coin purse (`world-lab-coins`), energy meter
  (`world-lab-energy`), tool belt (`world-lab-tools`, upgrades in `world-lab-tool-upgrades`), a compact shipping row
  (`world-lab-shipping`), and in Garden worlds a seed packet picker (`world-lab-seed`). See
  [Pocket inventory, neighbours and requests](#pocket-inventory-neighbours-and-requests-2026-12-29-pass).
- **Bottom-centre** — the interaction-hint chip (`world-lab-interact-hint`) above a contextual card: in Garden worlds a
  **Garden** card with plot chips (`world-lab-plots`, `world-lab-plot-<id>`, `world-lab-plot-button-<id>`) and
  Claim/Plant/Water/Harvest buttons (`world-lab-claim`/`-plant`/`-water`/`-harvest`); when talking to an NPC or beside a
  merchant the same slot shows the dialogue line/choices (`world-lab-dialogue`, `world-lab-dialogue-choices`) and trade
  offers (`world-lab-trades`, `world-lab-trade-<id>`). Dialogue/trades take precedence over the Garden card; on mobile
  the Garden card appears when a plot is focused.
- **Bottom-right** — **Chat**: emote buttons (`wave`/`sparkle`/`dance`/`heart`), the log (`world-lab-chat-log`,
  auto-scrolled to the newest line) and the input/Send (`world-lab-chat-input`/`world-lab-chat-send`). On desktop it is
  collapsible (`world-lab-chat-collapse`) and shows the last line when collapsed; on mobile it opens as a sheet from the
  top-bar chat button (`world-lab-chat-toggle`, `world-lab-chat-sheet`, `world-lab-chat-close`).
- **Mobile (<1024 px)** — a compact column: top bar, environment/season chips, Nearby toggle, then the Pocket and
  contextual card anchored above the on-screen touch controls; quest rows sit in the middle when active. Touch controls
  are anchored to the bottom safe area (no tab bar underneath).

### Pocket inventory, neighbours and requests (2026-12-29 pass)

The second pass replaced the last debug-style text in the HUD with Harvest-Moon-style inventory and relationship
grammar, while keeping the same host state and all existing test ids.

- **Pocket inventory.** Owned items render as 5-column icon slots (seed packets first, then harvested produce, cooked
  dishes and any remaining host items), each with an ink count badge; zero-count items are omitted and empty pages are
  dashed paper slots. A page holds ten stacks and shows `Page N of M` with `world-lab-inventory-prev`/`-next` when there
  is more than one. Selecting a slot fills the selected-item strip (`world-lab-item-detail`): icon, name, stack count,
  a short original flavour/use line and, for produce/dishes with a shipping price, a `Ship` button
  (`world-lab-ship-<item>`) that sends the existing `ship` command. Selecting an owned seed packet also arms it for
  planting; `world-lab-seed` remains a compact seed picker (all configured crops with owned counts) and a small
  `world-lab-planting-empty` line explains when the selected seed stack is zero.
- **Item art.** `gameweb/src/features/lab/world/HmItemIcon.tsx` (27 exported components in 21 `.tsx` modules in the HUD directory) is an original
  32×32 SVG set: 15 crop illustrations, 15 seed-packet variants + legacy aliases, steel/copper hoe, watering can and
  sickle, three dishes and 11 interface marks (coin, leaf, basket, heart, sack, journal, sun, moon, cloud, rain,
  upgrade). No external images, fonts or dependencies; `aria-hidden` so the slot label carries the accessible name.
- **Selected-item card.** The layout follows the SoSAWL companion reference structurally (icon/name/description card,
  count, price), with original art and copy only. The reference repos contain a recompiler and a disassembly, not
  game assets; nothing was copied.
- **Compact meters and shipping.** The coin purse is icon + number with an accessible label; energy is a leaf caption,
  a striped bar and `n / max` with the cost/regeneration details in its title and aria-label; shipping is a
  basket-icon row with an `Open`/`Closed` chip, pending coin count and full tooltip/aria text. Shippable stacks are
  acted on from the selected-item strip instead of a separate wall of buttons.
- **Tool belt.** Owned tools are icon slots (`world-lab-tools`), static in stack-mode worlds and clickable
  `aria-pressed` buttons with `world-lab-tool-<id>` in equip-mode worlds; charge-limited tools show the remaining
  charges as a badge and keep `Hoe (n/m)` as the accessible label. Owned upgrade offers are coin-priced tool slots
  (`world-lab-tool-upgrades`, `world-lab-tool-upgrade-<fromToolId>`) whose accessible label is the existing
  `Upgrade <from> to <to> for N coins` sentence.
- **Neighbours card.** Players and villagers sit in lean rows: monogram medallion, name, role tag and a single live
  line (activity, or request state). Old coordinate and needs prose was removed from the reading line; the debug hook
  still exposes the full NPC state. This card mirrors the reference's friend page structurally (portrait, name/role,
  personal line, relationship state) without copying its art or text.
- **Friendship hearts (host-authoritative).** Each world can enable `friendship` (demo default: talk +2 once per NPC
  per host day, trade +2, quest completion +10, max 100, 5 hearts; see
  [HM_DIRECTION.md](../docs/game-framework/HM_DIRECTION.md)). The host persists per-player points in
  `StoredPlayer.friendship` / `friendshipTalkDays` and sends `world:interest.self.friendship`
  (`{ npcId, name, points, max, hearts, maxHearts }[]`, only when enabled). The client parses it into
  `snapshot().friendship` and renders a shared `HmHearts` row in the Nearby neighbour cards
  (`world-lab-friendship-<npcId>`) and Journal cards (`world-lab-journal-friendship-<key>`, e.g.
  `"Bram: 1 of 5 hearts"` and `"Biscuit: 1 of 5 hearts"` on the companion card). Hearts only move on real host
  actions; gifts/likes and heart-gated dialogue are not built yet. The Garden's silent animals (Nutmeg, Clover and
  Poppy) are configured host NPCs with zero-point rows of their own, so they can show an empty heart row in Nearby but
  never gain hearts; Biscuit's first accepted talk raises his row by the configured +2, exactly like a villager.
- **Requests card.** `QuestTracker` is now an HM-style request card: heading **Requests** with an open/all-done pill,
  villager + Open/Done badge, serif title, item glyph with count pips and `have/count` aria labels, reward chips (item,
  coins, energy), optional step/timer chips and a repeatable marker with sr-only text. Existing
  `world-lab-quests`/`world-lab-quest-<npcId>-<questId>` ids are unchanged; done rows read
  `Delivered — thank you`.
- **Journal and demo voice.** The menu gains a **Journal** tab with Larkspur Hollow, Bram's letter, Chapter 1 with four
  live-derived goals, five villager cards with host-sent friendship hearts, a separate **Companions** section holding
  Biscuit's card (`world-lab-journal-companions`, `world-lab-journal-companion-biscuit`) and season/year chapter
  teasers in prose; the demo NPCs now speak in the same voice (Bram, Wren, Pip, Tilly, Moss). Biscuit's six lines are
  original dog actions with no quoted speech, and Nutmeg, Clover and Poppy are silent ambient neighbours. Bram's quest
  is titled `A turnip for the welcome table` (same id, need, reward and repeatable flag). See
  `world-journal.one.test.ts`.
- **Accessibility / layout.** All mobile Pocket slots, belt slots, pager buttons, select and Ship button are at least
  44 px; focus rings come from the shared storybook focus rule. The desktop pocket stays in the bottom-left corner and
  the centre scene stays unobstructed. No page errors or horizontal overflow at 1400×1000 or 390×844.

The page:

- discovers the host's worlds from `/worlds` and **verifies every manifest** with the shared framework (`verifyManifest`/
  `manifestHash` from `@creaton/game-framework`): signature, expiry and server/world binding. Invalid/expired worlds
  are dropped with a connection error, join refuses an unverified world, target discovery drops unverified target
  worlds and `/directory` manifests are filtered to verified ones. For a verified world it prefers the signed
  `manifest.gameplay` descriptor (`collision`, `boundsHalfExtent`, `playerRadius`, `interactionRange`, `spawn`) and
  falls back to the `/worlds` convenience fields for older hosts (`gameplaySource` in the test hook), then joins the
  selected Colyseus shard;
- signs single-use kind-27000 player session proofs and portal-consent events from the shared framework templates
  (`playerSessionProofTemplate`/`portalConsentTemplate`) with the active NIP-07/passkey/local signer, for joins, portal
  acceptance, exports, imports and the host-local social endpoints (purpose `social`); commands are built with the
  shared `buildCommandEnvelope`;
- renders in-range players as the skinned five-clip farmer (sprout fallback) and Garden plots with `one/game`, drawing
  each crop from its five-stage HM atlas when available; claims/crops appear only when the world sends them in
  `world:interest`. If the farmer and sprout both fail to load it falls back to the original boxes;
- runs the shared `CharacterController` locally as prediction: camera-relative WASD/arrows, Shift run, Space jump,
  collision against the host's advertised boxes/circles, follow-orbit camera (drag to orbit, wheel to zoom). It sends
  host-simulated `walk` **input intents** (`moveX`, `moveZ`, `sprint`, `jump`) at 10 Hz while moving/decelerating
  (zero input to stop) and sends `jump: true` immediately on Space; it never sends an accepted position. The host runs
  the same controller, applies collision/acceleration/grounded jump and broadcasts `x`/`z`/`yaw`/`y`; the client
  reconciles from `world:interest.self` on clear drift and interpolates remote positions, height and yaw at display
  rate;
- remote avatars show Idle/Walk/Run/Jump from interest; the acting client and observers replay `Use` from the host's
  generic `player:action`/Garden events (`data.from`) after the host accepts an action, not from a local-only guess;
- shows an **E prompt** for the nearest Garden plot within the host-advertised `interactionRange` of the plot's edge
  (`Claim plot`, `Plant <seed>`, `Water <crop>`, `Harvest <crop>`, or `<Crop> is growing…`). A **Seed** selector in
  the bottom-left Pocket (turnip/carrot/tomato) is sent as `interact.crop` at the plant step; the host validates and
  plants it. E sends `interact` with that plot/seed; the host re-checks range, ownership, crop and state and advances the
  next step. The bottom-centre Garden card also has direct action buttons that send `claim` / `plant` (selected seed) /
  `water` / `harvest`. The **Pocket** (`world-lab-inventory`) shows `turnip/carrot/tomato` counts from `world:interest.self.inventory`;
  when the host enables optional `garden.energy`, an **Energy** readout (`world-lab-energy`, e.g. `Energy 100.0 / 100 ·
  plant 5 · water 2 · harvest 3 · +1.5/s`) comes from `self.energy`/`energyMax` and `/worlds.energy`, the host rejects
  unaffordable actions with `not_enough_energy` (shown in `world-lab-command-error`), and the test hook exposes
  `energy: { current, max }` / `serverSelf.energy`. Without the config the readout is absent;
- shows **rest-spot focus** after Garden plots and talkable NPCs: when the locally predicted position is within a
  host-advertised `/worlds.restSpots` radius, the prompt is `Rest at the <name>` (hint `E — Rest at the bench`) and E
  sends `rest { spotId }`. The host re-checks authoritative range, cooldown and energy fullness; success updates the
  Energy HUD and both clients' chat logs with `<name> rested at the <spotName>` from the broadcast `rest` event. A
  refusal shows the host message in `world-lab-command-error` (e.g. `You just rested. Take a moment before resting
  again.`), the debug hook reports `restSpots` (count), and the idle hint lists plot/NPC/bench when nothing is focused;
- shows the **shared calendar farm loop** when `/worlds` advertises `calendar` and `cropTable`:
  `world:interest.calendar` drives the top-centre `world-lab-calendar` chip (`Spring 5 · Friday · Year 1 · 14:30 ·
  Rain today · Clear tomorrow`) in place of the legacy season chip. The Garden prompt becomes `E — Till plot` before
  planting, and the host's `till` command charges the plant stamina cost (repeating it is free); the existing E loop
  then continues plant → water → harvest, with `world-lab-plot-<id>` rows showing `tilled` and `N/M days`. The seed
  selector is built from `/worlds.cropTable` in `crops` order; the demo ships the 15-crop roster (`Turnip`, `Potato`,
  `Cucumber`, `Strawberry`, `Cabbage`, `Tomato`, `Corn`, `Onion`, `Pineapple`, `Pumpkin`, `Eggplant`, `Carrot`,
  `Sweet Potato`, `Spinach`, `Green Pepper`), and Pip sells all 15 seed packets (4–30 coins each), the Pocket grid counts
  seed items and harvested produce, and energy is a compact leaf caption + striped bar + `n / max` (the demo's
  `regenPerSecond` is 0 and each shared-day rollover restores the pool; costs and regeneration live in the title/aria
  description). Once produce is held or a payout is pending, the Pocket shows a compact **Shipping** row with
  `world-lab-shipping-value`, `world-lab-shipping-status` (Open/Closed, with the cutoff in the title) and, from the
  selected produce/dish card, a `world-lab-ship-<item>` button; shipping before the cutoff updates the pending
  total, and the next day rollover pays coins into `world-lab-coins` and logs the new day/payout in chat
  (`garden:new-day`, `garden:shipment-paid`). A browser run at 24 s/day verified buy seed 30→26 coins, till/plant/water,
  three watered nights with daily stamina, harvest `Turnip ×1`, `Shipping: 8 coins pending`, next-day `Coins 34`, and a
  non-overlapping 390×844 mobile HUD; legacy worlds still show the old `world-lab-season` chip and direct plant flow;
- shows **camp cooking** when `/worlds.cooking` is present: the Menu gains a `world-lab-menu-tab-cook` **Cookbook** tab
  (hidden on worlds without cooking). Recipes render in `/worlds.cooking` order (`world-lab-recipe-<id>`) with
  crop-aware ingredient counts, stamina/coin benefits and a `world-lab-cook-<id>` button (`aria-label="Cook <name>"`)
  that is disabled while any ingredient stack is short and sends `cook { recipeId }`. Owned cooked dishes appear in the
  Cookbook's `world-lab-prepared-dishes` section with `world-lab-eat-<item>` buttons (disabled at full stamina), in the
  Pocket inventory grid (as a dish slot), and in the selected-item card as a `world-lab-ship-<item>` button at the
  recipe's `sellPrice`.
  `garden:cooked`, `garden:ate` and dish shipping log to chat (`cooked Turnip Stew`, `ate Turnip Stew (+30 energy)` and
  the existing shipped line). The client uses the static `/worlds.cooking` catalog only for labels, readiness and
  prices; the host still validates and applies every cook/eat/ship action. The debug hook keeps exposing `energy`,
  `serverSelf.inventory`, `coins` and `shipment`, so cooked dishes need no new debug field.
- shows **Garden seasons** when the host configures `garden.seasons`: `world:interest.season` drives the top-centre
  season chip (`world-lab-season`, e.g. `Season Spring · turnip growth ×2 · +1 harvest · 34% · 20s left`; fallow seasons read
  `Season Winter · fallow · 52% · 9s left`). The host freezes a favored crop's growth duration at planting and adds +1
  to the harvest result count in season; the existing harvest row/chat automatically shows the bonus (`turnip × 2`,
  `turnip harvested (x2)`). The readout disappears when the host omits seasons; the debug hook exposes `season` and
  `plots` (`crop.stage`/`readyAt`/`plantedAt`); there are no seasonal visuals yet (day/night and weather are a separate
  optional environment below);
- shows **crop pests** when the host configures `garden.pests`: interest `plots[].crop.pest: true` freezes the reported
  `stage`, makes the plot prompt `Clear pests` (hint `E — Clear pests`) and appends `· pests` to the plot row
  (`world-lab-plot-<id>`). Pressing E still sends `interact`; the host clears pests for free and the prompt/row recover
  (growing or harvestable). Chat logs `pests appeared on <plot>` and `cleared pests on <plot>` from the two garden
  events; the debug hook's `plots` include `crop.pest`. The client computes no spawn/freeze/clear logic — all of it is
  host-side, and pest-free hosts show no pests;
- shows the **environment** when the host sends `world:interest.environment`: a top-centre chip
  (`world-lab-environment`, e.g. `Night · 04:11 · Rain · regen ×1.5 · growth ×1.25 · waters crops · next Heat in 1s`,
  `Night · 01:35 · Clear · next Rain in 2s`; HH:MM from the host hour). The regen and growth suffixes appear only when
  the corresponding weather multiplier is not 1, `waters crops` appears only when `weather.watersCrops` is true, and the
  `next <name> in <n>s` forecast appears when the host supplies `weather.next` (countdown = ceil of
  `remainingSeconds`). It also renders a fixed daylight tint with alpha equal to `timeOfDay.darkness`
  (`world-lab-daylight`; 0 day, 0.2 dawn/dusk, 0.45 night) and animated rain streaks only when
  `weather.id === "rain"` (`world-lab-rain`). The debug hook exposes `environment` (including `cropGrowthMultiplier`,
  `watersCrops` and `next`); hosts without environment omit the key, so no HUD or overlays render. The client only
  presents host-clock state; weather's regen/growth/watering and forecast are applied/computed host-side;
- renders **environment-driven 3D lighting** from the same `environment`: a pure helper (`world-lighting.ts`) maps
  `darkness` through day → twilight → night (sun illuminance 70,000 → 30,000 → 6,000 lux, warm/cool sun colour, ambient
  intensity ×1/0.65/0.38 of the engine baseline, sky zenith/horizon/ground and clouds, lantern glow 0 → 450 → 1,500
  lumens) and derives the sun azimuth from host `hour`; weather styling is presentational (`rain`: sun ×0.62, cooled
  sun colour, ambient ×0.85, clouds 0.92; `heat`: sun ×1.08, warm sun colour, ambient ×1.05, clouds 0.28; `clear` or
  other ids keep the phase cloud stops). Warm point lights (colour `[1,0.62,0.28]`, range 7) are spawned at
  `/worlds.scene` `lantern` props and brighten at dusk/night. The debug hook exposes `lighting` (`mode: "environment" |
  "static"`, `phase`, `weatherId`, `darkness`, `hour`, `sunIlluminance`, `sunColor`, `sunDirection`, `ambientIntensity`,
  `ambientColor`, `skyZenith`/`skyHorizon`/`skyGround`, `clouds`, `lanternIntensity`, `lanternCount`); hosts without an
  environment keep the static 70,000-lux baseline, baseline sky/ambient and inert lanterns (`mode: "static"`). Lighting
  is presentation only and resets on world switch/reconnect; the existing `world-lab-daylight` tint and `world-lab-rain`
  streaks remain;
- shows **owned tools** when `world:interest.self.tools` is non-empty: in the bottom-left Pocket tool belt
  (`world-lab-tools`). Tools are icon slots (see the Pocket pass section); in stack-mode hosts they are static,
  labelled slots, and when `world:interest.self.equippedTool` is non-null (equip-mode hosts) they are clickable
  `world-lab-tool-<id>` buttons with the active one `aria-pressed="true"`, and clicking sends host-local
  `equipTool { toolId }` (refusals appear in `world-lab-command-error`). Charge-limited tools (host sends `uses` and
  `usesLeft`) show the remaining charges as a badge and keep `Hoe (2/2)` / `Hoe (0/2)` as the accessible label. The
  debug hook exposes `tools` (`{ id, name, effect, value, uses?, usesLeft? }[]`) and `equippedTool` (`string | null`).
  Tools are unlocked by completing host quests (Bram's errand in the demo grants the Hoe) or by bartering at a merchant
  (Pip sells the Watering Can/Sickle) or by upgrading. When `world:interest.self.toolUpgrades` is present, the Pocket
  adds a `world-lab-tool-upgrades` group with one coin-priced tool slot per owned source tool
  (`world-lab-tool-upgrade-<fromToolId>`; accessible label e.g. `Upgrade Hoe to Copper Hoe for 60 coins`), calling
  `upgradeTool { toolId: toToolId }`. The host consumes the source tool, grants the upgraded tool and deducts coins;
  the row disappears once no owned tool has an offer, and `tool:upgraded` logs `upgraded Hoe to Copper Hoe for 60
  coins`. The debug hook exposes `toolUpgrades`. The HUD is hidden until a tool is owned or when the host omits tools, and the
  client never computes costs, bonuses, charges or ownership — discounts/harvest bonuses and charge consumption apply
  host-side (the demo tools are unlimited);
- shows **Trades** in the bottom-centre action card when the focused talkable NPC advertises `trades` in `world:interest.npcs` (`world-lab-trades`,
  one button per offer as `world-lab-trade-<id>` with the configured label; e.g. `Watering Can (2 carrots)`). Stocked
  offers also show a `world-lab-trade-stock-<id>` chip (`N left`, or `Sold out` with the button disabled at zero); the
  chip/disabled state refreshes live from per-observer `remaining` in interest. Clicking sends host-local
  `trade { npcId, tradeId }`; the host validates range/ownership/stock/inventory and the trades disappear when focus leaves
  the merchant or the NPC has no trades. The debug hook exposes `tradeFocus` (`npcId` + offers including any `remaining`);
  a successful trade adds the chat line `<name> traded: <label>` from the `trade` event, updates Pocket/Tools from
  interest, and a refusal (e.g. `You already own that tool.`, `That trade is sold out.`, `You don't have what that trade
  needs.`) appears in `world-lab-command-error`. The client never computes prices, stock or rewards; there is no
  currency;
- exposes **performance controls and telemetry** in the Menu's **Settings** tab (`world-lab-performance`): a **Low-power mode** checkbox
  (`world-lab-low-power`) switches the renderer between `Scene.quality.medium` and a low tier (`Scene.quality.low` plus
  a 30 fps cap and dynamic resolution scaling 0.5–1 with `frameMs: 24`). Low-power starts enabled on coarse-pointer or
  narrow (<768 px) viewports, the user's choice is stored in `localStorage` (`creaton.worldLab.lowPower`) and survives a
  reload. The readout (`world-lab-perf`, e.g. `30 fps · 114 draws · 151 instances · scale 0.52 · 721×515`) is sampled
  from `Scene.View.onFrame` into a ref at display rate and copied into React only at 2 Hz, so telemetry itself adds no
  per-frame re-renders; the debug hook exposes `lowPower` and `perf` (`fps`, `frameMs`, `simMs`, `renderMs`, `draws`,
  `instances`, `renderScale`, `dpr`, `backingWidth`, `backingHeight`, `quality`);
- supports **branching NPC dialogue**: when the host sends `npc:talk` for a tree NPC, the dialogue line renders as
  usual and the speaking player's client shows the node's host-configured choices as buttons
  (`world-lab-dialogue-choices`, `world-lab-dialogue-choice-<id>`). Clicking sends `talk { npcId, choiceId }`; the host
  validates the choice against the player's current node and returns the next node/choices. Observers and players who
  did not speak see the line but no buttons (`data.from === playerPubkey` gates choices). Hosts may enable world
  `filterDialogueChoices`, in which case the host sends only currently usable quest choices (e.g. hand-in only when the
  quest is active and the items are held); the client just renders the list it receives and hides the container when it
  is empty — it computes no availability itself. Terminal nodes hide the container; E sends a bare `talk` and restarts
  at the tree root. The debug hook exposes `dialogue` (`npcId`/`nodeId`) and `dialogueChoices`; plain line/rule NPCs
  still show no buttons and keep their existing behavior;
- shows a **Requests** card in the left column (mobile: the middle column) when the host sends
  `world:interest.self.quests` (see the Pocket/neighbours pass section): heading **Requests** with an
  `N open`/`All done` pill, villager name + Open/Done badge, serif title, item glyph with count pips and
  `have/count` aria labels, reward chips for items, coins and energy, optional step/timer chips and a repeatable
  marker with sr-only text. The same `world-lab-quests` and `world-lab-quest-<npcId>-<questId>` test ids and
  accept/complete chat events remain. Reward tool grants (e.g. Bram's Hoe) are not in `QuestView.reward`, so the
  dialogue names the tool and the host grants it rather than a tracker chip. Hosts without quest config omit the
  field, so the card stays hidden; the client only displays quest state — all validation, timers/expiry, step
  progress, inventory/energy/coin changes, all-or-nothing multi-item consumption and persistence happen host-side;
- shows a **coin balance** in the bottom-left Pocket (`world-lab-coins`, aria-label e.g. `4 coins`) when the host
  sends `world:interest.self.coins`; only coin-configured worlds include it (the current demo enables 30 starting
  coins, so a coin icon + `30` renders; coin-free legacy worlds show no line). The debug hook exposes `coins`
  (`number | null`), and the client never prices trades or changes balances;
- **reconnect:** if the room closes unexpectedly (for example the host restarts), the page keeps the selected world,
  shows a top-centre toast `Connection lost — waiting for the host…` (`world-lab-reconnecting`) with a `world-lab-reconnect-now`
  Retry button, probes `/worlds` about once a second, and re-runs the normal signed join once the host answers again.
  It then clears the notice and re-syncs position, claims/crops, inventory and energy from host snapshots. Intentional
  world switches/portal travel do not trigger reconnect; reconnect reuses the previously verified world entry and a
  changed host ruleset/config requires a refresh to re-discover worlds;
- has **on-screen touch controls** on coarse-pointer devices (phones/tablets) or narrow viewports (<768px): a bottom-left
  D-pad (forward/back/left/right) and bottom-right **Jump** and **E** buttons, anchored above the bottom safe area (the
  global tab bar is hidden on `/lab/world` and `/lab/vale`) (`world-touch-controls`,
  `world-touch-forward`/`-back`/`-left`/`-right`/`-jump`/`-interact`, accessible labels). Holding a direction feeds the
  same key state as WASD and releases on pointerup/cancel/lost-capture; Jump/E use the same one-shot refs as Space/E. The
  mobile Pocket and action stack sit above the controls; fine-pointer desktop at 1400px renders none of them, and no
  gamepad remapping or click-to-move exists yet;
- offers **portal travel** in **Menu → World & travel**: destination cards for the other worlds on the current host
  (one click selects; the default is the other world), plus destination/profile-import selects and the **Travel** button;
  an expandable **Travel to another host** form shows the seed directory (own + trusted + configured peers) and
  discovers another host/world. Travel exports the soft profile, signs player consent, requests the source
  co-signature, consumes the ticket at the target with a fresh auth proof, optionally imports the soft profile
  (`new-character` / `merge` / `visitor-snapshot`), then switches and joins the target (status/errors stay in the tab);
- has a **Friends & groups** drawer opened from the top-left Friends button: invite link + copy button, mutual NIP-02
  follows as friends, follow/unfollow and private NIP-51 mute/unmute for players in range, muted chat hidden locally.
  This is a client-side social MVP; it is separate from the host-local private layer and from host administration;
- the same drawer embeds the **Private social & groups** panel (loaded once a world is selected): host-local private friends with
  request/accept/decline/remove, directed block/unblock, invite-only or open groups/towns with invite/accept/join/leave,
  owner/moderator promotion and removal, and a player report form (target, reason, optional detail). These lists are
  stored on the host and are not portable across hosts; the report queue is reviewed in the moderation lab;
- shows a clear WebGPU fallback message while keeping the HUD and controls usable;
- works unchanged against the no-claims Plaza and the claim-enabled Garden sandbox.

Verified in Chromium with WebGPU:

- **Original farm animals (2026-12-29 follow-up; desktop 1400×1000 + touch mobile 390×844, isolated hosts and the live
  demo):** all four animal GLBs returned HTTP 200 `model/gltf-binary`; the client loaded all eight NPC rigs
  (`bram`, `cow`, `dog`, `hen`, `pip`, `sheep`, `tilly`, `wren`) with no fallback, and the Garden showed nine
  neighbours with their own rigs. Each animal entered `walk`/`Walk` and moved 3.2–5.8 m during the sample at its
  configured 0.7–1.2 m/s. The Journal showed five villager cards plus the new **Companions** Biscuit card and its
  host-sent heart row (`Biscuit: 0 of 5 hearts` at zero); nearby rows included all three silent animals and their
  empty rows. No new commands or client-side points were added. On the isolated standard host, walking to Biscuit
  produced `E — Talk to Biscuit`, one accepted talk and +2 host friendship points (still 0/5 hearts at max 100);
  on an isolated `friendship.max = 10` host the same talk produced `points: 2, hearts: 1` and both Nearby and Journal
  changed from `0 of 5` to `1 of 5`. The first run caught a real interaction bug — the old front-yard loop let plot
  focus show `E — Claim plot` beside Biscuit — so his loop moved to the clear side yard
  `(-11,-16)/(-6,-16)/(-6,-12)/(-11,-12)` and a host geometry assertion now prevents overlap with plot interaction
  range. Both the rerun and the final live-host audit had 0 page errors, 0 horizontal overflow at 1400 and 390 px,
  the 3D canvas at centre, and the companion card intact; the live host was restarted on the merged config/data and
  `Traveler ee4734`'s saved record was byte-identical (SHA-256) before and after. Asset previews:
  [original farm-animal sheet](../docs/game-framework/images/one-game-world-lab-farm-animals.jpg).
- **HM-inspired art pass (2026-12-29; desktop 1400×1000 + touch mobile 390×844, isolated host with a 12 s day):**
  joined Garden as `avatar: "farmer"`, `npcAvatar: "hm-villagers"`, `npcAvatars: ["bram","pip","tilly","wren"]`;
  all five NPCs reported `Idle` with their cast rigs (`guide`→wren, `moss`→tilly, `pip`→pip, `bram`→bram,
  `tilly`→tilly). `scene: { props: 58, entities: 283, error: null }` loaded all 13 placed HM assets plus
  well/bench/lantern/fence; the desktop meadow instanced 1,035 `grass-tuft` tufts in 4 batches at 1.3 m (533 at 1.85 m
  on mobile low-power), and a 1400×1000 snapshot read 97 fps / 279 draws / 400 instances. Pip's 18 trade buttons showed
  the 15 seed packets; buying turnip/carrot/strawberry seeds left 8 of 30 coins. After planting and watering all three
  across watered nights (75 s), every crop displayed **all five atlas stages** (`cropVisuals` hostStage 0–3 → visual
  stages 1–5, `mode: "atlas"`, 7–16 parts, 12–16 on maturity; `cropAssets: { loaded: [carrot, strawberry, turnip],
  pending: [], errors: {} }`). Harvest yielded one of each; turnip/carrot plots cleared and strawberry regrew with
  `harvests: 1`. Walking north stopped at `z ≈ -11.02` against the farmhouse box (11 boxes / 14 circles), and at
  390×844 the mobile HUD mounted with no horizontal overflow (`scrollWidth 390`). No page error, console error or
  failed asset request (only the pre-existing missing `/favicon.ico`). Screenshots:
  [HM garden](../docs/game-framework/images/one-game-world-lab-hm-garden.png),
  [five-stage crops](../docs/game-framework/images/one-game-world-lab-hm-crops.png),
  [mobile](../docs/game-framework/images/one-game-world-lab-hm-mobile.png). Human visual sign-off is still pending.
- **Game HUD audit (two desktop clients 1400×1050 and 1280×900, plus a 390×844 touch mobile):** opening `/lab/world`
  with **no query string** connected both players to `Claim Garden` at `http://127.0.0.1:4200` and remembered host/world.
  At 1400/1280/1024 the desktop HUD had no horizontal or vertical page scroll and no overlapping panels: chat
  bottom-right (e.g. `1064..1384 × 828..1034` at 1400), Pocket bottom-left, Garden card bottom-centre, Nearby right
  column, profile+Friends top-left, Menu+Close top-right; the app tab bar was absent. Chat and emotes crossed both ways;
  the Friends drawer opened with invite + private social; the Menu tabs showed World & travel, How to play, Settings
  (low power + telemetry) and Lab tools (host, worlds, manifest, avatar status); Escape closed both overlays. **Portal
  travel** from the menu went `Claim Garden → Creaton Plaza` ("Arrived in Creaton Plaza — soft profile imported",
  Garden actions gone, World features shown) and back to `Claim Garden` where the other player was still present.
  **Close** navigated a test client to `/play`. At 390×844 the compact HUD mounted (desktop tree absent), Pocket sat
  above the touch controls, chat opened as a sheet and delivered a message to the desktop client, Nearby opened from its
  pill, and the menu/friends drawer worked. Re-ran on the new HUD with all green: timed quests, crop pests,
  stock-limited trades and dialogue-choice filtering. Screenshots:
  [one-game-world-lab-hud-desktop.png](../docs/game-framework/images/one-game-world-lab-hud-desktop.png),
  [one-game-world-lab-hud-menu.png](../docs/game-framework/images/one-game-world-lab-hud-menu.png),
  [one-game-world-lab-hud-social.png](../docs/game-framework/images/one-game-world-lab-hud-social.png),
  [one-game-world-lab-hud-mobile.png](../docs/game-framework/images/one-game-world-lab-hud-mobile.png),
  [one-game-world-lab-hud-mobile-chat.png](../docs/game-framework/images/one-game-world-lab-hud-mobile-chat.png);
- **Nature-pack scene run (two desktop clients + one Plaza client, isolated hosts):** with the 45-prop Garden scene,
  `scene.loaded` was `[bush, flower-bush, flowers, grass, mushroom, oak-tree, pine-tree, rock]` plus the four homestead
  assets, `scene.error: null`, 96 Garden / 139 Plaza entities, 45 / 46 props; every nature GLB was served HTTP 200 at
  the manifest byte size and no page/console error appeared. Desktop medium 59.9–60.2 fps (116 draws / 203–211
  instances) at 1400×1050 and 1280×900; mobile 390×844 DPR2 touch low-power 30 fps / 253×547 backing with touch
  controls; join 742 ms desktop / 872 ms mobile. Screenshots:
  [one-game-world-lab-nature-garden.png](../docs/game-framework/images/one-game-world-lab-nature-garden.png),
  [one-game-world-lab-nature-plaza.png](../docs/game-framework/images/one-game-world-lab-nature-plaza.png),
  [one-game-world-lab-nature-mobile.png](../docs/game-framework/images/one-game-world-lab-nature-mobile.png),
  [one-game-world-lab-nature-pack.png](../docs/game-framework/images/one-game-world-lab-nature-pack.png);
- **Gameplay integration (two clients, live host with a test collision box):** `/worlds` advertised the box, bounds 24,
  radius 0.38 and Garden `interactionRange: 2`; both clients loaded the sprout avatar and saw each other. Walking into
  the box stopped at `x≈1.62` with a collision event and the host accepted `x≈1.6`; Walk/Run/Jump clips, camera orbit,
  remote `Walk`→`Idle`, chat, predicted-vs-server reconciliation, Garden claim/crop sync with remote `Use` replay, and
  the cross-host portal trip into the target Garden with the sprout avatar all passed. During a jump the host reported
  `self.y≈0.45`, the observer saw the remote `Jump` clip and landing, and the Garden observer replayed the actor's `Use`
  from the host action event. After switching `/lab/world` from absolute `move` targets to `walk` input intents and
  reading gameplay from the signed manifest, the whole browser suite (this integration run, the Garden button run and
  the E-only loop) was rerun green; the test hook reported `gameplaySource: "manifest"`, `manifestVerified: true` and
  the verified manifest hash.
- **Tampered-manifest run:** Playwright rewrote `manifest.gameplay.playerRadius`/`spawn` in the `/worlds` response.
  `/lab/world` rejected both worlds (`manifest_bad_signature`), showed "This host advertises no verifiably signed
  worlds", rendered no world tabs and never joined. The real-host runs above verified normally; a target host's
  manifest also verified during portal travel.
- **E-only Garden loops:** turnip (plot-2, from spawn) and carrot (selected in the Seed selector) both ran claim → plant
  → water → growing prompt/error → wait stage 3 → harvest using E only; the observer saw claim/crop state sync and remote
  `Use`. Carrot prompts read `Plant carrot`/`Water carrot`/`Harvest carrot`; the Pocket showed `carrot × 1` and the
  server reported `inventory: {carrot:1}`.
- **Gardening energy:** with `max 5`, costs plant 3 / water 1 / harvest 1 and regen 0.5/s, both clients started at
  `5.0 / 5`; claiming was free, planting left ~2.05, watering ~1.10, harvesting yielded `turnip × 1` and ~1.12. The next
  plant was rejected ("You're too tired. Rest a little before gardening.") and the plot stayed empty; after regen reached
  ~3.11 E planted again (~0.16). Bob never acted and stayed at `5.0 / 5`; the energy HUD is absent on hosts without the
  config.
- **Three villagers:** against a plaza with Guide (`wren`), Moss (`gardener`) and Pip (`merchant`) at stations, both
  clients preloaded all three villager GLBs plus sprout, reported the three loaded rigs and `npcAvatar: "villager"`, and
  each NPC carried its own avatar and idled on both clients; the HUD listed all three names/activities and E from spawn
  focused the 2.12 m-distant Guide. The live demo loaded all three villagers, all six scene assets and 105 prop entities.
- **Bench rest:** with energy max 10 and plant/water/harvest costs 5/2/1, grow 1 s, regen 0.1/s and a `bench` rest spot
  at (3.2, 4) radius 2.2 cooldown 10 s, Alice farmed a turnip (energy 2.12, `turnip × 1`) then walked to (2.6, 2.4):
  focus `{ kind: "rest", spotId: "bench", prompt: "Rest at the bench" }`, hint `E — Rest at the bench`, energy 2.28. E
  restored it to 10/10, the HUD read `Energy 10.0 / 10 · plant 5 · water 2 · harvest 1 · +0.1/s`, and both Alice and Bob
  saw `Traveler 81ae7b rested at the bench` in chat. A second E immediately after was refused with `You just rested.
  Take a moment before resting again.` while energy stayed 10. Screenshot:
  `docs/game-framework/images/one-game-world-lab-rest.png`.
- **Garden seasons:** against a one-season spring cycle (30 s; turnip growth ×2; base grow 4 s; energy max 10, costs
  5/2/1, regen 0.1/s), both HUDs read `Season Spring · turnip growth ×2 · +1 harvest · 34% · 20s left` and then
  `39% · 19s left` 1.3 s later, with debug `season` advancing identically. Alice farmed a turnip with E: it reached
  stage 3 in 2003 ms (`readyAt − plantedAt = 2.000 s`) rather than the 4 s base, harvesting gave `turnip × 2` in the
  Pocket and `turnip harvested (x2)` in both chat logs, and energy went 10 → 2.22 (5 + 2 + 1 spent, regen applied). An
  older host without season config showed `seasons: null` in `/worlds`, no season HUD and debug `season: null`.
  Screenshot: `docs/game-framework/images/one-game-world-lab-seasons.png`.
- **Contextual dialogue:** against a Guide at a station on a 12 s greeting/patrolling cycle with energy max 20 and grow
  2 s, Alice's first two talks in greeting returned base line 0 and base line 1; after the cycle switched to patrolling,
  the activity rule line fired (`I'm making my rounds. Mind the pillars on your way.`). After farming a turnip, the
  inventory rule beat the still-active patrolling rule (`I see turnips in your pocket. Fine work!`); Bob received every
  line in his chat log. Screenshot: `docs/game-framework/images/one-game-world-lab-dialogue-rules.png`.
- **Branching dialogue:** against a plaza tree NPC `Bram` (`greet` → `restless`/`about` → terminal `farewell`) 1.58 m
  from spawn, E showed `Evening, traveler. The garden's been restless.` with three choice buttons; Bob saw the same HUD
  line and zero buttons. Clicking `about` → `ask` → `leave` moved Alice through `about` (`Bram. I keep the old bench
  and the old stories.`) and `restless` to `Mind the lantern on your way out.` with the choice container gone; Bob saw
  each line in order. E after the terminal restarted at `greet` with three choices and no error; both chat logs held
  all five lines. Screenshot: `docs/game-framework/images/one-game-world-lab-dialogue-tree.png`.
- **Quest loop:** in a Garden (grow 2 s; energy max 10, starting 6, costs 3/2/1, regen 0; tree NPC Bram at (2.2, 2.2)
  with `Bram's Turnip Errand`: 1 turnip → carrot ×1 + 4 energy), Alice walked to Bram and opened the tree. Clicking
  `handin` before accepting returned `That errand is not active.` and left the node, quest list and HUD unchanged.
  `offer` → `accept` showed the tracker `Bram's Turnip Errand — turnip 0/1 · reward carrot ×1, +4 energy`, added
  `Traveler … accepted “Bram's Turnip Errand”` to both chat logs, and showed no tracker for Bob. Clicking `handin`
  without a turnip returned `You don't have everything for that errand yet.` with the node and tracker unchanged. Alice
  farmed a turnip with E (energy 6 → 3 → 1 → 0; tracker `turnip 1/1`), returned and clicked `handin`: the node became
  `Just the thing! Take this carrot and a little energy.`, the tracker became `✓ Bram's Turnip Errand`, the turnip was
  consumed, `carrot × 1` appeared in the Pocket, energy went 0 → 4, and both chat logs showed
  `completed “Bram's Turnip Errand”`. Screenshot: `docs/game-framework/images/one-game-world-lab-quests.png`.
- **Quest chain:** in a Garden with Bram at (2.2, 2.2) (1 turnip → carrot ×1 + 4 energy) and Mara at (0, 2.5) whose
  `Mara's Carrot Soup` requires `{ npcId: "bram", questId: "turnip-errand" }` and needs 1 carrot for +3 energy, Alice
  walked to Mara first and chose `ask` → `accept`: the host returned `Finish the earlier errand first.`, the dialogue
  stayed on `errand`, no quest appeared and no tracker rendered. She then completed Bram's errand (energy 6 → 0 → 4,
  `carrot × 1`), returned to Mara and accepted: the tracker showed `✓ Bram's Turnip Errand` plus
  `Mara's Carrot Soup — carrot 1/1 · reward +3 energy`, and both chat logs carried the accepted event. E restarted
  Mara's tree at `greet`; `handin` completed it: the carrot was consumed, energy went 4 → 7, the tracker showed two `✓`
  rows, both chat logs carried completed events, and Bob had no tracker of his own. Screenshot:
  `docs/game-framework/images/one-game-world-lab-quest-chain.png`.
- **Multi-objective quest:** in a Garden with Mira at (2.2, 2.2) offering `Mira's Basket Order` (`items: { carrot: 2,
  turnip: 1 }` → tomato ×1; grow 2 s, energy max 60/start 50, costs 1/1/1), accepting showed debug `quests` carrying
  `items: [{carrot,2,have:0},{turnip,1,have:0}]` with **no** legacy `item`/`count`/`have` fields and tracker
  `Mira's Basket Order — carrot 0/2 · turnip 0/1 · reward tomato ×1`. Re-talking (tree restarts at `greet`) and
  clicking hand-in with an empty basket was refused with `You don't have everything for that errand yet.`; the quest
  stayed active, inventory stayed empty and the node stayed at `greet`. Farming 2 carrots and 1 turnip (crop selector)
  moved the tracker through `carrot 1/2 · turnip 0/1` → `carrot 2/2 · turnip 0/1` → `carrot 2/2 · turnip 1/1` (haves
  2 and 1; energy 50 → 41). Handing in at Mira set `✓ Mira's Basket Order`, logged
  `completed “Mira's Basket Order”`, consumed both carrots and the turnip and granted `tomato ×1`; the done row retained
  `items` with haves 0. Screenshot: `docs/game-framework/images/one-game-world-lab-quest-multi.png`.
- **Repeatable quest:** in a Garden with Mira at (2.2, 2.2) offering `Mira's Turnip Run` (1 turnip → carrot ×1,
  `repeatable: true`; grow 2 s, energy max 60/start 50, costs 1/1/1), accepting showed the active row with
  `repeatable: true` and tracker `Mira's Turnip Run ↻ — turnip 0/1 · reward carrot ×1`. After farming and handing in,
  the tracker read `✓ Mira's Turnip Run ↻` with carrot 1 (energy 47). A second hand-in without re-accepting was
  refused with `That errand is already complete.`; the quest stayed done, inventory stayed carrot 1 and the node stayed
  at `greet`. Offer → accept re-activated it (`active`, `turnip 0/1`, `↻`); a second farm + hand-in gave carrot 2
  (energy 44) with accepted and completed chat messages twice each. Screenshot:
  `docs/game-framework/images/one-game-world-lab-quest-repeat.png`. On the live demo, a fresh player completed Bram's
  repeatable errand twice: tracker `Bram's Turnip Errand ↻ — turnip 0/1 · reward carrot ×2` → `✓ Bram's Turnip Errand ↻`
  with carrot 2 + Hoe, re-accept active again, second hand-in carrot 4, accepted/completed chat counts 2 each.
- **Timed quest:** in a Garden with a repeatable 1-turnip → carrot quest carrying `timeLimitSeconds: 10` (grow 2 s,
  energy 60/50, costs 1/1/1), accepting showed the active row with `expiresAt`/`remainingSeconds` ≈ 10 and tracker
  `Mira's Turnip Run ↻ — turnip 0/1 · reward carrot ×1 · 10s left`. Two seconds later `remainingSeconds` was 7.67 with the
  same `expiresAt` and tracker `8s left`. At the deadline the tracker row vanished (`quests: []`, inventory empty) and
  chat showed `expired “Mira's Turnip Run”`. Offer → accept re-activated it with a fresh ≈10 s timer (later
  `expiresAt`); farming and handing in before the new deadline completed it (`✓ Mira's Turnip Run ↻`, carrot ×1, chat
  completed) and the done row carried no `expiresAt`/`remainingSeconds`. Screenshot:
  `docs/game-framework/images/one-game-world-lab-quest-timed.png`.
- **Sequential quest:** in a Garden with a repeatable `homestead-errand` (`steps`: turnip ×1, then carrot + turnip;
  final `need`: tomato ×1 → carrot ×2; grow 2 s, energy 60/50, costs 1/1/1), accepting showed the active row with
  `step: 1, stepCount: 3`, `turnip 0/1`, and tracker `Mira's Homestead Errand ↻ — Step 1/3 · turnip 0/1 · reward carrot
  ×2`. Farming a carrot first and trying to hand in was refused with `You don't have everything for that errand yet.`
  (quest stayed active at step 1, inventory `{carrot:1}`, node `greet`). Handing in a turnip advanced to `step: 2` with
  `items: [carrot 1/1, turnip 0/1]`, inventory `{carrot:1}` (no reward), energy 44, chat
  `advanced “Mira's Homestead Errand” (1/3)` and tracker `Step 2/3 · carrot 1/1 · turnip 0/1 · reward carrot ×2`.
  Farming the second turnip and handing in carrot + turnip advanced to `step: 3` (`tomato 0/1`, inventory empty,
  energy unchanged, chat `(2/3)`); an empty final hand-in was refused without mutation. After farming a tomato, the
  final hand-in completed (`✓ Mira's Homestead Errand ↻`, inventory `{carrot:2}`, energy 38, chat completed) and the
  done row had no `step`/`stepCount`. Offer → accept re-activated it at `Step 1/3 · turnip 0/1` with carrot 2 kept.
  Screenshot: `docs/game-framework/images/one-game-world-lab-quest-steps.png`.
- **Step rewards and lines:** in a Garden with a repeatable `homestead-errand` (`steps`: step 1 turnip ×1 → carrot ×1 +
  "Lovely turnip! Have a carrot for the road."; step 2 carrot + turnip → tomato ×2 + 5 energy + "Just what I needed.
  Energy for the road."; final tomato ×1 → carrot ×2; grow 2 s, energy 60/50, costs 1/1/1), accepting granted nothing and
  an empty step-1 hand-in was refused with no step reward. Handing in a turnip advanced to step 2/3 and showed the step
  line as the dialogue/HUD/chat response (`nodeId` remained destination `handed`), with inventory `{carrot:1}`, energy
  47 and tracker `Step 2/3 · carrot 1/1 · turnip 0/1 · reward carrot ×2`. Handing in carrot + turnip advanced to step 3/3
  with its own line, inventory `{tomato:2}`, energy 49 (44 + 5) and tracker `Step 3/3 · tomato 1/1 · reward carrot ×2`.
  The final hand-in showed the destination node text `Handed over. What's next?`, consumed one tomato and granted carrot
  ×2 (inventory `{tomato:1, carrot:2}`, energy 49, `✓ Mira's Homestead Errand ↻`, done row without step fields).
  Re-accept reset to `Step 1/3` with inventory/energy kept. Screenshot:
  `docs/game-framework/images/one-game-world-lab-quest-step-rewards.png`.
- **Choice filtering:** in a Garden with `filterDialogueChoices: true` and repeatable `turnip-run` (tree nodes greet
  [offer, handin, bye], errand [accept, decline], accepted [handin, later]), the fresh `greet` returned only
  `['offer','bye']` with **no** hand-in button in the DOM; `errand` returned `['accept','decline']`; `accepted` without a
  turnip returned only `['later']`. After farming, `greet` returned `['offer','handin','bye']`; hand-in granted carrot ×1
  and marked the quest done. After completion `greet` returned `['offer','bye']`, `offer` → `errand` returned
  `['accept','decline']` (repeatable re-accept), and re-accepting set `accepted` back to `['later']`. On the live demo,
  a fresh player's Bram `greet` rendered only offer/bye (0 hand-in buttons), `errand` accept/decline and a terminal
  `accepted`; an active quest with no turnip still showed only offer/bye, and the repeatable two-cycle run (carrots 2
  then 4, accepted/completed chat counts 2 each) passed with filtering enabled. Screenshot:
  `docs/game-framework/images/one-game-world-lab-choice-filter.png`.
- **Coins:** in a Garden with `coins: { starting: 2 }` and Pip at (2.2, 2.2) selling `Carrot (3 coins)` (stock 2) and buying
  `Sell turnip (2 coins)` (grow 2 s, energy 60/50, costs 1/1/1), the HUD read `Coins 2` and debug `coins` was 2. Buying a
  carrot with 2 coins was refused with `You don't have enough coins.` (coins 2, stock `2 left`, inventory unchanged).
  Selling the farmed turnip gave `Coins 4`; buying a carrot gave `Coins 1` / stock `1 left`; a second purchase at 1 coin
  was refused; a second sale + purchase reached `Coins 0`, carrot ×2, `Sold out` with the button disabled. The save held
  `coins: 0` and `tradeCounts.pip["buy-carrot"] = 2`; after a real SIGTERM restart the client auto-reconnected at Pip
  with `Coins 0`, carrot ×2 and the sold-out button persisted. Screenshot:
  `docs/game-framework/images/one-game-world-lab-coins.png`. That earlier run used a coin-free live demo (no `coins` in the debug snapshot
  or HUD).
- **Crop pests:** in a Garden with `pests: { afterSeconds: 2 }`, grow 8 s and energy 20 (costs 1/1/1, regen 0), after
  claiming, planting and watering (energy 18, stage 1) pests appeared at ~2.1 s: debug `plots` held `crop.pest: true`,
  stage 1, `readyAt` unchanged, the plot row read `turnip stage 1 · pests` and the hint `E — Clear pests`. After 2.5 s
  more the stage was still 1 and `readyAt` unchanged. Pressing E cleared pests only: energy stayed 18, the crop
  remained, `readyAt` shifted +2.74 s, the row lost `pests`; the crop then reached stage 3, E harvested it (energy 17,
  turnip ×1) and chat logged `pests appeared on plot-2`, `cleared pests on plot-2` and `turnip harvested (x1)`.
  Screenshot: `docs/game-framework/images/one-game-world-lab-pests.png`. The live demo is pest-free.
- **Demo quest-giver:** against the live demo host (`:4200` Garden, then four NPCs including Bram at (3.5, 1.5)), walking
  from spawn to Bram showed `Talk to Bram`; `offer` → `accept` set the quest active with tracker
  `Bram's Turnip Errand ↻ — turnip 0/1 · reward carrot ×2`, the accepted chat line, and debug `quests` holding the active
  row with `repeatable: true`. Screenshot: `docs/game-framework/images/one-game-world-lab-demo-quest.png`.
- **Environment:** with a 10 s day, 4 s clear/rain/heat weather cycle (regen ×1/×1.5/×0.75), base regen 0.5/s and
  energy start 10, 174 samples over 16.5 s saw all four phases and all three weather states. HUD samples included
  `Day · 17:12 · Heat · regen ×0.75`, `Dusk · 18:04 · Heat · regen ×0.75`, `Night · 20:01 · Clear` and
  `Dawn · 05:31 · Rain · regen ×1.5`; the daylight overlay alpha tracked darkness (0 at day, 0.2 at dawn/dusk, 0.45 at
  night), and the rain overlay appeared only during rain. Measured energy regen averaged **0.507/s clear, 0.739/s rain,
  0.381/s heat** (expected 0.5/0.75/0.375). Screenshot: `docs/game-framework/images/one-game-world-lab-environment.png`.
  On a host without environment config, debug `environment` was null, no `/worlds.environment` or HUD/overlays existed,
  and the dialogue-tree regression stayed green. A live-demo check on `:4200` read `Day · 16:21 · Rain · regen ×1.5`
  with both overlays present.
- **Environment lighting:** in a Garden with a 16 s day and 8 s clear/rain/heat cycle, 280 samples over 24 s covered all
  four phases and three weathers. Clear day showed 70,000 lux, sun `[1,0.97,0.9]`, ambient 1000, clouds 0.12 and lantern
  0; clear night showed 6,000 lux, sun `[0.58,0.68,1]`, ambient 380, clouds 0.15 and lantern 1,500, with the sun
  direction swung across the sky (`[-0.613,-1,-0.379]` → `[0.593,-1,-0.411]`); rain day showed 43,400 lux, cooled sun
  `[0.72,0.795,0.882]`, ambient 850 and clouds 0.92; heat day showed 75,600 lux, warm sun `[1,0.873,0.684]`, ambient
  1050 and clouds 0.28. The run observed 9 distinct sun levels (3,720–75,600 lux) and lantern levels 0–1,500 with one
  lantern light; the daylight tint overlay stayed present at day and night and the HUD was unchanged. On the plaza (no
  environment config) debug `environment` was null and `lighting.mode` was `"static"` with 70,000 lux, white sun
  `[1,1,1]`, baseline ambient 1000 / sky colour / clouds 0.5, inert lanterns (intensity 0, count 1) and no daylight
  overlay. Screenshots: `docs/game-framework/images/one-game-world-lab-lighting-day.png`,
  `docs/game-framework/images/one-game-world-lab-lighting-night.png`,
  `docs/game-framework/images/one-game-world-lab-lighting-rain.png`. Visual sign-off is a human task.
- **Tools:** in a Garden (energy max 20 starting 12, costs 3/2/1, regen 0; tools hoe plantEnergyDiscount 1,
  watering-can waterEnergyDiscount 1, sickle harvestBonus 1; Bram's errand reward carrot ×1 + `tools: ["hoe"]`), debug
  `tools` was `[]` and no `world-lab-tools` row rendered at join. Alice accepted Bram's errand and farmed a turnip: plant,
  water and harvest changed energy by exactly **3 / 2 / 1** (12 → 9 → 7 → 6). Handing it in granted `carrot × 1`, the
  Hoe (`tools: [{ id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 }]`), `Tools: Hoe` and
  `✓ Bram's Turnip Errand`. A second turnip then cost **2** to plant (6 → 4) while water stayed 2 and harvest 1 (no
  Watering Can/Sickle), ending at 1 energy with inventory `carrot 1 · turnip 1` and no harvest bonus. A host without
  tools showed null `/worlds.tools`, debug `tools: []` and no HUD. Screenshot:
  `docs/game-framework/images/one-game-world-lab-tools.png`.
- **Equip-mode tool switching:** in a `toolMode: "equip"` Garden (energy max 40 starting 30, grow 2 s, costs 3/2/1,
  regen 0; tools hoe/watering-can/sickle; a one-turnip trade granted all three): no-tools loop cost **3/2/1** (30 → 24)
  yielding 1; after the trade, debug `tools` listed all three and `equippedTool` was `hoe` (auto-equipped first in
  config order), with three `world-lab-tool-*` buttons and Hoe pressed. Hoe loop cost **2/2/1** (24 → 19) and yielded
  **1** (the Sickle's bonus did not leak). Clicking `world-lab-tool-watering-can` switched `equippedTool` and pressed
  state; its loop cost **3/1/1** (19 → 14), yielding 1. Clicking `world-lab-tool-sickle` gave **3/2/1** (14 → 8) and a
  **2-turnip** harvest (inventory 4). After a real host restart on the same data dir the client auto-reconnected with
  `equippedTool` still `sickle`, all three tools, energy 8 and 4 turnips preserved, and the Sickle button still
  `aria-pressed="true"`; no page/console errors. Screenshot:
  `docs/game-framework/images/one-game-world-lab-tool-equip.png`.
- **Tool durability:** in a Garden with `hoe` uses 2, `watering-can` uses 2, `sickle` uses 1 (energy max 80/start 60,
  costs 3/2/1, grow 2 s, regen 0; a one-turnip trade grants all three), the no-tools loop cost **3/2/1** (60 → 54)
  yielding 1. After the trade, debug `tools` showed `uses` 2/2/1 with `usesLeft` equal to full, and the HUD read
  `Tools: Hoe (2/2) · Watering Can (2/2) · Sickle (1/1)`. Loop 1 cost **2/1/1** (54 → 50), yielded **2**, and the HUD
  read `Hoe (1/2) · Watering Can (1/2) · Sickle (0/1)`. Loop 2 cost **2/1/1** (50 → 46) and yielded **1** (Sickle
  exhausted); the HUD read `Hoe (0/2) · Watering Can (0/2) · Sickle (0/1)`. Loop 3 cost the full **3/2/1** (46 → 40)
  and yielded 1. The save held `toolUses = {hoe:0, watering-can:0, sickle:0}`; after a real SIGTERM restart the HUD
  stayed at zeros with energy 40 and turnip ×4 persisted. Screenshot:
  `docs/game-framework/images/one-game-world-lab-tool-durability.png`.
- **Performance matrix:** against a demo-like Garden (4 NPCs, 8 props, tools, no weather overlay; fresh identity per
  context) with WebGPU: desktop medium held **60.3 fps** (59.8–60.8) at 1400×1000 with 114 draws / 151 instances,
  18.2 ms frame, join 868 ms and 21.8 MB JS heap. Toggling low-power on the same page switched the live renderer to
  **30.1 fps** with a dynamic 0.42× render scale (592×423 backing, ~18% of medium's pixels; screenshots show 721×515
  at 0.52×), 114 draws, 24.1 MB heap; reloading kept low-power enabled (stored choice `1`). A 390×844 DPR2 touch
  context defaulted to low-power: 30.1 fps, 244×528 backing (0.50×, DPR 1.25), 17.3 MB heap, touch controls present,
  join 721 ms. With 4× CPU throttling desktop medium still rendered ~61 fps (GPU-bound; 0.99 ms sim) and low-power
  ~30.2 fps at 592×423. Initial navigation transferred 51 resources / ~2.06 MB; console errors were only the favicon
  404. Screenshots: `docs/game-framework/images/one-game-world-lab-performance.png` (desktop low-power card) and
  `docs/game-framework/images/one-game-world-lab-performance-mobile.png` (mobile).
- **Weather growth/forecast:** in a Garden with a 3 s base grow time, 3 s clear/rain/heat cycle, energy start 40 and
  costs 1/1/1, turnips planted in clear, rain and heat stored frozen `readyAt − plantedAt` values of **3.000 s**,
  **2.400 s** and **3.750 s** (base ÷ 1 / 1.25 / 0.8). HUD lines were `Night · 01:35 · Clear · next Rain in 2s`,
  `Night · 04:11 · Rain · regen ×1.5 · growth ×1.25 · next Heat in 1s` and `Dawn · 06:18 · Heat · regen ×0.75 · growth
  ×0.8 · next Clear in 2s`; all three crops harvested (Pocket turnip 1 → 2 → 3, energy 40 → 37 → 34 → 31) and the
  debug weather view carried matching `cropGrowthMultiplier` and `next` values. Screenshot:
  `docs/game-framework/images/one-game-world-lab-weather-growth.png`.
- **Rain auto-watering:** in a Garden (grow 6 s, energy start 10, costs 3/2/1, regen 0; 3 s clear/rain/heat cycle where
  only rain has `watersCrops: true`), Alice planted a turnip in clear (energy 10 → 7) and did not press water: the crop
  stayed dry (`watered: false`, stage 0, focus `Water turnip`). When rain began the host watered it automatically
  (`watered: true`, stage 1, focus `Turnip is growing…`) with energy still **7** (no water cost) and HUD
  `Dusk · 18:00 · Rain · waters crops · next Heat in 3s`. Harvesting cost only 1 energy (7 → 6) and gave `turnip × 1`;
  heat later read `Dusk · 19:21 · Heat · next Clear in 3s` with no `waters crops` marker. Screenshot:
  `docs/game-framework/images/one-game-world-lab-rain-watering.png`.
- **Trading:** in a Garden (grow 1 s, energy start 16 with plant/water/harvest costs 3/2/1 and regen 0; Bram's errand
  rewards carrot ×1 + Hoe; Pip at (0.5, 2.5) trades Watering Can for 1 carrot and Sickle for 1 turnip), the first turnip
  cost 3/2/1 energy (16 → 10); handing it to Bram gave `carrot × 1`, the Hoe and `Tools: Hoe`. Focusing Pip showed two
  trade buttons; buying the Watering Can consumed the carrot, added the tool (`Tools: Hoe · Watering Can`) and logged
  `traded: Watering Can (1 carrot)`. A second click was refused with `You already own that tool.` and changed nothing.
  A second turnip cost 2 (plant) / 1 (water) / 1 (harvest); its turnip bought the Sickle (`Tools: Hoe · Watering Can ·
  Sickle`, chat `traded: Sickle (1 turnip)`). A third turnip cost 2/1/1 and harvested for **2 turnips** (energy ended at
  2), and the Trades row disappeared after leaving Pip. Screenshot:
  `docs/game-framework/images/one-game-world-lab-trades.png`. A live-demo check walked to Pip at (11.5, 1.5) and found
  `Talk to Pip` with both demo trades (`Watering Can (2 carrots)`, `Sickle (2 turnips)`); that run predates stock limits.
- **Stock-limited trades:** in a Garden with two clients (grow 2 s, energy max 60/start 50, costs 1/1/1, no tools; Pip at
  (2.2, 2.2) with `Carrot (1 turnip)` stock 2 and an unlimited `Tomato (1 turnip)` trade), Alice farmed 3 turnips
  (energy 50 → 41, turnip × 3) and both walked to Pip. Initially both saw the carrot button enabled with **`2 left`**
  (`tradeFocus` remaining 2) and the tomato button had **no** stock chip or `remaining`. Alice's first carrot purchase
  showed **`1 left`** (turnip 2, carrot 1); the second showed **`Sold out`** with the button disabled (turnip 1, carrot 2)
  while Bob still saw **`2 left`** and remaining 2. Alice's unlimited tomato purchase succeeded (tomato 1, turnip 0) with
  no stock chip. The save held `tradeCounts.pip["carrot-for-turnip"] = 2` only. After a real host restart on the same
  data dir both clients auto-reconnected at Pip: Alice was still sold out with carrot 2, tomato 1 and energy 41, while
  Bob still had `2 left`. Screenshot: `docs/game-framework/images/one-game-world-lab-trade-stock.png`. On the live demo,
  Pip showed three trades with chips `1 left`/`1 left`/`2 left` and `tradeFocus` remaining 1/1/2.
- **Needs-driven utility AI:** against a Plaza with one utility NPC on a 4× faster cycle (rest 2 s, stroll 3 s, tend
  2.5 s; growth 2.0/3.2), 12.5 s of sampling recorded the repeating order **resting → strolling → tending → resting →
  strolling → tending**. HUD rows were `Tilly gardener · resting` at `(2.5, 6.5)`, `Tilly gardener · strolling` at
  `(-7.5, -1.5)` and `Tilly gardener · tending` at `(-4.5, 1.5)`. Resting/tending stayed at speed 0 while strolling
  moved at 1.4 u/s with changing positions; a strolling screenshot was captured. On the live demo (`:4200` Garden, five
  NPCs) Tilly was observed strolling with HUD `Tilly gardener · strolling · -7.5 / -0.4`. Screenshot:
  `docs/game-framework/images/one-game-world-lab-utility-ai.png`.
- **Environment-aware utility AI:** against a Plaza with a 20 s day and 6 s clear/rain cycle, one utility NPC with
  `work` 100 static and `tend` (0, rain −150, night −150) vs `rest` (0, rain +10, night +10), 1.5 s activities: 272
  samples over 26 s (105 steady after ≥2.1 s in the same phase+weather) produced **40 tending samples in clear
  daytime**, **27 resting in rain**, **34 resting in clear night** and 4 resting in night+rain, with **zero** steady
  samples choosing the wrong activity. Observed transitions were tending (t≈0, day/clear) → resting (t≈2.3 s, day/rain)
  → tending (t≈20.6 s, day/clear) → resting (t≈25.1 s, day/rain), so weather/phase changes applied only at activity
  boundaries; HUD rows were `Tilly gardener · tending` and `Tilly gardener · resting`. Screenshot while resting in rain:
  `docs/game-framework/images/one-game-world-lab-utility-environment.png`. A live-demo check with Tilly's rain/heat/night
  preferences showed five NPCs, clear/day and resting → strolling (`Tilly gardener · strolling · -7.5 / -1.5`).
- **Player-presence utility AI:** against a Plaza with one utility NPC (`work` 100 static; `rest` utility 1 +
  `playerUtility` radius 5/near −20 at `(2.5, 6.5)` vs `tend` utility 0 + radius 4/near +10 at `(-4.5, 1.5)`, 1.5 s
  activities), 98 samples over three phases showed: **resting** at `(2.5, 6.5)` while the player stood at spawn
  (6.96 m from the rest start, 4.74 m from the tend start — outside both radii); **tending** at `(-4.5, 1.5)` after the
  player walked to `(0, 3.4)` (3.92 m from the rest start, inside radius 5 so rest lost its 1-point base edge, and
  4.92 m from the tend start, outside radius 4); and **resting** again at `(2.5, 6.5)` after the player walked to
  `(0, −3.4)` (10.18 m / 6.63 m away). Activity order was resting → tending → resting at t≈0 / 4.8 s / 10.8 s; HUD rows
  were `Tilly gardener · resting` and `Tilly gardener · tending`; no steady sample left the expected activity.
  Screenshot: `docs/game-framework/images/one-game-world-lab-utility-presence.png`. A live-demo check with Tilly's
  audience/shyness preferences showed five NPCs and resting → tending in heat/day with HUD `Tilly gardener · tending ·
  -4.5 / 1.5`.
- **Seeded random utility AI:** in a Garden with two added utility NPCs (`steady` and `wanderer`: one `bored` need weight 0
  and three 2 s activities `alpha`/`beta`/`gamma` at utility 0; only `wanderer` configured `utilityRandomness: { jitter:
  100, seed: 7 }`, grow 0), 15 s of sampling showed `steady` on `alpha` throughout while `wanderer` varied `alpha → beta →
  gamma → beta` (3 distinct labels). HUD rows read `Steady tester · alpha | -2.5 / 0.5 | bored 0/100` and `Wanderer
  tester · alpha | 3.5 / 0.5 | bored 0/100`; `/worlds` exposed no randomness or draw fields, and the garden save after
  stopping the host held `npcUtilityDraws: { wanderer: 24 }` (8 decisions × 3 draws; no `steady` entry) with `npcNeeds`
  for `steady`/`tilly`/`wanderer`. The client has no new code for this: it already renders the host-chosen `activity`
  label and the needs row.
- **NPC crowd separation:** in a Garden with two added identical-route walkers (`twin-a`, `twin-b`: route `(-8,5) →
  (-8,-2) → (-3,-2)` looped at 1.4 u/s), `npcSeparation: { radius: 1.8, strength: 1 }` kept them 1.798–1.859 m apart
  (avg 1.819) across 107 samples while they walked the same route in parallel; the same world without `npcSeparation`
  reported distance 0 for all 107 samples. `/worlds` exposed no separation config and the client required no changes: it
  simply interpolates/renders the host's authoritative `npcs[].x/z`. Screenshots:
  `docs/game-framework/images/one-game-world-lab-crowd-separation.png` and
  `docs/game-framework/images/one-game-world-lab-crowd-separation-baseline.png`.
- **NPC player avoidance:** in a Garden with one added walker (`walker`: `(-5,8) → (-5,-4)` at 1.0 u/s, loop false) and
  the player standing at `(-4.5,0)` on its snapped path, the walker passed **0.204 m** from the player with **0 m**
  sideways deviation without avoidance; with `npcPlayerAvoidance: { radius: 1.2 }` it deviated up to **2.0 m** sideways,
  kept **1.205 m** minimum distance while passing (165 client-interpolated samples), reached and stopped at the end
  waypoint, and `/worlds` exposed no avoidance config. The client needed no changes: it interpolates the host's
  authoritative `npcs[].x/z` (and shows idle at `speed: 0` while a blocked NPC waits). Screenshots:
  `docs/game-framework/images/one-game-world-lab-npc-avoidance.png` and
  `docs/game-framework/images/one-game-world-lab-npc-avoidance-baseline.png`.
- **NPC needs HUD + persistence:** against a Plaza with Guide and Tilly (Tilly `work` start 10, max 100, growth 2/s, one
  60 s `tending` activity at `(-4.5, 1.5)`), the needs row under Tilly moved `work 12/100` → `work 22/100` over 5 s
  (snapshot 11.63 → 21.59) while she stayed tending at `(-4.5, 1.5)`; Guide rendered no needs row and exposed no `needs`.
  The save held `npcNeeds.tilly.work = 25.25` with no Guide entry. After a real SIGTERM host stop and restart on the same
  data dir, the client auto-reconnected and needs resumed at 26.06 → 29.31 (`work 26/100` → `work 29/100`, i.e. from the
  saved value rather than the configured start of 10), with Tilly re-tending at `(-4.5, 1.5)` (33 samples before and 11
  after restart). Screenshot: `docs/game-framework/images/one-game-world-lab-npc-needs.png`. On the live demo, Tilly's
  HUD line read `Tilly gardener · strolling | -7.5 / 1.9 | work 5/100 | rest 2/100` with values changing
  (`work 4/100 → 5/100`, `rest 26/100 → 2/100`), while Guide, Moss, Pip and Bram rendered no needs row.
- **Host restart + reconnect:** with grow 4 s and energy max 50 / starting 20 / costs 2-1-1 / regen 0.1/s, Alice claimed
  plot-2, planted, watered (stage 1, energy 17.22), walked to x=0.94 and let the host save. Playwright stopped the host
  with SIGTERM; both clients showed the reconnect notice. Restarting the host on the same data dir made both auto-rejoin
  (`Connected · Restart Garden`, notice gone): position stayed x=0.94, energy 17.28 (not reset to 20), inventory stayed
  empty, and both clients saw the same owner with `turnip stage 2`. The crop then reached the harvest prompt; E gave
  `turnip × 1`, energy 17.41 → 16.42, and both clients saw the plot cleared.
- **Mobile touch controls:** in a 390×844 `hasTouch`/`isMobile`/DPR-2 viewport, all six controls were visible and
  accessible; tapping E claimed plot-2 (`Plant turnip`), holding → reached x=1.45 and release stopped at speed 0, holding
  ← returned to x=0.02 with plot focus restored, tapping Jump reached `y=0.17` / `state=jump` / `clip=Jump` and landed to
  idle, then tapping E planted (`turnip stage 0`, `Water turnip`). A 1400×1000 desktop page showed no touch controls.
  Screenshot: `docs/game-framework/images/one-game-world-lab-mobile.png`.
- Two authenticated clients joined a live Plaza, saw each other in range, exchanged chat/emotes, and later both
  travelled to the Garden host; a claim made by one appeared for the other.
- The **browser portal flow across two hosts** worked: Player A exported from Host A Plaza, signed consent, Host A
  co-signed the ticket, Host B accepted it with player auth, imported the soft profile, and the page arrived and joined
  Host B Garden. The exported profile contained `displayName`/inventory and no claims; walking out of range removed the
  other player from the HUD.
- Portal consent is now a signed kind-27000 Nostr event (`buildPortalConsentEvent`), so NIP-07/passkey-style signers do
  not need to expose or use a raw local key for consent. The browser portal run above used that event path.
- A WebGPU-disabled run showed the fallback text while still connecting; `/lab/one-game` still loads.
- Two authenticated browser clients exercised the host-local **Private social & groups** panel: friend
  request → incoming request → accept → both friend lists, invite-only group create → invite → accept → membership
  visible to the owner, and a player report. In `/lab/moderation` an operator loaded the queue with the admin token,
  resolved a report with **Ban target** (the banned client's social panel got `banned`), then **Unban**; a second report
  was resolved with **Mute target** then **Unmute**, and a third with **Dismiss**.

The lab uses the signed-in Creaton identity, or creates a durable local identity when none exists, and signs every
evidence/proof locally. Portal consent is a signed kind-27000 Nostr event, so NIP-07/passkey signers can travel; the
legacy raw signature path remains accepted by the host for compatibility. The host no longer trusts a bare
`playerPubkey`; see
[docs/game-framework/HOSTING.md](../docs/game-framework/HOSTING.md) and
[THREAT_MODEL.md](../docs/game-framework/THREAT_MODEL.md) for the remaining revocation/rate-limit work.
`one check`, `one test` and `one build` pass.

## Moderation lab

`/lab/moderation` is the operator-side foundation for the reference host. It is not a player-facing page and has no
route link outside the Home lab nav. Enter the host URL (default `http://localhost:4200`) and the host's configured
`adminToken`; the token is kept only in page state, never in storage or a bundle, and is sent as
`X-World-Admin-Token`. **Load** fetches `GET /reports?status=open` and `GET /moderation`, then the page can:

- review open reports and resolve each with **Dismiss**, **Mute target**, or **Ban target**
  (`POST /reports/:id/resolve`), which applies host-wide moderation and closes the report;
- see the host-wide banned and muted lists; **Unban**, **Unmute**, or **Kick** a muted player.

There are no player moderator roles, report history view beyond `status=open`, appeals, audit trail or cross-host
moderation lists yet. Report text is untrusted player input and is rendered as plain text. The admin token is a shared
operator secret; the browser origin must be in the host's `origins`, and the host's CORS allowlist includes
`X-World-Admin-Token`.

## 3D asset pipeline spike

`/lab/assets` is the runtime proof for the Baku asset pipeline. It reads
`/world-assets/spike/manifest.json`, loads the generated GLBs into a `one/game` `World` with `Scene.glb`, and shows the
Baku preview renders beside it:

- tree (2,630 tris), five turnip growth stages (276–716 tris each), and a café set (7,292 tris)
- the original 8 scene GLBs / 15,210 tris / ~1.0 MB; originals, procedural, no third-party packs in this spike run (the textured CC0 nature pack is documented under Nature pack below)
- the character set now includes **sprout.glb**: 896 tris, 1,964 verts, two-joint rig and five clips (Idle 2.0 s,
  Walk 1.0 s, Run 0.7 s, Jump 0.5 s, Use 0.6 s), generated by `scripts/world-assets/spike/sprout.mjs` and previewed in
  Baku (`previews/sprout.png`). Total is **9 GLBs / 16,106 tris / ~1.1 MB / 10 previews**
- previews are static Baku/EEVEE renders; the live scene is WebGPU with the same fallback/error path as the other labs
- focused on pipeline validation, not final art: the eight scene assets are static (no LODs/colliders/textures); only
  the sprout is rigged/animated, and the café set is one mesh with many materials

The generated files live in [`public/world-assets/spike/`](public/world-assets/spike/), and the reproducible generator
scripts are in [`scripts/world-assets/spike/`](../scripts/world-assets/spike/README.md). Rebuild with the Baku CLI
installed (`~/.local/bin/ba`):

```sh
export PATH="$HOME/.local/bin:$PATH"
. ../bin/activate-hermit
bash scripts/world-assets/spike/run.sh
```

Baku (headless Blender for agents) does the modeling, materials, GLB export and preview renders. License/attribution
and validation details are in the spike manifest and script README. The user should eyeball the generated
[contact sheet](public/world-assets/spike/previews/contact-sheet.png) before treating the style as approved.

### Homestead props pack

The second original Baku pack adds **well.glb**, **bench.glb**, **lantern.glb** and **fence.glb** (2,274 tris, 149.6 KB,
4 hero previews + a 2×2 [contact sheet](public/world-assets/homestead/previews/contact-sheet.png)). Files live in
[`public/world-assets/homestead/`](public/world-assets/homestead/), generated by
[`scripts/world-assets/homestead/`](../scripts/world-assets/homestead/README.md) with its own `run.sh`, validator and
manifest. Khronos glTF-Validator reports 0 errors/warnings on all four, previews are non-blank, and rebuilds are
byte-identical. Rebuild with `bash scripts/world-assets/homestead/run.sh`. The world lab renders these props (along
with the Baku café and trees) via host `/worlds` `scene.props`; visual sign-off is still pending.

### Villager character pack

The third original pack contains three skinned low-poly humanoids for host NPCs, sharing one 15-joint rig and the five
clips matching sprout's contract (Idle 2.0 s loop, Walk 1.0 s loop in-place, Run 0.7 s loop, Jump 0.5 s with root
+0.44 m, Use 0.6 s wave, rest at both ends):

- **Wren, the village guide** — [villager.glb](public/world-assets/villager/villager.glb): cream shirt, moss tunic,
  cream apron with daisy, straw hat (wren's hero + clip sheet + 4 stills = 6 previews).
- **Moss, the gardener** — [villager-gardener.glb](public/world-assets/villager/villager-gardener.glb): golden-olive
  tunic, tan/olive apron, moss-green hat band, golden-brown hair, olive-brown trousers/boots
  ([hero](public/world-assets/villager/previews/gardener.png)).
- **Pip, the merchant** — [villager-merchant.glb](public/world-assets/villager/villager-merchant.glb): terracotta tunic,
  teal apron/hat band, butter-ochre shirt, plum trousers, espresso hair
  ([hero](public/world-assets/villager/previews/merchant.png)).

Each is 1.762 m tall, 3,054 tris, 6,570 verts, 18 named Principled material slots, 15 joints, 355,600 bytes; the BIN
chunks are byte-identical and only material base colors differ (Wren is unchanged). Generated by the dependency-free
Node glTF generator [`scripts/world-assets/villager/villager.mjs`](../scripts/world-assets/villager/README.md) and
previewed in Baku; the pack has its own `run.sh`, validator and manifest. Khronos glTF-Validator reports 0
errors/warnings on all three, rebuilds are byte-identical, and the 8 previews are non-blank. Combined with the spike and
homestead packs, the original procedural library is **16 GLBs / 27,542 tris / 23 previews**; the nature pack above
adds the first third-party CC0 art (8 GLBs / 14,783 tris / 9 previews), for **24 GLBs / 42,325 tris / 32 previews** in
the public asset folders. The older world-lab wiring preloaded all three rigs and used each NPC's host `avatar`
(fallback: requested → Wren → sprout → box) while players kept the sprout avatar; the HM-inspired pack below now
replaces those rigs in `/lab/world` (the files remain for reference and the sprout is the player fallback). Rebuild
with `bash scripts/world-assets/villager/run.sh`.

### Harvest Moon-inspired original packs (2026-12-29)

Five original procedural packs move the reference world from generic villagers and a café plaza toward a bright, cozy
farm village. Harvest Moon / Story of Seasons was used only as a mood and behaviour reference; **every vertex, material,
palette and preview is original procedural work** and no third-party or extracted game assets were downloaded or
converted. Each pack has a manifest, generator scripts under `scripts/world-assets/`, previews and a validator.
Khronos glTF-Validator reports **0 errors / 0 warnings** on every GLB (crops, nature, buildings, characters and
animals), and rebuilds are byte-identical where checked. Combined they add **46 GLBs / 153,257 tris / 12.9 MB / 74 previews**:

- **Crops — 19 GLBs** (`public/world-assets/hm/crops/crop-<id>.glb`): the 15-crop roster (`turnip`, `potato`,
  `cucumber`, `strawberry`, `cabbage`, `tomato`, `corn`, `onion`, `pineapple`, `pumpkin`, `eggplant`, `carrot`,
  `sweet-potato`, `spinach`, `green-pepper`) plus four optional flowers (`moondrop`, `toyflower`, `pinkcat`,
  `magic-grass`). Each GLB holds five nodes `<Crop>_Stage_1..5` along +X at -1.6/-0.8/0/+0.8/+1.6, origin on the soil
  line, stage 1 sprout → stage 5 harvest-ready; 51,705 tris / 3,825,288 bytes / 95 stage nodes (max stage 1,843 tris;
  tallest corn 1.58 m). `manifest.json` records per-stage bounds/labels and the reference FoMT seasons/growth days, and
  `previews/crops/` has 42 PNGs. Generator: `scripts/world-assets/hm-crops/`.
- **Nature — 12 GLBs** (`hm/nature/`): `oak`, `pine`, `bush`, `flower-bush`, `flowers`, `grass-tall`, `rock`,
  `mushroom`, `reeds`, `lilypad`, plus instancing-friendly `grass-tuft` (55 tris / 0.40 m) and `grass-tuft-b`
  (50 tris); 8,663 tris / 429,328 bytes. Previews: `hm/previews/nature/{pack,meadow}.png`. Generator:
  `scripts/world-assets/hm-nature/`.
- **Buildings — 6 GLBs** (`hm/buildings/`): `farmhouse` (5.66×3.56×4.79 m, 6,248 tris), `barn` (5.38×4.09×4.75 m,
  3,519), `chicken-coop` (2.68×2.28×2.24 m, 2,908), `shipping-bin` (1.77×1.11×0.88 m, 3,160), plus optional
  `windmill` (3.2×5.92×2.72 m, 4,192) and `village-store` (5.58×3.78×5.06 m, 10,924); 30,951 tris / 2,043,324 bytes.
  Manifests carry exact footprints used for collision; previews include a contact sheet. Generator:
  `scripts/world-assets/hm-buildings/`.
- **Characters — 5 skinned GLBs** (`hm/characters/`): `farmer` (Rowan, 1.315 m, 6,608 tris), `wren` (guide, 1.288 m,
  8,334), `pip` (merchant, 1.258 m, 6,904), `bram` (elder/mayor, 1.326 m, 6,882) and `tilly` (gardener, 1.274 m,
  9,554); 38,282 tris / 4,117,252 bytes. All share the 15-joint rig, face +Z with soles at y=0 and carry exactly five
  clips (`Idle` 2.0 s, `Walk` 1.0 s, `Run` 0.7 s, `Jump` 0.5 s, `Use` 0.6 s); 15 previews. Generator:
  `scripts/world-assets/hm-characters/`. **Ultra-chibi pass (2026-12-29):** the generator now scales the body 0.84× and
  the head/hair/headwear 1.2× about the neck (recomputing rig offsets, clips and the validator's `chibiRig()` rest pose),
  taking the bare head sphere to ~35–36% of height (Head-weighted geometry including hair and hats is 51–67%, up
  from 41–55%) with much shorter limbs while keeping the same joints and clips; previews and manifest were
  regenerated.
- **Farm animals — 4 skinned GLBs** (`hm/animals/`): **Biscuit** the dog (0.740 m, 5,688 tris, 17 joints, Idle 2.4 s /
  Walk 1.0 s / Run 0.8 s), **Nutmeg** the hen (0.480 m, 5,696 tris, 14 joints, Idle/Walk), **Clover** the cow
  (1.325 m, 5,992 tris, 18 joints, Idle/Walk) and **Poppy** the sheep (0.925 m, 6,280 tris, 19 joints, Idle/Walk);
  23,656 tris / 2,539,840 bytes, no textures or external files, face +Z with feet at y=0, all loops in place. Their
  designs are original: honey/cream floppy-eared dog with red collar and leaf tag, buff speckled hen with red comb,
  cream-and-chocolate cow with brass bell, and a cream wool cloud over a mocha face and legs. 8 Baku previews:
  `hm/previews/animals/{dog,hen,cow,sheep}.png` plus `-turnaround.png`. Khronos glTF-Validator reports 0 errors /
  0 warnings / 0 infos; rebuilds are byte-identical. Generator, validator and provenance:
  [`scripts/world-assets/hm-animals/`](../scripts/world-assets/hm-animals/README.md). Preview sheet:
  [original farm animals](../docs/game-framework/images/one-game-world-lab-farm-animals.jpg). **Reference note:** the
  follow-up animal pass studied the Back to Nature decomp and the user-supplied `HM_BTN_HD_PACK.zip` as reference only.
  The pack is 2.5D textures and sprites (no meshes, rigs or animations) and has no licence, as is the decomp; nothing
  from either was imported, traced or sampled. See
  [BTN_REFERENCE.md](../docs/game-framework/BTN_REFERENCE.md) for the evidence and reuse boundaries.
- **Ground + meadow:** a tiled low-poly meadow texture (`hm/ground/meadow.png` + manifest) under a merged, four-batch
  instanced grass layer built from `hm/nature/grass-tuft.glb` (desktop: 1,035 tufts at 1.3 m spacing; mobile low-power:
  533 tufts at 1.85 m). The lawn is cut around the four Garden plots, collision and spawn.
- **Scene integration:** `@creaton/game-play`'s `SCENE_ASSET_FILES` adds `hm-oak`, `hm-pine`, `hm-bush`,
  `hm-flower-bush`, `hm-flowers`, `hm-grass`, `hm-rock`, `hm-mushroom`, `hm-reeds`, `hm-lilypad`, `hm-farmhouse`,
  `hm-barn`, `hm-chicken-coop`, `hm-shipping-bin`, `hm-windmill` and `hm-village-store`; the older spike/homestead/
  nature keys remain. The demo now places 47 HM nature props in each world (4 oaks, 4 pines, 4 rocks, 6 bushes,
  5 flowering bushes, 7 flower clumps, 12 tall grass clumps, 5 mushroom clusters) plus the village store in the Plaza
  (**54 props**) and the farmhouse, barn, chicken coop, shipping bin and windmill in the Garden (**58 props**), with
  the existing well/bench/lantern/fences. Matching collision adds the store box and five Garden building boxes:
  Garden **11 boxes / 14 circles**, Plaza **7 boxes / 14 circles** (12 HM tree/boulder circles + well + lantern).
  Building footprints come from the manifest and are padded a few centimetres in `demo.ts`.

### Storybook atmosphere, rain and Harvest Moon HUD (2026-12-29)

The world-lab presentation pass replaces the procedural-looking daylight, CSS “scanline” rain and dark purple glass
HUD with an original, warm storybook look. Harvest Moon / Story of Seasons and Studio Ghibli were mood references only;
every asset, icon, texture and shader is original work, and the host remains authoritative for time, weather and
lighting inputs. The full decision record, tooling evaluation and limits are in
[`docs/game-framework/ART_DIRECTION.md`](../docs/game-framework/ART_DIRECTION.md).

- **Atmosphere & rain — authored overlay + standard engine look.** `world/AtmosphereOverlay.tsx` paints seeded cumulus
  banks, sun/moon glow, light shafts, pollen, fireflies/stars, a meadow-frond frame, a warm vignette and an original
  procedurally generated paper-grain tile (`public/world-assets/atmosphere/paper-grain.png`), while the shared look
  volume adds a mild `Scene.ColorGrade` + `Scene.Bloom`. Rain is a real three-layer canvas field
  (`world/rain-field.ts`): batched wind-slanted streaks with head glints, four rain curtains, ripples/crown splashes
  where drops meet the meadow, and bottom mist; the clear weather has no rain node. `world/painted-atmosphere.ts`
  renders the sky paint at ~20 fps desktop / ~9 fps low-power, cached per quantised hour/weather, fails closed, and
  paints a still frame under `prefers-reduced-motion`. Daytime exposure was tuned after review (lower day cloud/sun/
  haze palette, 0.28 day edge scrim, 7% warm clear-day wash / 5.5% rain wash); the exposed engine scene measured ~238
  luma before the overlay.
- **HUD — “Parchment & Wood Storybook”.** `world/hm-theme.css` (scoped to `.hm-world`), nine restyled components and
  the new `world-lab-almanac` wrapper turn the glass cards into opaque cream parchment with chestnut stitched frames,
  a carved wooden almanac plaque for weather/date/season, serif storybook headings, honey/leaf/wood buttons, paper
  ledger rows, a coin-purse badge, striped leaf-energy bar, wheat seed satchel and wooden touch controls. The
  `html.retro` app theme outranked the plain `.hm-world` rules, so the same buttons/glass/headings are restated under
  `html.retro .hm-world` to restore the intended 14 px rounded controls, serif titles and reduced-motion
  `transition: none`. On phones the bottom dock scrolls as one sheet, the Garden card is fully visible (214 px) once a
  plot is focused, and every in-world HUD control is ≥44 px (some pre-existing secondary menu/social pills remain
  smaller). Every existing test id, aria label, copy string, handler and
  network call is preserved (desktop 50 / mobile 44 ids; adds `world-lab-almanac` and `world-lab-painted-atmosphere`).
- **Cast — ultra-chibi pass.** All five HM characters now scale the body 0.84× and head/hair/headwear 1.2× about the
  neck in the generator, with rig offsets, clips and validator rest pose recomputed; heights are 1.258–1.326 m with
  head-weighted geometry at 51–67% of height (see the character table above). No joints or clips changed.
- **Verification.** `one check` 0/0; `one test` and `node scripts/test-unit.mjs` **149 pass / 0 fail** (125 existing +
  8 new atmosphere palette tests); `one build` succeeds. Live on isolated hosts (hour ≈ 14.9) in rain and clear:
  desktop **60.3 / 60.2 fps**, 337 draws, 456 instances; mobile low-power **31.1 / 30.2 fps**; 0 page/console errors;
  0 horizontal overflow; the rain canvas changes on 43% of pixels per 320 ms and is static under reduced motion; all
  overlay hit-tests resolve to HUD controls. A full Playwright audit covered all five menu tabs, social drawer,
  Bram dialogue (`role=status`, `aria-live=polite`), plot selection, seed picker, chat send/collapse, mobile chat
  sheet, Nearby, Jump and the mobile menu with zero errors. Cast rebuild passed the independent validator, Khronos
  0/0/0/0 and byte-identical repeatability.
- **Tournament evidence.** Four isolated workers (two HUD, two atmosphere), two independent pairwise judges and the
  lead's merge/fix review. The HUD judge chose A over B because B shipped `Plant` with cream-on-cream text (~1.0:1)
  and lost its Garden tile palette to a `.btn.btn-ghost` cascade bug; the atmosphere judge chose B for its painted
  sky and richer rain over A's subtler renderer-native grade. Both verdicts (`hud-verdict.md`, `atmos-verdict.md`)
  and full probes are under `/tmp/ghibli-tournament/judging/` at the time of writing.

**GhibliGenerator / TypeGPU / asset packs:** GhibliGenerator is GPL-3.0 and a Blender addon, so it was used as a
technique reference only (layered precipitation planes, light-reactive painted props, sky banks) and its ideas were
re-implemented originally. `typegpu` is already embedded through One Game; `typegpu-kit` was not added because it
would duplicate the engine loop — the native `Scene.ColorGrade`/`Bloom`/`Sky`/`Effect` hooks are the right seam. The
existing Quaternius nature pack (CC0) stays; any future import should use one consistent CC0 family (Poly Haven /
ambientCG textures are the best fit) with manifests and credits, not GPL/NC packs or AI “Ghibli-style” assets.

Screenshots from the merged build: [rain desktop](../docs/game-framework/images/one-game-world-lab-storybook-rain.jpg),
[clear desktop](../docs/game-framework/images/one-game-world-lab-storybook-clear.jpg) and
[rain mobile](../docs/game-framework/images/one-game-world-lab-storybook-mobile-rain.jpg).

### Nature pack (Quaternius Stylized Nature MegaKit, CC0)

The first textured third-party pack — and the first exercise of textured GLB import in `/lab/world` — is a curated set
from the free **Quaternius Stylized Nature MegaKit** (68 models, CC0 1.0):

- **oak-tree** (CommonTree_1), **pine-tree** (Pine_1), **bush** (Bush_Common), **flower-bush**
  (Bush_Common_Flowers), **flowers** (Flower_3_Group), **grass** (Grass_Common_Tall), **rock** (Rock_Medium_1) and
  **mushroom** (Mushroom_Common).
- **8 GLBs / 14,783 tris / 20,809 verts / 1,500,392 bytes / 12 embedded 512px base-colour textures / 9 previews**
  (eight 1024×768 heroes + a 4×2 [contact sheet](public/world-assets/nature/previews/contact-sheet.png)). Files live in
  [`public/world-assets/nature/`](public/world-assets/nature/); the manifest,
  [LICENSE](public/world-assets/nature/LICENSE.txt) and [CREDITS](public/world-assets/nature/CREDITS.md) sit beside them.
- Conversion (`scripts/world-assets/nature/`, see [its README](../scripts/world-assets/nature/README.md)): strip
  normal/other unused maps, mark opaque bark/rock/grass/mushroom materials OPAQUE, resize textures to ≤512 px, keep
  alpha foliage as PNG, store opaque textures as JPEG q82, clamp stray `COLOR_0` floats to 0..1, embed in GLB with
  `@gltf-transform/cli` 4.5.1, render Baku previews, validate and write the manifest. Geometry, UVs, node names,
  triangle/vertex counts and world-space bounds match the source models. Khronos glTF-Validator: 0 errors, 0 warnings,
  0 hints and 2 non-power-of-two `Flowers` texture infos.
- The raw ~48 MB pack is **not committed**; rebuild with
  `bash scripts/world-assets/nature/run.sh --source <path/to/Stylized_Nature_MegaKit/glTF>` (or let it auto-detect a
  local copy), or `RENDER_PREVIEWS=0` without Baku.
- The shared host/client id table is `packages/game-play/src/scene-assets.ts`; the demo worlds place 39 nature props
  each (45 Garden / 46 Plaza props) with matching tree/boulder collision circles. In-game screenshots:
  [garden](../docs/game-framework/images/one-game-world-lab-nature-garden.png),
  [plaza](../docs/game-framework/images/one-game-world-lab-nature-plaza.png),
  [mobile](../docs/game-framework/images/one-game-world-lab-nature-mobile.png) and the
  [pack contact sheet](../docs/game-framework/images/one-game-world-lab-nature-pack.png).


## One Game engine capability lab

`/lab/engine` is the runnable evidence for [docs/game-framework/ONE_GAME_CAPABILITY.md](../docs/game-framework/ONE_GAME_CAPABILITY.md).
It loads the Baku tree/café GLBs plus a skinned two-bone test avatar and proves:

- glTF skinning + two animation clips with a crossfade (Idle ↔ Wobble)
- a custom app-level character controller: WASD/arrows, gravity/jump, circle-vs-AABB/circle collision and wall sliding
- pointer ray-picking of GLB entities with `Scene.Pickable` + `Scene.PointerTarget` and `Scene.project`
- proximity/`E` interaction and a Web Audio one-shot/persistent chime

Verdict: One Game is sufficient for rendering/input/animation/audio **with a custom gameplay layer**, not as a complete
game engine. Built-in character controllers, navigation/terrain, animation state machines/IK and streaming music are
absent; `one/game/physics` (Jolt) ships in the One runtime but fails to resolve in this app's web build on One 3.27.1
(a bundler/resolution defect, not a missing backend) and is unverified. WebGPU is required. **One Game is the single
planned cozy-game client; Godot is only a decision-trigger fallback if physics/native reach later force a pivot — not
a second client maintained in parallel.** Human visual review of the lab is still recommended.

## One Game gameplay layer lab

`/lab/play` is the playable slice for the reusable layer in [`packages/game-play`](../packages/game-play) and the runnable evidence
for [docs/game-framework/ONE_GAME_GAMEPLAY.md](../docs/game-framework/ONE_GAME_GAMEPLAY.md). The modules are pure
TypeScript, shared by the host and the web client, and covered by 55 `one test` cases (plus 4 package smoke tests):

- **Controller/collision:** camera-relative WASD/arrows, Shift sprint, Space jump with gravity/grounding, circle
  collision against AABB/circle obstacles with per-axis sliding and bounds, plus a `groundHeight` seam. The lab's
  obstacles are the café footprint, produce crate and tree trunk.
- **Animation:** a five-state machine (`Idle/Walk/Run/Jump/Use`) drives the new `sprout.glb` through real
  `Animation.Blend` crossfades; Walk/Run playback speed follows movement speed and Use is a one-shot while the player
  keeps moving.
- **Interaction + farm:** walk near one of four plots and press **E** to till → plant → water → wait 8 s → harvest with a
  turnip inventory count; the café bell is a spatial chime interaction. `FarmModel` is local to this lab and does not
  replace host-authoritative Garden claims/crops. A **Back to start** button teleports and blurs focus so Space jumps
  again.
- **Navigation:** an NPC sprout uses a grid `NavigationGrid.findPath` (A*, 8-direction, no corner cutting) and
  `PathFollower` to walk a six-waypoint loop around the café, crate and tree, with its own animation state machine.
- **HUD/test hook:** `window.__oneGamePlayLab.snapshot()` exposes read-only state (player, animation, events, focus,
  plots, inventory, NPC, audio, asset flags) for Playwright; it exposes no controls. The controls hint and test ids are
  `play-*`; `one check`, `one test` (169 total, including 3 world-discovery, 12 world-lighting, 8 atmosphere palette, 5 Pocket-inventory, 12 Journal, 4 manifest-verification, 4 protocol-template, 4 NPC-talk helper, 5 scene-transform, 2 performance-helper, 6 shared-calendar helper, 4 tool-upgrade helper, 8 camp-cooking helper, 3 crop-visual helper, 4 meadow helper, 3 open-air-look helper, 8 Blender Lab LLM/agent helper and 5 Alderwick town-foundation helper tests), the portable `node scripts/test-unit.mjs` (same 169 without the One binary) and `one build` pass. The whole
  HUD/debug overlay (badge, Sprout Hollow intro/controls/notice/perf, Sprout/Garden/Neighbour cards) is **closed by
  default** for a clean game view; the **Debug** button (`play-debug-toggle`) opens it, and **Close debug** or the
  intro × (`play-info-close`) hides it again. Reloads start closed again.

The lab itself is solo and local (its `FarmModel` and NPC are not the host's). The shared collision/controller and
animation modules are integrated into `/lab/world` for prediction, host-enforced obstacles, avatars, authoritative
jump, interpolated remotes, `walk` input intents, generic `player:action` events, proximity E interaction and
**host NPCs and dialogue**: `/lab/world` preloads the original HM-inspired rigs (`farmer.glb` for players with
`sprout.glb` and box fallbacks; `wren.glb`, `pip.glb`, `bram.glb` and `tilly.glb` for villagers, plus
`hm/animals/{dog,hen,cow,sheep}.glb` for the Garden's farm animals) and draws each `world:interest.npcs` entry with
its demo-cast rig when the id is known (`guide`→Wren, `pip`→Pip, `bram`→Bram, `moss`/`tilly`→Tilly, `biscuit`→dog,
`nutmeg`→hen, `clover`→cow, `poppy`→sheep) or otherwise the host `avatar` hint
(`wren`/`gardener`/`merchant`/`dog`/`hen`/`cow`/`sheep` → Wren/Tilly/Pip/dog/hen/cow/sheep; fallback Wren → farmer → box).
Villager rigs load all five clips (`Idle`/`Walk`/`Run`/`Jump`/`Use`); animal rigs load only the guaranteed `Idle` +
`Walk`, so an absent `Run`/`Jump`/`Use` clip cannot reject the rig, and a missing rig warns and falls back without
blocking the others. It animates from the host-reported speed (a missing `Run` blends to `Walk`, any other missing
state to `Idle`) and lists them with their current host schedule activity
under **Host NPCs** (`world-lab-npcs`, `world-lab-npc-<id>`, e.g. `Guide guide · greeting`, `Moss gardener · tending`,
`Pip merchant · trading`). The HUD shows `Host NPC avatars: Wren, Pip, Bram, Tilly (5 clips) + dog, hen, cow, sheep (Idle/Walk)` in
`world-lab-npc-avatar`; the test hook reports `avatar` (`farmer`/`sprout`/`box`), `npcAvatar`
(`hm-villagers`/`<rig>-fallback`/`box`), `npcAvatarFallback`, `npcAvatars` (`bram`, `cow`, `dog`, `hen`, `pip`,
`sheep`, `tilly`, `wren` when every rig loads), per-NPC
`avatar` (the host hint) and `rig` (the rig actually drawn); the farmer-vs-sprout status is in `world-lab-avatar`. The
demo has five villagers in both worlds and four animals in the Garden only (the Plaza stays human-only). The villagers:
Wren (id `guide`, greeting/patrolling), Moss (gardener, tending by the well/fences), Pip (merchant,
trading at (11.5, 1.5) with 15 seed trades for the 15-crop roster plus three stock-limited barter trades: Watering Can
for 2 carrots (stock 1), Sickle for 2 turnips (stock 1) and Carrot for 1 turnip (stock 2)), Bram (elder, host hint
`wren` but drawn with the Bram rig, standing at
(3.5, 1.5) with a dialogue tree and the repeatable `A turnip for the welcome table` fetch quest for 2 carrots and the Hoe tool) and Tilly
(gardener with needs-driven utility AI: resting at (2.5, 6.5) 8 s → strolling a three-point route 12 s → tending at
(-4.5, 1.5) 10 s → repeating in clear daytime; her rain/heat/night preferences bias her to rest in rain, heat and at
night, and her player preferences make an audience within 4 m of the tend patch boost tending while being watched
within 5 m of the rest spot discourages resting; the HUD shows `Tilly gardener · resting/strolling/tending` and a needs
row under her such as `work 5/100 · rest 2/100`, with need values persisted host-side across restarts). When E is not
focused on a Garden plot, it
prompts `E — Talk to <name>` for the nearest talkable NPC within the shared 2.5 m range,
sends host-local `talk { npcId }`, and shows broadcast `npc:talk` lines in `world-lab-dialogue` and the chat log
(`focus.kind === "npc"` in the test hook; silent NPCs are skipped). Hosts may configure contextual `dialogueRules`
(active activity, player inventory count, gardening energy) that pick the line pool for each talk; Wren (id `guide`) says
different things when patrolling, when you carry turnips and when energy is low, while cycling base lines otherwise.
The Garden's four animals use the same NPC mechanics (loop route, A* navigation, interest rows, talk and friendship)
with no schedule, trade, quest, need or dialogue rule. Biscuit (id `biscuit`, kind `animal`, avatar `dog`, 1.2 m/s)
loops the clear side yard west of the farmhouse between (-11, -16)/(-6, -16)/(-6, -12)/(-11, -12); he is talkable, and his six
original action lines cover tail thumps, a hopeful sit and pocket sniffing. His first accepted talk raises friendship
by the configured +2, and his only Journal card is the **Companions** card. Nutmeg (hen, 0.7 m/s) loops the open
ground in front of the coop (x -16..-11, z -11..-9); Clover (cow, 0.9 m/s) loops in front of the barn (x 12..17,
z -10..-7); Poppy (sheep, 0.8 m/s) loops the east meadow (x 13..17, z 2..6). These three are silent: with no
`dialogue` the host rejects talk as `npc_no_dialogue`, so they never gain hearts. All four paths stay on open ground
and are identical in `demo.ts` and `services/world-rooms/examples/local.json`.
**World scene:** `/lab/world` also renders
host-local decorative `scene.props` from `/worlds` using the HM-inspired packs (`hm/nature/*.glb`), the Garden
farmstead and Plaza store (`hm/buildings/*.glb`) plus the older spike/homestead/nature assets kept in the catalogue
(one shared `SCENE_ASSET_FILES` table in `@creaton/game-play`, cached by asset; each GLB part is composed under the
prop's yaw/uniform scale by `scene-props.ts`). The demo plaza has **54 props**: 47 HM nature props (4 oaks, 4 pines,
4 rocks, 6 bushes, 5 flowering bushes, 7 flower clumps, 12 tall grass clumps, 5 mushroom clusters), the village store
at (5.2, -2.8), the well at (9.5, 5), a bench at (3.2, 4), a lantern at (1, 8.2) and three fence segments at z 8.6.
The garden has **58 props**: the same 47 HM nature props, the farmhouse at (0, -14), barn at (14.5, -15.2), chicken
coop at (-14.5, -14.5), shipping bin at (9.8, 0), windmill at (0, -20), well/bench/lantern and three fences (plots
stay clear). Props are visual only — collisions stay in the host's signed gameplay (Garden 11 boxes / 14 circles,
Plaza 7 boxes / 14 circles, including the manifest-derived building footprints and 12 HM tree/boulder circles) — and a
missing asset reports `scene.error` without blocking the join; the test hook exposes `scene: { props, entities, loaded,
error }`. A separate tiled **meadow** paints the ground (`hm/ground/meadow.png`, 8×8 tiles) and instances
`hm/nature/grass-tuft.glb` in four merged batches (1,035 tufts desktop / 533 mobile, 1.3 m / 1.85 m spacing), cut
around plots, collision and spawn; the hook exposes `meadow: { count, spacing, batches, source, geometries }`.
Textured GLB import (embedded 512px base-colour JPEG/PNG, MASK alpha, samplers, `COLOR_0`) is still exercised by the
older nature pack on desktop and mobile Chromium. It consumes verified
signed `manifest.gameplay` data (collision/interaction/spawn) with `/worlds` fallback.

**Crop visuals:** `/lab/world` loads `hm/crops/crop-<id>.glb` on demand for every crop that appears in
`world:interest.plots`, splits its five `<Crop>_Stage_N` nodes and draws the selected stage's parts at the plot origin
(1.35× for the 12 m camera). `world/crop-visuals.ts` maps host state to atlas stage: dry stage 0 → 1 (sprout), watered
stage 0 → 2, stage 1 → 3, stage 2 → 4 and stage 3 → 5 (harvest-ready); watered/ready/day-progress changes re-render
through the plot signature. A custom crop without an atlas, or a failed fetch, keeps the previous colored marker boxes
and records the reason; the hook exposes `cropAssets: { loaded, pending, errors }` and
`cropVisuals: [{ plotId, crop, hostStage, visualStage, mode, parts }]`. Three pure helper tests live in
`tests/world-crop-visuals.one.test.ts`. In the world lab, the Seed
selector (turnip/carrot/tomato in legacy modes, or the shared-calendar crop table), crop-aware E prompts, a **Pocket**
inventory readout (`world-lab-inventory`) and the optional **Energy** readout (`world-lab-energy`) come from
host-authoritative Garden state. Legacy-rest worlds still use simple bench refills with a per-session cooldown; the
calendar demo keeps the same bench but uses a 600 s cooldown and restores stamina on every shared-day rollover
(there are no buffs, sleeping cutscenes or multi-player bed ownership). Legacy seasons are a fixed host-clock cycle
that only changes favored-crop growth speed and in-season harvest yield; in calendar mode seasons have 10 shared days,
lock which crops can be planted/grown, clear out-of-season crops (including winter) while tilled soil remains, and add
daily stamina, tilling, rain watering, regrowing crops, a seed shop and next-day shipping payouts. Environment is a
host-clock day/night and weather cycle with HUD/overlay presentation, a next-weather
forecast, host-side energy-regen and planting-time crop-growth multipliers (weather at planting is frozen on the crop
and stacks with seasons), free rain auto-watering of dry crops when a weather entry sets `watersCrops`, and optional
host-timed crop pests (`garden.pests`: deterministic spawn after `afterSeconds`, optional weather filter, growth frozen
and harvest blocked until a free E clear; the demo has none); the environment also drives client-side 3D sun/sky/ambient
lighting and lantern glow (with the existing overlays), but there is no cloud/rain physics and the shared calendar is
per-world, not synchronized across hosts. In a calendar Garden the daily clear/rain roll and shared clock supersede
the legacy sub-day weather regen/growth cycle. Branching dialogue trees are fixed host-configured text/choices; quests are fetch errands with
host-local per-player status, item/energy/tool rewards, optional multi-objective item needs (1–4 stacks handed in
all-or-nothing) and one optional prerequisite (same- or cross-NPC chains, acyclic by config validation; on hosts without
choice filtering locked accepts fail with `quest_locked`). Repeatable quests can be re-accepted after done and completed
again for fresh rewards (`repeatable: true`, `↻` marker); multi-objective rows render `items` in the tracker; hosts with
`filterDialogueChoices` hide unusable quest choices from the buttons (the demo does); timed quests show a countdown and
expire with an `expired` chat line; sequential quests render `Step N/M · ` for the host's current hand-in and chat
`advanced “<title>” (n/m)`, and may configure per-step rewards (granted host-side) and step-specific response lines
(shown through the normal dialogue/chat line); there is no quest log/history beyond active/done rows. Tool ownership is permanent and
tools are unlocked by quest rewards or barter
trades at NPCs (Pip sells seeds for coins, the Watering Can and Sickle, and exchanges turnips for carrots, each barter
with a per-player stock limit persisted host-side), with optional host-local coins (the demo starts at 30 coins; seed
trades, shipping payouts and quest coin rewards persist
balances) but no general shop UI or starting tool; per-tool durability is opt-in via host `uses` (remaining
charges persist in `StoredPlayer.toolUses`, exhausted tools stop contributing and show `(0/max)`), and tool switching is
opt-in via host `toolMode: "equip"` + `equipTool`; the demo stays in stack mode with unlimited tools. Render quality is a user-selectable low-power tier
(30 fps cap, dynamic resolution) with live FPS/draw telemetry and a browser/emulated device budget; physical
iOS/Android/low-end GPU devices, long sessions and larger worlds are still unmeasured. NPC activity can be needs-driven
and utility-based (deterministic by default with config-order ties; optional host-config `utilityRandomness` adds seeded
jitter with persisted draw counters and no client control; optional `weatherUtility`/`timeOfDayUtility` and
`playerUtility` bonuses are applied only at choice boundaries; demo Tilly cycles resting/strolling/tending in clear
daytime, rests in rain/heat/night and prefers tending to resting when watched; need values persist host-side and render
in a needs row, which continues after a host restart); optional host-side `npcSeparation` nudges overlapping NPCs apart
and `npcPlayerAvoidance` lets walking NPCs detour around or wait for connected players, but there is no per-player
identity weighting, moving-platform/other dynamic-obstacle replanning or decision-provider seam. Terrain slopes/steps/Jolt, deeper quests, deeper tools, deeper weather simulation and
further asset production (more villager characters/outfits and clips, the crops/interior CC0 packs still to convert, LOD/texture pipeline) remain
future work (fixed timed schedules are host-side and the HUD shows their activity); host-restart persistence with
auto-reconnect, bench rest, seasonal Garden play, day/night-weather presentation, forecast, regen, crop-growth and rain
auto-watering, environment-driven 3D lighting (sun/sky/ambient and lantern glow), crop pests (freeze/clear/harvest-block), branching dialogue with choice filtering, fetch quests (including multi-objective needs, repeatable, timed and sequential quests with countdown/expiry, ordered hand-ins and per-step rewards/step lines), prerequisite chains, quest-unlocked tools with optional durability and opt-in equip-mode
switching, stock-limited NPC barter/coin trades, optional coins HUD, needs-driven utility NPCs with weather/time and player-presence weighting, optional seeded random utility weighting with persisted draw counters, optional NPC crowd separation (`npcSeparation`), connected-player avoidance/replanning (`npcPlayerAvoidance`), the needs HUD
with persisted need values,
low-power rendering/telemetry and the demo quest-giver Bram/merchant Pip/Tilly are
browser-verified; legacy absolute `move` is disabled by default on the host,
and browser protocol helpers come from the shared framework. The controller is flat-ground with a height seam.

### Performance and device budget

Measured with Chromium/WebGPU (headless, Apple GPU) against the demo-like Garden (4 NPCs at measurement time, 8 props,
4 plots, 1 player, 105 prop entities / 114 draws); each row is a fresh identity, warm-up 1.5 s, 4–5 s of samples:

| Scenario | FPS avg (min–max) | Backing buffer | Render scale | Draws / instances | Join | JS heap |
| --- | --- | --- | --- | --- | --- | --- |
| Desktop 1400×1000, medium | 60.3 (59.8–60.8) | 1400×1000 | 1.00 | 114 / 151 | 868 ms | 21.8 MB |
| Desktop, low-power toggled | 30.1 (29.8–30.3) | 592×423 (dynamic) | 0.42 | 114 / 151 | same page | 24.1 MB |
| Mobile 390×844 DPR2 touch, default low-power | 30.1 (29.9–30.9) | 244×528 | 0.50 | 114 / 151 | 721 ms | 17.3 MB |
| Desktop, 4× CPU throttle, medium | 61.0 (60.0–62.6) | 1400×1000 | 1.00 | 114 / 151 | 1475 ms | 20.6 MB |
| Desktop, 4× CPU throttle, low-power | 30.2 (29.9–31.0) | 592×423 | 0.42 | 114 / 151 | same page | 19.7 MB |

- Initial transfer: the earlier 8-prop scene loaded 50–51 resources, ~2.06 MB (DOMContentLoaded 14–46 ms, load event 15–48 ms, local host). With the 45-prop nature scene it is 63 resources / 3,362,830 bytes on desktop (64 / 3,377,314 on mobile), 2.83 MB of which are world assets (eight nature GLBs = 1.50 MB); scene assets were ready 837 ms (desktop) / 923 ms (mobile) after navigation and join was 742 ms / 872 ms.
- Frame cost at desktop medium: frame ~18.2 ms, sim ~0.25 ms, render ~0.39 ms; 4× CPU throttle raised sim to ~1 ms while
  FPS stayed GPU-bound. Low-power caps rendering at 30 fps and shrinks the backing buffer by ~82% vs 1400×1000.
- Working budgets for this reference lab (not a hard CI gate; physical phones still need a human run): first join ≤3 s
  (measured 0.72–1.48 s); initial resources ≤4 MB (3.36 MB measured with the 45-prop nature scene; 2.06 MB in the earlier 8-prop run); sustained desktop-medium ≥50 fps (60.3); low-power/mobile
  ≥28 fps at the 30 fps cap (30.1); JS heap ≤40 MB (17–24 MB); low-power backing ≤~35% of medium pixels at the default
  window (0.18× measured; dynamic scale varies with frame time).
- **Nature-pack scene (45 Garden props):** desktop 1400×1050 medium 59.9–60.2 fps, 116 draws / 203–211 instances,
  25.2 MB heap; mobile 390×844 DPR2 touch low-power 30 fps, 253×547 backing, 116 draws / 203 instances, 19.5 MB heap;
  no WebGPU/scene error; all eight textured GLBs loaded HTTP 200 at manifest size.
- Still unmeasured: physical iOS/Android devices and low-end GPUs, long sessions (memory growth), thermal throttling,
  and larger worlds (more players/props/NPCs). The low-power toggle is the mitigation until those are measured.

## Open-air light study (`/lab/vale`)

`/lab/vale` — **Windworn Vale** — is a deliberately separate visual study started after the Garden HUD/UX felt too
chaotic and the direction needed testing against a calmer, larger, more open-air mood. It is not wired to a host, a
save, the Garden or the protocol; the live farm and gallery are unchanged. See
[OPEN_AIR_STUDY.md](../docs/game-framework/OPEN_AIR_STUDY.md) for the design brief, full screenshots, measurements
and honest limits.

- **Scene:** a foreground grass ridge with a new procedural waystone arch, three step-back hills, six far ridges and
  a valley floor; original/CC0 trees, rocks, bushes, flowers and tall grass; the original Wren rig as a small
  traveller. All geometry and materials are original to this repo; no external game art or code is used.
- **Rendering:** a custom `Scene.LightInput` hook bands direct sunlight, and a custom `Scene.VertexInput` hook drives
  two wind waves through 605 grass clumps. Four presets (Dawn, Day, Dusk, Rain) drive sun, ambient, sky, cloud speed,
  fog, grade and bloom. The 0.9 rad camera can be dragged to orbit and wheeled closer/farther.
- **Interface:** one title, one caption, four light buttons, a Hide control and a clean `?ui=0` photo state. `H` or a
  tap toggles the interface. The global app tab bar is suppressed here, as on `/lab/world`.
- **Measured:** Chromium/WebGPU at 1600×1000 and 390×844: 60 fps, 125 draws, 16 trees, 8 props, 1 traveller, 605
  grass clumps, 0 asset warnings; no lab page errors. `one check` 0/0, `one test` and `node scripts/test-unit.mjs`
  **169/169**, `one build` clean. The world and gallery browser audits still pass with TypeGPU enabled.
- **Config:** `one.config.ts` sets `typegpu: true` because this lab authors shader hooks with `GPU.fn`. That transform
  is now part of the client build and was regression-checked against the existing labs.
- **Not claimed:** this is still the HM chibi traveller and pastel low-poly flora; it tests light, composition and a
  quiet HUD, not a finished BOTW-like asset pass, open-world traversal, an opening sequence or gameplay. The
  screenshots need human visual review.

## In-browser Blender asset lab (`/lab/blender`)

`/lab/blender` — **Blender Lab** — is the first working slice of the browser AI-asset request. A user connects
an OpenAI-compatible model (or a local one), describes an asset, and real **headless Blender 5.3** runs the
model's Python in a WebAssembly worker in the tab. It is separate from the host, save, farming, the asset
pipeline and the account system; it does not publish assets anywhere. See
[BLENDER_LAB.md](../docs/game-framework/BLENDER_LAB.md) for the architecture, provider setup, GPL notes and
all limits.

- **Blender runtime:** the browser build of `@knervous/blender-web` 0.0.5 (CPython 3.13, numpy, bpy, glTF,
  CPU Cycles) boots in ~4 s and stays warm in a worker. The first load transfers about 34 MB. Install it with
  `bun run blender:runtime` into the gitignored `gameweb/blender-runtime/` before opening the lab.
- **Agent loop:** the model acts by writing one fenced `python` block at a time. The lab executes it, returns
  only the script's stdout/traceback and the scene summary, auto-exports a **GLB + `.blend`** and renders a
  **512×512 JPEG preview** (the packaged runtime's PNG writer is broken), then lets the model fix errors or
  finish. Six steps, a 180 s model timeout, 150 s Blender timeouts, Stop and New asset are bounded.
- **BYOK privacy:** the model URL, model name and optional key are kept in this browser's `localStorage`
  (when Remember is on); requests go straight from the page to that URL. No prompt, key or asset goes to a
  Creaton server. A Creaton-provided model is not wired yet; the relay's authenticated, metered
  `/llm/chat/completions` gateway is the intended seam. Provider CORS is required.
- **Serving the runtime:** One's static files do not send worker isolation headers, so the runtime is served
  by `routes/blender-runtime/[...path]+api.ts` with COOP/COEP and CORP. A deployment needs that API route (or
  equivalent host/CDN headers); a static-only export cannot start the worker.
- **Measured:** Chromium E2E with a scripted OpenAI-compatible stub (one deliberately failing Blender step
  followed by a fix) produced a 512 preview, an 8.8 KB GLB, a 92 KB `.blend`, 44 px controls and no overflow
  at 1440×900 / 390×844; the test key went only to the stub. `one check` 0/0; `one test` and
  `node scripts/test-unit.mjs` **169/169**; `one build` clean.
- **Not claimed:** no full Blender UI in this lab (the upstream project ships one separately), no real LLM
  was available for the verification, no asset library/publishing/host wiring, and no security review.
  `@knervous/blender-web` is GPL-3.0-or-later from an open contributor PR; distribution needs a licence
  decision and source/notice compliance before production.

## Alderwick social-town visual direction (`/lab/town`)

`/lab/town` — **Alderwick** — is chunks 1 and 1b of the new direction: *Second Life / VRChat social
possibility + Harvest Moon / Animal Crossing warmth, in a multiplayer town people build and
invite each other into*. It is a visual and UI direction prototype, not a town backend. See
[SOCIAL_TOWN_FOUNDATION.md](../docs/game-framework/SOCIAL_TOWN_FOUNDATION.md) for the direction,
chunk plan, art provenance and what is deliberately still fake.

- **Art pass:** Alderwick's own cast — the original five characters recut to a taller storybook
  silhouette (1.52–1.62 m, same outfits/palettes/rig/clips) — and its own town kit: honey/sage/
  slate building palette, PANTRY and SHARE signs, plus a new original meeting house (HALL, bell
  belfry) at the head of the common. Packs live under
  `gameweb/public/world-assets/alderwick/`; regeneration, validation and provenance are in
  `scripts/world-assets/alderwick-characters/README.md` and
  `scripts/world-assets/alderwick-kit/README.md`. The HM packs are untouched and byte-identical.
- **Scene:** a golden-hour home on a ridge, a flagstone lane and a lived-in common with a well,
  notice board, six Alderwick buildings, 5 recut animated residents, 8 trees, 6 flower groups and
  175 foreground grass clumps. The path, plaza ring, meeting-house approach and notice board are
  new local geometry.
- **UI:** one town plate, a one-tap active-role chip, a "who is here" cluster and one four-action
  dock. Everything else is a cream paper sheet: the first-visit invitation, founding preview,
  Town, People, Roles and Invite. "Become a resident" opens role choice; "Look around first"
  enters town; "Found a town of your own" opens a local founding preview (name, mark, starting
  role, first invitation and deterministic preview code) that can be edited, copied and closed.
  Drag/wheel move the camera; sheets trap focus, close on Escape and restore focus.
- **What is real:** the 3D scene, animation, camera, both art packs, all sheet interactions, local
  role selection and copy, and the founding preview form. **What is illustrative:** the 5
  residents, open plots, four projects, online states, role descriptions, invite code and the
  founding preview's town/deed/invitation. No host, save, live invite link, account, chat, voice,
  multiplayer, town founding/ownership or persistence. The sheets say so.
- **Measured:** 60 fps at 1440×900 (headless Chromium/WebGPU), 1137 draws / 445 instances, 0
  asset warnings; 44 px controls; no horizontal overflow at 1440×900 or 390×844; sheet and
  founding keyboard cycle and focus restoration pass. Draw count is high from multi-material GLBs
  and is a known optimisation item. `one check` 0/0; `one test` and
  `node scripts/test-unit.mjs` **169/169**; `one build` clean.
- **Recommended next:** start the social core (real founding/deed, residents/invites, plots,
  roles, presence, persistence) against this UI. The recut cast and palette still need human art
  review. No Hubs/Vircadia port: glTF 2.0 today, with VRM, WebXR, voice and DID/VC as later
  boundary standards.

## Verified on the One web build

- Signed in with a recovery key and loaded Home/feed, post detail, Play/game/hosting/studio/make/you/maker routes.
- Home feed loads posts, composer opens in the One UI sheet with the retro styling, and a post opens at `/post/[id]`.
- Game page listed both hosts, including the community host's signed offer and 1 trusted vouch.
- **Play here** on the community host opened `/room/...`, the Godot iframe loaded with
  `crossOriginIsolated=true` and `SharedArrayBuffer` available, and the game joined `wss://community.creaton.io`.
- `one check`: 0 errors. `one build`: succeeds.

## Not done in this pass

- `native: false` — this is the One **web** target. Native iOS/Android targets, and the native `one/game` engine, are the
  next experiment; Tailwind/Radix/DOM-specific code and this Godot iframe path will need native-specific work.
- This is not deployed to production; the current `creaton.io` app is untouched.
- `one/game` + Colyseus was not exercised. The port proves the One app + Colyseus client + existing Godot game path.
- No Tamagui: the port keeps the current Tailwind/CSS design system and uses One's own HTML/CSS + Link/router; Tamagui
  would be a second styling system and would need the React Native compatibility host on native.
