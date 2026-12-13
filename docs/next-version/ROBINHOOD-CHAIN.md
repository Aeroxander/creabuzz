# Deploying on Robinhood Chain: what we know and what we still must check

Status: research, checked on 2026-12-12. Branch `ops`. Nothing was deployed and no transaction was sent.
Reads with [ACCESS-AND-PAYMENTS.md](ACCESS-AND-PAYMENTS.md) (the sales contract) and
[DEPLOY-TEST-NETWORK.md](DEPLOY-TEST-NETWORK.md) (today's deploy steps, written for Sepolia).

**How to read the marks.** "Verified (docs)" means I read it on the cited page. "Verified (measured)" means I asked the live public
mainnet node (`https://rpc.mainnet.chain.robinhood.com`, no key needed) on 2026-12-12 with read-only calls, or read Ethereum state
through a public Ethereum node. "Not verified" says how to check. The measured numbers are one sample on one day.

## 1. The short answer

- Robinhood Chain is live (mainnet since 1 July 2026) and runs Arbitrum's Nitro software. Gas is paid in ETH. **Verified.**
- Our contracts need no change to compile or run there: `evm_version = "cancun"` works, and none of `contracts/seal/src` or
  `contracts/pot/src` reads `block.number`, `blockhash` or `prevrandao` (the three things that behave differently). **Verified
  (measured, and by searching our source).**
- The dollar token, USDG, supports both signed-approval standards (`permit` and `receiveWithAuthorization`). A buyer who holds only
  USDG can sign, and anyone holding ETH can submit. **Verified (measured, with a throwaway key; see 5).**
- Three real risks: the issuer can pause or freeze USDG (6), the chain operator may block addresses (8), and the test network has
  no USDG at the mainnet address, so a test dollar is still needed (5, 9).
- **One open owner decision gates any deploy: the size of `AccessSales`** (6 and 10, item 0). It is 33,314 bytes of runtime code (40,216 of creation code), over the limit of
  Ethereum, Sepolia and a stock anvil, so today it can only go where the 96 KB limit is real. Measured 2026-12-12: the 96 KB limit is real (below); a real deploy of our bytecode there: not tried.

## 2. The network

| Fact | Value | Mark and source |
|---|---|---|
| What it is | An Arbitrum chain run by Robinhood; the docs say "Arbitrum Dedicated Blockchains" and never write the word Orbit. The node reports `nitro/v3.13.0-rc.9` (a release candidate) | Verified (docs, measured). [chain home](https://docs.robinhood.com/chain/) |
| Testnet opened | 10 Feb 2026 | Verified. [Robinhood newsroom](https://robinhood.com/us/en/newsroom/robinhood-chain-launches-public-testnet), [Arbitrum blog](https://blog.arbitrum.io/robinhood-chain-testnet/) |
| Mainnet opened | 1 July 2026 | Verified by news reports only ([The Block](https://theblock.co/news/business/2026-07-01-robinhood-chain-goes-live-mainnet-alongside-24-7-tokenized-stocks-lighter-perps-planned-crypto-agentic-trading-406918)); Robinhood's own pages I read give no date |
| Chain id, mainnet | 4663 (0x1237) | Verified (docs, measured). [connecting](https://docs.robinhood.com/chain/connecting) |
| Chain id, testnet | 46630 | Verified (docs, measured) |
| Public RPC | `https://rpc.mainnet.chain.robinhood.com`, `https://rpc.testnet.chain.robinhood.com`. Docs: "rate-limited and not recommended for production use"; no numbers given | Verified (docs). Limits: not verified (load test) |
| Provider RPC | Alchemy `robinhood-mainnet.g.alchemy.com/v2/<key>` (also testnet, and websocket); Chainstack, Tatum, GetBlock also list it | Verified (docs for Alchemy; search for the rest) |
| Public websocket RPC | None listed. Only a sequencer feed: `wss://feed.mainnet.chain.robinhood.com` and a delayed copy about 500 ms behind | Verified (docs). [notices](https://docs.robinhood.com/chain/notices-and-upgrades) |
| Explorer | Mainnet `robinhoodchain.blockscout.com`, testnet `explorer.testnet.chain.robinhood.com` (Blockscout). My scripted calls to its API got a bot check (403) | Verified (docs). Verifying source from `forge`: not verified, try it on testnet |
| Native token | ETH | Verified (docs) |
| Faucet (testnet) | `faucet.testnet.chain.robinhood.com` (from a search snippet of Robinhood's support page); Alchemy's faucet gives 0.1 ETH per day. The official docs pages I read list no faucet | Not verified; open the pages |
| Software now | `ArbSys.arbOSVersion()` returned 116. I believe ArbOS adds 55 to its number, so ArbOS 61 | Measured; the offset is not verified |

## 3. Time, blocks and finality

| Fact | Value | Mark and source |
|---|---|---|
| L2 block time | About 0.11 s on the main network (10,000 blocks took 1,095 s; 100 blocks took 12 s). About 790,000 blocks a day. **The testnet is slower: about 0.2 s** (1,000 blocks took 203 s and 216 s, two readings on 2026-12-13, by `scripts/robinhood-readiness.mjs`) | Verified (measured) |
| `block.number` inside a contract | **The Ethereum block number, roughly**, not the chain's block number. It moved from 26,550,332 to 26,550,342 between two reads, while the chain's own number was 136,393,332 | Verified (docs, measured with a probe contract in an `eth_call`). [Robinhood differences](https://docs.robinhood.com/chain/differences-from-ethereum), [Arbitrum](https://docs.arbitrum.io/build-decentralized-apps/arbitrum-vs-ethereum/block-numbers-and-time) |
| Real L2 block number | `ArbSys(0x64).arbBlockNumber()`, or the RPC `eth_blockNumber` | Verified (docs, measured: the two matched) |
| `block.timestamp` | The sequencer's own clock, never decreasing. Arbitrum allows it to differ from real time by up to 24 hours back and 1 hour ahead. It is not tied to the Ethereum block time | Verified (docs). One sample was within a few minutes of my own clock (the gap included the minutes between my calls) |
| `prevrandao` / `difficulty` | Constant 1. Not a random source | Verified (docs, measured) |
| Soft confirmation | Under a second. The sequencer has ordered the transaction; it is lost only if the sequencer posts a different order, or after a long outage and a forced inclusion | Verified. [finality](https://docs.robinhood.com/chain/transaction-finality), [Arbitrum finality](https://docs.arbitrum.io/how-arbitrum-works/deep-dives/finality) |
| Posted to Ethereum, then Ethereum-final | "Minutes", then about 13 minutes more (docs) | Verified (docs) |
| `safe` block tag | Works on the RPC. Two samples: 603 s and 785 s behind `latest` (5,400 blocks). Arbitrum's pages do not define the tag for a child chain; it looks like "posted in an Ethereum block that Ethereum calls safe" | Measured; meaning not verified |
| `finalized` block tag | Works. Two samples: 969 s and 1,164 s behind. About 6 minutes after `safe` | Measured; meaning not verified |
| Withdrawals to Ethereum | 7-day challenge period, then a claim on Ethereum (costs Ethereum gas). Deposits "typically within 10 minutes". Faster third-party routes (LayerZero/Stargate, CCIP, Relay, Across) take seconds to minutes | Verified (docs). [bridging](https://docs.robinhood.com/chain/bridging) |
| Sequencer outage | Anyone can force a message in through the Delayed Inbox on Ethereum. I read the chain's inbox on Ethereum: wait of **28,800 Ethereum blocks (about 4 days, 345,600 s)**, not Arbitrum One's 24 hours. The shorter-wait buffer exists but is set to a value (2^32) that means "off" | Verified (measured, [SequencerInbox](https://etherscan.io/address/0xBd0D173EEb87D57A09521c24388a12789F33ba96) `maxTimeVariation()` and `buffer()`). General rules: [Arbitrum forced transactions](https://docs.arbitrum.io/how-arbitrum-works/deep-dives/forced-transactions) |
| Data on Ethereum is posted as | Not verified (blobs or calldata; rollup or AnyTrust). Check the chain's config or ask `chain-developers-group@robinhood.com` | Not verified |

What this means for us:

1. **Time in contracts is safe.** `AccessSales` and the pot use `block.timestamp` only. A skew of up to an hour is small beside 30-day
   periods and the 3-day-before and 7-day-after renewal window.
2. **Anything off-chain that counts blocks must be re-tuned.** Our key-server settings were written for Ethereum-like timing:
   "`eth_call` at a block a few blocks behind the head" (a few blocks is now under a second) and `BUZZ_CHAIN_LOG_RANGE` of 2,000
   blocks (about 4 minutes of chain, so a year of history is about 1,500 log calls). Switch to seconds, not blocks.
3. **The 4-day force-inclusion wait fits inside the 7-day late-renewal window**, so a long sequencer outage need not strand a
   renewal, but only someone who pays Ethereum gas and calls the inbox can use it (see 8).

## 4. Gas and cost

| Fact | Value | Mark and source |
|---|---|---|
| Fee parts | L2 execution plus a data fee for posting to Ethereum, both inside the gas you pay. `eth_estimateGas` includes both | Verified. [gas and fees](https://docs.robinhood.com/chain/gas-and-fees), [Arbitrum](https://docs.arbitrum.io/how-arbitrum-works/gas-fees) |
| Gas price now | Minimum 0.02 gwei (`getMinimumGasPrice()` = 20,000,000 wei); the node's price and the latest base fee were both about 0.0201 gwei. Testnet minimum 0.01 gwei | Verified (measured) |
| Plain ETH transfer | 21,000 gas, about 0.00000042 ETH | Measured (`eth_estimateGas`) |
| A 200,000-gas call | About 0.000004 ETH. At a placeholder 2,000 dollars per ETH that is under one cent. The ETH price is my assumption, not a quote | Computed from the measured gas price |
| Data fee right now | **Read as zero**: `getL1BaseFeeEstimate()` = 0 and the NodeInterface split gave 0 for a 68-byte call. The pricing surplus is positive. I do not trust zero to last | Measured; why it is zero: not verified |
| Data-cost rule change | EIP-7623 (dearer large calldata) went live on mainnet on 2 Dec 2026 | Verified (docs). [notices](https://docs.robinhood.com/chain/notices-and-upgrades) |
| Gas limits | Per-transaction cap 32,000,000 (`getMaxTxGasLimit()`); block gas limit 1.1259e15 (very large) | Verified (measured) |
| `approve` on USDG | `eth_estimateGas` 58,560 for an approve-shaped call through the token's proxy. Pins in `AccessSalesGas.t.sol` count only our own calls; the token's share is extra | Measured |

Cost is not the concern: a renewal is far cheaper than any plausible fee share. The point is that the gas **token** is ETH, so a buyer
or operator needs a little ETH (or a sponsor, see 7).

## 5. The dollar token (USDG)

Issued by Paxos. Robinhood's docs list it as the only stablecoin named on the chain home page. No native USDC was found
(search only; DeFiLlama's chain page also does not list one).

| Fact | Value | Mark and source |
|---|---|---|
| Mainnet address | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` (a proxy; implementation `0x68184c449e1a8f34fa18d289737129fd27b66f8f`) | Verified (docs: [token contracts](https://docs.robinhood.com/chain/contracts); measured: code present) |
| Name, symbol, decimals | "Global Dollar", USDG, **6 decimals** | Verified (measured) |
| Supply | About 649.7 million USDG at the time (`totalSupply()`) | Measured |
| EIP-2612 `permit` | Present, both the (v, r, s) form and the one-signature-bytes form (so smart-contract wallets can sign). Signing domain: name "Global Dollar", **version "1"**, chain id 4663, the proxy address; domain separator `0x7a3d7400…2036` | **Verified (measured):** a `permit` signed by a throwaway key was accepted by an `eth_call` (no transaction, no state change). Version "2" was rejected. Paxos README: [usdg-contract](https://github.com/paxosglobal/usdg-contract) |
| EIP-3009 | `transferWithAuthorization`, `receiveWithAuthorization` (both signature forms), `cancelAuthorization`, `authorizationState`, and a batch call are present. A `receiveWithAuthorization` signed by the throwaway key was accepted by an `eth_call` made from the payee address (a value-0 test) | Verified (measured) |
| Pause and freeze | `paused()` and `isFrozen(address)` exist and read false. Paxos can pause all transfers and approvals, and freeze (and wipe) one address | Verified (README, measured). Who holds the roles on this chain: not verified (the admin address in the Ethereum README does not hold the admin role here) |
| Upgradable | Behind a proxy; Paxos can change the code. Calling an unknown function reverts with `0x800ab12c` | Measured |
| Wrapped ETH | `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73` | Verified (docs, measured) |
| Testnet dollar | **No code at the mainnet USDG address on the testnet.** Its testnet dollar address is not in the docs pages I read | Not verified: ask Robinhood or search the explorer |

How the two standards fit our contract:

- **Subscriptions need an allowance** (the contract pulls once per period). So the signed route for them is `permit` (a reusable,
  capped allowance), not 3009.
- `receiveWithAuthorization` can only be submitted by the payee itself, so it works for a one-time buy paid into `AccessSales` and
  cannot be front-run. `transferWithAuthorization` can be front-run by anyone who sees the signature; do not use it with a contract payee.
- `AccessSales` itself only calls `transferFrom` (it never calls `permit`). The signed buy is **built** since this wave:
  `AccessOrders.fill` (a buyer's EIP-712 order, an optional `permit`) calls `AccessSales.buyFor`
  ([OPERATOR-RENEWALS.md](OPERATOR-RENEWALS.md) section 8 and 16). **Not tested against the real USDG**: it was tested with a mock
  dollar that has both permit forms. The `permit` signing domain above was measured against USDG with a throwaway key through
  `eth_call`, but the bytes-form selector that `AccessOrders` assumes, a zero-value permit, and pause and freeze behaviour were not.

## 6. Things that touch every contract here

| Fact | Value | Mark and source |
|---|---|---|
| Opcodes (tested by running tiny contracts in `eth_call`) | `PUSH0`, `TSTORE`/`TLOAD`, `MCOPY`, `BLOBHASH` (returns 0) all work. **`BLOBBASEFEE` is rejected** ("not supported on Arbitrum"). `CLZ` (a newer opcode) also ran | Verified (measured). `PUSH0`: [Arbitrum Solidity support](https://docs.arbitrum.io/build-decentralized-apps/arbitrum-vs-ethereum/solidity-support) |
| Is `solc 0.8.37` with `evm_version = cancun` safe? | **Yes for our code.** Cancun only emits `BLOBBASEFEE` if source uses `block.blobbasefee`, and we never do (searched). Keep that rule: add a test or lint if anyone adds it | Verified (measured, source search). A real deployment of our bytecode: not tried |
| Contract size | Docs: 96 KB limit, 192 KB init code (Ethereum: 24 KB). **`AccessSales` is 33,314 bytes of runtime code (40,216 of creation code), over the 24,576 limit of Ethereum, Sepolia and a stock anvil.** It deploys only where the 96 KB limit is real (`contracts/seal/foundry.toml` carries `code_size_limit = 49152`, marked TEMPORARY, for forge; a node and `forge script` need `--code-size-limit 49152`, see `scripts/seal-deploy-size.mjs`) | Docs verified; the size is measured; **a real deploy on this chain: not tried.** Measured 2026-12-12 with `eth_estimateGas` of a create that returns N zero bytes: the testnet accepts 30,000, 60,000 and 94,208 bytes and refuses 102,400 with `max code size exceeded: code size 102400 limit 98304`; mainnet accepts 30,000 (larger sizes were rate-limited, not tried); a 40,000-byte init code is accepted on the testnet. So the 33,314-byte `AccessSales` fits both |
| Precompiles | Arbitrum adds `ArbSys` 0x64, `ArbGasInfo` 0x6C, `NodeInterface` 0xC8 and others, and I called them. The standard Ethereum ones (ecrecover and the rest), P256 (0x100) and BLS were not tested with real inputs | Verified for the Arbitrum ones ([protocol contracts](https://docs.robinhood.com/chain/protocol-contracts), measured); the rest not verified (call each with a known test vector) |
| `msg.sender` from Ethereum | A message sent from an Ethereum contract arrives with an aliased sender | Verified (docs). We have no Ethereum-to-chain calls |
| `CREATE2` deployer `0x4e59…956C` | Code present (69 bytes, the standard size), mainnet and testnet | Measured; hash not compared |
| Multicall3 `0xcA11…CA11` | Code present, 3,808 bytes (the standard size), mainnet and testnet. The docs list their own "L2 Multicall" `0x2cAC…DaD1` instead | Measured; hash not compared |
| Permit2 `0x0000…78BA3` | Listed in the docs and code present (9,152 bytes), mainnet and testnet | Verified (docs, measured) |
| ERC-4337 EntryPoint | v0.6, v0.7 `0x0000000071727De22E5E9d8BAf0edAc6f37da032` and v0.8 listed; v0.7 code present on both networks | Verified (docs, measured). [account abstraction](https://docs.robinhood.com/chain/account-abstraction) |

## 7. Paying when you hold no ETH

| Route | State | Mark |
|---|---|---|
| A relayer or operator submits a signed buy | Built: `AccessOrders.fill` uses USDG's `permit` (not 3009). Token side verified for `permit` (65-byte form) with a throwaway key; contract side tested with a mock dollar only | Contract side built, not tested against real USDG; the bytes-form selector is assumed |
| ERC-4337 with a paymaster | Docs name Alchemy (Gas Manager) and ZeroDev, plus Safe and Kernel accounts. Needs an account for the buyer, so it is heavier than a signed buy | Verified (docs); never run by us |
| EIP-7702 (an ordinary wallet borrows contract code) | The docs say the chain supports it; no addresses listed | Docs only; not tested |
| MPP and x402 | Not adopted. What we keep is the idea of a signed authorization that anyone may submit | Checked against `https://mpp.dev/llms-full.txt` on 2026-12-12 (in the wave that fixed review findings); the sections are cited in OPERATOR-RENEWALS.md 8.1. x402 itself was not read |

## 8. Rules and risks from the chain operator

- **Anyone may deploy.** Robinhood's pages say anyone can build and deploy contracts; the docs name no allow-list or review.
  [support page](https://robinhood.com/us/en/support/articles/robinhood-chain-mainnet/), [deploy](https://docs.robinhood.com/chain/deploy-smart-contracts).
  Verified (docs); the real deploy and a Blockscout source upload are not tried.
- **Address blocking.** The [Terms](https://docs.robinhood.com/chain/terms-of-service) say Robinhood may restrict or block specific wallet
  addresses, may deny people on sanctions lists or in comprehensively sanctioned places, and may "suspend, restrict, or permanently
  discontinue the Services". So the chain is permissionless in practice, not in law. The ~4-day forced inclusion (3) is the way
  out for a blocked user, but it is expensive and slow. Verified (docs). How often or whether it is used: not verified.
- **Stock-token limits do not cover us.** The jurisdiction limits (not offered in the US, restrictions in Canada, the UK and
  Switzerland) are about stock tokens. Nothing I read restricts stablecoin transfers or payment contracts. Verified (docs); legal advice: not sought.
- **First come, first served sequencing**, so no priority fees buy order. Verified (docs).

The USDG issuer is the bigger lever. A pause stops every renewal at once; because there is no grace, a pause longer than the 7-day
late window ends every subscription it covers **unless the owner runs the pause and unpause runbook of
[OPERATOR-RENEWALS.md](OPERATOR-RENEWALS.md) section 12** (after the token works again: `pause()` then `unpause()`; every missed
renewal window reopens for 7 days from that moment, and each period then restarts from the day it renews). The runbook needs the owner
key to be available and the token to be working first, and **it was tested with a mock token only, not with the real USDG**. A freeze on the `AccessSales` address would hold creators' unclaimed money. Neither
is a bug in our contract; both are risks we accept or reduce and must say in the owner-facing text.

## 9. What stays the same, and what changes in our repo

- `AccessSales` has no chain list. It uses `block.chainid` once, in its seal namespace (`sealNamespace()`, `AccessSales.sol` line 719);
  the EIP-712 signing domain of a buy lives in `AccessOrders` (the chain id and its own address, both fixed at deploy). It deploys as
  it is, apart from the size limit above.
- `contracts/pot` `Launcher` treats only chain ids 31337 and 11155111 as test networks; others must use the real round length. On
  Robinhood's testnet (46630) the pot would run in "real" mode, and `PlayDollar` refuses to deploy there. `contracts/pot` is frozen
  in this wave, so this is a note for a later wave (see 10).
- [DEPLOY-TEST-NETWORK.md](DEPLOY-TEST-NETWORK.md) and the key-server settings are Sepolia-shaped (log range, a few blocks of lag,
  public node). Redo them for this chain before any launch.
- Gas pins: the contract gas numbers in `AccessSalesGas.t.sol` were measured on a local chain. The data fee is extra and varies; do not
  put it in a pin.

## 10. What we decide next

0. **Decide the size of `AccessSales` (owner item, with a gate).** Either ship it Robinhood-only at 33,314 bytes, or make it
   smaller (a separate contract for the read functions and for the carve and list functions, not built; estimated at under 800 bytes
   from the cheap levers alone, so it does not close a 6,266-byte gap without a real split). **Gate: no deploy to any chain, and no
   test-network text that says "deploy", until this is decided.** If Robinhood-only: first prove the 96 KB and 192 KB limits with a real
   deploy of the creation code on 46630 (or `eth_estimateGas` on a contract creation), and keep Sepolia and Ethereum out of the docs
   (DEPLOY-TEST-NETWORK.md says so). The strict EIP-170 test in `AccessSales.t.sol` stays skipped, visibly, until then.
1. **Test on 46630 first.** Deploy `AccessSales` and the pot with a test dollar that has `permit` and the 3009 calls (our own, same
   signing shape as USDG: name, version "1"), because no testnet USDG address is known. Ask Robinhood for one at the same time.
2. **The signed-buy entry point is built** (`AccessOrders` and `AccessSales.buyFor`, on `permit`, which subscriptions need). Still
   to do: test it against USDG's real signing domain and real bytes-form selector (on 46630 with a real or test dollar), and decide
   whether one-time buys should also take `receiveWithAuthorization` (not built).
3. **The key-server finality rule is in seconds, not blocks (built; [LOCK-AND-KEEPER.md](LOCK-AND-KEEPER.md) part C).** Set
   `CREABUZZ_KS_CONFIRM=delay`, `CREABUZZ_KS_CONFIRM_DELAY_SECS=30`, `CREABUZZ_KS_HEAD_REFRESH_MS=500` and, in
   `CREABUZZ_KS_CHECK_RPC_URL`, a second node (a quiet chain and a stuck node look alike without one); leave the block tag unset.
   Use a paid RPC key, not the public node, and one that answers `eth_syncing`: the public node does not (error -32601), and without it a
   quiet chain keeps a buyer waiting ("node failure", a 502) once the purchase block is old enough but nothing newer exists, until another
   block appears. **What a released key is exposed to:** a block 30 s old is not yet in an Ethereum batch
   (`safe` trails by 10 to 13 minutes), so a key released in delay mode is exposed to a sequencer fault or restart for up to about
   13 minutes, not 30 seconds, and a key once released cannot be taken back. The delay only filters out short feed noise. A large
   purchase waiting for `safe` is not built (the named follow-up). Not measured on a real node: whether the chain makes blocks
   while idle (decides whether `CREABUZZ_KS_MAX_HEAD_AGE_SECS` has a safe value), and whether the node keeps state for a block read
   by hash (the server checks this at start and refuses to run if it cannot).
4. **Decide how much issuer risk we accept**: whether the 7-day late window should be longer (a longer window is a contract change;
   the alternative today is the owner's pause and unpause runbook, [OPERATOR-RENEWALS.md](OPERATOR-RENEWALS.md) section 12, which
   needs no code but needs the owner key and a working token, and is tested with a mock token only), whether `renew` should tolerate
   a paused token without penalty, and what the buyer sees when USDG is paused. Owner decision.
5. **Settle the pot's test-network list** (add 46630 or keep Sepolia for pot tests); a later wave, since `contracts/pot` is frozen now.
6. **Close the open checks before mainnet**: real deploy and Blockscout upload; what `safe` and `finalized` mean here; why the data fee
   reads zero; public-node rate limits; who holds USDG's admin and pause roles; data posted as blobs or not; legal view of address blocking.
