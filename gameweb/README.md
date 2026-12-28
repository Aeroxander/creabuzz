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
| `/lab/world` | One Game world lab: joins a `world-rooms` host and renders interest-filtered players and plots |

## Stack

- One 3.27 (web target), React 19, Tailwind CSS 4, React Query 5, lucide icons
- Existing `@creaton/core` browser logic localized under `src/core` (identity, relay, game records, account/passkey)
- `@colyseus/sdk` for matchmaking/room joins
- Existing Godot Web export in an iframe, unchanged
- `src/ui`, `src/app`, `src/lib` and the selected feature screens are ported from `app/src` and keep the same Tailwind classes and design tokens (`src/styles/app.css` + `retro.css`). A small TanStack Router shim lives in `compat/tanstack-router.tsx`.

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
- No Tamagui; no platform-native button skin is imposed on the custom UI.

## Run

```sh
cd gameweb
bun install
one check
one test
one build
one serve --port 3100
```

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
pnpm exec tsx src/cli.ts --port 4200
```

Then open `http://localhost:3100/lab/world` (or `?host=http://127.0.0.1:4200&world=garden` to jump straight to a
world). The page:

- discovers the host's worlds from `/worlds` and joins the selected Colyseus shard;
- renders in-range players and Garden plots with `one/game`; claims/crops appear only when the world sends them in
  `world:interest`;
- sends `world:command` envelopes for `move` (WASD, 10 Hz, server clamps speed and bounds), `chat`, `emote` and the
  optional Garden `claim` / `plant` / `water` / `harvest` commands;
- shows a clear WebGPU fallback message while keeping the HUD and controls usable;
- works unchanged against the no-claims Plaza and the claim-enabled Garden sandbox.

Verified in Chromium with WebGPU against a live host: two clients saw each other in range, chat and emotes arrived,
Plaza → Garden switching worked, and a claim/plant/water/harvest was mirrored to the second client. The exported soft
profile contained `displayName` and `inventory.turnip` and no plot/claim data; walking out of range removed the other
player from the HUD. A WebGPU-disabled run showed the fallback text while still connecting; `/lab/one-game` still loads.
This lab uses the account pubkey when signed in, otherwise a persistent guest pubkey; v0 host auth trusts that pubkey,
so it is a local reference demo, not a public anti-cheat boundary. `one check`, `one test` and `one build` pass.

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
