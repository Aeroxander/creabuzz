# CreatonGame: a room for your game

Status: works on branch `game` (2026-12-22). The address is versioned: `/assets/creaton-game-sdk.v1.js` is the
current protocol (the file's `protocol` is 1). The SDK is
[app/public/assets/creaton-game-sdk.v1.js](../../app/public/assets/creaton-game-sdk.v1.js); the room service is
[crates/buzz-game-rooms](../../crates/buzz-game-rooms).

When somebody presses **Play with a friend** on a game page, the room screen puts the game in its frame and opens a
room. The app owns one connection for that person (so they are one player, not two) and the game gets the room
through `window.postMessage`, with a small library on the game's side. The game opens no socket and sees no key.

## Use it

Load the SDK from the community's app origin and start only when the game is actually in a room:

```html
<script src="https://your-community.example/assets/creaton-game-sdk.v1.js"></script>
<script>
  if (CreatonGame.inRoom) {
    CreatonGame.connect().then((state) => {
      // state: { room, you, host, players, seq, doc }
      draw(state.doc.charge ?? 0, state.players);
    }).catch((error) => {
      // The room did not answer; the game still works on its own.
      console.warn(error.message);
    });

    CreatonGame.onState((state) => draw(state.doc.charge ?? 0, state.players));
    CreatonGame.onMessage(({ from, data }) => showDistantPulse(from, data));

    document.querySelector("#add").addEventListener("click", () => {
      const charge = Number(CreatonGame.doc.charge ?? 0);
      CreatonGame.set("charge", charge + 1);
      CreatonGame.send({ kind: "pulse" });
    });
  }
</script>
```

`CreatonGame.inRoom` is true only when the game is framed by a Creaton room (the app adds `creatonRoom=<id>` to
the game address). In an ordinary Play it is false; the game is then a single-player game and the SDK does nothing.

## Hosting the game page

The game page must be served over **https** and must **allow being framed** (no `X-Frame-Options: DENY`, no
`Content-Security-Policy: frame-ancestors` that leaves this app out). Nothing else is needed: no CORS header, no
COOP/COEP/CORP header. The app frames every game with the HTML `credentialless` attribute, which lets an ordinary
cross-origin page load inside the app's cross-origin-isolated shell. A site that refuses to be framed still cannot be
played in the game page; use a host that permits it.

## What it gives you

| Call | What it does |
|---|---|
| `await CreatonGame.connect(timeoutMs?)` | Resolves with the first state. Rejects if the room does not answer (default 4 s). |
| `CreatonGame.state` | `{ room, you, host, players, seq, doc }` as of now. |
| `CreatonGame.doc` | The shared JSON object. Read it when you draw. |
| `CreatonGame.players` | `[{ id, name }]`, in the order they joined. `name` may be null. |
| `CreatonGame.you`, `.host`, `.seq` | Your player id, the host's id (the longest-present player), the document's sequence. |
| `CreatonGame.set(key, value)` or `.set({ charge: 3 })` | Write one or more keys. The newest write to a key wins. |
| `CreatonGame.remove(key, …)` | Delete keys from the document. |
| `CreatonGame.send(data)` | Send a JSON message to the other players. It is not stored and does not come back to the sender. |
| `CreatonGame.onState(fn)` | Call `fn(state)` on every change; called at once with the current state. Returns an unsubscribe function. |
| `CreatonGame.onMessage(fn)` | Call `fn({ from, data })` for each message. Returns an unsubscribe function. |
| `CreatonGame.connected` | Whether the first state has arrived. |

`set` does not change `CreatonGame.doc` on your side straight away. The app sends it to the room and the new document
comes back as the next state (usually a few milliseconds later); draw from `onState`.

The limits of one room: **8 players**, a **64 KB document**, **4 KB messages**, **60 messages a second** from one
player. A write that would take the document past its bound is refused with an error and the document is unchanged.

## The rules the room keeps, and the ones it does not

- The room server orders document writes and gives each a `seq`; it stores the latest value of each key. It does
  **not** understand the game and never runs game code.
- The host is the longest-present player. When they leave, the next player is host and a presence update says so.
  A game that has one authority can make the host decide rules; a co-op game can let anyone write and agree.
- A player can send whatever they like. This is for co-op among people who chose to play together; do not put
  money, a prize or a ranking that matters on what the room says. There is no anti-cheat.
- Messages are relayed to the people in the room at that moment and are never kept. A reload joins a new player; the
  old one goes when its socket closes. The room ends when its last player leaves.

## A small complete game

[examples/beacon.html](examples/beacon.html) is a two-player co-op page: each press adds to a shared charge, and at
20 the beacon is lit. Copy it onto any https host, then add that address as a game's Play link. It loads the SDK from
the community's own origin; change that one URL in the script tag to your community's address.

## Try the whole stack locally

```bash
# terminal 1: the room service. Give the app's real origin (the dev server's origin here).
BUZZ_GAME_ROOMS_LISTEN=127.0.0.1:3010 \
BUZZ_GAME_ROOMS_ORIGINS=http://127.0.0.1:5174 \
  cargo run -p buzz-game-rooms
# terminal 2: the relay, with rooms advertised in its information document
BUZZ_GAME_ROOMS_URL=http://127.0.0.1:3010 just relay
```

The app's **Play with a friend** button appears when `/info` carries `gameRooms`. A game page whose Play link points
at a host you control then opens in the room; that page loads the SDK and calls `connect()`.

## What the app does under the hood

These are the messages a game SDK sees; a maker writing another client needs only this table.

| Direction | Message |
|---|---|
| game → app | `{ source: "creaton-game", type: "ready" }` |
| game → app | `{ source: "creaton-game", type: "set", values: {…}, delete: ["key"] }` |
| game → app | `{ source: "creaton-game", type: "msg", data: <any JSON> }` |
| app → game | `{ source: "creaton-room", type: "state", room, you, host, players, seq, doc }` |
| app → game | `{ source: "creaton-room", type: "msg", from, data }` |

Both sides check the other window and the game's origin before accepting a message. The app adds
`creatonRoom=<room id>` to the game's address when it frames a room. The room's own socket protocol (welcome,
presence, doc, msg, hello) is in [crates/buzz-game-rooms/src/lib.rs](../../crates/buzz-game-rooms/src/lib.rs) and is
tested with two real sockets in `crates/buzz-game-rooms/tests/room_ws.rs`.
