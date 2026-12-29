# @creaton/game-client

Browser-safe client SDK for the Creaton persistent-world protocol. It replaces the protocol plumbing that used to
live inside [`gameweb`](../../gameweb/src/features/lab/OneGameWorldLab.tsx) without importing Node, React, One Game
or any farm rules.

It owns:

- verified `/worlds` and `/directory` discovery against signed manifests;
- kind-27000 session-proof and portal-consent signing over a caller-supplied Nostr signer;
- `WorldConnection`: session proof, Colyseus join, interest/event/command-result callbacks, real command envelopes,
  command ids for retries, and idempotent leave/reconnect-friendly teardown;
- `travelPortal`: target-manifest verification → export → consent/ticket → accept → optional soft import.

Gameplay, HUD state, genre interest schemas and rendering stay in the calling app. A genre world is described by the
generic `BaseWorldInfo` plus whatever fields the caller wants to interpret.

## Use

```ts
import {
  WorldConnection,
  buildPlayerSessionProof,
  discoverWorlds,
  travelPortal,
  type NostrSigner,
} from "@creaton/game-client";

const signer: NostrSigner = {
  getPublicKey: () => identity.pubkey,
  signEvent: (template) => identity.signEvent(template),
};

const discovered = await discoverWorlds(hostUrl);
const world = discovered.worlds[0]!;
const connection = new WorldConnection({
  hostUrl,
  serverId: discovered.serverId!,
  worldId: world.worldId,
  shardId: world.shardId,
  rulesetHash: world.rulesetHash,
  roomType: world.roomType,
  playerPubkey: await signer.getPublicKey(),
  signer,
});

connection.onInterest((payload) => render(payload));
connection.onEvent((event) => handleEvent(event));
await connection.connect();
connection.sendCommand("postTag", { text: "A quiet line." });
```

The caller can pass `createRoom` to inject a transport for tests, and `now`/`fetch` for deterministic clocks and HTTP.
`WorldConnection` sends `world:command` envelopes built with `@creaton/game-framework`; hosts still validate and
authorise every command, so the SDK is not a security boundary.

## Signing

`buildPlayerSessionProof({ purpose, playerPubkey, serverId, worldId?, shardId?, signer, now?, ttlSeconds? })` signs a
fresh single-use proof. `buildPortalConsentEvent(input, signer, { now? })` signs consent for one exact portal journey.
Both check that the signer's public key matches the requested player before asking it to sign, and both use the
framework's canonical templates.

## Discovery

- `checkWorldManifest(raw, { serverId?, worldId?, now? })` verifies one signed manifest and returns `{ ok, reason?,
  hash? }`.
- `verifyWorldList(list, serverId?, now?)` keeps only worlds whose manifests verify and reports invalid entries.
- `discoverWorlds(hostUrl, options?)` fetches `/worlds` with `cache: "no-store"`, verifies each manifest, and returns
  `{ serverId, worlds, invalid }`. It throws on an unreachable non-2xx host.
- `discoverDirectory(hostUrl, options?)` fetches `/directory` and verifies each host's manifests, accepting both
  direct signed manifests and `{ manifest }` wrappers.

## Travel

`travelPortal(input)` verifies the target manifest before it asks the source host to export anything, then performs
export, player consent, ticket issue, target acceptance and optional import. It returns the export id, envelope,
ticket, acceptance and an import outcome; an import refusal is reported on the outcome rather than thrown as a failed
travel. Pass `importProfile: false` to stop at the accepted ticket. `onStage` reports `export`, `ticket`, `accept` and
`import`.

## Tests

```sh
pnpm --filter @creaton/game-client check
pnpm --filter @creaton/game-client test
```

The 23 tests cover manifest verification and host binding, direct and wrapped directory entries, proof/consent
signing and signer mismatch, join proof freshness, command envelopes and ids, callbacks and removal, disconnect/cancel,
reconnect, and the full travel sequence including refusals and import outcomes.

## Boundaries

- No React, JSX, One Game, Node filesystem or farm/gallery import.
- `@colyseus/sdk` is the live room transport; the framework owns envelopes, manifests and signatures.
- One `WorldConnection` is one live room. Unexpected disconnect is reported once; create a fresh connection to
  reconnect. Discovery and manifest verification remain the caller's responsibility before connecting.
- The service is a client convenience, not a trust boundary: the host validates every proof, command, range and
  state transition.

See [FRAMEWORK_V1.md](../../docs/game-framework/FRAMEWORK_V1.md), [PROTOCOL.md](../../docs/game-framework/PROTOCOL.md)
and the two consumers: `/lab/world` and `/lab/gallery`.
