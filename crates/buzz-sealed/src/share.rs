//! Share requests: the key server opens its own share of a post's key.
//!
//! The usual flow ([`crate::protocol`]) returns the operator's IBE user secret
//! key, and the buyer does the pairing to open its share. Phones have no
//! audited BLS12-381 pairing library, so a key server also answers a
//! [`ShareRequest`]: it runs the same paywall checks, opens the 32-byte share
//! the post's header encrypted to it, and returns that share encrypted to a
//! key the buyer chose. The buyer then only needs Shamir combination over
//! GF(256), SHA3-256 and AES-256-GCM.
//!
//! This reveals nothing new to the operator: anyone holding the master key
//! can open its own share from the public header. The buyer gives up the
//! cross-check that every share in the header is consistent (that needs the
//! pairing), so a malicious creator could make different subsets of servers
//! yield different keys. AES-GCM still rejects a wrong key, and the event
//! pins the ciphertext by hash.

use serde::{Deserialize, Serialize};
use sha3::{Digest, Keccak256, Sha3_256};

use crate::protocol::{parse_content_id, ProtocolError};
use crate::seal::ibe::{self, MasterKey};
use crate::seal::{IBEEncryptions, DST_DERIVE_KEY, KEY_SIZE};
use crate::{
    content_id, header_from_base64, identity, EncryptedObject, ObjectID, CONTENT_ID_LENGTH,
};

/// Body of `POST /v1/fetch_share`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ShareRequest {
    /// EIP-155 chain id of the paywall.
    pub chain_id: u64,
    /// Paywall contract address, `0x` hex.
    pub paywall: String,
    /// Buyer's EVM account, `0x` hex.
    pub buyer: String,
    /// Content id, 72 hex chars.
    pub content_id: String,
    /// The post's `seal` tag: base64 BCS Seal header.
    pub header: String,
    /// Buyer's ephemeral secp256k1 key (x-only, 64 hex chars) the share is
    /// encrypted to with NIP-44 v2.
    pub reply_key: String,
    /// Unix seconds when the buyer signed.
    pub issued_at: u64,
    /// `personal_sign` signature over [`ShareRequest::signing_message`], `0x` hex.
    pub signature: String,
}

impl ShareRequest {
    /// The text the buyer signs. Binds every field, so a signature cannot be
    /// replayed for another post, header or reply key.
    pub fn signing_message(&self) -> String {
        let header_hash = hex::encode(Keccak256::digest(self.header.trim().as_bytes()));
        format!(
            "Creaton share request\nchain: {}\npaywall: {}\nbuyer: {}\ncontent: {}\nheader: {}\nreply: {}\nissued: {}",
            self.chain_id,
            self.paywall.to_ascii_lowercase(),
            self.buyer.to_ascii_lowercase(),
            self.content_id
                .trim_start_matches("0x")
                .to_ascii_lowercase(),
            header_hash,
            self.reply_key.to_ascii_lowercase(),
            self.issued_at,
        )
    }

    /// Decodes the content id.
    pub fn parsed_content_id(&self) -> Result<[u8; CONTENT_ID_LENGTH], ProtocolError> {
        parse_content_id(&self.content_id)
    }
}

/// What `POST /v1/fetch_share` returns.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ShareResponse {
    /// The answering key server.
    pub service_id: ObjectID,
    /// The share's Shamir index from the header.
    pub index: u8,
    /// The server's one-time secp256k1 key (x-only hex) for NIP-44.
    pub ephemeral_key: String,
    /// NIP-44 v2 payload whose plaintext is the share as 64 hex chars.
    pub share: String,
}

/// Opens this operator's share of the key of `header`, after checking the
/// header is for `namespace` and `content_id`.
///
/// Returns the Shamir index and the 32-byte share.
pub fn open_share(
    master_key: &MasterKey,
    service_id: ObjectID,
    namespace: &ObjectID,
    content_id_expected: &[u8; CONTENT_ID_LENGTH],
    header_b64: &str,
) -> Result<(u8, [u8; KEY_SIZE]), ProtocolError> {
    let header = header_from_base64(header_b64).map_err(|_| ProtocolError::Malformed("header"))?;
    if header.package_id != *namespace {
        return Err(ProtocolError::Mismatch);
    }
    let cid = content_id(&header).map_err(|_| ProtocolError::Malformed("header"))?;
    if cid != *content_id_expected {
        return Err(ProtocolError::Mismatch);
    }
    let position = header
        .services
        .iter()
        .position(|(id, _)| *id == service_id)
        .ok_or(ProtocolError::Mismatch)?;
    let (_, index) = header.services[position];
    let IBEEncryptions::BonehFranklinBLS12381 {
        nonce,
        encrypted_shares,
        ..
    } = &header.encrypted_shares;
    let encrypted = encrypted_shares
        .get(position)
        .ok_or(ProtocolError::Malformed("header"))?;
    let full_id = identity(namespace, &cid);
    let usk = ibe::extract(master_key, &full_id);
    let share = ibe::decrypt(nonce, encrypted, &usk, &full_id, &(service_id, index));
    Ok((index, share))
}

/// Recovers a post's content key from `threshold` shares without the
/// pairing: Shamir combination, then Seal's DEM key derivation.
///
/// The result is only correct if every share is; AES-GCM decryption is the
/// check. Use [`crate::open_content`] wherever the pairing is available.
pub fn key_from_shares(
    header: &EncryptedObject,
    shares: &[(u8, [u8; KEY_SIZE])],
) -> Result<[u8; KEY_SIZE], ProtocolError> {
    if shares.len() < header.threshold as usize {
        return Err(ProtocolError::Mismatch);
    }
    let base_key = crate::seal::tss::combine(&shares[..header.threshold as usize])
        .map_err(|_| ProtocolError::Malformed("shares"))?;
    let IBEEncryptions::BonehFranklinBLS12381 {
        encrypted_shares, ..
    } = &header.encrypted_shares;
    // Same as `seal::derive_key(KeyPurpose::DEM, ...)`.
    let mut hash = Sha3_256::new();
    hash.update(DST_DERIVE_KEY);
    hash.update(base_key);
    hash.update([1u8]);
    hash.update([header.threshold]);
    for s in encrypted_shares {
        hash.update(s);
    }
    for (id, _) in &header.services {
        hash.update(id.as_bytes());
    }
    Ok(hash.finalize().into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::seal::dem::Aes256Gcm;
    use crate::{header_to_base64, open_content, paywall_namespace, seal_content, Operator};
    use std::collections::HashMap;

    fn operators(seeds: &[u8]) -> Vec<(MasterKey, Operator)> {
        seeds
            .iter()
            .map(|s| {
                let master = ibe::derive_master_key(&[*s; 32], 0);
                let op = Operator {
                    id: ObjectID::new([*s; 32]),
                    public_key: ibe::public_key_from_master_key(&master),
                };
                (master, op)
            })
            .collect()
    }

    #[test]
    fn shares_open_the_same_key_as_the_pairing_path() {
        let ns = paywall_namespace(84532, &[0x22; 20]);
        let cid = [0x42u8; CONTENT_ID_LENGTH];
        let ops = operators(&[1, 2, 3]);
        let public: Vec<Operator> = ops.iter().map(|(_, o)| o.clone()).collect();
        let sealed = seal_content(ns, cid, &public, 2, b"phone friendly").expect("seal");
        let b64 = header_to_base64(&sealed.header).expect("b64");

        let shares: Vec<_> = [2usize, 0]
            .iter()
            .map(|&i| open_share(&ops[i].0, ops[i].1.id, &ns, &cid, &b64).expect("share"))
            .collect();
        let key = key_from_shares(&sealed.header, &shares).expect("key");
        let plain = Aes256Gcm::decrypt(&sealed.ciphertext, &cid, &key).expect("decrypts");
        assert_eq!(plain, b"phone friendly");

        // Same answer as the full path.
        let usks: HashMap<_, _> = ops
            .iter()
            .map(|(m, o)| (o.id, ibe::extract(m, &identity(&ns, &cid))))
            .collect();
        assert_eq!(
            open_content(&sealed.header, &sealed.ciphertext, usks, None).expect("open"),
            b"phone friendly"
        );
    }

    #[test]
    fn share_requests_are_bound_to_their_post() {
        let ns = paywall_namespace(84532, &[0x22; 20]);
        let ops = operators(&[1, 2]);
        let public: Vec<Operator> = ops.iter().map(|(_, o)| o.clone()).collect();
        let sealed = seal_content(ns, [1; CONTENT_ID_LENGTH], &public, 2, b"x").expect("seal");
        let b64 = header_to_base64(&sealed.header).expect("b64");
        let (m, o) = &ops[0];
        assert_eq!(
            open_share(m, o.id, &ns, &[2; CONTENT_ID_LENGTH], &b64),
            Err(ProtocolError::Mismatch),
            "other content id"
        );
        let other_ns = paywall_namespace(8453, &[0x22; 20]);
        assert_eq!(
            open_share(m, o.id, &other_ns, &[1; CONTENT_ID_LENGTH], &b64),
            Err(ProtocolError::Mismatch),
            "other paywall"
        );
        assert_eq!(
            open_share(
                m,
                ObjectID::new([9; 32]),
                &ns,
                &[1; CONTENT_ID_LENGTH],
                &b64
            ),
            Err(ProtocolError::Mismatch),
            "not one of the post's servers"
        );
        assert!(open_share(m, o.id, &ns, &[1; CONTENT_ID_LENGTH], "not base64").is_err());
    }
}
