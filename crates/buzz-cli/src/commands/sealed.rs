//! `buzz sealed` — publish, sell and unlock payment-gated posts (kind 30201).
//!
//! - `publish` encrypts a file so that `threshold` of the given key servers
//!   can release it, uploads the ciphertext to Blossom, optionally lists the
//!   post on the paywall, and publishes the event.
//! - `list`, `buy` and `grant` send the paywall transactions.
//! - `status` reads a post's listing and whether an address has access.
//! - `unlock` collects key shares (signing the request with your EVM key),
//!   then downloads and decrypts the blob.
//! - `operators` lists an `OperatorBond` registry; `report` slashes an
//!   operator that released a key before anyone paid. With `--bond`,
//!   `publish` and `unlock` take their key servers from the registry.
//!
//! The work itself lives in `buzz-sealed-client`, shared with the desktop app.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use buzz_core::kind::KIND_SEALED_CONTENT;
use buzz_core::sealed_content::{parse_sealed_content, SealedContent};
use buzz_evm_auth::EvmAddress;
use buzz_sealed_client::evm::EvmRpc;
use buzz_sealed_client::keys::{
    fetch_keys, http_client, load_key_servers, load_reachable_key_servers,
};
use buzz_sealed_client::post::SEALED_BLOB_MIME;
use buzz_sealed_client::{
    check_post, open_post, parse_bytes32, prepare_post, sign_personal, ClientError, Paywall,
    PostInput, Registry,
};
use k256::ecdsa::SigningKey;
use nostr::{EventBuilder, Kind, Tag};

use crate::client::{BuzzClient, MAX_VIDEO_BYTES};
use crate::error::CliError;
use crate::SealedCmd;

pub async fn dispatch(cmd: SealedCmd, client: &BuzzClient) -> Result<(), CliError> {
    match cmd {
        SealedCmd::Publish {
            file,
            teaser,
            creator,
            salt,
            price,
            token_symbol,
            payout,
            thumb,
            chain_id,
            paywall,
            operators,
            bond,
            threshold,
            evm_private_key,
            rpc_url,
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
                    payout,
                    thumb,
                    chain_id,
                    paywall,
                    operators,
                    bond,
                    threshold,
                    evm_private_key,
                    rpc_url,
                },
            )
            .await
        }
        SealedCmd::List {
            salt,
            price,
            payout,
            chain_id,
            paywall,
            rpc_url,
            evm_private_key,
        } => {
            let key = signing_key(&evm_private_key)?;
            let creator = EvmAddress::from_verifying_key(key.verifying_key());
            let salt = parse_bytes32(&salt).ok_or_else(|| usage("--salt must be 32 bytes hex"))?;
            let payout = match payout {
                Some(p) => parse_address(&p, "--payout")?,
                None => creator,
            };
            let pw = paywall_client(&rpc_url, chain_id, &paywall)?;
            let tx = pw
                .list(&key, &salt, price, &payout)
                .await
                .map_err(client_err)?;
            let cid = buzz_sealed_client::content_id_for(&creator, &salt);
            print_json(&serde_json::json!({
                "content_id": format!("0x{}", hex::encode(cid)),
                "tx": tx,
            }))
        }
        SealedCmd::Buy {
            event,
            max_price,
            rpc_url,
            evm_private_key,
            wait_tag,
            wait_secs,
        } => {
            buy(
                client,
                &event,
                max_price,
                &rpc_url,
                &evm_private_key,
                &wait_tag,
                wait_secs,
            )
            .await
        }
        SealedCmd::Grant {
            event,
            to,
            rpc_url,
            evm_private_key,
        } => {
            let post = fetch_post(client, &event).await?;
            let key = signing_key(&evm_private_key)?;
            let to = parse_address(&to, "--to")?;
            let checked = check_post(&post).map_err(client_err)?;
            let pw = Paywall::new(EvmRpc::new(&rpc_url), checked.chain_id, checked.paywall);
            let tx = pw
                .grant(&key, &checked.content_id, &to)
                .await
                .map_err(client_err)?;
            print_json(&serde_json::json!({ "tx": tx, "to": to.to_hex() }))
        }
        SealedCmd::Status {
            event,
            address,
            rpc_url,
        } => {
            let post = fetch_post(client, &event).await?;
            let checked = check_post(&post).map_err(client_err)?;
            let pw = Paywall::new(EvmRpc::new(&rpc_url), checked.chain_id, checked.paywall);
            pw.check_chain().await.map_err(client_err)?;
            let listing = pw.listing(&checked.content_id).await.map_err(client_err)?;
            let mut out = serde_json::json!({
                "content_id": format!("0x{}", post.content_id),
                "chain_id": checked.chain_id,
                "paywall": checked.paywall.to_hex(),
                "listed": listing.exists(),
                "creator": listing.creator.to_hex(),
                "price": listing.price.to_string(),
                "active": listing.active,
                "access_count": listing.access_count,
                "threshold": checked.header.threshold,
                "key_servers": checked.service_ids.iter().map(|id| id.to_string()).collect::<Vec<_>>(),
            });
            if let Some(a) = address {
                let who = parse_address(&a, "--address")?;
                let latest = pw
                    .has_access(&who, &checked.content_id, "latest")
                    .await
                    .map_err(client_err)?;
                let safe = pw
                    .has_access(&who, &checked.content_id, "safe")
                    .await
                    .map_err(client_err)?;
                out["access"] =
                    serde_json::json!({ "address": who.to_hex(), "latest": latest, "safe": safe });
            }
            print_json(&out)
        }
        SealedCmd::Unlock {
            event,
            operators,
            bond,
            rpc_url,
            evm_private_key,
            out,
        } => {
            let source = ServerSource::new(operators, bond.as_deref(), rpc_url.as_deref())?;
            unlock(client, &event, &source, &evm_private_key, &out).await
        }
        SealedCmd::Operators { bond, rpc_url } => list_operators(&bond, &rpc_url).await,
        SealedCmd::Report {
            bond,
            operator,
            content_id,
            key,
            chain_id,
            rpc_url,
            evm_private_key,
        } => {
            let signer = signing_key(&evm_private_key)?;
            let registry = registry(&rpc_url, &bond)?;
            let operator = parse_address(&operator, "--operator")?;
            let content_id = parse_bytes32(&content_id)
                .ok_or_else(|| usage("--content-id must be 32 bytes hex"))?;
            let key_bytes = hex::decode(key.trim().trim_start_matches("0x"))
                .map_err(|_| usage("--key must be hex"))?;
            let usk = buzz_sealed_client::g1_compressed_to_eip2537(&key_bytes)
                .map_err(|e| usage(format!("--key: {e}")))?;
            let tx = registry
                .slash_early_release(&signer, chain_id, &operator, &content_id, &usk)
                .await
                .map_err(client_err)?;
            print_json(&serde_json::json!({ "tx": tx, "operator": operator.to_hex() }))
        }
    }
}

/// Where key server URLs come from: a fixed list, or an `OperatorBond` registry.
enum ServerSource {
    Urls(Vec<String>),
    Registry(Registry),
}

impl ServerSource {
    fn new(urls: Vec<String>, bond: Option<&str>, rpc_url: Option<&str>) -> Result<Self, CliError> {
        if !urls.is_empty() {
            return Ok(Self::Urls(urls));
        }
        match (bond, rpc_url) {
            (Some(b), Some(r)) => Ok(Self::Registry(registry(r, b)?)),
            (Some(_), None) => Err(usage("--bond needs --rpc-url")),
            _ => Err(usage("give --operators or --bond")),
        }
    }
}

fn registry(rpc_url: &str, bond: &str) -> Result<Registry, CliError> {
    Ok(Registry::new(
        EvmRpc::new(rpc_url),
        parse_address(bond, "--bond")?,
    ))
}

async fn list_operators(bond: &str, rpc_url: &str) -> Result<(), CliError> {
    let registry = registry(rpc_url, bond)?;
    let http = http_client().map_err(client_err)?;
    let active = registry.active_operators().await.map_err(client_err)?;
    let mut out = Vec::new();
    for address in &active {
        let op = registry.operator(address).await.map_err(client_err)?;
        let server = buzz_sealed_client::keys::load_key_server(&http, &op.url).await;
        let status = match server {
            Ok(s) if s.id == op.service_id && s.public_key == op.public_key => "ok".to_string(),
            Ok(_) => "serves a different key than it registered".to_string(),
            Err(e) => e.to_string(),
        };
        out.push(serde_json::json!({
            "address": op.address.to_hex(),
            "service_id": op.service_id.to_string(),
            "url": op.url,
            "stake": op.stake.to_string(),
            "server": status,
        }));
    }
    print_json(&serde_json::json!({ "bond": bond, "active": out }))
}

struct PublishArgs {
    file: String,
    teaser: String,
    creator: Option<String>,
    salt: Option<String>,
    price: u128,
    token_symbol: String,
    payout: Option<String>,
    thumb: Option<String>,
    chain_id: u64,
    paywall: String,
    operators: Vec<String>,
    bond: Option<String>,
    threshold: u8,
    evm_private_key: Option<String>,
    rpc_url: Option<String>,
}

fn usage(msg: impl Into<String>) -> CliError {
    CliError::Usage(msg.into())
}

fn other(msg: impl Into<String>) -> CliError {
    CliError::Other(msg.into())
}

fn client_err(e: ClientError) -> CliError {
    match e {
        ClientError::NotEnoughKeys(_) => CliError::Auth(e.to_string()),
        // A transaction may have landed after we stopped waiting: never retry blindly.
        ClientError::Timeout(_) => CliError::DeliveryUnknown(e.to_string()),
        ClientError::Paywall(_) | ClientError::WrongChain { .. } => CliError::Usage(e.to_string()),
        _ => CliError::Other(e.to_string()),
    }
}

fn print_json(v: &serde_json::Value) -> Result<(), CliError> {
    println!(
        "{}",
        serde_json::to_string_pretty(v).map_err(|e| other(e.to_string()))?
    );
    Ok(())
}

fn parse_address(s: &str, what: &str) -> Result<EvmAddress, CliError> {
    EvmAddress::parse(s).map_err(|e| usage(format!("{what}: {e}")))
}

fn signing_key(hex_key: &str) -> Result<SigningKey, CliError> {
    let bytes = parse_bytes32(hex_key)
        .ok_or_else(|| CliError::Key("BUZZ_EVM_PRIVATE_KEY must be 32 bytes hex".into()))?;
    SigningKey::from_slice(&bytes).map_err(|e| CliError::Key(format!("BUZZ_EVM_PRIVATE_KEY: {e}")))
}

fn paywall_client(rpc_url: &str, chain_id: u64, paywall: &str) -> Result<Paywall, CliError> {
    Ok(Paywall::new(
        EvmRpc::new(rpc_url),
        chain_id,
        parse_address(paywall, "--paywall")?,
    ))
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

async fn publish(client: &BuzzClient, args: PublishArgs) -> Result<(), CliError> {
    let key = args
        .evm_private_key
        .as_deref()
        .map(signing_key)
        .transpose()?;
    let creator = match (&args.creator, &key) {
        (Some(c), Some(k)) => {
            let given = parse_address(c, "--creator")?;
            if given != EvmAddress::from_verifying_key(k.verifying_key()) {
                return Err(usage("--creator does not match --evm-private-key"));
            }
            given
        }
        (Some(c), None) => parse_address(c, "--creator")?,
        (None, Some(k)) => EvmAddress::from_verifying_key(k.verifying_key()),
        (None, None) => return Err(usage("give --creator or --evm-private-key")),
    };
    let paywall_addr = parse_address(&args.paywall, "--paywall")?;
    let payout = match &args.payout {
        Some(p) => parse_address(p, "--payout")?,
        None => creator,
    };
    let salt = match &args.salt {
        Some(s) => parse_bytes32(s).ok_or_else(|| usage("--salt must be 32 bytes hex"))?,
        None => rand::random(),
    };

    let plaintext = std::fs::read(&args.file)
        .map_err(|e| other(format!("failed to read {}: {e}", args.file)))?;
    let mime = infer::get(&plaintext).map(|t| t.mime_type().to_string());

    let http = http_client().map_err(client_err)?;
    let servers = match ServerSource::new(
        args.operators.clone(),
        args.bond.as_deref(),
        args.rpc_url.as_deref(),
    )? {
        ServerSource::Urls(urls) => load_key_servers(&http, &urls).await.map_err(client_err)?,
        ServerSource::Registry(registry) => {
            let (servers, skipped) = registry
                .active_key_servers(&http)
                .await
                .map_err(client_err)?;
            for s in &skipped {
                eprintln!("skipping operator: {s}");
            }
            servers
        }
    };
    let prepared = prepare_post(
        PostInput {
            creator,
            salt,
            chain_id: args.chain_id,
            paywall: paywall_addr,
            servers,
            threshold: args.threshold,
            price: args.price,
            token_symbol: args.token_symbol.clone(),
            mime,
            thumb: args.thumb.clone(),
        },
        &plaintext,
    )
    .map_err(|e| usage(e.to_string()))?;
    if prepared.ciphertext.len() as u64 > MAX_VIDEO_BYTES {
        return Err(usage(format!(
            "file too large: {} bytes (max {MAX_VIDEO_BYTES})",
            plaintext.len()
        )));
    }

    // List first, so a published post can always be bought.
    let list_tx = match (&key, &args.rpc_url) {
        (Some(k), Some(url)) => {
            let pw = Paywall::new(EvmRpc::new(url), args.chain_id, paywall_addr);
            Some(
                pw.list(k, &salt, args.price, &payout)
                    .await
                    .map_err(client_err)?,
            )
        }
        _ => None,
    };

    let blob = client
        .upload_bytes(prepared.ciphertext.clone(), SEALED_BLOB_MIME.to_string())
        .await?;
    if blob.sha256 != prepared.blob_sha256 {
        return Err(other("Blossom stored a different blob than was uploaded"));
    }
    let tags = prepared
        .tags(&blob.url)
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
    let mut out = serde_json::json!({
        "event_id": event_id,
        "content_id": format!("0x{}", hex::encode(prepared.content_id)),
        "salt": salt_hex,
        "blob": blob.url,
        "threshold": args.threshold,
        "key_servers": prepared.input().servers.iter().map(|s| s.id.to_string()).collect::<Vec<_>>(),
    });
    match list_tx {
        Some(tx) => out["list_tx"] = serde_json::json!(tx),
        None => {
            out["next"] = serde_json::json!(format!(
                "list it from {}: buzz sealed list --salt {salt_hex} --price {} --paywall {} --chain-id {}",
                creator.to_hex(),
                args.price,
                paywall_addr.to_hex(),
                args.chain_id
            ))
        }
    }
    print_json(&out)
}

async fn fetch_post(client: &BuzzClient, event_id: &str) -> Result<SealedContent, CliError> {
    let raw = client
        .query(&serde_json::json!({ "ids": [event_id], "kinds": [KIND_SEALED_CONTENT] }))
        .await?;
    let events: Vec<serde_json::Value> =
        serde_json::from_str(&raw).map_err(|e| other(format!("query response: {e}")))?;
    let first = events
        .into_iter()
        .next()
        .ok_or_else(|| CliError::NotFound(format!("sealed post {event_id}")))?;
    let event: nostr::Event =
        serde_json::from_value(first).map_err(|e| other(format!("event: {e}")))?;
    parse_sealed_content(&event).map_err(|e| other(e.to_string()))
}

async fn buy(
    client: &BuzzClient,
    event_id: &str,
    max_price: Option<u128>,
    rpc_url: &str,
    evm_private_key: &str,
    wait_tag: &str,
    wait_secs: u64,
) -> Result<(), CliError> {
    let post = fetch_post(client, event_id).await?;
    let checked = check_post(&post).map_err(client_err)?;
    let max_price = match (max_price, &post.price) {
        (Some(m), _) => m,
        (None, Some((p, _))) => *p,
        (None, None) => return Err(usage("the post has no price tag; pass --max-price")),
    };
    let key = signing_key(evm_private_key)?;
    let buyer = EvmAddress::from_verifying_key(key.verifying_key());
    let pw = Paywall::new(EvmRpc::new(rpc_url), checked.chain_id, checked.paywall);
    let purchase = pw
        .buy(&key, &checked.content_id, max_price)
        .await
        .map_err(client_err)?;
    let mut visible_at = serde_json::Value::Null;
    if wait_secs > 0 {
        pw.wait_for_access(
            &buyer,
            &checked.content_id,
            wait_tag,
            Duration::from_secs(wait_secs),
        )
        .await
        .map_err(client_err)?;
        visible_at = serde_json::json!(wait_tag);
    }
    print_json(&serde_json::json!({
        "buyer": buyer.to_hex(),
        "price": purchase.price.to_string(),
        "approve_tx": purchase.approve_tx,
        "buy_tx": purchase.buy_tx,
        "access_visible_at": visible_at,
    }))
}

async fn unlock(
    client: &BuzzClient,
    event_id: &str,
    source: &ServerSource,
    evm_private_key: &str,
    out: &str,
) -> Result<(), CliError> {
    let post = fetch_post(client, event_id).await?;
    let checked = check_post(&post).map_err(client_err)?;
    let key = signing_key(evm_private_key)?;
    let buyer = EvmAddress::from_verifying_key(key.verifying_key());

    let http = http_client().map_err(client_err)?;
    let (servers, _unreachable) = match source {
        ServerSource::Urls(urls) => load_reachable_key_servers(&http, urls).await,
        ServerSource::Registry(registry) => registry
            .key_servers_for(&http, &checked.service_ids)
            .await
            .map_err(client_err)?,
    };
    let (keys, _report) = fetch_keys(&http, &checked, &servers, &buyer, now_unix(), |m| {
        sign_personal(&key, m)
    })
    .await
    .map_err(|e| match e {
        ClientError::NotEnoughKeys(r) => CliError::Auth(format!(
            "got {} of {} keys needed. Has {} bought this post? {}",
            r.received,
            r.threshold,
            buyer.to_hex(),
            r.failures.join("; ")
        )),
        other => client_err(other),
    })?;

    let blob = client.download_media(&post.url).await?;
    let plaintext = open_post(&post, &checked, &blob, keys, &servers).map_err(client_err)?;
    std::fs::write(out, &plaintext).map_err(|e| other(format!("could not write {out}: {e}")))?;
    print_json(&serde_json::json!({
        "content_id": format!("0x{}", post.content_id),
        "bytes": plaintext.len(),
        "out": out,
    }))
}
