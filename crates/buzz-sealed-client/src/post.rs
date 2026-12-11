//! Building and opening kind-30201 sealed posts, independent of how the
//! caller signs events or reaches Blossom.

use std::collections::HashMap;

use buzz_core::sealed_content::SealedContent as SealedPost;
use buzz_evm_auth::EvmAddress;
use buzz_sealed::{
    header_from_base64, header_to_base64, open_content, paywall_namespace, seal_content,
    EncryptedObject, ObjectID, Operator, UserSecretKey, CONTENT_ID_LENGTH,
};
use sha2::Digest as _;

use crate::keys::KeyServer;
use crate::{content_id_for, ClientError};

/// MIME type the encrypted blob is uploaded as: ciphertext has no magic bytes.
pub const SEALED_BLOB_MIME: &str = "application/octet-stream";

/// What a creator decides when sealing a post.
#[derive(Debug, Clone)]
pub struct PostInput {
    /// Creator's EVM address; must be the address that calls `list`.
    pub creator: EvmAddress,
    /// Salt for the content id.
    pub salt: [u8; 32],
    /// Paywall chain id.
    pub chain_id: u64,
    /// Paywall address.
    pub paywall: EvmAddress,
    /// Key servers, in the order the header should list them.
    pub servers: Vec<KeyServer>,
    /// Shares needed to unlock.
    pub threshold: u8,
    /// Price in token base units.
    pub price: u128,
    /// Token symbol for the `price` tag.
    pub token_symbol: String,
    /// Plaintext MIME type, if known.
    pub mime: Option<String>,
    /// Public preview image URL.
    pub thumb: Option<String>,
}

/// A sealed post waiting for its blob to be uploaded.
#[derive(Debug, Clone)]
pub struct PreparedPost {
    /// Content id (`d` tag and paywall id).
    pub content_id: [u8; CONTENT_ID_LENGTH],
    /// Encrypted blob to upload to Blossom.
    pub ciphertext: Vec<u8>,
    /// sha256 of `ciphertext`, lowercase hex (the `x` tag).
    pub blob_sha256: String,
    /// Base64 Seal header (the `seal` tag).
    pub header: String,
    /// Plaintext size.
    pub size: usize,
    input: PostInput,
}

impl PreparedPost {
    /// Tags for the kind-30201 event, once the blob is at `blob_url`.
    pub fn tags(&self, blob_url: &str) -> Vec<Vec<String>> {
        let cid = hex::encode(self.content_id);
        let mut tags = vec![
            vec!["d".into(), cid.clone()],
            vec![
                "paywall".into(),
                self.input.chain_id.to_string(),
                self.input.paywall.to_hex(),
                cid,
            ],
            vec!["seal".into(), self.header.clone()],
            vec!["x".into(), self.blob_sha256.clone()],
            vec!["url".into(), blob_url.to_string()],
            vec![
                "price".into(),
                self.input.price.to_string(),
                self.input.token_symbol.clone(),
            ],
            vec!["size".into(), self.size.to_string()],
        ];
        if let Some(m) = &self.input.mime {
            tags.push(vec!["m".into(), m.clone()]);
        }
        if let Some(t) = &self.input.thumb {
            tags.push(vec!["thumb".into(), t.clone()]);
        }
        // Hints for clients without an operator list (phones).
        for s in &self.input.servers {
            if s.url.starts_with("https://") || s.url.starts_with("http://") {
                tags.push(vec!["ks".into(), s.url.clone()]);
            }
        }
        tags
    }

    /// The input this post was sealed with.
    pub fn input(&self) -> &PostInput {
        &self.input
    }
}

/// Encrypts `plaintext` for the input's key servers.
pub fn prepare_post(input: PostInput, plaintext: &[u8]) -> Result<PreparedPost, ClientError> {
    let content_id = content_id_for(&input.creator, &input.salt);
    let namespace = paywall_namespace(input.chain_id, input.paywall.as_bytes());
    let operators: Vec<Operator> = input
        .servers
        .iter()
        .map(|s| Operator {
            id: s.id,
            public_key: s.public_key,
        })
        .collect();
    let sealed = seal_content(
        namespace,
        content_id,
        &operators,
        input.threshold,
        plaintext,
    )?;
    let header = header_to_base64(&sealed.header)?;
    let blob_sha256 = hex::encode(sha2::Sha256::digest(&sealed.ciphertext));
    Ok(PreparedPost {
        content_id,
        ciphertext: sealed.ciphertext,
        blob_sha256,
        header,
        size: plaintext.len(),
        input,
    })
}

/// A post's header, checked against its tags.
#[derive(Debug, Clone)]
pub struct CheckedPost {
    /// The decoded Seal header.
    pub header: EncryptedObject,
    /// Paywall address.
    pub paywall: EvmAddress,
    /// Paywall chain id.
    pub chain_id: u64,
    /// Content id.
    pub content_id: [u8; CONTENT_ID_LENGTH],
    /// Key server ids the header lists, in order.
    pub service_ids: Vec<ObjectID>,
}

/// Decodes a post's header and checks it is bound to the paywall and content
/// id in its tags. Run this before paying: otherwise a creator could point
/// buyers at one contract while the key servers check another.
pub fn check_post(post: &SealedPost) -> Result<CheckedPost, ClientError> {
    let header = header_from_base64(&post.seal_header)?;
    let paywall = EvmAddress::parse(&post.paywall)
        .map_err(|e| ClientError::InvalidPost(format!("paywall tag: {e}")))?;
    let content_id: [u8; CONTENT_ID_LENGTH] = hex::decode(&post.content_id)
        .ok()
        .and_then(|b| b.try_into().ok())
        .ok_or_else(|| ClientError::InvalidPost("content id must be 32 bytes".into()))?;
    let namespace = paywall_namespace(post.chain_id, paywall.as_bytes());
    if header.package_id != namespace || header.id.as_slice() != content_id.as_slice() {
        return Err(ClientError::InvalidPost(
            "the seal header does not match the paywall tag".into(),
        ));
    }
    let service_ids = header.services.iter().map(|(id, _)| *id).collect();
    Ok(CheckedPost {
        header,
        paywall,
        chain_id: post.chain_id,
        content_id,
        service_ids,
    })
}

/// Checks the blob against the post's `x` tag, then decrypts it. When every
/// key server in the header is known, all shares are checked for
/// consistency, which catches a creator who encrypted different keys to
/// different servers.
pub fn open_post(
    post: &SealedPost,
    checked: &CheckedPost,
    blob: &[u8],
    keys: HashMap<ObjectID, UserSecretKey>,
    servers: &[KeyServer],
) -> Result<Vec<u8>, ClientError> {
    if hex::encode(sha2::Sha256::digest(blob)) != post.blob_sha256 {
        return Err(ClientError::InvalidPost(
            "downloaded blob does not match the post's x tag".into(),
        ));
    }
    let by_id: HashMap<ObjectID, _> = servers.iter().map(|s| (s.id, s.public_key)).collect();
    let all_pks: Option<Vec<_>> = checked
        .service_ids
        .iter()
        .map(|id| by_id.get(id).copied())
        .collect();
    Ok(open_content(
        &checked.header,
        blob,
        keys,
        all_pks.as_deref(),
    )?)
}
