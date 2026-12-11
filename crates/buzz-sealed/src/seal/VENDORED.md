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
