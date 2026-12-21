# Play — MVP scope and evidence

Status: **the MVP is built on branch `game`** (2026-12-22). This is the line between "the loop works" and
"the rest of the plan". The plan is [PLAY.md](PLAY.md); the game SDK is [GAME-SDK.md](GAME-SDK.md).

## What the MVP does

1. **Find a game.** Open **Play**. There is a featured game, Hot / Top / New / Following, two-column cards with
   drawn covers, who is playing now, plays and hearts. An empty server says so and offers Make a game.
2. **Play a linked game.** A game page puts the maker's https link in a sandboxed frame, counts a play (one per
   sitting, with a heartbeat while it is open), heart it, follow its maker, read how to play, and talk about it
   through the project's ordinary posts and composer. Same-origin links are refused.
3. **Make a game.** `/make` publishes a project record with a `game` block (name, line, link, topics, solo or
   multiplayer, colour, mark, controls). A founder can edit it later without losing the team or other record tags.
4. **Play with a friend.** On a game page, **Play with a friend** opens a room and goes to its invite screen: link
   to copy, who is here, the host, and live chat. The game in the frame gets the room through the `CreatonGame` SDK:
   a shared JSON document, presence, host (longest-present player) and messages. The app owns the one connection
   per person; the game opens no socket.
5. **The social layer is still there.** A game is an ordinary project: team, posts, followers, hearts, profile
   and the project page all still apply. The game-play count is a new kind (47011); hearts are kind 7 reactions on
   the project's `a` address; comments are kind 1 posts with the project's `a` tag.

## How to try it

```bash
# 1. The room service (in memory, its own process)
BUZZ_GAME_ROOMS_LISTEN=127.0.0.1:3010 cargo run -p buzz-game-rooms

# 2. The relay, naming the room service in /info (also run the app as usual)
BUZZ_GAME_ROOMS_URL=http://127.0.0.1:3010 just relay
```

Then open Play, make a game whose Play link is any https page that includes the CreatonGame SDK
([GAME-SDK.md](GAME-SDK.md) and [examples/beacon.html](examples/beacon.html)), and press **Play with a friend**.
The room screen shows the game in its frame; that page's SDK sees the shared document and messages. The room
button only exists when `/info` names a room service.

## Evidence

| What | Checked by |
|---|---|
| Game block parse, URL rules, plays, hearts, templates | 10 tests in `packages/creaton-core/src/project/game.test.mjs` |
| Play order, counts, make/edit records | `play-sort.test.ts` and `make-record.test.ts` (11 tests) |
| The whole Play → game → heart → follow → Talk → Make a game loop in a browser | `app/tests/e2e/games.spec.ts` (4 tests, including axe and no sideways scroll) |
| Room open + invite + presence + chat | `app/tests/e2e/rooms.spec.ts` |
| The game joins the room through the SDK (document change, message both ways) | `app/tests/e2e/rooms.spec.ts` |
| Room service: host handoff, document order, late join, bounds, two real sockets | 5 Rust tests in `crates/buzz-game-rooms` |
| The rest of the client | 2,137 app tests, app check, production build (entry chunk 394 KiB) |
| Relay still builds and its NIP-11 tests pass | `cargo check -p buzz-relay`, 22 NIP-11 tests |

The browser tests use a mocked relay and a mocked room socket. The real room service is covered by the Rust
socket test; a two-phone, two-network run is still to do.

## Deliberately after the MVP

- **Content-network hosting**, uploaded bundles and a hosted cover/moment. The MVP takes a maker's own https link;
  the card is drawn from colour and mark.
- **Moments** (screenshots/clips), search, paging past the newest 200 projects / 1,000 play records.
- **Godot/netfox and the Colyseus bake-off**, a browser Godot editor path, voice in rooms, saves and reconnection.
  The rooms here are in-memory, end when empty, and do not reconnect a dropped player.
- **Wallet/crypto rails**, a creator fund, tokens or prizes. Nothing in the MVP is worth cheating for.
- **Moderation beyond the inherited project tools**: the game page does not add its own report button yet;
  reports on posts and projects still apply. A link is not reviewed before it is shown.
- **A hosted first-party demo.** The example is a file to copy, not a game the app serves.

## Known limits in the MVP

- The first Play read is the newest 200 project records and 1,000 play records; play counts are a bounded
  display count and a client can inflate them.
- A room is a random link: anyone with it can join; identities in a room are display names, not verified pubkeys.
- Chat messages, room document and the room itself are not kept after the last player leaves; there are no saves.
- The game can send any value and the host runs no server-side rules; this is co-op trust, not anti-cheat.
