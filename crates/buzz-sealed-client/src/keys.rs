//! Talking to key servers: discover them, then collect key shares.

use std::collections::HashMap;
use std::time::Duration;

use buzz_evm_auth::EvmAddress;
use buzz_sealed::protocol::{
    verify_service_info, FetchKeyRequest, FetchKeyResponse, KeyRequestSession, ServiceInfo,
};
use buzz_sealed::{ObjectID, PublicKey, UserSecretKey, CONTENT_ID_LENGTH};
use futures_util::future::join_all;
use serde::Serialize;

use crate::post::CheckedPost;
use crate::ClientError;

/// A key server whose proof of possession checked out.
#[derive(Debug, Clone)]
pub struct KeyServer {
    /// Base URL without a trailing slash.
    pub url: String,
    /// Service id (also the id in Seal headers).
    pub id: ObjectID,
    /// IBE master public key.
    pub public_key: PublicKey,
}

/// An HTTP client with a sensible timeout for key servers.
pub fn http_client() -> Result<reqwest::Client, ClientError> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| ClientError::KeyServer(e.to_string()))
}

/// Fetches `/v1/service` from one key server and checks its proof of
/// possession.
pub async fn load_key_server(http: &reqwest::Client, url: &str) -> Result<KeyServer, ClientError> {
    let base = url.trim_end_matches('/').to_string();
    let info: ServiceInfo = http
        .get(format!("{base}/v1/service"))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| ClientError::KeyServer(format!("{base}: {e}")))?
        .json()
        .await
        .map_err(|e| ClientError::KeyServer(format!("{base}: {e}")))?;
    let public_key =
        verify_service_info(&info).map_err(|e| ClientError::KeyServer(format!("{base}: {e}")))?;
    Ok(KeyServer {
        url: base,
        id: info.service_id,
        public_key,
    })
}

/// Loads every key server in `urls`, in order. Fails if any is unreachable
/// or has a bad proof of possession: publishing to a server that cannot
/// prove its key would make the post unrecoverable.
pub async fn load_key_servers(
    http: &reqwest::Client,
    urls: &[String],
) -> Result<Vec<KeyServer>, ClientError> {
    if urls.is_empty() {
        return Err(ClientError::KeyServer("no key servers configured".into()));
    }
    let results = join_all(urls.iter().map(|u| load_key_server(http, u))).await;
    results.into_iter().collect()
}

/// Loads whichever of `urls` answer, skipping failures. Used when unlocking,
/// where any `threshold` of the post's servers is enough.
pub async fn load_reachable_key_servers(
    http: &reqwest::Client,
    urls: &[String],
) -> (Vec<KeyServer>, Vec<String>) {
    let results = join_all(urls.iter().map(|u| load_key_server(http, u))).await;
    let mut ok = Vec::new();
    let mut failures = Vec::new();
    for r in results {
        match r {
            Ok(s) => ok.push(s),
            Err(e) => failures.push(e.to_string()),
        }
    }
    (ok, failures)
}

/// Progress of a key fetch, for UIs that show "k of t".
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct KeyFetchReport {
    /// Shares needed.
    pub threshold: u8,
    /// Shares received and verified.
    pub received: usize,
    /// One line per server that failed.
    pub failures: Vec<String>,
}

/// Asks the post's key servers for their shares of `content_id` until
/// `threshold` verified shares are in hand.
///
/// `sign` receives the request's signing message and returns a `0x`-hex
/// EIP-191 signature by `buyer`. Servers are asked in parallel; every share
/// is checked against its server's public key before it is accepted.
pub async fn fetch_keys<F>(
    http: &reqwest::Client,
    post: &CheckedPost,
    servers: &[KeyServer],
    buyer: &EvmAddress,
    now_unix: u64,
    sign: F,
) -> Result<(HashMap<ObjectID, UserSecretKey>, KeyFetchReport), ClientError>
where
    F: FnOnce(&str) -> Result<String, ClientError>,
{
    let header = &post.header;
    let chain_id = post.chain_id;
    let paywall = &post.paywall;
    let content_id: [u8; CONTENT_ID_LENGTH] = buzz_sealed::content_id(header)?;
    let namespace = header.package_id;
    let session = KeyRequestSession::new();
    let mut request: FetchKeyRequest = session.request(
        chain_id,
        &paywall.to_hex(),
        &buyer.to_hex(),
        &[content_id],
        now_unix,
    );
    request.signature = sign(&request.signing_message())?;

    let by_id: HashMap<ObjectID, &KeyServer> = servers.iter().map(|s| (s.id, s)).collect();
    let mut failures = Vec::new();
    let targets: Vec<&KeyServer> = header
        .services
        .iter()
        .filter_map(|(id, _)| {
            let found = by_id.get(id).copied();
            if found.is_none() {
                failures.push(format!("{id}: no known URL for this key server"));
            }
            found
        })
        .collect();

    let request_ref = &request;
    let responses = join_all(targets.iter().map(|server| async move {
        let resp = http
            .post(format!("{}/v1/fetch_key", server.url))
            .json(request_ref)
            .send()
            .await
            .map_err(|e| format!("{}: {e}", server.url))?;
        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("{}: {status} {body}", server.url));
        }
        let parsed: FetchKeyResponse = resp
            .json()
            .await
            .map_err(|e| format!("{}: {e}", server.url))?;
        Ok::<_, String>((*server, parsed))
    }))
    .await;

    let mut keys = HashMap::new();
    for r in responses {
        match r {
            Ok((server, parsed)) => {
                match session.open_response(
                    &request,
                    &parsed,
                    &server.id,
                    &server.public_key,
                    &namespace,
                ) {
                    Ok(mut opened) => {
                        if let Some((_, usk)) = opened.pop() {
                            keys.insert(server.id, usk);
                        }
                    }
                    Err(e) => failures.push(format!("{}: {e}", server.url)),
                }
            }
            Err(e) => failures.push(e),
        }
    }

    let report = KeyFetchReport {
        threshold: header.threshold,
        received: keys.len(),
        failures,
    };
    if keys.len() < header.threshold as usize {
        return Err(ClientError::NotEnoughKeys(report));
    }
    Ok((keys, report))
}
