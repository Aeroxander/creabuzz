# Vendored Seal crypto

Source: [MystenLabs/seal](https://github.com/MystenLabs/seal) `crates/crypto/src`,
commit `0bd97cd093d23cea300a7ad6a00c0d4ce48ec377` (workspace version 0.6.17).
License: Apache-2.0, see `LICENSE-SEAL`.

Changes from upstream, kept minimal so updates can be diffed:

- `lib.rs` renamed to `mod.rs`; `crate::` paths rewritten to `crate::seal::`.
- `sui_sdk_types::Address` (and `sui_types::base_types::ObjectID` in tests)
  replaced by `object_id::ObjectID`, a 32-byte id with the same BCS encoding.
- Domain separation tags (`DST_*`) are unchanged, so upstream test vectors
  still pass.

To update: copy the new upstream files over, reapply the two mechanical edits
above, bump the `fastcrypto` rev in `../../Cargo.toml` to upstream's, and run
`cargo test -p buzz-sealed`.

Not changed, on purpose: the `expect(...)` calls upstream uses where an input
length or a non-zero value was just checked (about fourteen, in `polynomial.rs`,
`ibe.rs`, `dem.rs`, `utils.rs`, `elgamal.rs`, `mod.rs`, `tss.rs`). Rewriting them
would make every upstream update a hand merge. Code written for Creaton
(`lib.rs`, `protocol.rs`, `share.rs`, the key server) has none in production paths.

Dropped from the first port (PR #3, branch `pin-encrypt`): `evm.rs` (EIP-2537 point
encodings) and `tests/operator_bond_vectors.rs`, which only the operator bond
contract needs. See `docs/next-version/SEAL-SPIKE.md`.
