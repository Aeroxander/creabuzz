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
