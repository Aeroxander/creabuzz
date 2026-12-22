# Play: games with friends — a plan

Status: **plan, with the first slice built** (2026-12-21, branch `game`). The Play tab, a game page with its
sandboxed frame, play counting, hearts, following, talk and Make a game exist. The engine and room comparison,
rooms, hosting, browser Godot and every transport question below are still a plan. Written for the owner on
2026-12-21; the build is described in [What is built](#what-is-built).

Read with [VISION.md](../../VISION.md). Spawn was read, not used: its home page, `/moments`, `/create`,
`/about/spawn-7` and `/docs/spawn-7`, opened that day [S1–S4]. What is said about Spawn below is what those pages
show; nothing about its traffic, revenue or retention was checked.

**Every size and number marked a guess is a guess.** None of the multiplayer limits or timings here was measured in
this repo. The first room spike exists to measure them.

---

## 1. The short version

We add a **Play** tab to Creaton. A game is a Creaton project (kind 37001) whose record carries a small `game` block,
so it already has a maker profile, a team, posts, followers, comments, updates and a page. Play is a second way to
look at those projects: big covers, who is playing now, plays, hearts, a one-press **Play**.

There are two things to build, in this order:

1. **Playable now.** Link to a game that already runs on the web, open it in a sandboxed frame on its own page, count
   plays, heart it, talk about it. This is mostly the app and one new kind; it is the quickest way to see whether the
   look people liked at Spawn works with our projects.
2. **Play together.** A small room service on the relay and a JavaScript SDK: a maker sends a friend a link, both are
   in the same game in one press, with no network code of their own. Two to eight players. The host's copy runs the
   rules; the relay orders and remembers the room's shared state. Voice uses the huddle relay we already have.

**We do not write an engine — and we cannot borrow Spawn 7.** Spawn 7 is a WebGPU renderer, shader language, physics,
crowds, and a multiplayer runtime in one [S3], and it is a service, not an open-source engine we can ship (section
5.6). Writing its equal is a multi-year, capital-heavy project and would be a different company. We use the
open-source engines that exist (Godot 4, JavaScript engines) and compete on the loop around the game — make it, share
it, play it with a friend, talk about it, follow the maker — and on what Creaton already has that Spawn does not: an
open social graph, communities that own their server, teams, agents in the same rooms, and a project record that can
be backed. Any web game that can run in a frame can be brought here.

**What this is not:** a promise to match Spawn's frame rates, 3D scale and 7,000-object benchmarks, its iPhone and
Android apps, its AI builder (Savi) or its Creator Fund. Those are listed under "not now" in section 8.

---

## 2. What Spawn shows, and what we take

These are the parts of Spawn that the reader sees, from its own pages:

| Spawn | What it does | What we take |
|---|---|---|
| A full-width hero game | A film/trailer in the cover, the name and maker over it, a big Play, the live player count | One featured game at the top of Play. A still or a short muted loop when a maker has one; otherwise drawn art (see below) |
| Game cards | Cover, `@maker`, "907 playing", "2.7M plays", "♥ 30k", sometimes "86% loved" | The same facts where we can count them honestly: playing now, plays, hearts, maker. No made-up "loved %" until we have a real rating after a play |
| Rails | For you, Top, New, Multiplayer, Moments, Good places to start, Staff picks | Sort chips (Hot / Top / New / Following), a "Good places to start" row of curated first games, and Moments after clips exist |
| A `Moments` feed | Vertical clips of a second in a game, with a caption, the game and a "Play game" press [S2] | A later step: a screenshot or six-second clip taken from the game itself, shown on the game page and in a Play rail. Not in the first slice |
| `Friends` and `Activity` | Its own navigation for people and what they are playing | Our existing follows, profiles and Home feed, plus "friends playing now" once rooms exist. No second social graph |
| The maker flow | Sign in; make a game; publish; play with a friend from the first build [S3] | First a short "Make a game" form that publishes a project with a play link. Hosting and building later |
| Spawn 7 multiplayer | Shared typed memory; the engine syncs it; saves, voice, characters, late join, reconnect [S3] | The *promise*: the maker writes no network code. Not the engine; our runtime is a room plus a small SDK (section 5) |

**The pictures.** Spawn's covers are the game. We cannot start with a library of game art. Until a maker uploads a
screenshot or clip, a card is drawn on the device from a colour and a mark the maker chooses (six colours and one or
two characters, e.g. a big 👾). It costs nothing, cannot fail to load, and keeps the rule that a post never makes the
phone fetch a picture from a stranger's server. Uploaded covers and clips (kept by the community's own media store)
replace the drawn art when they exist. A cover that is a hotlink to another site is never loaded.

**Live counts are not decoration.** "907 playing" should come from the room service that knows who is connected, not
from counting old events. Plays are counted from signed play records (one per sitting, section 4). If a number cannot
be known, the card leaves it out rather than showing zero.

---

## 3. What a person does

### The Play tab

Opens on the phone. Top: **Play**, with a line under it ("Games made by people here") and a **Make a game** press.
Then one featured game, a row of sort chips (Hot, Top, New, Following), and two-column cards. A card opens the game
page. Nothing is fetched from another website to draw this screen.

Empty first screen: "No games yet. Make the first one." with the **Make a game** press. Not a fake card and not a
count of zero.

### A game page

A big cover with the name, tagline, maker, how many are playing now, total plays and hearts. One **Play** press.
Before it is pressed, the frame is the cover; pressing it loads the game in a sandboxed `<iframe>` with a full-screen
button and "Open in a new tab" (some games refuse to be framed). Under it: a heart, the maker (follow, message), how
to play, tags, **Talk** — the same posts about this project that its page already shows, written in the existing
composer — and "More games" by the same maker or with the same tag.

Signed-in players' plays are counted. A person who is not signed in can still play a linked game; they simply do not
add to the count. Inventing unsigned "plays" would make the number worthless.

### Make a game

A short form: name, one line about it, the play link (https), tags, solo or multiplayer, how to play, a colour and a
mark. It publishes one project with the game block, then opens the game page. The founder can come back and change the
block; the same record is signed again with the next `created_at`. A missing or wrong link says what is wrong in plain
words. The game need not be hosted by us, and the form says it is not reviewed.

### Play together (the part being planned now)

On a game page, **Play with a friend** opens a room and gives a link. The link brings a signed-in friend straight into
the same game, with a role for each; a room list on the page shows open rooms to join. While in the room: who is here,
text, push-to-talk voice (the huddle relay), and a "share a moment" press when the game allows it. When the last
person leaves, the room ends; the world can stay for a day so the link resumes, and each player keeps their own save.

That is the whole promise. The next section is how it is likely to work.

---

## 4. The record: a game is a project

No new top-level object. A project record's content already holds `pitch`, `started`, `image`; a `game` block joins it:

```json
{
  "pitch": "Two players keep one raft afloat.",
  "started": 1797000000,
  "game": {
    "url": "https://games.example/raft",
    "mode": "multi",
    "color": "lime",
    "mark": "🛟",
    "controls": "Drag to paddle. Two buttons on a phone."
  }
}
```

`url` is the only required field, https and no credentials in it. `mode` is `solo` or `multi`; `color` is one of six;
`mark` is one or two characters; `controls` is at most a line. Unknown values fall back to a default; a broken URL
means it is not a game. Later fields (`maxPlayers`, a hosted bundle, a cover, a source repo) are added inside `game`
and old readers ignore them.

**Why a project, not a new kind of listing.** The whole social product already reads projects: the follow list's
projects, profiles (`useProjectsBy`), the project page's posts and updates (`useProjectActivity`), the composer's
`launch` reference, teams and invites, the season pages, the backing machinery. A new kind would need a copy of all of
it and would split every feed in two. One record, two lenses.

- **Followers, comments and hearts.** Follows are the existing kind 3 / 10003 lists. Comments and "moments" are
  ordinary kind 1 posts that name the project in an `a` tag, so the existing composer, thread view, replies, reports
  and mutes all apply. There is no new comment kind and no second graph.
- **Hearts** are kind 7 reactions. Their `a` tag names the project coordinate; the `e` tag names the current record so
  other clients read them as normal reactions. Counting by `a` (the newest reaction per person) means a founder's edit
  does not wipe the hearts. The app's existing like code counts by `e` only, so the game screens need their own small
  counting function for `a`.
- **Plays** need one new regular event kind, **47011 `KIND_GAME_PLAY`**: `a` names the project, `session` is a random
  value for one sitting, the event is global and append-only. A client sends it when play starts and repeats the same
  session every minute while the game is open. Readers count distinct sessions as plays and distinct people with a
  record in the last five minutes as playing. A maker's own play counts; the UI says "plays", not "players".
  This is a display count that a client can inflate. Nothing of value — no money, no ranking prize, no rights — may
  depend on it. For multiplayer, the room service's connected list is the better source for "playing now".
- **A new record kind is not needed for rooms.** A room is not a durable fact about the world; it is a place with a
  short life. The next section treats it as the one deliberate exception to "everything is an event".

The new kind touches `crates/buzz-core/src/kind.rs`, `ALL_KINDS`, the relay's scope allowlist (`MessagesWrite`, not
channel-scoped), and the generated TS kind table — the same places every recent kind was added. Nothing else in the
relay needs to know what a game is.

---

## 5. Multiplayer: the design question

### 5.1 The three ways

| | **A. Host's copy runs the rules** | **B. Game code runs on our server** | **C. Peers only (WebRTC)** |
|---|---|---|---|
| Who decides what happens | The first player's browser | A server-side copy of the game's logic | Each peer, using the host's messages |
| What the relay does | Orders and stores shared values; passes small messages | Runs the game, ticks it, sends the world | Only helps peers find each other (and a TURN relay) |
| What a maker writes | Their game, plus a few SDK calls | Their game, plus a server module | Their game, plus mesh/connection code |
| Late join, saves, host leaves | Easy from the last snapshot; host change is a small election | The natural fit; server owns the world | Hard: every peer needs the state; NAT and TURN; no common room |
| Trust | A host can cheat; fine for co-op, not for prizes | Much stronger; can be audited | Same as A, with more ways to lose a player |
| Work | Days to a couple of weeks in the relay | A sandboxed game runtime, a tick loop, per-game hosting: months | Deceptively large; mobile networks and TURN are the tax |

Spawn 7 has gone further than B: its engine itself is the shared-memory layer, and the maker writes a field and reads
it [S3]. We are not building that engine, so our equivalent has to be a primitive a normal web game can use without
rewriting itself.

### 5.2 Recommended: A first, with the room kept opaque

- The relay keeps a **room document**: a key–value map with a server sequence number, a list of who is here, and the
  last whole-world snapshot. The server orders writes and keeps the latest value; it does **not** understand the
  game's state.
- The host (the first player, or the one the server promotes) runs the simulation and writes a new snapshot 10–20
  times a second; inputs go to the host as small unpersisted messages 20–30 times a second. A player joining late
  gets the last snapshot and then the stream. If the host drops, the relay promotes the next player after a short
  grace period and that player resumes from the last snapshot.
- The maker's SDK calls are expected to be: join a room, read/write a shared value, send a message, know who is
  here and who the host is, use a save slot. Everything else is their game.
- **Why this first:** it needs no sandbox for untrusted game logic on the server (a security project of its own), no
  fixed game loop, and works with any web framework. For the co-op games the first slice is for, a host advantage is
  harmless. If competitive games with something at stake appear, that is the moment to build B for those games — the
  room document and the client SDK stay.

### 5.3 The first room, concretely

- **Transport.** One new WebSocket path on the relay (same host, same community, same NIP-42 handshake). One signed
  ticket per join; after that, room frames are small unsigned JSON (binary later). Per-frame signed Nostr events are
  ruled out: a signature per input 30 times a second is slow on a phone and the state is ephemeral anyway. This is the
  exception, and it stays confined to the room socket; every durable fact after the room (a game, a comment, a heart,
  a play) is still an event.
- **Create and join.** A game page asks for a room; the relay answers with a random room id (at least 128 bits) and
  a link. Anyone with the link joins. Open rooms for a public game are listed on its page with a count. Rooms belong
  to the community whose server created them; there is no cross-server lookup.
- **Server state.** A room, its players, the document (last value per key, with revisions), the chosen host, and the
  last snapshot. In memory first; Redis pub/sub (already in `buzz-pubsub`) when more than one relay process serves
  rooms. The room ends when it has been empty for a short while; the snapshot can outlive it for a day so a link
  resumes.
- **Limits, all guesses to be measured and set after the spike:** 8 players; snapshot at most 64 KB; 30 messages a
  second from one client; a heartbeat and a dead-player timeout; a room with nobody in it gone in 5 minutes. A slow or
  loud client is dropped, never buffered without bound. Anything larger is a different design, not a bigger number.
- **Reconnect.** Mobile browsers freeze a tab when it is put away. The client keeps its seat for a grace period, the
  host may change, and returning loads the last snapshot. The page says "reconnecting" plainly. The two-browser,
  one-phone test with the screen locked is part of the first spike.
- **Saves.** One save per person per game (keyed by their public key), written through the SDK and kept by the
  community's server; plus the room's world snapshot. Both can be exported and deleted. A game never sees the person's
  key: the parent app trades a short-lived room/save ticket for it.
- **Voice and talk.** Voice is the existing huddle relay in a room-scoped channel; push-to-talk and a mute button are
  in the room bar. Text can be ephemeral inside the room; a conversation worth keeping is an ordinary post about the
  project, under Talk. We do not invent a second chat store.
- **Friends and presence.** The room service exposes "who is in a room for this game". The app combines that with the
  follow lists to show "2 friends are playing Raft — Join" on Play and Home, and a small activity list ("Mia opened a
  room"). Presence is live state, not an event; it never goes in the event log.

### 5.4 What the maker uses

One small JavaScript module, `CreatonGame`, loaded from the community's own origin. A game gets room details from the
parent app through a checked `postMessage` handshake. **The app keeps the one socket for the person and bridges it to
the game**, so one person in a room is one player; the SDK opens no socket and never sees a key. The SDK offers the
shared document, presence, host, messages and `connect()`. Reconnect, saves and a standalone socket mode are not in
the first build. The guide and the first small open-source co-op example are in
[GAME-SDK.md](GAME-SDK.md) and `examples/beacon.html`. A starter and a "test with two tabs" button are still to come.

### 5.5 Two things the first design will not give

- **No secret from the players.** The host's browser is the authority; a modified client can change the world. That is
  acceptable for co-op among people who chose to play together. It is not acceptable for ranked prizes or money, and
  none are planned.
- **No promise of Spawn's latency.** Spawn's page reports a median move-to-picture time of about 86 ms with 40 ms
  one-way simulated delay and eight players [S3]. We have not measured a relay room; our target, set after the
  spike, should be stated as a target for co-op at normal distances, not as a number copied from them. The spike
  should log input-to-visible latency in two browsers with an artificial delay before anything is promised.

### 5.6 Could we use Spawn 7 — or another open-source engine?

**Spawn 7: no.** Its docs let a maker clone their game's source with Git and port it ("moving to Godot takes a
port"; an outside agent can "adapt your code and replace the Spawn services you use") [S3]. That is the game, not
the runtime: we found no engine repository or engine licence. Spawn's terms grant only a limited, personal,
non-transferable, revocable licence to use the Services, and forbid reproducing, transferring, distributing,
selling, disassembling, reverse-engineering or modifying them [S5]. Its usage rule is that what you make on Spawn is
played on Spawn — "don't prototype here just to ship the version that works somewhere else" [S6]. So we could not
make Spawn 7 the engine of another platform without a commercial agreement Spawn does not publish; building a
competitor on a revocable licence would be unwise even if it offered one. Putting a Spawn game's page in our Play tab
would be a frame around their service, not our product.

**Two kinds of "engine".** For making the game, an open-source engine is a commodity to borrow. For the room we need
rooms, matchmaking, presence, state sync and a link to join; no browser engine supplies that as a platform. The
candidates worth knowing (licence and activity checked on GitHub, 2026-12-21 [S7]):

| Project | What it actually is | Licence | Fit here |
|---|---|---|---|
| **Godot 4** | Full 2D/3D engine, editor, web export, built-in RPC / multiplayer API | MIT | The first real engine to support. A web export runs as WASM in our frame; its threading and cross-origin-isolation requirements need a test. Its multiplayer API is a transport, not a hosted room service — we still bring the room |
| **GDevelop** | No-code / low-code 2D, 3D and multiplayer game maker | MIT (core; the name and logo are not) | A starter worth trying for non-programmers; an editor and runtime, not our platform |
| **Phaser, Three.js, Babylon.js, PlayCanvas engine** | Rendering / game libraries | MIT (Babylon Apache-2.0) | JavaScript makers already use them; honest bring-your-own options |
| **Colyseus** | Node room framework: rooms, schema-based state sync, reconnection, matchmaking, client SDKs; Redis presence for scale; lists a WebTransport transport [S8] | MIT | The closest thing to a multiplayer engine we could adopt. See below |
| **Nakama** | Whole game backend: accounts, friends, chat, groups, leaderboards, storage, matchmaking | Apache-2.0 | Too much overlaps with Creaton's identity, follows, DMs, channels and storage: it would create a second social graph. No |
| **Geckos.io** | Unreliable UDP data channels over WebRTC, Node server | BSD-3-Clause | A transport, not an engine. Only if measurement shows WebSocket loss is hurting us |
| **SpacetimeDB** | Database plus server module with live table subscriptions | BSL 1.1 — not OSI open source; one production instance unless licensed; converts to AGPL in 2031 | Interesting architecture, wrong licence and another runtime beside the relay. Not now |
| **Lance** | Node multiplayer server with client prediction | Apache-2.0 | No commits since May 2024. Skip |

**Recommendation: use an open engine for the game, and test Colyseus before writing the room layer.**

- Do not pick one engine for all makers. **Godot 4** is the sensible default to make first-class: open, 2D and 3D,
  a large community, a web export. Add a small starter after the Play tab. JavaScript engines and hand-written games
  come through the same link and frame. None of this is needed for step 1.
- Spend a few days before the room build on two versions of the same room: (a) the relay room described in 5.3 and
  (b) **Colyseus** with one generic room class (ours, no maker code), our sign-in tickets, and the same two-browser,
  latency and reconnect test. Colyseus is active and mature, and has the schema/delta state sync, reconnection and
  Redis presence we would otherwise write. If it passes, use it for the room and session layer and drop a month of
  work. Its normal model runs room logic on the server: with maker-written room code that is option B in 5.1 and
  needs a sandbox. This test is with a generic room only — no arbitrary Node from makers.
- Colyseus is another process (Node) beside the Rust relay: two runtimes and deployments, a ticket bridge. Count that
  in the test; if it costs more than it saves, keep the relay room. Nakama is rejected because it would be a second
  social platform; SpacetimeDB because of its licence.

**If Godot is the engine.** Godot 4.8 came out on 10 December 2026. The stack I would use, and why [S13]:

- **Godot's own multiplayer is the baseline inside Godot.** `SceneMultiplayer` with `@rpc`, `MultiplayerSpawner` and
  `MultiplayerSynchronizer` is part of the MIT engine and needs no add-on. `WebSocketMultiplayerPeer` carries it to a
  Godot server (a headless Godot process) for browser builds. It speaks Godot's own multiplayer protocol, not our
  relay's room socket: it is the natural choice for a self-hosted Godot game, but on our platform the connection is
  Colyseus's SDK (if that wins the test) or a small GDScript room client we write. The built-in replication does not
  come for free through our relay. On the web that means GDScript: Godot 4 C# projects still cannot be exported to
  the web.
- **Add netfox (MIT) only for fast action.** v1.49.12 (23 November 2026), Godot 4.x, actively maintained: tick
  synchronisation, interpolation, client-side prediction with server reconciliation, and rollback, on top of Godot's
  own multiplayer API. It is protocol-agnostic. Its companion noray is a UDP/ENet connection helper and not for the
  web [S14]. It shares the caveat above: it works with a Godot multiplayer peer, so using it through our relay would
  need a GDScript `MultiplayerPeer` that tunnels the room — a spike, not a given. Turn-based and gentle co-op do not
  need it.
- **If Colyseus wins the room test**, its Godot path now exists: a native GDExtension SDK in beta, with a GDScript
  API and desktop, mobile and Web builds. Web export needs Extensions Support, and therefore cross-origin-isolation
  headers from the game's host — something to check for in our frame [S15]. (The older C# path needs Godot Mono,
  which has no web export.)
- **Not for us:** Nakama's Godot client is good but the backend duplicates our social graph; Tube (MIT, tested on
  Godot 4.7.2) is a neat P2P WebRTC session-ID add-on over public trackers, explicitly not for stability or a large
  user base [S16]; Steam's peer add-ons only matter on Steam; the C#-only rollback projects cannot ship to the web
  while Godot 4 C# cannot.
- **Webaverse is not a candidate.** It is not a Godot multiplayer engine (it is a browser/three.js metaverse engine),
  its last commit is dated 23 February 2023, and the repository root has no licence file [S17].
- **godotwebgpu does not make C# exportable to the web.** It is a WebGPU rendering backend on a fork of Godot 4.6.2
  (public beta, May 2026): that replaces the renderer on the Web export, not the scripting runtime. Nothing in it
  adds a .NET web target, and upstream Godot 4.8 still says C# projects cannot be exported to the web [S13]. For web
  games in Godot now, use GDScript. The standard Compatibility (WebGL 2) export does 3D too (5.9); WebGPU matters
  for compute and heavier 3D, and the fork is still beta [S22].

**Sneeze (OMBI) is a different thing from both.** The Metaverse Standards Forum launched it in June 2026 as
Apache-2.0 open source [S18]. It is not a game engine you write a Spawn-like game in, and it does not run inside an
ordinary browser tab: it is a C++ static library a host application embeds and supplies a window and input to
(Windows, Linux, macOS, iOS, Android; no web target). Its subject is spatial computing — ANARI rendering, OpenXR,
multi-origin scene composition (SOM), per-service WASM sandboxing, proximity discovery and RMAP/Map networking
[S19]. There is no editor or gameplay layer, no Godot plugin and no room/matchmaking SDK. It could matter if Creaton
later builds spatial or XR worlds; its sandboxing and multi-origin model are worth reading for our iframe work. For
the Play plan it is not a candidate: different device, different content, no web export. The upstream repository
(MetaversalCorp/Sneeze) is active; the Forum's repo is a fork whose last commit is in August 2026, and the whole
project is only months old. "First" is the Forum's claim, not something I checked. The VR.org article [S20] repeats
the press release.

**Three more browser stacks, looked at on 2026-12-21 [S24].**

| Project | What it is | State, licence | Verdict for us |
|---|---|---|---|
| **MavonEngine/Core** | TypeScript + Three.js + Rapier3D + geckos.io (WebRTC UDP). One `BaseGame` for client and server; server-authoritative physics and tick; interest culling, change detection; early level editor | MIT; created Mar 2026, 54 stars; "Early WIP"; active | A promising all-in-one TypeScript stack if we went TS-first; too young to make the platform bet on, and no Godot |
| **CarverJS** | React Three Fiber game engine. P2P WebRTC with host authority and host migration; serverless signalling over MQTT or Firebase; event, snapshot/delta and rollback sync; a typed `postMessage` embed SDK | MIT; 1.0, 21 stars; last commit Sep 2026 | Neat for small peer rooms and embedding; no authoritative server for competitive or value-bearing play; tiny |
| **world-of-claudecraft** | A complete browser MMO (Three.js client, Node server, Postgres), not an engine or SDK | MIT; 2.4k stars; created Jun 2026; active | The best public architecture reference we have for a large browser multiplayer game. Not something to adopt as a library |

**What World of ClaudeCraft gets right, and what to borrow.** Its server is authoritative at a fixed 20 Hz tick. The
same deterministic `src/sim/` code runs in the browser, on the server and in an RL environment; it has no DOM,
Three.js, wall-clock or `Math.random` imports (tests enforce it). Clients send movement intent and commands at
20 Hz; the server returns interest-scoped snapshots plus per-player events; the client is a renderer. A single
`IWorld` interface is the seam between the renderer and either the offline sim or the online mirror, and tests pin
the two worlds so they cannot drift. That is exactly the direction our plan should take when games become
competitive: deterministic core, server-owned outcomes, bounded snapshots, an interface seam with tests.

Two more things to note from it. It is web3-native the careful way: a Solana token exists, wallet linking is
optional and non-custodial, purchases are cosmetic and never sell power, and its player marketplace is built but
disabled pending legal sign-off. That is a useful precedent for the section 6.1 line: crypto around the game, not
in its outcomes. And it is an application, not a technology pick: its 20 Hz authoritative simulation is the
server-authority option in 5.1, which we deliberately defer for the first co-op rooms. Godot (4.8, MIT), netfox
(v1.49.12, active) and Colyseus (MIT, active) are still the more mature, general-purpose choices than any of these
three.

### 5.7 WebTransport, MoQ and the content network

**The room is not a job for the content network.** The storage network (staked operators, deals, content-addressed
pieces) is built for durable copies and proofs, not for sub-100 ms fan-out [S12]. It is the right place for game
bundles, covers and Moments clips, through the community's media layer — not for live state. A snapshot or a save
could be stored there as a blob, but the live room and its presence stay on the relay. If we later deliver static
game files to many phones, add a cache in front of the operators: they are a storage network today, not a CDN.

**WebTransport is the first plausible replacement for the room socket, but later.**

- What it gives: HTTP/3 (QUIC) datagrams (unreliable, unordered) and independent streams without one stream's loss
  blocking another; connection migration when a phone changes network. Browser support is now broad: caniuse gives
  92% global support, checked 2026-12-21 [S9].
- What it costs: the relay needs an HTTP/3 and QUIC listener (the Rust `wtransport` crate exists, version 0.7.2
  [S11]); certificates and load balancers must carry it; some networks block UDP and need a WebSocket fallback; we
  would run two transports while real users are on both. Colyseus lists WebTransport as a transport, so that choice
  can ride on the room test [S8].
- Why not first: a room of 2–8 at 10–20 snapshots and 20–30 inputs a second is a trickle of small frames. WebSocket
  over TCP has served that for years; QUIC mostly helps under packet loss and on bad mobile networks. Measure the
  WebSocket room at 0, 2 and 5% loss and 80 ms round-trip delay before adding a second transport. If datagrams are
  wanted before running WebTransport, WebRTC data channels (Geckos.io) are the mature option.

**MoQ is for the many watching, not the few playing.** Media over QUIC is still an IETF Internet-Draft (revision 23,
2026-11-02; expires 2027-05-06), with no native browser API; JavaScript implementations sit on WebTransport [S10].
Its relay mesh is built for publish/subscribe fan-out to many viewers — live video, spectators, perhaps a
thousand-person shared stream later. For an eight-player room it adds relays and a draft dependency without a
reason. Keep it as the later option for a one-to-many "watch a match live" path.

**What usually buys more speed than a new transport:** room servers nearer the players, binary in place of JSON,
10–20 snapshots a second instead of every event, interpolation and prediction on the client, and not sending what
changed nothing. Do these before WebTransport, and report p50/p95 input-to-picture times from two browsers, not a
number copied from Spawn.

### 5.8 Godot in the browser

Two different things: **making a game that runs in a browser with Godot** (the ordinary Web export — GDScript, WASM,
Compatibility renderer — which is what the plan already assumes), and **running the Godot editor itself in a browser
tab**. Godot has an official Web editor (editor.godotengine.org, 4.8), and its own documentation calls it
preliminary, "not recommended for production work" [S21]. What it can and cannot do today:

- It needs SharedArrayBuffer, so the page must be cross-origin isolated (COOP/COEP headers), and it supports only
  the Compatibility renderer. Desktop browsers work; mobile browsers are supported but not pleasant.
- Missing: C#/Mono, **GDExtension**, debugging (so no GDScript debugging, profiling or live scene editing), project
  export, and lightmap baking. It does not warn about closing a tab with unsaved work.
- Projects are saved in the browser's IndexedDB. You import a project as a ZIP; to get a file out you use "Download
  Project Source" and open it in a native editor to export.

What that means for the stack in 5.6:

- **netfox is GDScript and should work in the web editor.** The **official Colyseus Godot SDK is a GDExtension**, so
  it does not work there (it does work in a Web export when Extensions Support is on). A browser-only Godot workflow
  with Colyseus would need a pure-GDScript client (community ones exist, for older Colyseus versions) or our own
  GDScript room client. That is another point in favour of keeping the room protocol ours unless Colyseus is clearly
  worth it.
- **The web editor cannot export**, so "edit, test, publish" entirely in a tab needs a service of ours: upload the
  project, run a native/headless Godot export with the web template on a builder, and put the result on the game
  origin with the isolation headers. That runs maker code and the editor's importers on our machine — a sandboxed,
  resource-capped job, not a shell. The simple first path is: make in the browser if you like, download the source,
  export in a native Godot editor and upload the build.
- So the web editor is a convenience for GDScript prototypes later, not a requirement for the first Godot game. If
  the question was "can we make browser games with Godot", yes — that is the normal Web export and it is in the plan
  already.

### 5.9 3D in a Godot Web export

Yes. A Web export supports 3D — meshes, PBR materials, lights, shadows, the scene tree, the 3D physics we use — but
it runs only on the **Compatibility** renderer through WebGL 2.0. Forward+ and Mobile are not available on the web,
and Godot itself has no WebGPU support [S13]. So some of the desktop-era effects are missing in a Web export:
screen-space reflections, SSIL, SDFGI, volumetric fog, TAA/FSR 2 and compute shaders, and MSAA 3D is partial
[S23]. A 3D game should be designed against the Compatibility renderer from the first scene, not ported to it at the
end.

The practical limits:

- **GDScript only** (5.6). C# cannot be exported to the web. netfox and the rest of the 3D side are unaffected.
- **Performance is a budget.** WebAssembly plus WebGL 2 is slower than a native build, especially on phones. Keep
  polycount, shadow casters, lights and draw calls low; bake lighting where it helps; use the optimized export
  template with unused modules disabled; test on a real mid-range phone early. The WebGPU fork's own headline
  number (5× WebGL frames) is its claim and it is beta [S22]; it is an experiment for later, not the base.
- **Threads are optional.** Exporting with Use Threads needs SharedArrayBuffer, a secure context and COOP/COEP
  headers on the host (or the service-worker workaround). Without threads the export still runs, with the simpler
  sample-based Web Audio path. We must test that the headers reach a sandboxed game frame before promising threads
  [S13].
- **Browsers:** WebGL 2.0 is required. Safari has several WebGL 2 issues; Chromium and Firefox are the safer
  targets. Mobile browsers run it with the caveats above.

So: 3D is in scope for Step 1–2 if we keep the art and effects in the Compatibility envelope. We should not promise
Spawn 7-class rendering (its 10,000-unit battles, live global illumination and compute) on this path.

### 5.10 Could the content network host rooms?

The content network is a **storage** network: staked operators keep immutable, content-addressed files and prove
possession by answering random chunk draws. It can already hold game bundles, covers, clips and, later, saved
snapshots. It cannot hold a live room: room state is mutable and short-lived, and the storage proofs say nothing
about compute. Its own design note is explicit that it does not prove a file is served, served fast, or kept by
each seat [S25]. A room needs a running process, low latency, presence and an outcome — a different job.

**A game-hosting network would be a second staked network, not a change to the storage proof.**

- What carries over: the operators, stake and the idea of a deal and a seat; a signed Nostr announcement for
  discovery (URL, region, capacity, supported engine version, price); game bundles fetched from the content network
  by hash; community moderation lists.
- A host runs one sandboxed process per room (a headless Godot or a Colyseus Node process, with caps). The relay
  authenticates players and issues a short-lived ticket; the client then connects to the host directly. The relay
  is discovery and auth, not the data plane. Room state never goes into content-addressed storage.
- A matchmaker picks a host by region, load and measured player latency. Rooms are bursty and sticky, so capacity
  planning is harder than for files.
- Money is for a period — "this host will serve this game's rooms for a day", like a storage seat — not per tick
  on chain. Per-minute metering is an accounting problem to solve off chain first.

**The hard part is verification, and a storage proof cannot do it.** A signed heartbeat and a checker opening a
room can show that a host answers. They cannot show its game outcomes are right, or that it is fast. A player's
measured latency can be faked, so use it for ranking, not for slashing. For a deterministic game the host can
publish a committed input log and a state root; a random checker re-executes it and compares. That is what World
of ClaudeCraft's deterministic sim does (5.6), and turn-based games are the place to try it first. Slashing needs
a provable fault; a host that is merely slow should be ranked down. No money on play until the correctness check
exists.

**The cheap version first: player-hosted rooms already are a decentralized hosting model.** In 5.2 the relay holds
the document and one player's browser runs the rules. It needs no operator compute, and the relay only coordinates.
It is weaker on availability and cheating is trivial. The next step is a few community-run host daemons with
signed announcements and a trusted list, no chain. Open seats and stake for hosting only after real usage.

I would not call a storage deal a hosting deal, ask a storage proof to prove compute, or put live state in
content-addressed storage. Hosting is a separate protocol with its own audit before anyone stakes against it; that
the same stake and token could back both is a decision for counsel, not an automatic right.

---

## 6. The social layer is the product

The reason this is more than a game portal is that everything a game makes can be followed, argued about, joined and
backed.

- **Play's For you** is seeded by the people and projects you follow, not by a black box; **Following** is one of the
  sort chips.
- **Game pages are project pages** seen from the Play side: same posts, same composer, same reports and mutes; hearts
  and follows are the existing gestures.
- **Friends / Activity**: followed people's games, rooms they have open, games they published, moments they shared.
  The Home feed already shows posts that name a project; a small new row for "playing now" is enough at first.
- **DMs and channels** already carry an invite; a room link is a normal link.
- **Agents** are members already. They can publish a game, be given a room to play in and answer in Talk. We should
  add the game operations to `buzz-cli`, not a parallel API. Spawn already lets an agent sign up, push code, publish
  and play [S3], so this is not by itself an advantage — ours is that agents are already in teams, channels and
  workflows here.
- **Backing**: a game project can be backed by the existing pot rules. No game-specific token, sale or prize is part
  of this plan.

### 6.1 If "crypto" means a crypto version of Spawn

Godot, netfox and Colyseus make a game and its rooms, not anything crypto. They can sit under the same product with
wallet-linked identity or onchain money around it; that is a separate decision.

What crypto can honestly do here, using pieces this repo already has or plans: a wallet can link to the same
account (EVM binding), a game is a project that can be backed by the existing project rules, creators can later be
paid through proper contracts after counsel, and content can be addressed by hash in the storage network. All of
that is money and ownership *around* the game.

What I would not build:

- **A token per game, a "play-to-earn" coin, NFTs as prizes, or wagering.** They add securities, gambling, money
  transmission, tax and sanctions questions, and they turn the leaderboard into an attack target. Spawn's own usage
  rules forbid tokens and wallets inside games [S6]; that is their rule, not ours, but the product reason is the
  same: it changes who is playing and why.
- **Money on anything a host-authoritative client could fake** (5.5). If a prize exists, the game needs a
  server-authoritative simulation and anti-cheat before it needs a token.
- **A wallet as the price of entry.** A player should be able to play with a Nostr key only; a wallet is optional,
  and the test-network/audit rule the launchpad already uses still applies.

The honest answer to "can we make a crypto version of Spawn" is: **yes, if the crypto is the money layer around the
same open social game platform, built after the loop works and with counsel; not by putting a coin in the loop.**
The first Play tab does not need any of it.

---

## 7. Security and moderation (not a later step)

A game is untrusted code from a stranger, and the Play tab is a place strangers will be sent.

- **A game never runs on our origin.** It is an iframe with `sandbox` and a restricted feature list; the parent app
  talks to it only through a narrow, origin-checked `postMessage` bridge. A play address on the community's own
  origin is refused. A link to an outside game may keep `allow-same-origin` so its own storage works (it is still a
  different origin from us); a game we host is on a separate game origin (a per-game subdomain before storage is
  allowed) and starts opaque. Games never receive the user's key — only a room/save ticket with a short life.
- **No maker JavaScript on the relay.** In plan A the server never runs the game; that is another reason for A.
  Room limits, per-connection rate limits and a hard cap on a room's memory stop the obvious abuses.
- **Reporting and takedown.** Games can be reported from the page, the operator can unlist a game (the existing
  report/unlist paths), and a play address whose host is a known bad place is refused by the client. A game listing
  says it is not reviewed. The Terms need the usual user-content and DMCA/restore wording; this is not legal advice.
- **Age and money.** No purchases, loot boxes, betting or paid advantages in this plan. If a maker wants to sell
  something, that is a separate decision with counsel, the same way the money features here already are.
- **The counts are display.** Play counts, hearts and presence are not a ranking on a prize and are not used to
  allocate money.

---

## 8. What we do not do (and why)

- **An engine, shaders, WebGPU, a fixed-step physics world.** Spawn 7's deep tech [S3]. If that becomes the fight,
  the answer is to host existing engines' web exports better (section 5.6), not to write one.
- **An AI that makes a game from a sentence.** It is a big part of Spawn's offer (Savi). It is a good later step for
  our agents, but it is not needed to learn whether the Play loop works.
- **Native store apps, consoles, standalone builds.**
- **In-game purchases, a Creator Fund, game tokens, prizes.** No money tied to play in this plan.
- **A second follow graph, a second comment system, a second channel system, a second identity.** We use the ones
  that exist.
- **Hosting user HTML in phase 1.** The first "Make" accepts a link to a game that is already online. Hosting is a
  later step with its own origin and cleanup rules.

---

## 9. The order, and what "done" looks like at each step

Sizes are a guess for one engineer who knows the repo; they are not promises. Step 2's first week is a spike and can
run beside step 1.

| # | Step | What a person can do at the end | Work | Done when |
|---|---|---|---|---|
| 1 | **Play tab** | Open Play, see a featured game and cards, open a game, press Play in a sandboxed frame, heart it, post about it from the game page, follow the maker; a maker publishes a game from a form | App: game block, Play and game pages, Make form. One new kind (47011 plays). A small `a`-based heart count. Shared tests for the parser, counts and the screens. No relay room code. **1–2 weeks** | Four real linked games are on the tab; a person who did not build it plays one to a win from a phone; hearts, a comment, a follow and a play count all survive a reload; an unsafe play address is refused; the first-load bundle stays under its budget |
| 2 | **Play with a friend** | Create a room, send the link, play a co-op game with one other person in two browsers, see each other move, late-join and resume after a drop, keep a save | Room socket and room store in the relay (or a small crate beside it); host election; snapshot; reconnect; SDK and guide; one open-source co-op game; presence on the game page. **3–5 weeks** after a spike | Two phones on different networks finish the example game; a third joins late and sees the right world; the host closes the tab and the game continues; a lock and unlock returns to the same seat; input-to-picture is measured and written down; a room with no players is gone within its time; tests cover the ordering, the host change and the limits |
| 3 | **Social multiplayer** | See friends who are playing now and join them from Play or Home; use push-to-talk voice in the room; share a screenshot/moment; invite through a DM | Presence on top of step 2; a huddle channel per room; the moment capture path (game SDK gives a frame or a six-second clip, upload to the community's media store); friends-playing row; activity | A follower sees "Mia is playing Raft — Join" without refreshing twice; voice joins with the room and stops on leave; a moment shows on the game page and in the Play rail |
| 4 | **Make it and host it** | Build a game in a repo and publish a bundle; upload a cover and clips; use a starter; clone the source; an agent can do it through the CLI | Static game hosting on a separate origin; upload/publish from a repo (the relay already hosts git); templates; docs; agent CLI commands; per-game origin and cleanup | A person who has never used this repo can publish a small game from a starter without asking us for help; a hostile test game cannot read the app, the key, or another game's storage |
| 5 | **Later, only if the loop holds** | AI-assisted make, agent players, per-game pages beyond the project, a creator economy | Decided then | Decided then |

**The gate between 1 and 4.** Step 1 is cheap and answers whether the look and the project model work. Step 2 is the
risky one and gets a spike first. A creator economy, an AI builder and hosting are not started until two strangers
have played a room together without a member of the team in it.

**How we will know.** Track: games published; first play after opening Play; a play that includes another human;
return within a week; rooms that finish a session; invites sent; posts about a game; follows after playing. Pick the
targets after the first week of real numbers; the only one I would fix now is the one that names the product:
**a session with two humans in it.**

---

## 10. Decisions this plan asks for

1. **A Play tab inside Creaton, not a separate site.** Recommended: yes. It inherits the social graph on day one.
2. **A game is a project with a `game` block.** Recommended: yes. No separate game object, no second social graph.
   If a game is backed, ordinary project rules apply; no game-specific money.
3. **Use open-source engines (Godot 4 first; JavaScript engines as they come), and do not write our own.** Spawn 7
   cannot be that engine (5.6). Recommended: yes. This is the biggest choice; if you mean to match Spawn 7's renderer,
   this plan is the wrong one.
4. **Test Colyseus (MIT) against the relay room before building the room layer; host-runs-the-rules first, server-owned
   worlds later only if needed.** Recommended: yes. A generic Colyseus room may replace the hand-written room socket
   and its reconnection; no maker code runs on the server in that test.
5. **Links first, hosting later.** Recommended: yes, with hosting started only after the room spike works.
6. **A signed-in maker is required; a player can try a linked game signed out but is not counted.**
   Recommended: yes.
7. **Team and time.** Step 1 can be one person in a week or two. Step 2 is one engineer a month plus a real game to
   test it with. Say if it is less.

---

## What is built

The first slice on branch `game` (2026-12-21):

- A project's record may carry a `game` block (`url`, `mode`, `color`, `mark`, `controls`), read by the app as
  `Project.game`. A game is still an ordinary project: its posts, team, followers and page work as before.
- **Play** (`/play`): a favourite game, Hot / Top / New / Following, cards with drawn covers, playing now, plays and
  hearts, and a clear empty screen that leads to Make a game.
- A game page (`/g/<id>-<maker>`): the play link in a sandboxed `https` frame (same-origin links are refused), a play
  record and five-minute heartbeat while it is open, a heart, Follow, how to play, Talk (the project's own posts and
  composer) and more games.
- **Make a game** (`/make`): name, line, play link, topics, players, colour, mark and controls; and editing the
  founder's own game (`/make?ref=…`), keeping every other tag and field.
- **Kind 47011 `KIND_GAME_PLAY`**: a regular, global member event with `a` and `session`; the relay's scope
  allowlist and the client kind table carry it. Hearts are kind 7 reactions with an `a` tag; posts about a game are
  ordinary kind 1 notes with the project's `a` tag.
- A **Playable** mark on project cards and a Play the game banner on the project page.

The room slice on the same branch (2026-12-22):

- **`crates/buzz-game-rooms`** is the separate room service: `POST /rooms`, then `GET /rooms/{id}/ws`. A room has an
  ordered shared JSON document (`seq`), the players here, and a host (the longest-present player; the next takes
  over when they leave). Eight players, a 64 KB document, 4 KB messages, a 60-a-second limit and 1,000 rooms.
- The relay names the service in its information document (`gameRooms`) from `BUZZ_GAME_ROOMS_URL`; the app reads
  that at runtime. With it unset there is no room button.
- **Play with a friend** on a game page opens a room (`/room/<id>?g=<game>`) if the reader has an account. The room
  screen shows the invite link, who is here, the host, and a short live chat. What is said there is not saved.
- The game joins the room: the app frames it with `creatonRoom=<id>` and bridges the room's state and messages over a
  checked `postMessage` handshake. The game calls the `CreatonGame` SDK
  ([app/public/assets/creaton-game-sdk.v1.js](../../app/public/assets/creaton-game-sdk.v1.js)) — one socket for the person,
  not a second player. The guide is [GAME-SDK.md](GAME-SDK.md) and the first co-op example is
  [examples/beacon.html](examples/beacon.html); that example is not hosted by the app yet.

Not built yet: netfox/Colyseus, a Godot reference game, hosted bundles, a content-network upload path, Moments
clips, the browser editor, wallet/crypto rails. The first read of Play takes the newest 200 project records and the
newest 1,000 play records; paging / a marker for game records comes before real scale.

---

## 11. Sources

- [S1] Spawn home page, https://www.spawn.co/ — read 2026-12-21: hero film, "30,001 online", card facts ("907
  playing", "2.7M plays", "♥ 30k", "86% loved"), rails For you / Top / New / Multiplayer, Moments, Good places to
  start, Staff picks; the "Play, Moments, Make, Friends, Activity" navigation.
- [S2] Spawn Moments, https://www.spawn.co/moments — read 2026-12-21: vertical clips with a caption, the game and
  "Play game".
- [S3] Spawn 7, https://www.spawn.co/about/spawn-7 and https://www.spawn.co/docs/spawn-7 — read 2026-12-21: shared
  memory, JavaScript and WGSL, hosting, saves, voice, late join, one character across games, agents that sign up and
  publish, Git source ownership, in-game purchases and the Creator Fund; its measured latency (about 86 ms median,
  101 ms 95th percentile, eight players, 40 ms simulated one-way delay).
- [S4] Spawn `/create` — read 2026-12-21: making a game needs an account.
- [S5] Spawn Terms of Service, https://www.spawn.co/terms-of-service — read 2026-12-21: the licence to use the
  Services is limited, personal, non-transferable and revocable, and the Services may not be reproduced, transferred,
  distributed, sold, disassembled, reverse-engineered or modified.
- [S6] Spawn, "What Spawn Is For (and What It Isn't)", https://www.spawn.co/usage — read 2026-12-21: the one rule is
  that what you make on Spawn is played on Spawn; "don't prototype here just to ship the version that works somewhere
  else".
- [S7] GitHub repository metadata and licence files, checked 2026-12-21: `colyseus/colyseus` (MIT), `heroiclabs/nakama`
  (Apache-2.0), `geckosio/geckos.io` (BSD-3-Clause), `godotengine/godot` (MIT), `4ian/GDevelop` (core MIT),
  `phaserjs/phaser` (MIT), `mrdoob/three.js` (MIT), `BabylonJS/Babylon.js` (Apache-2.0), `playcanvas/engine` (MIT),
  `lance-gg/lance` (Apache-2.0, last push May 2024), `clockworklabs/SpacetimeDB` (BSL 1.1 in its `LICENSE.txt`:
  one production instance, change licence AGPL-3.0 with a linking exception on 2031-12-17).
- [S8] Colyseus documentation, https://docs.colyseus.io/ — read 2026-12-21: rooms, state synchronisation,
  reconnection, scalability with Redis presence, and WebTransport listed among its transports.
- [S9] caniuse, WebTransport (`features-json/webtransport.json`), checked 2026-12-21: 92.14% global support.
- [S10] IETF `draft-ietf-moq-transport` revision 23, dated 2026-11-02, expires 2027-05-06
  (https://datatracker.ietf.org/doc/draft-ietf-moq-transport/), and https://moq.dev/ — read 2026-12-21: relay mesh
  for live video, audio and data, with published demos including a multiplayer Game Boy.
- [S11] crates.io, `wtransport` 0.7.2 (updated 2026-08-11), https://crates.io/crates/wtransport — checked 2026-12-21.
- [S12] This repo, [STORAGE-DELIVERY.md](STORAGE-DELIVERY.md) and [STORAGE-ERASURE.md](STORAGE-ERASURE.md): the
  operator storage network, deals, content-addressed pieces and their proofs.
- [S13] Godot 4.8-stable (release 2026-12-10); Godot docs, "High-level multiplayer", `WebSocketMultiplayerPeer`,
  `MultiplayerSynchronizer`, and "Exporting for the Web" (checked 2026-12-21): Godot 4 C# projects cannot be
  exported to the web; GDExtension on the web needs Extensions Support and cross-origin isolation.
- [S14] netfox, https://github.com/foxssake/netfox — README and release v1.49.12 (2026-11-23), MIT, Godot 4.x:
  prediction, reconciliation, rollback, interpolation; "netfox itself is protocol-agnostic" (issue #146); noray is
  for UDP/ENet.
- [S15] Colyseus docs, "Getting Started: Godot", https://docs.colyseus.io/getting-started/godot — read 2026-12-21:
  native GDExtension SDK in beta, GDScript API, desktop/iOS/Android/Web, web export needs Extensions Support; no
  Godot Mono.
- [S16] Tube, https://github.com/godot-tube/tube — README read 2026-12-21: MIT, tested on Godot 4.7.2, WebRTC
  sessions through public trackers, no server; "may not be suitable" where stability or a large user base matters.
- [S17] Webaverse, https://github.com/webaverse-studios/webaverse — GitHub metadata and README, checked 2026-12-21:
  a browser/three.js metaverse engine, last commit 2023-02-23, no licence file at the repository root.
- [S18] Metaverse Standards Forum, "Metaverse Standards Forum Introduces Sneeze, the World's First Open Metaverse
  Browser Engine", 15 June 2026, https://metaverse-standards.org/news/press-releases/metaverse-standards-forum-introduces-sneeze-the-worlds-first-open-metaverse-browser-engine/
  — read 2026-12-21: OMBI, RP1 as lead architect and maintainer, Apache-2.0, the Forum's GitHub repository;
  multi-origin scene composition, per-service WASM sandboxing, proximity discovery.
- [S19] Sneeze repository, https://github.com/MetaverseStandards/Sneeze (upstream
  https://github.com/MetaversalCorp/Sneeze) and https://omb.wiki/sneeze/ — read 2026-12-21: a C++ static library,
  a host supplies window and input, platforms (no web), ANARI/Halogen, Wasmtime, OpenXR, RMAP/Map; upstream repo
  created 2026-04-10 and commits on 2026-12-21, Forum fork last commit 2026-08-08.
- [S20] VR.org, "The Metaverse Just Got Its First Open-Source Browser Engine. Here Is Why That Matters.", 17 June
  2026, https://vr.org/articles/sneeze-open-metaverse-browser-engine-ombi-awe-2026 — read 2026-12-21.
- [S21] Godot docs, "Using the Web editor" (stable, 4.8), https://docs.godotengine.org/en/stable/tutorials/editor/using_the_web_editor.html
  — read 2026-12-21: preliminary, not recommended for production; SharedArrayBuffer and Compatibility renderer only;
  no C#/Mono, GDExtension, debugging, export or lightmap baking; project files in IndexedDB, imported/exported as
  ZIP.
- [S22] godotwebgpu, https://github.com/dwalter/godotwebgpu (branch `webgpu-4.6.2`) and its FAQ — read 2026-12-21:
  a WebGPU renderer backend forked from Godot 4.6.2, public beta May 2026, last commit 2026-05-13, Forward Mobile
  only (not Forward Clustered), browsers Chrome 113+/Safari 18+/Firefox 120+, Android/iOS mostly work in progress,
  browser support on Windows/Linux listed as TODO. No C#/.NET changes.
- [S23] Godot docs, "Renderers" / feature comparison (stable, 4.8),
  https://docs.godotengine.org/en/stable/tutorials/rendering/renderers.html — read 2026-12-21: Compatibility lacks
  compute shaders, SDFGI, SSIL, screen-space reflections, volumetric fog, TAA and FSR 2; MSAA 3D partial.
- [S24] GitHub repositories and READMEs, checked 2026-12-21: https://github.com/MavonEngine/Core (MIT, created
  2026-03-20, 54 stars, early WIP, commit 2026-12-20), https://github.com/MoneyTales/carverjs (MIT, 1.0, 21 stars,
  last commit 2026-09-02) and https://github.com/levy-street/world-of-claudecraft (MIT, created 2026-06-10, 2,375
  stars, commit 2026-12-16). World of ClaudeCraft README: server-authoritative 20 Hz deterministic sim, intent at
  20 Hz, interest-scoped snapshots, the same core in browser/server/RL, `IWorld` seam, optional non-custodial
  Solana wallet and token, cosmetic store, marketplace built but disabled pending legal sign-off.
- [S25] This repo, [CREATE-STAKING.md](CREATE-STAKING.md) section 8 and 8.1: the storage network's deals, seats,
  chunk proofs, stake and slashing; "It does not prove the file is served, or served fast"; proving fast service
  "is still not solved by anyone, here included".
- This repo: `app/src/features/project/project-record.ts` and `use-project.ts` (the project record, its posts and
  updates), `app/src/features/posts/*` (composer, kind 1, reactions), `app/src/lib/follows.ts`,
  `crates/buzz-relay/src/handlers/ingest.rs` (scope allowlist), `buzz-core/src/kind.rs` (kind registry),
  `buzz-pubsub` (Redis), and the huddle carrier described in VISION.md.
