# Creabuzz contracts

`CreabuzzPaywall` records who paid for which sealed post (kind 30201). Seal key
servers (`crates/creabuzz-key-server`) call `hasAccess(buyer, contentId)` before
releasing a key share. The contract has no owner and no upgrade path on purpose.

```bash
cd contracts
forge install foundry-rs/forge-std --no-git
forge test
```

The Seal namespace a client must seal under is `sealNamespace()`, which equals
`buzz_sealed::paywall_namespace(chain_id, address)` in Rust.

## Deploy

```bash
cd contracts
PAYWALL_FEE_RECIPIENT=0x... forge script script/DeployPaywall.s.sol \
  --rpc-url https://sepolia.base.org --account deployer --broadcast --verify
```

USDC is picked automatically on Base (8453) and Base Sepolia (84532). Set
`PAYWALL_TOKEN` elsewhere. Mainnet waits for the external review listed in the
operator runbook (`docs/sealed-operators.md`).

## Try it on Base Sepolia

1. Deploy as above and note the address.
2. Run three key servers: `CREABUZZ_KS_RPC_URL=https://sepolia.base.org
   CREABUZZ_KS_PAYWALLS=0x<paywall> scripts/sealed-devnet.sh`.
3. Creator publishes and lists in one step:
   `buzz sealed publish --file post.md --price 1000000 --paywall 0x<paywall>
   --chain-id 84532 --rpc-url https://sepolia.base.org` with
   `BUZZ_EVM_PRIVATE_KEY` and `BUZZ_SEALED_OPERATORS` set.
4. Buyer (Base Sepolia USDC from the Circle faucet, plus a little ETH for gas):
   `buzz sealed buy --event <id> --rpc-url https://sepolia.base.org --wait-tag latest`,
   then `buzz sealed unlock --event <id> --out post.md`.
