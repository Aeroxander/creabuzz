# Play builder SDK

> Match responses can carry host-share attribution. The frame passes `creatonMatchKey`, `creatonMatchHostPayout`,
> `creatonMatchHostShareBps` and `creatonMatchAttestation`; `connectMatch()` exposes them as `connection.attribution`
> (`{ matchKey, host, hostShareBps, attestation }`), ready for `itemBuyCalls({ attribution })`.

> Agent fast path: `/llms.txt` in the app is a compact start-to-finish guide (package, SDK, items, hosting).

The Play package contract is engine-agnostic, and the app starts an authoritative match by loading a game with three
query parameters:

- `creatonMatchEndpoint` — the match host base URL (`https://…` in production, loopback for local dev)
- `creatonMatchRoom` — the Colyseus room id created for this lobby
- `creatonMatchTicket` — a short-lived Ed25519 ticket bound to that match, room and player

`@creaton/play-sdk` turns those into a connected room, so a game does not have to handle ticket headers, Colyseus
connection setup or building failures.

## Install or load

The source package is `packages/play-sdk` (`@creaton/play-sdk`, `workspace:*` in this repo). Vite/TypeScript games can
import it directly:

```ts
import { connectMatch, type MatchConnection } from "@creaton/play-sdk";
```

Games without a bundler can load the generated script, served by the app at `/assets/creaton-play-sdk.v1.js`:

```html
<script src="https://<your-play-app>/assets/creaton-play-sdk.v1.js"></script>
<script type="module">
  const match = await CreatonPlay.connectMatch();
</script>
```

The bundle includes the Colyseus 0.18 browser SDK. Build it with `just play-sdk-build` (it writes both `dist/` and
`app/public/assets/creaton-play-sdk.v1.js`); test with `just play-sdk-test`.

## Use it

```ts
import { connectMatch } from "@creaton/play-sdk";

const match = await connectMatch();      // reads the three query parameters from the game frame
match.onStateChange((state) => {
  // state is the Colyseus state your server defines; render it
});
match.onMessage("chat", (message) => { /* ... */ });
match.send("move", { x: 0, z: 1 });      // returns false if the socket is not open
// On purpose: match.leave()
```

`connectMatch()` throws a readable error when the link is missing its details or the host refuses the ticket; show
that to the player with a way back to the room. The connection exposes:

| member | meaning |
| --- | --- |
| `room` | the underlying Colyseus room (`onError`, `onLeave`, schema, etc.) |
| `sessionId` | this player's room session id |
| `state` | last received state (getter) |
| `onStateChange(listener)` | state snapshots, including the initial sync |
| `onMessage(type, listener)` | server message types you send with `this.onMessage` |
| `send(type, data?)` | send a message; returns false when the socket is not open |
| `leave()` | leave on purpose |

For local development, pass explicit values instead of a URL:
`connectMatch({ endpoint: "http://127.0.0.1:3110", roomId, ticket })`. The ticket is sensitive while valid — do not log
it or put it in analytics. It expires after two hours and is only accepted by the host for the bound match and room.

## Server side

A package needs `game.json` with a `server` block and a server entry exporting its Colyseus room class as `room` or
the default export:

```json
{
  "format": 1,
  "name": "My Game",
  "entry": "client/index.html",
  "server": { "entry": "server/index.js", "room": "my_room", "tickRate": 20, "maxPlayers": 8 }
}
```

The host wraps the room: static `onAuth` verifies the ticket, and the join gate checks that the ticket's `matchKey` and
`roomId` match this room and that `maxPlayers` is respected. The package should **not** implement ticket auth itself.
The host sets `client.auth = { name, ... }` before `onJoin`, so read the display name from there (fall back to
`options.name` for standalone tests). Export the room class:

```ts
import { Room } from "@colyseus/core";
export class MyRoom extends Room { /* ... */ }
export const room = MyRoom;
```

No extra npm packages are installed for a game: `@colyseus/core`, `@colyseus/schema` and `@colyseus/ws-transport` are
provided by the host. Bundle everything else into `client/` and `server/`.

## Starter: Babylon.js

[starters/babylon-multiplayer](../starters/babylon-multiplayer/README.md) is a small **Orb Collect** game that uses
this SDK and Babylon.js: join, WASD movement, server-owned orbs/scores, leaders, two-player tested. It builds
`dist/babylon-starter.zip`, uploads in **Make a game**, and is the best file to fork when adding a casual multiplayer
game. `games/arena-fps` is the advanced reference for prediction, lag compensation, reconnection and a first-person
client.

## Items

The companion [item SDK](game-items.md#reading-items-in-a-game-builder-item-sdk) (`@creaton/play-items-sdk`, served at
`/assets/creaton-items-sdk.v1.js`) reads which items the player's passkey account or wallet owns and exposes the exact
`buy` call. The app's item shelf handles purchases.

## Notes and limits

- Match connectivity is separate from the item SDK; an authoritative game can load both scripts.
- Shared-document lobby games still use the existing `creaton-game-sdk.v1.js` bridge (`CreatonGame`); authoritative
  games use `connectMatch()`.
- The SDK does not send analytics or store the ticket. Reconnection/retry UX is the game's responsibility; the room
  and its `onLeave`/`onError` hooks are exposed for it.
- The starter is 20 Hz state sync. If your game needs immediate movement, use prediction/reconciliation as Arena does;
  the host/ticket contract is identical.
