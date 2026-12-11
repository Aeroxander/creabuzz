# Running a Creabuzz key server

Paid posts (kind 30201) are sealed to a committee of key servers with Seal's
threshold IBE. A buyer unlocks a post by collecting a key from `t` of the `n`
servers the post was sealed to (2 of 3 today). Each server releases its key
only after `CreabuzzPaywall.hasAccess(buyer, contentId)` returns true on chain.

This page is for the people who run one of those servers.

## What you are trusted with

- **Not leaking keys early.** Any `t` operators together can read every post
  sealed to them. One operator alone cannot. Keep your master seed secret and
  never run a modified server that skips the paywall check.
- **Staying up.** If more than `n - t` operators are down, buyers cannot unlock
  posts until you come back. A post sealed to you can never be re-sealed
  without the creator, so plan to serve keys for as long as posts sealed to
  you are on sale.
- **Never losing the seed.** If your seed is gone, every post sealed to you
  loses one of its servers for good. With 2 of 3, losing two seeds makes those
  posts unreadable forever.

## Endpoints

- `GET /v1/service`: service id, public key and proof of possession.
- `POST /v1/fetch_key`: the operator's IBE key for posts the buyer paid for,
  encrypted to the buyer. Desktop and CLI use this.
- `POST /v1/fetch_share`: the same checks, but the server opens its own
  share of one post's key and returns it NIP-44 encrypted to the buyer. Phones
  use this, since they have no pairing library. It reveals nothing the
  operator could not compute anyway.
- `GET /health`.

Both key routes share the per-IP and per-buyer rate limits.

## Setup

```bash
# 1. Generate a master seed. Store it in your secret manager, and keep an
#    offline backup (paper or a hardware-encrypted drive) in a second place.
creabuzz-key-server generate
#   CREABUZZ_KS_SEED=<64 hex chars>     keep secret
#   public_key=<hex>                    publish

# 2. Run the server (Docker image built from Dockerfile.key-server).
docker build -f Dockerfile.key-server -t creabuzz-key-server .
docker run -d --name keys -p 127.0.0.1:2024:2024 \
  -e CREABUZZ_KS_SEED \
  -e CREABUZZ_KS_SERVICE_ID=0x<32 bytes, agreed with the Creabuzz team> \
  -e CREABUZZ_KS_CHAIN_ID=8453 \
  -e CREABUZZ_KS_PAYWALLS=0x<paywall> \
  -e CREABUZZ_KS_RPC_URL=https://<your own Base node or provider> \
  -e CREABUZZ_KS_TRUST_XFF=1 \
  creabuzz-key-server

# 3. Put it behind TLS (Caddy, nginx, a cloud load balancer) at an https URL
#    and check it from outside.
creabuzz-key-server probe https://keys.example.com
```

`probe` fetches `/health` and `/v1/service` and verifies the proof of
possession, so it catches a wrong seed or a broken proxy. The Docker image
runs it as its health check against itself.

### Configuration

| variable | meaning | default |
| --- | --- | --- |
| `CREABUZZ_KS_SEED` | master seed, hex. Secret. | required |
| `CREABUZZ_KS_SERVICE_ID` | your operator id, 32 bytes hex | required |
| `CREABUZZ_KS_CHAIN_ID` | chain the paywall lives on (8453 Base, 84532 Base Sepolia) | required |
| `CREABUZZ_KS_PAYWALLS` | paywall addresses, comma-separated | required |
| `CREABUZZ_KS_RPC_URL` | your JSON-RPC endpoint | required |
| `CREABUZZ_KS_BLOCK_TAG` | block tag for `hasAccess` | `safe` |
| `CREABUZZ_KS_ERC6492_VALIDATOR` | validator for counterfactual smart accounts | unset |
| `CREABUZZ_KS_BIND` | listen address | `0.0.0.0:2024` |
| `CREABUZZ_KS_IP_PER_MIN` | key requests per minute per client IP | `120` |
| `CREABUZZ_KS_BUYER_PER_MIN` | key requests per minute per buyer | `60` |
| `CREABUZZ_KS_ACCESS_CACHE` | positive access answers kept in memory | `100000` |
| `CREABUZZ_KS_TRUST_XFF` | `1` to rate limit by the last `X-Forwarded-For` entry | off |

Set `CREABUZZ_KS_TRUST_XFF=1` only when the server is reachable through your
own proxy alone. Otherwise clients can pick the IP they are limited by.

### Your own RPC

Use an RPC endpoint you control or pay for, not the same one as the other
operators. If every operator reads from one provider, that provider decides
who gets keys. Read at `safe` (the default): a purchase seen at `latest` can
still be reorganised away, and a key released for it cannot be taken back.
On Base `safe` lags `latest` by roughly a minute, which is the unlock delay
buyers see.

## Monitoring

- Alert when `probe` fails from outside your network.
- Watch the logs for `key request refused` with `upstream:` errors. Those mean
  your RPC is failing and buyers are being turned away.
- A sustained rise in `rate limited` lines is either abuse or limits set too
  low for real traffic.
- Nothing in the logs is secret: they hold buyer addresses and post counts,
  never keys.

## Rotating and leaving

There is no key rotation for posts already sealed: they stay sealed to your
current public key. To leave, tell the Creabuzz team, stop being listed for new
posts (and call `OperatorBond.requestExit()` if you are bonded), and keep
serving keys for existing posts until they are re-published or the creators
agree they can lapse.

## Bonded operators (OperatorBond)

`contracts/src/OperatorBond.sol` lets more operators join without a manual
agreement. An operator registers its service id, https URL and master public
key (EIP-2537 encoding, produced by `buzz_sealed::evm::g2_to_eip2537`) with a
stake. Clients seal new posts to operators that `activeOperators()` lists.

Anyone holding a key you released for a post with `accessCount == 0` (nobody
bought it and the creator granted nobody) can call `slashEarlyRelease` with
that key. The contract checks it against your public key with the EIP-2537
pairing precompile. Half your stake goes to the reporter and half is burned.

The proof only covers that case. Releasing a key to a non-buyer for a post
that already has buyers looks the same on chain as a buyer sharing the post,
so it cannot be slashed. That is why the committee still starts with named
partners. `requestExit` starts a 14-day unbonding period during which you can
still be slashed. Reporters' transactions are public, so a reporter can be
front-run for the reward. The slash still happens either way.

## Before mainnet

Do not take real payments until each of these is done and recorded:

1. An external review of `CreabuzzPaywall.sol`, `OperatorBond.sol` and
   `BLS12381.sol`, plus the key server's request path
   (`crates/creabuzz-key-server`, `crates/buzz-sealed/src/protocol.rs`).
2. `forge test` passes in CI, including the RFC 9380 hash-to-curve vectors and
   the slash test that uses keys from the Rust Seal code.
3. Three operators run by different organisations, on different clouds, with
   different RPC providers, each with an offline seed backup they have tested
   by restoring it into a throwaway server and running `probe`.
4. The desktop app's operator names (`BUZZ_SEALED_OPERATOR_NAMES`) are the
   real organisation names, so buyers see who holds the keys.
5. Legal: whoever runs a key server is helping deliver paid content. Each
   operator should check what that means where they are (content liability,
   sanctions screening of buyers, takedown requests) before going live. This
   page is not legal advice.
