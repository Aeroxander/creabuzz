//! Backer-gated content encryption for Creaton.
//!
//! A creator encrypts a post once. The file key is split t-of-n across key
//! servers with Seal's identity-based encryption, so the post can later be
//! unlocked by any `t` key servers, each of which releases its share only after
//! the paywall contract says the buyer paid. Neither the creator nor any single
//! key server is needed, or able, to unlock a post alone.
//!
//! The cryptography lives in [`seal`], a vendored copy of the `crypto` crate
//! from [MystenLabs/seal](https://github.com/MystenLabs/seal) (Apache-2.0, see
//! `src/seal/LICENSE-SEAL`). Its only change is that Sui object ids are
//! replaced by the chain-agnostic [`ObjectID`]. Domain separation tags are
//! kept as upstream so upstream test vectors still apply.
//!
//! # Identities
//!
//! Seal derives one key per identity `namespace || inner_id`. Creabuzz uses:
//!
//! - `namespace` = [`paywall_namespace`]`(chain_id, paywall_address)`
//! - `inner_id`  = the 32-byte `contentId` registered in the paywall contract
//!
//! # Flow
//!
//! 1. Creator: [`seal_content`] → upload [`SealedContent::ciphertext`] to
//!    Blossom, publish [`header_to_base64`] next to it. No Nostr kind is allocated for this yet.
//! 2. Buyer pays the paywall contract.
//! 3. Buyer requests keys from at least `threshold` key servers.
//! 4. Buyer: [`open_content`] with the returned user secret keys.

#![deny(unsafe_code)]

pub mod protocol;
pub mod seal;
pub mod share;

use std::collections::HashMap;

use base64::Engine as _;
use sha3::{Digest, Keccak256};

pub use seal::ibe::{MasterKey, PublicKey, UserSecretKey};
pub use seal::{EncryptedObject, ObjectID};

use seal::dem::Aes256Gcm;
use seal::{
    create_full_id, seal_decrypt, seal_encrypt, EncryptionInput, IBEPublicKeys, IBEUserSecretKeys,
    KEY_SIZE,
};

/// Length of a content id in bytes: a 32-byte plan id then a big-endian `u32` period.
pub const CONTENT_ID_LENGTH: usize = 36;

/// Length of a plan id in bytes.
pub const PLAN_ID_LENGTH: usize = 32;

/// Builds the content id of one plan period: `plan ‖ period` (period as 4 bytes, big endian).
///
/// This is the `contentId` the access contract's `hasAccess(address,bytes)` receives. One
/// key per plan and period means a person who may read period 3 learns nothing about period 4.
pub fn plan_content_id(plan: &[u8; PLAN_ID_LENGTH], period: u32) -> [u8; CONTENT_ID_LENGTH] {
    let mut id = [0u8; CONTENT_ID_LENGTH];
    id[..PLAN_ID_LENGTH].copy_from_slice(plan);
    id[PLAN_ID_LENGTH..].copy_from_slice(&period.to_be_bytes());
    id
}

/// Splits a content id built by [`plan_content_id`] back into its plan and period.
pub fn split_content_id(id: &[u8; CONTENT_ID_LENGTH]) -> ([u8; PLAN_ID_LENGTH], u32) {
    let mut plan = [0u8; PLAN_ID_LENGTH];
    plan.copy_from_slice(&id[..PLAN_ID_LENGTH]);
    let mut period = [0u8; 4];
    period.copy_from_slice(&id[PLAN_ID_LENGTH..]);
    (plan, u32::from_be_bytes(period))
}

/// Errors from sealing or opening content.
#[derive(Debug, thiserror::Error)]
pub enum SealedError {
    /// Threshold is zero, exceeds the number of operators, or no operators given.
    #[error("invalid threshold {threshold} for {operators} operators")]
    InvalidThreshold {
        /// Requested threshold.
        threshold: u8,
        /// Number of operators supplied.
        operators: usize,
    },
    /// More operators than Seal supports (255).
    #[error("too many operators: {0}")]
    TooManyOperators(usize),
    /// The header could not be decoded or is not a Creabuzz header.
    #[error("invalid sealed header: {0}")]
    InvalidHeader(String),
    /// Fewer than `threshold` valid keys, inconsistent shares, or a wrong key.
    #[error("could not recover the content key")]
    KeyRecovery,
    /// The ciphertext failed authentication.
    #[error("ciphertext failed authentication")]
    Decryption,
    /// A point or field element in an external encoding was malformed.
    #[error("invalid input: {0}")]
    InvalidInput(String),
}

/// A key server as the creator sees it when sealing.
#[derive(Clone, Debug)]
pub struct Operator {
    /// The operator's id in the operator registry.
    pub id: ObjectID,
    /// The operator's IBE master public key.
    pub public_key: PublicKey,
}

/// Output of [`seal_content`].
#[derive(Clone, Debug)]
pub struct SealedContent {
    /// Seal header: threshold, operators and the encrypted key shares. Small;
    /// it travels in the Nostr event.
    pub header: EncryptedObject,
    /// AES-256-GCM ciphertext of the content. Large; it goes to Blossom.
    pub ciphertext: Vec<u8>,
}

/// Derives the Seal namespace for a paywall contract:
/// `keccak256(abi.encode(uint256 chainId, address paywall))`.
///
/// Matches what the contract and the key servers compute, so a header sealed
/// for one paywall cannot be unlocked by checking another.
pub fn paywall_namespace(chain_id: u64, paywall: &[u8; 20]) -> ObjectID {
    let mut encoded = [0u8; 64];
    encoded[24..32].copy_from_slice(&chain_id.to_be_bytes());
    encoded[44..64].copy_from_slice(paywall);
    let digest: [u8; 32] = Keccak256::digest(encoded).into();
    ObjectID::new(digest)
}

/// The full identity a key server extracts a key for.
pub fn identity(namespace: &ObjectID, content_id: &[u8; CONTENT_ID_LENGTH]) -> Vec<u8> {
    create_full_id(namespace.inner(), content_id)
}

/// Encrypts `plaintext` so that any `threshold` of `operators` can release it.
///
/// The creator needs nothing after this call: the header and ciphertext are
/// everything a buyer needs besides the operators' keys.
pub fn seal_content(
    namespace: ObjectID,
    content_id: [u8; CONTENT_ID_LENGTH],
    operators: &[Operator],
    threshold: u8,
    plaintext: &[u8],
) -> Result<SealedContent, SealedError> {
    if operators.len() > u8::MAX as usize {
        return Err(SealedError::TooManyOperators(operators.len()));
    }
    if threshold == 0 || threshold as usize > operators.len() {
        return Err(SealedError::InvalidThreshold {
            threshold,
            operators: operators.len(),
        });
    }
    let ids = operators.iter().map(|o| o.id).collect();
    let public_keys =
        IBEPublicKeys::BonehFranklinBLS12381(operators.iter().map(|o| o.public_key).collect());

    let (header, key) = seal_encrypt(
        namespace,
        content_id.to_vec(),
        ids,
        &public_keys,
        threshold,
        EncryptionInput::Plain,
    )
    .map_err(|_| SealedError::InvalidThreshold {
        threshold,
        operators: operators.len(),
    })?;

    let ciphertext = Aes256Gcm::encrypt(plaintext, &content_id, &key);
    Ok(SealedContent { header, ciphertext })
}

/// Decrypts content given user secret keys from at least `threshold` operators.
///
/// `operator_public_keys`, when given, must list every operator in the header
/// in header order; all shares are then checked for consistency, which detects
/// a malicious creator who encrypted different keys to different operators.
/// Pass it whenever the keys are known.
pub fn open_content(
    header: &EncryptedObject,
    ciphertext: &[u8],
    user_secret_keys: HashMap<ObjectID, UserSecretKey>,
    operator_public_keys: Option<&[PublicKey]>,
) -> Result<Vec<u8>, SealedError> {
    let content_id = content_id(header)?;
    let public_keys =
        operator_public_keys.map(|pks| IBEPublicKeys::BonehFranklinBLS12381(pks.to_vec()));
    let key = seal_decrypt(
        header,
        &IBEUserSecretKeys::BonehFranklinBLS12381(user_secret_keys),
        public_keys.as_ref(),
    )
    .map_err(|_| SealedError::KeyRecovery)?;
    let key: [u8; KEY_SIZE] = key.try_into().map_err(|_| SealedError::KeyRecovery)?;
    Aes256Gcm::decrypt(ciphertext, &content_id, &key).map_err(|_| SealedError::Decryption)
}

/// Returns the header's `contentId`, checking it is 32 bytes.
pub fn content_id(header: &EncryptedObject) -> Result<[u8; CONTENT_ID_LENGTH], SealedError> {
    header
        .id
        .as_slice()
        .try_into()
        .map_err(|_| SealedError::InvalidHeader("content id must be 36 bytes".into()))
}

/// Largest base64 header accepted by a key server.
pub const MAX_HEADER_B64_LEN: usize = 16 * 1024;

/// Encodes a header as base64 (standard alphabet) of its BCS bytes, the form
/// used when a header travels in a Nostr event tag.
pub fn header_to_base64(header: &EncryptedObject) -> Result<String, SealedError> {
    let bytes = bcs::to_bytes(header).map_err(|e| SealedError::InvalidHeader(e.to_string()))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Decodes a header produced by [`header_to_base64`] and checks its shape.
pub fn header_from_base64(encoded: &str) -> Result<EncryptedObject, SealedError> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded.trim())
        .map_err(|e| SealedError::InvalidHeader(e.to_string()))?;
    let header: EncryptedObject =
        bcs::from_bytes(&bytes).map_err(|e| SealedError::InvalidHeader(e.to_string()))?;
    content_id(&header)?;
    if !matches!(header.ciphertext, seal::Ciphertext::Plain) {
        return Err(SealedError::InvalidHeader(
            "expected a key-only (Plain) header".into(),
        ));
    }
    Ok(header)
}

#[cfg(test)]
mod tests {
    use super::*;
    use seal::ibe;

    fn operators(n: usize) -> (Vec<Operator>, Vec<MasterKey>) {
        let mut rng = rand::thread_rng();
        let mut ops = Vec::new();
        let mut masters = Vec::new();
        for _ in 0..n {
            let (mk, pk) = ibe::generate_key_pair(&mut rng);
            ops.push(Operator {
                id: ObjectID::random(),
                public_key: pk,
            });
            masters.push(mk);
        }
        (ops, masters)
    }

    #[test]
    fn plan_content_id_is_plan_then_big_endian_period() {
        // The same vector as `test_contentIdIsPlanThenBigEndianPeriod` in contracts/seal.
        let mut plan = [0u8; PLAN_ID_LENGTH];
        plan[31] = 0xab;
        let id = plan_content_id(&plan, 7);
        assert_eq!(
            hex::encode(id),
            "00000000000000000000000000000000000000000000000000000000000000ab00000007"
        );
        assert_eq!(split_content_id(&id), (plan, 7));
        assert_ne!(plan_content_id(&plan, 7), plan_content_id(&plan, 8));
        assert_eq!(plan_content_id(&plan, 0x0102_0304)[32..], [1, 2, 3, 4]);
    }

    #[test]
    fn namespace_matches_abi_encode() {
        // keccak256(abi.encode(uint256(8453), address(0x1111…11)))
        let ns = paywall_namespace(8453, &[0x11; 20]);
        let mut encoded = Vec::new();
        encoded.extend([0u8; 30]);
        encoded.extend(8453u16.to_be_bytes());
        encoded.extend([0u8; 12]);
        encoded.extend([0x11; 20]);
        let expected: [u8; 32] = Keccak256::digest(&encoded).into();
        assert_eq!(ns.into_inner(), expected);
        assert_ne!(ns, paywall_namespace(84532, &[0x11; 20]));
    }

    #[test]
    fn two_of_three_round_trip() {
        let (ops, masters) = operators(3);
        let ns = paywall_namespace(84532, &[0xab; 20]);
        let content_id = [9u8; CONTENT_ID_LENGTH];
        let sealed = seal_content(ns, content_id, &ops, 2, b"paid post body").unwrap();

        let encoded = header_to_base64(&sealed.header).unwrap();
        let header = header_from_base64(&encoded).unwrap();

        let id = identity(&ns, &content_id);
        let keys: HashMap<_, _> = [0, 2]
            .into_iter()
            .map(|i| (ops[i].id, ibe::extract(&masters[i], &id)))
            .collect();
        let pks: Vec<_> = ops.iter().map(|o| o.public_key).collect();

        let plain = open_content(&header, &sealed.ciphertext, keys, Some(&pks)).unwrap();
        assert_eq!(plain, b"paid post body");
    }

    #[test]
    fn one_key_is_not_enough() {
        let (ops, masters) = operators(3);
        let ns = paywall_namespace(84532, &[0xab; 20]);
        let content_id = [1u8; CONTENT_ID_LENGTH];
        let sealed = seal_content(ns, content_id, &ops, 2, b"secret").unwrap();
        let id = identity(&ns, &content_id);
        let keys = HashMap::from([(ops[0].id, ibe::extract(&masters[0], &id))]);
        assert!(matches!(
            open_content(&sealed.header, &sealed.ciphertext, keys, None),
            Err(SealedError::KeyRecovery)
        ));
    }

    #[test]
    fn keys_for_another_post_do_not_open() {
        let (ops, masters) = operators(2);
        let ns = paywall_namespace(84532, &[0xab; 20]);
        let sealed = seal_content(ns, [1u8; CONTENT_ID_LENGTH], &ops, 2, b"secret").unwrap();
        let wrong = identity(&ns, &[2u8; CONTENT_ID_LENGTH]);
        let keys: HashMap<_, _> = (0..2)
            .map(|i| (ops[i].id, ibe::extract(&masters[i], &wrong)))
            .collect();
        let pks: Vec<_> = ops.iter().map(|o| o.public_key).collect();
        assert!(open_content(&sealed.header, &sealed.ciphertext, keys, Some(&pks)).is_err());
    }

    #[test]
    fn rejects_bad_threshold() {
        let (ops, _) = operators(2);
        let ns = paywall_namespace(1, &[0; 20]);
        assert!(seal_content(ns, [0; CONTENT_ID_LENGTH], &ops, 0, b"x").is_err());
        assert!(seal_content(ns, [0; CONTENT_ID_LENGTH], &ops, 3, b"x").is_err());
    }

    #[test]
    fn tampered_ciphertext_fails() {
        let (ops, masters) = operators(1);
        let ns = paywall_namespace(1, &[0; 20]);
        let mut sealed = seal_content(ns, [3; CONTENT_ID_LENGTH], &ops, 1, b"hello").unwrap();
        sealed.ciphertext[0] ^= 1;
        let keys = HashMap::from([(
            ops[0].id,
            ibe::extract(&masters[0], &identity(&ns, &[3; CONTENT_ID_LENGTH])),
        )]);
        assert!(matches!(
            open_content(&sealed.header, &sealed.ciphertext, keys, None),
            Err(SealedError::Decryption)
        ));
    }
}
