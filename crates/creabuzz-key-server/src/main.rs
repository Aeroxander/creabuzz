//! `creabuzz-key-server` binary.
//!
//! ```text
//! creabuzz-key-server generate          # print a new master seed and its public key
//! creabuzz-key-server probe <url>...    # check servers answer and prove their key
//! creabuzz-key-server                   # serve, configured from the environment
//! ```
//!
//! Environment:
//!
//! | variable | meaning | default |
//! | --- | --- | --- |
//! | `CREABUZZ_KS_SEED` | 32-byte master seed, hex. Keep secret. | required |
//! | `CREABUZZ_KS_SERVICE_ID` | this operator's registry id, 32 bytes hex | required |
//! | `CREABUZZ_KS_CHAIN_ID` | chain the paywalls live on | required |
//! | `CREABUZZ_KS_PAYWALLS` | comma-separated paywall addresses | required |
//! | `CREABUZZ_KS_RPC_URL` | this operator's own JSON-RPC endpoint | required |
//! | `CREABUZZ_KS_CONFIRM` | how the block `hasAccess` is read at is chosen: `tag` (a named block tag) or `delay` (the newest block that is a set number of seconds old) | `tag` |
//! | `CREABUZZ_KS_BLOCK_TAG` | tag mode only: `safe`, `finalized` or `latest` | `safe` |
//! | `CREABUZZ_KS_CONFIRM_DELAY_SECS` | delay mode only, required there: seconds a block must be older than the chain's head, 0 to 3600 (0 reads `latest` and runs no guard) | none |
//! | `CREABUZZ_KS_HEAD_REFRESH_MS` | delay mode only: milliseconds between head reads, 50 to 60000 | `500` |
//! | `CREABUZZ_KS_MAX_HEAD_AGE_SECS` | delay mode only: refuse (as a node failure) when the newest block is older than this; for a chain known to make blocks regularly (0 = off) | `0` |
//! | `CREABUZZ_KS_CHECK_RPC_URL` | delay mode only: a second node, to tell a quiet chain from a stuck node | unset |
//! | `CREABUZZ_KS_MAX_HEAD_LAG_SECS` | delay mode only: seconds the second node's head may lead this node's, 1 to 3600 | `30` |
//! | `CREABUZZ_KS_ERC6492_VALIDATOR` | ERC-6492 validator for undeployed smart accounts | unset |
//! | `CREABUZZ_KS_BIND` | listen address | `0.0.0.0:2024` |
//! | `CREABUZZ_KS_IP_PER_MIN` | key requests per minute per client IP (0 = off) | `120` |
//! | `CREABUZZ_KS_BUYER_PER_MIN` | key requests per minute per buyer (0 = off) | `60` |
//! | `CREABUZZ_KS_ACCESS_CACHE` | positive `hasAccess` answers to cache (0 = off; leave off for revocable access) | `0` |
//! | `CREABUZZ_KS_TRUST_XFF` | `1` to rate limit by the last `X-Forwarded-For` entry | off |
//! | `CREABUZZ_KS_MAX_READS` | chain reads allowed in flight at once (0 = no cap) | `32` |
//! | `CREABUZZ_KS_ALLOWED_ORIGINS` | comma-separated web origins whose pages may call this server from a browser, e.g. `https://app.example.com` (no wildcard) | none |
//! | `CREABUZZ_KS_REQUEST_DEADLINE_SECS` | seconds one whole request may take (0 = no deadline) | `30` |

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use buzz_evm_auth::{EvmAddress, HttpJsonRpc, RpcSignatureVerifier};
use buzz_sealed::protocol::{encode_public_key, verify_service_info, ServiceInfo};
use buzz_sealed::seal::ibe;
use buzz_sealed::ObjectID;
use creabuzz_key_server::{parse_confirm, router, AppState, Config, Limits};
use tracing::{info, warn};

fn env(name: &str) -> Result<String> {
    std::env::var(name).with_context(|| format!("{name} is not set"))
}

fn parse_seed(hex_seed: &str) -> Result<[u8; ibe::SEED_LENGTH]> {
    let bytes = hex::decode(hex_seed.trim().trim_start_matches("0x"))
        .context("CREABUZZ_KS_SEED must be hex")?;
    bytes
        .try_into()
        .map_err(|_| anyhow::anyhow!("CREABUZZ_KS_SEED must be 32 bytes"))
}

fn generate() {
    let seed = ibe::generate_seed(&mut rand::thread_rng());
    let master = ibe::derive_master_key(&seed, 0);
    let pk = ibe::public_key_from_master_key(&master);
    println!("CREABUZZ_KS_SEED={}", hex::encode(seed));
    println!("public_key={}", encode_public_key(&pk));
}

fn env_or<T: std::str::FromStr>(name: &str, default: T) -> Result<T> {
    match std::env::var(name) {
        Ok(v) => v
            .trim()
            .parse()
            .map_err(|_| anyhow::anyhow!("{name} must be a number")),
        Err(_) => Ok(default),
    }
}

/// Fetches `/health` and `/v1/service` from each server and checks the
/// proof of possession. Exits non-zero if any server fails.
async fn probe(urls: &[String]) -> Result<()> {
    if urls.is_empty() {
        bail!("usage: creabuzz-key-server probe <url>...");
    }
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()?;
    let mut failed = 0;
    for url in urls {
        let base = url.trim_end_matches('/');
        match probe_one(&http, base).await {
            Ok(info) => println!(
                "ok    {base}  id={}  public_key={}",
                info.service_id, info.public_key
            ),
            Err(e) => {
                failed += 1;
                println!("FAIL  {base}  {e:#}");
            }
        }
    }
    if failed > 0 {
        bail!("{failed} of {} servers failed", urls.len());
    }
    Ok(())
}

async fn probe_one(http: &reqwest::Client, base: &str) -> Result<ServiceInfo> {
    let health = http.get(format!("{base}/health")).send().await?;
    if !health.status().is_success() {
        bail!("/health returned {}", health.status());
    }
    let info: ServiceInfo = http
        .get(format!("{base}/v1/service"))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await
        .context("/v1/service is not service info")?;
    verify_service_info(&info).map_err(|e| anyhow::anyhow!("proof of possession: {e}"))?;
    Ok(info)
}

#[tokio::main]
async fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("generate") => {
            generate();
            return Ok(());
        }
        Some("probe") => return probe(&args[1..]).await,
        Some(other) => {
            bail!("unknown command {other}; use generate, probe, or no command to serve")
        }
        None => {}
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();

    let seed = parse_seed(&env("CREABUZZ_KS_SEED")?)?;
    let master = ibe::derive_master_key(&seed, 0);
    let service_id: ObjectID = env("CREABUZZ_KS_SERVICE_ID")?
        .parse()
        .context("CREABUZZ_KS_SERVICE_ID must be 32 bytes hex")?;
    let chain_id: u64 = env("CREABUZZ_KS_CHAIN_ID")?
        .parse()
        .context("CREABUZZ_KS_CHAIN_ID must be an integer")?;
    let paywalls = env("CREABUZZ_KS_PAYWALLS")?
        .split(',')
        .filter(|s| !s.trim().is_empty())
        .map(|s| EvmAddress::parse(s.trim()).map_err(|e| anyhow::anyhow!("paywall {s}: {e}")))
        .collect::<Result<Vec<_>>>()?;
    if paywalls.is_empty() {
        bail!("CREABUZZ_KS_PAYWALLS lists no paywall");
    }
    let rpc_url = env("CREABUZZ_KS_RPC_URL")?;
    let confirm = parse_confirm(&|name| std::env::var(name).ok())?;
    let bind = std::env::var("CREABUZZ_KS_BIND").unwrap_or_else(|_| "0.0.0.0:2024".into());

    let rpc = Arc::new(HttpJsonRpc::new(&rpc_url));
    let mut verifier = RpcSignatureVerifier::from_transport(rpc.clone());
    if let Ok(v) = std::env::var("CREABUZZ_KS_ERC6492_VALIDATOR") {
        let addr = EvmAddress::parse(&v).map_err(|e| anyhow::anyhow!("validator: {e}"))?;
        verifier = verifier.with_erc6492_validator(addr);
    }

    let config = Config {
        service_id,
        chain_id,
        paywalls,
        confirm,
    };
    info!(rule = %config.confirm.describe(), "confirmation rule");
    let limits = Limits {
        ip_per_minute: env_or("CREABUZZ_KS_IP_PER_MIN", Limits::default().ip_per_minute)?,
        buyer_per_minute: env_or(
            "CREABUZZ_KS_BUYER_PER_MIN",
            Limits::default().buyer_per_minute,
        )?,
        access_cache_entries: env_or(
            "CREABUZZ_KS_ACCESS_CACHE",
            Limits::default().access_cache_entries,
        )?,
        trust_forwarded_for: std::env::var("CREABUZZ_KS_TRUST_XFF").as_deref() == Ok("1"),
        max_reads_in_flight: env_or(
            "CREABUZZ_KS_MAX_READS",
            Limits::default().max_reads_in_flight,
        )?,
        request_deadline_secs: env_or(
            "CREABUZZ_KS_REQUEST_DEADLINE_SECS",
            Limits::default().request_deadline_secs,
        )?,
    };
    info!(?limits, "abuse limits");
    let origins = std::env::var("CREABUZZ_KS_ALLOWED_ORIGINS").unwrap_or_default();
    let state = AppState::new(config, master, rpc, verifier)
        .with_limits(&limits)
        .with_allowed_origins(origins.split(',').filter(|o| !o.trim().is_empty()))
        .context("CREABUZZ_KS_ALLOWED_ORIGINS")?;
    match state.check_confirmation().await {
        Ok(warnings) => warnings.iter().for_each(|w| warn!("{w}")),
        Err(e) => bail!("confirmation check failed: {e}"),
    }
    let listener = tokio::net::TcpListener::bind(&bind)
        .await
        .with_context(|| format!("bind {bind}"))?;
    info!(%bind, %service_id, chain_id, "creabuzz key server listening");
    axum::serve(
        listener,
        router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}
