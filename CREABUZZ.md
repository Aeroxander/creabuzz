# creabuzz

Creator-focused social app built on a **Nostr data plane** (this fork of [block/buzz](https://github.com/block/buzz)) with an **EVM-native identity layer** — "a better Farcaster" without a new wire protocol.

- [docs/protocol-strategy.md](docs/protocol-strategy.md) — protocol decision (Nostr vs atproto vs EVM hybrid), key-management design, gasless onboarding, compatibility analysis, roadmap.

## What changes vs upstream

- `crates/buzz-evm-auth` — SIWE (EIP-4361) login + EIP-712 `NostrSigner` attestation verification, offline `ecrecover`. Plus an RPC-backed `RpcSignatureVerifier` (`rpc` feature) for smart-account signatures via EIP-1271 and EIP-6492 (ZeroDev Kernel target).
- `crates/buzz-relay/src/api/evm_auth.rs` + `crates/buzz-db/src/evm_identities.rs` + `migrations/0027_evm_identities.sql` + `migrations/0028_evm_revocation.sql` — SIWE auto-provisioning (`GET /auth/siwe/nonce`, `POST /auth/siwe/register`, `POST /auth/siwe/revoke`) plus soft revocation and optional kind-40002 attestation enforcement; feature-gated on `BUZZ_EVM_AUTH`.
- **Clients = upstream's.** We adopt upstream's Tauri 2 desktop app (`desktop/`) and Flutter mobile app (`mobile/`) as-is, and port the SIWE onboarding flow into them instead of maintaining a separate client. The desktop app signs SIWE via a ZeroDev Kernel smart account (EIP-7702, owner EOA key in the OS keyring); see `desktop/src-tauri/src/commands/siwe.rs` and `desktop/src/shared/api/siwe.ts`. An earlier Expo Router + Tamagui universal client (`app/`) was built as a prototype and abandoned; it remains in the pre-`sync/siwe-rebase` history on `origin/main`.

- **Sealed (paid) posts** (`pin-encrypt`, milestones 1 to 4): `crates/buzz-sealed` (vendored Seal IBE crypto, buyer/key-server protocol, `share` for pairing-free unlocks, `evm` for EIP-2537 encodings), `crates/buzz-sealed-client` (publish, buy, unlock and the `OperatorBond` registry, shared by CLI and desktop), `crates/creabuzz-key-server` (Seal key server with the Sui checks replaced by EVM signature + `hasAccess` checks, rate limits, `/v1/fetch_share`, `probe`), kind 30201 in `buzz-core` (`sealed_content.rs`, with `ks` key server hints), `contracts/` (`CreabuzzPaywall`, `OperatorBond` with the early-release fraud proof, `BLS12381`), `buzz sealed publish|list|buy|grant|status|unlock|operators|report` in the CLI, the Pulse "Paid" tab on desktop (`desktop/src/features/sealed`, `commands/sealed.rs`) and mobile (`mobile/lib/shared/sealed`, `features/pulse/sealed_*`). Operator runbook: `docs/sealed-operators.md`. Design: t-of-n key servers run by storage operators; no creator online at purchase, no single party able to decrypt.

Everything is feature-flagged (`BUZZ_EVM_AUTH`) so the relay stays stock-compatible with upstream.

## Working with upstream

```bash
git fetch upstream
git merge upstream/main        # or rebase; expect conflicts in CREABUZZ.md / README fork notes
```

The fork stays close to `upstream/main`: relay-side SIWE work is rebased forward on each sync (migration numbers may need renumbering against new upstream migrations).

## Phase plan

0. Repo consolidation → 1. relay baseline → 2. `buzz-evm-auth` + SIWE auto-provisioning (done) → 3. sync to upstream `main`, adopt upstream clients (done) → 4. SIWE onboarding in the Tauri desktop client (done) → 5. deploy relay → 6. payments/bridges.
