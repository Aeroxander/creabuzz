//! `creabuzz-key-server` binary.
//!
//! ```text
//! creabuzz-key-server generate   # print a new master seed and its public key
//! creabuzz-key-server            # serve, configured from the environment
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
//! | `CREABUZZ_KS_BLOCK_TAG` | block tag for `hasAccess` | `safe` |
//! | `CREABUZZ_KS_ERC6492_VALIDATOR` | ERC-6492 validator for undeployed smart accounts | unset |
//! | `CREABUZZ_KS_BIND` | listen address | `0.0.0.0:2024` |

use std::sync::Arc;

use anyhow::{bail, Context, Result};
use buzz_evm_auth::{EvmAddress, HttpJsonRpc, RpcSignatureVerifier};
use buzz_sealed::protocol::encode_public_key;
use buzz_sealed::seal::ibe;
use buzz_sealed::ObjectID;
use creabuzz_key_server::{router, AppState, Config};
use tracing::info;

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

#[tokio::main]
async fn main() -> Result<()> {
    if std::env::args().nth(1).as_deref() == Some("generate") {
        generate();
        return Ok(());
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
    let block_tag = std::env::var("CREABUZZ_KS_BLOCK_TAG").unwrap_or_else(|_| "safe".into());
    if !matches!(block_tag.as_str(), "safe" | "finalized" | "latest") {
        bail!("CREABUZZ_KS_BLOCK_TAG must be safe, finalized or latest");
    }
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
        block_tag,
    };
    let state = AppState::new(config, master, rpc, verifier);
    let listener = tokio::net::TcpListener::bind(&bind)
        .await
        .with_context(|| format!("bind {bind}"))?;
    info!(%bind, %service_id, chain_id, "creabuzz key server listening");
    axum::serve(listener, router(state)).await?;
    Ok(())
}
