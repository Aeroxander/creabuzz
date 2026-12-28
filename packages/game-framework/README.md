# @creaton/game-framework

Protocol kernel for the Creaton game framework. Pure TypeScript, no transport, no network, no game content.

- **Canonical:** RFC 8785 JCS, SHA-256 domain separation.
- **Identity/signing:** Nostr secp256k1 x-only keys + BIP-340; domain-separated protocol signatures and NIP-01 offers.
- **Rulesets/manifests:** ruleset hash declaration, signed world manifest, shards/observers, operator binding,
  key-rotation records.
- **Player sessions:** single-use kind-27000 signed session proofs for joins, portal acceptance, exports and imports,
  with NIP-01 signatures, scoped tags/content, expiry and replay ids.
- **Travel/value:** player-consented portal tickets, typed soft-export envelopes with hard/IOU/reputation rejection,
  explicit import modes, value classes, command envelopes.
- **Discovery:** kind-37025 world-offer template, stale/expiry checks. Directory only, never a join credential.
- **Seams:** `AssetProvider`, `PlayerProfileSource`, `TrustProvider`, `NpcDecisionProvider`.

No claims or farm model lives here. See [PROTOCOL.md](../../docs/game-framework/PROTOCOL.md) for the exact envelope and
[THREAT_MODEL.md](../../docs/game-framework/THREAT_MODEL.md) for trust boundaries.

```sh
pnpm --filter @creaton/game-framework check
pnpm --filter @creaton/game-framework test
```

Main entry point: [`src/index.ts`](src/index.ts).
