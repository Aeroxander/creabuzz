//! Client side of Creabuzz sealed (paid) posts, shared by the CLI and the
//! desktop app.
//!
//! - [`post`]: seal a file into a kind-30201 post, and open one.
//! - [`keys`]: discover key servers and collect key shares.
//! - [`paywall`]: list, buy and check access on `CreabuzzPaywall`.
//! - [`registry`]: the `OperatorBond` operator registry and its fraud proof.
//! - [`evm`]: the RLP, transaction signing and JSON-RPC underneath.
//!
//! Nothing here talks to the relay or Blossom: callers sign and publish
//! events and move blobs with their own clients.

pub mod evm;
pub mod keys;
pub mod paywall;
pub mod post;
pub mod registry;

use buzz_evm_auth::personal_sign_digest;
use k256::ecdsa::SigningKey;

pub use buzz_evm_auth::EvmAddress;
pub use buzz_sealed::evm::g1_compressed_to_eip2537;
pub use keys::{KeyFetchReport, KeyServer};
pub use paywall::{Listing, Paywall, Purchase};
pub use post::{check_post, open_post, prepare_post, CheckedPost, PostInput, PreparedPost};
pub use registry::{RegisteredOperator, Registry};

/// Errors from sealed-post client operations.
#[derive(Debug, thiserror::Error)]
pub enum ClientError {
    /// Sealing or opening failed.
    #[error(transparent)]
    Sealed(#[from] buzz_sealed::SealedError),
    /// The post's tags or header are inconsistent.
    #[error("invalid sealed post: {0}")]
    InvalidPost(String),
    /// A key server failed or misbehaved.
    #[error("key server: {0}")]
    KeyServer(String),
    /// Too few key servers released a share.
    #[error("got {} of {} keys needed: {}", .0.received, .0.threshold, .0.failures.join("; "))]
    NotEnoughKeys(KeyFetchReport),
    /// JSON-RPC failure.
    #[error("rpc: {0}")]
    Rpc(String),
    /// The RPC serves a different chain than the paywall's.
    #[error("rpc is on chain {got}, the paywall is on chain {expected}")]
    WrongChain {
        /// Paywall chain.
        expected: u64,
        /// RPC chain.
        got: u64,
    },
    /// The paywall refused or the buyer cannot pay.
    #[error("paywall: {0}")]
    Paywall(String),
    /// A transaction reverted.
    #[error("transaction reverted: {0}")]
    Reverted(String),
    /// Waited too long.
    #[error("timed out waiting for {0}")]
    Timeout(String),
    /// Signing failed.
    #[error("signing: {0}")]
    Signing(String),
}

/// Keccak-256.
pub(crate) fn keccak256(data: &[u8]) -> [u8; 32] {
    <sha3::Keccak256 as sha3::Digest>::digest(data).into()
}

/// `keccak256(abi.encode(creator, salt))`, as `CreabuzzPaywall.contentIdFor`.
pub fn content_id_for(creator: &EvmAddress, salt: &[u8; 32]) -> [u8; 32] {
    let mut encoded = [0u8; 64];
    encoded[12..32].copy_from_slice(creator.as_bytes());
    encoded[32..].copy_from_slice(salt);
    keccak256(&encoded)
}

/// EIP-191 `personal_sign` with a raw key, as `0x`-hex `r || s || v`.
pub fn sign_personal(key: &SigningKey, message: &str) -> Result<String, ClientError> {
    let digest = personal_sign_digest(message.as_bytes());
    let (sig, recid) = key
        .sign_prehash_recoverable(&digest)
        .map_err(|e| ClientError::Signing(e.to_string()))?;
    let mut bytes = sig.to_bytes().to_vec();
    bytes.push(if recid.is_y_odd() { 28 } else { 27 });
    Ok(format!("0x{}", hex::encode(bytes)))
}

/// Parses a 32-byte hex value, with or without `0x`.
pub fn parse_bytes32(s: &str) -> Option<[u8; 32]> {
    hex::decode(s.trim().strip_prefix("0x").unwrap_or(s.trim()))
        .ok()
        .and_then(|b| b.try_into().ok())
}

#[cfg(test)]
mod e2e_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn personal_sign_matches_eth_account() {
        // eth-account 0.13.4: Account.sign_message(encode_defunct(text="hello"), b"\x07" * 32)
        let key = SigningKey::from_slice(&[7u8; 32]).unwrap();
        assert_eq!(
            sign_personal(&key, "hello").unwrap(),
            "0x3bec60515e55dde04df73fb8583955ab62739c7e861d021f08bbbe98421c75826fe631634acaeb766e\
             2a1319e647a5c8791302dfbcb3f45efd8bf5bda3accff01c"
        );
    }

    #[test]
    fn content_id_matches_solidity_abi_encode() {
        // keccak256(abi.encode(address(1), bytes32(uint256(2))))
        let creator = EvmAddress::parse("0x0000000000000000000000000000000000000001").unwrap();
        let mut salt = [0u8; 32];
        salt[31] = 2;
        let mut expected_input = [0u8; 64];
        expected_input[31] = 1;
        expected_input[63] = 2;
        assert_eq!(content_id_for(&creator, &salt), keccak256(&expected_input));
    }
}
