# contracts/pq: the agent wallet's contracts

WARNING: unaudited, and for test networks only. These are GRIFT's post-quantum account contracts
(<https://github.com/keycho/grift-pq-accounts>, MIT), which say about themselves that they are unaudited and deployed on
a test network only. Creaton deploys its own copy on its own local and test chains and never on a network that holds
real money. Read `THIRD-PARTY.md` for what was copied, from where and under which licence.

What it gives a project's founder: an AI agent's wallet that can pay only inside a grant the founder signed (who it may
pay, the most per payment, the most in all, until when), enforced on chain; the founder can take a grant back, take all
of them back, take the money out, or recover the wallet, and no classical (ECDSA) key can spend from, change or recover
it. That is the whole claim: the chain underneath is an ordinary chain, so this is not "a quantum-safe Creaton".
What the product does with it is in `docs/next-version/PQ-AGENT-WALLET.md`.

## What is in the folder

| Path | What |
| --- | --- |
| `src/` | GRIFT's four contracts, unchanged: the account (`PQAccount`), the factory, the key registry, the verifier's interface |
| `vendor/ethdilithium/` | the ML-DSA-65 verifier (`ZKNOX_dilithium65`) and what it imports, the Keccak-f[1600] helper's runtime, the interface file, all unchanged, with their licences and `COMMITS.md` |
| `vendor/SOURCES.sha256` | SHA-256 of every copied file |
| `pins.json` | the code hashes GRIFT's tools accept, unchanged |
| `script/DeployPq.s.sol` | deploys the helper, the verifier, the registry and the factory (which makes the account implementation) |
| `script/PqPins.sol` | checks deployed code against `pins.json` (used by the script and the tests) |
| `test/` | the Foundry tests; `test/helpers/sign.mjs` signs through the shared core code |
| `foundry.toml` | two profiles: `default` for tests and the script, `pin` for the build that must match GRIFT's |

The token is not part of this folder: an account is token-agnostic (a grant names the token) and holds the pot's play
dollar (`contracts/pot/src/PlayDollar.sol`). GRIFT's `TestToken.sol` was left out.

## Does the build match GRIFT's published code?

Yes, exactly, for all four contracts that GRIFT lists. Two checks, done once by hand and then by
`scripts/pq-pins-check.mjs` every time:

1. **Metadata.** GRIFT's contracts are source-verified on Sourcify (chain 46630). I fetched their metadata with
   `https://sourcify.dev/server/v2/contract/46630/<address>?fields=metadata` for the implementation
   (`0x5740ff9fCB7F3B5C093321D379C105a997216C91`), the registry (`0x8c5a75b29c88145260e836d6ff120fbe989e93ac`), the verifier
   (`0xf492c54600637d7039676141699011237e59061b`) and the factory (`0x34f851113eedfd741103ed0b873faa00ec3de5ca`) and compared each
   with the `rawMetadata` of the artifact in `out-pin`. They are equal, key for key (compiler `0.8.30+commit.73712a01`,
   `viaIR`, 1,000,000 runs, `cancun`, IPFS metadata hash, the three remappings, every source's Keccak-256 and the ABI and
   NatSpec output). Equal metadata means an equal IPFS hash at the end of the code, and so equal code. The helper has no
   Sourcify entry (it is raw bytecode, not compiled Solidity).
2. **Code hashes.** The runtime code of each artifact, with its immutable slots zeroed, hashes to the `maskedCodeHash` in
   `pins.json`, has the listed number of bytes (implementation 15,070, factory 1,605, verifier 21,638, registry 6,240) and
   the listed immutable slots. The helper's runtime (`vendor/ethdilithium/test/f1600_170.hex`, 21,622 bytes) hashes to
   `f1600CodeHash` (`0x4afb4435...817b`).

Why the folder layout is fixed: the metadata names every source by path and lists the remappings, so the hash only
comes out the same with the same paths and the same three remappings (`foundry.toml`, profile `pin`). Nothing had to be
changed to compile: no line of any copied file differs from its original.

Run it: `node scripts/pq-pins-check.mjs` (builds the `pin` profile into a throwaway folder and checks it), or
`node scripts/pq-pins-check.mjs --build-to contracts/pq/out-pin` (the folder the deploy script reads). The core test
`packages/creaton-core/src/pq/pins-fresh.test.mjs` runs it and then breaks things on copies to show it notices.

solc 0.8.30 is not in forge's default install here: `SVM_HOME=$HOME/.local/share/svm scripts/ensure-solc.sh 0.8.30`
installs it (after checking its SHA-256).

## Tests

    cd contracts/pq
    node ../../scripts/pq-pins-check.mjs --build-to out-pin   # the deploy-script tests read this build
    forge test

A test run that names one file or one test (`--match-path`, `--match-test`, `--match-contract`) builds only what that test
imports. The pot's play dollar needs compiler 0.8.37 and is built by `test/play/PlayDollarBuild.sol`, which no test
imports, so run `forge build` once (or a plain `forge test`) before a filtered run; without it the tests stop in `setUp` with
a sentence that says so. The ten `DeployPq.t.sol` tests also need `out-pin` (the first line above).

| File | Covers |
| --- | --- |
| `Registry.t.sol` | the registry derives the hash and the expanded key the core code derives (byte for byte, fixed seed); wrong length and all-zero keys are refused; a helper with other code is refused |
| `Factory.t.sol` | the address is `addressOf` and the CREATE2 rule; creating twice fails; both keys must be registered; the recovery delay is 60 seconds to 90 days |
| `GrantPay.t.sol` | a grant and a payment inside it; refused: a recipient outside the list, above the per-payment cap, above the total over several payments, before the start, after the end, after the signer's deadline, a replayed signature, another account's, chain's, epoch's or nonce's signature, the wrong key or role |
| `OwnerActions.t.sol` | revoke, revokeAll, rekeyGrant (keeps what was spent and the nonce), rotateOwner, withdraw (no cap); only an owner signature changes any of it |
| `Recovery.t.sol` | the recovery key starts it; it cannot finish before its delay; the owner can cancel; anyone finishes it after the delay, which raises the epoch and kills every grant; scheduling and finalizing a new recovery key |
| `PlayDollar.t.sol` | the account holds the pot's play dollar; pay and withdraw move exactly the amount; a token that takes a fee or answers false is refused |
| `Parity.t.sol` | the bytes each role signs, as the account reports them, equal what the core code builds, for every kind of message |
| `Size.t.sol` | every runtime is under 24,576 bytes and has the size GRIFT lists |
| `Gas.t.sol` | the gas of register, create, grant, pay and revoke, printed (generous ceilings) |
| `DeployPq.t.sol` | the deploy script deploys only pinned code, writes its record, and refuses a missing pin build, the default build, a wrong hash, a wrong immutable slot, a wrong size, a wrong helper and any chain that is not a test chain |

The tests use the real verifier, registry and helper, deployed in the order the deploy script uses. Signatures come from
`test/helpers/sign.mjs` through `vm.ffi`, which needs `node` on the PATH and uses
`packages/creaton-core/src/pq`: so the contracts and the code the browser and the agent run are tested against each other.

## The page's browser specs

The founder's card on the project page is tested in a browser against a **stand-in** for these contracts, not against the contracts
themselves (the contracts are tested above and by the loop). The stand-in answers the card's reads from a table and checks the
ML-DSA signature of every grant, revoke, withdraw, pay and recovery call the page sends, with the same shared code the contracts are
tested against, so a page that signs the wrong thing fails. It serves a made-up marker as the contracts' code and is accepted only
by a build made for the specs: the real build checks against `pins.json`.

    . ./bin/activate-hermit
    export PW_CHROMIUM_PATH=/opt/pw-browsers/chromium        # a Chromium for Playwright
    bash scripts/web-pot-mock-e2e.sh                          # three builds, one after another
    ONLY=pot SPEC=tests/e2e/pq-grant.spec.ts bash scripts/web-pot-mock-e2e.sh   # one build, one spec

The script builds the web app three ways and runs the specs against each: `pot` (the pot and the agent wallet's network, the specs
`pq-*.spec.ts` run here), `potnopq` (the pot with no agent wallet network: `pq-nothing` shows the card and its code are not there)
and `plain` (no pot: the same). `ONLY=pot|potnopq|plain` runs one; `SKIP_BUILD=1` reuses the last build in `POT_WORK`. The stand-in's
own test is `node --experimental-strip-types --test web/tests/helpers/fake-pq-chain.test.mjs` (also in `pnpm test` of `web`).

| Spec | Covers |
| --- | --- |
| `pq-nothing` | who sees nothing: a build with no network (no text, no request for the card's code), another account, the founder whose wallet shows another account, a project run by two signers (one sentence) |
| `pq-create` | the test-only notice, Create off until "I saved this file" is ticked, the recovery file kept nowhere, three calls in order, the owner's seed in no request or message, a network whose code differs refused, code that cannot be read not taken as fine |
| `pq-partway` | a step that stops part-way says so, and pressing again does not send again what landed |
| `pq-fund` | one draw to the wallet, never above the box, the box read again before the press, a paused project |
| `pq-grant` | the sentence before signing, the ceiling, a grant above it refused with nothing signed or sent, the agent's key registered once |
| `pq-payments` | each grant's state in plain words, each payment, a refused payment not listed, a list that could not be read never shown as empty |
| `pq-revoke` | take back one, take back all, take money out, an unreadable key and a locked passkey stop the press |
| `pq-recovery` | start with the saved file, the wait, cancel, finish only after the wait, a wrong file refused |

Every spec also runs the accessibility check on the card, and checks that focus returns to the press that opened a sheet, and that
Escape and the keyboard work.

## Deploying on a local or test chain

    node scripts/pq-pins-check.mjs --build-to contracts/pq/out-pin
    cd contracts/pq
    forge script script/DeployPq.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --private-key <a development key>

It reads no key (the sender comes from the command line), refuses any chain except 31337 and 11155111, deploys the
helper, the verifier, the registry and the factory from the pin build's artifacts only, checks the helper and every
contract against `pins.json` before it writes anything (forge sends nothing when the script reverts), and writes
`deployments/pq-<chainid>.json` (`factory`, `implementation`, `registry`, `verifier`, `helper`, `chainId`, `block`,
`pins`, and `dollar` when `PLAY_DOLLAR` is set). An app or an agent names the network with the factory address and the
`block`, reads the rest from the factory, and checks every contract's code against `pins.json` itself.

## The loop: the whole money path on a local chain

    bash scripts/pq-loop.sh

It starts its own anvil on a free port (and refuses to run if something already listens there), deploys the pot and
these contracts from the pin build, and then walks the money path with the real code: a founder-run project is backed
and the founder makes the agent wallet, funds it from the project's allowance, and gives an agent a grant. The real
`scripts/pq-agent.mjs` pays under it, is refused before signing when it should be (over what is left, over the limit,
to someone who is not on the list), and every one of those refusals is then made by hand to show that the chain
refuses it too. The loop also covers a payment request to the founder, a grant that ends, one that is taken back, taking
all grants back, taking money out, and recovery with the real contracts: the recovery key starts it, the old owner can
cancel it, anyone finishes it after the wait, the old keys and old grants are dead afterwards, and a stolen recovery key
can be replaced. It also checks that a node that does not answer never reads as an empty or successful answer, and that
no key or seed was printed anywhere. Every figure is read from the chain and checked; any mismatch exits 1 (a missing
tool or a busy port exits 2). It ends with `N checks passed, 0 failed` and takes about 35 seconds. It needs anvil, cast and
forge (Foundry, in `~/.foundry/bin` or on `PATH`), node 22 or newer, jq, python3 and solc 0.8.30; the first line says in
one sentence what is missing. `KEEP_STATE=1` keeps the temporary folder; `PORT=` picks the port.

The loop moves anvil's clock, so it gives the program a clock that agrees with it. One run without that shows the
program refusing a chain whose clock is far from the computer's. This proves the contracts work as written on a test
chain. It is not an audit, and the contracts are for test networks only.

## Sizes and gas, as measured

No chain flag is needed. Every runtime is under the 24,576-byte limit (EIP-170) and every init code under 49,152
(EIP-3860), so anvil and forge run with their defaults:

| Contract | Runtime bytes | Init code bytes | Margin to 24,576 |
| --- | ---: | ---: | ---: |
| Keccak-f[1600] helper (raw runtime) | 21,622 | 21,633 | 2,954 |
| verifier (`ZKNOX_dilithium65`) | 21,638 | 21,872 | 2,938 |
| account implementation (`PQAccount`) | 15,070 | 15,330 | 9,506 |
| key registry | 6,240 | 6,461 | 18,336 |
| factory | 1,605 | 17,190 | 22,971 |
| one account (an EIP-1167 clone) | 45 | | |

Gas, from `Gas.t.sol` (execution only; a transaction also pays 21,000 and its data):

| Step | Execution gas | Data in the transaction |
| --- | ---: | --- |
| register a key | 10.31 million | the 1,952-byte public key |
| create an account | 131 thousand | small |
| give a grant | 1.80 million | the 38,112-byte expanded key and a 3,309-byte signature |
| pay inside a grant | 1.58 million | the same; as a whole transaction, with its data, `scripts/pq-loop.sh` measures about 1.87 million |
| take a grant back | 1.52 million | the same |

So one payment costs about 1.9 million gas and one key's registration about 10.4 million, under a 30-million block.
Fine on a local or test chain; dear anywhere that gas costs money. A cheaper account is out of scope.

## What these contracts do not do

They are not audited. They hold no price feed, no native coin and no upgrade key (`PQAccount` has no code for them). A key
being registered shows that it is a well-formed ML-DSA-65 key, not that it was generated honestly or who holds it. An
agent's key can spend, until the founder takes the grant back, at most what its grant says, to the recipients it lists,
until its end date. The chain's own transaction signatures are classical: someone who can break those can still
censor, reorder or replay transactions, though not spend from the account.
