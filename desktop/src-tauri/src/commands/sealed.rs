//! Sealed (paid) posts for the desktop app (creabuzz).
//!
//! The UI drives a post through these steps:
//!
//! 1. `get_sealed_posts`: list kind-30201 posts, each checked so its Seal
//!    header is bound to the paywall named in its tags.
//! 2. `sealed_post_status`: price, sales state, and whether this account has
//!    access at `latest` (paid) and `safe` (key servers will answer).
//! 3. `sealed_buy`: approve + buy, as one sponsored Kernel user operation or
//!    as two plain transactions (see [`PaymentMode`]).
//! 4. `sealed_unlock`: fetch key shares, download, verify and decrypt. The
//!    plaintext is cached under the app data dir, so each post is unlocked
//!    once per device.
//!
//! `sealed_publish` seals a text body or a picked file, lists it on the
//! paywall, uploads the ciphertext and publishes the event. The creator's
//! own copy goes straight into the cache, since the paywall never gives
//! creators implicit access.
//!
//! All signing uses the EVM owner key from the keyring (the SIWE account).

use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use buzz_core_pkg::kind::KIND_SEALED_CONTENT;
use buzz_core_pkg::sealed_content::{parse_sealed_content, SealedContent};
use buzz_sealed_client_pkg::evm::EvmRpc;
use buzz_sealed_client_pkg::keys::{
    fetch_keys, http_client, load_key_servers, load_reachable_key_servers, KeyServer,
};
use buzz_sealed_client_pkg::paywall::{
    approve_calldata, balance_of_calldata, buy_calldata, decode_uint, list_calldata,
};
use buzz_sealed_client_pkg::{
    check_post, content_id_for, open_post, prepare_post, sign_personal, CheckedPost, ClientError,
    EvmAddress, Paywall, PostInput, Registry,
};
use k256::ecdsa::SigningKey;
use nostr::{EventBuilder, Kind, Tag};
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};

use crate::app_state::AppState;
use crate::commands::media::upload_sealed_blob;
use crate::commands::media_download::{fetch_blob_bytes, validate_download_url};
use crate::commands::sealed_config::{host_of, OperatorEntry, PaymentMode, SealedConfig};
use crate::commands::siwe::owner_signing_key;
use crate::relay::{query_relay, relay_api_base_url_with_override, submit_event};

/// Largest plaintext shown inline as text.
const MAX_INLINE_TEXT: usize = 1024 * 1024;
/// Largest image returned inline as a data URL.
const MAX_INLINE_IMAGE: usize = 10 * 1024 * 1024;
/// Largest file accepted for sealing (matches the relay's video cap).
const MAX_SEALED_PLAINTEXT: usize = 100 * 1024 * 1024;
/// How long to wait for a purchase or listing to land.
const TX_TIMEOUT: Duration = Duration::from_secs(180);

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn configured() -> Result<(SealedConfig, EvmAddress), String> {
    let config = SealedConfig::from_env();
    let paywall = config
        .paywall
        .as_deref()
        .ok_or("paid posts are not set up in this build (BUZZ_SEALED_PAYWALL)")?;
    if config.operators.is_empty() && config.bond.is_none() {
        return Err(
            "paid posts are not set up in this build (BUZZ_SEALED_OPERATORS or BUZZ_SEALED_BOND)"
                .into(),
        );
    }
    let paywall = EvmAddress::parse(paywall).map_err(|e| format!("BUZZ_SEALED_PAYWALL: {e}"))?;
    Ok((config, paywall))
}

fn account_of(key: &SigningKey) -> EvmAddress {
    EvmAddress::from_verifying_key(key.verifying_key())
}

// ── Config ──────────────────────────────────────────────────────────────────

/// What the UI needs to know about paid-post settings.
#[derive(Serialize)]
pub struct SealedConfigInfo {
    /// Whether buying and publishing are possible.
    pub configured: bool,
    /// Paywall chain id.
    pub chain_id: u64,
    /// Paywall address.
    pub paywall: Option<String>,
    /// Key servers, as shown to users.
    pub operators: Vec<OperatorEntry>,
    /// Shares needed for new posts.
    pub threshold: u8,
    /// Purchase path.
    pub payment: PaymentMode,
}

/// Paid-post settings.
#[tauri::command]
pub fn sealed_config() -> SealedConfigInfo {
    let c = SealedConfig::from_env();
    SealedConfigInfo {
        configured: c.is_configured(),
        chain_id: c.chain_id,
        paywall: c.paywall.clone(),
        operators: c.operators.clone(),
        threshold: c.threshold,
        payment: c.payment,
    }
}

// ── Listing posts ───────────────────────────────────────────────────────────

/// A sealed post as the feed shows it.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct SealedPostInfo {
    pub id: String,
    pub pubkey: String,
    pub created_at: u64,
    /// Public teaser (event content).
    pub teaser: String,
    pub content_id: String,
    pub chain_id: u64,
    pub paywall: String,
    /// Price in token base units, as a decimal string.
    pub price: Option<String>,
    pub token_symbol: Option<String>,
    pub mime: Option<String>,
    pub size: Option<u64>,
    pub thumb: Option<String>,
    /// Shares needed to unlock.
    pub threshold: u8,
    /// Key servers holding shares.
    pub operator_count: usize,
    /// Display names of the key servers this app knows, in header order;
    /// unknown servers are listed by id prefix.
    pub operator_names: Vec<String>,
    /// Whether this app's paywall is the one the post uses.
    pub on_configured_paywall: bool,
}

fn post_info(
    event: &nostr::Event,
    post: &SealedContent,
    checked: &CheckedPost,
    config: &SealedConfig,
    known_ids: &[(String, String)],
) -> SealedPostInfo {
    let operator_names = checked
        .service_ids
        .iter()
        .map(|id| {
            let id = id.to_string();
            known_ids
                .iter()
                .find(|(known, _)| known == &id)
                .map(|(_, name)| name.clone())
                .unwrap_or_else(|| format!("key server {}", &id[..id.len().min(10)]))
        })
        .collect();
    SealedPostInfo {
        id: event.id.to_hex(),
        pubkey: event.pubkey.to_hex(),
        created_at: event.created_at.as_secs(),
        teaser: event.content.clone(),
        content_id: post.content_id.clone(),
        chain_id: post.chain_id,
        paywall: post.paywall.clone(),
        price: post.price.as_ref().map(|(p, _)| p.to_string()),
        token_symbol: post.price.as_ref().map(|(_, s)| s.clone()),
        mime: post.mime.clone(),
        size: post.size,
        thumb: post.thumb.clone(),
        threshold: checked.header.threshold,
        operator_count: checked.service_ids.len(),
        operator_names,
        on_configured_paywall: config.chain_id == post.chain_id
            && config.paywall.as_deref() == Some(post.paywall.as_str()),
    }
}

/// The operator registry, when key servers come from one instead of a fixed list.
fn registry(config: &SealedConfig) -> Result<Option<Registry>, String> {
    if !config.operators.is_empty() {
        return Ok(None);
    }
    config
        .bond
        .as_deref()
        .map(|b| {
            EvmAddress::parse(b)
                .map(|a| Registry::new(EvmRpc::new(&config.rpc_url), a))
                .map_err(|e| format!("BUZZ_SEALED_BOND: {e}"))
        })
        .transpose()
}

/// Key servers to seal a new post to: the configured list (all must answer),
/// or the registry's active operators that serve the key they registered.
async fn servers_for_publish(
    config: &SealedConfig,
    http: &reqwest::Client,
) -> Result<Vec<KeyServer>, String> {
    match registry(config)? {
        Some(r) => {
            let (servers, skipped) = r.active_key_servers(http).await.map_err(err)?;
            for s in &skipped {
                tracing::warn!("sealed: skipping operator: {s}");
            }
            Ok(servers)
        }
        None => load_key_servers(http, &config.operator_urls())
            .await
            .map_err(err),
    }
}

/// Key servers that can unlock `checked`: whichever configured servers
/// answer, or the post's own servers looked up in the registry.
async fn servers_for_post(
    config: &SealedConfig,
    http: &reqwest::Client,
    checked: &CheckedPost,
) -> Result<Vec<KeyServer>, String> {
    Ok(match registry(config)? {
        Some(r) => {
            r.key_servers_for(http, &checked.service_ids)
                .await
                .map_err(err)?
                .0
        }
        None => {
            load_reachable_key_servers(http, &config.operator_urls())
                .await
                .0
        }
    })
}

/// Names for the key servers this app is configured with, by service id.
/// Servers that do not answer are left out; their posts show id prefixes.
async fn known_operator_ids(config: &SealedConfig) -> Vec<(String, String)> {
    let Ok(http) = http_client() else {
        return Vec::new();
    };
    if let Ok(Some(r)) = registry(config) {
        return match r.active_key_servers(&http).await {
            Ok((servers, _)) => servers
                .into_iter()
                .map(|s| (s.id.to_string(), host_of(&s.url)))
                .collect(),
            Err(_) => Vec::new(),
        };
    }
    let (servers, _) = load_reachable_key_servers(&http, &config.operator_urls()).await;
    servers
        .into_iter()
        .filter_map(|s| {
            config
                .operators
                .iter()
                .find(|o| o.url == s.url)
                .map(|o| (s.id.to_string(), o.name.clone()))
        })
        .collect()
}

/// Lists sealed posts, newest first. Posts whose header is not bound to
/// their paywall tag are dropped: buying them could pay for the wrong thing.
#[tauri::command]
pub async fn get_sealed_posts(
    limit: Option<u32>,
    before: Option<i64>,
    authors: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> Result<Vec<SealedPostInfo>, String> {
    let mut filter = serde_json::Map::new();
    filter.insert("kinds".into(), serde_json::json!([KIND_SEALED_CONTENT]));
    filter.insert(
        "limit".into(),
        serde_json::json!(limit.unwrap_or(50).min(200)),
    );
    if let Some(t) = before {
        filter.insert("until".into(), serde_json::json!(t));
    }
    if let Some(a) = authors.filter(|a| !a.is_empty()) {
        filter.insert("authors".into(), serde_json::json!(a));
    }
    let events = query_relay(&state, &[serde_json::Value::Object(filter)]).await?;
    let config = SealedConfig::from_env();
    let known = known_operator_ids(&config).await;
    let mut posts: Vec<SealedPostInfo> = events
        .iter()
        .filter_map(|event| {
            let post = parse_sealed_content(event).ok()?;
            let checked = check_post(&post).ok()?;
            Some(post_info(event, &post, &checked, &config, &known))
        })
        .collect();
    posts.sort_by_key(|p| std::cmp::Reverse(p.created_at));
    Ok(posts)
}

async fn load_post(
    event_id: &str,
    state: &State<'_, AppState>,
) -> Result<(SealedContent, CheckedPost), String> {
    if event_id.len() != 64 || !event_id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("invalid event id".into());
    }
    let events = query_relay(
        state,
        &[serde_json::json!({ "kinds": [KIND_SEALED_CONTENT], "ids": [event_id], "limit": 1 })],
    )
    .await?;
    let event = events.first().ok_or("post not found on this relay")?;
    let post = parse_sealed_content(event).map_err(err)?;
    let checked = check_post(&post).map_err(err)?;
    Ok((post, checked))
}

// ── Cache ───────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize)]
struct CacheMeta {
    mime: Option<String>,
    size: usize,
}

fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(err)?.join("sealed");
    std::fs::create_dir_all(&dir).map_err(err)?;
    Ok(dir)
}

fn cache_paths(app: &tauri::AppHandle, content_id: &str) -> Result<(PathBuf, PathBuf), String> {
    if content_id.len() != 64 || !content_id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("invalid content id".into());
    }
    let dir = cache_dir(app)?;
    Ok((
        dir.join(format!("{content_id}.bin")),
        dir.join(format!("{content_id}.json")),
    ))
}

fn write_cache(
    app: &tauri::AppHandle,
    content_id: &str,
    plaintext: &[u8],
    mime: Option<String>,
) -> Result<PathBuf, String> {
    let (bin, meta) = cache_paths(app, content_id)?;
    std::fs::write(&bin, plaintext).map_err(err)?;
    let m = CacheMeta {
        mime,
        size: plaintext.len(),
    };
    std::fs::write(&meta, serde_json::to_vec(&m).map_err(err)?).map_err(err)?;
    Ok(bin)
}

fn read_cache(
    app: &tauri::AppHandle,
    content_id: &str,
) -> Result<Option<(Vec<u8>, CacheMeta, PathBuf)>, String> {
    let (bin, meta) = cache_paths(app, content_id)?;
    if !bin.exists() || !meta.exists() {
        return Ok(None);
    }
    let bytes = std::fs::read(&bin).map_err(err)?;
    let m: CacheMeta = serde_json::from_slice(&std::fs::read(&meta).map_err(err)?).map_err(err)?;
    Ok(Some((bytes, m, bin)))
}

// ── Status ──────────────────────────────────────────────────────────────────

/// Where this account stands with one post.
#[derive(Serialize)]
pub struct SealedPostStatus {
    /// This app's EVM account.
    pub account: String,
    pub listed: bool,
    pub active: bool,
    /// Current price in base units, as a decimal string.
    pub price: String,
    pub access_count: u64,
    /// The account created the post.
    pub is_creator: bool,
    /// Paid, as of the latest block.
    pub access_latest: bool,
    /// Paid, as of the block key servers read (`safe`).
    pub access_safe: bool,
    /// Already unlocked on this device.
    pub unlocked: bool,
}

/// Listing and access for one post.
#[tauri::command]
pub async fn sealed_post_status(
    event_id: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SealedPostStatus, String> {
    let (_post, checked) = load_post(&event_id, &state).await?;
    let config = SealedConfig::from_env();
    let key = owner_signing_key()?;
    let account = account_of(&key);
    let unlocked = read_cache(&app, &hex::encode(checked.content_id))?.is_some();
    let pw = Paywall::new(
        EvmRpc::new(&config.rpc_url),
        checked.chain_id,
        checked.paywall,
    );
    pw.check_chain().await.map_err(err)?;
    let listing = pw.listing(&checked.content_id).await.map_err(err)?;
    let access_latest = pw
        .has_access(&account, &checked.content_id, "latest")
        .await
        .map_err(err)?;
    let access_safe = access_latest
        && pw
            .has_access(&account, &checked.content_id, "safe")
            .await
            .map_err(err)?;
    Ok(SealedPostStatus {
        account: account.to_hex(),
        listed: listing.exists(),
        active: listing.active,
        price: listing.price.to_string(),
        access_count: listing.access_count,
        is_creator: listing.creator == account,
        access_latest,
        access_safe,
        unlocked,
    })
}

// ── Sending paywall calls ───────────────────────────────────────────────────

struct PlannedCall {
    to: EvmAddress,
    data: Vec<u8>,
    what: &'static str,
}

/// Sends `calls` with the configured payment mode and waits for them to
/// land. Returns one hash: the user operation's, or the last transaction's.
async fn send_calls(
    config: &SealedConfig,
    chain_id: u64,
    key: &SigningKey,
    calls: Vec<PlannedCall>,
    state: &AppState,
) -> Result<String, String> {
    match config.payment {
        PaymentMode::Kernel => {
            let project_id = state.siwe_config.project_id.clone();
            let secret: [u8; 32] = key.to_bytes().into();
            tokio::task::spawn_blocking(move || kernel_send(&project_id, chain_id, &secret, calls))
                .await
                .map_err(err)?
        }
        PaymentMode::Eoa => {
            let rpc = EvmRpc::new(&config.rpc_url);
            let mut last = String::new();
            for call in calls {
                let hash = rpc
                    .send_call(key, chain_id, &call.to, call.data)
                    .await
                    .map_err(err)?;
                let receipt = rpc.wait_for_receipt(&hash, TX_TIMEOUT).await.map_err(err)?;
                if !receipt.success {
                    return Err(format!("{} reverted ({hash})", call.what));
                }
                last = hash;
            }
            Ok(last)
        }
    }
}

/// One user operation through ZeroDev's bundler and paymaster, from the
/// EIP-7702 Kernel account whose address is the owner EOA's.
fn kernel_send(
    project_id: &str,
    chain_id: u64,
    secret: &[u8; 32],
    calls: Vec<PlannedCall>,
) -> Result<String, String> {
    let context = zerodev_aa::Context::new(
        project_id,
        "",
        "",
        chain_id,
        zerodev_aa::GasMiddleware::ZeroDev,
        zerodev_aa::PaymasterMiddleware::ZeroDev,
    )
    .map_err(|e| format!("zerodev context: {e}"))?;
    let signer = zerodev_aa::Signer::local(secret).map_err(|e| format!("zerodev signer: {e}"))?;
    let account = context
        .new_account_7702(&signer, zerodev_aa::KernelVersion::V3_3)
        .map_err(|e| format!("zerodev account: {e}"))?;
    let what: Vec<&str> = calls.iter().map(|c| c.what).collect();
    let zcalls: Vec<zerodev_aa::Call> = calls
        .into_iter()
        .map(|c| zerodev_aa::Call {
            target: zerodev_aa::Address(*c.to.as_bytes()),
            value: [0u8; 32],
            calldata: c.data,
        })
        .collect();
    let hash = account
        .send_user_op(&zcalls)
        .map_err(|e| format!("sending {}: {e}", what.join(" + ")))?;
    let receipt = account
        .wait_for_user_operation_receipt(&hash, TX_TIMEOUT.as_millis() as u32, 2_000)
        .map_err(|e| format!("waiting for {}: {e}", what.join(" + ")))?;
    if !receipt.success {
        return Err(format!(
            "{} failed: {}",
            what.join(" + "),
            receipt.reason.unwrap_or_else(|| "reverted".into())
        ));
    }
    Ok(hash.to_hex())
}

// ── Buying ──────────────────────────────────────────────────────────────────

/// Result of [`sealed_buy`].
#[derive(Serialize)]
pub struct SealedBuyResult {
    /// User operation or transaction hash.
    pub hash: String,
    /// Price paid, base units.
    pub price: String,
    pub payment: PaymentMode,
}

/// Pays for a post. Refuses before spending if the price is above
/// `max_price` (what the user saw), sales are closed, the balance is short,
/// or the account already has access.
#[tauri::command]
pub async fn sealed_buy(
    event_id: String,
    max_price: String,
    state: State<'_, AppState>,
) -> Result<SealedBuyResult, String> {
    let max_price: u128 = max_price.parse().map_err(|_| "invalid max price")?;
    let (_post, checked) = load_post(&event_id, &state).await?;
    let config = SealedConfig::from_env();
    let key = owner_signing_key()?;
    let buyer = account_of(&key);
    let pw = Paywall::new(
        EvmRpc::new(&config.rpc_url),
        checked.chain_id,
        checked.paywall,
    );
    pw.check_chain().await.map_err(err)?;
    let listing = pw.listing(&checked.content_id).await.map_err(err)?;
    if !listing.exists() {
        return Err("this post is not for sale yet (not listed)".into());
    }
    if !listing.active {
        return Err("the creator has closed sales for this post".into());
    }
    if listing.price > max_price {
        return Err(format!(
            "the price changed to {} since you opened the post; reload to see it",
            listing.price
        ));
    }
    if pw
        .has_access(&buyer, &checked.content_id, "latest")
        .await
        .map_err(err)?
    {
        return Err("you already bought this post".into());
    }
    let mut calls = Vec::new();
    if listing.price > 0 {
        let token = pw.token().await.map_err(err)?;
        let balance = decode_uint(
            &pw.rpc
                .call_at(&token, &balance_of_calldata(&buyer), "latest")
                .await
                .map_err(err)?,
            0,
            "balanceOf",
        )
        .map_err(err)?;
        if balance < listing.price {
            return Err(format!(
                "not enough funds: {} needed, {} available on {}",
                listing.price,
                balance,
                buyer.to_hex()
            ));
        }
        calls.push(PlannedCall {
            to: token,
            data: approve_calldata(&checked.paywall, listing.price),
            what: "approve",
        });
    }
    calls.push(PlannedCall {
        to: checked.paywall,
        data: buy_calldata(&checked.content_id, &buyer, listing.price),
        what: "buy",
    });
    let hash = send_calls(&config, checked.chain_id, &key, calls, &state).await?;
    Ok(SealedBuyResult {
        hash,
        price: listing.price.to_string(),
        payment: config.payment,
    })
}

// ── Unlocking ───────────────────────────────────────────────────────────────

/// A decrypted post.
#[derive(Serialize)]
pub struct SealedUnlockResult {
    pub content_id: String,
    pub mime: Option<String>,
    pub size: usize,
    /// UTF-8 body, for text posts up to 1 MiB.
    pub text: Option<String>,
    /// `data:` URL, for images up to 10 MiB.
    pub data_url: Option<String>,
    /// Where the plaintext is cached.
    pub path: String,
    /// Shares received, when keys were fetched now (not from cache).
    pub keys_received: Option<usize>,
    pub threshold: u8,
}

fn present(
    content_id: &str,
    bytes: &[u8],
    mime: Option<String>,
    path: PathBuf,
    keys_received: Option<usize>,
    threshold: u8,
) -> SealedUnlockResult {
    let is_text = mime
        .as_deref()
        .map(|m| m.starts_with("text/") || m == "application/json")
        .unwrap_or(true);
    let text = if is_text && bytes.len() <= MAX_INLINE_TEXT {
        std::str::from_utf8(bytes).ok().map(str::to_string)
    } else {
        None
    };
    let data_url = match mime.as_deref() {
        Some(m) if m.starts_with("image/") && bytes.len() <= MAX_INLINE_IMAGE => Some(format!(
            "data:{m};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )),
        _ => None,
    };
    SealedUnlockResult {
        content_id: content_id.to_string(),
        mime,
        size: bytes.len(),
        text,
        data_url,
        path: path.to_string_lossy().into_owned(),
        keys_received,
        threshold,
    }
}

/// Unlocks a post this account paid for (or returns the cached copy).
#[tauri::command]
pub async fn sealed_unlock(
    event_id: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SealedUnlockResult, String> {
    let (post, checked) = load_post(&event_id, &state).await?;
    let cid = hex::encode(checked.content_id);
    if let Some((bytes, meta, path)) = read_cache(&app, &cid)? {
        return Ok(present(
            &cid,
            &bytes,
            meta.mime,
            path,
            None,
            checked.header.threshold,
        ));
    }

    let config = SealedConfig::from_env();
    let key = owner_signing_key()?;
    let buyer = account_of(&key);
    let http = http_client().map_err(err)?;
    let servers = servers_for_post(&config, &http, &checked).await?;
    let (keys, report) = fetch_keys(&http, &checked, &servers, &buyer, now_unix(), |m| {
        sign_personal(&key, m)
    })
    .await
    .map_err(|e| match e {
        ClientError::NotEnoughKeys(r) => format!(
            "only {} of {} key servers released a key. If you just paid, wait a few \
             minutes for the payment to be final and try again. ({})",
            r.received,
            r.threshold,
            r.failures.join("; ")
        ),
        other => other.to_string(),
    })?;
    // Same origin and size rules as media downloads, minus the MIME sniff:
    // ciphertext sniffs as nothing. `open_post` checks the hash.
    validate_download_url(&post.url, &relay_api_base_url_with_override(&state))?;
    let blob = fetch_blob_bytes(&post.url, &state).await?;
    let plaintext = open_post(&post, &checked, &blob, keys, &servers).map_err(err)?;
    let path = write_cache(&app, &cid, &plaintext, post.mime.clone())?;
    Ok(present(
        &cid,
        &plaintext,
        post.mime.clone(),
        path,
        Some(report.received),
        report.threshold,
    ))
}

// ── Publishing ──────────────────────────────────────────────────────────────

/// Result of [`sealed_publish`].
#[derive(Serialize)]
pub struct SealedPublishResult {
    pub event_id: String,
    pub content_id: String,
    /// Listing user operation or transaction hash.
    pub list_hash: String,
}

/// Seals `body` (markdown) or, when `pick_file` is set, a file the user
/// picks; lists it at `price` base units; uploads and publishes it.
/// Returns `None` when the user cancels the file picker.
#[tauri::command]
pub async fn sealed_publish(
    teaser: String,
    body: Option<String>,
    pick_file: bool,
    price: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<SealedPublishResult>, String> {
    let price: u128 = price.parse().map_err(|_| "invalid price")?;
    let (config, paywall) = configured()?;

    let (plaintext, mime) = if pick_file {
        use tauri_plugin_dialog::DialogExt;
        let (tx, rx) = tokio::sync::oneshot::channel();
        app.dialog().file().pick_file(move |path| {
            let _ = tx.send(path);
        });
        let Some(picked) = rx.await.map_err(|_| "dialog cancelled".to_string())? else {
            return Ok(None);
        };
        let path = picked.as_path().ok_or("invalid path")?.to_path_buf();
        let meta = std::fs::metadata(&path).map_err(err)?;
        if meta.len() as usize > MAX_SEALED_PLAINTEXT {
            return Err(format!(
                "file too large (max {} MiB)",
                MAX_SEALED_PLAINTEXT / (1024 * 1024)
            ));
        }
        let bytes = std::fs::read(&path).map_err(err)?;
        let mime = infer::get(&bytes).map(|t| t.mime_type().to_string());
        (bytes, mime)
    } else {
        let body = body.unwrap_or_default();
        if body.trim().is_empty() {
            return Err("write the paid part of the post, or pick a file".into());
        }
        (body.into_bytes(), Some("text/markdown".to_string()))
    };

    let key = owner_signing_key()?;
    let creator = account_of(&key);
    let http = http_client().map_err(err)?;
    let servers = servers_for_publish(&config, &http).await?;
    let mut salt = [0u8; 32];
    getrandom::getrandom(&mut salt).map_err(|e| format!("failed to gather entropy: {e}"))?;
    let prepared = prepare_post(
        PostInput {
            creator,
            salt,
            chain_id: config.chain_id,
            paywall,
            servers,
            threshold: config.threshold,
            price,
            token_symbol: "USDC".into(),
            mime: mime.clone(),
            thumb: None,
        },
        &plaintext,
    )
    .map_err(err)?;
    let cid = hex::encode(prepared.content_id);
    debug_assert_eq!(prepared.content_id, content_id_for(&creator, &salt));

    // List before publishing, so a visible post is always buyable.
    let list_hash = send_calls(
        &config,
        config.chain_id,
        &key,
        vec![PlannedCall {
            to: paywall,
            data: list_calldata(&salt, price, &creator),
            what: "list",
        }],
        &state,
    )
    .await?;

    let blob = upload_sealed_blob(prepared.ciphertext.clone(), &state).await?;
    if blob.sha256 != prepared.blob_sha256 {
        return Err("the relay stored a different blob than was uploaded".into());
    }
    let tags = prepared
        .tags(&blob.url)
        .into_iter()
        .map(|t| Tag::parse(t).map_err(err))
        .collect::<Result<Vec<_>, _>>()?;
    let builder = EventBuilder::new(Kind::Custom(KIND_SEALED_CONTENT as u16), &teaser).tags(tags);
    let submitted = submit_event(builder, &state).await?;
    if !submitted.accepted {
        return Err(format!("relay rejected the post: {}", submitted.message));
    }
    // The creator never has implicit access: keep their copy locally.
    write_cache(&app, &cid, &plaintext, mime)?;
    Ok(Some(SealedPublishResult {
        event_id: submitted.event_id,
        content_id: cid,
        list_hash,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_is_inlined_and_images_become_data_urls() {
        let r = present(
            "ab",
            b"hello",
            Some("text/markdown".into()),
            PathBuf::from("/x"),
            Some(2),
            2,
        );
        assert_eq!(r.text.as_deref(), Some("hello"));
        assert!(r.data_url.is_none());

        let png = [0x89u8, b'P', b'N', b'G'];
        let r = present(
            "ab",
            &png,
            Some("image/png".into()),
            PathBuf::from("/x"),
            None,
            2,
        );
        assert!(r.text.is_none());
        assert!(r.data_url.unwrap().starts_with("data:image/png;base64,"));

        let r = present("ab", &[0xff, 0xfe], None, PathBuf::from("/x"), None, 2);
        assert!(r.text.is_none(), "invalid UTF-8 is not shown as text");
    }
}
