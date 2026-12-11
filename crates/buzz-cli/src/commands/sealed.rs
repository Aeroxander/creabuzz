//! `buzz sealed` — publish and unlock payment-gated posts (kind 30201).
//!
//! `publish` encrypts a file so that `threshold` of the given key servers can
//! release it, uploads the ciphertext to Blossom and publishes the event. The
//! post still has to be listed on the paywall contract (`list(salt, price,
//! payout)`); the command prints the call to make.
//!
//! `unlock` fetches a post you paid for: it asks the key servers for their
//! key shares, signing the request with your EVM key, then downloads and
//! decrypts the blob.

use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use buzz_core::kind::KIND_SEALED_CONTENT;
use buzz_core::sealed_content::parse_sealed_content;
use buzz_evm_auth::{personal_sign_digest, EvmAddress};
use buzz_sealed::protocol::{
    verify_service_info, FetchKeyRequest, FetchKeyResponse, KeyRequestSession, ServiceInfo,
};
use buzz_sealed::{
    header_from_base64, header_to_base64, open_content, paywall_namespace, seal_content, ObjectID,
    Operator, PublicKey, CONTENT_ID_LENGTH,
};
use k256::ecdsa::SigningKey;
use nostr::{EventBuilder, Kind, Tag};
use sha2::{Digest, Sha256};
use sha3::Keccak256;

/// Keccak-256 (sha3 0.10's `Digest`; the `sha2` import above is a different major).
fn keccak256(data: &[u8]) -> [u8; 32] {
    <Keccak256 as sha3::Digest>::digest(data).into()
}

use crate::client::{BuzzClient, MAX_VIDEO_BYTES};
use crate::error::CliError;
use crate::SealedCmd;

/// MIME type sealed blobs are uploaded as: ciphertext has no magic bytes.
const SEALED_BLOB_MIME: &str = "application/octet-stream";

pub async fn dispatch(cmd: SealedCmd, client: &BuzzClient) -> Result<(), CliError> {
    match cmd {
        SealedCmd::Publish {
            file,
            teaser,
            creator,
            salt,
            price,
            token_symbol,
            chain_id,
            paywall,
            operators,
            threshold,
        } => {
            publish(
                client,
                PublishArgs {
                    file,
                    teaser,
                    creator,
                    salt,
                    price,
                    token_symbol,
                    chain_id,
                    paywall,
                    operators,
                    threshold,
                },
            )
            .await
        }
        SealedCmd::Unlock {
            event,
            operators,
            evm_private_key,
            out,
        } => unlock(client, &event, &operators, &evm_private_key, &out).await,
    }
}

struct PublishArgs {
    file: String,
    teaser: String,
    creator: String,
    salt: Option<String>,
    price: u128,
    token_symbol: String,
    chain_id: u64,
    paywall: String,
    operators: Vec<String>,
    threshold: u8,
}

fn usage(msg: impl Into<String>) -> CliError {
    CliError::Usage(msg.into())
}

fn other(msg: impl Into<String>) -> CliError {
    CliError::Other(msg.into())
}

fn parse_address(s: &str, what: &str) -> Result<EvmAddress, CliError> {
    EvmAddress::parse(s).map_err(|e| usage(format!("{what}: {e}")))
}

fn parse_bytes32(s: &str, what: &str) -> Result<[u8; 32], CliError> {
    hex::decode(s.strip_prefix("0x").unwrap_or(s))
        .ok()
        .and_then(|b| b.try_into().ok())
        .ok_or_else(|| usage(format!("{what} must be 32 bytes hex")))
}

/// `keccak256(abi.encode(creator, salt))`, as `CreabuzzPaywall.contentIdFor`.
pub fn content_id_for(creator: &EvmAddress, salt: &[u8; 32]) -> [u8; CONTENT_ID_LENGTH] {
    let mut encoded = [0u8; 64];
    encoded[12..32].copy_from_slice(creator.as_bytes());
    encoded[32..].copy_from_slice(salt);
    keccak256(&encoded)
}

fn key_server_http() -> Result<reqwest::Client, CliError> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| other(e.to_string()))
}

/// Fetches and verifies every operator's service info, keyed by service id.
async fn load_operators(
    http: &reqwest::Client,
    urls: &[String],
) -> Result<HashMap<ObjectID, (String, PublicKey)>, CliError> {
    if urls.is_empty() {
        return Err(usage(
            "no key servers given (--operators or BUZZ_SEALED_OPERATORS)",
        ));
    }
    let mut out = HashMap::new();
    for url in urls {
        let base = url.trim_end_matches('/').to_string();
        let info: ServiceInfo = http
            .get(format!("{base}/v1/service"))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let pk =
            verify_service_info(&info).map_err(|e| other(format!("key server {base}: {e}")))?;
        out.insert(info.service_id, (base, pk));
    }
    Ok(out)
}

async fn publish(client: &BuzzClient, args: PublishArgs) -> Result<(), CliError> {
    let creator = parse_address(&args.creator, "--creator")?;
    let paywall = parse_address(&args.paywall, "--paywall")?;
    let salt = match &args.salt {
        Some(s) => parse_bytes32(s, "--salt")?,
        None => rand::random(),
    };
    let content_id = content_id_for(&creator, &salt);

    let plaintext = std::fs::read(&args.file)
        .map_err(|e| other(format!("failed to read {}: {e}", args.file)))?;
    let mime = infer::get(&plaintext)
        .map(|t| t.mime_type().to_string())
        .unwrap_or_else(|| SEALED_BLOB_MIME.to_string());

    let http = key_server_http()?;
    let ops_by_id = load_operators(&http, &args.operators).await?;
    // Keep the order the user gave, so the header lists operators predictably.
    let mut operators = Vec::new();
    for url in &args.operators {
        let base = url.trim_end_matches('/');
        if let Some((id, (_, pk))) = ops_by_id.iter().find(|(_, (u, _))| u == base) {
            operators.push(Operator {
                id: *id,
                public_key: *pk,
            });
        }
    }

    let namespace = paywall_namespace(args.chain_id, paywall.as_bytes());
    let sealed = seal_content(
        namespace,
        content_id,
        &operators,
        args.threshold,
        &plaintext,
    )
    .map_err(|e| usage(e.to_string()))?;
    if sealed.ciphertext.len() as u64 > MAX_VIDEO_BYTES {
        return Err(usage(format!(
            "file too large: {} bytes (max {MAX_VIDEO_BYTES})",
            plaintext.len()
        )));
    }
    let header = header_to_base64(&sealed.header).map_err(|e| other(e.to_string()))?;

    let blob = client
        .upload_bytes(sealed.ciphertext, SEALED_BLOB_MIME.to_string())
        .await?;

    let cid_hex = hex::encode(content_id);
    let tags = [
        vec!["d".to_string(), cid_hex.clone()],
        vec![
            "paywall".to_string(),
            args.chain_id.to_string(),
            paywall.to_hex(),
            cid_hex.clone(),
        ],
        vec!["seal".to_string(), header],
        vec!["x".to_string(), blob.sha256.clone()],
        vec!["url".to_string(), blob.url.clone()],
        vec![
            "price".to_string(),
            args.price.to_string(),
            args.token_symbol.clone(),
        ],
        vec!["m".to_string(), mime],
        vec!["size".to_string(), plaintext.len().to_string()],
    ]
    .into_iter()
    .map(|t| Tag::parse(t).map_err(|e| other(format!("tag: {e}"))))
    .collect::<Result<Vec<_>, _>>()?;

    let builder =
        EventBuilder::new(Kind::Custom(KIND_SEALED_CONTENT as u16), &args.teaser).tags(tags);
    let event = client.sign_event(builder)?;
    parse_sealed_content(&event).map_err(|e| other(format!("built an invalid event: {e}")))?;
    let event_id = event.id.to_hex();
    let raw = client.submit_event(event).await?;
    super::parse_write_response(&raw, "relay kept a newer version of this post")?;

    let salt_hex = format!("0x{}", hex::encode(salt));
    let out = serde_json::json!({
        "event_id": event_id,
        "content_id": format!("0x{cid_hex}"),
        "salt": salt_hex,
        "blob": blob.url,
        "threshold": args.threshold,
        "operators": operators.iter().map(|o| o.id.to_string()).collect::<Vec<_>>(),
        "next": format!(
            "list it on the paywall from {}: cast send {} \"list(bytes32,uint256,address)\" {} {} <payout>",
            creator.to_hex(), paywall.to_hex(), salt_hex, args.price
        ),
    });
    println!(
        "{}",
        serde_json::to_string_pretty(&out).map_err(|e| other(e.to_string()))?
    );
    Ok(())
}

fn sign_personal(key: &SigningKey, message: &str) -> Result<String, CliError> {
    let digest = personal_sign_digest(message.as_bytes());
    let (sig, recid) = key
        .sign_prehash_recoverable(&digest)
        .map_err(|e| CliError::Key(format!("EVM signing failed: {e}")))?;
    let mut bytes = sig.to_bytes().to_vec();
    bytes.push(if recid.is_y_odd() { 28 } else { 27 });
    Ok(format!("0x{}", hex::encode(bytes)))
}

async fn fetch_event(client: &BuzzClient, event_id: &str) -> Result<nostr::Event, CliError> {
    let raw = client
        .query(&serde_json::json!({ "ids": [event_id], "kinds": [KIND_SEALED_CONTENT] }))
        .await?;
    let events: Vec<serde_json::Value> =
        serde_json::from_str(&raw).map_err(|e| other(format!("query response: {e}")))?;
    let first = events
        .into_iter()
        .next()
        .ok_or_else(|| CliError::NotFound(format!("sealed post {event_id}")))?;
    serde_json::from_value(first).map_err(|e| other(format!("event: {e}")))
}

async fn unlock(
    client: &BuzzClient,
    event_id: &str,
    operator_urls: &[String],
    evm_private_key: &str,
    out: &str,
) -> Result<(), CliError> {
    let event = fetch_event(client, event_id).await?;
    let post = parse_sealed_content(&event).map_err(|e| other(e.to_string()))?;
    let header = header_from_base64(&post.seal_header).map_err(|e| other(e.to_string()))?;

    let paywall = parse_address(&post.paywall, "paywall tag")?;
    let namespace = paywall_namespace(post.chain_id, paywall.as_bytes());
    let content_id = parse_bytes32(&post.content_id, "content id")?;
    if header.package_id != namespace || header.id.as_slice() != content_id.as_slice() {
        return Err(other(
            "the post's seal header does not match its paywall tag; refusing to use it",
        ));
    }

    let key_bytes = parse_bytes32(evm_private_key, "BUZZ_EVM_PRIVATE_KEY")?;
    let signer = SigningKey::from_slice(&key_bytes)
        .map_err(|e| CliError::Key(format!("BUZZ_EVM_PRIVATE_KEY: {e}")))?;
    let buyer = EvmAddress::from_verifying_key(signer.verifying_key());

    let http = key_server_http()?;
    let ops = load_operators(&http, operator_urls).await?;
    let session = KeyRequestSession::new();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut request: FetchKeyRequest = session.request(
        post.chain_id,
        &paywall.to_hex(),
        &buyer.to_hex(),
        &[content_id],
        now,
    );
    request.signature = sign_personal(&signer, &request.signing_message())?;

    let mut keys = HashMap::new();
    let mut failures = Vec::new();
    for (service_id, _index) in &header.services {
        if keys.len() >= header.threshold as usize {
            break;
        }
        let Some((url, pk)) = ops.get(service_id) else {
            continue;
        };
        let resp = http
            .post(format!("{url}/v1/fetch_key"))
            .json(&request)
            .send()
            .await;
        let resp = match resp {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                let status = r.status();
                let body = r.text().await.unwrap_or_default();
                failures.push(format!("{url}: {status} {body}"));
                continue;
            }
            Err(e) => {
                failures.push(format!("{url}: {e}"));
                continue;
            }
        };
        let parsed: FetchKeyResponse = resp.json().await?;
        match session.open_response(&request, &parsed, service_id, pk, &namespace) {
            Ok(mut opened) => {
                if let Some((_, usk)) = opened.pop() {
                    keys.insert(*service_id, usk);
                }
            }
            Err(e) => failures.push(format!("{url}: {e}")),
        }
    }
    if keys.len() < header.threshold as usize {
        return Err(CliError::Auth(format!(
            "got {} of {} keys needed. Has {} bought this post? {}",
            keys.len(),
            header.threshold,
            buyer.to_hex(),
            failures.join("; ")
        )));
    }

    let blob = client.download_media(&post.url).await?;
    if hex::encode(Sha256::digest(&blob)) != post.blob_sha256 {
        return Err(other("downloaded blob does not match the post's x tag"));
    }
    // With every operator's key known, also check all shares are consistent.
    let all_pks: Option<Vec<PublicKey>> = header
        .services
        .iter()
        .map(|(id, _)| ops.get(id).map(|(_, pk)| *pk))
        .collect();
    let plaintext =
        open_content(&header, &blob, keys, all_pks.as_deref()).map_err(|e| other(e.to_string()))?;

    std::fs::write(out, &plaintext).map_err(|e| other(format!("could not write {out}: {e}")))?;
    println!(
        "{}",
        serde_json::json!({ "content_id": format!("0x{}", post.content_id), "bytes": plaintext.len(), "out": out })
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use buzz_evm_auth::SignatureVerifier;

    #[test]
    fn content_id_matches_solidity_abi_encode() {
        // keccak256(abi.encode(address(0x…01), bytes32(0x…02)))
        let creator = EvmAddress::parse("0x0000000000000000000000000000000000000001").unwrap();
        let mut salt = [0u8; 32];
        salt[31] = 2;
        let mut expected_input = [0u8; 64];
        expected_input[31] = 1;
        expected_input[63] = 2;
        let expected = keccak256(&expected_input);
        assert_eq!(content_id_for(&creator, &salt), expected);
    }

    #[test]
    fn personal_sign_recovers_to_signer() {
        let key = SigningKey::from_slice(&[3u8; 32]).unwrap();
        let address = EvmAddress::from_verifying_key(key.verifying_key());
        let sig = sign_personal(&key, "hello").unwrap();
        let ok = buzz_evm_auth::EoaVerifier
            .verify_personal_sign(&address, b"hello", &sig)
            .unwrap();
        assert!(ok);
    }
}
