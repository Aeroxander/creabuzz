# Play: getting ready for a real pilot

Written 2026-12-22 after the MVP on branch `game` ([MVP.md](MVP.md)). This is a checklist, not a claim that any box
below is ticked. The tests so far prove the flows against a mocked relay and a mocked room socket, and the room
service against two real Rust sockets. Nobody has yet played a room from two phones on two networks.

**Short answer to "should I test it?": yes, before inviting makers, and with two real devices not two browser tabs.**
The first test is as much about the product as the code: a developer must get from the guide to a working game
without asking us, and two players must finish a session without losing the room.

---

## 1. Three walks to do first, yourself

### A maker, without help

1. Copy [examples/beacon.html](examples/beacon.html) to an https host that allows framing (GitHub Pages or any static
   host is fine). Change the SDK address in the script tag to this app's
   `/assets/creaton-game-sdk.v1.js`. The page needs no build step.
2. Sign in, **Make a game**, use that page as the Play link. Check the game appears on Play, opens, counts a play,
   can be hearted, followed, talked about, and edited without losing team tags.
3. Open it as another person, press **Play with a friend**, send the invite to a phone. Both should see the same
   beacon charge rise, with both names in the room.

Questions the walk answers: can a maker follow [GAME-SDK.md](GAME-SDK.md) and get it working alone? Does the host
allow being framed? Does **Play with a friend** still show if `/info` has no `gameRooms` (it should not)?

### One player, from an empty room

Sign out: Play should work, a play should not be counted, and Make should lead to sign-up at the save. Sign up with
a new account and follow a maker, comment, heart. A project page for a game must still look like a project page.

### Two people, two networks

One phone on Wi-Fi, one on mobile data, different browsers if possible. One creates the room; the other opens the
link. Then, in order:

- join, see the right names and host; write in the room chat from both ends;
- change the shared document from each side (the beacon example does it with one press);
- reload the second player's tab; watch the roster;
- put one phone to sleep for a minute, wake it, and try to continue;
- let the host leave, and check that the other becomes host;
- let the last player leave and reopen the link; the room should be gone;
- try a room link that never existed, and try while the room service is stopped.

Record the device, browser, network, and result. The likely failure is step "sleep for a minute": the MVP has no
reconnect or ping of its own (section 2), so the socket may stay dead after a tab is suspended.

---

## 2. What must change before inviting makers

### Serving and configuration

- [ ] Give `buzz-game-rooms` an **https/wss** address of its own behind a reverse proxy that passes WebSocket
      upgrades and has an idle timeout longer than the room's heartbeat (see below). Set
      `BUZZ_GAME_ROOMS_LISTEN` inside and `BUZZ_GAME_ROOMS_URL=https://…` on the relay. Do not expose the bare
      `:3010` listener to the internet.
- [ ] Keep the room service at **one process** for now (rooms are in memory). If there is more than one, either
      route a room to the instance that owns it or move the room store to Redis; there is no shared store today.
- [ ] Replace the room server's `Access-Control-Allow-Origin: *` with the community app's origins, and rate-limit
      `POST /rooms` and new connections by IP and account. Today there is only a process-wide cap of 1,000 rooms.
- [ ] Set the relay's `BUZZ_GAME_ROOMS_URL` in every environment; `/info` is how the app finds rooms. The app build
      itself needs no game-rooms setting.
- [ ] Confirm the app build is the one the relay serves (`BUZZ_WEB_DIR`, `BUZZ_WEB_SPA=full`) and that `/assets/*`
      reaches `creaton-game-sdk.v1.js` and any sample page.

### Liveness, rooms that survive a phone

- [ ] Add a **heartbeat/ping** on the room socket and evict a silent connection. Today a dead phone can sit in the
      roster until TCP notices, and a proxy can close a quiet room with no message to the player.
- [ ] Add a **reconnect** path (or say plainly that a reload joined a new player) and a short grace period for a
      dropped player. Today the room screen says "The room closed. Reload to join again", and a reload is a new
      player id.
- [ ] Decide what happens when the room service restarts: today every room and its document disappear. For a
      pilot either accept it in the words on screen or keep rooms briefly (Redis / a small durable store). There are
      no saves.
- [ ] Test the above on a phone that locks its screen, and on a network switch (Wi-Fi → mobile data).

### Abuse and moderation

- [ ] Add **Report this game** on the game page and a way for an operator to unlist or remove a game; the report
      hooks that posts and projects use should carry it. Today only ordinary post reports exist.
- [ ] Tell the reader, on the game page, that a linked game is **not reviewed** before they press Play. The maker
      form should say the same before it publishes.
- [ ] Check the frame's limits are the intended ones: a play link on the app's own origin is refused; an outside
      game is sandboxed and runs on its own origin; the host is shown next to the game title. A hostile game must not
      be able to take over the app, open top-level windows, or read keys (the frame only talks through the narrow
      SDK bridge).
- [ ] Terms and privacy need to cover user-submitted links, game content, the room display names and the fact that
      room messages and documents are not stored. No crypto, token or paid play is in the MVP; keep it that way
      until counsel says otherwise.

### Maker experience

- [ ] Put [GAME-SDK.md](GAME-SDK.md) and the example on a public page (not only in the repo), with the community's
      SDK URL. Add a "make a game" link there.
- [ ] Version the SDK URL before it changes (for example `/assets/creaton-game-sdk.v1.js`); a public file at one
      address is a cache and compatibility problem when the postMessage protocol changes.
- [ ] Say clearly what a maker must host: an **https** page that allows being framed, which loads
      `…/assets/creaton-game-sdk.v1.js` and calls `CreatonGame.connect()` when in a room. Add a minimal starter page
      (beacon is one) and a "two tabs to test" note.
- [ ] Give a maker a way to see plays, hearts, comments and failures for their game — even a link to the existing
      project page first. The share text and an invite link are useful; a maker without a friend online still needs
      to try their game.

### Scale, numbers and the rest of the plan

- [ ] Play reads the newest 200 project records and 1,000 play records; add a game marker or paging before the
      community has more. "playing now" is a display count from signed play records, not the room roster; room
      presence is not counted on the card yet.
- [ ] The room limits are 8 players, 64 KB document, 4 KB message, 60 messages a second and 1,000 rooms per
      process. Check they are the numbers the pilot wants; keep them in one place and show sensible errors.
- [ ] After the pilot: content-network bundles/downloads, covers and Moments, search, a hosted sample, a Godot
      reference game and the Colyseus question. They are not needed to test the loop, but "made with Godot" cannot
      be a promise until one Godot game works through the SDK.

### Running it

- [ ] Room service: structured logs, a real health check, counts of rooms/players/messages, and alerts for errors
      or reaching a limit. The app already writes no operational record of a failed room create beyond the toast.
- [ ] Check how a deploy rolls the room service and the relay without cutting room sockets without notice.
- [ ] Have a rollback plan and a named person watching the pilot rooms. This is a small pilot; do not start with a
      public Play directory.

---

## 3. Gate for a public launch

Not "no bugs". These specific things, written down with a date and a person:

1. two people on different networks finished a room, and the screen never lied about who was here;
2. a maker who is not us published a game from the public guide and two strangers played it;
3. the room service can be rolled back or the relay restarted without leaving players on a dead screen;
4. every game link on Play has a report route and an operator can take it down;
5. the terms/privacy description matches what is kept (rooms are ephemeral, posts are signed and public);
6. there is a quota/limit for room creation and a way to answer "why did my room not open?" from the logs.

Until 1–6, think "closed pilot of 10–20 invited makers and their friends", not "open Play".

## 4. What not to do yet

- Do not add tokens, prizes, paid play or wallets. The room rules are host/client trust; there is no anti-cheat.
- Do not open a public game directory without a report button and a takedown path.
- Do not scale the room service horizontally before it has a shared room store or sticky ownership.
- Do not promise "works with Godot" before a real Godot web export has gone through the SDK; no Godot game has.

---

## Done on branch `game` since this checklist was written (2026-12-22)

- The room service's CORS is now an allowlist from `BUZZ_GAME_ROOMS_ORIGINS` (unset means no cross-origin browser
  call; `*` for a local try-out) and its integration test checks an allowed and a refused origin.
- An idle room connection is pinged every 20 seconds and dropped after 70 seconds of silence, so a quiet room is not
  cut by an ordinary proxy. The proxy example is in [DEPLOY-PLAY.md](DEPLOY-PLAY.md).
- A game page says its link is not reviewed and has **Report this game** (the ordinary report sheet, pointed at the
  project record). The Make form says links are not reviewed before they appear.
- The SDK is served at the versioned address `creaton-game-sdk.v1.js`, and the docs and example point there.
- [DEPLOY-PLAY.md](DEPLOY-PLAY.md) has the settings, a nginx example (WebSocket, timeouts, per-address request
  limits) and a systemd unit.

Still open from the list above: per-connection reconnect and a grace seat, persistence, a game takedown tool, a
public maker docs page and starter, metrics/log alerts, the real two-phone run. A proxy per-address `limit_req` is
the current rate limit for room creation; the service itself still has only its 1,000-room process cap.

- **A real local run, 2026-12-22:** a fresh Postgres test database, a real `buzz-relay` serving the app, the real
  `buzz-game-rooms` service, Redis, and the Beacon example on a local HTTPS host (self-signed). Two Chromium contexts
  each signed in with their own key set profiles, one published the game from Make a game, the other found it on
  Play and opened a room, the first joined by the invite, both frames showed each other's names, 6 + 4 presses made
  the same charge of 10 on both, chat went both ways, the host closed its tab and the other became host with the
  charge still there. No console errors. The run caught one real bug — a cross-origin game iframe was refused by the
  relay's COEP until the iframe got the `credentialless` attribute — now fixed in both game frames.
