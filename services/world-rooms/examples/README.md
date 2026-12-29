# Example host configs

Run these from `services/world-rooms`. Data (snapshots + generated `server.key`) goes under `.data/`, which is
gitignored.

## Local: Plaza + Garden on one host

```sh
pnpm exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --config examples/local.json --port 4200
```

Open `http://localhost:3100/lab/world` or
`http://localhost:3100/lab/world?host=http://127.0.0.1:4200&world=garden`.

## Federation: two independent hosts, same ruleset

Start A, then B (B reads A's manifest at startup):

```sh
pnpm exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --config examples/federation/a.json --port 4210
pnpm exec tsx src/cli.ts --adapter @creaton/game-mmorpg/host-adapter --config examples/federation/b.json --port 4211
```

## Gallery: the second genre

The gallery needs no config file beyond the CLI host flags; its adapter supplies the default world and ruleset:

```sh
pnpm exec tsx src/cli.ts --adapter @creaton/game-gallery/host-adapter --port 4210
```

Open `http://localhost:3100/lab/gallery?host=http%3A%2F%2F127.0.0.1%3A4210`.

Both configs omit `ruleset`, so they use the same default ruleset and therefore the same ruleset hash. A serves
`plaza`; B serves `garden` and trusts A's manifest from
`http://127.0.0.1:4210/.well-known/creaton-worlds/plaza.json`.
A also lists B in `directoryPeerUrls`, so A's `/directory` lazily discovers B for the world lab's directory without
granting B trust for incoming portals. B learns A through its trusted source manifest.

Joins, portal acceptance, exports and imports are auth-gated. The One Game world lab signs kind-27000 session proofs
automatically. A curl/script client must create a fresh proof per request with
`createPlayerSessionProofEvent` from `@creaton/game-framework` (see
[docs/game-framework/PROTOCOL.md](../../../docs/game-framework/PROTOCOL.md#player-session-proofs-kind-27000)).

You can point the world lab at either host. The automated end-to-end proof (consent portal, ruleset mismatch refusal,
soft export/import, replay/overwrite refusal) is in `test/federation.test.ts`; it starts its own ephemeral hosts and
does not use these example data directories. See [docs/game-framework/HOSTING.md](../../../docs/game-framework/HOSTING.md).
