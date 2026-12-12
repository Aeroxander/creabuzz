# Key servers for private video: the port spike

Status: spike, branch `pin`. Nothing here is wired into the app screens. Two phases: the port (Rust and Solidity) and the
browser phase (JavaScript in `packages/creaton-core`, the sealing bench and a browser proof; see "Browser phase").
Decision this serves: STORAGE-PRIVATE-AND-PAY.md sections 3 and 5 (the operator key network that replaces the stand-in desk).

Selling access (one-time buys, passes, subscriptions, gifts, the fee split) is designed in [ACCESS-AND-PAYMENTS.md](ACCESS-AND-PAYMENTS.md): it leaves `PlanAccess` and the key servers unchanged and adds a second access contract beside it.

## In one minute

**Question.** Can the key servers from PR #3 become the real key network for private video, with the least new code?

**Answer.** Yes for the key servers, and the new code is small. A person who backs a plan can get that plan's key for a
period from any two of three independent servers. A person who does not back it, backs another plan, left, or asks for a
period that has not started is refused by every server. The creator seals each period's key once and does not need to
be online when someone new backs the plan. I ran this for real: three server programs, a local chain, the real pot.

**The one surprise.** The pot does not record "backed until". Backing is a balance of Shares that can be sold or taken
out at any moment, so the pot alone can only say "does this person back the plan now?". Adding a history to the pot's
share token was tried and does not fit (it pushes the contract that creates every project's token over the deployment size
limit and makes every join, leave and launch 20 to 30 percent dearer; numbers in BACKING-HISTORY.md). So the adapter keeps
its own small record: anyone may write a backer down as "seen backing in this period" while they hold Shares, and a
person keeps every period they were written down for and loses the periods after they stop. The catch: a backer who is
never written down keeps nothing but the keys they fetched. See BACKING-HISTORY.md, which supersedes the "holds now"
wording elsewhere in this note, and says who writes backers down (the backer's own line on the Money card, anyone, and the
keeper program `scripts/seal-keeper.mjs`) and what is not built.

**Nothing metered.** No per-second, per-megabyte or other metered charge is built or implied. Decisions 7.19 to 7.24 in
STORAGE-PRIVATE-AND-PAY.md are still open and this spike does not touch them.

## What was ported

From the PR #3 branch (`origin/pin-encrypt`), copied, not merged (the histories diverged):

| Piece | Where | What it is |
| --- | --- | --- |
| Key-sharing crate | `crates/buzz-sealed` | A creator locks a 32-byte key so that any 2 of 3 servers (any t of n) can open it; keeps the vendored licence and `VENDORED.md` notes. |
| Key server | `crates/creabuzz-key-server` | One HTTP program per operator: checks the request is signed by the person's account, asks the chain whether they have access, answers with its share. |

What came across unchanged: the key math, the request signing, the `fetch_share` endpoint (the one a phone can use), the
`probe` and `generate` commands. The rate limits came across and were tightened (item 6 below).

What was left behind on purpose, to keep the list tight:

- `OperatorBond.sol` and `BLS12381.sol`. They need a newer EVM level, a paywall that counts buyers (ours does not, see
  Risks), and test numbers made by Rust that would have to be remade for our id layout. More than a small effort; the
  stake and slash contracts that already exist in `contracts/stake` are the better home for this.
- `buzz-sealed-client`, its mobile test numbers, `CreabuzzPaywall.sol` and Nostr kind 30201. The new test carries a
  small client of its own. No kind was allocated: nothing here needs one yet.
- In `buzz-sealed`: the point-format helpers and their test (`evm.rs`, `operator_bond_vectors.rs`), which only the bond used.

Whether the outside crypto library can be fetched: it can. `cargo fetch` pulled the pinned `fastcrypto` revision from
GitHub through the proxy on the first try, no workaround needed (about 100 new packages in `Cargo.lock`).

## What was added

Small changes to the ported code:

1. **The id a server checks is now a plan and a period.** 36 bytes: the plan's 32-byte id, then the period as a number
   (`plan_content_id` in `buzz-sealed`). One key per plan per period, so reading period 3 teaches nothing about period 4.
2. **The server asks the adapter in a form that fits the longer id** (exact call in the technical details).
3. **The "yes" answers are no longer remembered by default** (`CREABUZZ_KS_ACCESS_CACHE` is 0). PR #3 remembered them
   because a purchase is never taken back. Backing a plan can be, so a remembered "yes" would keep handing out keys.
4. **The text a person signs says Creaton**, not the old product name.
5. **Reading the chain at a named block** (the "safe" one, the "finalized" one, or a number), in
   `crates/buzz-evm-auth/src/rpc.rs`. The old read is unchanged and still reads the newest block. A bad block word is
   refused before any request is sent. Four new tests.

6. **Hardening after review.**
   - *Limits count reads, not requests.* Each content id a request names is one chain read, so it takes one token from the
     buyer's limit and one from the address's limit (the middleware takes the first, `authorize` the rest). A request for
     more ids than the whole limit needs a full bucket. The process also caps chain reads in flight
     (`CREABUZZ_KS_MAX_READS`, default 32; a read over the cap is refused as busy, not queued) and gives each request a
     total deadline (`CREABUZZ_KS_REQUEST_DEADLINE_SECS`, default 30); both answer 503 in plain words.
   - *A share header that cannot work costs no read.* `fetch_share` now checks the header (size, readable, this
     paywall, this content id, names this server) before asking the chain anything.
   - *"Not confirmed yet" is told apart from "does not back".* When the `safe` block says no, the server makes one more
     read at `latest`, once per request. If that says yes, the answer is 403 with `state: "confirming"`,
     `retry_after_secs: 120` and a `Retry-After` header; every other refusal is 403 with `state: "no_access"`. Cost: a
     refused request now costs up to two reads (the second only for the first refused id). The error text no longer
     prints the list of ids (they stay in the `content_ids` field).
   - *The chain node's address stays on the server.* A failed node call is logged in full and the client gets one fixed
     sentence (502). `buzz-evm-auth` also strips the address from the transport error before it is built.
   - *The phone side.* `SealDesk` reads the new state and gives a new refusal, `confirming`, with its own sentence in the
     copy module (`key-desk.ts`; `private-copy.ts` and `live-backers-copy.ts` in the web app) and asks again by itself
     like the other refusals that may change. It no longer uses `AbortSignal.any` or `AbortSignal.timeout`, which iPhones
     before iOS 17.4 and 16 lack: one controller, a timer and the caller's signal joined by hand. Sealing refuses a server
     id that is not 32 bytes or is listed twice, and reads its own header back before returning it.

New contract project `contracts/seal` (same compiler and settings as `contracts/pot`; the pot and stake projects are untouched):

- `PlanAccess.sol`. `hasAccess(user, contentId)` reads the real Launcher and the plan's backer Shares, and the adapter's
  own record of who was seen backing in which period (`checkIn`, anyone may call it; one bit per person per period; see
  BACKING-HISTORY.md). No owner, no upgrade path, moves no money, never reverts on bad input (it answers no).
- `script/DeploySpike.s.sol`: the test-network fixture (real pot, two plans, the adapter).
- `test/PlanAccess.t.sol`: 37 tests against the real pot (3 fuzzed), including the four cases asked for, the period edges
  one second at a time, and what a record is not (one balance can be written down under several addresses).

## The 2-of-3 run, with real numbers

Setup: three `creabuzz-key-server` programs on random local ports, each with its own secret key, each reading a local
`anvil` chain at the `safe` block. The chain runs the real pot (Launcher, Treasury, Shares) and `PlanAccess`. Backers
join and take money out through the real contracts; time moves with the chain's clock (one period is one day here).
Reproduce:

```
cd contracts/seal && forge build
cargo test -p creabuzz-key-server --test plan_keys -- --ignored --nocapture
```

The same servers also serve the sales contract (items, passes, subscriptions): `--test sales_keys`, see step 10 in
[ACCESS-AND-PAYMENTS.md](ACCESS-AND-PAYMENTS.md).

What happened (all of it asserted, the checked steps below, one story, 5.8 to 6.3 seconds in total, most of it starting Foundry tools):

| Step | Result |
| --- | --- |
| Creator seals a 32-byte period-1 key for plan A to the 3 servers, 2 needed | 2.9 ms, header 532 bytes |
| Alice backs plan A. She asks servers {0,1}, {0,2}, {1,2} | key recovered every time, 14 to 19 ms per recovery |
| Carol backs nothing | refused by all 3, each saying which key it refused |
| Bob backs plan B, asks plan A | refused by all 3 |
| Alice asks plan B | refused by all 3 |
| Alice asks period 2 before it starts | refused by all 3 |
| Dave backs plan A, asks at once | refused while his join is newer than the `safe` block; works after two blocks |
| Server 1 stopped | Alice recovers from servers 0 and 2 |
| Servers 1 and 2 stopped | fails: "only 1 of 3 key servers gave a share, 2 are needed", with each server's reason |
| Both restarted with the same keys | recovery works again |
| Period 1: a stranger (Bob) writes Alice down with `checkIn` | the chain says she was seen backing in period 1 |
| Period 2: Alice takes her money out, Erin backs the plan | Erin gets period 2 and is refused period 1; Alice is refused period 2 but still opens period 1, which she was written down for; Dave (still backing, never written down) gets period 2 only |
| Erin takes her money out without ever being written down | refused period 2 by all 3; Alice still opens period 1 |
| Erin sends period 1's locked data together with a request for period 2 | refused by all 3 as a bad request |

Cost of one share from one server (checks the signature, reads the chain once at the `safe` block, opens its share,
encrypts it back): min 5.7 ms, median 6.5 ms, max 8.5 ms over 25 runs. This is a debug build, with the chain on the same
machine, so a real network adds its own round trips and a release build is faster. The chain read, `hasAccess`, costs
about 20,000 gas the first time and 5,800 when the plan is already warm; as a read-only call it costs the operator no gas.

### Guards broken once

Each guard was removed from the production code, the test was run, and the code was restored. All fail:

| Guard removed | What the test showed |
| --- | --- |
| Server's access check (`authorize` in the key server) | Carol, who backs nothing, got a share from a server. |
| Threshold (sealing with 1 instead of 2) | `left: 1, right: 2` on the sealed header; with that check also removed, the "two servers down" step fails because one server was enough ("one server is not enough: [key bytes]"). |
| Content id binding (`open_share` no longer compares the header's id to the asked id) | Erin, who only has period 2, got a share of period 1's key. This is a real attack, not a test artefact. |
| Contract: period-not-started check | Revert with an arithmetic underflow, 2 tests fail. |
| Contract: holds-Shares check | 7 tests fail (not a member, left, other plan, ...). |
| Contract: `checkIn` writes without checking the person holds Shares | 10 tests fail. |
| Contract: `hasAccess` ignores the record | 22 tests fail. |
| Contract: `checkIn` writes the next period | 28 tests fail. |
| Contract: record word index dropped (period 256 shares period 0's bit) | the storage-word-edge test fails. |
| Contract: minimum Shares ignored when checking in | the minimum-at-check-in test fails. |
| Contract: limit of 100 names removed | the limit test fails. |
| Contract: "already written" skip removed | the listed-twice and only-new-records-logged tests fail. |
| Contract: period that has not started allowed | 6 tests fail. |
| Contract: lookback ignored | 4 tests fail. |
| Contract: minimum Shares ignored | 1 test fails. |
| Contract: plan taken from the wrong place | 10 tests fail. |
| Contract: only the runner may change a plan's settings | 1 test fails. |
| Key server: body size limit layer | The over-size body test fails (it got through instead of 413). |
| Key server: header size check | The over-size header test fails. |
| Key server: last `X-Forwarded-For` entry (changed to the first) | The forwarded-address test fails. |
| Key server: buyer or address charged per request instead of per content id | The two 64-id token tests fail. |
| Key server: cap on reads in flight | The two-at-once test fails (both were served). |
| Key server: whole-request deadline | The slow-node test fails (it answered instead of 503). |
| Key server: read at `latest` for a refused id | Four tests fail, including the "confirming" one. |
| Key server: client sentence for node errors (changed to print the error) | The node-address test fails. |
| Key server: share header checked before the read | The bad-header test fails (a read was spent). |
| `buzz-evm-auth`: address stripped from the transport error | The new test fails and prints the address. |
| Phone side: `AbortSignal.any` back in `askServer` | The "phone without `AbortSignal.any`" test fails. |
| Phone side: server id and header read-back checks in `sealPeriodKey` | The short-id, repeated-id test fails. |

The threshold guard first did not bind: my test client counted shares against its own setting, not the header's, so
the break passed. A real client reads the threshold from the header, and the test now does too.

### Commands run and results

| Command | Result |
| --- | --- |
| `cargo fmt --all -- --check` | clean (after the review fix: `examples/js_vectors.rs` had one statement that was not formatted; `cargo fmt --all` wrapped it) |
| `cargo clippy -p buzz-sealed -p creabuzz-key-server -p buzz-evm-auth --all-targets --all-features -- -D warnings` | clean |
| `cargo test -p buzz-sealed -p creabuzz-key-server -p buzz-evm-auth --features buzz-evm-auth/rpc` | 41 + 28 + 50 pass (1 ignored here, run next) |
| `cargo test -p creabuzz-key-server --test plan_keys -- --ignored --nocapture` | 1 passes |
| `cargo check -p buzz-relay` | clean |
| `pnpm check`, `pnpm typecheck`, `pnpm test` in `web` (copy words for the new refusal) | clean; 4,400 pass |
| `scripts/seal-unlock-proof.mjs` (browser, real servers, real chain; now 7 steps) | proven; every process and temp folder removed |
| `forge fmt --check` and `forge test` in `contracts/seal` | clean; 37 pass, 3 of them fuzzed 1,000 times each |
| `forge test` in `contracts/pot` (unchanged pot, no ceiling touched) | 737 pass. `forge fmt --check` there reports three test files that were already unformatted at the committed state (`TaskLedger.sol`, `DeployPotSettings.t.sol`, `EarlierGrants.t.sol`); nothing in the pot was changed by this work. |

## Browser phase: can a page do it, and how fast

**Answer.** Yes. A backer's browser fetches two shares, combines them and opens a sealed piece of video in about
30 ms of work (most of it the network round trip to the servers on one machine). The creator's page seals a period's key to
three servers in about 20 ms in Chromium. Both sides are checked against the Rust code in both directions.

### What was built (JavaScript, no new dependency)

All under `packages/creaton-core/src/storage/`; the existing key desk, video sealing and video opener are unchanged.

| File | What it does |
| --- | --- |
| `seal-math.ts` | The header format, the content id (plan + period), splitting and combining a key (2 of 3), and opening the sealed key box. No pairing library. |
| `seal-request.ts` | The signed share request (the person's account signs a short plain statement) and reading a share that came back encrypted to a one-off reply key. |
| `seal-ibe.ts` | The creator's side: seal a period key to the servers, check a server's proof of its public key. Uses `@noble/curves` (already in the repo). The pairing code is also here, used only by tests and the bench. |
| `seal-unlock.ts` | The viewer's side: `unlockPeriodKey`, and `SealDesk`, a desk with the same shape as the existing one (`KeyDesk`), so `openVideoKey` takes it as it is. The stand-in desk is untouched. |
| `seal-testing.mjs` | Fake key servers for tests (down, slow, busy, wrong answer, garbage). |
| `test-fixtures/seal-vectors.json` | Made by the Rust side; the JavaScript tests open what Rust sealed. |

How the desk behaves: it asks only as many servers as it needs, in parallel; if the key does not open it asks one more and
tries the combinations that include the newest answer, so one lying server costs a request and not the key. It checks the
header's plan, period, chain and contract before asking anyone. A refusal is one of the existing plain refusals
("not-paid-up", "too-few-keepers", ...) and the player's existing sentence is shown. It remembers what it fetched in memory
for the life of the desk (decision 3). The plan name the desk takes is the 64 hex characters of the pot key, which settles
decision 6 for the desk: the plan name is the pot key.

Regenerate the fixture and re-check JavaScript-sealed keys with the Rust code:

```
cargo run -q -p creabuzz-key-server --example js_vectors -- generate > packages/creaton-core/test-fixtures/seal-vectors.json
cargo run -q -p creabuzz-key-server --example js_vectors -- check <file with JS-sealed cases>
```

(the `check` run is also done by `seal-ibe.test.mjs`, which skips it if the example is not built).

### Sealing: two routes, measured

The creator's page must seal one 32-byte period key to 3 servers, 2 needed. Route A is `@noble/curves` (`seal-ibe.ts`).
Route B is the Rust `buzz-sealed` crate compiled to WebAssembly (`scripts/seal-wasm`, built with `scripts/seal-bench-wasm.sh`).
Same bench code for both and for both places: `node scripts/seal-bench-run.mjs --wasm scripts/seal-wasm/out`, which runs
Node and headless Chromium. 3 warm-up runs, then 30 timed runs; median is the mean of the middle two, p95 is the 29th of 30.
Node v24.15.0 and HeadlessChrome 158 on one shared cloud machine (not a phone). Milliseconds:

| Operation | Node median / p95 | Chromium median / p95 |
| --- | --- | --- |
| Seal, noble | 51.2 / 65.2 | 20.9 / 32.4 |
| Seal, WebAssembly | 14.6 / 15.2 | 14.7 / 15.3 |
| Open with shares (no pairing, the viewer's route) | 0.10 / 0.15 | under 0.1 |
| Open with the pairing, noble (2 pairings; tests only) | 32.9 / 37.3 | 13.1 / 13.7 |
| Open with the pairing, WebAssembly | 10.1 / 10.3 | 10.1 / 10.3 |

First call (cold): noble seal about 230 to 270 ms in Node and 100 to 120 ms in Chromium; WebAssembly about 21 ms, plus
about 6 ms to compile and start the module. For comparison, the native Rust seal in a debug build is 2.9 ms. Inside the
noble seal, one pairing is about 4.4 ms in Chromium (it needs 3), hashing the id to the curve 0.7 ms, and decoding and
checking a server key 0.8 ms each (that part could be cached across periods).

Bytes a page must ship:

| Item | Raw | Gzip | Brotli |
| --- | --- | --- | --- |
| noble bundle (seal and open, minified) | 84,702 | 30,403 | 26,433 |
| viewer-only bundle (no pairing library) | 73,617 | 27,390 | 23,947 |
| WebAssembly module | 335,549 | 122,023 | 95,087 |
| WebAssembly glue | 16,445 | 3,998 | 3,530 |

The viewer-only figure includes request signing, the reply decryption and the hashing, which the app very likely already
ships, so the real extra for the viewer is small. No `wasm-opt` pass was run (the tool is not on this machine), so the
module could be somewhat smaller.

Correctness, both ways: every key sealed by noble or by WebAssembly was opened by the shares route, by the noble
pairing and by the WebAssembly pairing, 33 of 33 each, in Node and in Chromium, and the native Rust code opened 4 of 4
for each of the two routes in both places. Rust-made headers and shares open in JavaScript.

**Recommendation: seal with noble; open with shares.** A creator seals once per plan period, so 20 ms in a browser (51 ms
in Node) is invisible, the bundle is 30 KB gzipped against 122 KB, and there is no extra toolchain or second copy of the
key math to keep in step. WebAssembly is only about 1.4 times faster in Chromium (about 3.5 times in Node) and brings a
clang, wasm-bindgen and wasm32 build, plus a WebAssembly build of the blst library nobody here has audited. Choose
WebAssembly only if phones turn out slow (not measured) or a creator seals thousands of periods in one go. The viewer
never needs a pairing, so it needs none of this.

### The browser proof

`scripts/seal-unlock-proof.mjs` (about 8 seconds). Real: an `anvil` chain with the pot and the `PlanAccess` adapter, three
`creabuzz-key-server` programs each with its own key, and headless Chromium importing one bundle of the shared code. One
period is one day of chain time, moved with the chain's clock. Run it:

```
cargo build -p creabuzz-key-server
NODE_PATH=/opt/node-tools/node_modules:<repo>/node_modules PLAYWRIGHT_CHROMIUM=<chromium> node scripts/seal-unlock-proof.mjs
```

Proven, with the numbers the run asserts:

1. A creator page checks the three servers' proofs of their public keys, seals the keys of periods 1 and 2 (threshold 2),
   builds a sealed video for each, publishes only public things (header, sealed key box, the video's access list, a stored
   piece) and is closed. It is never asked again. Sealing took 76 ms for the first period (cold) and 36 ms for the second.
   The header is 532 characters.
2. Alice backs plan A; the chain moves to period 1. Her page unlocks period 1 from exactly two servers (two requests, both
   accepted, each for her account and period 1) through `SealDesk` and the existing `openVideoKey`, and the existing
   unsealer opens a piece to exactly the clear piece the creator started from. The stored piece is not the clear piece.
3. Carol backs nothing: all three servers refuse (403) and the player's sentence is "This video is for people who have
   paid. Subscribe to watch it, or renew if your time has run out." No protocol words.
4. Alice asks for period 2 before it starts: all three servers refuse.
5. Alice's app writes her down for period 1 (`checkIn`). She takes her money out and the chain moves to period 2: period 2
   stays closed to her (three refusals), and period 1 still opens on a fresh page, two servers answering, and a piece plays. Erin backs in period 2 and opens period 2 and a piece with one server stopped (the other two answer) and the creator long gone; period 1 stays closed to her.
6. Carol backs plan A and asks before the join is in the safe block: the page says her backing is not confirmed yet (the
   refusal named `confirming`, not "not paid"); once the chain settles the same page gets period 2.
7. A page cannot call a key server directly (see the finding below); the proof reaches them through a same-origin proxy and
   asserts that the direct call is blocked.

Guards broken once, each making tests fail, then restored: the hash-to-curve domain tag in `seal-ibe.ts` (4 tests fail),
the server index check in `seal-unlock.ts` (1), the header's content id check (1), the header's contract namespace check
(1). Core suite: 2434 pass, 4 skipped, 0 fail.

### Findings from this phase

- **The key server sends no cross-origin headers**, so a browser page on any other origin cannot call it at all. The proof
  uses a same-origin proxy. Either the server needs CORS headers (a small change) or the app must run its own proxy; a
  proxy would see which accounts ask for which periods, so the server change is the better one. This is the one change
  to the servers the browser needs.
- **A period that has not started and a person who does not back the plan look the same** (both are refused). That is
  right for access and means the player cannot say "not yet". It can say "subscribe".
- **A new backer waits for the safe block** (decision 8): until it catches up they are told their backing is not
  confirmed yet and to try again in a few minutes (not that they have not paid).
- **A wrong clock shows as "not answering"** (the server allows 5 minutes); the reason is kept for the log.
- **Toolchain change on this machine:** I ran `rustup target add wasm32-unknown-unknown` and installed `wasm-bindgen-cli`
  0.2.130 (in the scratch folder) for the WebAssembly route. Neither is needed for the recommended route.

### Not proven in this phase

- **Phones.** Everything was timed on a shared cloud machine in headless Chromium and Node.
- **A real chain node.** The servers read a local `anvil` chain. A hosted node's delay, rate limits and `safe` block
  behaviour were not exercised.
- **Real operators.** Three programs on one machine with random keys: no independence, no registry, no stake, no
  deployment.
- **Audit.** noble's BLS12-381 code has been audited in parts, and the Rust key math is a vendored copy of Seal's; neither
  has had a review for this use. Confirm the coverage before shipping.
- **CORS on the server**, how the app finds the servers, where headers are published (no Nostr kind exists), and how the
  app looks up the sealed key of a plan period (the proof publishes to a stand-in store). The desk takes that lookup as a
  function, so none of this changes the desk.
- **Smart-wallet signers** and a **keeper** that seals the next period for a creator who is away.

## What to decide

1. **What "backs the plan" means.** Now: holds at least one Share (or a minimum the plan's runner sets) when the person
   is written down for a period, or holds it now for the current period and the plan's lookback. A backer keeps the
   periods they were written down for and loses later ones. The pot itself keeps no history, and a history inside the
   pot's share token was measured and does not fit (BACKING-HISTORY.md). Open: (a) who writes backers down, and who pays
   (the backer's app each period, a creator's helper for a list of up to 100); (b) a new version of the pot that packs the
   time into the balance slot it already writes, which would make the writing automatic; (c) read a separate subscription
   contract (STORAGE-PRIVATE-AND-PAY.md 5.2) instead. Only `PlanAccess` changes; the servers and the id layout stay.
2. **Back catalogue.** Default: a backer opens the current period only. A plan's runner can open the last N periods
   (up to 120). Whoever backs for a day sees those N periods. Is "the runner sets it" right, and what is the default?
3. **Back, fetch, take money out.** A person can back, fetch the keys, and take their money back out; they keep what they
   fetched. It costs them the pot's join fee (2% today). Same as a subscriber who saves a key. Acceptable?
4. **Dust.** Without a minimum, one dollar of Shares counts as backing. Default minimum, or leave it to each runner? It matters more now: a record is not a head count (one balance can be written down under several addresses for about 58,000 gas each), so nothing, live chat limits and rewards included, may use `hasAccess` as a count of backers or seats.
5. **One period length for every plan** (set when the adapter is deployed). Does a month fit all plans?
6. **Plan names.** The app names a plan with a short text; the chain names it with the pot's 32-byte key. One rule is
   needed to map one to the other (simplest: the pot key is the plan id everywhere).
7. **Who runs the servers, how many, how many needed.** 2 of 3 is the test shape. The design note says 5 of 9. Operators
   also need a place clients find them (an on-chain list is not built) and a reason to stay honest (stake, see Risks).
8. **Which chain and which block word.** Servers read at `safe` so a chain reorganisation cannot hand out a key for a
   backing that then disappears. The cost is delay: a new backer waits until their join is in the safe block. On
   the test chain that was two blocks; on a real chain, how long it takes depends on the chain and was not measured.
9. **Order of work.** The key-desk adapter now exists in JavaScript. Next: CORS on the server, then wiring `SealDesk` and
   the creator's sealing into the app, then the operator list, before any money or stake contract.

## Risks

- **The relay image build now fetches and compiles the key crates.** `buzz-sealed` and `creabuzz-key-server` are
  workspace members, and the `Dockerfile` runs `cargo chef cook` over the whole workspace, so the relay's Docker image
  build downloads `fastcrypto` from GitHub and compiles it and about 100 other new packages although `buzz-relay` does
  not use them. `docker build` was not run here. Before adoption either keep the two crates out of the default workspace
  (`exclude`, or a workspace of their own like `scripts/seal-wasm`, which needs their `workspace = true` fields
  rewritten) or make the cook step package-scoped.
- **Dependencies are listed below.** `Cargo.lock` grew by about 1,200 lines, and one existing locked package moved
  (`typenum` 1.20.0 to 1.20.1, a patch bump the new crate needs), so the dependency set of `buzz-relay` is not
  byte-for-byte what it was.
- **The key math comes from an outside library fetched from GitHub by exact version** (`fastcrypto` from Mysten Labs,
  pinned to one commit, as the original Seal code is). It is not on the usual package registry, so a build needs GitHub
  reachable, the commit's content is only protected by the lock file's hash, `cargo deny` is likely to warn about an unknown git
  source (not run here), and it brings about 100 new packages. The Seal code itself is a vendored copy; updating it is a manual diff.
- **t colluding operators can derive every key.** Each server holds one master secret that can open any plan's any
  period, not only the ones a person has access to. Any 2 of the 3 servers together, or any t of n, can read every
  private video in every plan, with no chain check at all. There is no hidden key, but this is not "nobody can".
  Raising t and n, independent operators and stake only make collusion dearer; per-period random groups (the design's
  5-of-9 idea) shrink the blast radius but need key deals that do not exist yet.
- **The penalty path catches only one kind of cheating, and not at all here yet.** In PR #3 an operator can be
  punished if it released a key for content that nobody had access to. If anyone has access, a release to someone else
  looks the same on the chain as a backer sharing their key. So a colluding group can sell keys for any plan that has at
  least one backer without being caught. And the bond was left out of this port: our adapter has no "how many people
  have access" count, and "nobody backs the plan right now" is a weaker signal for a plan than for a sold post.
- **Back, fetch, leave** (decision 3), and the **delay at the safe block** both mean access is approximate at the edges.
- **A record is not a head count**, and a backer nobody writes down loses the period on leaving (BACKING-HISTORY.md, "Limits").
- **Each operator trusts its own chain node.** A node that lies can open or shut access for that operator. Operators
  should run their own, or two independent ones.
- **Smart-wallet signatures** (accounts that are contracts) are in the ported code but were not run against a real chain
  here; only ordinary accounts were.
- **The share path gives up one cross-check**: a dishonest creator could seal different keys to different servers, and a
  backer using shares would only find out when decryption fails. Decryption does fail loudly, so it is a denial, not a leak.
- **The chain story test needs Foundry installed**, so it is `#[ignore]` by default and not in CI. `.github/workflows/_ci-contracts.yml`
  does not know `contracts/seal` yet. A skipped test protects nothing; wiring both is a follow-up.
- **Vendored code keeps about fourteen `expect(...)` calls** where upstream had checked an input just before (see
  `VENDORED.md`). Code written for Creaton has none in production paths.

### New dependencies

Direct dependencies the two new crates add beyond what the workspace already shares (`serde`, `hex`, `sha3`, `base64`,
`thiserror`, `axum`, `tokio`, `reqwest`, `tracing`, `nostr`, `k256` and the like are the workspace's own).

| Crate | Used by | Why |
| --- | --- | --- |
| `fastcrypto`, `fastcrypto-threshold` (git, pinned commit) | `buzz-sealed` | The BLS12-381 curve and the AES mode the vendored Seal code is written against; no registry release matches that revision. |
| `rand` 0.8.5 | `buzz-sealed`, `creabuzz-key-server` | `fastcrypto`'s random traits are rand 0.8's; it sits beside the workspace's rand 0.10 and the two are not compatible. The server uses it to make master keys. |
| `bcs` | `buzz-sealed` | The binary layout of the sealed header, which must match the Seal format byte for byte (also what the JavaScript side writes). |
| `serde_with` | `buzz-sealed` | Used by the vendored Seal header type's serde attributes. |
| `itertools` 0.14 | `buzz-sealed` | Used by the vendored Seal polynomial, key-combining and ElGamal code. |
| `typenum` 1.20.1 | `buzz-sealed` | The AES nonce size type in the vendored code. Moved the locked `typenum` from 1.20.0 to 1.20.1. |
| `http-body-util` (dev) | `creabuzz-key-server` | Reads response bodies in the router tests. |
| `async-trait` (dev) | `creabuzz-key-server` | The test chain stand-in implements the node-access trait, which uses it. |

`tower` (dev, for `oneshot`), `k256` (dev, to sign test requests) and `base64` (dev) are workspace versions.

## What is NOT built

- Operator registry, stake, penalties and payment (no `OperatorBond`; `contracts/stake` is untouched).
- Any way for the app to find the servers; the test hands the three addresses to the client.
- The app step that writes a backer down once per period, and any helper that does it for a list (`checkIn` exists; nothing calls it from the app).
- The app screens: the TypeScript desk and the creator's sealing exist now (see "Browser phase") but nothing in the app
  uses them; combining shares on a phone and publishing the header are not done.
- A Nostr kind for sealed headers (none allocated), and a keeper that seals the next period for a creator who is away.
- Changing operators on a plan after sealing (it means sealing again).
- A server deployment (container, config, metrics), and CI for the contracts and the chain test.
- Anything metered or paid per second or per megabyte.

<details>
<summary>Technical details</summary>

### Layout

- `crates/buzz-sealed`: `src/seal/*` is the vendored Seal crypto (IBE over BLS12-381, Shamir over GF(256), AES-256-GCM
  DEM), Apache-2.0, `src/seal/LICENSE-SEAL`, `src/seal/VENDORED.md`. `src/lib.rs` has `paywall_namespace`,
  `seal_content`, `open_content`, the new `plan_content_id` / `split_content_id`, `CONTENT_ID_LENGTH = 36`,
  `PLAN_ID_LENGTH = 32`. `src/protocol.rs` is `fetch_key` (ElGamal, needs the pairing). `src/share.rs` is `fetch_share`
  (the server opens its own share, NIP-44 back to the buyer, no pairing on the client).
- `crates/creabuzz-key-server`: `src/lib.rs` (router, `authorize`, `fetch_key`, `fetch_share`, `has_access_calldata`),
  `src/limits.rs`, `src/main.rs` (env configuration, `generate`, `probe`), `src/tests.rs` (17 unit tests with a mock
  chain), `tests/plan_keys.rs` (the story above).
- `crates/buzz-evm-auth/src/rpc.rs`: `JsonRpc::eth_call_at(to, data, block)` with a default that falls back to
  `eth_call`; `HttpJsonRpc` sends `[tx, block]`; block selectors are `latest|safe|finalized|earliest|pending` or `0x` hex
  (at most 16 digits); anything else is refused locally.
- `contracts/seal`: `src/PlanAccess.sol`, `script/DeploySpike.s.sol`, `test/PlanAccess.t.sol`, `foundry.toml`
  (solc 0.8.37, cancun, optimizer 200, via_ir, like `contracts/pot`), remappings `pot/` and `potTest/`.

### Ids and namespaces

- Content id (36 bytes) = `planKey (32) || period (uint32, big endian)`. `planKey` is `Launcher.keyOf(founder, projectId)`.
  Period 0 starts at the plan's `launchedAt`; period n starts at `launchedAt + n * periodSeconds`.
- Seal identity = `namespace || contentId`, with `namespace = keccak256(abi.encode(uint256 chainId, address accessContract))`.
  A header sealed for one access contract cannot be opened through another (`open_share` checks `header.package_id`).
- `open_share` also checks that the id inside the header equals the id the request was access-checked for. Removing that
  check is the third guard break above.
- Request signing: `personal_sign` over a text that binds chain, contract, buyer, content id, a hash of the header, the
  reply key and the time. The time must be within 300 seconds of the server's clock.

### The adapter

`hasAccess(address user, bytes id) view returns (bool)`:

1. false unless `id.length == 36`;
2. false if the Launcher does not know the plan (`projectByKey` reverts; the adapter catches it);
3. `current = (block.timestamp - launchedAt) / periodSeconds` (clamped to uint32);
4. false if `period > current` or `current - period > lookback` (default lookback 0);
5. true iff `Shares.balanceOf(user) >= max(minShares, 1)`.

`setTerms(plan, minShares, lookback)` is callable only by the plan's `Treasury.runner()`; `lookback <= 120`. Selector
`hasAccess(address,bytes)`; the server's calldata is selector, address word, offset `0x40`, length `36`, the id padded to 64.

An `eth_call` at a past block runs with that block's timestamp, so period boundaries are judged at the safe block's
time. A period opens for readers when the safe block reaches it, not when it begins.

### Tools and environment of the run

`anvil --slots-in-an-epoch 1` (so `safe` is the newest block minus one, `finalized` minus two), `forge` 1.5.1,
`cast`, Rust 1.95, debug build. Servers are the compiled binary (`CARGO_BIN_EXE_creabuzz-key-server`) with
`CREABUZZ_KS_BLOCK_TAG=safe`, `CREABUZZ_KS_ACCESS_CACHE=0`, limits off. The fixture uses anvil's published development
keys; they hold no value outside a local chain.

### Where the numbers came from

- Seal time and header size: printed by the test (`sealed a 32-byte period key to 3 servers (2 needed) in ...; header 532 bytes as base64`).
- Per-share times: the `num one share from one server, 25 runs` line.
- Gas of `hasAccess`: `forge test --match-test test_memberInThePeriodHasAccess -vvvv` (20,257 cold, 5,757 warm).

</details>
