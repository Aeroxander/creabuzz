# Third-party code in contracts/pq

WARNING: everything here is unaudited and meant for test networks only. GRIFT's own README says so, and so does ours.
Creaton uses it on its own local and test chains. It is not offered on a network that holds real money.

This folder holds, byte for byte, the contracts of three MIT-licensed projects. "Byte for byte" is checked, not claimed:
`vendor/SOURCES.sha256` holds the SHA-256 of every copied file, and `scripts/pq-pins-check.mjs` (run by the core test
`packages/creaton-core/src/pq/pins-fresh.test.mjs`) fails when a byte differs, when a file is added to `src/`, `vendor/`
or `licenses/`, or when the built code is not the code GRIFT's tools accept.

## What was copied

### GRIFT PQ accounts (`src/`, `pins.json`)

- Repository: <https://github.com/keycho/grift-pq-accounts>, commit `81349a4a3ad3e3f4b13208078e6c72cf8cd8ab93`.
- Licence: MIT, "Copyright (c) 2026 GRIFT contributors" (`licenses/GRIFT-LICENSE`, the repository's `LICENSE`).
- Copied unchanged: `contracts/IMLDSA65Verifier.sol`, `contracts/PQAccount.sol`, `contracts/PQAccountFactory.sol` and
  `contracts/PQKeyRegistry.sol` (to `src/`), and `src/data/pins.json` (to `pins.json`). Their comments that name paths of
  their own repository (`docs/pq-accounts/SPEC.md`, `vendor/ethdilithium`, `js/pqaccount/mldsa.js`) are kept: here the
  specification is GRIFT's `docs/SPEC.md`, the ETHDILITHIUM copy is `vendor/ethdilithium`, and the key expansion is
  `packages/creaton-core/src/pq/mldsa.ts`.
- NOT copied: `contracts/TestToken.sol`, GRIFT's valueless test token. The account is token-agnostic (a grant names the
  token), and Creaton's accounts hold the pot's play dollar (`contracts/pot/src/PlayDollar.sol`), so a second token
  would be dead weight. The tests use the pot's own token.
- Changed: nothing. No line of any of these files was edited.

### ZKNOX ML-DSA-65 verifier (`vendor/ethdilithium/`)

- Repository: <https://github.com/ZKNoxHQ/ETHDILITHIUM>, commit `ec2f7e61c1f130da920994ff344a7d5c14a79469`.
- Licence: MIT, "Copyright (c) 2025 ZKNoxHQ" (`vendor/ethdilithium/LICENSE`).
- Copied unchanged: the eleven `src/ZKNOX_*.sol` files the verifier `ZKNOX_dilithium65` reaches, the Keccak-f[1600]
  helper's runtime `test/f1600_170.hex`, and `script/DeployF1600Helper.s.sol` (kept for reference, never built).
  The files the verifier does not reach (other key sizes, `sstore2`) were left out.
- Changed: nothing.

### InterfaceVerifier (`vendor/ethdilithium/InterfaceVerifier/`)

- Repository: <https://github.com/ZKNoxHQ/InterfaceVerifier>, commit `5ec0596c7fad2fcdde8bdb2dd50565858c84007c` (the
  commit ETHDILITHIUM's submodule names).
- Licence: MIT (`vendor/ethdilithium/InterfaceVerifier/LICENSE`, "Copyright (c) 2026 ZKNoxHQ").
- Copied unchanged: `src/IVerifier.sol`, placed at `vendor/ethdilithium/InterfaceVerifier/IVerifier.sol`, the path
  GRIFT's build had it at.

## The layout is part of the proof

The compiler writes a hash of each contract's metadata (its sources by path, its settings and its remappings) at the end
of the contract's code, so the code hash GRIFT lists in `pins.json` is only reproduced with the same paths and settings:
`src/*.sol`, `vendor/ethdilithium/src/*.sol`, `vendor/ethdilithium/InterfaceVerifier/IVerifier.sol`, solc 0.8.30, via IR,
1,000,000 optimizer runs, EVM version cancun, IPFS metadata hash, and these remappings:

    InterfaceVerifier/=vendor/ethdilithium/InterfaceVerifier/
    ethdilithium/=vendor/ethdilithium/src/
    forge-std/=../citycommits/lib/forge-std/src/

(the last one is a path that does not exist here: GRIFT's build had it, nothing of it is built, and it is part of the
metadata, so it is kept). `foundry.toml` has them in its `pin` profile.

## Copies and ports in `packages/creaton-core/src/pq`

- `reference/model.js`: GRIFT's `src/model.js` (same repository and commit as above, MIT, "Copyright (c) 2026 GRIFT
  contributors"), copied with a licence header on top and no other change. It is a test-only reference: `pay-rules.test.mjs`
  checks Creaton's payment rules against it over a few thousand generated cases. Nothing in the product imports it.
  The SHA-256 of GRIFT's file is `4fe2cb51718aafe5b5f97715ebc8c90fb735cac5a72f63bf8e6f417c1336ac09`, and the test fails when
  the rest of the copy differs.
- `mldsa.ts`, `protocol.ts`, `authorization.ts` and `hex.ts` are ports (rewritten in TypeScript on `@noble/post-quantum`
  0.7.1, MIT) of GRIFT's `src/mldsa.js`, `src/protocol.js` and the `authorize` and `checkAuthorization` of `src/client.js`.
- `abis.generated.ts` and `pins.generated.ts` are made from the build of this folder and from `pins.json` by
  `scripts/pq-app-abi.mjs`; the second carries GRIFT's licence line in its header.

## Libraries the ported code depends on

The ports above run on `@noble/post-quantum` **0.7.1** (MIT, "Copyright (c) 2024 Paul Miller"), pinned exactly in
`packages/creaton-core/package.json`. It brings `@noble/hashes` **2.4.0** (MIT, the same author), `@noble/curves` 2.4.0 and
`@noble/ciphers` 2.4.0, which `pnpm-lock.yaml` resolves for it. They are installed, not copied: their licence files travel with
the packages. The ML-DSA-65 key expansion, signing and checking in the browser, in the agent's program and in the contract
tests are this library's; the contracts' own verifier is ZKNOX's, and the core tests check the two against each other.

## The stand-in used by the browser specs: ours

`web/tests/helpers/pq-table.ts`, `fake-pq-chain.ts`, `pq-stand-in-code.ts` and `pq-stand-in-checker.ts` are Creaton's own and copy
nothing of GRIFT's contracts. They are a plain table that answers the wallet's reads and checks every signed call with the shared
core code. The code it serves is a made-up marker, never the contracts' code, and it is accepted only by a build made for the
specs (`CREATON_E2E_PQ_STAND_IN_CHECKER=1`): the real build always checks against `pins.json`.

## GRIFT's signer and MCP tools: not copied

GRIFT's `pq-account-signer` and `pq-account-mcp` (in the same repository and commit, MIT, "Copyright (c) 2026 GRIFT
contributors") are **not** copied or depended on. The agent's side is `scripts/pq-agent.mjs`, written for Creaton on the
shared package above: the founder's page needs the same protocol code, their tools bring in `viem`, the MCP SDK and `zod` and
default to their own test network, and the refusal words and the request to the founder are Creaton's. What the program
guards (one payment at a time, the node's clock against this computer's, the pinned code checked before anything is signed)
follows their `docs/AGENTS.md` and `src/signer.js`, which were read as the reference. No code of theirs is in the program.
See `docs/next-version/PQ-AGENT-SETUP.md`.

## Files of ours that are not copies

`scripts/pq-agent*.mjs`, `scripts/pq-loop*` and `scripts/chain-rpc.mjs` (outside this folder), `web/src/features/pq/` and
`web/tests/e2e/pq-*.spec.ts` (the page's card and its browser specs), `foundry.toml`, `script/` (the deploy script and `PqPins.sol`), `test/` (Foundry tests, `test/helpers/sign.mjs`,
`test/fixtures/pins-bad-*.json`, which are `pins.json` with one value changed so that the tests can show the deploy
script refuses it), `README.md`, and this note.

## How the code hashes match

See `README.md`, "Does the build match GRIFT's published code?". What the product does with all of this is in
`docs/next-version/PQ-AGENT-WALLET.md`.
