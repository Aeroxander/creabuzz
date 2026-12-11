//! Wire protocol between buyers and Creabuzz key servers.
//!
//! A buyer asks each key server for the IBE user secret key of one or more
//! posts. The request is signed with the buyer's EVM account (`personal_sign`,
//! so EOAs and ERC-1271 smart accounts both work) and carries a fresh ElGamal
//! public key. The server checks the signature, checks `hasAccess` on the
//! paywall, and returns each key ElGamal-encrypted to that public key, so the
//! keys are useless to anyone who intercepts or replays the exchange.
//!
//! Group elements and ElGamal values travel as hex of their BCS encoding.
//!
//! This module only builds, encodes and decrypts messages. Signature and
//! on-chain checks live in the key server.

use fastcrypto::groups::bls12381::G1Element;
use fastcrypto::groups::{GroupElement, HashToGroupElement, Pairing};
use serde::{Deserialize, Serialize};
use sha3::{Digest, Keccak256};

use crate::seal::elgamal;
use crate::seal::ibe::{self, MasterKey, ProofOfPossession, PublicKey, UserSecretKey};
use crate::{identity, ObjectID, CONTENT_ID_LENGTH};

/// How far a request's `issued_at` may be from the server's clock.
pub const REQUEST_MAX_SKEW_SECS: u64 = 300;

/// Most posts one request may ask for.
pub const MAX_CONTENT_IDS_PER_REQUEST: usize = 64;

/// Prefix of the message a key server signs to prove it holds its master key.
pub const POP_MESSAGE_PREFIX: &[u8] = b"creabuzz-key-server:";

/// Errors encoding, decoding or checking protocol messages.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ProtocolError {
    /// A hex or BCS field could not be decoded.
    #[error("malformed `{0}`")]
    Malformed(&'static str),
    /// The request asks for no posts or too many.
    #[error("request must name between 1 and {MAX_CONTENT_IDS_PER_REQUEST} posts")]
    ContentIdCount,
    /// A returned key does not verify against the operator's public key.
    #[error("key server returned an invalid key for {0}")]
    InvalidKey(String),
    /// The response answers a different key server or different posts.
    #[error("response does not match the request")]
    Mismatch,
}

/// What `GET /v1/service` returns.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ServiceInfo {
    /// The operator's registry id.
    pub service_id: ObjectID,
    /// IBE master public key (hex BCS, G2).
    pub public_key: String,
    /// BLS proof of possession over [`POP_MESSAGE_PREFIX`] ‖ `service_id` (hex BCS, G1).
    pub proof_of_possession: String,
}

/// Body of `POST /v1/fetch_key`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct FetchKeyRequest {
    /// EIP-155 chain id of the paywall.
    pub chain_id: u64,
    /// Paywall contract address, `0x` hex.
    pub paywall: String,
    /// Buyer's EVM account, `0x` hex.
    pub buyer: String,
    /// Content ids, 72 hex chars each (plan then period).
    pub content_ids: Vec<String>,
    /// Buyer's ephemeral ElGamal public key (hex BCS, G1).
    pub enc_key: String,
    /// Unix seconds when the buyer signed.
    pub issued_at: u64,
    /// `personal_sign` signature over [`FetchKeyRequest::signing_message`], `0x` hex.
    pub signature: String,
}

impl FetchKeyRequest {
    /// The exact text the buyer signs. Binds every field, including a hash of
    /// the encryption key, so a relay in the middle cannot redirect the keys.
    pub fn signing_message(&self) -> String {
        let enc_hash = hex::encode(Keccak256::digest(self.enc_key.as_bytes()));
        format!(
            "Creaton key request\nchain: {}\npaywall: {}\nbuyer: {}\ncontent: {}\nenc: {}\nissued: {}",
            self.chain_id,
            self.paywall.to_ascii_lowercase(),
            self.buyer.to_ascii_lowercase(),
            self.content_ids
                .iter()
                .map(|c| c.to_ascii_lowercase())
                .collect::<Vec<_>>()
                .join(","),
            enc_hash,
            self.issued_at,
        )
    }

    /// Decodes and bounds-checks the content ids.
    pub fn parsed_content_ids(&self) -> Result<Vec<[u8; CONTENT_ID_LENGTH]>, ProtocolError> {
        if self.content_ids.is_empty() || self.content_ids.len() > MAX_CONTENT_IDS_PER_REQUEST {
            return Err(ProtocolError::ContentIdCount);
        }
        self.content_ids
            .iter()
            .map(|c| parse_content_id(c))
            .collect()
    }
}

/// One encrypted key in a [`FetchKeyResponse`].
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct EncryptedKey {
    /// The content id, 72 hex chars.
    pub content_id: String,
    /// ElGamal encryption of the IBE user secret key (hex BCS).
    pub encrypted_key: String,
}

/// Body returned by `POST /v1/fetch_key`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct FetchKeyResponse {
    /// The answering operator's registry id.
    pub service_id: ObjectID,
    /// One entry per requested post, in request order.
    pub keys: Vec<EncryptedKey>,
}

/// Parses a 64-hex-char content id (optional `0x`).
pub fn parse_content_id(s: &str) -> Result<[u8; CONTENT_ID_LENGTH], ProtocolError> {
    let s = s.strip_prefix("0x").unwrap_or(s);
    hex::decode(s)
        .ok()
        .and_then(|b| b.try_into().ok())
        .ok_or(ProtocolError::Malformed("content_id"))
}

fn to_hex_bcs<T: Serialize>(value: &T) -> String {
    // BCS of fixed-size group elements cannot fail.
    hex::encode(bcs::to_bytes(value).unwrap_or_default())
}

fn from_hex_bcs<T: for<'de> Deserialize<'de>>(
    s: &str,
    field: &'static str,
) -> Result<T, ProtocolError> {
    let bytes = hex::decode(s.strip_prefix("0x").unwrap_or(s))
        .map_err(|_| ProtocolError::Malformed(field))?;
    bcs::from_bytes(&bytes).map_err(|_| ProtocolError::Malformed(field))
}

/// Encodes an IBE public key for [`ServiceInfo::public_key`].
pub fn encode_public_key(pk: &PublicKey) -> String {
    to_hex_bcs(pk)
}

/// Decodes [`ServiceInfo::public_key`].
pub fn decode_public_key(s: &str) -> Result<PublicKey, ProtocolError> {
    from_hex_bcs(s, "public_key")
}

// ── Key server side ─────────────────────────────────────────────────────────

/// Builds the [`ServiceInfo`] for an operator.
pub fn service_info(master_key: &MasterKey, service_id: ObjectID) -> ServiceInfo {
    let pk = ibe::public_key_from_master_key(master_key);
    let pop: ProofOfPossession =
        ibe::create_proof_of_possession(master_key, &pop_message(&service_id));
    ServiceInfo {
        service_id,
        public_key: to_hex_bcs(&pk),
        proof_of_possession: to_hex_bcs(&pop),
    }
}

fn pop_message(service_id: &ObjectID) -> Vec<u8> {
    [POP_MESSAGE_PREFIX, service_id.as_bytes()].concat()
}

/// Extracts and encrypts keys for posts the caller has already authorized.
///
/// Call only after the request signature and `hasAccess` checks pass for
/// every id in `content_ids`.
pub fn answer_request(
    master_key: &MasterKey,
    service_id: ObjectID,
    namespace: &ObjectID,
    content_ids: &[[u8; CONTENT_ID_LENGTH]],
    enc_key_hex: &str,
) -> Result<FetchKeyResponse, ProtocolError> {
    let enc_key: elgamal::PublicKey<G1Element> = from_hex_bcs(enc_key_hex, "enc_key")?;
    let mut rng = rand::thread_rng();
    let keys = content_ids
        .iter()
        .map(|cid| {
            let usk = ibe::extract(master_key, &identity(namespace, cid));
            let encrypted = elgamal::encrypt(&mut rng, &usk, &enc_key);
            EncryptedKey {
                content_id: hex::encode(cid),
                encrypted_key: to_hex_bcs(&encrypted),
            }
        })
        .collect();
    Ok(FetchKeyResponse { service_id, keys })
}

// ── Buyer side ──────────────────────────────────────────────────────────────

/// A buyer's ephemeral ElGamal key pair for one round of key requests.
pub struct KeyRequestSession {
    secret: elgamal::SecretKey<G1Element>,
    enc_key: String,
}

impl Default for KeyRequestSession {
    fn default() -> Self {
        Self::new()
    }
}

impl KeyRequestSession {
    /// Generates a fresh key pair.
    pub fn new() -> Self {
        let (secret, public, _vk) =
            elgamal::genkey::<G1Element, fastcrypto::groups::bls12381::G2Element, _>(
                &mut rand::thread_rng(),
            );
        Self {
            secret,
            enc_key: to_hex_bcs(&public),
        }
    }

    /// Builds a request for the caller to sign: fill `signature` with a
    /// `personal_sign` over [`FetchKeyRequest::signing_message`].
    pub fn request(
        &self,
        chain_id: u64,
        paywall: &str,
        buyer: &str,
        content_ids: &[[u8; CONTENT_ID_LENGTH]],
        issued_at: u64,
    ) -> FetchKeyRequest {
        FetchKeyRequest {
            chain_id,
            paywall: paywall.to_ascii_lowercase(),
            buyer: buyer.to_ascii_lowercase(),
            content_ids: content_ids.iter().map(hex::encode).collect(),
            enc_key: self.enc_key.clone(),
            issued_at,
            signature: String::new(),
        }
    }

    /// Decrypts a response and verifies every key against the operator's
    /// public key, so a faulty or malicious server is caught here rather than
    /// as a confusing decryption failure later.
    pub fn open_response(
        &self,
        request: &FetchKeyRequest,
        response: &FetchKeyResponse,
        expected_service: &ObjectID,
        operator_public_key: &PublicKey,
        namespace: &ObjectID,
    ) -> Result<Vec<([u8; CONTENT_ID_LENGTH], UserSecretKey)>, ProtocolError> {
        if &response.service_id != expected_service
            || response.keys.len() != request.content_ids.len()
        {
            return Err(ProtocolError::Mismatch);
        }
        let mut out = Vec::with_capacity(response.keys.len());
        for (requested, entry) in request.content_ids.iter().zip(&response.keys) {
            if !requested.eq_ignore_ascii_case(&entry.content_id) {
                return Err(ProtocolError::Mismatch);
            }
            let cid = parse_content_id(&entry.content_id)?;
            let encrypted: elgamal::Encryption<G1Element> =
                from_hex_bcs(&entry.encrypted_key, "encrypted_key")?;
            let usk = elgamal::decrypt(&self.secret, &encrypted);
            ibe::verify_user_secret_key(&usk, &identity(namespace, &cid), operator_public_key)
                .map_err(|_| ProtocolError::InvalidKey(entry.content_id.clone()))?;
            out.push((cid, usk));
        }
        Ok(out)
    }
}

/// Checks a [`ServiceInfo`]'s proof of possession, so a client never seals to
/// a public key whose operator cannot derive keys for it.
pub fn verify_service_info(info: &ServiceInfo) -> Result<PublicKey, ProtocolError> {
    let pk: PublicKey = from_hex_bcs(&info.public_key, "public_key")?;
    let pop: ProofOfPossession = from_hex_bcs(&info.proof_of_possession, "proof_of_possession")?;
    let mut full_msg = crate::seal::DST_POP.to_vec();
    full_msg.extend(bcs::to_bytes(&pk).map_err(|_| ProtocolError::Malformed("public_key"))?);
    full_msg.extend(pop_message(&info.service_id));
    let lhs = pop.pairing(&fastcrypto::groups::bls12381::G2Element::generator());
    let rhs = G1Element::hash_to_group_element(&full_msg).pairing(&pk);
    if lhs == rhs {
        Ok(pk)
    } else {
        Err(ProtocolError::Malformed("proof_of_possession"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{open_content, paywall_namespace, seal_content, Operator};
    use std::collections::HashMap;

    #[test]
    fn end_to_end_two_of_three() {
        let ns = paywall_namespace(84532, &[0x22; 20]);
        let masters: Vec<MasterKey> = (0..3)
            .map(|_| ibe::generate_key_pair(&mut rand::thread_rng()).0)
            .collect();
        let infos: Vec<ServiceInfo> = masters
            .iter()
            .map(|m| service_info(m, ObjectID::random()))
            .collect();
        let ops: Vec<Operator> = infos
            .iter()
            .map(|i| Operator {
                id: i.service_id,
                public_key: verify_service_info(i).expect("pop"),
            })
            .collect();

        let cid = [5u8; CONTENT_ID_LENGTH];
        let sealed = seal_content(ns, cid, &ops, 2, b"the paid video").unwrap();

        let session = KeyRequestSession::new();
        let req = session.request(84532, "0xABCD", "0xBEEF", &[cid], 1_700_000_000);
        assert!(req.signing_message().contains("paywall: 0xabcd"));

        let mut usks = HashMap::new();
        for i in [1, 2] {
            let resp = answer_request(&masters[i], ops[i].id, &ns, &[cid], &req.enc_key).unwrap();
            let opened = session
                .open_response(&req, &resp, &ops[i].id, &ops[i].public_key, &ns)
                .unwrap();
            usks.insert(ops[i].id, opened[0].1);
        }
        let pks: Vec<_> = ops.iter().map(|o| o.public_key).collect();
        let plain = open_content(&sealed.header, &sealed.ciphertext, usks, Some(&pks)).unwrap();
        assert_eq!(plain, b"the paid video");
    }

    #[test]
    fn wrong_operator_key_is_caught() {
        let ns = paywall_namespace(1, &[0; 20]);
        let (m1, _) = ibe::generate_key_pair(&mut rand::thread_rng());
        let (_, pk2) = ibe::generate_key_pair(&mut rand::thread_rng());
        let id = ObjectID::random();
        let session = KeyRequestSession::new();
        let req = session.request(1, "0x00", "0x01", &[[1; CONTENT_ID_LENGTH]], 0);
        let resp = answer_request(&m1, id, &ns, &[[1; CONTENT_ID_LENGTH]], &req.enc_key).unwrap();
        assert!(matches!(
            session.open_response(&req, &resp, &id, &pk2, &ns),
            Err(ProtocolError::InvalidKey(_))
        ));
    }

    #[test]
    fn forged_pop_is_rejected() {
        let (m1, _) = ibe::generate_key_pair(&mut rand::thread_rng());
        let (m2, _) = ibe::generate_key_pair(&mut rand::thread_rng());
        let mut info = service_info(&m1, ObjectID::random());
        info.public_key = service_info(&m2, info.service_id).public_key;
        assert!(verify_service_info(&info).is_err());
    }

    #[test]
    fn signing_message_binds_enc_key() {
        let s = KeyRequestSession::new();
        let a = s.request(1, "0x00", "0x01", &[[1; CONTENT_ID_LENGTH]], 5);
        let mut b = a.clone();
        b.enc_key = KeyRequestSession::new().enc_key;
        assert_ne!(a.signing_message(), b.signing_message());
    }

    #[test]
    fn content_id_bounds() {
        let s = KeyRequestSession::new();
        let mut req = s.request(1, "0x00", "0x01", &[], 0);
        assert_eq!(req.parsed_content_ids(), Err(ProtocolError::ContentIdCount));
        req.content_ids = vec!["zz".into()];
        assert_eq!(
            req.parsed_content_ids(),
            Err(ProtocolError::Malformed("content_id"))
        );
    }
}
